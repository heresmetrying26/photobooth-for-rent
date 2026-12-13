// Behaviour tests for "the blue side border is missing on the inner edge of 2-strip prints" (DNP DS-RX1, 2-inch cut, custom frame).
// Run: node scripts/test-dye-sub-cut-balance.mjs      (no printer or browser needed)
//
// Why: a client's custom frame (white ticket on a navy card) printed on a DNP DS-RX1 with the 2-inch cut came out with the navy border on the
// OUTER edge of each strip only; on the edge that meets the other strip it was almost gone. The cutter takes a sliver from the middle of the
// sheet, and that sliver was the border of both strips. The booth now draws each strip a little narrower (DYE_SUB_CUT_LOSS_MM per strip), away
// from the middle, and fills the band the cutter removes with the strip's own edge pixels, so what is left after the cut is the whole design.
// What this proves: the real helper code of the page, run against stand-in canvases: which printers count as cutting the sheet themselves, when
// a strip's side edges count as coloured, where each strip and the cut band are drawn, and that nothing changes for a white-edged strip.
// What it CANNOT prove: the size of the cutter's sliver on the client's printer. DNP's user guide has no 2-inch cut figures; the 1.5 mm is an
// estimate from two photos of the print (a strip and the sheet). A real print on the DS-RX1 is still needed.
import { strict as assert } from 'node:assert';
import { assemble } from './assemble-booth.mjs';

let passed = 0;
const test = (name, fn) => { try { fn(); passed++; console.log('PASS: ' + name); } catch (e) { console.error('FAIL: ' + name + '\n  ' + (e && e.stack || e)); process.exitCode = 1; } };

const html = assemble().html;
const between = (from, to, start = 0) => {
  const a = html.indexOf(from, start), b = a < 0 ? -1 : html.indexOf(to, a);
  assert.ok(a >= 0 && b > a, 'found: ' + from.slice(0, 50));
  return html.slice(a, b);
};

// ---- the real code ----
const dyeRe = between('const DYE_SUB_PRINTER_RE', 'const DRIVER_PAPER_KEY');
const selphySrc = html.match(/function isSelphyName\(s\)[^\n]*/)[0];
const helperSrc = between('var DYE_SUB_CUT_LOSS_MM', '// A Canon G-series printer on the Android app');

// ---- stand-in canvases: a 2D context that records drawImage calls and keeps a tiny pixel buffer for getImageData ----
function fakeCanvas() {
  const cv = { width: 0, height: 0, _ctx: null };
  cv.getContext = () => {
    if (cv._ctx) return cv._ctx;
    const ctx = { calls: [], data: null, fill: [255, 255, 255] };
    const ensure = () => { if (!ctx.data || ctx.data.length !== cv.width * cv.height * 4) ctx.data = new Uint8ClampedArray(cv.width * cv.height * 4); };
    ctx.fillRect = () => { ensure(); for (let i = 0; i < ctx.data.length; i += 4) { ctx.data[i] = ctx.data[i + 1] = ctx.data[i + 2] = 255; ctx.data[i + 3] = 255; } };
    ctx.drawImage = (...a) => {
      ctx.calls.push(a);
      if (a.length === 9 && a[0] && a[0].edge) {                      // a strip's side slice drawn into the small probe canvas
        ensure();
        const col = a[1] === 0 ? a[0].edge.left : a[0].edge.right, [dx, dy, dw, dh] = a.slice(5);
        for (let y = dy; y < dy + dh; y++) for (let x = dx; x < dx + dw; x++) { const i = (y * cv.width + x) * 4; ctx.data[i] = col[0]; ctx.data[i + 1] = col[1]; ctx.data[i + 2] = col[2]; ctx.data[i + 3] = 255; }
      }
    };
    ctx.getImageData = () => { ensure(); return { data: ctx.data }; };
    for (const m of ['save', 'restore', 'beginPath', 'rect', 'clip']) ctx[m] = () => { };
    cv._ctx = ctx;
    return ctx;
  };
  return cv;
}
const doc = { createElement: () => fakeCanvas() };
const logged = [];                                           // what the page writes to its support log (window.pbDiag)
const fakeWindow = { pbDiag: (tag, msg, data) => logged.push([tag, msg, data]) };
let fakeNow = 1000000;
const fakeDate = { now: () => fakeNow };
const code = new Function('document', 'pbReleaseCanvas', 'window', 'Date', dyeRe + '\n' + selphySrc + '\n' + helperSrc +
  '\n; return { DYE_SUB_CUT_LOSS_MM, printerCutsStripSheet, stripSidesHaveColour, drawStretched, drawTwoUpStripsAroundCut, cutAllowanceNote, logCutAllowance };')(doc, () => { }, fakeWindow, fakeDate);

const NAVY = [20, 28, 70], WHITE = [255, 255, 255];
const strip = (w, h, edge) => Object.assign(fakeCanvas(), { width: w, height: h, edge });
const target = () => { const c = fakeCanvas(); c.width = 1200; c.height = 1800; return c.getContext(); };

test('the cut allowance is a small, hardcoded number (1.5 mm)', () => {
  assert.equal(code.DYE_SUB_CUT_LOSS_MM, 1.5);
});

test('printers that cut the sheet themselves: DNP DS-RX1, DS620, HiTi, Mitsubishi; not SELPHY, not inkjet', () => {
  const y = n => assert.equal(code.printerCutsStripSheet(n, null), true, n);
  const no = n => assert.equal(code.printerCutsStripSheet(n, null), false, n);
  ['DNP DS-RX1', 'DS-RX1', 'DP-DS620', 'DNP DS-RX1HS (Copy 1)', 'HiTi P525L', 'Mitsubishi CP-D70DW'].forEach(y);
  ['Canon SELPHY CP1500', 'SELPHY CP1300', 'EPSON L8050 Series', 'Canon G1010', '', undefined].forEach(no);
  assert.equal(code.printerCutsStripSheet('', { name: 'DNP DS620', dialog: false }), true, 'a direct DNP printer');
  assert.equal(code.printerCutsStripSheet('', { name: 'DNP DS620', dialog: true }), false, 'print dialog route is not a direct printer');
  assert.equal(code.printerCutsStripSheet('Canon SELPHY CP1500', { name: 'Canon SELPHY CP1500' }), false);
});

test('side edges: navy on either side counts as coloured, white or near white does not', () => {
  assert.equal(code.stripSidesHaveColour(strip(600, 1800, { left: NAVY, right: NAVY })), true);
  assert.equal(code.stripSidesHaveColour(strip(600, 1800, { left: NAVY, right: WHITE })), true);
  assert.equal(code.stripSidesHaveColour(strip(600, 1800, { left: WHITE, right: NAVY })), true);
  assert.equal(code.stripSidesHaveColour(strip(600, 1800, { left: WHITE, right: WHITE })), false);
  assert.equal(code.stripSidesHaveColour(strip(600, 1800, { left: [240, 238, 236], right: [244, 244, 244] })), false);
});

test('a navy-edged strip: each strip is drawn narrower, away from the middle, and the band the cutter takes is filled with the strip edge', () => {
  const ctx = target(), src = strip(600, 1800, { left: NAVY, right: NAVY });
  const loss = Math.round(code.DYE_SUB_CUT_LOSS_MM / 25.4 * 300);            // 18 px at 300 dpi
  assert.equal(loss, 18);
  assert.equal(code.drawTwoUpStripsAroundCut(ctx, src, 1200, 1800, 600, loss), true);
  const strips = ctx.calls.filter(a => a.length === 5), edges = ctx.calls.filter(a => a.length === 9);
  assert.equal(strips.length, 2, 'two strips');
  const [L, R] = strips;
  assert.deepEqual(L.slice(1), [0, 0, 582, 1800], 'left strip: from the sheet edge, 18 px short of the middle');
  assert.deepEqual(R.slice(1), [618, 0, 582, 1800], 'right strip: 18 px past the middle, to the sheet edge');
  assert.equal(edges.length, 2);
  assert.deepEqual(edges[0].slice(1), [599, 0, 1, 1800, 582, 0, 18, 1800], 'left strip right edge carries on to the middle');
  assert.deepEqual(edges[1].slice(1), [0, 0, 1, 1800, 600, 0, 18, 1800], 'right strip left edge carries on from the middle');
  // after the cutter removes the middle band, both strips are the same width and nothing is cut off the design
  assert.equal(L[3], R[3]);
  const squeeze = 1 - 582 / 600;
  assert.ok(squeeze > 0.02 && squeeze < 0.035, 'strip squeezed by about 3%: ' + squeeze);
});

test('a strip with white side edges is drawn exactly as before (no gap, no squeeze)', () => {
  const ctx = target();
  assert.equal(code.drawTwoUpStripsAroundCut(ctx, strip(600, 1800, { left: WHITE, right: WHITE }), 1200, 1800, 600, 18), false);
  assert.equal(ctx.calls.length, 0, 'nothing drawn: the caller uses the normal fit');
});

test('a strip of another shape, a zero allowance and a silly allowance all fall back to the normal fit', () => {
  const navy = { left: NAVY, right: NAVY };
  assert.equal(code.drawTwoUpStripsAroundCut(target(), strip(600, 2000, navy), 1200, 1800, 600, 18), false, 'not 1:3');
  assert.equal(code.drawTwoUpStripsAroundCut(target(), strip(600, 1800, navy), 1200, 1800, 600, 0), false, 'no allowance');
  assert.equal(code.drawTwoUpStripsAroundCut(target(), strip(600, 1800, navy), 1200, 1800, 600, 200), false, 'allowance too big');
  assert.equal(code.drawTwoUpStripsAroundCut(target(), null, 1200, 1800, 600, 18), false, 'no picture');
});

test('a big source picture (2x the sheet) is stepped down before the final draw and still lands on the same boxes', () => {
  const ctx = target(), src = strip(1200, 3600, { left: NAVY, right: NAVY });
  assert.equal(code.drawTwoUpStripsAroundCut(ctx, src, 1200, 1800, 600, 18), true);
  const strips = ctx.calls.filter(a => a.length === 5);
  assert.deepEqual(strips.map(a => a.slice(1)), [[0, 0, 582, 1800], [618, 0, 582, 1800]]);
});

test('print code: only a printer that cuts the sheet gets the allowance; the old two-strip drawing and the cut guide stay', () => {
  const bpc = between('function buildPrintCanvas(key)', 'function buildStripPages(key)');
  assert.ok(/const cutsSheet = printerCutsStripSheet\(_hp2x6, _wpDirect \? _wp2x6 : null\);\s*const midCutMm = cutsSheet \? cleanEdges\(printPrefs && printPrefs\.edges\)\.m : 0;\s*const cutLoss = cutsSheet \? Math\.round\(midCutMm \/ 25\.4 \* dpi\) : 0;/.test(bpc), 'allowance only for cutters, the printer\'s Middle cut in pixels at the sheet dpi');
  assert.ok(bpc.includes('if (!drawTwoUpStripsAroundCut(ctx, src, c.width, c.height, half, cutLoss)) {'), 'new drawing first');
  assert.ok(/drawFitted\(ctx, src, 0, 0, half, c\.height\);\s*drawFitted\(ctx, src, half, 0, c\.width - half, c\.height\);/.test(bpc), 'old drawing kept as the fallback');
  assert.ok(bpc.includes('drawStripCutGuide(ctx, c.width, c.height, dpi)'), 'cut guide for printers that do not cut');
});

// ---- the support log line: a log from the client's laptop shows whether the allowance ran, and why not ----
test('log line: applied, not applied (with the reason) and printer that does not cut', () => {
  const n = (loss, applied, src, name) => code.cutAllowanceNote(loss, applied, src, 600, 1800, name);
  assert.equal(n(18, true, strip(600, 1800, { left: NAVY, right: NAVY }), 'DNP DS-RX1'), 'Two-strip sheet: cut allowance 1.5 mm per strip applied for "DNP DS-RX1"');
  assert.equal(n(18, false, strip(675, 1875, { left: NAVY, right: NAVY }), 'DNP DS-RX1'), 'Two-strip sheet: cut allowance NOT applied for "DNP DS-RX1" (frame is 675x1875, not 1:3 within 2%)');
  assert.equal(n(18, false, strip(600, 1800, { left: WHITE, right: WHITE }), 'DNP DS-RX1'), 'Two-strip sheet: cut allowance NOT applied for "DNP DS-RX1" (frame edges are white, nothing to protect)');
  assert.equal(n(200, false, strip(600, 1800, { left: NAVY, right: NAVY }), 'DNP DS-RX1').includes('allowance too big'), true);
  assert.equal(n(18, false, null, 'DNP DS-RX1').includes('no picture'), true);
  assert.equal(n(0, false, strip(600, 1800, { left: NAVY, right: NAVY }), 'EPSON L8050 Series'), 'Two-strip sheet: no cut allowance, "EPSON L8050 Series" is not a printer that cuts the sheet');
  assert.ok(n(0, false, null, '').includes('no printer name'), 'a missing printer name is still readable');
  // Middle cut set on the printer (Bongalow 2026-12-13, HiTi P525: 0 mm)
  const m = (loss, applied, mm) => code.cutAllowanceNote(loss, applied, strip(600, 1800, { left: NAVY, right: NAVY }), 600, 1800, 'HiTi P525 (Secondary)', mm);
  assert.equal(m(0, false, 0), 'Two-strip sheet: no cut allowance, Middle cut is 0 mm for "HiTi P525 (Secondary)"');
  assert.equal(m(12, true, 1), 'Two-strip sheet: cut allowance 1 mm per strip applied for "HiTi P525 (Secondary)"');
  assert.equal(m(0, false, null), 'Two-strip sheet: no cut allowance, "HiTi P525 (Secondary)" is not a printer that cuts the sheet');
  const long = 'A'.repeat(90);
  assert.ok(n(18, true, null, long).length <= 150, 'one line fits the log’s 150 characters even with a long printer name');
  const longest = n(18, false, strip(12345, 67890, { left: NAVY, right: NAVY }), long);
  assert.ok(longest.length <= 150, 'longest reason still fits 150 characters: ' + longest.length);
});

test('log line: written to the PRINT log once, the same line again within 20 s is skipped, a changed line or a later one is written', () => {
  logged.length = 0;
  code.logCutAllowance('Two-strip sheet: cut allowance 1.5 mm per strip applied for "DNP DS-RX1"');
  code.logCutAllowance('Two-strip sheet: cut allowance 1.5 mm per strip applied for "DNP DS-RX1"');
  assert.equal(logged.length, 1, 'a preview rebuilding the sheet does not repeat the line');
  assert.equal(logged[0][0], 'PRINT');
  assert.equal(logged[0][2], null, 'no state, so the log does not treat it as a print that is still running');
  code.logCutAllowance('Two-strip sheet: cut allowance NOT applied for "DNP DS-RX1" (frame edges are white, nothing to protect)');
  assert.equal(logged.length, 2, 'a different line is written');
  fakeNow += 25000;
  code.logCutAllowance('Two-strip sheet: cut allowance NOT applied for "DNP DS-RX1" (frame edges are white, nothing to protect)');
  assert.equal(logged.length, 3, 'the same line 25 s later (the next guest’s print) is written again');
});

test('print code: the log line is written right after the strips are drawn, and never stops the print', () => {
  const bpc = between('function buildPrintCanvas(key)', 'function buildStripPages(key)');
  assert.ok(bpc.includes('let cutApplied = true;') && /cutApplied = false;\s*drawFitted\(ctx, src, 0, 0, half, c\.height\);/.test(bpc), 'the fallback marks the allowance as not applied');
  assert.ok(bpc.includes("logCutAllowance(cutAllowanceNote(cutLoss, cutApplied, src, half, c.height, _hp2x6 || (_wpDirect && _wp2x6 && _wp2x6.name) || '', cutsSheet ? midCutMm : null));"), 'one log line per two-strip sheet, with the printer name and its Middle cut');
  assert.ok(bpc.indexOf('logCutAllowance(') > bpc.indexOf('drawFitted(ctx, src, half, 0, c.width - half, c.height);'), 'logged after the drawing');
  assert.ok(/function logCutAllowance\(msg\) \{\s*try \{/.test(helperSrc) && /\} catch \(e\) \{ \}\s*\}\s*\/\/ Does the left or right edge/.test(helperSrc), 'logging is inside try / catch');
});

console.log(passed + ' passed' + (process.exitCode ? ' (some FAILED)' : ''));
if (!process.exitCode) console.log('OK');
