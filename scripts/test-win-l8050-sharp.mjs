// Windows laptop app, Epson L8050 through its Windows driver queue (2026-12-20): the 4x6 page is built at 600 dpi (not 300),
// goes to the helper as lossless PNG and gets a light sharpen. Reads the booth source and runs the decision function.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const src = readFileSync(new URL('../protected/src/booth.src.html', import.meta.url), 'utf8');
const gen = readFileSync(new URL('../protected/booth.html', import.meta.url), 'utf8');

const m = /function winL8050DpiFor\(paper, printerName\) \{[\s\S]*?\n      \}\n/.exec(src);
assert.ok(m, 'winL8050DpiFor is in booth.src.html');
const run = (ctx) => vm.runInNewContext(m[0] + '\nwinL8050DpiFor(paper, name)', Object.assign({
  DESKTOP: true, navigator: { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Electron' },
  isEpsonL8050: (p) => /(?:^|[^A-Za-z0-9])L8050(?![0-9])/i.test(String((p && p.name) || '')),
  lanStationActive: () => false,
}, ctx));
const p4x6 = { w: 101.6, h: 152.4 };

assert.equal(run({ paper: p4x6, name: 'EPSON L8050 Series' }), 600, 'Windows app, L8050 driver queue, 4x6: 600 dpi');
assert.equal(run({ paper: { w: 152.4, h: 101.6 }, name: 'EPSON L8050 Series' }), 600, 'landscape 4x6 too');
assert.equal(run({ paper: p4x6, name: 'EPSON L3210 Series' }), 0, 'other printers unchanged');
assert.equal(run({ paper: p4x6, name: 'DNP DP-QW410' }), 0, 'dye-sub unchanged');
assert.equal(run({ paper: { w: 127, h: 177.8 }, name: 'EPSON L8050 Series' }), 0, '5x7 unchanged');
assert.equal(run({ paper: { w: 80, h: 200, receipt: true }, name: 'EPSON L8050 Series' }), 0, 'receipt unchanged');
assert.equal(run({ paper: p4x6, name: '' }), 0, 'no printer name');
assert.equal(run({ paper: p4x6, name: 'EPSON L8050 Series', DESKTOP: false }), 0, 'website / tablets unchanged');
assert.equal(run({ paper: p4x6, name: 'EPSON L8050 Series', navigator: { userAgent: 'Macintosh; Intel Mac OS X' } }), 0, 'Mac unchanged');
assert.equal(run({ paper: p4x6, name: 'EPSON L8050 Series', lanStationActive: () => true }), 0, 'Print Station over Wi-Fi unchanged');

assert.ok(/winL8050Dpi = \(!useFastPoster && !_wpDirect && typeof winL8050DpiFor === 'function'\) \? winL8050DpiFor\(sheetPaper, _hp2x6\) : 0/.test(src), 'only the driver-queue path (not a direct USB / Wi-Fi printer)');
assert.ok(/winL8050Dpi \|\| canonDpiFor\(sheetPaper\) \|\| l8050DpiFor\(sheetPaper\) \|\| l3210DpiFor\(sheetPaper\) \|\| PRINT_DPI/.test(src), 'the existing dpi chain is untouched');
assert.ok(/\(c && c\._pbWinL8050\) \? c\.toDataURL\('image\/png'\) : \(\(paper\.receipt \|\| selphyLossless \|\| dyeSubLossless\) \? c\.toDataURL\('image\/png'\)/.test(src), 'sent as PNG');
assert.ok(/var isWinL8050 = !!c\._pbWinL8050 \|\| /.test(src) && /isDyeSub \? 0\.25 : 0\.3/.test(src), 'light sharpen: dye-sub stays 0.25, L8050 0.3');
for (const k of ['winL8050DpiFor', '_pbWinL8050']) assert.ok(gen.includes(k), k + ' is in the generated protected/booth.html (run npm run build)');
// Gallery / Photoman reprints (buildPlainPrint, 2026-12-25): same 600 dpi page as a live print, only for the L8050 driver queue.
const grab = (text, name) => { const i = text.indexOf('function ' + name + '('), ind = text.slice(text.lastIndexOf('\n', i) + 1, i), e = text.indexOf('\n' + ind + '}', i); assert.ok(i > 0 && e > i, name); return text.slice(i, e + ind.length + 2); };
const reprint = (scopedPrinterName, paper) => {
  const canvas = () => ({ width: 0, height: 0, getContext: () => new Proxy({}, { get: () => () => {}, set: () => true }) });
  return vm.runInNewContext(m[0] + grab(src, 'buildPlainPrint') + '\nbuildPlainPrint("4x6", { width: 3000, height: 4500 })', {
    DESKTOP: true, navigator: { userAgent: 'Windows NT 10.0' }, lanStationActive: () => false, scopedPrinterName, PRINT_DPI: 300, RECEIPT_W: 576, printPrefs: {}, plainResult: null,
    isEpsonL8050: (p) => /L8050/.test(p.name), paperFor: () => paper || p4x6, canonDpiFor: () => 0, l8050DpiFor: () => 0, l3210DpiFor: () => 0, drawFitted: () => {}, pbReleaseCanvas: () => {},
    document: { createElement: canvas }
  });
};
let r = reprint('EPSON L8050 Series');
assert.deepEqual([r.width, r.height, r._pbDpi, r._pbWinL8050], [2400, 3600, 600, true], 'L8050 reprint: 600 dpi');
for (const [name, paper] of [['EPSON L3210 Series'], ['DNP DP-QW410'], [''], ['EPSON L8050 Series', { w: 127, h: 177.8 }]]) {
  r = reprint(name, paper); assert.deepEqual([r._pbDpi, r._pbWinL8050], [300, false], 'unchanged: ' + (name || 'no queue') + (paper ? ' 5x7' : ''));
}

// pbSharpenPage600: stronger than the old sharpen on detail the eye sees, no wide outline, flat areas and faint grain untouched.
const pq = readFileSync(new URL('../protected/src/camera/photo-quality.js', import.meta.url), 'utf8');
const S = vm.runInNewContext(/const PRINT600_AMT[^\n]*/.exec(pq)[0] + '\n' + grab(pq, 'pbSharpenPage') + '\n' + grab(pq, 'pbSharpenPage600') + '\n({ a: pbSharpenPage, b: pbSharpenPage600, amt: PRINT600_AMT, max: PRINT600_MAX })', { Uint8ClampedArray, Uint8Array, Uint16Array });
const W = 240, H = 24;
const page = (f) => { const d = new Uint8ClampedArray(W * H * 4); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const o = (y * W + x) * 4; d[o] = d[o + 1] = d[o + 2] = f(x, y); d[o + 3] = 255; } return d; };
const row = (d) => Array.from({ length: W - 20 }, (_, x) => d[(12 * W + x + 10) * 4]);
const swing = (d) => { const v = row(d); return Math.max(...v) - Math.min(...v); };
const wave = () => page((x) => 128 + 50 * Math.sin(2 * Math.PI * x / 6));           // 4 line pairs per mm on a 600 dpi page
const before = swing(wave()); const o1 = wave(); S.a(o1, W, H, 0.3); const n1 = wave(); S.b(n1, W, H, S.amt);
assert.ok(swing(o1) / before < 1.17 && swing(n1) / before > 1.25 && swing(n1) / before < 1.6, 'fine detail: old ' + swing(o1) / before + ', new ' + swing(n1) / before);
const edge = page((x) => x < 120 ? 60 : 200); S.b(edge, W, H, S.amt); const ev = row(edge);
assert.ok(Math.max(...ev) <= 200 + S.max + 1 && Math.min(...ev) >= 60 - S.max - 1, 'edge outline is limited');
assert.ok(ev.slice(0, 106).every((v) => v === 60) && ev.slice(114).every((v) => v === 200), 'an edge only changes 2 pixels each side');
const faint = page((x, y) => 180 + ((x + y) % 2)); const f0 = Buffer.from(faint); S.b(faint, W, H, S.amt); assert.ok(f0.equals(Buffer.from(faint)), 'faint grain and flat areas untouched');
assert.ok(/if \(c\._pbWinL8050\) pbSharpenPage600/.test(pq) && /if \(c\._pbWinL8050 && typeof pbSharpenPage600/.test(src), 'both print sharpens use it for the Windows L8050 page only');
assert.ok(gen.includes('pbSharpenPage600'), 'generated page is up to date');

// Print sharpness (Soft / Normal / Extra, per printer): Normal is what every printer got before the choice existed.
const amt = (choice, base) => vm.runInNewContext(grab(src, 'cleanPrintSharp') + grab(src, 'printSharpAmount') + '\nprintSharpAmount(base)', { printPrefs: { printSharp: choice }, base });
for (const base of [0, 0.25, 0.38, S.amt]) {
  assert.equal(amt('normal', base), base); assert.equal(amt(undefined, base), base, 'a setup saved before the choice: unchanged');
  assert.ok(amt('soft', base) <= base && amt('extra', base) > base, 'soft / extra around ' + base);
}
const sheet = (choice, printer, dpi) => {
  const used = []; const c = { width: 2400, height: 3600, _pbDpi: dpi, _pbWinL8050: dpi === 600, getContext: () => ({ getImageData: () => ({ data: [] }), putImageData: () => {} }) };
  vm.runInNewContext(grab(src, 'cleanPrintSharp') + grab(src, 'printSharpAmount') + grab(src, 'pbPrintOutputSharpen') + '\npbPrintOutputSharpen(c)', {
    c, printPrefs: { printSharp: choice }, printSize: '4x6', isReceiptPaper: () => false, activePrintTargetName: () => printer, isSelphyName: () => false, isDyeSubPrinter: (n) => /DNP/.test(n), window: {},
    PRINT600_AMT: S.amt, pbSharpenPage: (d, w, h, a) => used.push(['300', a]), pbSharpenPage600: (d, w, h, a) => used.push(['600', a])
  });
  return JSON.stringify(used);
};
assert.equal(sheet('normal', 'EPSON L8050 Series', 600), '[["600",0.45]]'); assert.equal(sheet('extra', 'EPSON L8050 Series', 600), JSON.stringify([['600', S.amt * 1.7]]));
assert.equal(sheet('normal', 'DNP DP-QW410', 300), '[["300",0.25]]'); assert.equal(sheet('normal', 'EPSON L3210 Series', 300), '[]', 'a printer without print sharpening stays without it');
assert.equal(sheet('soft', 'EPSON L3210 Series', 300), '[]'); assert.equal(sheet('extra', 'EPSON L3210 Series', 300), '[["300",0.4]]');
for (const f of ['optsOfPrinter', 'cleanPrintPrefs', 'savePrintOptsForPrinter', 'loadPrintOptsForPrinter', 'printerDiffersFromP1']) assert.ok(grab(src, f).includes('printSharp'), f + ' keeps the choice');
console.log('PASS: Windows L8050 live prints and reprints at 600 dpi, PNG, 600 dpi sharpen; other printers and platforms unchanged');
