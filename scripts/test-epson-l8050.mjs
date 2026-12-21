// Behaviour tests for the Epson L8050 4R borderless page (protected/src/printer/epson-l8050.js).
// Run: node scripts/test-epson-l8050.mjs      (no printer or browser needed)
//
// What this proves: the page is built from the numbers Epson's own Windows driver sends for a 4 x 6 in borderless job, and a printer
// that starts a 1:1 page at the corner of that print area puts the picture on the sheet edge to edge (within half a pixel).
// What it CANNOT prove: that the L8050's own IPP path really starts the page at that corner (it needs one real print).
import { rhv2CompressChannel as desktopRhv2 } from '../desktop/lib/escprusb.mjs';
import { strict as assert } from 'node:assert';
import { existsSync, readFileSync } from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { assemble } from './assemble-booth.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = readFileSync(join(ROOT, 'protected', 'src', 'printer', 'epson-l8050.js'), 'utf8');
let passed = 0;
const test = (name, fn) => { try { fn(); passed++; console.log('PASS: ' + name); } catch (e) { console.error('FAIL: ' + name + '\n  ' + (e && e.stack || e)); process.exitCode = 1; } };

// A canvas that really holds pixels (nearest-neighbour drawImage), so the page can be inspected.
function mkCanvas(w = 0, h = 0) {
  const cv = { width: w, height: h, px: null };
  const ensure = () => { if (!cv.px || cv.px.length !== cv.width * cv.height) cv.px = new Uint32Array(cv.width * cv.height).fill(0x00000000); };
  cv.getContext = () => ({
    fillStyle: '#000000', imageSmoothingEnabled: true,
    fillRect(x, y, ww, hh) { ensure(); const c = this.fillStyle === '#ffffff' ? 0xffffffff : 0xff000000; for (let j = y; j < y + hh; j++) for (let i = x; i < x + ww; i++) cv.px[j * cv.width + i] = c; },
    drawImage(s, ...a) {
      ensure();
      let sx = 0, sy = 0, sw = s.width, sh = s.height, dx, dy, dw, dh;
      if (a.length === 2) { [dx, dy] = a; dw = sw; dh = sh; }
      else if (a.length === 8) { [sx, sy, sw, sh, dx, dy, dw, dh] = a; }
      else throw new Error('unexpected drawImage call with ' + a.length + ' arguments');
      for (let j = 0; j < dh; j++) for (let i = 0; i < dw; i++) {
        const X = dx + i, Y = dy + j; if (X < 0 || Y < 0 || X >= cv.width || Y >= cv.height) continue;
        const u = sx + Math.min(sw - 1, Math.floor(i * sw / dw)), v = sy + Math.min(sh - 1, Math.floor(j * sh / dh));
        cv.px[Y * cv.width + X] = s.px[v * s.width + u];
      }
    }
  });
  return cv;
}
const load = () => { const g = {}; vm.runInNewContext(src, { window: g, globalThis: g, document: { createElement: () => mkCanvas() } }); return g._epsonL8050; };
const L = load();

// ---- the numbers the Windows driver wrote (setj of a 4x6 borderless job, captured through a file-port queue with the L8050 driver)
const SETJ_BORDERLESS = '00 00 0b 40 00 00 10 e0 ff ea ff b4 00 00 0b d8 00 00 11 30 01 00';
function readSetj(hex) {
  const b = Buffer.from(hex.replace(/ /g, ''), 'hex');
  return { sheetW: b.readUInt32BE(0), sheetH: b.readUInt32BE(4), top: b.readInt16BE(8), left: b.readInt16BE(10), areaW: b.readUInt32BE(12), areaH: b.readUInt32BE(16) };
}

test('constants are the ones in the driver job', () => {
  const j = readSetj(SETJ_BORDERLESS);
  assert.equal(L.GEO.sheetW, j.sheetW); assert.equal(L.GEO.sheetH, j.sheetH);
  assert.equal(L.GEO.left, -j.left); assert.equal(L.GEO.top, -j.top);
  assert.equal(L.GEO.left + L.GEO.sheetW + L.GEO.right, j.areaW);
  assert.equal(L.GEO.top + L.GEO.sheetH + L.GEO.bottom, j.areaH);
});

test('page size and offsets at 300 dpi', () => {
  const g = L.layout(1200, 1800);
  assert.deepEqual({ w: g.pageW, h: g.pageH, l: g.left, t: g.top }, { w: 1264, h: 1833, l: 32, t: 9 });
});

for (const [w, h] of [[1200, 1800], [2400, 3600], [600, 900]]) {
  test('sheet lands on the sheet within half a pixel (' + w + 'x' + h + ')', () => {
    const g = L.layout(w, h), s = w / L.GEO.sheetW;
    // The printer puts the page's top-left corner at (-76, -22) of the sheet (in 1/720 in); the picture is g.left / g.top in.
    const sheetX = -L.GEO.left * s + g.left, sheetY = -L.GEO.top * s + g.top;
    assert.ok(Math.abs(sheetX) <= 0.5 && Math.abs(sheetY) <= 0.5, 'picture starts at ' + sheetX + ', ' + sheetY + ' px from the sheet corner');
    // and the page reaches at least as far past the sheet as the print area does, on every side (so no white can show)
    assert.ok(g.pageW - g.left - w >= Math.round(L.GEO.right * s) && g.pageH - g.top - h >= Math.round(L.GEO.bottom * s));
  });
}

test('not a 4x6 portrait canvas: left alone', () => {
  assert.equal(L.layout(1800, 1200), null);          // landscape
  assert.equal(L.layout(1500, 2100), null);          // 5x7
  assert.equal(L.layout(0, 0), null);
  const cv = mkCanvas(1800, 1200); assert.equal(L.bleedPage(cv, () => mkCanvas()), cv);
});

test('applies only to an L8050, borderless, 4x6', () => {
  const cv = { width: 1200, height: 1800 }, p4 = { w: 101.6, h: 152.4 }, bl = { borderless: true };
  assert.ok(L.applies({ usb: true, vid: 1208, pid: 2150, name: 'USB printer' }, p4, bl, cv));
  assert.ok(L.applies({ name: 'Epson L8050 (USB)' }, p4, bl, cv));
  assert.ok(L.applies({ name: 'EPSON L8050 Series' }, p4, bl, cv));
  assert.ok(!L.applies({ name: 'Epson L8050 (USB)' }, p4, { borderless: false }, cv), 'borderless off');
  assert.ok(!L.applies({ name: 'Epson L8050 (USB)' }, { w: 127, h: 177.8 }, bl, cv), '5x7');
  assert.ok(!L.applies({ name: 'Epson L8050 (USB)' }, p4, bl, { width: 1800, height: 1200 }), 'landscape page');
  for (const n of ['Epson L805', 'Epson L3210', 'EPSON L18050 Series', 'Epson L80500', 'Canon G1010', '']) assert.ok(!L.applies({ name: n }, p4, bl, cv), n);
  assert.ok(!L.applies(null, p4, bl, cv));
});

test('bleedPage: picture 1:1 in place, strips and corners from its own edge pixels', () => {
  const w = 1200, h = 1800, cv = mkCanvas(w, h), RED = 0xff0000ff, GRN = 0xff00ff00, BLU = 0xffff0000, YEL = 0xff00ffff, GRY = 0xff808080;
  cv.px = new Uint32Array(w * h).fill(GRY);
  for (let x = 0; x < w; x++) { cv.px[x] = RED; cv.px[(h - 1) * w + x] = GRN; }             // top row red, bottom row green
  for (let y = 1; y < h - 1; y++) { cv.px[y * w] = BLU; cv.px[y * w + w - 1] = YEL; }       // left column blue, right column yellow
  const page = L.bleedPage(cv, () => mkCanvas()), g = L.layout(w, h), at = (x, y) => page.px[y * page.width + x];
  assert.equal(page.width, g.pageW); assert.equal(page.height, g.pageH);
  assert.equal(at(g.left, g.top + 5), BLU);                          // picture's left column is where the sheet's left edge is
  assert.equal(at(g.left + w - 1, g.top + 5), YEL);
  assert.equal(at(g.left + 5, g.top), RED);
  assert.equal(at(g.left + 5, g.top + h - 1), GRN);
  assert.equal(at(g.left + 600, g.top + 900), GRY);                  // inside: untouched
  assert.equal(at(g.left - 10, g.top + 500), BLU);                   // left strip
  assert.equal(at(g.left + w + 10, g.top + 500), YEL);               // right strip
  assert.equal(at(g.left + 300, g.top - 4), RED);                    // top strip
  assert.equal(at(g.left + 300, g.top + h + 10), GRN);               // bottom strip
  assert.equal(at(0, 0), RED);                                       // corner = the picture's corner pixel
  assert.equal(at(page.width - 1, page.height - 1), GRN);
  for (let i = 0; i < page.px.length; i += 997) assert.notEqual(page.px[i], 0, 'a pixel on the page was never drawn');
});

test('booth page: the part is included and the Wi-Fi/USB photo job uses it', () => {
  const html = assemble().html;
  assert.ok(html.includes('G._epsonL8050 = {'), 'part file pasted into the page');
  assert.ok(/window\._epsonL8050\.applies\(p, paper, wo, cv\) \? window\._epsonL8050\.bleedPage\(cv\)/.test(html), 'ippRun hook');
  assert.ok(/window\._epsonL8050 && window\._epsonL8050\.applies\(p, paper, wo, cv\) \? window\._epsonL8050\.bleedPage\(cv\) : cv/.test(html), 'Android & iPad IPP 4x6 jobs apply bleedPage');
});

// A client's Xiaomi Pad 5 over Wi-Fi printed an L8050 with banding lines and a white border (plain paper, standard quality, Borderless
// off) while the Epson app printed the same photo sharp and borderless: the High / photo-paper settings were USB-only on Android.
test('L8050 on Wi-Fi (Android): High quality + photo paper sent, Borderless turned on when it is picked', () => {
  const html = assemble().html;
  const m = html.match(/function epsonLUsbIpp\(p\) \{[^\n]*\}/);
  assert.ok(m, 'epsonLUsbIpp found in the booth page');
  const known = new Function('EPSON_L_PIDS', m[0] + '; return epsonLUsbIpp;')({ 2150: 'L8050', 58993: 'L3210', 17498: 'L3276' });
  assert.equal(known({ ipp: true, usb: false, name: 'EPSON L8050 Series' }), true, 'Wi-Fi L8050');
  assert.equal(known({ ipp: true, usb: false, name: 'EPSON_L8050_Series' }), true, 'underscore mDNS/USB L8050');
  assert.equal(known({ ipp: true, usb: true, vid: 1208, pid: 2150, name: 'Epson L8050 (USB)' }), true, 'USB L8050');
  assert.equal(known({ ipp: true, usb: false, name: 'EPSON L18050 Series' }), false, 'L18050 is another printer');
  assert.equal(known({ ipp: true, usb: false, name: 'EPSON L3210 Series' }), false, 'L3210 is left alone');
  assert.equal(known({ ipp: false, usb: false, name: 'EPSON L8050 Series' }), false, 'no IPP, not this path');
  assert.ok(/if \(p && \(p\.borderless \|\| \(printerBorderlessKnown\(p\) && \(epsonLUsbIpp\(p\)[^\n]*\{ printPrefs\.borderless = true/.test(html), 'picking it turns Borderless on');
  const kt = readFileSync(join(ROOT, 'android', 'app', 'src', 'main', 'java', 'com', 'photobooth4u', 'booth', 'NetPrintBridge.kt'), 'utf8');
  assert.ok(/val hardEpsonL = [^\n]*\n[^\n]*e\.usbDev == null && Regex\("\(\?i\)\(\?:\^\|\[\^A-Za-z0-9\]\)L8050\(\?!\[0-9\]\)"\)\.containsMatchIn\(e\.model \+ " " \+ e\.name\)/.test(kt), 'Android sends the settings for a Wi-Fi L8050');
});

// Any printer that can print borderless defaults to Borderless + glossy photo paper + the best quality it lists (USB and Wi-Fi), unless
// the operator chose otherwise. The booth page's own functions are run here with stand-ins for the page's globals.
test('borderless-capable printers: defaults for Borderless, photo paper and quality; what is left out; operator choices win', () => {
  const html = assemble().html;
  const a = html.indexOf('const WIFI_OPTS_KEY'), b = html.indexOf('function wifiOpts(printer) {');
  assert.ok(a > 0 && b > a, 'printer options block found');
  const mem = {};
  const store = { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); } };
  const f = new Function('localStorage', 'IOS_APP', 'printSize', 'paperFor', 'printerKey',
    html.slice(a, b) + '; return { printerBorderlessKnown, wifiDefaultFor, wifiOptEff, wifiOptsSet, photoSheetSize };');
  const sizes = { s4x6: { w: 101.6, h: 152.4 }, a4: { w: 210, h: 297 }, xl: { w: 300, h: 900 } };
  let size = 's4x6';
  const api = f(store, false, 'x', () => sizes[size], () => 'k');
  const L8050 = { ipp: true, usb: false, name: 'EPSON L8050 Series', qualities: [], mediaTypes: [] };
  const generic = { ipp: true, usb: false, name: 'Brother DCP-T520W', bcap: true, qualities: [3, 4, 5], mediaTypes: ['stationery', 'photographic-glossy', 'photographic-matte'] };
  // Known as able to print borderless
  assert.equal(api.printerBorderlessKnown(L8050), true, 'L8050');
  assert.equal(api.printerBorderlessKnown(generic), true, 'IPP printer that lists a margin of 0');
  assert.equal(api.printerBorderlessKnown({ usb: true, epsonL: true, borderless: true, escpr: true, name: 'Epson L3210 (USB)' }), true, 'Epson built-in USB mode');
  assert.equal(api.printerBorderlessKnown({ ipp: true, name: 'EPSON L3210 Series' }), true, 'L3210 over IPP');
  assert.equal(api.printerBorderlessKnown({ escpr: true, raw: false, name: 'EPSON L805 Series' }), true, 'L805 over ESC/P-R');
  // Not known / left out on purpose
  assert.equal(api.printerBorderlessKnown(Object.assign({}, generic, { bcap: false })), false, 'IPP printer that does not say so');
  assert.equal(api.printerBorderlessKnown({ usb: true, canon: true, name: 'Canon PIXMA G1010 (USB)' }), false, 'Canon G-series over USB');
  assert.equal(api.printerBorderlessKnown({ usb: true, escp2: true, name: 'Epson L120 (USB)' }), false, 'L1xx');
  assert.equal(api.printerBorderlessKnown({ ipp: true, bcap: true, name: 'Canon SELPHY CP1500' }), false, 'SELPHY');
  assert.equal(api.printerBorderlessKnown({ raw: true, ipp: false, name: 'Xprinter XP-T80Q' }), false, 'receipt printer');
  assert.equal(api.printerBorderlessKnown({ dialog: true, name: 'Android print dialog', ipp: true, bcap: true }), false, 'print dialog');
  // Defaults: only what the printer lists is asked for
  assert.equal(api.wifiOptEff(L8050, 'quality'), 'high'); assert.equal(api.wifiOptEff(L8050, 'media'), 'photo');
  assert.equal(api.wifiOptEff(generic, 'quality'), 'high'); assert.equal(api.wifiOptEff(generic, 'media'), 'photo');
  const noHigh = Object.assign({}, generic, { name: 'HP DeskJet 4155e', qualities: [3, 4] });
  assert.equal(api.wifiOptEff(noHigh, 'quality'), '', 'no High listed: not asked for');
  assert.equal(api.wifiOptEff(noHigh, 'media'), 'photo');
  assert.equal(api.wifiOptEff(Object.assign({}, generic, { mediaTypes: ['stationery'] }), 'media'), '', 'no photo paper listed: not asked for');
  assert.equal(api.wifiOptEff({ usb: true, epsonL: true, borderless: true, escpr: true, name: 'Epson L3210 (USB)' }, 'media'), 'photo', 'built-in USB mode: photo paper');
  assert.equal(api.wifiOptEff({ ipp: true, name: 'Some Office Printer', qualities: [3, 4, 5], mediaTypes: ['photographic-glossy'] }, 'quality'), '', 'not known as borderless: printer default');
  // The operator's choice wins; "Printer default" chosen on purpose stays
  api.wifiOptsSet(generic, 'quality', 'normal');
  assert.equal(api.wifiOptEff(generic, 'quality'), 'normal', 'chosen quality');
  assert.equal(api.wifiOptEff(generic, 'media'), 'photo', 'paper not touched: still the default');
  api.wifiOptsSet(generic, 'media', '');
  assert.equal(api.wifiOptEff(generic, 'media'), '', 'Printer default chosen on purpose');
  api.wifiOptsSet(L8050, 'quality', 'draft');
  assert.equal(api.wifiOptEff(L8050, 'quality'), 'draft'); assert.equal(api.wifiOptEff(L8050, 'media'), 'photo');
  // Switching Borderless on for an office printer only for photo sizes
  assert.equal(api.photoSheetSize(), true, '4x6'); size = 'a4'; assert.equal(api.photoSheetSize(), false, 'A4 is not a photo size'); size = 'xl'; assert.equal(api.photoSheetSize(), false, 'XL sheet');
  assert.ok(/borderless: !!p\.borderless, bcap: !!p\.bcap, info/.test(html), 'saved printer keeps bcap');
  assert.ok(/printerBorderlessKnown\(p\) && \(epsonLUsbIpp\(p\) \|\| epsonLBorderlessModel\(p\) \|\| epsonEscprBorderlessModel\(p\) \|\| photoSheetSize\(\)\)/.test(html), 'wifiSave turns Borderless on');
  const kt = readFileSync(join(ROOT, 'android', 'app', 'src', 'main', 'java', 'com', 'photobooth4u', 'booth', 'NetPrintBridge.kt'), 'utf8');
  assert.ok(/"media-bottom-margin-supported"/.test(kt) && /name\.endsWith\("-margin-supported"\)/.test(kt) && /\.put\("bcap", it\.borderlessCap\)/.test(kt) && /\.put\("bcap", ippEntry\?\.borderlessCap \?: false\)/.test(kt), 'Android asks for the margins and reports bcap (Wi-Fi and USB lists)');
});

test('L8050 USB/Wi-Fi ESC/P-R: L3210 720/1440dpi beta raster blocked, stale rnormal cleared, streaming 360/720dpi + setm + IPP 600dpi wired', () => {
  const html = assemble().html;
  const a = html.indexOf('const WIFI_OPTS_KEY'), b = html.indexOf('function wifiOpts(printer) {');
  assert.ok(a > 0 && b > a, 'printer options block found');
  const mem = {};
  const store = { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); } };
  const f = new Function('localStorage', 'IOS_APP', 'printSize', 'paperFor', 'printerKey',
    html.slice(a, b) + '; return { isEpsonL8050, epsonRasterBetaAllowed, wifiDefaultFor, wifiOptEff, wifiOptsSet };');
  const api = f(store, false, 's4x6', () => ({ w: 101.6, h: 152.4 }), () => 'k');

  const l8050Usb = { usb: true, epsonL: true, borderless: true, escpr: true, epsonModel: 'L8050', vid: 1208, pid: 2150, name: 'Epson L8050 (USB)' };
  const l8050Net = { usb: false, ipp: false, escpr: true, name: 'EPSON L8050 Series' };
  const l3210Usb = { usb: true, epsonL: true, borderless: true, escpr: true, epsonModel: 'L3210', vid: 1208, pid: 58993, name: 'Epson L3210 (USB)' };
  const l18050Usb = { usb: true, epsonL: true, borderless: true, escpr: true, name: 'Epson L18050 (USB)' };

  // L8050 detection + L3210 beta raster block
  assert.equal(api.isEpsonL8050(l8050Usb), true, 'USB L8050 recognized');
  assert.equal(api.isEpsonL8050(l8050Net), true, 'Wi-Fi L8050 recognized');
  assert.equal(api.isEpsonL8050(l3210Usb), false, 'L3210 not L8050');
  assert.equal(api.isEpsonL8050(l18050Usb), false, 'L18050 not L8050');
  assert.equal(api.epsonRasterBetaAllowed(l8050Usb), false, 'L3210 beta raster blocked on L8050');
  assert.equal(api.epsonRasterBetaAllowed(l18050Usb), false, 'L3210 beta raster blocked on L18050');
  assert.equal(api.epsonRasterBetaAllowed(l3210Usb), true, 'L3210 still allowed for beta raster');

  // L8050 ESC/P-R defaults to High + glossy photo paper, and stale rnormal/rbest are neutralized
  assert.equal(api.wifiOptEff(l8050Usb, 'quality'), 'high', 'L8050 USB ESC/P-R defaults to high');
  assert.equal(api.wifiOptEff(l8050Usb, 'media'), 'photo', 'L8050 USB ESC/P-R defaults to photo');
  assert.equal(api.wifiOptEff(l8050Net, 'quality'), 'high', 'L8050 Wi-Fi ESC/P-R defaults to high');
  assert.equal(api.wifiOptEff(l8050Net, 'media'), 'photo', 'L8050 Wi-Fi ESC/P-R defaults to photo');
  api.wifiOptsSet(l8050Usb, 'quality', 'rnormal');
  assert.equal(api.wifiOptEff(l8050Usb, 'quality'), 'high', 'stale rnormal on L8050 falls back to high');
  api.wifiOptsSet(l8050Usb, 'quality', 'rbest');
  assert.equal(api.wifiOptEff(l8050Usb, 'quality'), 'high', 'stale rbest on L8050 falls back to high');
  api.wifiOptsSet(l8050Usb, 'quality', 'high720');
  assert.equal(api.wifiOptEff(l8050Usb, 'quality'), 'high720', 'explicit high720 choice kept for L8050');
  api.wifiOptsSet(l8050Usb, 'quality', 'normal');
  assert.equal(api.wifiOptEff(l8050Usb, 'quality'), 'normal', 'explicit normal choice respected');

  // Dispatch, DPI selection, and UI guards present in booth.html
  assert.ok(/if \(epsonRasterBetaAllowed\(p\) && \/\^r\(normal\|best\)\$\/\.test\(wo\.quality \|\| ''\)\)/.test(html), 'printViaWifiRaw guards printEpsonRaster with epsonRasterBetaAllowed');
  assert.ok(/if \(!epsonRasterBetaAllowed\(p\)\) \{\s*throw new Error\('L3210 beta 720\/1440 dpi raster is not compatible with the 6-ink Epson L8050/.test(html), 'printEpsonRaster refuses L8050 directly');
  assert.ok(/else if \(\(p\.epsonL \|\| p\.escpr\) && isEpsonL8050\(p\)\)/.test(html), 'L8050 ESC/P-R gets dedicated quality dropdown without L3210 beta');
  assert.ok(/function l8050HiResAvailable\(\)/.test(html) && /supportsL8050HiRes/.test(html), 'hi-res L8050 canvas & high720 gated by supportsL8050HiRes() for APK compatibility');
  assert.ok(/function l8050DpiFor\(paper\)/.test(html) && /canonDpiFor\(sheetPaper\) \|\| l8050DpiFor\(sheetPaper\) \|\| l3210DpiFor\(sheetPaper\) \|\| PRINT_DPI/.test(html), 'buildPrintCanvas uses l8050DpiFor');
  assert.ok(/\['high720', 'High 720 dpi \(L8050 4\\u00d76\)'\]/.test(html), 'opt-in High 720 dpi (L8050 4x6) choice wired in UI');
  assert.ok(/pageDpi && pageDpi !== 300 \? \{ dpi: pageDpi \}/.test(html), 'ippRun forwards pageDpi to printIpp');
  assert.ok(/if \(wo && wo\.quality === 'high720' && isEpsonL8050\(p\) && is4x6\)/.test(html), 'Wi-Fi L8050 high720 streams via port 9100 ESC/P-R on 4x6 only');

  // Verify wifiPackPages deduplicates identical copies and scales timeout
  const pkIdx = html.indexOf('function wifiPackPages('), wpIdx = html.indexOf('async function wifiPhotoJob(');
  assert.ok(pkIdx > 0 && wpIdx > pkIdx, 'wifiPackPages found');
  const wifiPackPages = new Function(html.slice(pkIdx, wpIdx) + '; return wifiPackPages;')();
  const c1 = { id: 1 }, c2 = { id: 2 };
  let encCalls = 0;
  const pSame = wifiPackPages([c1, c1, c1, c1], (c) => { encCalls++; return 'pic' + c.id; });
  assert.deepEqual(pSame, { pics: ['pic1'], copies: 4, ms: 360000 }, '4 identical copies encoded once with copies=4 and 360s timeout');
  assert.equal(encCalls, 1, 'encoder called once for identical copies');
  const pDiff = wifiPackPages([c1, c2], (c) => 'pic' + c.id);
  assert.deepEqual(pDiff, { pics: ['pic1', 'pic2'], copies: 1, ms: 180000 }, '2 distinct pages kept separate with 180s timeout');

  // Verify l8050DpiFor behaviour in isolation (old APK vs new APK, IPP 600 vs ESC/P-R 720 vs 5x7 vs Hagaki 100x148)
  const hiIdx = html.indexOf('function l8050HiResAvailable()'), bcIdx = html.indexOf('function buildPrintCanvas(');
  assert.ok(hiIdx > 0 && bcIdx > hiIdx, 'l8050DpiFor block found');
  const mkDpiFn = (opts) => new Function('IOS_APP', 'window', 'wifiPrinter', 'wifiOpts', 'isEpsonL8050', 'epsonLNetPrinter',
    html.slice(hiIdx, bcIdx) + '; return { l8050HiResAvailable, l8050DpiFor };')(
      opts.ios, opts.win, opts.printer, () => opts.wo, api.isEpsonL8050, (p) => !!(p && p.ip && !p.usb && !p.dialog && /L8050/i.test(p.name || ''))
    );
  const p4x6 = { w: 101.6, h: 152.4 }, p5x7 = { w: 127, h: 177.8 }, pHagaki = { w: 100, h: 148 };
  const newApk = { __PBNet: { supportsL8050HiRes: () => true } };
  const oldApk = { __PBNet: {} };
  assert.equal(mkDpiFn({ ios: false, win: oldApk, printer: { ipp: true, ip: '192.168.1.5', name: 'EPSON L8050 Series' }, wo: { quality: 'high' } }).l8050DpiFor(p4x6), 0, 'old APK stays at 300 dpi (returns 0)');
  assert.equal(mkDpiFn({ ios: true, win: oldApk, printer: { ipp: true, ip: '192.168.1.5', name: 'EPSON L8050 Series' }, wo: { quality: 'high' } }).l8050DpiFor(p4x6), 0, 'old IPA without supportsL8050HiRes stays at 300 dpi');
  assert.equal(mkDpiFn({ ios: true, win: newApk, printer: { ipp: true, ip: '192.168.1.5', name: 'EPSON L8050 Series' }, wo: { quality: 'high' } }).l8050DpiFor(p4x6), 0, 'iPad IPP High 4x6 stays at safe 300 dpi so embedded L8050 JPEG decoder never stalls');
  assert.equal(mkDpiFn({ ios: true, win: newApk, printer: { ip: '192.168.223.1', ipp: false, escpr: true, lpd: true, epsonModel: 'L8050', name: 'EPSON L8050 Series' }, wo: { quality: 'high' } }).l8050DpiFor(p4x6), 360, 'iPad L8050 LPD :515 default high renders at 1:1 native 360 dpi');
  assert.equal(mkDpiFn({ ios: true, win: newApk, printer: { ip: '192.168.223.1', ipp: false, escpr: true, lpd: true, epsonModel: 'L8050', name: 'EPSON L8050 Series' }, wo: { quality: 'high720' } }).l8050DpiFor(p4x6), 720, 'iPad L8050 LPD :515 high720 4x6 gets 720 dpi');
  assert.equal(mkDpiFn({ ios: false, win: newApk, printer: { ipp: true, ip: '192.168.1.5', name: 'EPSON L8050 Series' }, wo: { quality: 'high' } }).l8050DpiFor(p4x6), 0, 'Android L8050 IPP High 4x6 stays at safe 300 dpi (avoids 9.3 MP 600 dpi stall/0x507)');
  assert.equal(mkDpiFn({ ios: false, win: newApk, printer: { ipp: true, ip: '192.168.1.5', name: 'EPSON L8050 Series' }, wo: { quality: 'normal' } }).l8050DpiFor(p4x6), 0, 'L8050 IPP Normal stays 300 dpi');
  assert.equal(mkDpiFn({ ios: false, win: newApk, printer: { ipp: true, ip: '192.168.1.5', name: 'EPSON L8050 Series' }, wo: { quality: 'high720' } }).l8050DpiFor(p4x6), 720, 'L8050 Wi-Fi high720 4x6 gets 720 dpi');
  assert.equal(mkDpiFn({ ios: false, win: newApk, printer: l8050Usb, wo: { quality: 'high720' } }).l8050DpiFor(p4x6), 720, 'L8050 USB ESC/P-R high720 4x6 gets 720 dpi');
  assert.equal(mkDpiFn({ ios: false, win: newApk, printer: l8050Usb, wo: { quality: 'high' } }).l8050DpiFor(p4x6), 360, 'L8050 USB ESC/P-R default high renders at 1:1 native 360 dpi');
  assert.equal(mkDpiFn({ ios: false, win: newApk, printer: { ip: '192.168.223.1', ipp: false, escpr: true, lpd: true, epsonModel: 'L8050', name: 'EPSON L8050 Series' }, wo: { quality: 'high' } }).l8050DpiFor(p4x6), 360, 'L8050 LPD :515 default high renders at 1:1 native 360 dpi');
  assert.equal(mkDpiFn({ ios: false, win: newApk, printer: l8050Usb, wo: { quality: 'high720' } }).l8050DpiFor(p5x7), 0, '5x7 stays at 300 dpi');
  assert.equal(mkDpiFn({ ios: false, win: newApk, printer: l8050Usb, wo: { quality: 'high720' } }).l8050DpiFor(pHagaki), 0, 'Hagaki 100x148 stays at 300 dpi (matches 1.5mm tolerance)');

  // Verify wifiJobMayHavePrinted treats 0x507 / still busy as already-busy so wifiPhotoJob never piles a second raw ESC/P-R job onto a busy L8050
  const mhpIdx = html.indexOf('function wifiJobMayHavePrinted('), nsIdx = html.indexOf('function wifiJobNeverSent(');
  assert.ok(mhpIdx > 0 && nsIdx > mhpIdx, 'wifiJobMayHavePrinted found');
  const wifiJobMayHavePrinted = new Function(html.slice(mhpIdx, nsIdx) + '; return wifiJobMayHavePrinted;')();
  assert.equal(wifiJobMayHavePrinted(new Error('The printer is still busy with the previous photo (code 0x507).')), true, '0x507 busy prevents double-sending on raw :9100');
  assert.equal(wifiJobMayHavePrinted(new Error('server-error-busy')), true, 'server-error-busy prevents fallback');
  assert.equal(wifiJobMayHavePrinted(new Error('The printer refused the photo (code 0x40a).')), false, 'format/attribute refusal still allows fallback');

  // Android EscprJob.kt: seam-free strip streaming + ESC/P-R2 RHV2 (bsnd, setq[6]=0x03) for L8050 & legacy dsnd (setq[6]=0x00)
  const escKt = readFileSync(join(ROOT, 'android', 'app', 'src', 'main', 'java', 'com', 'photobooth4u', 'booth', 'EscprJob.kt'), 'utf8');
  assert.ok(/fun streamWithConfig\(/.test(escKt), 'EscprJob.streamWithConfig present');
  assert.ok(/private fun packBitsInto\(/.test(escKt), 'zero-allocation packBitsInto present');
  assert.ok(/val sendSetm: Boolean = false/.test(escKt), 'EscprJob.Config defaults sendSetm=false');
  assert.ok(/val rhv2: Boolean = false/.test(escKt), 'EscprJob.Config exposes opt-in rhv2 flag');
  assert.ok(/if \(cfg\.rhv2\) 0x03 else 0x00/.test(escKt), 'EscprJob sets setq[6]=0x03 for RHV2 (bsnd) and 0x00 for legacy dsnd');
  assert.ok(/if \(cfg\.rhv2\)\s*\{[\s\S]*?bytes\(0x01, 0, 0, 0, 0, 0, 0, 0, 0, 0\)[\s\S]*?ascii\("chku"\), bytes\(0x01, 0x00\)/.test(escKt), 'EscprJob emits ESC/P-R2 seti[0]=0x01 + chku for RHV2');
  assert.ok(/bytes\(0x1B, 0x71, 0x0A, 0x00, 0x00, 0x00\), ascii\("seti"\), ByteArray\(10\)/.test(escKt) && /bytes\(0x1B, 0x75, 0x02, 0x00, 0x00, 0x00\), ascii\("chku"\), bytes\(0x01, 0x01\)/.test(escKt), 'EscprJob preserves standard dsnd seti(0..0) + chku(01 01) borderless handshake');
  assert.ok(/bytes\(if \(cfg\.rhv2\) 0x00 else 0x01\)/.test(escKt), 'EscprJob emits setn=0x00 for RHV2 and 0x01 for dsnd');
  assert.ok(/internal fun rhv2CompressChannel\(/.test(escKt) && /bsndHdr\[6\] = 'b'\.code\.toByte\(\)/.test(escKt), 'EscprJob implements 16-row RHV2 bsnd band compressor');
  assert.ok(/if \(cfg\.rhv2 \|\| !cfg\.l8050Geo\) trl\.put\(bytes\(0x4C, 0x44, 0x00, 0x00\)\)/.test(escKt), 'EscprJob emits REMOTE1 LD before JE only for RHV2 / non-L8050 jobs; the L8050 dsnd job ends as in 1.2.15');
  assert.ok(/if \(cfg\.sendSetm && !cfg\.rhv2 && is4x6\)/.test(escKt) && /bytes\(0x1B, 0x6D, 0x07, 0x00, 0x00, 0x00\), ascii\("setm"\)/.test(escKt), 'optional setm is gated to 4x6 only');

  // Header captured from the real Windows 'EPSON L8050 Series' driver (4x6 borderless, 5 paper types, 360+720 dpi): setm + page-level setq
  assert.ok(/if \(is4x6\)\s*\{\s*hdr\.put\(bytes\(0x1B, 0x6D, 0x01[\s\S]*?bytes\(0x0A, if \(cfg\.borderless\) 0x01 else 0x00, 0x00, 0x63, 0x00, 0x00, 0x00\)\)[\s\S]*?ascii\("chku"\), bytes\(0x01, 0x00\)/.test(escKt), 'RHV2 header order = seti(71) seti(6d) setm chku(01 00), like the driver');
  assert.ok(/bytes\(0x1B, 0x70, 0x0C, 0x00, 0x00, 0x00\), ascii\("setq"\),\s*bytes\(0x00, 0x03, if \(media == 0x00\) 0x13 else 0x06, 0x00, 0xDC, 0, 0, 0, 0, 0, 0, 0\)\)/.test(escKt), 'RHV2 sends the driver page-level setq (0x13 plain / 0x06 photo) between sttp and setn');
  {
    const drv = 'C:/temp/sim_4r_HighQuality.prn';
    if (existsSync(drv)) {
      const d = readFileSync(drv); const i = d.lastIndexOf(Buffer.from('1b7109000000' + Buffer.from('setq').toString('hex'), 'hex'));
      const seg = d.subarray(i, d.indexOf('bsnd', i) - 6);
      assert.ok(seg.includes(Buffer.from('1b7507'.slice(0,0) + '1b750200000063686b75' + '0100', 'hex')), 'driver chku payload is 01 00');
      assert.ok(seg.includes(Buffer.from('1b700c00000073657471' + '000306' + '00dc' + '00'.repeat(6) , 'hex').subarray(0, 18)), 'driver page-level setq present with 03 06 00 dc');
    }
  }

  // Android NetPrintBridge.kt: capability flag, streaming USB (END4 & CBT) & TCP, high720, dynamic JFIF DPI
  const kt = readFileSync(join(ROOT, 'android', 'app', 'src', 'main', 'java', 'com', 'photobooth4u', 'booth', 'NetPrintBridge.kt'), 'utf8');
  assert.ok(/@JavascriptInterface\s+fun supportsL8050HiRes\(\): Boolean = false/.test(kt), 'supportsL8050HiRes JS bridge method exposed, and off on Android since 1.2.116 (the L8050 always prints 360 dpi "Best")');
  assert.ok(/val useDpi = 360\b/.test(kt), 'l8050EscprConfig always uses 360 dpi');
  assert.ok(/private fun usbRawStream\(/.test(kt) && /private fun netRawStream\(/.test(kt), 'streaming USB & TCP raw writers present');
  assert.ok(/private fun usbEpsonHasEnd4\(/.test(kt) && /private fun usbSendEscprStream\(/.test(kt) && /private fun usbCbtStream\(/.test(kt), 'USB ESC/P-R stream auto-selects END4 raw bulk vs IEEE-1284.4 CBT framing');
  assert.ok(/rpy\[10\]\.toInt\(\) and 0xFF\) shl 8\) or \(rpy\[11\]\.toInt\(\) and 0xFF/.test(kt) && /rpy\[14\]\.toInt\(\) and 0xFF\) shl 8\) or \(rpy\[15\]\.toInt\(\) and 0xFF/.test(kt), 'usbCbtStream parses OpenChannelReply PtSsz at [10..11] and Credit at [14..15]');
  assert.ok(/synchronized\(usbLockFor\(id\)\)\s*\{\s*usbEnsure\(d\)/.test(kt), 'usbSendEscprStream ensures USB permission inside device lock before inspecting GET_DEVICE_ID');
  assert.ok(/private fun jpegAtDpi\(j: ByteArray, dpi: Int = 300\)/.test(kt) && /jpegAtDpi\(jpeg(?:In|Src), opts\.dpi\)/.test(kt), 'dynamic JFIF DPI writer wired in sendIppJob');
  // Since 1.2.116 the L8050 always prints 360 dpi (no "high720" route any more: see the useDpi check above); RHV2 stays opt-in.
  // The borderless paper-size gate moved into EscprJob.kt: epsonBorderlessPaper() is null for any size Epson does not list as borderless.
  const ejKt = readFileSync(join(ROOT, 'android', 'app', 'src', 'main', 'java', 'com', 'photobooth4u', 'booth', 'EscprJob.kt'), 'utf8');
  assert.ok(/private fun l8050EscprConfig\(/.test(kt) && /rhv2 = optJson\.optBoolean\("rhv2", false\)/.test(kt) && !/qStr == "high720" && is4x6/.test(kt), 'l8050EscprConfig is 360 dpi only (no high720 route since 1.2.116) and keeps RHV2 opt-in');
  assert.ok(/fun epsonBorderlessPaper\(widthMm: Double, heightMm: Double\): Pair<Int, Int>\?/.test(ejKt) && /val ep = if \(cfg\.borderless\) epsonBorderlessPaper\(widthMm, heightMm\) else null/.test(ejKt) && /else -> null/.test(ejKt), 'borderless is gated to the paper sizes Epson lists (epsonBorderlessPaper is null for any other size)');
  assert.ok(/val maxBusyRetries = if \(selphy\) 24 else 8/.test(kt) && /queryPrinterStateReasons\(e, path\)/.test(kt), 'sendIppJob caps non-SELPHY busy retries and queries printer-state-reasons on 0x0507');
  assert.ok(/var writeErr: Exception\? = null/.test(kt) && /val stale = try \{ conn\.bulkTransfer\(inn/.test(kt), 'usbPost drains stale IN bytes and captures early IPP error reply when write fails');
  const swift = readFileSync(join(ROOT, 'ios', 'photobooth4u', 'IppNetPrint.swift'), 'utf8');   // IppNet's busy-retry loop lives here, not in ViewController.swift
  assert.ok(/let maxBusyTries = selphy \? 24 : 8/.test(swift) && /printerBusyHint\(ip: ip, port: port, path: path\)/.test(swift), 'iOS IppNet caps non-SELPHY busy retries and surfaces printer-state-reasons on 0x0507');
  const streamCalls = (kt.match(/EscprJob\.streamWithConfig\(/g) || []).length;
  assert.ok(streamCalls >= 5, 'EscprJob.streamWithConfig wired into printEscpr (net/usb), printEpsonL, diagPrintSync, and printFromHelper (found ' + streamCalls + ')');
});

test('Android borderless: wifiSave preserves borderless when switching from another printer, underscore L8050 names match, IPP falls back to 3mm before dropping media', () => {
  const html = assemble().html;
  // 1. Prove wifiSave calls _syncColorAdjToPrinter BEFORE setting printPrefs.borderless = true
  const wsIdx = html.indexOf('function wifiSave(p) {'), wsEnd = html.indexOf('function instaxWifiObj(', wsIdx);
  assert.ok(wsIdx > 0 && wsEnd > wsIdx, 'wifiSave found');
  const wsSrc = html.slice(wsIdx, wsEnd);
  const syncPos = wsSrc.indexOf('window._syncColorAdjToPrinter()');
  const blPos = wsSrc.indexOf('printPrefs.borderless = true');
  assert.ok(syncPos > 0 && blPos > syncPos, 'wifiSave syncs active printer profile BEFORE enabling borderless default');

  // Execute wifiSave in a simulated printer-switch lifecycle: Android print dialog -> EPSON L8050 Series -> printPrefsChanged()
  const mem = {};
  const store = { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: (k) => { delete mem[k]; } };
  const printPrefs = { borderless: false, preview: false };
  const borderlessToggle = { checked: false };
  const printOptsMap = { 'Android print dialog': { borderless: false } };
  let colorAdjKeyNow = 'Android print dialog';
  let wifiPrinter = { ip: 'android:dialog', name: 'Android print dialog', dialog: true };
  let wifiDefault = wifiPrinter;
  const wifiSizeMap = {};
  const win = {
    _syncColorAdjToPrinter() {
      const k = wifiPrinter ? wifiPrinter.name : '';
      if (k === colorAdjKeyNow || !k) return;
      colorAdjKeyNow = k;
      printPrefs.borderless = !!(printOptsMap[k] && printOptsMap[k].borderless);
      borderlessToggle.checked = printPrefs.borderless;
    }
  };
  const printPrefsChanged = () => {
    win._syncColorAdjToPrinter(); // mirrors refreshPrintUI() -> refreshPrinterHint() -> _syncColorAdjToPrinter()
    printOptsMap[colorAdjKeyNow] = { borderless: !!printPrefs.borderless };
  };
  const runWifiSave = new Function(
    'window', 'localStorage', 'printPrefs', 'borderlessToggle', 'wifiSizeKey', 'wifiSizeMap', 'WIFI_SIZE_MAP_KEY', 'WIFI_PRINTER_KEY',
    'printerBorderlessKnown', 'epsonLUsbIpp', 'epsonLBorderlessModel', 'epsonEscprBorderlessModel', 'photoSheetSize', 'printPrefsChanged',
    'let wifiDefault = null, wifiPrinter = null; ' + wsSrc + '; return (p) => { wifiSave(p); return { wifiPrinter, wifiDefault }; };'
  )(
    win, store, printPrefs, borderlessToggle, () => '4r', wifiSizeMap, 'k1', 'k2',
    (p) => !!(p && /L8050/i.test(p.name || '')), (p) => !!(p && p.ipp && /L8050/i.test(p.name || '')),
    () => false, () => false, () => true, printPrefsChanged
  );
  // Mirror live wifiPrinter reference for win._syncColorAdjToPrinter
  const origSync = win._syncColorAdjToPrinter;
  win._syncColorAdjToPrinter = () => { wifiPrinter = wifiSizeMap['4r'] || wifiPrinter; origSync(); };

  runWifiSave({ ip: '192.168.223.1', name: 'EPSON L8050 Series', ipp: true, usb: false, borderless: false });
  assert.equal(colorAdjKeyNow, 'EPSON L8050 Series', 'active profile switched to L8050');
  assert.equal(printPrefs.borderless, true, 'borderless stays ON after switching from Android print dialog');
  assert.equal(borderlessToggle.checked, true, 'checkbox stays checked');
  assert.equal(printOptsMap['EPSON L8050 Series'].borderless, true, 'borderless=true persisted to L8050 profile');
  assert.equal(printOptsMap['Android print dialog'].borderless, false, 'previous printer profile untouched');

  // Switching Wi-Fi -> USB on 4r also updates an existing non-DNP strip:4r sibling slot so Strip <-> 4R never jumps back to a stale printer
  wifiSizeMap['strip:4r'] = { ip: '192.168.223.1', name: 'EPSON L8050 Series', ipp: true, usb: false };
  runWifiSave({ ip: 'usb:/dev/bus/usb/001/009', name: 'EPSON L8050 Series', ipp: false, epsonL: true, usb: true, borderless: true });
  assert.equal(wifiSizeMap['strip:4r'].ip, 'usb:/dev/bus/usb/001/009', 'strip:4r sibling updated to new USB L8050');
  // A dedicated DNP dye-sub on strip:4r is preserved
  wifiSizeMap['strip:4r'] = { ip: 'usb:dnp', name: 'DNP DS-RX1', dnp: true, usb: true };
  runWifiSave({ ip: '192.168.1.50', name: 'EPSON L8050 Series', ipp: true, usb: false });
  assert.equal(wifiSizeMap['strip:4r'].dnp, true, 'dedicated DNP dye-sub strip slot preserved');
  assert.ok(/isEpsonL8050\(p\)\)\) \? 0\.95 : 0\.92/.test(html), 'L8050 300 dpi IPP encodes JPEG at 0.95 quality');

  // 2. Underscore mDNS name EPSON_L8050_Series matches epsonEscprBorderlessModel & epsonLNetPrinter
  const a = html.indexOf('const WIFI_OPTS_KEY'), b = html.indexOf('function wifiOpts(printer) {');
  const api = new Function('localStorage', 'IOS_APP', 'printSize', 'paperFor', 'printerKey',
    html.slice(a, b) + '; return { isEpsonL8050, epsonEscprBorderlessModel };')(store, false, '4r', () => ({ w: 101.6, h: 152.4 }), () => 'k');
  assert.equal(api.epsonEscprBorderlessModel({ escpr: true, name: 'EPSON_L8050_Series' }), true, 'underscore L8050 matches epsonEscprBorderlessModel');
  assert.equal(api.epsonEscprBorderlessModel({ escpr: true, usb: true, vid: 1208, pid: 2150, name: 'USB printer' }), true, 'VID/PID L8050 matches epsonEscprBorderlessModel');

  // 3. Dual-printer setup: _pfSeedBorderless & loadPrintOptsForPrinter default keep L8050 borderless ON across printer/size switches
  assert.ok(/window\._pfSeedBorderless\(p\.name\)/.test(wsSrc), 'wifiSave seeds borderless=true directly into the picked printer profile');
  assert.ok(/window\._pfSeedBorderless = function \(name\)/.test(html), '_pfSeedBorderless helper exported');
  assert.ok(/var defaultBl = false;\s*if \(!printOptsMap\[k\] && k\)/.test(html), 'loadPrintOptsForPrinter defaults borderless=true for uncustomized borderless printers');
  assert.ok(/function buildStripPages\(key\) \{[\s\S]*?(?:const|let) dpi = canonDpiFor\(sheetPaper\) \|\| l8050DpiFor\(sheetPaper\) \|\| PRINT_DPI;/.test(html), 'buildStripPages uses hi-res L8050 DPI');

  // 4. NetPrintBridge.kt tries 3mm margins before dropping paper size (no-media), maps high720 -> High in IPP/PWG, and matches underscore USB L8050 names
  const kt = readFileSync(join(ROOT, 'android', 'app', 'src', 'main', 'java', 'com', 'photobooth4u', 'booth', 'NetPrintBridge.kt'), 'utf8');
  const bIdx = kt.indexOf('val baseStd = ArrayList<IppAttempt>()');
  const bEnd = kt.indexOf('val ns =', bIdx);
  assert.ok(bIdx > 0 && bEnd > bIdx, 'baseStd found');
  const bSrc = kt.slice(bIdx, bEnd);
  const pZero = bSrc.indexOf('IppAttempt(true, true, "", ownScaling)');
  const p300 = bSrc.indexOf('IppAttempt(true, true, "", "fill", 0.0, 0.0, 300)');
  const pNoMedia = bSrc.indexOf('IppAttempt(false, true, "", "")');
  assert.ok(pZero >= 0 && p300 > pZero && pNoMedia > p300, 'IPP attempts try 0mm borderless first, then 3mm margins, before dropping media');
  assert.ok(/"high", "high720" -> 5/.test(kt) && /"high", "high720" -> 600/.test(kt), 'IPP & PWG map high720 to High quality / 600 dpi');
  assert.ok(/Regex\("\(\?i\)\(\?:\^\|\[\^A-Za-z0-9\]\)L8050\(\?!\[0-9\]\)"\)\.containsMatchIn\(prod\)/.test(kt), 'USB EpsonLModels.match handles underscore L8050 product descriptors');
});

test('Epson L8050 Direct USB, Wi-Fi LAN, and Wi-Fi Direct reliability: relinking, never-sent fallback, subnet cache refresh, wake retry', () => {
  const html = assemble().html;

  // 1. wifiJobNeverSent distinguishes pre-connect errors from mid-stream errors (never double-prints)
  const jnsMatch = html.match(/function wifiJobNeverSent\(e\) \{[^\n]*\}/);
  assert.ok(jnsMatch, 'wifiJobNeverSent found');
  const wifiJobNeverSent = new Function(jnsMatch[0] + '; return wifiJobNeverSent;')();
  for (const msg of ['Connection refused', 'Could not reach printer at 192.168.223.1 on port 9100', 'connect timed out', 'failed to connect', 'Network is unreachable']) {
    assert.equal(wifiJobNeverSent(new Error(msg)), true, 'never-sent matches: ' + msg);
  }
  for (const msg of ['Printer at 192.168.223.1 stopped answering while receiving photo', 'Broken pipe', 'Connection reset by peer']) {
    assert.equal(wifiJobNeverSent(new Error(msg)), false, 'mid-stream error must NOT retry: ' + msg);
  }

  // 2. wifiRelink follows Router Wi-Fi <-> Wi-Fi Direct IP change AND preserves epsonLForced on USB replug
  const rlIdx = html.indexOf('function wifiRelink(d) {'), rlEnd = html.indexOf('function pbDebug()', rlIdx);
  assert.ok(rlIdx > 0 && rlEnd > rlIdx, 'wifiRelink found');
  const mem = {};
  const store = { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); } };
  const wifiSizeMap = {
    '4r': { ip: '192.168.1.45', name: 'EPSON L8050 Series', ipp: true, usb: false, escpr: false, bcap: false },
    '5r': { ip: 'usb:/dev/bus/usb/001/002', name: 'Epson L8050 (USB)', ipp: false, usb: true, epsonL: true, epsonLForced: true, epsonModel: 'L8050', borderless: true, vid: 1208, pid: 2150 },
    'a4': { ip: '192.168.1.99', name: 'Printer at 192.168.1.99', ipp: true, usb: false }
  };
  let wifiDefault = wifiSizeMap['4r'], wifiPrinter = wifiSizeMap['4r'];
  const runRelink = new Function(
    'localStorage', 'IOS_APP', 'wifiNetAvailable', 'wifiList', 'wifiSizeMap', 'WIFI_SIZE_MAP_KEY', 'WIFI_PRINTER_KEY', 'wifiDefault', 'wifiPrinter',
    html.slice(rlIdx, rlEnd) + '; return (d) => wifiRelink(d);'
  )(store, false, () => true, () => ({ printers: [] }), wifiSizeMap, 'k1', 'k2', wifiDefault, wifiPrinter);
  runRelink({
    printers: [
      { ip: '192.168.223.1', name: 'EPSON L8050 Series', ipp: true, usb: false, escpr: false, bcap: true },
      { ip: 'usb:/dev/bus/usb/001/007', name: 'Epson L8050 (USB)', ipp: true, usb: true, vid: 1208, pid: 2150 }
    ]
  });
  assert.equal(wifiSizeMap['4r'].ip, '192.168.223.1', 'Wi-Fi L8050 relinked from router IP to Wi-Fi Direct 192.168.223.1');
  assert.equal(wifiSizeMap['4r'].bcap, true, 'bcap synced on Wi-Fi relink');
  assert.equal(wifiSizeMap['5r'].ip, 'usb:/dev/bus/usb/001/007', 'replugged USB L8050 relinked to new bus address');
  assert.equal(wifiSizeMap['5r'].epsonLForced, true, 'USB L8050 built-in ESC/P-R mode preserved across replug');
  assert.equal(wifiSizeMap['5r'].borderless, true, 'USB L8050 borderless flag preserved across replug');
  assert.equal(wifiSizeMap['a4'].ip, '192.168.1.99', 'generic IP-named printer is NOT falsely relinked');

  // 3. wifiTestPrint relinks USB/Wi-Fi before printing
  assert.ok(/async function wifiTestPrint\(\) \{\s*if \(wifiTesting\) return;\s*try \{ wifiRelink\(\); wifiSyncForSize\(\); \}/.test(html), 'wifiTestPrint relinks USB/Wi-Fi printer before printing');

  // 4. NetPrintBridge.kt Wi-Fi Direct socket refresh, addByIp wake retry, and netRawStream connect/mid-stream separation
  const kt = readFileSync(join(ROOT, 'android', 'app', 'src', 'main', 'java', 'com', 'photobooth4u', 'booth', 'NetPrintBridge.kt'), 'utf8');
  assert.ok(/System\.currentTimeMillis\(\) - netsAt > 500/.test(kt), 'matchLocalNet refreshes localNets on subnet miss for instant Wi-Fi Direct binding');
  assert.ok(/if \(e\.ippPort == 0 && e\.rawPort == 0 && e\.lpdPort == 0\)\s*\{\s*\/\/ Sleeping Wi-Fi \/ Wi-Fi Direct/.test(kt), 'addByIp retries once to wake sleeping Wi-Fi Direct printers');
  assert.ok(/Could not reach printer at \$ip on port \$port/.test(kt) && /stopped answering while receiving photo/.test(kt), 'netRawStream separates pre-connect errors from mid-stream errors');
});

test('Epson L8050 Wi-Fi Direct LPD Port 515 (/PASSTHRU): discovery, SNMP/Web model lookup, RFC 1179 streaming, relinking, and borderless defaults', () => {
  const html = assemble().html;
  const kt = readFileSync(join(ROOT, 'android', 'app', 'src', 'main', 'java', 'com', 'photobooth4u', 'booth', 'NetPrintBridge.kt'), 'utf8');

  // 1. Kotlin LPD discovery, SNMP/HTTP model lookup, and RFC 1179 binary passthrough streaming
  assert.ok(/if \(e\.lpdPort == 0 && open\(e\.ip, 515, timeoutMs\)\) e\.lpdPort = 515/.test(kt), 'probeInto probes LPD port 515');
  assert.ok(/type\.startsWith\("_printer"\)/.test(kt) && /e\.lpdQueue = rp\.trimStart\('\/'\)/.test(kt), 'mDNS _printer._tcp. populates lpdPort and lpdQueue');
  assert.ok(/private fun snmpQueryModel\(ip: String\)/.test(kt) && /intArrayOf\(1, 3, 6, 1, 2, 1, 25, 3, 2, 1, 3, 1\)/.test(kt), 'SNMPv1 hrDeviceDescr.1 query present');
  assert.ok(/private fun httpProbeModel\(ip: String\)/.test(kt) && /\/PRESENTATION\/HTML\/TOP\/INDEX\.HTML/.test(kt), 'HTTP :80 Epson Web Config model probe present');
  assert.ok(/private fun netLpdStream\(/.test(kt) && /File\.createTempFile\("pb_lpd_", "\.prn", activity\.cacheDir\)/.test(kt), 'netLpdStream spools to cacheDir temp file for exact RFC 1179 byte count');
  assert.ok(/queues\.add\("PASSTHRU"\)/.test(kt) && /queues\.add\("LPT1"\)/.test(kt), 'LPD tries PASSTHRU then LPT1/lp/raw');
  assert.ok(/l\$dfName\\nU\$dfName\\n/.test(kt), 'LPD control file uses lowercase l (binary passthrough)');
  assert.ok(/bos\.write\(0x03\)\s*bos\.write\("\$dataLen \$dfName\\n"/.test(kt), 'LPD sends exact dataLen in 0x03 data-file header');
  assert.ok(/if \(protocol == "lpd"\)/.test(kt) && /netLpdStream\(ip, port, queue\)/.test(kt), 'diagPrintSync supports LPD :515 test prints');
  assert.ok(/\.put\("lpd", it\.lpdPort > 0\)/.test(kt) && /\.put\("lpdPort", it\.lpdPort\)/.test(kt), 'list() exposes lpd and lpdPort flags');
  assert.ok(/if \(isL8050\) obj\.put\("epsonModel", "L8050"\)/.test(kt), 'list() attaches epsonModel=L8050 for discovered Wi-Fi/LPD L8050');

  // 2. booth.html wires lpd flag through wifiSave, printViaWifiRaw, wifiPhotoJob, wifiRelink, and auto-selects lpd_l8050_360 on 515-only probe
  assert.ok(/escpr: !!p\.escpr, lpd: !!p\.lpd,/.test(html), 'wifiSave preserves lpd flag');
  assert.ok(/lpd: !!\(p\.lpd && !p\.raw\)/.test(html), 'escprOpts forwards lpd flag to printEscpr');
  assert.ok(/if \(!o631 && !o9100 && o515\) presetEl\.value = 'lpd_l8050_360';/.test(html), 'diagnostic probe auto-selects lpd_l8050_360 when only port 515 is open');

  // 3. LPD-only Wi-Fi Direct L8050 (192.168.223.1) enables borderless, High quality, and Photo glossy defaults
  const a = html.indexOf('const WIFI_OPTS_KEY'), b = html.indexOf('function wifiOpts(printer) {');
  const mem = {};
  const store = { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); } };
  const api = new Function('localStorage', 'IOS_APP', 'printSize', 'paperFor', 'printerKey',
    html.slice(a, b) + '; return { isEpsonL8050, epsonEscprBorderlessModel, printerBorderlessKnown, wifiOptEff };')(
      store, false, '4r', () => ({ w: 101.6, h: 152.4 }), () => 'k'
    );
  const lpdL8050 = { ip: '192.168.223.1', name: 'EPSON L8050 Series', ipp: false, raw: false, escpr: true, lpd: true, epsonModel: 'L8050' };
  const lpdGenericWfd = { ip: '192.168.223.1', name: 'Epson Wi-Fi Direct (192.168.223.1)', ipp: false, raw: false, escpr: true, lpd: true };
  assert.equal(api.isEpsonL8050(lpdL8050), true, 'LPD L8050 recognized as L8050');
  assert.equal(api.printerBorderlessKnown(lpdL8050), true, 'LPD L8050 enables borderless default');
  assert.equal(api.wifiOptEff(lpdL8050, 'quality'), 'high', 'LPD L8050 defaults to high quality');
  assert.equal(api.wifiOptEff(lpdL8050, 'media'), 'photo', 'LPD L8050 defaults to glossy photo paper');
  assert.equal(api.epsonEscprBorderlessModel(lpdGenericWfd), true, 'fallback Epson Wi-Fi Direct LPD on 192.168.223.1 still allows borderless');

  // 4. wifiRelink upgrades a saved Router IPP L8050 cleanly when switched to Wi-Fi Direct LPD :515
  const rlIdx = html.indexOf('function wifiRelink(d) {'), rlEnd = html.indexOf('function pbDebug()', rlIdx);
  const wifiSizeMap = {
    '4r': { ip: '192.168.1.45', name: 'EPSON L8050 Series', ipp: true, usb: false, escpr: false, lpd: false }
  };
  let wifiDefault = wifiSizeMap['4r'], wifiPrinter = wifiSizeMap['4r'];
  const runRelink = new Function(
    'localStorage', 'IOS_APP', 'wifiNetAvailable', 'wifiList', 'wifiSizeMap', 'WIFI_SIZE_MAP_KEY', 'WIFI_PRINTER_KEY', 'wifiDefault', 'wifiPrinter',
    html.slice(rlIdx, rlEnd) + '; return (d) => wifiRelink(d);'
  )(store, false, () => true, () => ({ printers: [] }), wifiSizeMap, 'k1', 'k2', wifiDefault, wifiPrinter);
  runRelink({ printers: [lpdL8050] });
  assert.equal(wifiSizeMap['4r'].ip, '192.168.223.1', 'relinked from router IP to Wi-Fi Direct 192.168.223.1');
  assert.equal(wifiSizeMap['4r'].ipp, false, 'switched off IPP when only LPD is open');
  assert.equal(wifiSizeMap['4r'].escpr, true, 'enabled ESC/P-R');
  assert.equal(wifiSizeMap['4r'].lpd, true, 'enabled LPD flag');
  assert.equal(wifiSizeMap['4r'].epsonModel, 'L8050', 'synced epsonModel=L8050');

  // 5. wifiRelink upgrades placeholder name at same IP once SNMP/HTTP resolves "EPSON L8050 Series"
  const wifiSizeMap2 = {
    '4r': { ip: '192.168.223.1', name: 'Epson Wi-Fi Direct (192.168.223.1)', ipp: false, usb: false, escpr: true, lpd: true, epsonModel: '' }
  };
  let wd2 = wifiSizeMap2['4r'], wp2 = wifiSizeMap2['4r'];
  const runRelink2 = new Function(
    'localStorage', 'IOS_APP', 'wifiNetAvailable', 'wifiList', 'wifiSizeMap', 'WIFI_SIZE_MAP_KEY', 'WIFI_PRINTER_KEY', 'wifiDefault', 'wifiPrinter',
    html.slice(rlIdx, rlEnd) + '; return (d) => wifiRelink(d);'
  )(store, false, () => true, () => ({ printers: [] }), wifiSizeMap2, 'k1', 'k2', wd2, wp2);
  runRelink2({ printers: [lpdL8050] });
  assert.equal(wifiSizeMap2['4r'].name, 'EPSON L8050 Series', 'placeholder Wi-Fi Direct name upgraded once model resolved');
  assert.equal(wifiSizeMap2['4r'].epsonModel, 'L8050', 'epsonModel upgraded at same IP');
});

test('Wi-Fi Direct hardcoded connections: Brother 192.168.118.1, Epson/HP 192.168.223.1, Canon manual chip 192.168.0.1, no USB-flag leak on Wi-Fi', () => {
  const html = assemble().html;
  const kt = readFileSync(join(ROOT, 'android', 'app', 'src', 'main', 'java', 'com', 'photobooth4u', 'booth', 'NetPrintBridge.kt'), 'utf8');

  // 1. NetPrintBridge.list() handles Brother 192.168.118.1 and Epson/HP 192.168.223.1 without leaking USB-only canon/selphy flags onto Wi-Fi entries
  const listBody = kt.slice(kt.indexOf('fun list(): String'), kt.indexOf('usbListInto(arr)'));
  assert.ok(!listBody.includes('.put("canon"') && !listBody.includes('.put("selphy"'), 'Wi-Fi list() must NOT set USB-only canon/selphy flags');
  assert.ok(kt.includes('it.ip == "192.168.118.1"') && kt.includes('Brother Wi-Fi Direct (${it.ip})'), 'NetPrintBridge handles Brother Wi-Fi Direct 192.168.118.1');
  assert.ok(kt.includes('it.ip == "192.168.223.1"') && kt.includes('Epson / HP Wi-Fi Direct (${it.ip})'), 'NetPrintBridge handles Epson/HP Wi-Fi Direct 192.168.223.1');
  assert.ok(listBody.includes('!isHpKnown && !isBrotherKnown'), 'HP and Brother are never routed into Epson ESC/P-R');
  assert.ok(!kt.includes('ip.startsWith("192.168.0.")'), '192.168.0.x consumer router LAN is NOT falsely flagged as Wi-Fi Direct');

  // 2. booth.html has one-touch quick connection chips for all 3 major brands (including manual 192.168.0.1 Canon Direct chip)
  assert.ok(html.includes('data-ip="192.168.223.1"') && html.includes('data-ip="192.168.0.1"') && html.includes('data-ip="192.168.118.1"'), 'booth.html contains Wi-Fi Direct quick connect chips');
  assert.ok(html.includes('id="wdWfdCanonBtn"') && html.includes('id="wdWfdBrotherBtn"'), 'Diagnostic panel has dedicated Canon and Brother Wi-Fi Direct buttons');
  assert.ok(html.includes("detectedBrand = 'Brother'") && html.includes("detectedBrand = 'Epson / HP'") && !html.includes("detectedBrand = 'Canon'"), 'refreshWdNet auto-detects Brother & Epson/HP without hijacking 192.168.0.x routers');
});

test('iPad Epson L8050 Wi-Fi Direct LPD :515, ESC/P-R 360/720 dpi, IPP bleed & 600 dpi JFIF port', () => {
  const html = assemble().html;
  const escSwift = readFileSync(join(ROOT, 'ios', 'photobooth4u', 'EscprLpdPrint.swift'), 'utf8');
  const vcSwift = readFileSync(join(ROOT, 'ios', 'photobooth4u', 'ViewController.swift'), 'utf8');
  const ippSwift = readFileSync(join(ROOT, 'ios', 'photobooth4u', 'IppNetPrint.swift'), 'utf8');   // IppNet (the IPP job writer) lives here
  const plist = readFileSync(join(ROOT, 'ios', 'photobooth4u', 'Info.plist'), 'utf8');
  const pbx = readFileSync(join(ROOT, 'ios', 'photobooth4u.xcodeproj', 'project.pbxproj'), 'utf8');

  // 1. Swift ESC/P-R streaming & LPD :515 engine parity
  assert.ok(/static func streamWithConfig\(/.test(escSwift), 'EscprJob.streamWithConfig present in Swift');
  assert.ok(/private static func packBitsInto\(/.test(escSwift), 'zero-allocation packBitsInto present in Swift');
  assert.ok(/var sendSetm: Bool = false/.test(escSwift), 'Swift EscprJob.Config defaults sendSetm=false');
  assert.ok(/0x00, 0x00, 0x00\]|cfg\.rhv2 \? 0x03 : 0x00/.test(escSwift), 'Swift EscprJob sets valid setq[6] color plane');
  assert.ok(/ascii\("seti"\)/.test(escSwift) && /ascii\("chku"\)/.test(escSwift), 'Swift EscprJob emits seti + chku handshake');
  assert.ok(/probePorts\(ip:/.test(escSwift) && /snmpQueryModel\(ip:/.test(escSwift) && /httpProbeModel\(ip:/.test(escSwift), 'Swift PrinterProbe checks ports, SNMP :161, and HTTP :80');
  assert.ok(/static func netLpdStream\(/.test(escSwift) && /static func netRawStream\(/.test(escSwift), 'Swift EscprNet supports LPD :515 and Raw :9100');
  assert.ok(/addQ\("PASSTHRU"\)/.test(escSwift) && /addQ\("LPT1"\)/.test(escSwift) && /l\\\(dfName\)\\nU\\\(dfName\)\\n/.test(escSwift), 'Swift LPD uses binary passthrough l flag and PASSTHRU/LPT1 queues');

  // 2. ViewController.swift wiring, dynamic IPP DPI, 3mm fallback, and Info.plist / pbxproj registration
  assert.ok(/supportsL8050HiRes:\s*function\(\)\s*\{\s*return true;\s*\}/.test(vcSwift), 'iOS __PBNet exposes supportsL8050HiRes()');
  assert.ok(/userContent\.add\(self, name: "pbPrintEscpr"\)/.test(vcSwift) && /private func sendEscprPrint\(/.test(vcSwift), 'ViewController handles pbPrintEscpr');
  assert.ok(/private func probeNetworkPrinter\(/.test(vcSwift) && /private func applyEscprOrRawProbe\(/.test(vcSwift), 'addTcpPrinterByIp probes IPP/RAW/LPD');
  assert.ok(/static func jpegAtDpi\(_ d: Data, dpi: Int = 300\)/.test(ippSwift) && /\(true, (?:true|false), "fill", 300\)/.test(ippSwift) && /marginMm100: at\.marginMm100/.test(ippSwift), 'IppNet writes dynamic JFIF DPI and falls back to 3mm margins');
  assert.ok(plist.includes('<string>_printer._tcp</string>'), 'Info.plist includes _printer._tcp Bonjour service');
  assert.ok(pbx.includes('EscprLpdPrint.swift in Sources') && pbx.includes('path = EscprLpdPrint.swift'), 'EscprLpdPrint.swift registered in Xcode project');

  // 3. booth.html iPad Wi-Fi Direct quick connect and escpr upgrade path
  assert.ok(html.includes('Connect Epson L8050 · Wi-Fi Direct (192.168.223.1)'), 'iPad printer list includes 1-tap L8050 Wi-Fi Direct button');
  assert.ok(/\(x\.ipp \|\| x\.escpr\)/.test(html), 'iosEnsureIppKind & fixIpp recognize both IPP and ESC/P-R (LPD :515)');
});

test('Epson L8050 RHV2 bsnd lossless roundtrip using EscprJob.kt tables + optional Windows driver spool bit-exact check', () => {
  // Parse the exact RHV2_LENG and RHV2_CODE tables directly from Android EscprJob.kt
  const escKt = readFileSync(join(ROOT, 'android', 'app', 'src', 'main', 'java', 'com', 'photobooth4u', 'booth', 'EscprJob.kt'), 'utf8');
  const lengM = /private val RHV2_LENG = intArrayOf\(([\s\S]*?)\)/.exec(escKt);
  const codeM = /private val RHV2_CODE = intArrayOf\(([\s\S]*?)\)/.exec(escKt);
  assert.ok(lengM && codeM, 'RHV2 tables found in Android EscprJob.kt');
  const LENG = new Function('return [' + lengM[1] + ']')();
  const CODE = new Function('return [' + codeM[1] + ']')();
  assert.equal(LENG.length, 256);
  assert.equal(CODE.length, 256);

  function rhv2CompressChannel(src, n = src.length) {
    const dst = Buffer.allocUnsafe(n + 16);
    let pos = 0, bits = 0, bitlen = 0;
    const emitBits = (v, blen) => {
      bits |= (v << bitlen); bitlen += blen;
      while (bitlen > 7) {
        if (pos >= n) return false;
        dst[pos++] = bits & 0xff; bits >>>= 8; bitlen -= 8;
      }
      return true;
    };
    const emitRunVal = (rIn) => {
      let r10d = rIn;
      while (r10d > 0xfe) { if (!emitBits(0x1fdf, 13)) return false; r10d -= 0xff; }
      if (r10d === 0) return emitBits(0x3f, 7);
      const idx = (r10d & 1) !== 0 ? ((r10d >>> 1) & 0x7f) : ((-(r10d >>> 1)) & 0xff);
      return emitBits(CODE[idx], LENG[idx]);
    };
    let ebp = 2, r14 = 0xff, r15 = 0x00, prevR34 = 1, curR3c = 1, i = 0, overflow = false;
    outer: while (i < n) {
      const r10 = src[i] & 0xff;
      if (r10 === r14) {
        let j = i + 1; while (j < n && (src[j] & 0xff) === r14) j++;
        const run = j - i;
        if (!emitBits(ebp === 2 ? 3 : 7, ebp === 2 ? 3 : 4)) { overflow = true; break; }
        if (curR3c === run) prevR34 = run;
        curR3c = run; i = j;
        if (!emitRunVal(j === n ? 0 : run)) { overflow = true; break; }
        continue;
      } else if (r10 === r15) {
        const dil = (r15 < r14 ? -(r14 + r15) : (r15 - r14)) & 0xff;
        if (dil > 7) {
          let j = i + 1; while (j < n && (src[j] & 0xff) === r15) j++;
          const run = j - i;
          if (!emitBits(ebp === 2 ? 1 : 0x0f, ebp === 2 ? 2 : 5)) { overflow = true; break; }
          ebp = 2; const tmp = r14; r14 = r15; r15 = tmp;
          if (curR3c === run) prevR34 = run;
          curR3c = run; i = j;
          if (!emitRunVal(j === n ? 0 : run)) { overflow = true; break; }
          continue;
        }
      }
      const nextSame = i + 1 < n && (src[i + 1] & 0xff) === r10;
      if (nextSame || i + 1 === n) {
        const diff = i > 0 ? ((r10 - (src[i - 1] & 0xff)) & 0xff) : r10;
        let j, r6c;
        if (i + 1 === n) { j = n; r6c = 0; }
        else { let k = i + 1; while (k < n && (src[k] & 0xff) === r10) k++; j = k; r6c = k - i - 1; }
        if (ebp === 4 && prevR34 === r6c) {
          if (!emitBits(0, 1) || !emitBits(CODE[diff], LENG[diff])) { overflow = true; break; }
          r15 = r14; r14 = r10; ebp = 4; curR3c = r6c; i = j; continue;
        } else {
          if (!emitBits(ebp === 2 ? 7 : 1, ebp === 2 ? 4 : 2)) { overflow = true; break; }
          if (!emitBits(CODE[diff], LENG[diff])) { overflow = true; break; }
          if (r6c !== 0) {
            if (curR3c === r6c) prevR34 = r6c;
            r15 = r14; r14 = r10; ebp = 4; curR3c = r6c; i = j;
            if (!emitRunVal(j === n ? 0 : r6c)) { overflow = true; break; }
            continue;
          } else { r15 = r14; r14 = r10; ebp = 4; curR3c = 0; i = n; continue; }
        }
      }
      if (ebp === 2) { if (!emitBits(0x0f, 5)) { overflow = true; break outer; } }
      else if (ebp === 3) {
        bitlen += 1;
        if (bitlen > 7) { if (pos >= n) { overflow = true; break outer; } dst[pos++] = bits & 0xff; bits >>>= 8; bitlen -= 8; }
      } else { if (!emitBits(0x1f, 6)) { overflow = true; break outer; } }
      while (true) {
        const v = src[i] & 0xff;
        if (r14 === v) r14 = r15;
        const diff = i > 0 ? ((v - (src[i - 1] & 0xff)) & 0xff) : v;
        if (!emitBits(CODE[diff], LENG[diff])) { overflow = true; break outer; }
        i++; if (i === n) break;
        if ((src[i] & 0xff) === v && i + 1 < n && (src[i + 1] & 0xff) === v) {
          if (!emitBits(0x7f, 7)) { overflow = true; break outer; }
          r15 = r14; r14 = v;
          let j = i + 1; while (j < n && (src[j] & 0xff) === v) j++;
          const run = j - i; ebp = 3;
          if (curR3c === run) prevR34 = run;
          curR3c = run; i = j;
          if (!emitRunVal(j === n ? 0 : run)) { overflow = true; break outer; }
          break;
        }
        r15 = r14; r14 = v;
      }
    }
    if (!overflow && bitlen > 0) { if (pos >= n) overflow = true; else dst[pos++] = bits & 0xff; }
    if (overflow || pos > n) { dst[0] = 0x7f; Buffer.from(src.buffer, src.byteOffset, n).copy(dst, 1, 0, n); return dst.subarray(0, n + 1); }
    return dst.subarray(0, pos);
  }

  const trie = {};
  const insertCode = (code, len, sym) => {
    let node = trie;
    for (let b = 0; b < len; b++) {
      const bit = (code >> b) & 1;
      node = node[bit] || (node[bit] = {});
    }
    node.sym = sym;
  };
  for (let i = 0; i < 256; i++) insertCode(CODE[i], LENG[i], i);
  insertCode(0x7f, 7, 'ESC');

  function rhv2Decompress(comp, n) {
    if (comp.length === n + 1 && comp[0] === 0x7f) return Buffer.from(comp.subarray(1, 1 + n));
    const out = Buffer.alloc(n);
    let outPos = 0, byteIdx = 0, bitPos = 0;
    const readBit = () => {
      if (byteIdx >= comp.length) return 0;
      const b = (comp[byteIdx] >> bitPos) & 1;
      if (++bitPos === 8) { bitPos = 0; byteIdx++; }
      return b;
    };
    const readHuff = () => {
      let node = trie;
      while (node.sym === undefined) node = node[readBit()];
      return node.sym;
    };
    const readRun = () => {
      let total = 0;
      while (true) {
        const s = readHuff();
        if (s === 127) { total += 255; continue; }
        if (s === 128) return total === 0 ? (n - outPos) : total;
        const part = s < 127 ? ((s << 1) | 1) : ((256 - s) << 1);
        return total + part;
      }
    };
    let ebp = 2, r14 = 0xff, r15 = 0x00, prevR34 = 1, curR3c = 1;
    const pushRun = (v, cnt) => {
      for (let k = 0; k < cnt && outPos < n; k++) out[outPos++] = v;
    };
    while (outPos < n) {
      let mode = '';
      if (ebp === 2) {
        if (readBit() === 1) {
          if (readBit() === 0) mode = 'r15';
          else if (readBit() === 0) mode = 'r14';
          else if (readBit() === 0) mode = 'new';
          else { readBit(); mode = 'lit'; }
        } else {
          throw new Error('Unexpected 0 prefix in ebp=2');
        }
      } else {
        if (readBit() === 0) {
          mode = ebp === 4 ? 'prev' : 'lit';
        } else if (readBit() === 0) {
          mode = 'new';
        } else {
          readBit(); // 1
          if (readBit() === 0) mode = 'r14';
          else if (readBit() === 0) mode = 'r15';
          else { readBit(); mode = 'lit'; }
        }
      }
      if (mode === 'r14') {
        const run = readRun();
        if (curR3c === run) prevR34 = run;
        curR3c = run;
        pushRun(r14, run);
      } else if (mode === 'r15') {
        ebp = 2;
        const t = r14; r14 = r15; r15 = t;
        const run = readRun();
        if (curR3c === run) prevR34 = run;
        curR3c = run;
        pushRun(r14, run);
      } else if (mode === 'prev') {
        const diff = readHuff();
        const prev = outPos > 0 ? out[outPos - 1] : 0;
        const val = (prev + diff) & 0xff;
        r15 = r14; r14 = val; ebp = 4; curR3c = prevR34;
        pushRun(val, prevR34 + 1);
      } else if (mode === 'new') {
        const diff = readHuff();
        const prev = outPos > 0 ? out[outPos - 1] : 0;
        const val = (prev + diff) & 0xff;
        if (outPos + 1 === n) {
          r15 = r14; r14 = val; ebp = 4; curR3c = 0;
          pushRun(val, 1);
        } else {
          const run = readRun();
          if (curR3c === run) prevR34 = run;
          r15 = r14; r14 = val; ebp = 4; curR3c = run;
          pushRun(val, run + 1);
        }
      } else {
        while (outPos < n) {
          const sym = readHuff();
          if (sym === 'ESC') {
            const v = out[outPos - 1];
            ebp = 3;
            const run = readRun();
            if (curR3c === run) prevR34 = run;
            curR3c = run;
            pushRun(v, run);
            break;
          }
          const prev = outPos > 0 ? out[outPos - 1] : 0;
          const val = (prev + sym) & 0xff;
          if (r14 === val) r14 = r15;
          out[outPos++] = val;
          r15 = r14; r14 = val;
        }
      }
    }
    return out;
  }

  // Test varied channel patterns: solid 0xFF, solid 0x00, ramps, alternating runs, pseudo-random noise
  const patterns = [
    Buffer.alloc(1520 * 16, 0xff),
    Buffer.alloc(1520 * 16, 0x00),
    Buffer.from(Array.from({ length: 1520 * 16 }, (_, i) => (i * 7 + (i >> 4)) & 0xff)),
    Buffer.from(Array.from({ length: 1520 * 16 }, (_, i) => ((i >> 3) % 5 === 0) ? 0xff : ((i >> 2) % 3 === 0) ? 0x00 : (i * 37) & 0xff)),
    Buffer.from(Array.from({ length: 1520 * 16 }, (_, i) => ((i * 1103515245 + 12345) >>> 16) & 0xff))
  ];
  for (let pi = 0; pi < patterns.length; pi++) {
    const raw = patterns[pi];
    const comp = rhv2CompressChannel(raw, raw.length);
    const dec = rhv2Decompress(comp, raw.length);
    assert.equal(Buffer.compare(dec, raw), 0, 'RHV2 pattern ' + pi + ' roundtrips bit-for-bit');
  }

  // A new colour = one pixel + the pixels AFTER it (libescpr2 RGBXVip2Rhv2Compress). A round trip through our own decoder cannot catch a
  // wrong count when both sides share it, so these bytes are worked out by hand from Epson's encoder: 5 5 5 9 9 9 9 9 is
  // new(4 bits 7) +5(0x29/6) run 2(0/3), new(2 bits 1) +4(0x21/6) to-the-end(0x3F/7) = 97 a2 f0 07. With the full count (up to
  // 2026-12-21) an iPad L8050 print came out smeared sideways wherever the colour changed.
  const vec = Buffer.from([5, 5, 5, 9, 9, 9, 9, 9]);
  assert.equal(rhv2CompressChannel(vec, 8).toString('hex'), '97a2f007', 'RHV2 new colour run = pixels after the first');
  assert.equal(Buffer.from(desktopRhv2(vec, 8)).toString('hex'), '97a2f007', 'laptop app RHV2 encoder writes the same bytes');
  for (const [name, src] of [['Android', escKt], ['iPad', readFileSync(join(ROOT, 'ios', 'photobooth4u', 'EscprLpdPrint.swift'), 'utf8')]]) {
    assert.ok(/r6c = k - i - 1\b/.test(src) && !/r6c = k - i\s*[\r\n;]/.test(src), name + ' RHV2 encoder: new colour run = pixels after the first');
  }
  for (const raw of patterns) assert.equal(Buffer.compare(rhv2Decompress(Buffer.from(desktopRhv2(raw, raw.length)), raw.length), raw), 0, 'laptop app RHV2 roundtrip');

  // Optional local check against real Windows L8050 driver spool if present on developer machine
  const winSpool = 'C:\\temp\\pb4u-quick-l8050.prn';
  if (existsSync(winSpool)) {
    const sp = readFileSync(winSpool);
    let off = 0, checkedBands = 0, exactRgbChannels = 0;
    while ((off = sp.indexOf('bsnd', off, 'latin1')) >= 0) {
      const cmdStart = off - 6;
      const totalLen = sp.readUInt32LE(cmdStart + 2);
      const bandRow = sp[cmdStart + 10];
      const areaW = sp.readUInt16BE(cmdStart + 11);
      const alignedW = (areaW + 7) & ~7;
      const n = alignedW * bandRow;
      let chOff = cmdStart + 44;
      for (let k = 0; k < 4; k++) {
        const L = sp.readUInt32BE(cmdStart + 28 + k * 4);
        const origComp = sp.subarray(chOff, chOff + L);
        const dec = rhv2Decompress(origComp, n);
        const reComp = rhv2CompressChannel(dec, n);
        const reDec = rhv2Decompress(reComp, n);
        assert.equal(Buffer.compare(reDec, dec), 0, 'Windows spool band ' + checkedBands + ' ch' + k + ' roundtrip exact');
        if (k < 3 && Buffer.compare(reComp, origComp) === 0) exactRgbChannels++;
        chOff += (L + 7) & ~7;
      }
      checkedBands++;
      off = cmdStart + 10 + totalLen;
    }
    assert.ok(checkedBands > 0, 'Parsed Windows L8050 spool bsnd bands');
    assert.equal(exactRgbChannels, checkedBands * 3, 'All RGB channels match Windows L8050 driver bit-for-bit');
  }
});

test('Epson L8050 2x6 strip & 4R built-in frame routing: auto-pairs 2x6 onto 4x6 at native 360/720 dpi and promotes printViaWifi paper', () => {
  const html = assemble().html;
  const a = html.indexOf('function buildPrintCanvas(key) {');
  const b = html.indexOf('function buildStripPages(key) {', a);
  assert.ok(a > 0 && b > a, 'buildPrintCanvas found');

  const mkBuild = ({ wp, printPrefs, dpiOut }) => {
    const draws = [];
    const doc = {
      createElement: () => ({
        width: 0, height: 0,
        getContext: () => ({ fillStyle: '', imageSmoothingQuality: '', fillRect() { }, drawImage() { }, translate() { }, rotate() { } })
      })
    };
    const fn = new Function(
      'plainResult', 'paperFor', 'canReusePreviewCanvas', 'currentLayout', 'previewCanvas', 'document',
      'renderCompositeToCanvas', 'btPrintCanvas', 'pbReleaseCanvas', 'RECEIPT_W', 'layoutDef',
      'helperOn', 'printPrefs', 'canonDpiFor', 'l8050DpiFor', 'l3210DpiFor', 'PRINT_DPI',
      'sizedPhoto', 'isDyeSubPrinter', 'printerFor', 'stripTwoUp', 'drawFitted', 'drawPhotoOnSheet',
      'wifiForSize', 'wifiPrinter', 'isEpsonL8050',
      'printerCutsStripSheet', 'drawTwoUpStripsAroundCut', 'DYE_SUB_CUT_LOSS_MM',      // the dye-sub cut allowance: an Epson never cuts the sheet itself
      'drawStripCutGuide',                                                              // the dotted cut line (was missing here, so this test was failing before)
      'cutAllowanceNote', 'logCutAllowance',                                            // the support-log line about the cut allowance (no-ops here)
      'isDoubleStripDesign', 'dyeSubSheetPx',                                            // a built-in frame is never a double-strip design here; no dye-sub driver sheet for an Epson
      'var receiptPrintGrey = false, receiptPrint58 = false; ' + html.slice(a, b) + '; return buildPrintCanvas;'
    )(
      false,
      (k) => (k === '2x6' ? { name: '2×6 strip', w: 50.8, h: 152.4 } : { name: '4R (4×6)', w: 101.6, h: 152.4 }),
      () => true,
      'strip',
      { width: 600, height: 1800 },
      doc,
      () => { },
      (s) => s,
      () => { },
      576,
      () => ({ kind: 'strip' }),
      false,
      printPrefs,
      () => 0,
      (pp) => (Math.abs(pp.w - 101.6) <= 1.5 && Math.abs(pp.h - 152.4) <= 1.5 ? dpiOut : 0),
      () => 0,
      300,
      () => false,
      () => false,
      () => '',
      (k) => k === '4x6',
      (_ctx, _src, x, y, w, h) => { draws.push({ x, y, w, h }); },
      () => { },
      () => wp,
      wp,
      (p) => !!(p && (p.epsonModel === 'L8050' || /L8050/i.test(p.name || ''))),
      () => false,
      () => false,
      1.5,
      () => { },
      () => '',
      () => { },
      () => false,
      () => null
    );
    return { fn, draws };
  };

  const l8050Usb = { ip: 'usb:04b8:0866', name: 'Epson L8050 (USB)', usb: true, epsonL: true, epsonModel: 'L8050', borderless: true };

  // 1. Built-in strip + 2x6 paper (default 2-up) -> 4x6 sheet at 360 dpi with 2 side-by-side strips
  const r360 = mkBuild({ wp: l8050Usb, printPrefs: { singleStrip: false }, dpiOut: 360 });
  const c360 = r360.fn('2x6');
  assert.equal(c360.width, 1440, '2x6 on L8050 360 dpi pairs onto 4x6 width (1440px)');
  assert.equal(c360.height, 2160, '2x6 on L8050 360 dpi pairs onto 4x6 height (2160px)');
  assert.equal(c360._pbDpi, 360);
  assert.equal(c360._pbAutoTwoUp4x6, true);
  assert.equal(c360._pbSheet4x6, true);
  assert.equal(r360.draws.length, 2, 'draws two side-by-side 2x6 strips');
  assert.deepEqual(r360.draws[0], { x: 0, y: 0, w: 720, h: 2160 });
  assert.deepEqual(r360.draws[1], { x: 720, y: 0, w: 720, h: 2160 });

  // 2. Built-in strip + 2x6 paper at 720 dpi -> 4x6 sheet at 720 dpi (2880x4320)
  const r720 = mkBuild({ wp: l8050Usb, printPrefs: { singleStrip: false }, dpiOut: 720 });
  const c720 = r720.fn('2x6');
  assert.equal(c720.width, 2880, '2x6 on L8050 720 dpi pairs onto 4x6 width (2880px)');
  assert.equal(c720.height, 4320, '2x6 on L8050 720 dpi pairs onto 4x6 height (4320px)');
  assert.equal(c720._pbDpi, 720);

  // 3. Built-in strip + 2x6 paper with singleStrip=true -> centered single strip on 4x6 sheet (never 50.8mm!)
  const r1 = mkBuild({ wp: l8050Usb, printPrefs: { singleStrip: true }, dpiOut: 360 });
  const c1 = r1.fn('2x6');
  assert.equal(c1.width, 1440);
  assert.equal(c1.height, 2160);
  assert.equal(c1._pbSheet4x6, true);
  assert.ok(!c1._pbAutoTwoUp4x6, 'singleStrip does not set _pbAutoTwoUp4x6');
  assert.equal(r1.draws.length, 1);
  assert.deepEqual(r1.draws[0], { x: 360, y: 0, w: 720, h: 2160 });

  // 4. printViaWifi promotes paper dimensions to 101.6x152.4 when _pbSheet4x6 or _pbAutoTwoUp4x6 is set
  assert.ok(/cv\._pbAutoTwoUp4x6 \|\| cv\._pbSheet4x6/.test(html), 'printViaWifi promotes 2x6 strip sheets to 101.6x152.4 mm');
  assert.ok(/EPSON_ESCPR_BORDERLESS\.some\(\(\[w, h\]\)/.test(html), 'printViaWifiRaw p.epsonL gates L8050 borderless against EPSON_ESCPR_BORDERLESS');
});

// Client 2026-12-15: iPad + L8050 on Wi-Fi Direct, "Test print failed: Could not reach printer at 192.168.223.1 on port 9100: Connection
// timed out." The printer had answered when it was added, so the iPad had left the printer's own Wi-Fi. The operator now reads that, and
// with the printer's Wi-Fi saved (Setup > Printer, "Printer's own Wi-Fi") the app switches the iPad back to it before printing.
const wdHtml = assemble().html;
const wdJns = wdHtml.match(/function wifiJobNeverSent\(e\) \{[^\n]*\}/)[0];
const wdSub = "function ipSubnet24(ip) { const m = /^(\\d{1,3}\\.\\d{1,3}\\.\\d{1,3})\\.\\d{1,3}$/.exec(String(ip || '').trim()); return m ? (m[1] + '.') : ''; }";
const WD_SAVED = { '192.168.223.1': { ssid: 'DIRECT-AB12CD34', pass: '12345678' } };
const WD_L8050 = { ip: '192.168.223.1', name: 'EPSON L8050 Series', escpr: true };
const WD_TIMED_OUT = 'Could not reach printer at 192.168.223.1 on port 9100: Connection timed out.';
// The page's functions with a stand-in iPad app: its Wi-Fi address can change, and __PBJoinWifi moves it onto the printer's Wi-Fi.
function wdPage({ ios = true, myIp = '192.168.1.23', saved = null, join = 'ok', joinable = true } = {}) {
  const a = wdHtml.indexOf('function wifiNotReachedHint(p, e) {'), b = wdHtml.indexOf('// Pack pages', a);
  assert.ok(a > 0 && b > a, 'wifiNotReachedHint + printer Wi-Fi functions found');
  const env = { myIp, joins: [], toasts: [], store: {} };
  if (saved) env.store.pb_printer_wifi_join = JSON.stringify(saved);
  const listeners = new Set();
  const win = {
    addEventListener: (n, f) => { if (n === 'pb-lan-change') listeners.add(f); },
    removeEventListener: (n, f) => { if (n === 'pb-lan-change') listeners.delete(f); }
  };
  env.moveTo = (ip) => { env.myIp = ip; [...listeners].forEach(f => f()); };
  if (joinable) win.__PBJoinWifi = async (ssid, pass) => {
    env.joins.push([ssid, pass]);
    await new Promise(r => setTimeout(r, 30));
    if (join === 'ok') { setTimeout(() => env.moveTo('192.168.223.3'), 200); return { ok: true, ssid }; }
    if (join === 'okNoMove') return { ok: true, ssid };
    if (join === 'cancel') return { ok: false, cancelled: true, ssid };
    return { ok: false, fallbackSettings: true, error: 'no entitlement' };
  };
  const store = { getItem: k => (k in env.store ? env.store[k] : null), setItem: (k, v) => { env.store[k] = String(v); } };
  const fns = new Function('IOS_APP', 'deviceWifiIpNow', 'window', 'localStorage', 'showToast', 'document', 'wifiPrinter',
    wdJns + wdSub + wdHtml.slice(a, b) + '; return { wifiNotReachedHint, wdEnsureOnPrinterWifi, wdJoinFor, wdOnPrinterWifi };')(
    ios, () => env.myIp, win, store, (m) => env.toasts.push(String(m)), {}, null);
  return Object.assign(env, fns);
}
const atest = async (name, fn) => { try { await fn(); passed++; console.log('PASS: ' + name); } catch (e) { console.error('FAIL: ' + name + '\n  ' + (e && e.stack || e)); process.exitCode = 1; } };

test('iPad: a Wi-Fi printer that never answered says in plain words when the iPad is on another Wi-Fi', () => {
  const timedOut = new Error(WD_TIMED_OUT);
  const other = wdPage().wifiNotReachedHint(WD_L8050, timedOut);
  assert.ok(/different Wi-Fi \(192\.168\.1\.23\) from the printer \(192\.168\.223\.1\)/.test(other), other);
  assert.ok(/DIRECT-/.test(other) && /Printer.s own Wi-Fi in Setup > Printer/.test(other), 'Wi-Fi Direct: how to join, and where to save it so the app switches back');
  assert.ok(/switched on/.test(wdPage({ myIp: '192.168.223.5' }).wifiNotReachedHint(WD_L8050, timedOut)), 'same Wi-Fi: printer off / asleep');
  assert.ok(/DIRECT-/.test(wdPage({ myIp: '' }).wifiNotReachedHint(WD_L8050, timedOut)), 'iPad address unknown: still names the printer’s Wi-Fi');
  const lan = wdPage().wifiNotReachedHint({ ip: '192.168.0.40', name: 'Canon G4010', ipp: true }, new Error('Could not reach the printer.'));
  assert.ok(/same Wi-Fi as the printer/.test(lan) && !/DIRECT-/.test(lan), 'router printer: no Wi-Fi Direct steps');
  const saved = wdPage({ saved: WD_SAVED }).wifiNotReachedHint(WD_L8050, timedOut);
  assert.ok(/did not switch back to DIRECT-AB12CD34/.test(saved) && /name and password/.test(saved), 'saved Wi-Fi that did not work: check its name and password');

  assert.equal(wdPage({ ios: false }).wifiNotReachedHint(WD_L8050, timedOut), '', 'Android keeps its own native hint');
  assert.equal(wdPage().wifiNotReachedHint(WD_L8050, new Error('Printer at 192.168.223.1 stopped answering while receiving photo')), '', 'mid-send errors are left alone');
  assert.equal(wdPage().wifiNotReachedHint({ ip: 'usb:1', usb: true }, timedOut), '', 'USB printers are left alone');

  // printViaWifi keeps the original error in brackets (callers test it with wifiJobNeverSent) and reports the original to diagnostics.
  const pv = wdHtml.slice(wdHtml.indexOf('async function printViaWifi('), wdHtml.indexOf('async function printViaWifiRaw('));
  assert.ok(/const hint = wifiNotReachedHint\(p, e\);\s*if \(hint\) throw new Error\(hint \+ ' \(' \+ \(\(e && e\.message\) \|\| e\) \+ '\)'\);/.test(pv), 'printViaWifi rethrows with the hint first');
  assert.ok(pv.indexOf("pdiagSend('print', p, { ok: false, error: e && e.message") < pv.indexOf('wifiNotReachedHint'), 'diagnostics get the original error');
  assert.ok(new Function(wdJns + '; return wifiJobNeverSent;')()(new Error(other + ' (' + timedOut.message + ')')), 'the wrapped error still counts as never sent');
});

await atest('iPad: with the printer’s Wi-Fi saved, the app switches the iPad back to it, only when it has moved', async () => {
  let pg = wdPage();
  assert.equal(await pg.wdEnsureOnPrinterWifi(WD_L8050), false, 'nothing saved: never switches');
  assert.equal(pg.joins.length, 0);

  pg = wdPage({ saved: WD_SAVED });
  const t0 = Date.now();
  assert.equal(await pg.wdEnsureOnPrinterWifi(WD_L8050), true, 'on another Wi-Fi: switches');
  assert.deepEqual(pg.joins, [['DIRECT-AB12CD34', '12345678']], 'with the saved name and password');
  assert.equal(pg.myIp, '192.168.223.3');
  assert.ok(Date.now() - t0 >= 1500, 'waits a moment once the iPad has a printer-Wi-Fi address');
  assert.equal(await pg.wdEnsureOnPrinterWifi(WD_L8050), false, 'already on the printer’s Wi-Fi: nothing to do');
  assert.equal(pg.joins.length, 1, 'no second Join');

  pg = wdPage({ saved: WD_SAVED });
  const both = await Promise.all([pg.wdEnsureOnPrinterWifi(WD_L8050), pg.wdEnsureOnPrinterWifi(WD_L8050)]);
  assert.ok(both[0] && both[1] && pg.joins.length === 1, 'two prints at once: one switch');

  pg = wdPage({ saved: WD_SAVED, join: 'cancel' });
  assert.equal(await pg.wdEnsureOnPrinterWifi(WD_L8050), false);
  assert.ok(/Tap Join/.test(pg.toasts.join(' ')), 'tapped Cancel: says to tap Join');
  pg = wdPage({ saved: WD_SAVED, join: 'fail' });
  assert.equal(await pg.wdEnsureOnPrinterWifi(WD_L8050), false);
  assert.ok(/Settings > Wi-Fi and join DIRECT-AB12CD34/.test(pg.toasts.join(' ')), 'app cannot switch: says where to join by hand');

  pg = wdPage({ saved: WD_SAVED, myIp: '', join: 'okNoMove' });
  assert.equal(await pg.wdEnsureOnPrinterWifi(WD_L8050), false, 'iPad address unknown: no switch before a print');
  assert.equal(pg.joins.length, 0);
  assert.equal(await pg.wdEnsureOnPrinterWifi(WD_L8050, { force: true }), true, 'unknown, after a print that never arrived: switches');
  assert.equal(pg.joins.length, 1);

  const savedAll = Object.assign({}, WD_SAVED, { 'usb:1': WD_SAVED['192.168.223.1'], 'ios:airprint': WD_SAVED['192.168.223.1'] });
  for (const [o, p, why] of [[{ ios: false }, WD_L8050, 'Android'], [{}, { ip: 'usb:1', usb: true }, 'USB'], [{}, { ip: 'ios:airprint', dialog: true }, 'AirPrint'], [{ joinable: false }, WD_L8050, 'iPad app without the switch']]) {
    pg = wdPage(Object.assign({ saved: savedAll }, o));
    assert.equal(await pg.wdEnsureOnPrinterWifi(p, { force: true }), false, why + ': never switches');
    assert.equal(pg.joins.length, 0, why);
  }
});

await atest('iPad: a print that never reached the printer is sent once more after switching back; a half-sent one never', async () => {
  const a = wdHtml.indexOf('      async function printViaWifi('), b = wdHtml.indexOf('      // iPad: receipt data sent to an inkjet', a);
  assert.ok(a > 0 && b > a, 'printViaWifi found');
  const run = async (fails, switched) => {
    const c = { raw: 0, ensure: [], ok: 0 };
    // wifiFollowOnThisWifi (same printer found on the iPad's Wi-Fi) has its own test: scripts/test-ipad-printer-follow-wifi.mjs.
    const pv = new Function('printViaWifiRaw', 'printOkMark', 'pdiagSend', 'wifiOpts', 'wifiNotReachedHint', 'wdJoinFor', 'wdEnsureOnPrinterWifi', 'wifiJobNeverSent', 'wifiPrinter', 'wifiFollowOnThisWifi', 'wifiFollowMarkOk',
      wdHtml.slice(a, b) + '; return printViaWifi;')(
      async () => { const m = fails[c.raw++]; if (m) throw new Error(m); },
      () => { c.ok++; }, () => { }, () => ({}), () => '', () => WD_SAVED['192.168.223.1'],
      async (p, o) => { c.ensure.push(!!(o && o.force)); return !!(o && o.force) && switched; },
      new Function(wdJns + '; return wifiJobNeverSent;')(), null, async () => false, () => { });
    let err = null;
    try { await pv([{}], { w: 101.6, h: 152.4, name: '4R' }, WD_L8050, {}); } catch (e) { err = e; }
    return { c, err };
  };
  let r = await run([WD_TIMED_OUT], true);
  assert.equal(r.err, null, 'printed on the second send');
  assert.equal(r.c.raw, 2);
  assert.deepEqual(r.c.ensure, [false, true], 'checked before the print, switched after it never arrived');
  assert.equal(r.c.ok, 1);
  r = await run(['Printer at 192.168.223.1 stopped answering while receiving photo (x).'], true);
  assert.ok(r.err && r.c.raw === 1, 'half-sent: never sent again');
  assert.deepEqual(r.c.ensure, [false]);
  r = await run([WD_TIMED_OUT], false);
  assert.ok(r.err && r.c.raw === 1, 'no switch (already on the printer’s Wi-Fi): no second send');
  r = await run([WD_TIMED_OUT, WD_TIMED_OUT], true);
  assert.ok(r.err && r.c.raw === 2, 'only one extra send');
});

// Client 2026-12-15: iPad + Epson L8050 on Android hotspot — printEscpr timed out after ~23 s and fell back to AirPrint,
// which covered the real Wi-Fi error behind "No AirPrint Printers Found" (L8050 does not support AirPrint). Also wire up
// native iPad Wi-Fi printer discovery (Bonjour + Epson ENPC UDP 3289 + SNMP UDP 161 + active Wi-Fi Direct gateway).
test('iPad: skip misleading AirPrint fallback when a direct non-AirPrint Wi-Fi printer fails', () => {
  const html = assemble().html;
  const fnMatch = html.match(/function iosSkipAirPrintFallback\(p\) \{[\s\S]*?\n      \}/);
  assert.ok(fnMatch, 'iosSkipAirPrintFallback found in booth page');
  const mk = (ios) => new Function('IOS_APP', 'isEpsonL8050', 'epsonLNetPrinter', fnMatch[0] + '; return iosSkipAirPrintFallback;')(
    ios,
    (p) => !!(p && (String(p.epsonModel || '').toUpperCase() === 'L8050' || /(?:^|[^A-Za-z0-9])L8050(?![0-9])/i.test(String(p.name || '')))),
    (p) => !!(p && p.ip && !p.usb && !p.dialog && /\bL\s?8050\b/i.test(String(p.name || '')))
  );
  const onIpad = mk(true);
  const onAndroid = mk(false);

  assert.equal(onIpad({ ip: '192.168.223.1', name: 'EPSON L8050 Series', escpr: true }), true, 'L8050 Wi-Fi Direct skips AirPrint');
  assert.equal(onIpad({ ip: '192.168.43.25', name: 'EPSON L8050 Series', ipp: true }), true, 'L8050 on hotspot/router skips AirPrint');
  assert.equal(onIpad({ ip: '192.168.1.50', name: 'Epson L3250', escpr: true }), true, 'ESC/P-R printer skips AirPrint');
  assert.equal(onIpad({ ip: '10.182.249.178', name: 'Receipt (10.182.249.178)', raw: true }), true, 'raw LAN receipt printer skips AirPrint');
  assert.equal(onIpad({ ip: '192.168.223.1', name: 'Wi-Fi printer', ipp: true }), true, '192.168.223.x Wi-Fi Direct skips AirPrint');
  assert.equal(onIpad({ ip: '192.168.1.40', name: 'Canon G4010', ipp: true }), false, 'generic router IPP printer may still use AirPrint fallback');
  assert.equal(onIpad({ ip: 'ios:airprint', name: 'AirPrint', dialog: true }), false, 'explicit AirPrint selection untouched');
  assert.equal(onAndroid({ ip: '192.168.223.1', name: 'EPSON L8050 Series', escpr: true }), false, 'Android keeps its print dialog fallback');

  // All four fallback call sites check iosSkipAirPrintFallback (main unqueued, main queued via queuedPrintFailed, Arrange & Print, Rush ID)
  const matches = html.match(/if \(iosSkipAirPrintFallback\(wf\)\)/g) || [];
  assert.equal(matches.length, 3, 'main print, Arrange & Print, and Rush ID all guard AirPrint fallback');
  assert.ok(/function queuedPrintFailed\(why, all, paper, printer\) \{\s*if \(iosSkipAirPrintFallback\(printer\)\)/.test(html), 'queuedPrintFailed guards AirPrint fallback on iPad');
  assert.ok(/queuedPrintFailed\(\(wp\.usb \? 'USB' : 'Wi-Fi'\) \+ ' print failed: ' \+ \(\(wErr && wErr\.message\) \|\| wErr\), all, paper, wp\)/.test(html), 'wFail passes wp to queuedPrintFailed');
  // Diagnostics black box records Wi-Fi print job outcome, timeout, printer warnings, and manual IP adds
  assert.ok(/Wi-Fi print job ' \+ \(r\.ok \? \('finished OK/.test(html), '__PBNetResult records Wi-Fi print job OK/FAILED in pbDiag');
  assert.ok(/timed out waiting for app or printer/.test(html), 'wifiJob timeout records FAILED in pbDiag');
  assert.ok(/Printer warning: /.test(html), '__PBIppWarn records printer warnings in pbDiag');
  assert.ok(/Printer added by address /.test(html), 'manual add-by-IP logs address and device IP in pbDiag');
});

test('iPad: native Wi-Fi printer scan (Bonjour + Epson ENPC UDP 3289 + SNMP) and gated Find button', () => {
  const html = assemble().html;
  const plist = readFileSync(join(ROOT, 'ios', 'photobooth4u', 'Info.plist'), 'utf8');
  const vc = readFileSync(join(ROOT, 'ios', 'photobooth4u', 'ViewController.swift'), 'utf8');
  const escpr = readFileSync(join(ROOT, 'ios', 'photobooth4u', 'EscprLpdPrint.swift'), 'utf8');

  assert.ok(plist.includes('<string>_ipp._tcp</string>'), 'Info.plist lists _ipp._tcp');
  assert.ok(plist.includes('<string>_printer._tcp</string>'), 'Info.plist lists _printer._tcp');
  assert.ok(plist.includes('<string>_pdl-datastream._tcp</string>'), 'Info.plist lists _pdl-datastream._tcp');

  assert.ok(escpr.includes('static func discoverEpsonEnpc('), 'EscprLpdPrint has Epson ENPC discovery');
  assert.ok(escpr.includes('port: 3289') && escpr.includes('0x45, 0x50, 0x53, 0x4F, 0x4E, 0x51') && escpr.includes('0x45, 0x50, 0x53, 0x4F, 0x4E, 0x71'), 'ENPC uses UDP 3289 EPSONQ/EPSONq');
  assert.ok(escpr.includes('SO_BROADCAST') && escpr.includes('IP_BOUND_IF'), 'UDP broadcast binds to Wi-Fi interface');
  assert.ok(escpr.includes('static func discoverSnmpPrinters('), 'EscprLpdPrint has SNMP UDP 161 broadcast discovery');
  assert.ok(escpr.includes('static func wifiDirectCandidateIps('), 'EscprLpdPrint checks active Wi-Fi Direct gateway');

  assert.ok(vc.includes('supportsScan: function() { return true; }'), 'iOS JS bridge advertises native scan support');
  assert.ok(vc.includes("prompt('__PBNet_scan_sync__', '')"), 'iOS JS bridge invokes sync scan prompt');
  assert.ok(vc.includes('case "__PBNet_scan_sync__":'), 'ViewController handles __PBNet_scan_sync__');
  assert.ok(vc.includes('IppNet.discoverBonjourPrinters(') && vc.includes('PrinterProbe.discoverEpsonEnpc(') && vc.includes('PrinterProbe.discoverSnmpPrinters('), 'startNetPrinterScan runs Bonjour + ENPC + SNMP');
  assert.ok(vc.includes('"scanning": isNetScanning()'), 'tcpPrintersListJson reports live scanning flag');
  assert.ok(vc.includes("window.dispatchEvent(new Event('pb-net-change'))"), 'pushNetPrintersState notifies page immediately');

  // Booth page gates the Find button on supportsScan() so older iPad app versions (e.g. 1.1.92) keep it hidden.
  assert.ok(/function iosCanScanPrinters\(\)/.test(html), 'booth page defines iosCanScanPrinters');
  assert.ok(/fb\.style\.display = \(IOS_APP && !iosScan\) \? 'none' : ''/.test(html), 'Find button hidden on old iPad apps, shown when supportsScan is true');
  assert.ok(/window\.addEventListener\('pb-net-change'/.test(html), 'booth page listens for pb-net-change live scan updates');
});

test('iPad + Epson L8050 Plan A (pocket router + Offline QR) & Plan B (Cellular Blank Router + Wi-Fi Direct): Swift, UI & guide', () => {
  const html = assemble().html;
  const pbl = readFileSync(join(ROOT, 'ios', 'photobooth4u', 'PBLocal.swift'), 'utf8');
  const vc = readFileSync(join(ROOT, 'ios', 'photobooth4u', 'ViewController.swift'), 'utf8');
  const escpr = readFileSync(join(ROOT, 'ios', 'photobooth4u', 'EscprLpdPrint.swift'), 'utf8');
  const guide = readFileSync(join(ROOT, 'public', 'how-to-ipad-epson-l8050', 'index.html'), 'utf8');
  const kb = readFileSync(join(ROOT, 'netlify', 'lib', 'support-kb.mjs'), 'utf8');

  // 1. Plan classifier runtime behavior (including port suffixes & unreachable / AP-isolation guard)
  const fnMatch = html.match(/function ipadPrintQrPlan\(myIp, printerIp, cellular, reachable\) \{[\s\S]*?\n      \}/);
  assert.ok(fnMatch, 'ipadPrintQrPlan found in booth page');
  const planFn = new Function(wdSub + fnMatch[0] + '; return ipadPrintQrPlan;')();
  assert.equal(planFn('', '192.168.0.105', false).mode, 'no-wifi', 'no Wi-Fi');
  assert.equal(planFn('192.168.1.20', '192.168.0.105', false).mode, 'mismatch', 'different subnet');
  assert.equal(planFn('192.168.0.101', '192.168.0.105:515', false, true).mode, 'plan-a', 'Plan A pocket router + Offline QR (strips :port)');
  assert.equal(planFn('192.168.223.10', '192.168.223.1:9100', true, true).mode, 'plan-b', 'Plan B Cellular Blank Router + Wi-Fi Direct');
  assert.equal(planFn('192.168.223.3', '192.168.223.1', false, true).mode, 'direct-only', 'Wi-Fi-only on DIRECT- warns Offline QR blocked');
  const iso = planFn('172.20.10.3', '172.20.10.5', false, false);
  assert.equal(iso.mode, 'unreachable', 'same subnet but unreachable does NOT claim Plan A ready');
  assert.equal(iso.ok, false, 'unreachable sets ok=false');
  assert.match(iso.msg, /AP isolation|blocking|block devices/i, 'unreachable on hotspot/router mentions AP isolation');
  const wdUnreach = planFn('192.168.223.10', '192.168.223.1', true, false);
  assert.equal(wdUnreach.mode, 'unreachable', 'unreachable on DIRECT- does NOT claim Plan B active');
  assert.equal(wdUnreach.ok, false, 'unreachable on DIRECT- sets ok=false');

  // 1b. iosCanScanPrinters runtime check: old iPad 1.1.92 (no supportsScan) vs new iPad vs Android
  const scanFnMatch = html.match(/function iosCanScanPrinters\(\) \{[\s\S]*?\n      \}/);
  assert.ok(scanFnMatch, 'iosCanScanPrinters found in booth page');
  const runScanCheck = (ios, netObj) => new Function('IOS_APP', 'window', scanFnMatch[0] + '; return iosCanScanPrinters();')(ios, { __PBNet: netObj });
  assert.equal(runScanCheck(true, { list: () => '{}', scan: () => {} }), false, 'old iPad 1.1.92 (no supportsScan) hides Find button');
  assert.equal(runScanCheck(true, { supportsScan: () => true }), true, 'new iPad (supportsScan=true) shows Find button');
  assert.equal(runScanCheck(false, { supportsScan: () => true }), false, 'non-iPad returns false');

  // 1c. wdJoinRender hides auto-join inputs when __PBJoinWifi is absent (older iPad builds) while keeping Plan B help visible
  assert.ok(html.includes('id="wdJoinAutoRow"') && html.includes('id="wdJoinAutoHint"'), 'wdJoinBox wraps auto-join inputs for gating');
  assert.ok(/if \(autoRow\) autoRow\.style\.display = canAutoJoin \? 'flex' : 'none'/.test(html), 'wdJoinRender hides auto-join inputs when __PBJoinWifi is absent');

  // 2. Swift cellular detection, bidirectional LPD<->Raw fallback, ENPC re-find, RFC 2790 SNMP status, checkPrinter bridge
  assert.ok(pbl.includes('path.usesInterfaceType(.cellular)') && pbl.includes('func isCellular() -> Bool'), 'PBLocal tracks Cellular default route');
  assert.ok(vc.includes('window.__pbIosCellular=') && vc.includes('isCellular: function()'), 'ViewController pushes __pbIosCellular to JS');
  assert.ok(escpr.includes('static func snmpPrinterStatus(ip: String)') && escpr.includes('out of paper') && escpr.includes('paper jam'), 'EscprLpdPrint checks RFC 2790/3805 SNMP printer status');
  assert.ok(escpr.includes('(b1 & 0x80) != 0') && escpr.includes('paper tray missing') && escpr.includes('(b1 & 0x04) != 0') && escpr.includes('paper tray empty'), 'SNMP byte 1 uses RFC 2790 bit 8 (0x80) inputTrayMissing and bit 13 (0x04) inputTrayEmpty');
  assert.ok(escpr.includes('Could not reach LPD print queue on \\(ip):\\(port)') && /Could not reach LPD print queue[^\n]*unreached: true/.test(escpr), 'LPD pre-data queue rejection allows Raw 9100 fallback');
  assert.ok(vc.includes('let enpcIps = PrinterProbe.discoverEpsonEnpc(timeout: 2.0)'), 'sendEscprPrint falls back to ENPC UDP 3289 re-find');
  assert.ok(vc.includes('try EscprNet.netRawStream(ip: host, port: rawPort') && /try EscprNet\.netLpdStream[\s\S]*?catch let f as EscprNet\.Failure where f\.unreached[\s\S]*?try EscprNet\.netRawStream/.test(vc), 'sendEscprPrint falls back LPD 515 -> Raw 9100 on unreached');
  assert.ok(vc.includes('PrinterProbe.snmpPrinterStatus(ip: activeHost)'), 'sendEscprPrint appends SNMP hardware faults on failure');
  assert.ok(vc.includes('name: "pbCheckPrinter"') && vc.includes('checkPrinter: function(ip)') && vc.includes('private func handleCheckPrinter(') && vc.includes('host.isEmpty ? PrinterProbe.PortResult()'), 'pbCheckPrinter health check bridge wired with empty-host fast path');

  // 3. Booth UI, guide & support KB anchor integrity
  assert.ok(html.includes('id="wifiReadyCheckBtn"') && html.includes('id="wifiReadyBox"'), 'Setup > Printer has Check Printer & QR Ready button and readout');
  assert.ok(html.includes('id="wdPlanBHelp"') && html.includes('192.168.223.10'), 'Setup > Printer includes Plan B Cellular Blank Router tip');
  assert.ok(/Plan B active \(Wi-Fi Direct \+ Cellular\)/.test(html) && /Epson blocks guests’ phones from opening Offline QR on DIRECT-/.test(html), 'Setup > Share warns on DIRECT- Wi-Fi and confirms Plan B');
  assert.ok(guide.includes('id="cellular"') && guide.includes('href="#cellular"') && guide.includes('192.168.223.10') && guide.includes('Find Wi-Fi printers'), 'iPad L8050 guide covers both Plan A and Plan B with jump link');
  const kbSectionLine = kb.match(/\/how-to-ipad-epson-l8050\/\s*Sections:\s*([^\n]+)/);
  assert.ok(kbSectionLine, 'support-kb.mjs lists iPad L8050 guide sections');
  for (const m of kbSectionLine[1].matchAll(/#([a-z0-9-]+)/gi)) {
    assert.ok(guide.includes('id="' + m[1] + '"'), 'guide contains anchor #' + m[1] + ' listed in support-kb.mjs');
  }
  for (const m of guide.matchAll(/href="#([a-z0-9-]+)"/gi)) {
    assert.ok(guide.includes('id="' + m[1] + '"'), 'guide internal link #' + m[1] + ' resolves to a real section id');
  }
});

test('Android Epson L8050 USB (1.2.115 = November 1.2.15): direct plain-bulk ESC/P-R dsnd (no CBT on L8050 or unreadable Device ID), no stale-read before the job, borderless as chosen', () => {
  const kt = readFileSync(join(ROOT, 'android', 'app', 'src', 'main', 'java', 'com', 'photobooth4u', 'booth', 'NetPrintBridge.kt'), 'utf8');
  assert.ok(/rawBulkOnly: Boolean = false/.test(kt) && /if \(rawBulkOnly\) \{[\s\S]*?usbLog\("transport: plain bulk \(direct ESC\/P-R\)"\)\s*usbRawStream\(id, drainStale = false\)/.test(kt), 'usbLoggedSend supports direct plain-bulk usbRawStream with logging, without the stale bulk-IN read');
  assert.ok(/printer status before the job: / .test(kt) && /\(Printer reports: \$st\. Bytes sent: \$bytes\.\)/.test(kt), 'usbLoggedSend records the printer status before the job and adds it to a failure message (no resend)');
  assert.ok(/fun usbRawStream\(id: String, drainStale: Boolean = true,/.test(kt) && /if \(drainStale && inn != null\)/.test(kt), 'usbRawStream keeps the stale-read for other printers only');
  assert.ok(/l8050Cfg != null ->\s*usbLoggedSend\(jobTag, d, id, rawBulkOnly = true\)/.test(kt), 'printEpsonL sends L8050 straight over plain bulk USB');
  assert.ok(/usbLoggedSend\(tag, usbDev \?: usbFind\(id\), id, rawBulkOnly = true\)/.test(kt), 'printEscpr USB L8050 path sends straight over plain bulk USB');
  assert.ok(/if \(EpsonLModels\.match\(d, usbIds\[d\.deviceName\]\) == "L8050"\)/.test(kt), 'usbSendEscprStream defensively bypasses GET_DEVICE_ID and CBT for L8050');
  assert.ok(/val d4 = !devId\.isNullOrBlank\(\) && Regex\(/.test(kt), 'usbSendEscprStream never defaults unreadable/blank Device ID to CBT');
  assert.ok(/qualityCode = qualityCode,\s*borderless = borderless,\s*l8050Geo = true,/.test(kt), 'l8050EscprConfig passes borderless as chosen (as in 1.2.15), not turned off on plain paper');
});

console.log(passed + ' passed' + (process.exitCode ? ', some FAILED' : ''));
