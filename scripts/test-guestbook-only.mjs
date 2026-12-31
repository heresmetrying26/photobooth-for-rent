// "Video guestbook only": the client's own choice in Setup > Extras > Video guestbook, or fixed per code in Admin.
// Runs the REAL server functions on a temporary Blobs store, and the REAL booth code from protected/booth.html in a mocked page.
//
//   node scripts/test-guestbook-only.mjs      exit 1 on a problem
//
// What it guards:
//  - Admin can create a code with it, switch it on and off, and the bonus code follows
//  - the website, the laptop app and the signed licence (Android, iPad) all say so; a normal code never does
//  - the code's own extras come back exactly as they were when it is switched off, also after an extra was changed in between
//  - the 360 app, the photographer desk and Rush ID are off meanwhile
//  - the booth: no way into a photo session, and the screen puts itself back without losing a message
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const url = (p) => pathToFileURL(join(ROOT, p)).href;
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const pass = (t) => console.log('PASS: ' + t);

// ---------- 1. Server ----------
const { BlobsServer } = await import(url('node_modules/@netlify/blobs/dist/server.js'));
const blobs = new BlobsServer({ directory: mkdtempSync(join(tmpdir(), 'pb-gbonly-')), token: 'test-token', port: 0, logger: () => { } });
const { port } = await blobs.start();
process.env.NETLIFY_BLOBS_CONTEXT = Buffer.from(JSON.stringify({ edgeURL: 'http://localhost:' + port, uncachedEdgeURL: 'http://localhost:' + port, token: 'test-token', siteID: 'test-site' })).toString('base64');
Object.assign(process.env, {
  ADMIN_PASSWORD: 'test-admin-pw', TOKEN_SECRET: 'x'.repeat(40), UPLOAD_SECRET: 'y'.repeat(40),
  PB_LICENSE_KEY: generateKeyPairSync('ed25519').privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64')
});
const core = await import(url('netlify/lib/core.mjs'));
const lic = await import(url('netlify/lib/license.mjs'));
const fn = {};
for (const n of ['admin', 'redeem', 'app', 'verify', 'license']) fn[n] = (await import(url('netlify/functions/' + n + '.mjs'))).default;
const ctx = { ip: '9.9.9.9' };
const post = async (f, body, token) => {
  const r = await f(new Request('http://x/api', { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify(body) }), ctx);
  return { status: r.status, ...(await r.json()) };
};
const T = (await post(fn.admin, { action: 'login', password: 'test-admin-pw' })).token;
const create = async (extra) => (await post(fn.admin, { action: 'create', label: 'Client ' + Math.random(), days: 30, maxDevices: 3, printEnabled: true, printSizes: ['4x6'], offlineOpt: true, appMode: 'both', rushOpt: true, ...extra }, T)).created[0];
const pageOf = async (code, dev) => {
  const token = (await post(fn.redeem, { code, deviceId: dev })).token;
  const res = await fn.app(new Request('http://x/api/app', { headers: { authorization: 'Bearer ' + token, 'x-device-id': dev } }), ctx);
  const html = await res.text();
  return { token, pb: JSON.parse(/<script>window\.__PB=(.*?);<\/script>/.exec(html)[1]), html };
};

const plain = await create({ extras: { vintage: false, roving: true, flipbook: true, video: false, spin360: true } });
const born = await create({ guestbookOnly: true });
assert.equal(plain.guestbookOnly, false); assert.equal(born.guestbookOnly, true);

const p0 = await pageOf(plain.code, 'device-PLAIN001');
assert.equal(p0.pb.guestbookOnly, false, 'a normal code is not guestbook only');
assert.equal(p0.pb.rushOpt, true); assert.equal(p0.pb.extras.spin360, true);
const p1 = await pageOf(born.code, 'device-BORN0001');
assert.equal(p1.pb.guestbookOnly, true);
assert.deepEqual([p1.pb.extras.video, p1.pb.extras.roving, p1.pb.extras.spin360, p1.pb.rushOpt], [true, false, false, false]);
pass('a code can be made as guestbook only; a normal code never is');

const on = await post(fn.admin, { action: 'guestbookonly', code: plain.code, guestbookOnly: true }, T);
assert.equal(on.guestbookOnly, true);
let v = await post(fn.verify, { token: p0.token, deviceId: 'device-PLAIN001' });
assert.equal(v.guestbookOnly, true, 'an open booth hears about it at its next check');
assert.deepEqual([v.extras.video, v.extras.roving, v.extras.spin360, v.rushOpt], [true, false, false, false], 'guestbook on (it was hidden), desk / 360 / Rush ID off');
assert.equal(v.extras.vintage, false, 'the other choices are left as they are');
assert.match(p0.html, /pb-guestbook-only-change/, 'the page watches for it');
const denied = await post(fn.license, { action: 'activate', code: plain.code, mid: 'IOS-SPINARM-0001', name: 'Phone', os: 'ios', ver: '1.0.0', spin360Companion: true });
assert.equal(denied.code, 'no-spin360', 'the 360 app is refused meanwhile');
// an extra is changed while it is on: only that choice changes, not what "guestbook only" makes of the others
await post(fn.admin, { action: 'extra', code: plain.code, name: 'flipbook', on: false }, T);
await post(fn.admin, { action: 'guestbookonly', code: plain.code, guestbookOnly: false }, T);
v = await post(fn.verify, { token: p0.token, deviceId: 'device-PLAIN001' });
assert.equal(v.guestbookOnly, false);
assert.deepEqual(v.extras, { vintage: false, roving: true, flipbook: false, video: false, spin360: true }, 'the extras come back as they were');
assert.equal(v.rushOpt, true);
pass('switched on and off in Admin; the extras come back as they were');

// The signed licence: what the laptop, Android and iPad apps get
const act = await post(fn.license, { action: 'activate', code: born.code, mid: 'WIN-GUESTBOOK-0001', name: 'Laptop', os: 'win', ver: '9.9.9' });
assert.ok(act.licence, 'activation: ' + JSON.stringify(act).slice(0, 200));
assert.equal(lic.readLicence(act.licence).feat.guestbookOnly, true);
const act0 = await post(fn.license, { action: 'activate', code: plain.code, mid: 'WIN-NORMAL-00001', name: 'Laptop', os: 'win', ver: '9.9.9' });
assert.equal(lic.readLicence(act0.licence).feat.guestbookOnly, false);
assert.match(read('desktop/lib/server.mjs'), /guestbookOnly: feat\.guestbookOnly === true,/, 'the laptop app keeps it in its local record');
pass('the signed licence carries it');

const mail = core.codeEmail([await core.licenses().get(born.key, { type: 'json' })], 'https://example.com');
const words = JSON.stringify(mail);
assert.match(words, /Video guestbook only/); assert.match(words, /how-to-video-guestbook/);
assert.doesNotMatch(words, /Printing \(|GIF mode|Photographer desk|how-to-print/, 'no photo features in its email');
pass('its email names the guestbook and no photo features');

// ---------- 2. Booth ----------
const html = read('protected/booth.html');
const src = read('protected/src/ui/guestbook-only.js');
assert.ok(html.includes(src.trim().slice(0, 400)), 'run npm run build');
assert.doesNotMatch(src, /^(const|let) /m, 'top-level names in a part file must be var or function');

// Every photo session starts in startSession, startSession is only called from beginGuestFlow, and beginGuestFlow asks first.
const calls = html.match(/(?<!function )\bstartSession\(/g) || [];
assert.equal(calls.length, 1, 'startSession has a new caller: it must not get past beginGuestFlow');
const flow = html.slice(html.indexOf('async function beginGuestFlow(skipReady) {'));
assert.match(flow.slice(0, 200), /^async function beginGuestFlow\(skipReady\) \{\s*if \(gbOnly\(\)\) return gbOnlyStart\(\);/);
assert.ok(flow.indexOf('await startSession(') > 0);
pass('no way into a photo session');

function makeBooth(pb, opt = {}) {
  const store = opt.store || {}, els = {};
  const log = { opened: 0, closed: 0, saved: 0, toasts: [], tabs: [], boxes: [] };
  let now = 1000000; const timers = [];
  const el = () => ({ hidden: false, dataset: {}, style: {}, classList: { toggle() { } }, addEventListener(t, f) { this['on' + t] = f; }, setAttribute() { }, querySelectorAll: () => [], querySelector: () => null });
  const qr = el(), c = {
    console, JSON, atob, Math, state: opt.state || 'idle', DESK_STANDALONE: !!opt.desk, PHOTOMAN_APP: false, location: { pathname: opt.path || '/' }, curStep: 1, exPane: 'output', sessionStorage: { setItem() { } },
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = v; }, removeItem: (k) => { delete store[k]; } },
    window: { __PB: pb, MediaRecorder: function () { }, addEventListener() { } }, document: { body: el(), querySelector: () => el(), getElementById: (i) => els[i] || (els[i] = el()) },
    stepTabs: [], welcomeOverlay: el(), refreshExtrasTabs() { }, refreshDeskBtn() { }, syncWelcomeShortcutsUI() { }, refreshPayBadge() { }, scheduleWelcomeRender() { }, refreshWelcome() { },
    Date: { now: () => now }, setInterval: (f) => { timers.push(f); return timers.length; }, clearInterval: (i) => { if (i) timers[i - 1] = null; }, setTimeout() { },
    vgOverlay: Object.assign(el(), { hidden: true }), vgIsOpen: () => !c.vgOverlay.hidden, vgEl: () => qr, vgMaxS: () => opt.len || 30,
    vg: { state: 'idle', qi: 0, busy: false, tune: false }, gbSay: { live: null }, gbPrefs: { qr: true, event: '' },
    openVg: async () => { if (opt.noCamera) return; log.opened++; c.vg.state = 'idle'; c.vgOverlay.hidden = false; },
    closeVg: () => { log.closed++; c.vgOverlay.hidden = true; c.vg.state = 'idle'; },
    vgSave: () => { log.saved++; c.vg.state = 'done'; },
    camOpeningNote: (p) => p, vgGuestOpening: (p) => p, rawFolderKey: () => (opt.noFolder ? '' : 'Event'), showToast: (t) => log.toasts.push(t), pbChoose: (o) => { log.boxes.push(o); return Promise.resolve(null); }, switchTab: (t) => log.tabs.push(t), goStep: (n) => log.tabs.push(n), showDriveFolderError() { }
  };
  vm.createContext(c); vm.runInContext(src, c);
  const run = (s) => { for (let i = 0; i < s; i++) { now += 1000; timers.forEach((f) => f && f()); } };
  return { c, log, qr, run, store, els };
}
const licence = (feat) => 'PB4U-LIC1.' + Buffer.from(JSON.stringify({ renter: 'José Niño', feat })).toString('base64url') + '.sig';

assert.equal(makeBooth({}).c.gbOnly(), false);
assert.equal(makeBooth({ guestbookOnly: true }).c.gbOnly(), true);
assert.equal(makeBooth({ appAuth: { licence: licence({ guestbookOnly: true }) } }).c.gbOnly(), true, 'Android and iPad: from the licence');
assert.equal(makeBooth({ appAuth: { licence: licence({}) } }).c.gbOnly(), false, 'a licence from before this option');
assert.equal(makeBooth({ appAuth: { licence: 'broken' } }).c.gbOnly(), false);
{
  const b = makeBooth({ appAuth: { licence: licence({ guestbookOnly: true }) } });
  assert.equal(b.c.gbOnly(), true); b.c.window.__PB.appAuth = { licence: licence({ guestbookOnly: false }) };
  assert.equal(b.c.gbOnly(), false, 'a new licence is read again');
}
pass('the booth knows it from the page or from the licence');

// The client's own choice in Setup
{
  const b = makeBooth({ guestbookOnly: false, extras: { video: true } });
  b.c.gbOnlyApply(); assert.equal(b.c.gbOnly(), false); assert.equal(b.els.gboCard.hidden, false, 'the choice is offered'); assert.equal(b.els.gboToggle.checked, false);
  b.c.gboSetDevice(true); assert.equal(b.c.gbOnly(), true); assert.equal(b.store.pb_gb_only, '1'); assert.equal(b.log.tabs.at(-1), 5, 'stays on the Extras step'); assert.equal(b.c.exPane, 'guestbook', 'and on its Video guestbook card');
  assert.equal(b.els.gboCard.hidden, false, 'the way back stays'); assert.equal(b.els.gboToggle.checked, true); assert.deepEqual([b.els.gboOffHint.hidden, b.els.gboOnHint.hidden], [true, false]);
  assert.equal(b.log.boxes.length, 1, 'a pop-up says how to get the photo booth back'); assert.match(b.log.boxes[0].body, /show the photo booth again, untick/); assert.equal(b.log.toasts.length, 0, 'and no second message over it');
  const again = makeBooth({ guestbookOnly: false, extras: { video: true } }, { store: b.store }); again.c.gbOnlyApply();
  assert.equal(again.log.boxes.length, 0, 'not at every start');
  assert.equal(again.c.gbOnly(), true, 'remembered after a restart');
  assert.equal(makeBooth({ guestbookOnly: false }, { store: b.store, path: '/rush/' }).c.gbOnly(), false, 'never the Rush ID station');
  assert.equal(makeBooth({ guestbookOnly: false }, { store: b.store, desk: true }).c.gbOnly(), false, 'never the photographer desk window');
  const hid = makeBooth({ guestbookOnly: false, extras: { video: false } }, { store: b.store }); hid.c.gbOnlyApply();
  assert.equal(hid.c.gbOnly(), false, 'a code without the video guestbook'); assert.equal(hid.els.gboCard.hidden, true);
  again.c.gboSetDevice(false); assert.equal(again.c.gbOnly(), false); assert.equal(again.log.tabs.at(-1), 5, 'off again: still on Extras'); assert.equal(again.els.gboToggle.checked, false); assert.equal(again.log.boxes.length, 0); assert.equal(again.log.toasts.length, 1); assert.ok(!('pb_gb_only' in again.store));
  const busy = makeBooth({ guestbookOnly: false }, { state: 'capturing' }); busy.els.gboToggle.checked = true; busy.c.gboSetDevice(true);
  assert.equal(busy.c.gbOnly(), false, 'not in the middle of a session'); assert.equal(busy.els.gboToggle.checked, false, 'the switch goes back by itself'); assert.equal(busy.log.boxes.length, 0);
  const fixed = makeBooth({ guestbookOnly: true }); fixed.c.gbOnlyApply(); assert.equal(fixed.els.gboCard.hidden, true, 'fixed in Admin: nothing to choose');
}
{
  const page = read('protected/src/booth.src.html'), card = page.indexOf('id="gboToggle"');
  assert.doesNotMatch(page, /Use this device as|id="gboSwitch"/, 'no choice above the Setup steps');
  assert.ok(card > page.indexOf('id="gbSetupCard"') && card < page.indexOf('id="step6"'), 'the switch is on the Video guestbook card in Extras');
  assert.doesNotMatch(page, /class="[^"]*gbo-hide[^"]*" id="gboCard"/, 'and stays there while it is on: it is the only way back');
}
assert.doesNotMatch(read('protected/src/booth.src.html'), /pb_gb_only/, 'the choice stays out of the saved setup and event profiles');
pass('the client can choose it in Setup, for that device only');

{
  const b = makeBooth({ guestbookOnly: true });
  await Promise.all([b.c.gbOnlyStart(), b.c.gbOnlyStart()]); await b.c.gbOnlyStart();
  assert.equal(b.log.opened, 1, 'a second tap or a clicker does not open it twice');
  b.run(55); assert.equal(b.log.closed, 0); b.c.vgOverlay.onpointerdown(); b.run(55); assert.equal(b.log.closed, 0, 'a touch starts the wait again');
  b.run(10); assert.equal(b.log.closed, 1, 'nobody there: back to Welcome');
  await b.c.gbOnlyStart(); b.c.vg.state = 'recording'; b.run(300); assert.equal(b.log.closed, 1, 'a recording is never cut');
  b.c.vg.state = 'review'; b.run(55); assert.equal(b.log.saved, 0); b.run(10); assert.equal(b.log.saved, 1, 'a message left behind is saved');
  b.run(30); assert.equal(b.log.closed, 1, 'time to scan the QR'); b.run(20); assert.equal(b.log.closed, 2); assert.equal(b.c.vg.qi, 1, 'next question for the next guest');
  await b.c.gbOnlyStart(); b.c.vg.state = 'failed'; b.run(3600); assert.equal(b.log.closed, 2, 'a message that could not be saved stays on screen');
  b.c.vg.state = 'done'; b.qr.hidden = true; b.run(12); assert.equal(b.log.closed, 3, 'no QR: only a short thank-you');
}
{
  const b = makeBooth({ guestbookOnly: true }, { len: 60 });
  await b.c.gbOnlyStart(); b.c.vg.state = 'review'; b.run(110); assert.equal(b.log.saved, 0, 'long messages: time to watch it first'); b.run(15); assert.equal(b.log.saved, 1);
}
{
  const b = makeBooth({ guestbookOnly: true }, { noFolder: true }); await b.c.gbOnlyStart();
  assert.equal(b.log.opened, 0); assert.deepEqual(b.log.tabs, ['setup', 6]); assert.equal(b.log.toasts.length, 1, 'says that the folder is missing');
}
pass('the screen puts itself back, and no message is lost');

await blobs.stop();
console.log('OK: video guestbook only');
process.exit(0);
