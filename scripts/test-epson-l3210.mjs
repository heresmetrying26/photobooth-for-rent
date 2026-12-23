import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { assemble } from './assemble-booth.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const read = (...p) => readFileSync(join(ROOT, ...p), 'utf8');

function test(name, fn) {
  try { fn(); console.log('PASS:', name); }
  catch (e) { console.error('FAIL:', name); console.error(e); process.exitCode = 1; }
}

test('Web UI: L3210 720/1440 dpi is unlocked natively without beta gate while L8050 isolation is preserved', () => {
  const html = assemble().html;
  const a = html.indexOf('const WIFI_OPTS_KEY'), b = html.indexOf('function wifiSave(p) {');
  assert.ok(a > 0 && b > a, 'wifi options block found');
  const slice = html.slice(a, b);

  // 1) Legacy APK environment (no supportsL3210HiRes): keeps beta gate so test-epson-l8050 expectation stays intact
  const memOld = {};
  const storeOld = { getItem: k => (k in memOld ? memOld[k] : null), setItem: (k, v) => { memOld[k] = String(v); } };
  const l3210Usb = { usb: true, epsonL: true, borderless: true, escpr: true, epsonModel: 'L3210', vid: 1208, pid: 58993, name: 'Epson L3210 (USB)' };
  const l8050Usb = { usb: true, epsonL: true, borderless: true, escpr: true, epsonModel: 'L8050', vid: 1208, pid: 2150, name: 'Epson L8050 (USB)' };
  const l3276Usb = { usb: true, epsonL: true, borderless: true, escpr: true, epsonModel: 'L3276', vid: 1208, pid: 17498, name: 'Epson L3276 (USB)' };

  const sharedEnvArgs = ['localStorage', 'IOS_APP', 'printSize', 'paperFor', 'printerKey', 'printPrefs', 'stripTwoUp', 'sizedPhoto', 'l8050HiResAvailable'];
  const apiOld = new Function(...sharedEnvArgs,
    slice + '; return { isEpsonL3210, l3210HiResAvailable, epsonRasterBetaAllowed, wifiDefaultFor, wifiOptEff, wifiOpts };'
  )(storeOld, false, '4r', () => ({ w: 101.6, h: 152.4 }), () => 'k', { borderless: true, thermalQuality: 'best' }, () => false, () => false, () => false);

  assert.equal(apiOld.isEpsonL3210(l3210Usb), true, 'L3210 matched');
  assert.equal(apiOld.isEpsonL3210(l8050Usb), false, 'L8050 never matched as L3210');
  assert.equal(apiOld.isEpsonL3210(l3276Usb), false, 'L3276 not matched as L3210');
  assert.equal(apiOld.l3210HiResAvailable(l3210Usb), false, 'no bridge flag without supportsL3210HiRes');
  assert.equal(apiOld.epsonRasterBetaAllowed(l3210Usb), true, 'legacy beta fallback kept on older APKs');

  // 2) Modern APK environment (window.__PBNet.supportsL3210HiRes() === true)
  const memNew = {};
  const storeNew = { getItem: k => (k in memNew ? memNew[k] : null), setItem: (k, v) => { memNew[k] = String(v); } };
  const fakeWin = { __PBNet: { supportsL3210HiRes: () => true, supportsL8050HiRes: () => true }, __PB: { debugOpt: false } };
  const paperForFn = s => (s === '5x7' ? { w: 127, h: 177.8 } : s === 'a4' ? { w: 210, h: 297 } : { w: 101.6, h: 152.4 });
  const apiNew = new Function('window', ...sharedEnvArgs, 'pbDebug',
    slice + '; return { isEpsonL3210, l3210HiResAvailable, epsonRasterBetaAllowed, wifiDefaultFor, wifiOptEff, wifiOpts, wifiOptsSet };'
  )(fakeWin, storeNew, false, '4r', paperForFn, () => 'k', { borderless: true, thermalQuality: 'best' }, () => false, () => false, () => true, () => false);

  assert.equal(apiNew.l3210HiResAvailable(l3210Usb), true, 'native hi-res detected via bridge');
  assert.equal(apiNew.epsonRasterBetaAllowed(l3210Usb), false, 'JS beta path bypassed when Kotlin native L3210 engine is present');
  assert.equal(apiNew.wifiDefaultFor(l3210Usb, 'quality'), 'high720', 'L3210 defaults to 720 dpi out of the box');
  assert.equal(apiNew.wifiDefaultFor(l3210Usb, 'media'), 'photo', 'L3210 defaults to Glossy photo paper');
  assert.equal(apiNew.wifiOptEff(l3210Usb, 'quality'), 'high720', 'effective quality is high720 with pbDebug off');

  // Migrates stored old debug rnormal cleanly to high720, keeps rbest (1440x720), normal (360), draft
  apiNew.wifiOptsSet(l3210Usb, 'quality', 'rnormal');
  assert.equal(apiNew.wifiOptEff(l3210Usb, 'quality'), 'high720', 'stale rnormal migrates to high720');
  apiNew.wifiOptsSet(l3210Usb, 'quality', 'rbest');
  assert.equal(apiNew.wifiOptEff(l3210Usb, 'quality'), 'rbest', '1440x720 Best works without pbDebug');
  apiNew.wifiOptsSet(l3210Usb, 'quality', 'normal');
  assert.equal(apiNew.wifiOptEff(l3210Usb, 'quality'), 'normal', '360 dpi Normal honored');

  // L8050 still refuses rbest/rnormal completely
  apiNew.wifiOptsSet(l8050Usb, 'quality', 'rbest');
  assert.equal(apiNew.wifiOpts(l8050Usb).quality, 'high', '6-ink L8050 still rejects L3210 rbest');

  // Borderless only enabled for L3210-supported borderless paper sizes; 5x7 & A4 disable borderless
  const api5x7 = new Function('window', ...sharedEnvArgs, 'pbDebug',
    slice + '; return { wifiOpts };'
  )(fakeWin, storeNew, false, '5x7', paperForFn, () => 'k', { borderless: true, thermalQuality: 'best' }, () => false, () => false, () => true, () => false);
  assert.equal(api5x7.wifiOpts(l3210Usb).borderless, false, '5x7 automatically enforces bordered on L3210');

  const l3210Ui = html.slice(html.indexOf('function l3210DpiFor(paper)'), html.indexOf('function buildPrintCanvas('));
  assert.ok(/function l3210DpiFor\(paper\)/.test(l3210Ui), 'l3210DpiFor present');
  assert.ok(/Math\.max\(paper\.w, paper\.h\) <= 190 \? 720 : 360/.test(html), 'l3210DpiFor renders 720 dpi on photo sizes <=5x7 and caps A4 canvas at 360 dpi');
  assert.ok(/let _lastWifiPollSig = '';/.test(html), '3s printer list poll diffs signature before rebuilding DOM');
  assert.ok(/probeAndroidChromeHelper/.test(html) && /androidChromeHelper/.test(html), 'Android Chrome 127.0.0.1:17321 PrintHelperService probe wired');
  assert.ok(/q\.needsPermission/.test(html) && /Tap Allow on USB permission prompt/.test(html), 'pwUsbCheck surfaces missing USB permission instead of false Ready');
});

test('Android Kotlin: EpsonL3210RasterJob geometry, LUTs, nozzle alignment, NetPrintBridge wiring, and brace balance', () => {
  const jobKt = read('android', 'app', 'src', 'main', 'java', 'com', 'photobooth4u', 'booth', 'EpsonL3210RasterJob.kt');
  const bridgeKt = read('android', 'app', 'src', 'main', 'java', 'com', 'photobooth4u', 'booth', 'NetPrintBridge.kt');
  const helperKt = read('android', 'app', 'src', 'main', 'java', 'com', 'photobooth4u', 'booth', 'UsbCameraHelper.kt');

  // 1. Decode embedded Base64 LUTs and check size + known black/white corners from driver capture
  for (const label of ['LUT720_B64', 'LUT1440_B64']) {
    const m = jobKt.match(new RegExp(label + '\\s*=\\s*[\\r\\n\\s]*"([A-Za-z0-9+/=]+)"'));
    assert.ok(m, label + ' present');
    const buf = Buffer.from(m[1], 'base64');
    assert.equal(buf.length, 729 * 4, label + ' decodes to exact 729*4 bytes');
    assert.deepEqual([...buf.subarray(728 * 4, 729 * 4)], [0, 0, 0, 0], label + ' white corner is pure 0 ink');
  }
  const m720 = jobKt.match(/LUT720_B64\s*=\s*[\r\n\s]*"([A-Za-z0-9+/=]+)"/);
  const buf720 = Buffer.from(m720[1], 'base64');
  assert.deepEqual([...buf720.subarray(0, 4)], [99, 111, 111, 92], 'LUT720 pure black matches captured EPSON L3210 Series driver');

  const m1440 = jobKt.match(/LUT1440_B64\s*=\s*[\r\n\s]*"([A-Za-z0-9+/=]+)"/);
  const buf1440 = Buffer.from(m1440[1], 'base64');
  assert.deepEqual([...buf1440.subarray(0, 4)], [65, 71, 71, 54], 'LUT1440 pure black matches captured EPSON L3210 Series driver');

  // 1b. Epson Matte has its own tables (2026-12-02, from the installed driver printing a 729-colour chart to a file): black and dark
  // tones are black ink alone, where the glossy tables build black from all four inks; the lookup picks them for the matte paper only.
  for (const [label, mono] of [['LUT720_MATTE_B64', 150], ['LUT1440_MATTE_B64', 120]]) {
    const m = jobKt.match(new RegExp(label + '\\s*=\\s*[\\r\\n\\s]*"([A-Za-z0-9+/=]+)"'));
    assert.ok(m, label + ' present');
    const buf = Buffer.from(m[1], 'base64');
    assert.equal(buf.length, 729 * 4, label + ' decodes to exact 729*4 bytes');
    assert.deepEqual([...buf.subarray(728 * 4, 729 * 4)], [0, 0, 0, 0], label + ' white corner is pure 0 ink');
    const [c, mg, y, k] = [...buf.subarray(0, 4)];
    assert.ok(k >= mono && c < 30 && mg < 40 && y < 30, label + ' black = black ink only (K ' + k + ', C/M/Y ' + [c, mg, y] + ')');
  }
  assert.ok(/fun lutFor\(use1440: Boolean, mediaCode: Int\)[\s\S]{0,200}mediaCode == MEDIA_MATTE/.test(jobKt), 'matte tables are chosen by the paper code');
  assert.ok(/val paperLut = [^\n]*else lutFor\(use1440, cfg\.mediaCode\)/.test(jobKt), 'the job uses lutFor, not the glossy table directly');
  // The Black ink setting (0 = the paper table untouched; not on matte) and the square-pixel placement that keeps Best 1440x720 upright.
  // Their behaviour is checked on the compiled engine by tools/epson-raster/jvm-sim/PlacementTest.kt.
  assert.ok(/val lut = if \(matte\) paperLut else withBlackInk\(paperLut, [^\n]*cfg\.blackInk\)/.test(jobKt), 'black ink setting applied to the photo paper table only');
  assert.ok(/val baseW = aw \/ hx\s+val turn = \(srcW > srcH\) != \(baseW > ah\)/.test(jobKt), 'turning is decided on square pixels, not 1440 dpi dot counts');
  assert.ok(/blackInk = optJson\.optInt\("blackInk", 0\)\.coerceIn\(0, 100\)/.test(bridgeKt), 'l3210RasterConfig reads blackInk');
  assert.ok(/fun supportsL3210BlackInk\(\): Boolean = true/.test(bridgeKt), 'supportsL3210BlackInk exposed');

  // 1b2. Epson L382 Glossy (e_wf1rre.inf PhotographicHighGloss MI 0x0b) tables: strictly K=0 across all 729 entries, richer CMY, pure 0 white
  for (const [label, expBlack] of [['LUT720_L382_B64', [117, 131, 103, 0]], ['LUT1440_L382_B64', [87, 106, 75, 0]]]) {
    const m = jobKt.match(new RegExp(label + '\\s*=\\s*[\\r\\n\\s]*"([A-Za-z0-9+/=]+)"'));
    assert.ok(m, label + ' present');
    const buf = Buffer.from(m[1], 'base64');
    assert.equal(buf.length, 729 * 4, label + ' decodes to exact 729*4 bytes');
    assert.deepEqual([...buf.subarray(728 * 4, 729 * 4)], [0, 0, 0, 0], label + ' white corner is pure 0 ink');
    assert.deepEqual([...buf.subarray(0, 4)], expBlack, label + ' black corner matches EPSON L382 Series driver');
    let maxK = 0;
    for (let i = 0; i < 729; i++) if (buf[i * 4 + 3] > maxK) maxK = buf[i * 4 + 3];
    assert.equal(maxK, 0, label + ' uses strictly zero K ink on all 729 nodes');
  }
  assert.ok(/"photol382" -> MEDIA_ULTRA_GLOSSY/.test(jobKt), 'photol382 sends MI 0x0b');
  assert.ok(/@JavascriptInterface\s+fun supportsL3210L382\(\): Boolean = true/.test(bridgeKt), 'supportsL3210L382 exposed');
  assert.ok(/l382Color = mediaStr == "photol382"/.test(bridgeKt), 'l3210RasterConfig wires photol382 -> l382Color');
  assert.ok(/"photopg", "photol382" -> EscprJob\.MEDIA_PREMIUM_GLOSSY/.test(bridgeKt), '360 dpi fallback maps photol382 to Premium Glossy');

  // 1c. The paper bytes the app sends and how the paper options are mapped are unchanged (Glossy 0x34, Semigloss 0x0c, "photopg" 0x0b,
  // Matte 0x05, Plain 0x00), and NetPrintBridge's L3210 config still hands quality / paper straight through.
  for (const [name, code] of [['PLAIN', '0x00'], ['MATTE', '0x05'], ['ULTRA_GLOSSY', '0x0b'], ['SEMI_GLOSS', '0x0c'], ['GLOSSY', '0x34']]) {
    assert.ok(new RegExp('const val MEDIA_' + name + ' = ' + code + '\\b').test(jobKt), 'MEDIA_' + name + ' = ' + code);
  }
  assert.ok(/"photopg", "ultraglossy" -> MEDIA_ULTRA_GLOSSY/.test(jobKt), 'photopg still sends 0x0b');
  assert.ok(/if \(qStr == "normal" \|\| qStr == "draft"\) return null/.test(bridgeKt), 'L3210 config: Normal / Draft still use the 360 dpi path, as before');

  // 2. Physical nozzle offsets & header parameters
  assert.ok(/chEsc = intArrayOf\(2, 1, 4, 0\)/.test(jobKt), 'C=2, M=1, Y=4, K=0');
  assert.ok(/chDy = intArrayOf\(0, -60, -120, 0\)/.test(jobKt), 'DY = 0, -60, -120, 0');
  assert.ok(/chKSub = intArrayOf\(0, 0, 0, 2\)/.test(jobKt), 'Black nozzle +2 dots stagger at 720 dpi');
  assert.ok(/PaperSpec\(2880, 4320, 0x0a, true\)/.test(jobKt), '4x6 borderless spec');
  assert.ok(/PaperSpec\(2522, 3600, 0x0f, true\)/.test(jobKt), '3.5x5 borderless spec');
  assert.ok(/PaperSpec\(2834, 4196, 0x10, true\)/.test(jobKt), '100x148 borderless spec');
  assert.ok(/PaperSpec\(2880, 5120, 0x2b, true\)/.test(jobKt), '16:9 wide borderless spec');
  assert.ok(/PaperSpec\(3600, 5044, 0x1c, false\)/.test(jobKt), '5x7 bordered-only spec');
  assert.ok(/PaperSpec\(5952, 8418, 0x00, false\)/.test(jobKt), 'A4 bordered-only spec');

  // 3. NetPrintBridge & UsbCameraHelper integration (scoped cleanly per method!)
  assert.ok(/@JavascriptInterface\s+fun supportsL3210HiRes\(\): Boolean = true/.test(bridgeKt), 'supportsL3210HiRes exposed');
  assert.ok(/private fun l3210RasterConfig\(/.test(bridgeKt), 'l3210RasterConfig present');
  assert.ok(/private fun epsonL360EscprConfig\(/.test(bridgeKt), 'epsonL360EscprConfig present');

  const pElStart = bridgeKt.indexOf('fun printEpsonL(');
  const pElEnd = bridgeKt.indexOf('private fun usbName(', pElStart);
  assert.ok(pElStart > 0 && pElEnd > pElStart, 'printEpsonL body isolated');
  const pElBody = bridgeKt.slice(pElStart, pElEnd);
  assert.ok(!/EscprJob\.build\(/.test(pElBody), 'printEpsonL no longer uses slow OOM EscprJob.build');
  assert.ok(/EpsonL3210RasterJob\.stream\(/.test(pElBody), 'printEpsonL streams L3210 via EpsonL3210RasterJob');
  assert.ok(pElBody.indexOf('decodeByteArray') < pElBody.indexOf('for (c in 0 until copyCount)'), 'printEpsonL decodes JPEG bitmap once outside copies loop');

  const pFhStart = bridgeKt.indexOf('fun printFromHelper(');
  const pFhEnd = bridgeKt.indexOf('selphy ->', pFhStart);
  assert.ok(pFhStart > 0 && pFhEnd > pFhStart, 'printFromHelper epsonL branch isolated');
  const pFhBody = bridgeKt.slice(pFhStart, pFhEnd);
  assert.ok(!/EscprJob\.build\(/.test(pFhBody), 'printFromHelper no longer uses slow OOM EscprJob.build');
  assert.ok(/EpsonL3210RasterJob\.stream\(/.test(pFhBody), 'printFromHelper streams L3210 via EpsonL3210RasterJob');
  assert.ok(/EpsonL3210RasterJob\.isBorderlessSize\(widthMm, heightMm\)/.test(pFhBody), 'printFromHelper enforces L3210 borderless paper sizes');

  assert.ok(/\.put\("l3210HiRes", epsonModelName == "L3210"\)/.test(bridgeKt), 'usbListInto flags l3210HiRes');
  assert.ok(/0x1188 to "L3210"/.test(bridgeKt), 'EpsonLModels maps real Epson L3210 USB PID 0x1188');
  assert.ok(/0x11C8 to "L3276"/.test(bridgeKt), 'EpsonLModels maps real Epson L3270/L3276 USB PID 0x11C8');
  assert.ok(/Regex\("\(\?i\)\(\?:\^\|\[\^A-Za-z0-9\]\)L3210\(\?!\[0-9\]\)"\)\.containsMatchIn\(prod\) -> "L3210"/.test(bridgeKt), 'EpsonLModels matches L3210 by product name / IEEE-1284 fallback');
  assert.ok(/vendor-id="1208" product-id="4488"/.test(read('android', 'app', 'src', 'main', 'res', 'xml', 'usb_device_filter.xml')), 'usb_device_filter includes real L3210 PID 4488 (0x1188)');
  assert.ok(/\[0x1188,\s*'L3210'\]/.test(read('desktop', 'lib', 'escprusb.mjs')), 'desktop escprusb includes real L3210 PID 0x1188');
  assert.ok(/req\.optJSONObject\("options"\)/.test(helperKt), 'UsbCameraHelper forwards optional print options to printFromHelper');
  assert.ok(read('android', 'app', 'src', 'main', 'assets', 'booth.html') === read('protected', 'booth.html'), 'Android assets booth.html synced with protected/booth.html');
});

test('Web UI: real L3210 PID 4488 (0x1188), saved-printer auto-upgrade via wifiRelink, and Paper type / Quality options UI', () => {
  const html = assemble().html;
  const a = html.indexOf('const WIFI_OPTS_KEY'), b = html.indexOf('function wifiSave(p) {');
  assert.ok(a > 0 && b > a, 'wifi options + relink block found');
  const slice = html.slice(a, b);

  // Build minimal DOM harness for wifiOptsUI
  const mkEl = (id) => ({
    id,
    style: { display: '' },
    _tc: '',
    get textContent() { return this._tc; },
    set textContent(v) { this._tc = String(v); if (v === '') this.children = []; },
    value: '',
    dataset: {},
    children: [],
    appendChild(c) { this.children.push(c); },
    classList: { _s: new Set(), toggle(k, v) { if (v) this._s.add(k); else this._s.delete(k); } }
  });
  const ids = ['wifiOptions', 'wifiOptColor', 'wifiOptColorLbl', 'wifiOptQuality', 'wifiOptQualityLbl', 'wifiOptMedia', 'wifiOptMediaLbl', 'wifiOptMatteHigh', 'wifiOptBlackInkRow', 'wifiOptBlackInk', 'wifiOptBlackInkVal', 'wifiOptBlackInkHint', 'wifiOptCanonMode', 'wifiOptCanonModeLbl', 'wifiOptUpdateHint'];
  const els = Object.fromEntries(ids.map(id => [id, mkEl(id)]));
  const fakeDoc = {
    getElementById: (id) => els[id] || null,
    createElement: (tag) => ({ tag, value: '', textContent: '' })
  };

  // Start with a stale saved L3210 printer from an older APK (PID 4488 missed 0xE671 -> saved as generic escpr with epsonL=false)
  const staleL3210 = { ip: 'usb:/dev/bus/usb/001/002', name: 'Epson L3210 Series (USB)', usb: true, escpr: true, ipp: false, raw: false, epsonL: false, epsonModel: '', l3210HiRes: false, borderless: false, vid: 1208, pid: 4488, qualities: [], colorModes: [], mediaTypes: [] };
  const mem = { pb_wifi_printer_by_size: JSON.stringify({ '4r': staleL3210 }) };
  const store = { getItem: k => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); } };
  const fakeWin = { __PBNet: { supportsL3210HiRes: () => true, supportsL8050HiRes: () => true }, __PB: { debugOpt: false } };

  const api = new Function(
    'window', 'document', 'localStorage', 'IOS_APP', 'printSize', 'paperFor', 'printerKey', 'printPrefs',
    'stripTwoUp', 'sizedPhoto', 'l8050HiResAvailable', 'wifiNetAvailable', 'WIFI_PRINTER_KEY', 'wifiPrinter', 'wifiDefault',
    slice + '; return { isEpsonL3210, wifiRelink, wifiOptsUI, wifiOpts, wifiOptsSet, getPrinter: () => wifiPrinter, setPrinter: (p) => { wifiPrinter = p; }, getSizeMap: () => wifiSizeMap };'
  )(fakeWin, fakeDoc, store, false, '4r', () => ({ w: 101.6, h: 152.4 }), () => '4r', { borderless: true, thermalQuality: 'best' },
    () => false, () => false, () => true, () => true, 'pb_wifi_printer', Object.assign({}, staleL3210), Object.assign({}, staleL3210));

  assert.equal(api.isEpsonL3210({ usb: true, vid: 1208, pid: 4488, name: 'USB printer' }), true, 'real L3210 PID 4488 (0x1188) recognized in JS');

  // 1) Before APK upgrade (epsonL=false): shows update hint instead of hiding the box silently
  api.wifiOptsUI();
  assert.equal(els.wifiOptions.style.display, '', 'options box visible with APK update hint on legacy APK');
  assert.equal(els.wifiOptUpdateHint.style.display, '', 'update hint shown on legacy APK');
  assert.match(els.wifiOptUpdateHint.textContent, /Update the photobooth4u Android app/, 'update hint guides operator');
  assert.equal(els.wifiOptQuality.style.display, 'none', 'legacy APK does not show broken L3210 quality dropdown');

  // 2) After APK upgrade (same USB path): wifiRelink upgrades stale saved L3210 to epsonL=true, l3210HiRes=true
  const liveL3210 = { ip: 'usb:/dev/bus/usb/001/002', name: 'Epson L3210 (USB)', usb: true, escpr: true, ipp: false, raw: false, epsonL: true, epsonModel: 'L3210', l3210HiRes: true, borderless: true, vid: 1208, pid: 4488, needsPermission: false, noDriver: false };
  api.wifiRelink({ printers: [liveL3210] });
  const upgraded = api.getPrinter();
  assert.equal(upgraded.epsonL, true, 'wifiRelink upgraded epsonL=true at same USB address');
  assert.equal(upgraded.name, 'Epson L3210 (USB)', 'wifiRelink updated display name to canonical Epson L3210 (USB)');
  assert.equal(upgraded.epsonModel, 'L3210', 'wifiRelink set epsonModel=L3210');
  assert.equal(upgraded.l3210HiRes, true, 'wifiRelink set l3210HiRes=true');
  assert.equal(upgraded.borderless, true, 'wifiRelink set borderless=true');
  assert.equal(api.getSizeMap()['4r'].epsonL, true, 'saved size map also upgraded');
  assert.equal(api.getSizeMap()['4r'].name, 'Epson L3210 (USB)', 'saved size map name updated');

  // 3) wifiOptsUI now exposes Colour, Quality (4 choices), Paper type (5 choices including Matte), and Matte + Best one-tap
  api.wifiOptsUI();
  assert.equal(els.wifiOptions.style.display, '', 'options box visible after upgrade');
  assert.equal(els.wifiOptUpdateHint.style.display, 'none', 'update hint hidden once epsonL is active');
  assert.equal(els.wifiOptColor.style.display, '', 'Colour dropdown shown');
  assert.equal(els.wifiOptQuality.style.display, '', 'Quality dropdown shown');
  assert.deepEqual(els.wifiOptQuality.children.map(o => o.value), ['high720', 'rbest', 'normal', 'draft'], 'all 4 L3210 quality choices listed');
  assert.equal(els.wifiOptMedia.style.display, '', 'Paper type dropdown shown');
  assert.deepEqual(els.wifiOptMedia.children.map(o => o.value), ['photo', 'photopg', 'photosg', 'matte', 'plain'], 'without supportsL3210L382, lists 5 base L3210 paper types');
  assert.equal(els.wifiOptMatteHigh.style.display, '', 'Matte + Best one-tap button shown');
  assert.equal(els.wifiOptMatteHigh.dataset.q, 'rbest', 'Matte + Best picks 1440x720 Best');

  // 3b) When APK advertises supportsL3210L382() === true, exposes "Photo paper (glossy · L382 rich colour)"
  fakeWin.__PBNet.supportsL3210L382 = () => true;
  api.wifiOptsUI();
  assert.deepEqual(els.wifiOptMedia.children.map(o => o.value), ['photo', 'photol382', 'photopg', 'photosg', 'matte', 'plain'], 'with supportsL3210L382, exposes L382 rich glossy option');
  delete fakeWin.__PBNet.supportsL3210L382;

  // 3c) Black ink slider: only with an APK that has it, on High / Best, not on matte; saved per printer and sent with the print
  assert.equal(els.wifiOptBlackInkRow.style.display, 'none', 'no Black ink slider on an APK without it');
  assert.equal('blackInk' in api.wifiOpts(api.getPrinter()), false, 'no blackInk sent to an APK without it');
  fakeWin.__PBNet.supportsL3210BlackInk = () => true;
  api.wifiOptsUI();
  assert.equal(els.wifiOptBlackInkRow.style.display, '', 'slider shown on High 720 + glossy');
  assert.equal(api.wifiOpts(api.getPrinter()).blackInk, 0, 'starts at 0 (print unchanged)');
  api.wifiOptsSet(api.getPrinter(), 'blackInk', '50');
  api.wifiOptsUI();
  assert.equal(els.wifiOptBlackInk.value, '50', 'slider shows the saved value');
  assert.equal(api.wifiOpts(api.getPrinter()).blackInk, 50, 'saved value goes to the printer');
  api.wifiOptsSet(api.getPrinter(), 'media', 'matte');
  api.wifiOptsUI();
  assert.equal(els.wifiOptBlackInkRow.style.display, 'none', 'hidden on matte (black ink already)');
  api.wifiOptsSet(api.getPrinter(), 'media', 'photo');
  api.wifiOptsSet(api.getPrinter(), 'quality', 'normal');
  api.wifiOptsUI();
  assert.equal(els.wifiOptBlackInkRow.style.display, 'none', 'hidden on Normal (other print path)');
  api.wifiOptsSet(api.getPrinter(), 'quality', 'rbest');
  fakeWin.__PBNet.supportsL3210L382 = () => true;
  api.wifiOptsSet(api.getPrinter(), 'media', 'photol382');
  api.wifiOptsUI();
  assert.equal(els.wifiOptBlackInkRow.style.display, '', 'shown on Best');
  assert.match(els.wifiOptBlackInkHint.textContent, /^L382 rich colour makes black from the colour inks/, 'L382 warns about greenish black');
  delete fakeWin.__PBNet.supportsL3210L382;
  delete fakeWin.__PBNet.supportsL3210BlackInk;

  // 4) Replugged at a new USB bus path after rename ("Epson L3210 Series (USB)" -> "Epson L3210 (USB)") without vid/pid
  const staleNoPid = { ip: 'usb:/dev/bus/usb/001/002', name: 'Epson L3210 Series (USB)', usb: true, escpr: true, epsonL: false, vid: 0, pid: 0 };
  api.setPrinter(staleNoPid);
  api.wifiRelink({ printers: [Object.assign({}, liveL3210, { ip: 'usb:/dev/bus/usb/001/009' })] });
  assert.equal(api.getPrinter().ip, 'usb:/dev/bus/usb/001/009', 'relinks across USB bus path change & display rename');
  assert.equal(api.getPrinter().epsonL, true, 'upgrades epsonL after bus path change');
});

test('Diagnostics: the print result logs what the Android app reports about an Epson L-series job', () => {
  const html = assemble().html;
  const a = html.indexOf('window.__PBNetResult = function (r) {'), b = html.indexOf('window.__PBNetDiag = function (d) {');
  assert.ok(a > 0 && b > a, 'print result handler found');
  const lines = [];
  const fakeWin = { pbDiag: (tag, msg) => lines.push(msg) };
  const jobs = { j1: { t0: Date.now(), res() {}, rej() {} } };
  new Function('window', 'wifiJobs', 'showToast', html.slice(a, b))(fakeWin, jobs, () => {});
  const long = 'Printer after: ' + 'x'.repeat(200);
  fakeWin.__PBNetResult({ job: 'j1', ok: true, diag: ['Epson job: L3210 raster 1440x720', long] });
  assert.ok(lines.includes('Epson job: L3210 raster 1440x720'), 'Android line logged');
  assert.ok(lines.includes(long.slice(0, 148)) && lines.some(l => l.startsWith('(cont.) ')), 'long line split, nothing longer than the log keeps');
});

test('Python cross-check: all L3210 hybrid borderless and bordered weave schedules cover 100% of rows', () => {
  const pyOut = execFileSync('python', [
    '-c',
    `
papers = [(2880,4320,True),(2522,3600,True),(2834,4196,True),(2880,5120,True),(3600,5044,False),(5952,8418,False)]
for sw, sh, bl_ok in papers:
  for bl in ([True, False] if bl_ok else [False]):
    for dpiH in (720, 1440):
      hx = 2 if dpiH == 1440 else 1
      xstep = 2 * hx
      ah = (sh + 170) if bl else (sh - 168)
      top = 166 if bl else 320
      yPos = (51 if dpiH==1440 else 55) if bl else (100 if dpiH==1440 else 112)
      yEnd = top + ah + 480 + 240
      cc = [0,0,0,0]; pIdx = 0
      cov = [0]*ah
      while yPos <= yEnd:
        xo = cc[yPos & 3] % xstep; cc[yPos & 3] += 1
        for ci, (dy, ks) in enumerate([(0,0),(-60,0),(-120,0),(0,2)]):
          shf = ci*4 + xo
          for n in range(59):
            yr = yPos + 4*(n + dy) - ks - top
            if 0 <= yr < ah: cov[yr] |= (1 << shf)
        if bl:
          slow = (yPos < (741 if dpiH==1440 else 737)) or (yPos >= sh - (83 if dpiH==1440 else 90))
          adv = ((9 if pIdx%2==0 else 6) if slow else (13 if pIdx%2==0 else 14)) if dpiH==1440 else ((17 if pIdx%2==0 else 14) if slow else (26 if pIdx%2==0 else 25))
        else:
          adv = (14 if pIdx%2==0 else 13) if dpiH==1440 else (26 if pIdx%2==0 else 25)
        pIdx += 1; yPos += adv
      fm = (1<<xstep)-1; tgt = fm|(fm<<4)|(fm<<8)|(fm<<12)
      miss = sum(1 for v in cov if v != tgt)
      assert miss == 0, (sw, sh, bl, dpiH, miss)
print("ALL_18_SCHEDULES_ZERO_MISSING")
`
  ], { encoding: 'utf8' }).trim();
  assert.equal(pyOut, 'ALL_18_SCHEDULES_ZERO_MISSING');
});
