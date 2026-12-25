// Same tablet, new code: templates stay and are saved to the new code (protected/src/ui/keep-templates.js).
// Run: node scripts/test-new-code-templates.mjs
// Runs the functions of the BUILT page on a pretend tablet storage, and the real /api/setup on a local @netlify/blobs store.
import { readFileSync, mkdtempSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateKeyPairSync } from 'node:crypto';

const repo = process.cwd();
const url = (p) => pathToFileURL(join(repo, p)).href;
const html = readFileSync(join(repo, 'protected/booth.html'), 'utf8').replace(/\r\n/g, '\n');
let fails = 0;
const check = (name, ok, extra) => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok || extra === undefined ? '' : '  ' + JSON.stringify(extra).slice(0, 300))); if (!ok) fails++; };
// Text between two lines of the page.
const cut = (from, to) => { const a = html.indexOf(from), b = html.indexOf(to, a + 1); if (a < 0 || b < 0) throw new Error('not in the page: ' + (a < 0 ? from : to)); return html.slice(a, b); };

const lib = cut('      function framesAccountBase() {', '      function framesCacheLocal() {');
const keep = cut('      function keepTemplatesOn() {', '      var framesLoadPromise = startAccountFrames();');
const sync = cut('      function syncedAssetsKey() {', '      function collectAllAssetIds(root) {') + cut('      var _assetPushing = {};', '      async function addAsset(');
const id = (n) => 'aTemplate' + String(n).padStart(10, '0');
const F = (n, at) => ({ id: id(n), name: 'f' + n, savedAt: at || n, spots: [{ x: 0, y: 0, w: 1, h: 1 }] });
const T = (n, back) => ({ id: id(n), n: 't' + n, t: 'card', s: [[0, 0, 1, 1]], ...(back ? { b: { id: id(back) } } : {}) });
const licence = (code) => 'PB4U-LIC1.' + Buffer.from(JSON.stringify({ code: 'PB-••••-••••-' + code })).toString('base64url') + '.x';

function tablet(store, pics) {
  const ls = { get length() { return Object.keys(store).length; }, key: (i) => Object.keys(store)[i] ?? null, getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } };
  return (folder, o = {}) => {
    const env = { log: [], toasts: [], saved: 0 };
    const src = `
      var myFrames = [], frameTomb = {}, myTpls = [], MAX_FRAMES = 100, MAX_TPLS = 30, setupServerSeen = ${o.server !== false}, setupProfiles = O.profiles || [], ASSETS = {};
      var TABLET_LOCAL = ${o.app !== false}, LANREMOTE = false;
      var okFrameAssetId = function (x) { return /^a[A-Za-z0-9]{8,32}$/.test(x); }, sanitizeFrameObj = function (f) { return f && okFrameAssetId(f.id) ? f : null; }, serializeFramesList = function (l) { return l; };
      var canSyncServer = function () { return true; }, setupBody = function (x) { return JSON.stringify(x); }, getAppAuth = function () { return { licence: O.licence || '', mid: 'x' }; };
      var idbAssetGet = async function (ids) { var r = {}; ids.forEach(function (i) { if (PICS[i]) r[i] = PICS[i]; }); return r; };
      var boothDb = async function () { if (O.noDb) throw new Error('no store'); return { transaction: function () { return { objectStore: function () { return { getAllKeys: function () { var r = { result: Object.keys(PICS) }; setTimeout(function () { r.onsuccess(); }, 1); return r; } }; } }; } }; };
      var localSetupKey = function () { return 'pb_setup:' + framesAccountBase() + '|event'; };
      var tplsSnapshot = function () { return myTpls; }, applyTplsSetup = function (a) { myTpls = a; }, btTplChanged = function () {}, ensureAssets = async function () {}, showToast = function (t) { ENV.toasts.push(t); };
      var collectAllAssetIds = function (x) { return (JSON.stringify(x).match(/"aTemplate\\d{10}"/g) || []).map(function (s) { return s.slice(1, -1); }); }, frameAssetIds = function (l) { return l.map(function (f) { return f.id; }); };
      var saveSetupNow = async function () { ENV.saved++; localStorage.setItem(localSetupKey(), JSON.stringify({ updatedAt: Date.now(), settings: { tpls: myTpls, frames: myFrames } })); };
      var pushAsset = async function (id, url) { ENV.log.push(id); if (O.offline) return { ok: false, offline: true }; await new Promise(function (r) { setTimeout(r, 2); }); markAssetSynced(id); return { ok: true }; };
      var loadAccountFrames = async function () { var l = framesReadLocal(); myFrames = l.list; frameTomb = l.tomb; return true; };
      var own = JSON.parse(localStorage.getItem(localSetupKey()) || 'null'); if (own) myTpls = own.settings.tpls || [];
      ${lib}\n${sync}\n${keep}
      return { start: startAccountFrames, cards: keepCardTemplates, syncPendingAssets: syncPendingAssets, send: sendMissingPictures, check: checkCodePictures,
        frames: function () { return myFrames.map(function (f) { return f.id; }); }, tpls: function () { return myTpls; }, stored: function () { return framesReadLocal().list.map(function (f) { return f.id; }); } };`;
    const api = new Function('localStorage', 'window', 'fetch', 'PICS', 'O', 'ENV', 'console', src)(ls, { __PB: { folderKey: folder } }, o.fetch || (async () => { throw new Error('offline'); }), pics, o, env, { warn() {} });
    return Object.assign(api, { env });
  };
}
const J = JSON.stringify;
const pics = {}; [1, 2, 3, 4, 5, 6, 7].forEach((n) => { pics[id(n)] = 'data:' + n; });
const base = () => ({
  'pb_frames:Old code': J({ frames: [F(1), F(2), F(9), F(3)], del: { [id(3)]: 99 } }), 'pb_frames:Old code:order': J({ on: true, ids: [] }), 'pb_frames:Old code#rescued': '1',
  'pb_setup:Old code|party': J({ updatedAt: 50, settings: { frames: [F(1)], tpls: [T(4, 5), T(9)] } }), 'pb_setup:Old code|older': J({ updatedAt: 5, settings: { tpls: [T(6)] } }), 'pb_setup:Old code|party#img': 'x', 'pb_setup:Old code|party#dirty': '1'
});

// ---- the tablet app ----
let store = base(), open = tablet(store, pics), t = open('New code'), before = J(store);
await t.start(); await t.cards();
check('frames of the old code are here: not the deleted one, not one without its picture', J(t.frames()) === J([id(1), id(2)]), t.frames());
check('card template with its back; only from the newest setup, only with a picture', t.tpls().length === 1 && t.tpls()[0].id === id(4) && t.tpls()[0].b.id === id(5), t.tpls());
check('one message for all of them', t.env.toasts.length === 1 && /3 templates/.test(t.env.toasts[0]), t.env.toasts);
check('the old code’s own list is untouched', Object.entries(JSON.parse(before)).every(([k, v]) => store[k] === v));
const saves = t.env.saved;
t = open('New code'); await t.start(); await t.cards();
check('a restart changes nothing and stays quiet', J(t.frames()) === J([id(1), id(2)]) && t.tpls().length === 1 && !t.env.toasts.length && t.env.saved === 0 && saves === 1);

store['pb_frames:New code'] = J({ frames: [F(2)], del: {} });     // deleted elsewhere, no trace left
store['pb_setup:New code|event'] = J({ updatedAt: 1, settings: { tpls: [] } });
t = open('New code'); await t.start(); await t.cards();
check('what was deleted in the new code does not come back', J(t.frames()) === J([id(2)]) && t.tpls().length === 0, [t.frames(), t.tpls()]);
store['pb_frames:New code'] = J({ frames: [F(2), F(7)], del: {} });
t = open('Old code'); await t.start();
check('back to the old code: its own frames plus the one added in between', J(t.frames()) === J([id(1), id(2), id(9), id(7)]), t.frames());

store = base(); store['pb_frames:New code'] = J({ frames: [{ ...F(1), name: 'renamed', savedAt: 1 }], del: { [id(2)]: 5 } }); open = tablet(store, pics); t = open('New code'); await t.start();
check('a frame the code already has is not changed, a removed one stays removed', J(t.frames()) === J([id(1)]) && JSON.parse(store['pb_frames:New code']).frames[0].name === 'renamed', t.frames());

store = { 'pb_setup:Very old code': J({ updatedAt: 1, settings: { frames: [F(1)] } }), 'pb_setup:Very old code|a': J({ updatedAt: 2, settings: { frames: [F(2)] } }) }; t = tablet(store, pics)('New code'); await t.start();
check('an old code from before the frames library: taken from its setups', J(t.frames().sort()) === J([id(1), id(2)]), t.frames());

store = { 'pb_frames:Old code': J({ frames: Array.from({ length: 100 }, (_, i) => F(i + 100)), del: {} }), 'pb_frames:New code': J({ frames: [F(1), F(2)], del: {} }) };
const many = { ...pics }; for (let i = 100; i < 200; i++) many[id(i)] = 'x'; t = tablet(store, many)('New code'); await t.start();
check('never more than 100, the code’s own stay first', t.frames().length === 100 && t.frames()[0] === id(1) && t.frames()[1] === id(2), t.frames().length);

store = base(); t = tablet(store, pics)('New code', { noDb: true }); await t.start(); await t.cards();
check('storage does not answer: the booth opens as before and tries again next time', !t.frames().length && !Object.keys(store).some((k) => k.startsWith('pb_tpl_kept')), Object.keys(store));
t = tablet(store, pics)('New code', { server: false }); await t.start(); await t.cards();
check('brand-new code, server not reached yet: frames now, card templates at the next start', t.frames().length === 2 && !t.tpls().length && t.env.saved === 0);
store = base(); t = tablet(store, pics)('New code', { app: false }); await t.start(); await t.cards();
check('a browser or the laptop: nothing is brought over', !t.frames().length && !t.tpls().length && !t.env.toasts.length);
store = { 'pb_frames:New code': J({ frames: [F(1)], del: {} }) }; t = tablet(store, pics)('New code'); await t.start(); await t.cards();
check('one code only: nothing new is written', J(t.frames()) === J([id(1)]) && !t.env.toasts.length && !store['pb_tpl_kept:New code']);

// ---- pictures: once each, and really in the code ----
store = {}; t = tablet(store, pics)('A', { licence: licence('AAAA') });
await Promise.all([t.syncPendingAssets([id(1), id(2), id(3)]), t.syncPendingAssets([id(3), id(2), id(1), id(4)])]);
check('two saves at the same time send each picture once', J([...t.env.log].sort()) === J([1, 2, 3, 4].map(id)), t.env.log);
t = tablet(store, pics)('A', { licence: licence('AAAA') }); await t.syncPendingAssets([id(1)]);
check('same code: nothing is sent again', !t.env.log.length);

const { BlobsServer } = await import(url('node_modules/@netlify/blobs/dist/server.js'));
const blobs = new BlobsServer({ directory: mkdtempSync(join(tmpdir(), 'pb-newcode-')), token: 't', port: 0, logger: () => {} });
const { port } = await blobs.start();
process.env.NETLIFY_BLOBS_CONTEXT = Buffer.from(J({ edgeURL: 'http://localhost:' + port, uncachedEdgeURL: 'http://localhost:' + port, token: 't', siteID: 's' })).toString('base64');
process.env.TOKEN_SECRET = 'x'.repeat(40); process.env.ADMIN_PASSWORD = 'test-admin-pw';
process.env.PB_LICENSE_KEY = generateKeyPairSync('ed25519').privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64');
const admin = (await import(url('netlify/functions/admin.mjs'))).default, license = (await import(url('netlify/functions/license.mjs'))).default, setup = (await import(url('netlify/functions/setup.mjs'))).default;
let ip = 0;
const call = async (fn, body, auth) => { const r = await fn(new Request('http://x/api', { method: 'POST', headers: { 'content-type': 'application/json', ...(auth ? { authorization: 'Bearer ' + auth } : {}) }, body: J(body) }), { ip: '10.9.0.' + (++ip % 250) }); return { status: r.status, ...(await r.json().catch(() => ({}))) }; };
const tok = (await call(admin, { action: 'login', password: 'test-admin-pw' })).token;
const code = (await call(admin, { action: 'create', days: 3, label: 'A', folderName: 'A', maxDevices: 2, offlineOpt: true, appMode: 'both' }, tok)).created[0].code;
const a = await call(license, { action: 'activate', code, mid: 'TABL-AAAA-1111-0001', name: 'Tab', os: 'android', ver: '1.2.126' });
const me = { licence: a.licence, mid: 'TABL-AAAA-1111-0001' };
const PNG = 'data:image/png;base64,iVBORw0KGgo=';
await call(setup, { action: 'asset-put', id: id(2), data: PNG, ...me });
let have = await call(setup, { action: 'asset-have', ids: [id(1), id(2), 'bad'], ...me });
check('server: says which pictures the code has', have.ok && J(have.have) === J([id(2)]), have);
check('server: nothing for a stranger', (await call(setup, { action: 'asset-have', ids: [id(2)] })).status === 401);
const net = (h) => async (_u, o) => { const r = await h(JSON.parse(o.body)); return { ok: r.status === 200, status: r.status, json: async () => r }; };
const real = net((b) => call(setup, { ...b, ...me }));
t = tablet(store, pics)('A', { licence: licence('BBBB'), fetch: real }); await t.syncPendingAssets([1, 2, 3, 4].map(id));
check('new code, same folder name: only the pictures it lacks are sent', J([...t.env.log].sort()) === J([1, 3, 4].map(id)), t.env.log);
t = tablet(store, pics)('A', { licence: licence('CCCC') }); await t.syncPendingAssets([id(1)]);
check('no internet while asking: asked again later, not forgotten', store['pb_assets_code:A'] === 'BBBB');
t = tablet(store, pics)('A', { licence: licence('CCCC'), fetch: net(async () => ({ status: 400 })) }); await t.syncPendingAssets([id(1)]);
check('a server that does not know the question: the changed code gets them all', J(t.env.log) === J([id(1)]) && store['pb_assets_code:A'] === 'CCCC', t.env.log);
store = { 'pb_assets_synced:A': J({ [id(1)]: 1 }) }; t = tablet(store, pics)('A', { licence: licence('AAAA'), fetch: net(async () => ({ status: 400 })) }); await t.syncPendingAssets([id(1)]);
check('...and the first start after the update sends nothing again', !t.env.log.length && store['pb_assets_code:A'] === 'AAAA', t.env.log);

store = {}; const O = { licence: licence('AAAA'), profiles: [{ settings: { overlay: id(5) } }], offline: true }; t = tablet(store, pics)('A', O);
await t.send(); O.offline = false; await t.send(); const sent = t.env.log.length; await t.send();
check('a profile picture that did not get through is sent when the internet is back, then left alone', J(t.env.log) === J([id(5), id(5)]) && t.env.log.length === sent, t.env.log);

// ---- wiring ----
check('page: the library starts through startAccountFrames, card templates after the setup', /var framesLoadPromise = startAccountFrames\(\);/.test(html) && /setupLoadPromise\.then\(keepCardTemplates, keepCardTemplates\);/.test(html));
check('page: missing pictures are sent with the regular sync', /\n\s+sendMissingPictures\(\);/.test(html));
await blobs.stop();
console.log(fails ? fails + ' FAILED' : 'ALL PASSED'); process.exit(fails ? 1 : 0);
