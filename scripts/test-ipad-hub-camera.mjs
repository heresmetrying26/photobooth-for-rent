// iPad app: a camera that is not found behind a USB hub. Checks that the reason reaches the diagnostics log once (not every retry),
// that the app sends it, and that the message names the hub port. Run: node scripts/test-ipad-hub-camera.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const src = read('protected/src/booth.src.html');
const swift = read('ios/photobooth4u/IccCameraHelper.swift');
const cut = (s, from, to) => { const a = s.indexOf(from); assert(a >= 0, 'not found: ' + from); const b = s.indexOf(to, a); assert(b > a, 'no end: ' + to); return s.slice(a, b); };
let n = 0;
const test = (name, fn) => Promise.resolve(fn()).then(() => { n++; console.log('PASS:', name); });

const failSrc = cut(src, 'function usbLogOpenFail(err) {', '// A crash inside the library');
const classSrc = cut(src, 'class HelperCamera {', 'async liveAssist(');
function booth(answer) {
  const log = [], usbCam = { lastBatt: 0 };
  class HelperGone extends Error { }
  const env = {
    usbCam, HelperGone, CAM_HELPER: 'http://127.0.0.1:17321', CAM_HELPER_SEEN_KEY: 'x', pbSaveCardMode: () => 'auto',
    usbLog: (kind, info) => log.push(JSON.parse(JSON.stringify({ kind, ...info }))),
    fetch: async () => { const a = answer(); return { ok: a.status === 200, status: a.status, json: async () => a.json }; },
    localStorage: { setItem() { }, getItem() { return null; } }, window: {}
  };
  const body = classSrc.trimEnd() + '\n}\n' + failSrc + '\nreturn { HelperCamera, usbLogOpenFail };';
  const made = new Function(...Object.keys(env), body)(...Object.values(env));
  made.HelperCamera.prototype.classicQ = () => '';
  made.HelperCamera.prototype.saveCardQ = () => '';
  return { log, usbCam, open: async () => { const c = new made.HelperCamera(); try { await c.connect(); return true; } catch (e) { made.usbLogOpenFail(e); return e; } } };
}
const none = charging => ({ status: 404, json: { ok: false, code: 'NOCAMERA', error: 'The iPad has power', charging, seen: [], access: 'allowed' } });

await test('no camera behind a hub: one line for many retries, then every 20th', async () => {
  const b = booth(() => none(true));
  for (let i = 0; i < 41; i++) await b.open();
  assert.deepEqual(b.log.map(l => l.tries), [1, 20, 40]);
  assert.deepEqual(b.log[0], { kind: 'open-fail', code: 'NOCAMERA', tries: 1, ipadCharging: true, seen: [], access: 'allowed', error: 'The iPad has power' });
});
await test('a new reason is logged straight away', async () => {
  let a = none(true); const b = booth(() => a);
  await b.open(); await b.open();
  a = { status: 409, json: { ok: false, code: 'ERROR', error: 'took too long', charging: true, seen: ['Canon EOS R50'], access: 'allowed' } };
  await b.open();
  assert.equal(b.log.length, 2); assert.equal(b.log[1].code, 'ERROR'); assert.deepEqual(b.log[1].seen, ['Canon EOS R50']);
});
await test('two reasons taking turns (a hub that comes and goes) do not flood the log', async () => {
  let i = 0; const b = booth(() => i++ % 2 ? { status: 409, json: { ok: false, code: 'ERROR', error: 'took too long', charging: true, seen: ['Canon EOS R50'], access: 'allowed' } } : none(true));
  for (let k = 0; k < 38; k++) await b.open();
  assert.equal(b.log.length, 2); assert.equal(b.usbCam.openFail.n, 38);
});
await test('a connection says whether the iPad was charging, and how many tries failed before it', async () => {
  let a = none(true); const b = booth(() => a);
  await b.open(); await b.open(); await b.open();
  a = { status: 200, json: { ok: true, name: 'Canon EOS R50', saveTo: 'host', battery: 50, charging: false } };
  assert.equal(await b.open(), true);
  const s = b.log.find(l => l.kind === 'save-mode');
  assert.equal(s.ipadCharging, false); assert.equal(s.failsBefore, 3); assert.equal(b.usbCam.openFail, null);
});
await test('laptop and Android answers (no charging field) keep working, with nothing about an iPad in the log', async () => {
  let a = { status: 404, json: { ok: false, code: 'NOCAMERA', error: 'No camera' } }; const b = booth(() => a);
  await b.open();
  assert.deepEqual(b.log[0], { kind: 'open-fail', code: 'NOCAMERA', tries: 1, error: 'No camera' });
  a = { status: 200, json: { ok: true, name: 'Canon EOS R50', saveTo: 'host' } };
  await b.open();
  assert(!('ipadCharging' in b.log[1]));
});
await test('the iPad app sends power, cameras seen and permission with a failed open', () => {
  const open = cut(swift, 'case ("POST", "/camera/open"):', 'case ("POST", "/camera/live"):');
  assert.equal(open.split('openFailJson(').length - 1, 2);
  const j = cut(swift, 'private func openFailJson', '// MARK: - ICDeviceBrowserDelegate');
  for (const k of ['"charging": powerIn()', '"seen": discoveredCameraNames()', '"access": access']) assert(j.includes(k), k);
  assert(cut(swift, 'private func infoJson()', 'private func cameraInfoJson').includes('"charging": powerIn()'));
  assert(cut(swift, 'func start() {', 'func stop() {').includes('self.watchPower()'));
});
await test('the message names the port to use, and only when the iPad has power', () => {
  const m = cut(swift, 'let hint = !roving && powerIn()', 'throw CamErr("NOCAMERA", hint)');
  assert(/USB-A if there is one, never the PD \(charging\) port/.test(m) && /straight into the iPad/.test(m) && /Wi-Fi OFF on Canon M50/.test(m));
  assert(m.indexOf('Check the camera is on') < m.indexOf('USB hub'), 'the camera itself comes before the hub');
  assert(m.includes('No camera found. Plug your camera into the iPad'));
});
await test('a client whose hub has already worked is not told to change ports', () => {
  assert(cut(swift, 'let hint = !roving && powerIn()', '\n').includes('!UserDefaults.standard.bool(forKey: workedOnPowerKey)'));
  assert(cut(swift, 'case ("POST", "/camera/open"):', 'case ("POST", "/camera/live"):').includes('if powerIn() { UserDefaults.standard.set(true, forKey: workedOnPowerKey) }'));
});
console.log(n + ' checks passed');
