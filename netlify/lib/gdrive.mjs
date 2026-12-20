import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { getStore } from '@netlify/blobs';
import { hmac, cleanEventName } from './core.mjs';

// "Save a copy to my own Google Drive" (Setup > Share > Connect Google account).
//
// The renter signs in with Google ONCE, from any browser; we keep an encrypted refresh token for their licence code. The booth
// then asks /api/gdrive for a short-lived access token plus the event folder (made in THEIR Drive, inside a "photobooth4u"
// folder) and puts a copy of every photo there itself. Our own copy in the Apps Script folder is unchanged (guests' QR codes,
// the gallery, 360 and roving all keep working), and a failure here never stops a photo.
//
// Scope: drive.file only. The app can see and change just the folders and files it made itself, never the rest of the Drive.
// Setup (owner, once): see docs/google-oauth-setup.md. Needs GOOGLE_OAUTH_CLIENT_ID and GOOGLE_OAUTH_CLIENT_SECRET.

export const DRIVE_FILE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
export const SCOPES = ['openid', 'email', DRIVE_FILE_SCOPE];
export const ROOT_NAME = 'photobooth4u';
export const CATS = ['Prints', 'Solo Shots', 'GIFs', '360 Videos', 'Masters', 'OK to post'];   // same sub-folders as apps-script/upload.gs
export const STATE_MS = 15 * 60000;
const MAX_FOLDERS = 200;
const FOLDER_MIME = 'application/vnd.google-apps.folder';

export const gdStore = () => getStore({ name: 'gdrive', consistency: 'strong' });
export const gdConfigured = () => !!(process.env.GOOGLE_OAUTH_CLIENT_ID && process.env.GOOGLE_OAUTH_CLIENT_SECRET);

export class GdError extends Error {
  constructor(code, message, status) { super(message); this.name = 'GdError'; this.code = code; this.status = status || 0; }
}

// The address Google sends the renter back to after the sign-in. It must be listed, exactly, in the Google Cloud OAuth client.
export function redirectUri(reqUrl) {
  if (process.env.GOOGLE_OAUTH_REDIRECT_URI) return process.env.GOOGLE_OAUTH_REDIRECT_URI;
  const site = String(process.env.URL || new URL(reqUrl).origin).replace(/\/+$/, '');
  return site + '/api/gdrive/callback';
}

// ---------- the refresh token is stored encrypted (AES-256-GCM) ----------
function tokenKey() {
  const s = process.env.GDRIVE_TOKEN_KEY || process.env.TOKEN_SECRET;
  if (!s || s.length < 16) throw new Error('GDRIVE_TOKEN_KEY (or TOKEN_SECRET) env var is missing or too short.');
  return createHash('sha256').update('pb4u-gdrive-token-v1|' + s).digest();
}
export function encryptSecret(plain) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', tokenKey(), iv);
  const ct = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
  return ['v1', iv.toString('base64url'), c.getAuthTag().toString('base64url'), ct.toString('base64url')].join('.');
}
export function decryptSecret(blob) {
  const [v, iv, tag, ct] = String(blob || '').split('.');
  if (v !== 'v1' || !iv || !tag || !ct) throw new Error('bad token blob');
  const d = createDecipheriv('aes-256-gcm', tokenKey(), Buffer.from(iv, 'base64url'));
  d.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([d.update(Buffer.from(ct, 'base64url')), d.final()]).toString('utf8');
}

// ---------- the "state" that travels through Google: which licence is connecting, good for 15 minutes ----------
export function signState(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return body + '.' + hmac('gdstate|' + body);
}
export function readState(state) {
  if (typeof state !== 'string') return null;
  const [body, sig] = state.split('.');
  if (!body || !sig) return null;
  const a = Buffer.from(sig), b = Buffer.from(hmac('gdstate|' + body));
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString());
    return (p && p.k && p.exp > Date.now()) ? p : null;
  } catch { return null; }
}

export function authUrl(state, redirect) {
  const q = new URLSearchParams({
    client_id: process.env.GOOGLE_OAUTH_CLIENT_ID, redirect_uri: redirect, response_type: 'code', scope: SCOPES.join(' '),
    access_type: 'offline', prompt: 'consent select_account', state
  });
  return 'https://accounts.google.com/o/oauth2/v2/auth?' + q.toString();
}

async function tokenCall(params) {
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: process.env.GOOGLE_OAUTH_CLIENT_ID, client_secret: process.env.GOOGLE_OAUTH_CLIENT_SECRET, ...params }).toString(),
    signal: AbortSignal.timeout(20000)
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new GdError(j.error === 'invalid_grant' ? 'revoked' : 'google', String(j.error_description || j.error || 'Google sign-in failed').slice(0, 200), r.status);
  return j;
}

function emailFromIdToken(idToken) {
  try {
    const p = JSON.parse(Buffer.from(String(idToken).split('.')[1], 'base64url').toString());
    return String(p.email || '').toLowerCase().slice(0, 254);
  } catch { return ''; }
}

// ---------- the connection: one record per licence code ----------
const recKey = (k) => 'c:' + k;
export async function readConn(key) { return (await gdStore().get(recKey(key), { type: 'json' })) || null; }
const accessCache = new Map();   // licence key -> { token, exp } (an access token lasts an hour; this only spares a refresh per call)
export const forgetAccess = (key) => { accessCache.delete(key); };   // for tests: the next call refreshes from the saved token

export async function finishConnect(key, code, redirect) {
  const t = await tokenCall({ code, redirect_uri: redirect, grant_type: 'authorization_code' });
  if (!String(t.scope || '').split(/\s+/).includes(DRIVE_FILE_SCOPE)) throw new GdError('scope', 'The Google Drive box was not ticked, so nothing was connected. Tap Connect Google account and tick it.');
  if (!t.refresh_token) throw new GdError('google', 'Google did not give a long-lasting sign-in. Please try again.');
  const email = emailFromIdToken(t.id_token);
  const old = await readConn(key);
  const same = old && old.email && old.email === email;
  const rec = { v: 1, email, refresh: encryptSecret(t.refresh_token), at: Date.now(), root: same ? old.root : undefined, folders: same ? (old.folders || {}) : {} };
  await gdStore().setJSON(recKey(key), rec);
  accessCache.set(key, { token: t.access_token, exp: Date.now() + (Number(t.expires_in) || 3600) * 1000 - 120000 });
  return { email };
}

export async function getAccess(key) {
  const c = accessCache.get(key);
  if (c && c.exp > Date.now() + 60000) return c;
  const rec = await readConn(key);
  if (!rec) throw new GdError('revoked', 'No Google account is connected.');
  const markBad = async () => { rec.bad = Date.now(); await gdStore().setJSON(recKey(key), rec); accessCache.delete(key); };
  if (rec.bad) throw new GdError('revoked', 'The Google connection was lost. Connect again.');
  let refresh;
  try { refresh = decryptSecret(rec.refresh); } catch { await markBad(); throw new GdError('revoked', 'The Google connection was lost. Connect again.'); }
  let t;
  try { t = await tokenCall({ refresh_token: refresh, grant_type: 'refresh_token' }); }
  catch (e) { if (e.code === 'revoked') await markBad(); throw e; }
  const out = { token: t.access_token, exp: Date.now() + (Number(t.expires_in) || 3600) * 1000 - 120000 };
  accessCache.set(key, out);
  return out;
}

export async function disconnect(key) {
  const rec = await readConn(key);
  accessCache.delete(key);
  if (!rec) return { was: false };
  try {   // tell Google too, so the app disappears from the renter's account page. Never blocks the disconnect.
    await fetch('https://oauth2.googleapis.com/revoke?token=' + encodeURIComponent(decryptSecret(rec.refresh)), { method: 'POST', signal: AbortSignal.timeout(8000) });
  } catch { /* the token is deleted here either way */ }
  await gdStore().delete(recKey(key));
  return { was: true, email: rec.email || '' };
}

// ---------- Google Drive calls ----------
function driveError(status, j) {
  const e = (j && j.error) || {};
  const reason = String((e.errors && e.errors[0] && e.errors[0].reason) || e.status || '');
  const msg = String(e.message || ('Google Drive answered ' + status)).slice(0, 200);
  if (status === 401) return new GdError('revoked', msg, status);
  if (/storageQuotaExceeded/i.test(reason) || /storage quota/i.test(msg)) return new GdError('quota', msg, status);
  if (status === 429 || /rateLimit|userRateLimit/i.test(reason)) return new GdError('rate', msg, status);
  return new GdError('google', msg, status);
}
async function gfetch(url, init, token) {
  const r = await fetch(url, { ...(init || {}), headers: { ...((init && init.headers) || {}), authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(20000) });
  const text = await r.text();
  let j = {};
  try { j = text ? JSON.parse(text) : {}; } catch { /* not JSON */ }
  if (!r.ok) throw Object.assign(driveError(r.status, j), { http: r.status });
  return j;
}
const qEsc = (s) => String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'");

async function folderAlive(token, id) {
  try {
    const j = await gfetch('https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(id) + '?fields=id,trashed', {}, token);
    return !!j.id && !j.trashed;
  } catch (e) {
    if (e.http === 404) return false;
    throw e;
  }
}
async function findOrCreateFolder(token, name, parentId) {
  const q = "mimeType='" + FOLDER_MIME + "' and name='" + qEsc(name) + "' and trashed=false and '" + (parentId || 'root') + "' in parents";
  const found = await gfetch('https://www.googleapis.com/drive/v3/files?pageSize=5&fields=files(id)&q=' + encodeURIComponent(q), {}, token);
  if (found.files && found.files[0] && found.files[0].id) return found.files[0].id;
  const made = await gfetch('https://www.googleapis.com/drive/v3/files?fields=id', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name, mimeType: FOLDER_MIME, parents: parentId ? [parentId] : undefined })
  }, token);
  return made.id;
}

export const folderUrlOf = (id) => 'https://drive.google.com/drive/folders/' + id;

// Same rules as /api/ticket: lifetime codes may only use "<their folder name> · <event name>", others only their own folder.
export function resolveFolder({ folderPrefix, folderKey }, asked) {
  asked = String(asked || '').trim();
  if (folderPrefix) {
    const pre = folderPrefix + ' · ';
    const ev = asked.startsWith(pre) ? asked.slice(pre.length) : '';
    if (!ev || cleanEventName(ev) !== ev) return { error: 'Type an event name using letters and numbers.', status: 400 };
    return { folder: (pre + ev).slice(0, 120) };
  }
  if (!folderKey || asked !== folderKey) return { error: 'This booth can only use its own event folder.', status: 403 };
  return { folder: String(folderKey).slice(0, 120) };
}

function pruneFolders(rec) {
  const names = Object.keys(rec.folders || {});
  if (names.length <= MAX_FOLDERS) return;
  names.sort((a, b) => (rec.folders[a].at || 0) - (rec.folders[b].at || 0));
  for (const n of names.slice(0, names.length - MAX_FOLDERS)) delete rec.folders[n];
}

// The event folder (and the "photobooth4u" folder around it) in the renter's Drive, made when first needed.
// -> { token, exp, folderId, folderUrl, folderName, subs }
export async function prepareEvent(key, folderName) {
  const acc = await getAccess(key);
  const rec = await readConn(key);
  if (!rec) throw new GdError('revoked', 'No Google account is connected.');
  rec.folders = rec.folders || {};
  let changed = false;
  let rootId = rec.root && rec.root.id;
  if (!(rootId && await folderAlive(acc.token, rootId))) {
    rootId = await findOrCreateFolder(acc.token, ROOT_NAME, null);
    rec.root = { id: rootId }; rec.folders = {}; changed = true;
  }
  let f = rec.folders[folderName];
  if (!(f && await folderAlive(acc.token, f.id))) {
    f = rec.folders[folderName] = { id: await findOrCreateFolder(acc.token, folderName, rootId), subs: {}, at: Date.now() };
    changed = true;
  }
  if (!(f.subs.Prints && await folderAlive(acc.token, f.subs.Prints))) {   // the first print's upload then finds its folder ready
    f.subs.Prints = await findOrCreateFolder(acc.token, 'Prints', f.id); changed = true;
  }
  if (changed) { pruneFolders(rec); await gdStore().setJSON(recKey(key), rec); }
  return { token: acc.token, exp: acc.exp, folderId: f.id, folderUrl: folderUrlOf(f.id), folderName, subs: { ...f.subs } };
}

// One sort sub-folder (Solo Shots, GIFs...) of the event folder, made when its first file arrives.
export async function prepareSub(key, folderName, cat) {
  if (!CATS.includes(cat)) throw new GdError('bad', 'Unknown folder.');
  const base = await prepareEvent(key, folderName);
  if (base.subs[cat]) return { id: base.subs[cat], token: base.token, exp: base.exp };
  const rec = await readConn(key);
  const f = rec.folders[folderName];
  f.subs[cat] = await findOrCreateFolder(base.token, cat, f.id);
  await gdStore().setJSON(recKey(key), rec);
  return { id: f.subs[cat], token: base.token, exp: base.exp };
}
