// The guest's QR card: booth Wi-Fi as step 1, the operator's own instructions, Large size (protected/src/ui/qr-guide.js).
//   node scripts/test-qr-guide.mjs      exit 1 on a problem
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { guestBridgeHtml } from '../desktop/lib/guest-bridge.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (...p) => readFileSync(join(ROOT, ...p), 'utf8');
const PART = read('protected', 'src', 'ui', 'qr-guide.js'), SRC = read('protected', 'src', 'booth.src.html'), BUILT = read('protected', 'booth.html');
let n = 0;
const test = (name, fn) => { try { fn(); n++; console.log('PASS:', name); } catch (e) { process.exitCode = 1; console.error('FAIL:', name, '\n  ', e.message); } };

// The part's own code with a stand-in page: only what the settings logic touches.
function env({ offline = true, wifi = null } = {}) {
  const store = wifi ? { pb_wifi: JSON.stringify(wifi) } : {};
  const sb = { console, JSON, String, Math, LOCALSHARE: offline, WIFI_KEY: 'pb_wifi', hideQrOn: false, shareStationOn: false, qrResults: null, qrSection: null,
    localStorage: { getItem: (k) => (k in store ? store[k] : null) }, document: { getElementById: () => null, querySelectorAll: () => [], querySelector: () => null } };
  vm.createContext(sb); vm.runInContext(PART, sb); sb.store = store;
  return sb;
}

test('off and Normal by default, also for setups saved before this', () => {
  const e = env({ wifi: { ssid: 'A', pass: '12345678' } });
  for (const s of [{}, { qrWifiStep: 'yes', qrNote: 5, qrCard: 'huge' }]) {
    e.applyQrGuideSetup(s);
    assert.deepEqual([e.qrWifiStepOn, e.qrNoteOn, e.qrNoteText, e.qrCardSize], [false, false, '', 'm']);
  }
  assert.equal(e.qrGuidePreviewOn(), false);
});
test('a saved setup comes back', () => {
  const e = env(); e.applyQrGuideSetup({ qrWifiStep: true, qrNoteOn: true, qrNote: 'Salamat po!', qrCard: 'l' });
  assert.deepEqual([e.qrWifiStepOn, e.qrNoteOn, e.qrNoteNow(), e.qrCardSize], [true, true, 'Salamat po!', 'l']);
});
test('step 1 needs a Wi-Fi that is really set, and only when sharing offline', () => {
  assert.equal(env().qrStepWifi(), null);
  assert.equal(env({ offline: false, wifi: { ssid: 'A', pass: 'x' } }).qrStepWifi(), null);
  const w = env({ wifi: { ssid: 'HappySnap', pass: 'snap12345' } }).qrStepWifi();
  assert.deepEqual([w.ssid, w.pass], ['HappySnap', 'snap12345']);
  const e = env(); e.store.pb_wifi = '{broken'; assert.equal(e.qrStepWifi(), null);
});
test('instructions: length kept, blank lines trimmed, hidden when switched off', () => {
  const e = env();
  assert.equal(e.qrCleanNote('x'.repeat(999)).length, 240);
  assert.equal(e.qrCleanNote('a\r\nb\n\n\n\nc'), 'a\nb\n\nc');
  e.applyQrGuideSetup({ qrNote: 'Hello' }); assert.equal(e.qrNoteNow(), '');
});
test('samples fit, and are only offered while the box has none of the operator\'s own words', () => {
  for (const offline of [true, false]) for (const on of [true, false]) for (const lang of ['en', 'tl']) {
    const e = env({ offline }); e.qrWifiStepOn = on; const t = e.qrNoteSample(lang);
    assert.ok(t.length > 20 && t.length <= 240); assert.equal(e.qrNoteIsSample(t), true); assert.equal(e.qrWifiStepOn, on, 'checking changes nothing');
  }
  const e = env(); assert.equal(e.qrNoteIsSample(''), true); assert.equal(e.qrNoteIsSample('My words'), false);
});
test('the note is only ever set as text', () => {
  assert.ok(!/innerHTML[^;\n]*(note|Note|ssid|pass\b)/.test(PART.replace(/data-net="(ssid|pass)"/g, '')));
});
test('wired into the page: saved, restored, not a design change, and built', () => {
  for (const s of ["qrWifiStep: qrWifiStepOn || undefined", "qrNote: qrNoteText || undefined", "applyQrGuideSetup(s);", "'qrWifiStep', 'qrNoteOn', 'qrNote', 'qrCard'"]) assert.ok(SRC.includes(s), s);
  for (const id of ['qrGuideBox', 'qrWifiStepToggle', 'qrWifiStepWarn', 'qrWifiStepGo', 'qrNoteToggle', 'qrNoteText', 'qrCardSizeSelect', 'deskWifiStepToggle', 'qrNote']) assert.equal(BUILT.split('id="' + id + '"').length, 2, id);
  assert.ok(BUILT.includes('function syncQrGuide()') && BUILT.includes('#qrSection.qr-steps .qr-side'), 'npm run build');
  assert.ok(!/^(const|let|class)\s/m.test(PART.replace(/^ {6}/gm, '')), 'var / function only');
});
test('the paired tablet draws the steps and the note', () => {
  const html = guestBridgeHtml('tok');
  assert.ok(html.includes("className = 'qrsub'") && html.includes("className = 'qrnote'") && html.includes("toggle('qr-guide'"));
  const bridge = read('protected', 'src', 'bridge', 'tablet-bridge.js'); assert.ok(/sub: info\.sub/.test(bridge) && /\n    qrNote,/.test(bridge));
});
console.log(process.exitCode ? 'FAILED' : 'OK: ' + n + ' checks passed');
