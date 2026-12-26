// The 360 phone takes a device slot and its model is recorded. Run from the repo root: node scripts/test-360-device-slot.mjs
// Real parts: netlify/functions (license, ticket, setup, portal, admin) on a local @netlify/blobs store. The requests are the ones
// the Android and iPhone 360 apps send. The phone apps themselves are compiled by CI only.
import { strict as assert } from 'node:assert';
import { pathToFileURL } from 'node:url';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateKeyPairSync } from 'node:crypto';

const repo = process.cwd();
const url = (p) => pathToFileURL(join(repo, p)).href;
const read = (p) => readFileSync(join(repo, p), 'utf8').replace(/\r\n/g, '\n');
let n = 0;
const ok = (name) => { n++; console.log('PASS: ' + name); };

const { BlobsServer } = await import(url('node_modules/@netlify/blobs/dist/server.js'));
const server = new BlobsServer({ directory: mkdtempSync(join(tmpdir(), 'pb-360slot-')), token: 'test-token', port: 0, logger: () => {} });
const { port } = await server.start();
process.env.NETLIFY_BLOBS_CONTEXT = Buffer.from(JSON.stringify({ edgeURL: 'http://localhost:' + port, uncachedEdgeURL: 'http://localhost:' + port, token: 'test-token', siteID: 'test-site' })).toString('base64');
process.env.TOKEN_SECRET = 't'.repeat(40);
process.env.UPLOAD_SECRET = 'u'.repeat(40);
process.env.ADMIN_PASSWORD = 'test-admin-pw';
process.env.URL = 'https://photobooth4u.netlify.app';
process.env.PB_LICENSE_KEY = generateKeyPairSync('ed25519').privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64');
const netFetch = globalThis.fetch;                       // the local store is reached with it; everything outside is stubbed
globalThis.fetch = (u, o) => (String((u && u.url) || u).startsWith('http://localhost:' + port) ? netFetch(u, o) : Promise.resolve(new Response('', { status: 200 })));

const core = await import(url('netlify/lib/core.mjs'));
const lic = await import(url('netlify/lib/license.mjs'));
const { appleModelName } = lic;
const fn = {};
for (const f of ['license', 'ticket', 'setup', 'portal', 'admin']) fn[f] = (await import(url('netlify/functions/' + f + '.mjs'))).default;
const call = async (f, body, bearer) => {
  const r = await fn[f](new Request('https://photobooth4u.netlify.app/api/' + f, { method: 'POST', headers: { 'content-type': 'application/json', ...(bearer ? { authorization: 'Bearer ' + bearer } : {}) }, body: JSON.stringify(body) }), { ip: '127.0.0.1' });
  return { status: r.status, body: await r.json() };
};
const admin = (await call('admin', { action: 'login', password: process.env.ADMIN_PASSWORD })).body.token;
assert.ok(admin);

const store = core.licenses();
const get = (key) => store.get(key, { type: 'json' });
const make = async (key, extra) => { await store.setJSON(key, { key, code: core.displayCode(key), label: 'Test 360', status: 'active', lifetime: true, expiresAt: core.LIFETIME_EXP, offlineOpt: true, maxDevices: 2, devices: [], extras: { spin360: true, roving: true }, ...extra }); return core.displayCode(key); };
const feat = (r) => lic.readLicence(r.body.licence).feat;
const MID = { android: 'AND-AAAA-BBBB-CCCC-DDDD', iphone: 'IPD-AAAA-BBBB-CCCC-DDDD', laptop: 'WIN-AAAA-BBBB-CCCC-DDDD', tablet: 'AND-EEEE-FFFF-GGGG-HHHH', laptop2: 'WIN-EEEE-FFFF-GGGG-HHHH' };
// What each app sends today.
const android360 = (code, mid = MID.android) => call('license', { action: 'activate', code, mid, name: 'Galaxy S23 - Samsung SM-S918B', os: 'android', ver: '1.0.18', boothModes: true, spin360Companion: true });
const iphone360 = (code, model = 'iPhone16,2') => call('license', { action: 'activate', code, mid: MID.iphone, name: 'iPhone', ...(model ? { model } : {}), os: 'ios', ver: '1.0.18', boothModes: true, spin360Companion: true });
const booth = (code, mid, os = 'win', name = 'STUDIO-PC') => call('license', { action: 'activate', code, mid, name, os, ver: '1.1.206' });
const act = (action, licence, mid, more) => call('license', { action, licence, mid, ver: '1.0.18', ...more });
// A 360 phone activated before this change: a licence with device 0 and nothing on the code.
const legacy = async (key, mid = MID.android, name = 'Samsung SM-A546E') => { const i = lic.spin360CompanionLicence(key, await get(key), { mid, name, os: 'android', ver: '1.0.17' }, Date.now(), false); await lic.saveMap(i.lid, key, mid); return i.licence; };

// ---------------- 1. a new 360 phone takes a slot, with its model ----------------
let code = await make('PBAAAABBBBCCCC');
let r = await android360(code);
assert.equal(r.status, 200, JSON.stringify(r.body));
assert.deepEqual([r.body.spin360Only, r.body.slotFree, r.body.deviceNo, feat(r).deviceNo], [true, false, 1, 1]);
let rec = await get('PBAAAABBBBCCCC');
assert.equal(rec.devices.length, 1);
assert.deepEqual([rec.devices[0].kind, rec.devices[0].app.name, rec.devices[0].app.model, rec.devices[0].app.ver, rec.devices[0].app.only360], ['360 Arm Cam', 'Galaxy S23 - Samsung SM-S918B', 'Samsung SM-S918B', '1.0.18', true]);
const and = r.body.licence;
r = await android360(code + '-360');
assert.equal(r.status, 200); assert.equal((await get('PBAAAABBBBCCCC')).devices.length, 1);
ok('an Android 360 phone takes one slot with its model; entering the code again (also with -360) uses the same slot');
r = await iphone360(code);
rec = await get('PBAAAABBBBCCCC');
assert.deepEqual([r.body.deviceNo, rec.devices.length, rec.devices[1].app.name, rec.devices[1].app.model], [2, 2, 'iPhone 15 Pro Max', 'iPhone 15 Pro Max']);
const ipl = r.body.licence;
assert.deepEqual([appleModelName('iPhone18,2'), appleModelName('iPad14,3'), appleModelName('iPhone99,1'), appleModelName('arm64'), appleModelName('<b>')], ['iPhone 17 Pro Max', 'iPad (iPad14,3)', 'iPhone (iPhone99,1)', '', '']);
ok('an iPhone sends its hardware id: Admin gets "iPhone 15 Pro Max"; an unknown id is shown as it is');

// ---------------- 2. all slots taken ----------------
const before = JSON.stringify(rec);
r = await android360(code, MID.tablet);
assert.deepEqual([r.status, r.body.code, r.body.licence], [403, 'slots-full', undefined]);
assert.match(r.body.error, /uses one device slot, and all 2 slots on this code are in use\. Remove a device in My Account/);
assert.equal(JSON.stringify(await get('PBAAAABBBBCCCC')), before);
r = await booth(code, MID.laptop); assert.equal(r.status, 403);
ok('with every slot taken a new 360 phone and a new laptop are both refused in plain words, and nothing on the code changes');

// ---------------- 3. in use: check-in, Online mode, 360 templates ----------------
r = await act('checkin', and, MID.android);
assert.deepEqual([r.status, r.body.ok, r.body.deviceNo, feat(r).deviceNo, feat(r).spin360Only], [200, true, 1, 1, true]);
r = await act('checkin', ipl, MID.iphone, { model: 'iPhone16,2', ver: '1.0.19' });
assert.equal((await get('PBAAAABBBBCCCC')).devices[1].app.ver, '1.0.19');
r = await call('ticket', { licence: and, mid: MID.android, event: 'Reyes Debut' }); assert.equal(r.status, 200, JSON.stringify(r.body));
r = await call('setup', { licence: and, mid: MID.android, action: 'spin-get' }); assert.equal(r.status, 200, JSON.stringify(r.body));
ok('check-in keeps the slot and records the app version; Online uploads and 360 templates work');

// ---------------- 4. removing it ----------------
r = await call('portal', { code, action: 'summary' });
let d = r.body.devices.list;
assert.deepEqual([r.body.devices.used, d[1].model, d[1].kind, d[1].only360], [2, 'iPhone 15 Pro Max', '360 Arm Cam', true]);
r = await call('portal', { code, action: 'device.remove', no: 1 }); assert.equal(r.status, 200, JSON.stringify(r.body));
r = await act('checkin', and, MID.android); assert.deepEqual([r.body.ok, r.body.revoked, r.body.reason], [false, true, 'removed']);
r = await call('ticket', { licence: and, mid: MID.android, event: 'X' }); assert.equal(r.status, 401);
r = await call('setup', { licence: and, mid: MID.android, action: 'spin-get' }); assert.equal(r.status, 401);
assert.equal((await get('PBAAAABBBBCCCC')).devices.length, 1);
r = await call('admin', { action: 'unbind', code, deviceNo: 2 }, admin); assert.equal(r.status, 200);
r = await act('checkin', ipl, MID.iphone); assert.equal(r.body.reason, 'removed');
ok('My Account shows the model; removing the phone there or in Admin frees the slot and stops the 360 app, its uploads and its templates');
r = await android360(code);
r = await act('deactivate', r.body.licence, MID.android); assert.equal(r.body.ok, true);
assert.equal((await get('PBAAAABBBBCCCC')).devices.length, 0);
ok('Deactivate in the 360 app frees the slot');
code = await make('PBAAAABBBBDDDD', { agreement: { at: 1 }, freed: [Date.now(), Date.now(), Date.now()] });
r = await android360(code);
const lim = await act('deactivate', r.body.licence, MID.android);
assert.deepEqual([lim.status, lim.body.code, (await get('PBAAAABBBBDDDD')).devices.length], [429, 'swap-limit', 1]);
ok('freeing a 360 phone counts toward the 3 a month on Lifetime agreement codes, like any device');

// ---------------- 5. booth app and 360 app on one phone or tablet = one slot ----------------
for (const first of ['booth', '360']) {
  const key = first === 'booth' ? 'PBAAAABBBBEEEE' : 'PBAAAABBBBFFFF';
  code = await make(key, { maxDevices: 1 });
  let b, s;
  if (first === 'booth') { b = await booth(code, MID.tablet, 'android', 'Xiaomi Pad 6'); s = await android360(code, MID.tablet); } else { s = await android360(code, MID.tablet); b = await booth(code, MID.tablet, 'android', 'Xiaomi Pad 6'); }
  assert.deepEqual([b.status, s.status], [200, 200], JSON.stringify([b.body, s.body]));
  rec = await get(key);
  assert.deepEqual([rec.devices.length, rec.devices[0].kind, !!rec.devices[0].app.spin, rec.devices[0].app.only360], [1, 'Android app', true, undefined]);
  assert.equal((await act('checkin', b.body.licence, MID.tablet)).body.ok, true);
  assert.equal((await act('checkin', s.body.licence, MID.tablet)).body.ok, true);
  // the 360 app is deactivated: the booth goes on, still one slot
  assert.equal((await act('deactivate', s.body.licence, MID.tablet)).body.ok, true);
  assert.equal((await act('checkin', b.body.licence, MID.tablet)).body.ok, true);
  assert.equal((await act('checkin', s.body.licence, MID.tablet)).body.revoked, true);
  assert.equal((await get(key)).devices.length, 1);
  // and the other way round
  s = await android360(code, MID.tablet); assert.equal(s.status, 200);
  assert.equal((await act('deactivate', b.body.licence, MID.tablet)).body.ok, true);
  rec = await get(key);
  assert.deepEqual([rec.devices.length, rec.devices[0].kind, rec.devices[0].app.only360], [1, '360 Arm Cam', true]);
  assert.equal((await act('checkin', s.body.licence, MID.tablet)).body.ok, true, 'the 360 app goes on');
  assert.equal((await act('checkin', b.body.licence, MID.tablet)).body.revoked, true, 'the booth licence is over');
  r = await call('setup', { licence: b.body.licence, mid: MID.tablet, action: 'get' }); assert.equal(r.status, 401);
  assert.equal((await act('deactivate', s.body.licence, MID.tablet)).body.ok, true);
  assert.equal((await get(key)).devices.length, 0);
}
ok('the booth app and the 360 app on one device share a slot, in either order; removing one app leaves the other running');

// ---------------- 6. phones that were activated before ----------------
code = await make('PBAAAABBBBGGGG');
let old = await legacy('PBAAAABBBBGGGG');
assert.equal((await call('ticket', { licence: old, mid: MID.android, event: 'X' })).status, 200, 'works before its first check-in');
r = await act('checkin', old, MID.android);
rec = await get('PBAAAABBBBGGGG');
assert.deepEqual([r.body.ok, r.body.deviceNo, rec.devices.length, rec.devices[0].app.model], [true, 1, 1, 'Samsung SM-A546E']);
r = await act('checkin', old, MID.android);              // the answer got lost and the phone still holds its old licence
assert.deepEqual([r.body.ok, r.body.deviceNo, (await get('PBAAAABBBBGGGG')).devices.length], [true, 1, 1]);
ok('a phone from before takes a free slot at its next check-in, without entering the code again');

code = await make('PBAAAABBBBHHHH');
old = await legacy('PBAAAABBBBHHHH');
const l1 = await booth(code, MID.laptop), l2 = await booth(code, MID.laptop2); assert.deepEqual([l1.status, l2.status], [200, 200]);
r = await act('checkin', old, MID.android);
rec = await get('PBAAAABBBBHHHH');
assert.deepEqual([r.status, r.body.ok, r.body.slotFree, r.body.deviceNo, rec.devices.length, rec.over360.length, rec.over360[0].model], [200, true, true, 0, 2, 1, 'Samsung SM-A546E']);
old = r.body.licence;
assert.equal((await call('ticket', { licence: old, mid: MID.android, event: 'X' })).status, 200);
await act('deactivate', l2.body.licence, MID.laptop2);
r = await act('checkin', old, MID.android);
assert.deepEqual([r.body.ok, r.body.deviceNo, (await get('PBAAAABBBBHHHH')).devices.length], [true, 0, 1]);
assert.equal((await booth(code, MID.laptop2)).status, 200, 'the slot the client freed is still there for the new laptop');
ok('a phone from before with no free slot is never locked: it goes on without a slot, is listed for Admin, and does not grab a slot freed later');
const lid = (await get('PBAAAABBBBHHHH')).over360[0].lid;
assert.equal((await call('admin', { action: 'unbind', code, over360: 'nope' }, admin)).status, 404);
assert.equal((await call('admin', { action: 'unbind', code, over360: lid }, admin)).status, 200);
rec = await get('PBAAAABBBBHHHH'); assert.deepEqual([rec.over360, rec.devices.length], [undefined, 2]);
r = await act('checkin', old, MID.android); assert.equal(r.body.revoked, true);
assert.equal((await android360(code)).status, 403);
ok('Admin can remove such a phone; it then needs a free slot like any other');

// ---------------- 7. what stays the same ----------------
code = await make('PBAAAABBBBJJJJ', { maxDevices: 1 });
await booth(code, MID.laptop);
r = await call('license', { action: 'activate', code, mid: MID.android, name: 'Samsung SM-S918B', os: 'android', ver: '1.1.6', rovingCompanion: true });
assert.deepEqual([r.status, r.body.slotFree, (await get('PBAAAABBBBJJJJ')).devices.length], [200, true, 1]);
ok('Roving DSLR Bridge still uses no slot');
code = await make('PBAAAABBBBKKKK', { extras: {} });
r = await android360(code); assert.deepEqual([r.status, r.body.code, (await get('PBAAAABBBBKKKK')).devices.length], [403, 'no-spin360', 0]);
code = await make('PBAAAABBBBLLLL', { status: 'unused', lifetime: false, days: 3, expiresAt: null });
r = await android360(code); rec = await get('PBAAAABBBBLLLL');
assert.deepEqual([r.status, rec.status, rec.devices.length], [200, 'active', 1]);
ok('a code without the 360 add-on is refused before a slot is taken; an unused code starts as before');

// ---------------- 8. the apps and the laptop build ----------------
// license.mjs is copied into the laptop app on its own: a new file it imports would stop that app from opening.
assert.deepEqual([...read('netlify/lib/license.mjs').matchAll(/from '(\.[^']+)'/g)].map((m) => m[1]), ['./core.mjs']);
assert.match(read('ios/photobooth4u/AppLicence.swift'), /"action": "checkin"[\s\S]{0,120}"model": hardwareModel\(\)/);
for (const f of ['ios/spinarm/SpinArmGateViewController.swift', 'android/app/src/main/java/com/photobooth4u/booth/SpinArmGateActivity.kt', 'public/how-to-360-app/index.html', 'public/downloads/index.html']) {
  assert.doesNotMatch(read(f).replace('else "0 slots used"', '').replace(': "0 slots used"', ''), /\b(0|zero)[ -](booth |device )*slots?\b|slot-free/i, f + ' still promises 0 slots');
}
ok('the laptop build needs no new file, the iPhone app sends its model, and no page or app screen promises 0 slots any more');

console.log('\nOK: 360 device slot, ' + n + ' checks passed');
process.exit(0);
