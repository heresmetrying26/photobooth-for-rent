// "Save a copy to my own Google Drive" (Setup > Share > Connect Google account): the website side.
// Run from the repo root: node scripts/test-gdrive-connect.mjs
// A REAL local @netlify/blobs store stands in for the website's storage; Google (sign-in, token refresh and Drive) is a stand-in
// inside this script. Nothing here talks to real Google, so the real sign-in screens and a real Drive stay unchecked.
import { pathToFileURL } from 'node:url';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const repo = process.argv[2] || process.cwd();
const url = (p) => pathToFileURL(join(repo, p)).href;

const { BlobsServer } = await import(url('node_modules/@netlify/blobs/dist/server.js'));
const server = new BlobsServer({ directory: mkdtempSync(join(tmpdir(), 'pb-gd-')), token: 'test-token', port: 0, logger: () => {} });
const { port } = await server.start();
process.env.NETLIFY_BLOBS_CONTEXT = Buffer.from(JSON.stringify({ edgeURL: 'http://localhost:' + port, uncachedEdgeURL: 'http://localhost:' + port, token: 'test-token', siteID: 'test-site' })).toString('base64');
process.env.ADMIN_PASSWORD = 'test-admin-pw';
process.env.TOKEN_SECRET = 't'.repeat(40);
process.env.UPLOAD_SECRET = 'u'.repeat(40);
process.env.URL = 'https://photobooth4u.netlify.app';
process.env.GOOGLE_OAUTH_CLIENT_ID = 'client-id-123.apps.googleusercontent.com';
process.env.GOOGLE_OAUTH_CLIENT_SECRET = 'client-secret-xyz';

// ---------------- Google, as a stand-in ----------------
const realFetch = globalThis.fetch;
const files = new Map();                 // id -> { id, name, parent, trashed }
const created = [];                      // folders made, in order
const revoked = [];                      // refresh tokens sent to Google's revoke address
let nid = 0, atN = 0, grantedScope = 'openid email https://www.googleapis.com/auth/drive.file', refreshRevoked = false, refreshCalls = 0;
const R = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json' } });
const jwt = (o) => 'x.' + Buffer.from(JSON.stringify(o)).toString('base64url') + '.y';
function google(u, init) {
  const url = new URL(u), method = (init.method || 'GET').toUpperCase();
  if (url.host === 'oauth2.googleapis.com' && url.pathname === '/token') {
    const p = new URLSearchParams(String(init.body));
    if (p.get('client_id') !== process.env.GOOGLE_OAUTH_CLIENT_ID || p.get('client_secret') !== process.env.GOOGLE_OAUTH_CLIENT_SECRET) return R({ error: 'invalid_client' }, 401);
    if (p.get('grant_type') === 'authorization_code') {
      if (p.get('code') !== 'GOODCODE') return R({ error: 'invalid_grant' }, 400);
      return R({ access_token: 'AT-' + (++atN), refresh_token: 'RT1', expires_in: 3600, scope: grantedScope, id_token: jwt({ email: 'Maria@Gmail.com' }) });
    }
    refreshCalls++;
    if (refreshRevoked || p.get('refresh_token') !== 'RT1') return R({ error: 'invalid_grant', error_description: 'Token has been expired or revoked.' }, 400);
    return R({ access_token: 'AT-' + (++atN), expires_in: 3600 });
  }
  if (url.host === 'oauth2.googleapis.com' && url.pathname === '/revoke') { revoked.push(url.searchParams.get('token')); return R({}); }
  if (url.host === 'www.googleapis.com') {
    const auth = (init.headers && (init.headers.authorization || init.headers.Authorization)) || '';
    if (!/^Bearer AT-\d+$/.test(auth)) return R({ error: { code: 401, message: 'Invalid Credentials' } }, 401);
    const one = /^\/drive\/v3\/files\/([^/]+)$/.exec(url.pathname);
    if (method === 'GET' && one) {
      const f = files.get(decodeURIComponent(one[1]));
      return f ? R({ id: f.id, trashed: !!f.trashed }) : R({ error: { code: 404, message: 'File not found' } }, 404);
    }
    if (method === 'GET' && url.pathname === '/drive/v3/files') {
      const q = url.searchParams.get('q') || '';
      const name = (/name='((?:[^'\\]|\\.)*)'/.exec(q) || [])[1];
      const parent = (/'([^']+)' in parents/.exec(q) || [])[1];
      const want = name === undefined ? undefined : name.replace(/\\(.)/g, '$1');
      return R({ files: [...files.values()].filter((f) => !f.trashed && f.name === want && f.parent === parent).map((f) => ({ id: f.id })) });
    }
    if (method === 'POST' && url.pathname === '/drive/v3/files') {
      const b = JSON.parse(init.body);
      const id = 'FOLDER' + String(++nid).padStart(10, '0');
      files.set(id, { id, name: b.name, parent: (b.parents && b.parents[0]) || 'root', trashed: false });
      created.push(b.name);
      return R({ id });
    }
  }
  return R({ error: 'unexpected ' + method + ' ' + u }, 500);
}
globalThis.fetch = (input, init) => {
  const u = typeof input === 'string' ? input : (input && input.url) || String(input);
  return /^https:\/\/(oauth2\.googleapis\.com|www\.googleapis\.com|accounts\.google\.com)/.test(u) ? Promise.resolve(google(u, init || {})) : realFetch(input, init);
};

// ---------------- the website functions ----------------
const core = await import(url('netlify/lib/core.mjs'));
const G = await import(url('netlify/lib/gdrive.mjs'));
const admin = (await import(url('netlify/functions/admin.mjs'))).default;
const redeem = (await import(url('netlify/functions/redeem.mjs'))).default;
const gd = (await import(url('netlify/functions/gdrive.mjs'))).default;
let ipn = 0;
const post = async (fn, body, auth) => {
  const r = await fn(new Request('https://photobooth4u.netlify.app/api/x', { method: 'POST', headers: { 'content-type': 'application/json', ...(auth ? { authorization: 'Bearer ' + auth } : {}) }, body: JSON.stringify(body) }), { ip: '10.5.0.' + (++ipn % 250) });
  return { status: r.status, ...(await r.json().catch(() => ({}))) };
};
const call = (body) => post(gd, body);
const cb = async (qs) => { const r = await gd(new Request('https://photobooth4u.netlify.app/api/gdrive/callback?' + qs), { ip: '10.5.1.1' }); return { status: r.status, type: r.headers.get('content-type'), html: await r.text() }; };
let fails = 0;
const check = (name, ok, extra) => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok || extra === undefined ? '' : '  ' + JSON.stringify(extra).slice(0, 300))); if (!ok) fails++; };

const T = (await post(admin, { action: 'login', password: 'test-admin-pw' })).token;
const rent = (await post(admin, { action: 'create', days: 30, label: 'Santos', folderName: 'Santos Wedding', maxDevices: 2 }, T)).created[0];
const life = (await post(admin, { action: 'create', lifetime: true, label: 'Renter', maxDevices: 2 }, T)).created[0];
const tokR = (await post(redeem, { code: rent.code, deviceId: 'dev-r' })).token;
const tokL = (await post(redeem, { code: life.code, deviceId: 'dev-l' })).token;
check('(setup) two codes and their booth tokens', !!(tokR && tokL), [rent, life]);
const A = (extra) => ({ token: tokR, deviceId: 'dev-r', ...extra });
const L = (extra) => ({ token: tokL, deviceId: 'dev-l', ...extra });

// ---- nothing connected yet ----
let s = await call(A({ action: 'status' }));
check('status: available, not connected', s.ok && s.available === true && s.connected === false, s);
check('status needs a valid booth sign-in', (await call({ action: 'status', token: 'nope', deviceId: 'dev-r' })).status === 401);
let pre = await call(A({ action: 'prepare', folderKey: 'Santos Wedding' }));
check('prepare before connecting says so', pre.ok === false && pre.code === 'revoked', pre);

// ---- not set up by the owner yet: the booth just hides the card ----
const idSave = process.env.GOOGLE_OAUTH_CLIENT_ID;
delete process.env.GOOGLE_OAUTH_CLIENT_ID;
s = await call(A({ action: 'status' }));
check('no Google app set up: available false (card stays hidden)', s.ok && s.available === false, s);
const st0 = await call(A({ action: 'start' }));
check('no Google app set up: start is refused plainly', st0.status === 503 && st0.code === 'not-configured', st0);
process.env.GOOGLE_OAUTH_CLIENT_ID = idSave;

// ---- sign-in ----
const start = await call(A({ action: 'start' }));
check('start gives a Google sign-in address', start.ok && /^https:\/\/accounts\.google\.com\/o\/oauth2\/v2\/auth\?/.test(start.url), start);
const q = new URL(start.url).searchParams;
check('sign-in asks for Drive file access only (plus who they are)', q.get('scope') === 'openid email https://www.googleapis.com/auth/drive.file' && !/drive(?!\.file)/.test(q.get('scope').replace('drive.file', '')), q.get('scope'));
check('sign-in asks for a long-lasting token and lets them pick an account', q.get('access_type') === 'offline' && /select_account/.test(q.get('prompt')) && /consent/.test(q.get('prompt')));
check('sign-in returns to our callback', q.get('redirect_uri') === 'https://photobooth4u.netlify.app/api/gdrive/callback' && q.get('client_id') === process.env.GOOGLE_OAUTH_CLIENT_ID);
const state = q.get('state');
const sp = G.readState(state);
check('state names this code and expires soon', sp && sp.k === rent.key && sp.exp > Date.now() && sp.exp <= Date.now() + 16 * 60000, sp);

let r = await cb('error=access_denied&state=' + encodeURIComponent(state));
check('they said Cancel: nothing connected, friendly page', r.status === 200 && /text\/html/.test(r.type) && /Nothing was connected/.test(r.html));
r = await cb('code=GOODCODE&state=' + encodeURIComponent(state + 'x'));
check('a tampered state is refused', /This link has expired/.test(r.html));
r = await cb('code=GOODCODE&state=' + encodeURIComponent(G.signState({ k: rent.key, exp: Date.now() - 1000 })));
check('an old state is refused', /This link has expired/.test(r.html));
r = await cb('code=GOODCODE');
check('no state at all is refused', /This link has expired/.test(r.html));
check('...and none of that connected anything', (await call(A({ action: 'status' }))).connected === false);

grantedScope = 'openid email';
r = await cb('code=GOODCODE&state=' + encodeURIComponent(state));
check('Drive box left unticked: says which box', /One box was left unticked/.test(r.html) && /Drive box/.test(r.html), r.html.slice(0, 200));
grantedScope = 'openid email https://www.googleapis.com/auth/drive.file';
check('...and nothing is connected', (await call(A({ action: 'status' }))).connected === false);

r = await cb('code=BADCODE&state=' + encodeURIComponent(state));
check('Google refuses the code: plain error page', /Could not connect/.test(r.html) && !/Connected as/.test(r.html));

r = await cb('code=GOODCODE&state=' + encodeURIComponent(state));
check('sign-in done: page names the account', r.status === 200 && /Google account connected/.test(r.html) && /Connected as maria@gmail\.com/.test(r.html), r.html.slice(0, 300));
s = await call(A({ action: 'status' }));
check('status: connected as that account', s.connected === true && s.email === 'maria@gmail.com' && !s.needsReconnect, s);

const raw = await G.gdStore().get('c:' + rent.key, { type: 'json' });
check('the refresh token is saved encrypted, not as text', raw && /^v1\./.test(raw.refresh) && !JSON.stringify(raw).includes('RT1') && G.decryptSecret(raw.refresh) === 'RT1', raw && { ...raw, refresh: '…' });
check('another code is not connected by it', (await call(L({ action: 'status' }))).connected === false);

// ---- the event folder in THEIR Drive ----
const p1 = await call(A({ action: 'prepare', folderKey: 'Santos Wedding' }));
check('prepare: an upload token and the folder', p1.ok && /^AT-\d+$/.test(p1.token) && p1.exp > Date.now() + 30 * 60000 && /^https:\/\/drive\.google\.com\/drive\/folders\/FOLDER/.test(p1.folderUrl), p1);
check('prepare: made photobooth4u > Santos Wedding > Prints', created.join('|') === 'photobooth4u|Santos Wedding|Prints', created);
check('prepare: the folders are nested as asked', (() => { const ev = files.get(p1.folderId), root = files.get(ev.parent), pr = files.get(p1.subs.Prints); return root.name === 'photobooth4u' && root.parent === 'root' && pr.parent === p1.folderId; })());
const n0 = created.length;
const p2 = await call(A({ action: 'prepare', folderKey: 'Santos Wedding' }));
check('prepare again reuses everything (nothing new made)', p2.ok && p2.folderId === p1.folderId && created.length === n0, created);
check('prepare for another event name is refused', (await call(A({ action: 'prepare', folderKey: 'Somebody Else' }))).status === 403);

const so = await call(A({ action: 'sub', folderKey: 'Santos Wedding', cat: 'Solo Shots' }));
check('sub: Solo Shots made inside the event folder', so.ok && files.get(so.id).name === 'Solo Shots' && files.get(so.id).parent === p1.folderId, so);
const so2 = await call(A({ action: 'sub', folderKey: 'Santos Wedding', cat: 'Solo Shots' }));
check('sub: asking again gives the same folder', so2.ok && so2.id === so.id && created.filter((n) => n === 'Solo Shots').length === 1);
const bad = await call(A({ action: 'sub', folderKey: 'Santos Wedding', cat: '../../Everything' }));
check('sub: an unknown folder name is refused', bad.ok === false && bad.code === 'bad', bad);

// a folder the renter deleted is made again
files.get(p1.folderId).trashed = true;
const p3 = await call(A({ action: 'prepare', folderKey: 'Santos Wedding' }));
check('the renter trashed the event folder: a new one is made', p3.ok && p3.folderId !== p1.folderId && files.get(p3.folderId).name === 'Santos Wedding' && Object.keys(p3.subs).join() === 'Prints', p3);
check('...inside the same photobooth4u folder', files.get(p3.folderId).parent === files.get(p1.folderId).parent && created.filter((n) => n === 'photobooth4u').length === 1);

// lifetime code: "<their name> · <event>" only
const lp = await call(L({ action: 'prepare', folderKey: 'Renter · Cruz Debut' }));
check('lifetime code: its own event name is fine (needs its own connection)', lp.ok === false && lp.code === 'revoked', lp);
check('lifetime code: someone else’s prefix is refused', (await call(L({ action: 'prepare', folderKey: 'Somebody · Cruz Debut' }))).status === 400);
check('lifetime code: a link as an event name is refused', (await call(L({ action: 'prepare', folderKey: 'Renter · https://evil.example/x?y=1' }))).status === 400);
check('folder name rule matches /api/ticket', G.resolveFolder({ folderPrefix: 'Renter' }, 'Renter · Cruz Debut').folder === 'Renter · Cruz Debut' && G.resolveFolder({ folderKey: 'Santos Wedding' }, 'Santos Wedding').folder === 'Santos Wedding');

// ---- the sign-in is lost (renter removed the app in their Google account) ----
G.forgetAccess(rent.key);
const callsBefore = refreshCalls;
refreshRevoked = true;
const lost = await call(A({ action: 'prepare', folderKey: 'Santos Wedding' }));
check('Google says the sign-in is gone: booth is told to connect again', lost.ok === false && lost.code === 'revoked' && refreshCalls === callsBefore + 1, lost);
s = await call(A({ action: 'status' }));
check('status: needs reconnect, not "connected"', s.connected === false && s.needsReconnect === true && s.email === 'maria@gmail.com', s);
const again = await call(A({ action: 'prepare', folderKey: 'Santos Wedding' }));
check('...and asking again does not hammer Google', again.code === 'revoked' && refreshCalls === callsBefore + 1);
refreshRevoked = false;
const st2 = await call(A({ action: 'start' }));
r = await cb('code=GOODCODE&state=' + encodeURIComponent(new URL(st2.url).searchParams.get('state')));
s = await call(A({ action: 'status' }));
check('connecting again fixes it', /Google account connected/.test(r.html) && s.connected === true && !s.needsReconnect, s);
const nA = created.length;
const p4 = await call(A({ action: 'prepare', folderKey: 'Santos Wedding' }));
check('same Google account again: the folders are still known', p4.ok && p4.folderId === p3.folderId && created.length === nA, p4);

// a token Google would refuse (old / wrong) with a still-valid saved token: refresh works
G.forgetAccess(rent.key);
const p5 = await call(A({ action: 'prepare', folderKey: 'Santos Wedding' }));
check('after an hour the saved token gives a new upload token', p5.ok && p5.token !== p4.token, p5);

// ---- disconnect ----
const dis = await call(A({ action: 'disconnect' }));
check('disconnect: told Google to forget the app', dis.ok && dis.was === true && revoked.includes('RT1'), revoked);
s = await call(A({ action: 'status' }));
check('disconnect: not connected any more', s.connected === false && !s.needsReconnect && (await G.gdStore().get('c:' + rent.key)) === null);
check('disconnect: no upload token any more', (await call(A({ action: 'prepare', folderKey: 'Santos Wedding' }))).code === 'revoked');
check('disconnect twice is harmless', (await call(A({ action: 'disconnect' }))).ok === true);

// ---- the second code connects on its own ----
const stL = await call(L({ action: 'start' }));
await cb('code=GOODCODE&state=' + encodeURIComponent(new URL(stL.url).searchParams.get('state')));
const lp2 = await call(L({ action: 'prepare', folderKey: 'Renter · Cruz Debut' }));
check('lifetime code: connected, its event folder is made', lp2.ok && files.get(lp2.folderId).name === 'Renter · Cruz Debut', lp2);
check('the first code is still disconnected', (await call(A({ action: 'status' }))).connected === false);

// ---- method rules ----
const getRes = await gd(new Request('https://photobooth4u.netlify.app/api/gdrive'), { ip: '10.5.2.2' });
check('GET /api/gdrive is not allowed', getRes.status === 405);
const postCb = await gd(new Request('https://photobooth4u.netlify.app/api/gdrive/callback', { method: 'POST', body: '{}' }), { ip: '10.5.2.2' });
check('POST to the callback is not allowed', postCb.status === 405);

// ---- the files the desktop app copies: the new library must not be needed by the laptop's own server ----
const prep = readFileSync(join(repo, 'desktop', 'scripts', 'prepare.mjs'), 'utf8');
check('(laptop) the laptop app does not import the Google Drive library', !/gdrive/.test(prep) && !/gdrive/.test(readFileSync(join(repo, 'desktop', 'main.mjs'), 'utf8').replace(/'\/api\/gdrive'/g, '')));

globalThis.fetch = realFetch;
await server.stop();
console.log(fails ? '\n' + fails + ' CHECK(S) FAILED' : '\nALL CHECKS PASSED');
process.exit(fails ? 1 : 0);
