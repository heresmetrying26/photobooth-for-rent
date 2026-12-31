// "Sharpen before printing" (Off / Low / Medium / High, printer/print-sharpen.js). Run: node scripts/test-sharpen-before-printing.mjs
// Off changes nothing. On, every photo printer's page is sharpened, once, by about the same amount on paper at 300, 360, 600 and 720 dpi,
// with flat areas, faint grain and lettering left clean. The setting is kept per printer.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const read = (p) => readFileSync(new URL('../protected/' + p, import.meta.url), 'utf8');
const src = read('src/booth.src.html'), pq = read('src/camera/photo-quality.js'), part = read('src/printer/print-sharpen.js');
const grab = (text, name) => { const i = text.indexOf('function ' + name + '('), ind = text.slice(text.lastIndexOf('\n', i) + 1, i), e = text.indexOf('\n' + ind + '}', i); assert.ok(i > 0 && e > i, name); return text.slice(i, e + ind.length + 2); };

// A canvas that keeps real pixels (getImageData / putImageData with the dirty rectangle).
function canvas(w, h, fill, extra) {
  const px = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = (y * w + x) * 4, v = fill(x, y); for (let k = 0; k < 3; k++) px[o + k] = Array.isArray(v) ? v[k] : v; px[o + 3] = 255; }
  const c = Object.assign({ width: w, height: h, px, reads: 0 }, extra);
  c.getContext = () => ({
    getImageData: (x, y, ww, hh) => { assert.ok(x === 0 && ww === w && y >= 0 && y + hh <= h); c.reads = Math.max(c.reads, hh); return { data: px.slice(y * w * 4, (y + hh) * w * 4), width: ww, height: hh }; },
    putImageData: (id, dx, dy, x = 0, y = 0, ww = id.width, hh = id.height) => { for (let r = y; r < y + hh; r++) px.set(id.data.subarray(r * id.width * 4, r * id.width * 4 + ww * 4), (dy + r) * w * 4); }
  });
  return c;
}
function booth({ level = 'off', printer = 'Canon G570 series', size = '4x6', sharp = 'normal', shots = [] } = {}) {
  const box = {
    Uint8ClampedArray, Uint8Array, Uint16Array, Math, Object, Array, Number, String, window: {}, console, Error,
    printPrefs: { printSharp: sharp, sharpLevel: level }, printSize: size, colorAdj: {}, hasColorAdj: () => false, edgeAdjust: () => { }, shotCanvases: shots,
    isReceiptPaper: (k) => /receipt/.test(k), paperFor: () => ({ w: 101.6, h: 152.4 }), activePrintTargetName: () => printer, isInstaxPrinter: (n) => /instax/i.test(n),
    isSelphyName: (n) => /selphy/i.test(n), isDyeSubPrinter: (n) => /DNP|HiTi/.test(n), CAM_Q: { nikon: { cleanMode: () => 'auto', tune: { page: [0.35, 0.5] } } }
  };
  vm.createContext(box);
  vm.runInContext(/const PRINT600_AMT[^\n]*/.exec(pq)[0] + '\n' + ['pbSharpenPage', 'pbSharpenPage600', 'camQPrintSharpen'].map((f) => grab(pq, f)).join('\n') + '\n' +
    ['cleanPrintSharp', 'printSharpAmount', 'pbPrintOutputSharpen', 'printAdjust'].map((f) => grab(src, f)).join('\n') + '\n' + part, box);
  return box;
}
let n = 0; const ok = (v, m) => { assert.ok(v, m); n++; };

// ---- How strong it is on paper: contrast gained by detail of 2.5 line pairs a mm ----
const S = booth(), gain = (level, dpi) => {
  const w = 700, h = 40, per = dpi / 25.4 / 2.5, c = canvas(w, h, (x) => 128 + 22 * Math.sin(2 * Math.PI * x / per));
  const amp = () => { let s = 0, q = 0, m = 0; for (let x = 20; x < w - 20; x++) { const v = c.px[(20 * w + x) * 4] - 128; s += v * Math.sin(2 * Math.PI * x / per); q += v * Math.cos(2 * Math.PI * x / per); m++; } return 2 * Math.hypot(s, q) / m; };
  const a = amp(); S.pbSharpenCanvas(c, S.pbSharpSpec(level, dpi)); return amp() / a;
};
const G = {}; for (const l of ['low', 'medium', 'high']) G[l] = [300, 360, 600, 720].map((d) => gain(l, d));
console.log('contrast of fine detail at 300 / 360 / 600 / 720 dpi:', Object.keys(G).map((l) => l + ' ' + G[l].map((v) => '+' + Math.round((v - 1) * 100) + '%').join(' ')).join('  |  '));
for (const l of ['low', 'medium', 'high']) ok((Math.max(...G[l]) - 1) / (Math.min(...G[l]) - 1) < 1.25, l + ': about the same at every resolution');
for (let i = 0; i < 4; i++) ok(G.low[i] > 1.1 && G.medium[i] > G.low[i] + 0.1 && G.high[i] > G.medium[i] + 0.12, 'each step clearly stronger than the last');
assert.equal(S.pbSharpSpec('off', 300), null); for (const bad of [undefined, null, 'max', 1]) assert.equal(S.cleanSharpLevel(bad), 'off'); n++;

// ---- Clean where it should be ----
{ const flat = canvas(200, 120, () => [201, 164, 140]), was = flat.px.slice(); S.pbSharpenCanvas(flat, S.pbSharpSpec('high', 300)); ok(Buffer.from(flat.px).equals(Buffer.from(was)), 'a flat area is untouched');
  let r = 5; const grain = canvas(200, 120, () => { r = (r * 1103515245 + 12345) % 2147483648; return 128 + (r % 3) - 1; }), g0 = grain.px.slice(); S.pbSharpenCanvas(grain, S.pbSharpSpec('medium', 300)); ok(Buffer.from(grain.px).equals(Buffer.from(g0)), 'faint grain is untouched');
  for (const [l, max] of [['low', 20], ['medium', 28], ['high', 38]]) { const e = canvas(200, 60, (x) => x < 100 ? 90 : 160); S.pbSharpenCanvas(e, S.pbSharpSpec(l, 600)); const row = e.px.filter((v, i) => i % 4 === 0); ok(Math.max(...row) <= 160 + max && Math.min(...row) >= 90 - max && Math.max(...row) > 162, l + ': an edge gets crisper, with a limit'); }
  const col = canvas(80, 60, (x) => x < 40 ? [120, 60, 50] : [160, 100, 90]); S.pbSharpenCanvas(col, S.pbSharpSpec('high', 300)); let same = true; for (let i = 0; i < col.px.length; i += 4) if (Math.abs((col.px[i] - col.px[i + 1]) - 60) > 1) same = false; ok(same, 'no coloured edges'); }

// ---- In bands: the same picture as in one go, on any size ----
{ let r = 9; const f = () => { r = (r * 1103515245 + 12345) % 2147483648; return 60 + r % 140; };
  for (const [w, h, dpi, band] of [[90, 100, 300, 17], [90, 211, 720, 20], [60, 64, 600, 64], [60, 65, 600, 64], [50, 9, 300, 480]]) {
    r = 9; const a = canvas(w, h, f), s = S.pbSharpSpec('high', dpi), whole = a.px.slice(); S.pbSharpenRows(whole, w, h, s); S.pbSharpenCanvas(a, s, band); ok(Buffer.from(a.px).equals(Buffer.from(whole)), w + 'x' + h + ' in bands of ' + band);
  }
  const big = canvas(40, 3000, f); S.pbSharpenCanvas(big, S.pbSharpSpec('low', 300)); ok(big.reads < 500, 'a big page is never copied whole'); }

// ---- What reaches the printer ----
const photo = (x, y) => 110 + 60 * Math.sin(x / 2.1) + 30 * Math.sin(y / 3.3);
const page = (o, extra) => { const b = booth(o), c = canvas(1200, 1800, photo, { _pbDpi: 300, ...extra }); b.printAdjust(c); return c; };
const raw = Buffer.from(canvas(1200, 1800, photo).px), changed = (c) => !Buffer.from(c.px).equals(raw), eq = (a, b) => Buffer.from(a.px).equals(Buffer.from(b.px));
ok(!changed(page({})), 'Off on an inkjet: nothing, as before');
ok(eq(page({ printer: 'DNP DS-RX1' }), (() => { const b = booth({ printer: 'DNP DS-RX1' }), c = canvas(1200, 1800, photo, { _pbDpi: 300 }); b.pbPrintOutputSharpen(c); return c; })()), 'Off on a DNP: its own light sharpening, as before');
const med = page({ level: 'medium' });
ok(changed(med), 'Medium really sharpens an inkjet page');
for (const printer of ['EPSON L3210 Series', 'Epson L8050', 'DNP DS-RX1', 'HiTi P525L', 'Canon SELPHY CP1500', '']) ok(eq(page({ level: 'medium', printer }), med), 'the same on ' + (printer || 'a printer with no name') + ', and never on top of the automatic one');
ok(eq(page({ level: 'medium', shots: [{ _cq: 'nikon' }] }), med), 'a DSLR photo is not sharpened twice'); ok(eq(page({ level: 'medium', sharp: 'extra' }), med), 'Print sharpness is not added');
ok(!changed(page({ level: 'high', size: 'receipt80' })) && !changed(page({ level: 'high', printer: 'instax mini Link 3' })), 'receipts and Instax are left alone');
{ const b = booth({ level: 'medium' }), c = canvas(1200, 1800, photo, { _pbDpi: 300 }); b.printAdjust(c); const once = c.px.slice(); b.printAdjust(c); ok(Buffer.from(c.px).equals(Buffer.from(once)), 'a page is sharpened once'); }
{ const c = canvas(1200, 1800, photo), b = booth({ level: 'medium' }); assert.equal(Math.round(b.pbPageDpiOf(c)), 300); b.printAdjust(c); ok(eq(c, med), 'a page with no noted resolution (stickers, Rush ID) is worked out from the paper'); }

// ---- Kept per printer, and in the generated page ----
for (const f of ['optsOfPrinter', 'cleanPrintPrefs', 'savePrintOptsForPrinter', 'loadPrintOptsForPrinter', 'printerDiffersFromP1']) ok(grab(src, f).includes('sharpLevel'), f + ' keeps the choice');
const gen = read('booth.html'); for (const k of ['id="sharpLevelRow"', 'id="btnSharpTest"', 'function pbSharpenCanvas(', 'function runSharpTest(']) ok(gen.includes(k), k + ' is in the generated page (run npm run build)');
console.log('OK: sharpen before printing (' + n + ' checks)');
