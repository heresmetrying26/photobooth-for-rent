// Sharper dye-sub prints (DNP, HiTi, Citizen, Mitsubishi...) from the laptop app.
// Run: node scripts/test-dye-sub-sheet-print.mjs      (no printer or browser needed; the pixel check runs on Windows only)
//
// Why: a DNP DP-QW410 client (laptop app, Windows driver) said the prints came out blurred while the phone copy was fine (2026-12-18).
// Measured: the page was shrunk from the big finished picture to 1200x1800, sent as JPEG, then Windows stretched it onto the driver's
// 1239x1845 sheet (a second soft resize), and nothing sharpened it for print (only Canon SELPHY and Photoman pages were).
// What changed, and what this proves:
//   1. dyeSubSheetPx: the booth draws the page straight onto the driver's own sheet pixels, only when the laptop app says it prints such a
//      page 1:1 (exactSheet) and the driver paper is known and 4x6-shaped. Otherwise nothing changes.
//   2. edgeAdjust: Print alignment (Scale / Horizontal / Vertical / Edges) puts the picture where Windows' stretch used to put it, within
//      one sheet pixel (Bongalow, HiTi P525, Scale 98 % + Vertical +1 mm: their prints must not move).
//   3. pbPrintOutputSharpen: dye-sub pages get a light print sharpen (0.25; Photoman 0.35, SELPHY as before), Instax / Epson / receipts do not.
//   4. printViaHelper: dye-sub pages go to the laptop as PNG (no JPEG step); a Print Station over Wi-Fi keeps JPEG.
//   5. The Windows print worker (and its one-shot fallback) prints a sheet-sized page pixel for pixel (check-dye-sub-1to1.ps1).
// What it CANNOT prove: what the client's DNP driver really reports (its sheet size and dpi), or how the print looks. That needs a real print.
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { assemble } from './assemble-booth.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
const test = (name, fn) => { try { fn(); passed++; console.log('PASS: ' + name); } catch (e) { console.error('FAIL: ' + name + '\n  ' + (e && e.stack || e)); process.exitCode = 1; } };

const html = assemble().html;
const between = (from, to) => {
  const a = html.indexOf(from), b = a < 0 ? -1 : html.indexOf(to, a);
  assert.ok(a >= 0 && b > a, 'found: ' + from.slice(0, 50));
  return html.slice(a, b);
};
const fnSrc = (src, head) => {
  const a = src.indexOf(head);
  assert.ok(a >= 0, 'found: ' + head);
  let i = src.indexOf('{', a), d = 0, j = i;
  for (; j < src.length; j++) { if (src[j] === '{') d++; else if (src[j] === '}') { d--; if (!d) break; } }
  return src.slice(a, j + 1);
};

// ---------- 1. Which pages are drawn on the driver's sheet pixels ----------
const sheetSrc = fnSrc(html, 'function dyeSubSheetPx(');
const dyeRe = between('const DYE_SUB_PRINTER_RE = ', '\n').trim();
const selphySrc = fnSrc(html, 'function isSelphyName(');
const keySrc = fnSrc(html, 'function paperCheckKey(');
const DNP = 'DP-QW410';
const dnpList = [
  { key: '(6x4)', name: '(6x4)', w: 104.9, h: 156.2, borderless: false },
  { key: '(6x4) x 2', name: '(6x4) x 2', w: 104.9, h: 156.2, borderless: false },
  { key: '(6x2)', name: '(6x2)', w: 52.6, h: 156.2, borderless: false },
  { key: '(5x7)', name: '(5x7)', w: 130.3, h: 181.6, borderless: false },
];
const P4x6 = { w: 101.6, h: 152.4 };
function sheetBox(o = {}) {
  const sb = {
    Math, String, Number, Array, Object,
    PRINT_DPI: 300,
    helperOn: o.helperOn !== false, lan: !!o.lan, station: !!o.station,
    paperChecks: o.paperChecks || {},
    explicit: o.explicit || '', twoUp: !!o.twoUp,
    window: {},
  };
  vm.createContext(sb);
  vm.runInContext([
    dyeRe,
    'function isDyeSubPrinter(name) { return DYE_SUB_PRINTER_RE.test(String(name || \'\')); }',
    selphySrc, keySrc,
    'function isInstaxPrinter(n) { return /instax/i.test(String(n || \'\')); }',
    'function lanStationActive() { return lan; }',
    'function useStation() { return station; }',
    'function stripTwoUp() { return twoUp; }',
    'function sizedPhoto() { return false; }',
    'function driverPaperFor() { return explicit; }',
    'function driverPaperForCutSheet() { return explicit; }',
    sheetSrc,
  ].join('\n'), sb);
  return sb;
}
const checked = (name, state, extra = {}) => ({
  [name + '|102x152|1up']: Object.assign({ state, name: state === 'ok' ? '(6x4)' : undefined, def: '(6x4)', paperList: dnpList, exactSheet: true }, extra),
});

test('DNP DP-QW410, 4x6 page matched to "(6x4)": drawn at 1239 x 1845, the driver sheet (413 x 615 hundredths of an inch at 300 dpi)', () => {
  const sb = sheetBox({ paperChecks: checked(DNP, 'ok') });
  const r = sb.dyeSubSheetPx(DNP, '4x6', P4x6, false, 1200, 1800);
  assert.deepEqual({ w: r.w, h: r.h, name: r.name }, { w: 1239, h: 1845, name: '(6x4)' });
});

test('a landscape page gets the sheet turned the same way (1845 x 1239)', () => {
  const sb = sheetBox({ paperChecks: checked(DNP, 'ok') });
  const r = sb.dyeSubSheetPx(DNP, '4x6', P4x6, false, 1800, 1200);
  assert.equal(r.w, 1845); assert.equal(r.h, 1239);
});

test('nothing changes without the laptop app\'s promise (exactSheet: older app, Mac, Print Helper, hot folder, direct USB)', () => {
  const sb = sheetBox({ paperChecks: checked(DNP, 'ok', { exactSheet: false }) });
  assert.equal(sb.dyeSubSheetPx(DNP, '4x6', P4x6, false, 1200, 1800), null);
});

test('nothing changes when the driver paper is not known yet, or none matched (the laptop then prints at true size)', () => {
  assert.equal(sheetBox({ paperChecks: {} }).dyeSubSheetPx(DNP, '4x6', P4x6, false, 1200, 1800), null, 'not checked');
  assert.equal(sheetBox({ paperChecks: checked(DNP, 'none') }).dyeSubSheetPx(DNP, '4x6', P4x6, false, 1200, 1800), null, 'no match');
  assert.equal(sheetBox({ paperChecks: checked(DNP, 'unknown') }).dyeSubSheetPx(DNP, '4x6', P4x6, false, 1200, 1800), null, 'unknown');
});

test('Driver paper size / slot: the picked paper (or Driver default) decides; a 2x6 or 5x7 paper does not', () => {
  const base = checked(DNP, 'ok');
  assert.equal(sheetBox({ paperChecks: base, explicit: 'driver' }).dyeSubSheetPx(DNP, '4x6', P4x6, false, 1200, 1800).w, 1239);
  assert.equal(sheetBox({ paperChecks: base, explicit: '(6x4) x 2' }).dyeSubSheetPx(DNP, '4x6', P4x6, false, 1200, 1800).name, '(6x4) x 2');
  assert.equal(sheetBox({ paperChecks: base, explicit: '(6x2)' }).dyeSubSheetPx(DNP, '4x6', P4x6, false, 1200, 1800), null, '2x6 split paper');
  assert.equal(sheetBox({ paperChecks: base, explicit: '(5x7)' }).dyeSubSheetPx(DNP, '4x6', P4x6, false, 1200, 1800), null, 'other size');
  assert.equal(sheetBox({ paperChecks: base, explicit: 'gone' }).dyeSubSheetPx(DNP, '4x6', P4x6, false, 1200, 1800), null, 'paper not in the list');
  const def2x6 = checked(DNP, 'ok', { def: '(6x2)' });
  assert.equal(sheetBox({ paperChecks: def2x6, explicit: 'driver' }).dyeSubSheetPx(DNP, '4x6', P4x6, false, 1200, 1800), null, 'driver default is 2x6');
});

test('two strips on a 4x6 sheet look up the 2-up check', () => {
  const pc = { [DNP + '|102x152|2up']: { state: 'ok', name: '(6x4) x 2', def: '(6x4)', paperList: dnpList, exactSheet: true } };
  assert.equal(sheetBox({ paperChecks: pc }).dyeSubSheetPx(DNP, '2x6', P4x6, true, 1200, 1800).name, '(6x4) x 2');
  assert.equal(sheetBox({ paperChecks: pc }).dyeSubSheetPx(DNP, '4x6', P4x6, false, 1200, 1800), null, '1-up print, only a 2-up check');
});

test('not for Canon SELPHY, Instax, Epson, receipts, the online Print Station, or with no laptop app', () => {
  const sel = 'Canon SELPHY CP1500', eps = 'EPSON L8050 Series', ins = 'instax mini Link 3';
  const pc = Object.assign({}, checked(sel, 'ok'), checked(eps, 'ok'), checked(ins, 'ok'), checked(DNP, 'ok'));
  assert.equal(sheetBox({ paperChecks: pc }).dyeSubSheetPx(sel, '4x6', P4x6, false, 1200, 1800), null, 'SELPHY');
  assert.equal(sheetBox({ paperChecks: pc }).dyeSubSheetPx(eps, '4x6', P4x6, false, 1200, 1800), null, 'Epson');
  assert.equal(sheetBox({ paperChecks: pc }).dyeSubSheetPx(ins, '4x6', P4x6, false, 1200, 1800), null, 'Instax');
  assert.equal(sheetBox({ paperChecks: pc }).dyeSubSheetPx(DNP, 'r', { w: 80, h: 200, receipt: true }, false, 1200, 1800), null, 'receipt');
  assert.equal(sheetBox({ paperChecks: pc, station: true }).dyeSubSheetPx(DNP, '4x6', P4x6, false, 1200, 1800), null, 'online station');
  assert.equal(sheetBox({ paperChecks: pc, helperOn: false }).dyeSubSheetPx(DNP, '4x6', P4x6, false, 1200, 1800), null, 'no helper');
  assert.equal(sheetBox({ paperChecks: pc, helperOn: false, lan: true }).dyeSubSheetPx(DNP, '4x6', P4x6, false, 1200, 1800).w, 1239, 'tablet through a Print Station laptop');
});

test('a driver sheet that is exactly the page (HiTi "4x6" at 101.6 x 152.4) changes nothing', () => {
  const pc = { 'HiTi P525L|102x152|1up': { state: 'ok', name: '6x4', def: '6x4', exactSheet: true, paperList: [{ key: '6x4', name: '6x4', w: 101.6, h: 152.4 }] } };
  assert.equal(sheetBox({ paperChecks: pc }).dyeSubSheetPx('HiTi P525L', '4x6', P4x6, false, 1200, 1800), null);
});

test('buildPrintCanvas: only at 300 dpi, never the fast poster page or a direct Wi-Fi printer; lays out in page units and resets the transform', () => {
  const b = fnSrc(html, 'function buildPrintCanvas(');
  assert.ok(b.includes('const sheetPx = (!useFastPoster && dpi === PRINT_DPI && !_wpDirect) ? dyeSubSheetPx(_hp2x6, key, sheetPaper, pair2x6 || doubleStripSheet, targetW, targetH) : null;'));
  assert.ok(b.includes('c.width = outW;') && b.includes('c.height = outH;'));
  assert.ok(b.includes('if (sheetPx) { c._pbLogical = { w: W, h: H };'));
  assert.ok(b.includes('if (sheetPx) ctx.setTransform(c.width / W, 0, 0, c.height / H, 0, 0);'));
  assert.ok(/if \(sheetPx\) \{\s*ctx\.setTransform\(1, 0, 0, 1, 0, 0\);/.test(b), 'transform reset before the page is used');
  const draws = b.slice(b.indexOf('ctx.imageSmoothingQuality = \'high\';'), b.indexOf('if (sheetPx) {\n'));
  assert.ok(!/c\.width|c\.height/.test(draws), 'every draw lays out in the page size (W x H), not the canvas size');
});

// ---------- 2. Print alignment lands where the Windows stretch used to put it ----------
const cleanSrc = between('const EDGE_MAX = 10, EDGE_MIN = -5;', 'function printTxt(');
const adjSrc = between('function edgeAdjust(c) {', 'function reapplyFiltersToShots() {');
function fakeCanvas() {
  const cv = { width: 0, height: 0, _ctx: null };
  cv.getContext = () => {
    if (cv._ctx) return cv._ctx;
    const ctx = { calls: [], fills: [] };
    ctx.fillRect = (...a) => ctx.fills.push(a);
    ctx.drawImage = (...a) => ctx.calls.push(a);
    for (const m of ['save', 'restore', 'setTransform']) ctx[m] = () => { };
    cv._ctx = ctx;
    return ctx;
  };
  return cv;
}
const make = (edges) => new Function('document', 'pbReleaseCanvas', 'printPrefs', 'printSize', 'isReceiptPaper', 'paperFor',
  cleanSrc + '\n' + adjSrc + '\n; return { cleanEdges, edgeAdjust };')(
  { createElement: () => fakeCanvas() }, () => { }, { edges }, '4x6', () => false, () => ({ w: 101.6, h: 152.4 }));
const mainDraw = (c) => c._ctx.calls.find(a => a.length === 5);
const oldPage = (w, h, turned) => { const c = fakeCanvas(); c.width = w; c.height = h; if (turned) c._pbTurned = true; c.getContext('2d'); return c; };
const sheetPage = (w, h, lw, lh, turned) => { const c = oldPage(w, h, turned); c._pbLogical = { w: lw, h: lh }; return c; };

const settings = [
  ['Bongalow: Scale 98 % + Vertical +1 mm', { s: 98, y: 1 }],
  ['Horizontal -1 mm', { x: -1 }],
  ['Vertical +3 mm', { y: 3 }],
  ['Scale 104 %', { s: 104 }],
  ['Edges top 1 / bottom 3 / left 1.5 / right 2', { t: 1, b: 3, l: 1.5, r: 2 }],
  ['Edges + Scale 97 % + move', { t: 0.5, r: 1, s: 97, x: 0.5, y: -0.5 }],
];
for (const [label, edges] of settings) {
  for (const [orient, pw, ph, sw, sh, turned] of [['portrait', 1200, 1800, 1239, 1845, false], ['landscape layout turned on the sheet', 1200, 1800, 1239, 1845, true], ['landscape sheet', 1800, 1200, 1845, 1239, false]]) {
    test('alignment stays put on the DNP sheet: ' + label + ' (' + orient + ')', () => {
      const a = make(edges), b = make(edges);
      const o = oldPage(pw, ph, turned), n = sheetPage(sw, sh, pw, ph, turned);
      a.edgeAdjust(o); b.edgeAdjust(n);
      const mo = mainDraw(o), mn = mainDraw(n);
      assert.ok(mo && mn, 'both pages redrawn');
      const kx = sw / pw, ky = sh / ph;
      // Where Windows put the old page's picture on the sheet, and where the new page puts it: within one sheet pixel (0.085 mm).
      const want = [mo[1] * kx, mo[2] * ky, mo[3] * kx, mo[4] * ky];
      const got = mn.slice(1);
      for (let i = 0; i < 4; i++) assert.ok(Math.abs(got[i] - want[i]) <= 1.01, label + ' [' + i + ']: ' + got[i] + ' vs ' + want[i].toFixed(2));
    });
  }
}

test('without the sheet hint edgeAdjust is unchanged (same numbers as before)', () => {
  const src = adjSrc;
  assert.ok(src.includes('var ppmX = lg ? ppm * w / lg.w : ppm, ppmY = lg ? ppm * h / lg.h : ppm;'));
  const a = make({ s: 98, y: 1 }); const c = oldPage(1200, 1800); a.edgeAdjust(c);
  const ppm = 1800 / 152.4, m = mainDraw(c);
  assert.equal(m[2], Math.round((1800 - 1800 * 0.98) / 2 + ppm));
});

// ---------- 3. Print sharpening for dye-sub pages ----------
const pqSrc = readFileSync(join(ROOT, 'protected', 'src', 'camera', 'photo-quality.js'), 'utf8');
const sharpSrc = fnSrc(pqSrc, 'function pbSharpenPage(');
const targetSrc = fnSrc(html, 'function activePrintTargetName(');
const outSrc = fnSrc(html, 'function pbPrintOutputSharpen(');
function runSharpen(printer, { pm = false, size = '4x6', pre = false } = {}) {
  let amt = null;
  const w = 960, h = 960, data = new Uint8ClampedArray(w * h * 4).fill(128);
  const c = { width: w, height: h, getContext: () => ({ getImageData: () => ({ data }), putImageData: () => { } }) };
  if (pre) c._pbSharp = true;
  const sb = {
    Math, String, Number, Float32Array, Uint8ClampedArray, window: {},
    printSize: size, isPhotomanSave: () => pm, isReceiptPaper: (k) => /receipt/i.test(String(k || '')),
    printerFor: () => printer, forcedPrinterName: () => '', tabletPrinterName: () => '',
  };
  vm.createContext(sb);
  vm.runInContext([dyeRe, 'function isDyeSubPrinter(name) { return DYE_SUB_PRINTER_RE.test(String(name || \'\')); }',
    'function isInstaxPrinter(n) { return /instax/i.test(String(n || \'\')); }', selphySrc, sharpSrc, targetSrc, outSrc].join('\n'), sb);
  const real = sb.pbSharpenPage;
  sb.pbSharpenPage = (d, ww, hh, a) => { amt = a; return real(d, ww, hh, a); };
  vm.runInContext('pbSharpenPage = this.pbSharpenPage;', sb);
  sb.pbPrintOutputSharpen(c);
  return { amt, sharp: !!c._pbSharp };
}
test('dye-sub pages get a light print sharpen: DNP / HiTi / Citizen / Mitsubishi 0.25, Photoman 0.35 as before, SELPHY 0.38 / 0.45 as before', () => {
  for (const p of ['DP-QW410', 'DNP DS-RX1', 'HiTi P525L', 'Citizen CX-02', 'Mitsubishi CP-D80DW', 'DS620']) assert.equal(runSharpen(p).amt, 0.25, p);
  assert.equal(runSharpen('DP-QW410', { pm: true }).amt, 0.35);
  assert.equal(runSharpen('EPSON L8050 Series', { pm: true }).amt, 0.35, 'Photoman on any printer, as before');
  assert.equal(runSharpen('Canon SELPHY CP1500').amt, 0.38);
  assert.equal(runSharpen('Canon SELPHY CP1500', { pm: true }).amt, 0.45);
});
test('not sharpened: Epson / Canon inkjet, Instax, receipts, or a page a camera profile already sharpened', () => {
  for (const p of ['EPSON L8050 Series', 'Canon G570 series', 'instax mini Link 3']) assert.equal(runSharpen(p).amt, null, p);
  assert.equal(runSharpen('DP-QW410', { size: 'receipt80' }).amt, null);
  assert.equal(runSharpen('DP-QW410', { pre: true }).amt, null);
});

// ---------- 4. PNG to the laptop ----------
test('dye-sub pages go to the laptop as PNG; a Print Station over Wi-Fi and Instax keep their own encoding', () => {
  const p = fnSrc(html, 'async function printViaHelper(');
  assert.ok(p.includes('const dyeSubLossless = !lanStationActive() && !paper.receipt && !isInstaxPrinter(name) && isDyeSubPrinter(name);'));
  assert.ok(p.includes("(paper.receipt || selphyLossless || dyeSubLossless) ? c.toDataURL('image/png')"));
  assert.ok(p.includes("(c && c._pbJpeg) ? c.toDataURL('image/jpeg', lanJpegQ)"), 'the fast poster page stays JPEG');
});

// ---------- 5. Laptop app ----------
const helperSrc = readFileSync(join(ROOT, 'desktop', 'lib', 'helper.mjs'), 'utf8');
const workerSrc = readFileSync(join(ROOT, 'desktop', 'lib', 'winprint-worker.mjs'), 'utf8');
test('/paper says exactSheet only on Windows, for a dye-sub queue that is not a SELPHY', () => {
  assert.ok(helperSrc.includes('const exactSheet = IS_WIN && DYE_SUB.test(name) && !IS_SELPHY.test(name);'));
  assert.ok(helperSrc.includes('...(exactSheet ? { exactSheet: true } : {}) });'));
  assert.equal((helperSrc.match(/exactSheet: true/g) || []).length, 1, 'only the Windows printer-queue answer, not hot folder / direct USB');
});
for (const [label, src] of [['print worker', workerSrc], ['one-shot fallback (helper.mjs)', helperSrc]]) {
  test(label + ': the pixel-for-pixel step sits in the full-bleed branch, before the stretch', () => {
    const one = src.indexOf('} elseif ($DyeSub -and -not $Selphy -and $aw -le 0 -and $edgeScale -ge 1 -and $e.Graphics.DpiX -gt 0');
    const fb = src.lastIndexOf('if ($fullBleed) {', one);
    const stretch = src.indexOf('} elseif ($aw -le 0 -and [Math]::Abs(($page.Width / $page.Height) / ($img.Width / $img.Height) - 1) -le 0.04) {', one);
    assert.ok(one > 0 && fb > 0 && stretch > one, 'order: fullBleed > L8050 > 1:1 > stretch');
    const body = src.slice(one, stretch);
    assert.ok(body.includes('InterpolationMode]::NearestNeighbor') && body.includes('PixelOffsetMode]::Half'));
    assert.ok(body.includes('dye-sub page printed pixel for pixel'));
  });
}
test('Windows: the real PowerShell step prints a sheet-sized page pixel for pixel (worker + fallback)', () => {
  if (process.platform !== 'win32') { console.log('  (skipped: Windows only)'); return; }
  for (const f of [join(ROOT, 'desktop', 'lib', 'winprint-worker.mjs'), join(ROOT, 'desktop', 'lib', 'helper.mjs')]) {
    const r = spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(ROOT, 'scripts', 'check-dye-sub-1to1.ps1'), '-Source', f], { encoding: 'utf8', timeout: 180000 });
    const out = (r.stdout || '') + (r.stderr || '');
    assert.ok(r.status === 0 && /ALL OK/.test(out), f + '\n' + out);
  }
});

console.log(process.exitCode ? '\nSOME CHECKS FAILED' : '\nOK: ' + passed + ' checks passed');
