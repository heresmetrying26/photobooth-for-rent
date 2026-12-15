import { randomBytes } from 'node:crypto';
import { safe, json, checkLicense, verifyToken } from '../lib/core.mjs';
import { verifyDesktopAppAuth } from '../lib/license.mjs';
import * as G from '../lib/gdrive.mjs';

// "Save a copy to my own Google Drive" (Setup > Share > Connect Google account). See netlify/lib/gdrive.mjs.
//   POST /api/gdrive  { token, deviceId | licence + mid, action, ... }   (the booth signs in like /api/ticket)
//     status      -> { available, connected, email, needsReconnect }
//     start       -> { url }          the Google sign-in address; the booth opens it in a browser and then asks "status" again
//     prepare     -> { token, exp, folderId, folderUrl, folderName, subs }   (folderKey = the event, as for /api/ticket)
//     sub         -> { id, token, exp }                                       (folderKey, cat)
//     disconnect  -> { ok }
//   GET  /api/gdrive/callback?code=...&state=...   where Google sends the renter back (a small "you are connected" page)
// Never for trial codes, admin previews or Bonus codes.

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function page(title, text, ok) {
  const html = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + esc(title) + '</title>' +
    '<style>body{font-family:system-ui,Arial,sans-serif;background:#f6f5f2;color:#222;margin:0;display:flex;min-height:100vh;align-items:center;justify-content:center}' +
    '.c{background:#fff;border-radius:16px;padding:32px 28px;max-width:420px;margin:16px;text-align:center;box-shadow:0 1px 3px rgba(0,0,0,.08)}' +
    'h1{font-size:20px;margin:12px 0 8px}p{font-size:16px;line-height:1.5;margin:0;color:#444}.m{font-size:40px;color:' + (ok ? '#1e8449' : '#b9770e') + '}</style></head>' +
    '<body><div class="c"><div class="m">' + (ok ? '&#10003;' : '!') + '</div><h1>' + esc(title) + '</h1><p>' + esc(text) + '</p></div></body></html>';
  return new Response(html, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
}

async function callback(req) {
  const u = new URL(req.url);
  const st = G.readState(u.searchParams.get('state'));
  if (!st) return page('This link has expired', 'Go back to the booth and tap Connect Google account again.', false);
  if (u.searchParams.get('error')) return page('Nothing was connected', 'No problem. You can try again from Setup > Share in the booth.', false);
  const code = u.searchParams.get('code');
  if (!code) return page('Nothing was connected', 'Google did not send back a sign-in. Try again from the booth.', false);
  try {
    const r = await G.finishConnect(st.k, code, G.redirectUri(req.url));
    return page('Google account connected', (r.email ? 'Connected as ' + r.email + '. ' : '') + 'You can close this window and go back to the booth.', true);
  } catch (e) {
    if (e instanceof G.GdError) return page(e.code === 'scope' ? 'One box was left unticked' : 'Could not connect', e.message, false);
    throw e;
  }
}

// Who is asking and may they use a Google Drive of their own? -> { key, rule, allowed } | { err: Response }
async function authOf(b) {
  const desk = await verifyDesktopAppAuth(b, { requireOnline: true });
  if (desk) {
    if (!desk.ok) return { err: json({ error: desk.error, reason: desk.reason }, desk.status) };
    const allowed = !desk.subfolder && !(desk.rec && desk.rec.kind === 'bonus');
    return { key: desk.key, rule: { folderKey: desk.folderKey, folderPrefix: desk.folderPrefix }, allowed };
  }
  const lic = await checkLicense(b.token, String(b.deviceId || ''));
  if (!lic.valid) return { err: json({ error: 'locked', reason: lic.reason }, 401) };
  const p = verifyToken(b.token);
  const allowed = !!p && p.t === 'rental' && lic.type === 'rental' && !lic.isAdminPreview && !lic.bonus && !lic.subfolder;
  return { key: p && p.k, rule: { folderKey: lic.folderKey, folderPrefix: lic.folderPrefix }, allowed };
}

export default safe(async (req) => {
  const path = new URL(req.url).pathname.replace(/\/+$/, '');
  if (path === '/api/gdrive/callback') return req.method === 'GET' ? callback(req) : json({ error: 'Method not allowed' }, 405);
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const b = await req.json().catch(() => null);
  if (!b) return json({ error: 'Bad request' }, 400);

  const who = await authOf(b);
  if (who.err) return who.err;
  const action = String(b.action || '');
  const configured = G.gdConfigured();

  if (action === 'status') {
    if (!configured || !who.allowed || !who.key) return json({ ok: true, available: false, connected: false });
    const rec = await G.readConn(who.key);
    return json({ ok: true, available: true, connected: !!rec && !rec.bad, email: rec ? rec.email || '' : '', needsReconnect: !!(rec && rec.bad) });
  }
  if (!who.allowed || !who.key) return json({ ok: false, code: 'not-allowed', error: 'Your own Google Drive is not available with this code.' }, 403);
  if (!configured) return json({ ok: false, code: 'not-configured', error: 'Connecting a Google account is not set up yet. Tell photobooth4u.' }, 503);

  try {
    if (action === 'start') {
      const state = G.signState({ k: who.key, exp: Date.now() + G.STATE_MS, n: randomBytes(6).toString('hex') });
      return json({ ok: true, url: G.authUrl(state, G.redirectUri(req.url)) });
    }
    if (action === 'disconnect') {
      const r = await G.disconnect(who.key);
      return json({ ok: true, was: r.was });
    }
    if (action === 'prepare' || action === 'sub') {
      const f = G.resolveFolder(who.rule, b.folderKey);
      if (f.error) return json({ ok: false, error: f.error }, f.status);
      if (action === 'prepare') return json({ ok: true, ...(await G.prepareEvent(who.key, f.folder)) });
      return json({ ok: true, ...(await G.prepareSub(who.key, f.folder, String(b.cat || ''))) });
    }
    return json({ error: 'Unknown action' }, 400);
  } catch (e) {
    if (e instanceof G.GdError) return json({ ok: false, code: e.code, error: e.message });
    throw e;
  }
});

export const config = { path: ['/api/gdrive', '/api/gdrive/callback'] };
