// Online mode of the standalone 360 Arm Cam app (iPhone): the whole way of a guest's video, without a phone.
// Run from the repo root: node scripts/test-spin-online.mjs
// Real parts: netlify/functions (license, ticket, guestview) on a local @netlify/blobs store, and apps-script/upload.gs on a
// fake Google Drive. The phone's calls are made here the way SpinOnline.swift makes them. Swift itself is compiled by CI only,
// and real Google Drive speed is not measured.
import { strict as assert } from 'node:assert';
import { pathToFileURL } from 'node:url';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHmac, generateKeyPairSync, randomBytes } from 'node:crypto';
import vm from 'node:vm';

const repo = process.cwd();
const url = (p) => pathToFileURL(join(repo, p)).href;
const read = (p) => readFileSync(join(repo, p), 'utf8').replace(/\r\n/g, '\n');
let n = 0;
const ok = (name) => { n++; console.log('PASS: ' + name); };

const { BlobsServer } = await import(url('node_modules/@netlify/blobs/dist/server.js'));
const server = new BlobsServer({ directory: mkdtempSync(join(tmpdir(), 'pb-so-')), token: 'test-token', port: 0, logger: () => {} });
const { port } = await server.start();
process.env.NETLIFY_BLOBS_CONTEXT = Buffer.from(JSON.stringify({ edgeURL: 'http://localhost:' + port, uncachedEdgeURL: 'http://localhost:' + port, token: 'test-token', siteID: 'test-site' })).toString('base64');
process.env.TOKEN_SECRET = 't'.repeat(40);
process.env.UPLOAD_SECRET = 'u'.repeat(40);
process.env.ADMIN_PASSWORD = 'test-admin-pw';
process.env.URL = 'https://photobooth4u.netlify.app';
process.env.PB_LICENSE_KEY = generateKeyPairSync('ed25519').privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64');

const core = await import(url('netlify/lib/core.mjs'));
const lic = await import(url('netlify/lib/license.mjs'));
const ticketFn = (await import(url('netlify/functions/ticket.mjs'))).default;
const guestFn = (await import(url('netlify/functions/guestview.mjs'))).default;
const adminFn = (await import(url('netlify/functions/admin.mjs'))).default;
const eventsFn = (await import(url('netlify/functions/events.mjs'))).default;
const call = async (fn, path, body) => {
  const r = await fn(new Request('https://photobooth4u.netlify.app' + path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}));
  return { status: r.status, body: await r.json() };
};

// ---------------- fake Google Drive under the real relay ----------------
let seq = 0; const nodes = new Map();
const mk = (name, parent, kind, extra = {}) => { const x = { id: 'ID' + String(++seq).padStart(12, '0') + 'abcdefgh', name, parent, kind, kids: [], trashed: false, at: Date.now(), ...extra }; nodes.set(x.id, x); if (parent) parent.kids.push(x); return x; };
const it = (a) => { let i = 0; return { hasNext: () => i < a.length, next: () => a[i++] }; };
const F = (x) => ({ getId: () => x.id, getName: () => x.name, isTrashed: () => x.trashed, getMimeType: () => x.mime, getSize: () => x.bytes.length, getDateCreated: () => new Date(x.at), setSharing: (a) => { x.access = a; } });
const D = (x) => ({
  getId: () => x.id, getName: () => x.name, isTrashed: () => x.trashed, getUrl: () => 'https://drive.google.com/drive/folders/' + x.id, setSharing: (a) => { x.access = a; }, getDescription: () => '',
  getParents: () => it(x.parent ? [D(x.parent)] : []), getFolders: () => it(x.kids.filter((k) => k.kind === 'dir').map(D)), getFoldersByName: (m) => it(x.kids.filter((k) => k.kind === 'dir' && k.name === m).map(D)),
  getFiles: () => it(x.kids.filter((k) => k.kind === 'file').map(F)), getFilesByName: (m) => it(x.kids.filter((k) => k.kind === 'file' && k.name === m).map(F)),
  createFolder: (m) => D(mk(m, x, 'dir')), createFile: (b) => F(mk(b.name, x, 'file', { mime: b.mime, bytes: b.bytes }))
});
const cache = new Map();
const gas = {
  console, JSON, Date, Math, parseInt, String, Error, RegExp, Array, Object, Number,
  DriveApp: { getFolderById: (id) => { const x = nodes.get(id); if (!x || x.kind !== 'dir') throw new Error('No item with the given ID could be found'); return D(x); }, Access: { ANYONE_WITH_LINK: 'link' }, Permission: { VIEW: 'view' } },
  PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => (k === 'UPLOAD_SECRET' ? process.env.UPLOAD_SECRET : null) }) },
  CacheService: { getScriptCache: () => ({ get: (k) => cache.get(k) || null, put: (k, v) => cache.set(k, v) }) },
  LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
  ContentService: { createTextOutput: (t) => ({ text: t, setMimeType() { return this; } }), MimeType: { JSON: 'json' } },
  Utilities: {
    Charset: { UTF_8: 'utf8' }, computeHmacSha256Signature: (d, k) => [...createHmac('sha256', k).update(d).digest()],
    base64EncodeWebSafe: (b) => Buffer.from(b).toString('base64url'), base64DecodeWebSafe: (s) => [...Buffer.from(s, 'base64url')],
    base64Decode: (s) => Buffer.from(s, 'base64'), newBlob: (bytes, mime, name) => ({ bytes, mime, name, getDataAsString: () => Buffer.from(bytes).toString('utf8') })
  }
};
vm.createContext(gas);
vm.runInContext(read('apps-script/upload.gs'), gas);
const root = mk('photobooth4u', null, 'dir'); nodes.delete(root.id); root.id = gas.ROOT_FOLDER_ID; nodes.set(root.id, root);
const relay = (text) => JSON.parse(gas.doPost({ postData: { contents: text } }).text);

// ---------------- codes ----------------
const store = core.licenses();
const mid = 'ABCD-EFGH-JKLM-NPQR';
async function code(key, extra) {
  const rec = { key, code: core.displayCode(key), label: 'Test360App', status: 'active', lifetime: true, expiresAt: core.LIFETIME_EXP, devices: [], extras: { spin360: true }, ...extra };
  await store.setJSON(key, rec);
  const issued = lic.spin360CompanionLicence(key, rec, { mid, name: 'iPhone', os: 'ios', ver: '1.0.17' }, Date.now(), false);
  await lic.saveMap(issued.lid, key, mid);
  return { licence: issued.licence, mid, rec };
}
const life = await code('PBAAAABBBBCCCC', {});
const book = await code('PBDDDDEEEEFFFF', { lifetime: false, folderName: 'Santos Wedding', expiresAt: Date.now() + 5 * 86400000 });
const sign = (c) => ({ licence: c.licence, mid: c.mid });

// ---------------- who may upload ----------------
let r = await call(ticketFn, '/api/ticket', { ...sign(life), event: 'Reyes Debut Dec 27 2026' });
assert.equal(r.status, 200, JSON.stringify(r.body));
assert.equal(r.body.folderKey, 'Test360App · Reyes Debut Dec 27 2026');
const lifeTicket = r.body;
ok('a Lifetime 360 code gets a ticket for its own album, named after the event');
r = await call(ticketFn, '/api/ticket', { ...sign(book), event: 'Anything Else' });
assert.equal(r.body.folderKey, 'Santos Wedding');
ok('a booking code always uses the booking\'s own folder, whatever event name the phone sends');
r = await call(ticketFn, '/api/ticket', { ...sign(life), event: 'https://drive.google.com/drive/folders/1gwMiPTDJzqYKevAZmscPvCzpM5937a8y' });
assert.ok(r.status === 400 || (r.body.folderKey.startsWith('Test360App · ') && !/1gwMiPTDJzq/.test(r.body.folderKey)), JSON.stringify(r.body));
ok('a Drive link cannot be smuggled in as an event name');
r = await call(ticketFn, '/api/ticket', { ...sign(life), event: '///' });
assert.equal(r.status, 400);
ok('an empty event name is refused in plain words');

// Admin > 360 mode, through the real Admin service
const adminCall = async (body, bearer) => {
  const r = await adminFn(new Request('https://photobooth4u.netlify.app/api/admin', { method: 'POST', headers: { 'content-type': 'application/json', ...(bearer ? { authorization: 'Bearer ' + bearer } : {}) }, body: JSON.stringify(body) }), { ip: '127.0.0.1' });
  return { status: r.status, body: await r.json() };
};
const login = await adminCall({ action: 'login', password: process.env.ADMIN_PASSWORD });
assert.ok(login.body.token, JSON.stringify(login.body));
const set360 = (key, mode) => adminCall({ action: 'spin360mode', code: core.displayCode(key), mode }, login.body.token);
const feat = (licence) => lic.readLicence(licence).feat;
const off = await code('PBGGGGHHHHJJJJ', { appMode: 'offline' });
assert.equal(feat(off.licence).spin360Mode, 'both');
r = await call(ticketFn, '/api/ticket', { ...sign(off), event: 'X' });
assert.equal(r.status, 200);
ok('by default every code with the 360 may use Online mode, also when its booth is offline-only');
r = await set360('PBGGGGHHHHJJJJ', 'offline'); assert.deepEqual([r.status, r.body.spin360Mode], [200, 'offline'], JSON.stringify(r.body));
r = await call(ticketFn, '/api/ticket', { ...sign(off), event: 'X' });
assert.equal(r.status, 403); assert.equal(r.body.reason, 'spin360-offline'); assert.match(r.body.error, /Online mode isn.t enabled for this code/);
const rec360 = () => store.get('PBGGGGHHHHJJJJ', { type: 'json' });
assert.equal(feat(lic.spin360CompanionLicence('PBGGGGHHHHJJJJ', await rec360(), { mid }, Date.now(), false).licence).spin360Mode, 'offline');
r = await set360('PBGGGGHHHHJJJJ', 'online'); assert.equal(r.body.spin360Mode, 'online');
assert.equal(feat(lic.spin360CompanionLicence('PBGGGGHHHHJJJJ', await rec360(), { mid }, Date.now(), false).licence).spin360Mode, 'online');
r = await call(ticketFn, '/api/ticket', { ...sign(off), event: 'X' }); assert.equal(r.status, 200);
r = await set360('PBGGGGHHHHJJJJ', 'both'); assert.equal((await rec360()).spin360Mode, undefined);
r = await set360('PBGGGGHHHHJJJJ', 'sometimes'); assert.equal(r.status, 400);
r = await adminCall({ action: 'spin360mode', code: core.displayCode('PBGGGGHHHHJJJJ'), mode: 'online' }); assert.equal(r.status, 401);
ok('Admin sets the 360 to Online only, Offline only or Both on a code: the server obeys at once, the app reads it from its licence');
const flip = await rec360();
for (const [why, change, status] of [['revoked', { status: 'revoked' }, 401], ['expired', { expiresAt: Date.now() - 1000, lifetime: false }, 401], ['without the 360 add-on', { extras: {} }, 403]]) {
  await store.setJSON('PBGGGGHHHHJJJJ', { ...flip, ...change });
  r = await call(ticketFn, '/api/ticket', { ...sign(off), event: 'X' });
  assert.equal(r.status, status, why + ' ' + JSON.stringify(r.body));
}
ok('revoked, expired and no-360 codes are refused');
r = await call(ticketFn, '/api/ticket', { ...sign(life), mid: 'ZZZZ-ZZZZ-ZZZZ-ZZZZ', event: 'X' });
assert.equal(r.status, 401);
ok('the licence of another phone is refused');
r = await call(eventsFn, '/api/events', { ...sign(life), action: 'list' });
assert.equal(r.status, 401);
ok('the 360 licence still opens nothing else (events service refuses it)');

// ---------------- the same 360 camera inside the booth apps (iPad / Android booth, a normal licence) ----------------
async function booth(key, extra) {
  const rec = { key, code: core.displayCode(key), label: 'Booth One', status: 'active', lifetime: true, expiresAt: core.LIFETIME_EXP, devices: [], extras: { spin360: true }, ...extra };
  const m = 'BBBB-BBBB-BBBB-BBBB', a = lic.activateOn(rec, { mid: m, name: 'iPad', os: 'ios', ver: '1' }, Date.now());
  await store.setJSON(key, rec); await lic.saveMap(a.dev.app.lid, key, m);
  return { licence: lic.licenceFor(key, rec, a.dev, Date.now(), false), mid: m, rec };
}
const pad = await booth('PBKKKKLLLLMMMM', { appMode: 'offline' });
assert.equal(feat(pad.licence).spin360Mode, 'both');
r = await call(ticketFn, '/api/ticket', { ...sign(pad), folderKey: 'Booth One · Lim Wedding' });
assert.equal(r.status, 403); assert.equal(r.body.reason, 'offline-only');
ok('an offline booth still cannot upload photos');
r = await call(ticketFn, '/api/ticket', { ...sign(pad), spin360: true, folderKey: 'Booth One · Lim Wedding', event: '360 Dec 27 2026' });
assert.deepEqual([r.status, r.body.folderKey], [200, 'Booth One · Lim Wedding']);
r = await call(ticketFn, '/api/ticket', { ...sign(pad), spin360: true, folderKey: 'Someone Else · Lim Wedding', event: '360 Dec 27 2026' });
assert.deepEqual([r.status, r.body.folderKey], [200, 'Booth One · 360 Dec 27 2026']);
ok('its 360 camera can: videos go into the booth\'s own event, or into a 360 album of the day, never into another client\'s folder');
await store.setJSON('PBKKKKLLLLMMMM', { ...pad.rec, spin360Mode: 'offline' });
r = await call(ticketFn, '/api/ticket', { ...sign(pad), spin360: true, event: 'X' }); assert.equal(r.body.reason, 'spin360-offline');
await store.setJSON('PBKKKKLLLLMMMM', { ...pad.rec, appMode: 'online', extras: { spin360: false } });
r = await call(ticketFn, '/api/ticket', { ...sign(pad), spin360: true, event: 'X' }); assert.equal(r.body.reason, 'no-spin360');
r = await call(ticketFn, '/api/ticket', { ...sign(pad), folderKey: 'Booth One · Lim Wedding' }); assert.equal(r.status, 200);
ok('the 360 setting and the booth\'s own Online / Offline setting do not touch each other');

// ---------------- the way of one video ----------------
const newCode = () => randomBytes(16).toString('base64url');
const uploadName = (file, c) => file.replace(/\.[^.]+$/, '') + '_' + c.replace(/[^A-Za-z0-9]/g, '').slice(0, 6) + '.mp4';
// the same pieces uploadBody() in SpinOnline.swift writes
function uploadBody(bytes, name, ticket, piece = 3 * 256 * 1024) {
  let out = JSON.stringify({ filename: name, mimeType: 'video/mp4', ticket }).slice(0, -1) + ',"imageBase64":"';
  for (let i = 0; i < bytes.length; i += piece) out += bytes.subarray(i, i + piece).toString('base64');
  return out + '"}';
}
async function sendVideo(c, t, guest, file, bytes) {
  const up = relay(uploadBody(bytes, uploadName(file, guest), t.ticket));
  assert.equal(up.ok, true, JSON.stringify(up));
  assert.ok(up.fileId, 'the relay answers fileId');
  const folder = /\/folders\/([A-Za-z0-9_-]+)/.exec(up.folderUrl)[1];
  const link = await call(guestFn, '/api/guestview', { ...sign(c), action: 'link', folderKey: t.folderKey, folder, code: guest, name: 'Test360App', files: [{ id: up.fileId, name: uploadName(file, guest), mime: 'video/mp4' }] });
  assert.equal(link.status, 200, JSON.stringify(link.body));
  return { up, folder };
}
const page = (c) => call(guestFn, '/api/guestview?c=' + c);

const guest1 = newCode(), video = randomBytes(7 * 1024 * 1024 + 11);
assert.match(guest1, /^[A-Za-z0-9_-]{16,40}$/);
r = await page(guest1);
assert.deepEqual([r.status, r.body.ok, r.body.pending], [200, true, true]);
ok('the guest can scan before the upload: their page says it is on its way');
relay(JSON.stringify({ ticket: lifeTicket.ticket, resolveOnly: true }));
const sent = await sendVideo(life, lifeTicket, guest1, '1_360_spin.mp4', video);
r = await page(guest1);
assert.equal(r.body.pending, undefined); assert.equal(r.body.files.length, 1);
assert.equal(r.body.files[0].id, sent.up.fileId); assert.equal(r.body.files[0].mime, 'video/mp4');
const saved = nodes.get(sent.up.fileId);
assert.ok(Buffer.compare(saved.bytes, video) === 0);
assert.equal(saved.parent.name, '360 Videos'); assert.equal(saved.parent.parent.name, lifeTicket.folderKey); assert.equal(saved.access, 'link');
ok('the same page then shows exactly their video, byte for byte, filed under 360 Videos and open to anyone with the link');

const again = relay(uploadBody(video, uploadName('1_360_spin.mp4', guest1), lifeTicket.ticket));
assert.equal(again.fileId, sent.up.fileId);
ok('a lost answer and a second try do not save the video twice');
const guest2 = newCode();
const other = await sendVideo(life, lifeTicket, guest2, '1_360_spin.mp4', randomBytes(5000));
assert.notEqual(other.up.fileId, sent.up.fileId);
r = await page(guest2); assert.deepEqual(r.body.files.map((f) => f.id), [other.up.fileId]);
r = await page(guest1); assert.deepEqual(r.body.files.map((f) => f.id), [sent.up.fileId]);
ok('two phones that both have a video number 1 stay apart, and each guest gets their own video');
r = await call(guestFn, '/api/guestview', { ...sign(book), action: 'link', folderKey: 'Santos Wedding', folder: sent.folder, code: guest1, name: 'x', files: [{ id: 'STOLENFILE12345', name: 'x.mp4', mime: 'video/mp4' }] });
assert.equal(r.status, 403);
ok('another client\'s code cannot change a guest\'s page');
const big = Buffer.alloc(29 * 1024 * 1024, 7);
assert.equal(relay(uploadBody(big, '9_360_spin_big.mp4', lifeTicket.ticket)).ok, true);
assert.equal(relay(uploadBody(Buffer.alloc(31 * 1024 * 1024, 7), '9_360_spin_huge.mp4', lifeTicket.ticket)).ok, false);
ok('the app\'s 29 MB limit fits the relay (31 MB would not)');

// ---------------- both apps have it, and say what the server says ----------------
const swift = read('ios/photobooth4u/SpinOnline.swift'), arm = read('ios/photobooth4u/SpinArmViewController.swift'), pbl = read('ios/photobooth4u/PBLocal.swift'), qs = read('ios/photobooth4u/SpinQuickShareViewController.swift');
const K = 'android/app/src/main/java/com/photobooth4u/booth/';
const kt = read(K + 'SpinOnline.kt'), kArm = read(K + 'SpinArmActivity.kt'), kQs = read(K + 'SpinQuickShareActivity.kt'), kPbl = read(K + 'PBLocal.kt');
for (const [name, engine] of [['iPhone', swift], ['Android', kt]]) {
  assert.ok(engine.includes(core.DRIVE_SCRIPT_URL), name + ': same relay address as the website');
  assert.match(engine, /"fileId"/, name + ' reads the file id under the name the relay sends');
  assert.match(engine, /quota\|storage/, name + ': a full Drive takes new guests back to the Wi-Fi QR');
  assert.match(engine, /spin360Mode/, name + ' follows Admin > 360 mode');
  assert.match(engine, /spin360"[^\n]*true/, name + ' says it is the 360 camera');
}
ok('both engines use the relay\'s own words and follow Admin (the old upload looked for "id", so the online QR never came up)');
assert.ok(!/uploadRenderedVideoToDriveIfConfigured|onlineUrls/.test(arm + pbl), 'iPhone: the old upload is gone, so no video is sent twice');
assert.ok(!/uploadClipInBackground|onlineUrls/.test(kArm + kQs + kPbl), 'Android: the old upload is gone, so no video is sent twice');
assert.match(arm, /headerRow, note, modeSeg, onlineStack, standaloneSettingsStack/); assert.match(kArm, /body\.addView\(buildOnlineSettings\(\)\)/);
assert.match(arm, /onlineSwitch\.isEnabled = mode == \.both/); assert.match(kArm, /onlineSwitch\.isEnabled = mode == SpinOnline\.Mode\.BOTH/);
ok('Online mode is a switch in 360 Settings on both, locked when Admin decided');
// queued in the same function, before the QR screen opens
assert.match(arm, /SpinOnline\.shared\.add\(slug: saved\.slug, filename: saved\.filename, title: saved\.eventTitle\)[^\n]*before the QR is drawn(?:(?!\n    \}\n)[\s\S])*presentQuickShare\(share\)\n    \}/);
assert.match(kArm, /SpinOnline\.add\(saved\.slug, saved\.filename, saved\.eventTitle\)(?:(?!\n    \}\n)[\s\S])*openQuickShare\(share\)\n    \}/);
for (const src of [qs, kQs]) assert.match(src, /No QR yet/);
assert.match(arm, /stationEmptyLabel\.text = "No QR yet/); assert.match(kArm, /text = "No QR yet/);
ok('the video is queued before its QR is drawn, and an empty QR box always holds words');
const proj = read('ios/photobooth4u.xcodeproj/project.pbxproj');
assert.equal((proj.match(/SpinOnline\.swift in Sources \*\/,/g) || []).length, 2);
ok('SpinOnline.swift is in both iPhone / iPad apps that have the 360 screen');

await server.stop();
console.log('\nOK: 360 Online mode, ' + n + ' checks passed');
