import { safe, json, checkLicense, cleanEventName, hmac, signTicket, DRIVE_SCRIPT_URL, guestViewStore } from '../lib/core.mjs';
import { verifyDesktopAppAuth } from '../lib/license.mjs';

// Deleting photos from an online event (Browse & Reprint, and Open gallery opened from the booth).
//   POST { action: 'key', <booth sign-in>, folderKey }       -> { key, exp }   the booth puts the key in its own "Open gallery" link
//   POST { <booth sign-in>, folderKey, ids: [file ids] }     -> { deleted, failed }
//   POST { own: key, ids }                                   -> the same, from the gallery page
// The files go to the Google Drive Trash (30 days). The event folder is never taken from the request: like an upload, it is the
// folder NAME this code may use, signed for the relay, and the relay only trashes files that are inside that folder. So a booth can
// never reach another client's photos, even though Drive ids are visible in every gallery.
const ID_RE = /^[A-Za-z0-9_-]{10,80}$/;
export const MAX_IDS = 20;              // the relay trashes one by one, about half a second each
const KEY_MS = 24 * 3600000;
const keySig = (body) => hmac('gallery-owner|' + body).slice(0, 43);
const HIDE_MAX = 3000, HIDE_MS = 9 * 86400000;     // guests' pages live 8 days (guestview.mjs)

export function makeOwnerKey(f, s, exp) {
  const body = Buffer.from(JSON.stringify({ f, s: s || undefined, exp })).toString('base64url');
  return body + '.' + keySig(body);
}
export function readOwnerKey(key) {
  const [body, sig] = String(key || '').split('.');
  if (!body || !sig || body.length > 700 || sig !== keySig(body)) return null;
  let o = null; try { o = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')); } catch { return null; }
  return o && o.f && o.exp > Date.now() ? o : null;
}

// The folder this booth may use (the same rule as /api/ticket).
async function boothFolder(b) {
  let lic = null;
  const desk = await verifyDesktopAppAuth(b, { requireOnline: true });
  if (desk) {
    if (!desk.ok) return { res: json({ error: desk.error, reason: desk.reason }, desk.status) };
    lic = desk;
  } else {
    lic = await checkLicense(b.token, String(b.deviceId || ''));
    if (!lic.valid) return { res: json({ error: 'locked', reason: lic.reason }, 401) };
  }
  const asked = String(b.folderKey || '').trim();
  if (lic.folderPrefix) {
    const pre = lic.folderPrefix + ' · ', ev = asked.startsWith(pre) ? asked.slice(pre.length) : '';
    if (!ev || cleanEventName(ev) !== ev) return { res: json({ error: 'Type an event name using letters and numbers.' }, 400) };
  } else if (!lic.folderKey || asked !== lic.folderKey) return { res: json({ error: 'This booth can only use its own event folder.' }, 403) };
  return { f: asked, s: lic.subfolder || null, licExp: lic.exp };
}

// Guests' own pages keep a list of file ids: hide the deleted ones there (guestview.mjs reads this).
async function hideFromGuests(folderId, ids) {
  if (!ID_RE.test(String(folderId || '')) || !ids.length) return;
  const s = guestViewStore(), k = 'gone/' + folderId;
  const d = (await s.get(k, { type: 'json' })) || {};
  await s.setJSON(k, { ids: [...new Set([...(d.ids || []), ...ids])].slice(-HIDE_MAX), exp: Date.now() + HIDE_MS });
}
// Netlify keeps copies of gallery pictures for days: ask it to drop these.
async function purge(ids) {
  const token = process.env.NETLIFY_PURGE_API_TOKEN, site = process.env.SITE_ID;
  if (!token || !site || !ids.length) return;
  await fetch('https://api.netlify.com/api/v1/purge', {
    method: 'POST', headers: { 'content-type': 'application/json; charset=utf-8', authorization: 'Bearer ' + token },
    body: JSON.stringify({ site_id: site, cache_tags: ids.map((id) => 'gm-' + id) }), signal: AbortSignal.timeout(8000)
  });
}

export default safe(async (req) => {
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const b = await req.json().catch(() => null);
  if (!b || typeof b !== 'object') return json({ error: 'Bad request' }, 400);

  let who = null;
  if (b.own) {
    who = readOwnerKey(b.own);
    if (!who) return json({ error: 'This page was opened a while ago. Open the gallery from the booth again to delete photos.', expired: true }, 403);
  } else {
    who = await boothFolder(b);
    if (who.res) return who.res;
    if (b.action === 'key') {
      const exp = Math.min(Number(who.licExp) || Infinity, Date.now() + KEY_MS);
      return json({ ok: true, key: makeOwnerKey(who.f, who.s, exp), exp });
    }
  }

  const ids = [...new Set((Array.isArray(b.ids) ? b.ids : []).map(String))];
  if (!ids.length || ids.length > MAX_IDS || !ids.every((x) => ID_RE.test(x))) return json({ error: 'Bad request' }, 400);
  const ticket = signTicket({ m: 'trashfiles', f: who.f, s: who.s || undefined, ids, exp: Date.now() + 2 * 60000 });
  let j = null;
  try {
    const r = await fetch(DRIVE_SCRIPT_URL, { method: 'POST', headers: { 'content-type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ trashFiles: ticket }), redirect: 'follow', signal: AbortSignal.timeout(24000) });
    j = await r.json();
  } catch { return json({ error: 'Google Drive did not answer. Try again in a moment.' }, 502); }
  if (!j || !j.ok) {
    const e = String((j && j.error) || '');
    if (/^Upload not allowed/i.test(e)) return json({ error: 'Deleting online photos is not switched on yet. Please tell photobooth4u.' }, 503);   // an older relay
    return json({ error: e === 'not-found' ? 'This event has no online folder.' : 'Google Drive could not delete the photos. Try again in a moment.' }, 502);
  }
  const deleted = (j.done || []).filter((x) => ids.includes(x)), failed = ids.filter((x) => !deleted.includes(x));
  await hideFromGuests(j.folder, deleted).catch(() => {});
  await purge(deleted).catch(() => {});
  return json({ ok: true, deleted, failed });
});

export const config = { path: '/api/gallery/delete' };
