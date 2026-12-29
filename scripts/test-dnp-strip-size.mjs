// DNP client case (2026-12-29): a two-strip 4x6 sheet came out as a 2x3 in picture in the middle of the paper, cut through.
// Checks the settings and reprint routes that could do that, and that a reprint is cut by what is ON THE PHOTO, not by the
// template open on the booth. Run: node scripts/test-dnp-strip-size.mjs      (no printer or browser needed)
//
// Runs the booth's own functions (buildPrintCanvas, pnRunSend ...) from the assembled page; the canvas and the final "send" are
// stood in for. It cannot prove what a real DNP does with the job.
import { strict as assert } from 'node:assert';
import { assemble } from './assemble-booth.mjs';

let passed = 0;
const tests = [];
const test = (name, fn) => tests.push([name, fn]);

const html = assemble().html;

// The source of one function of the page, from "function name(" (or "async function name(") to its closing brace.
// Skips strings, template literals, comments and regex literals so braces inside them do not count.
function fnSource(name) {
  const re = new RegExp('(?:async\\s+)?function\\s+' + name + '\\s*\\(', 'g');
  const m = re.exec(html);
  assert.ok(m, 'function ' + name + ' not found in the built page');
  let i = html.indexOf('{', m.index + m[0].length - 1);
  // skip the parameter list: the first "{" after the matching ")".
  let p = m.index + m[0].length, depthP = 1;
  while (depthP) { const c = html[p++]; if (c === '(') depthP++; else if (c === ')') depthP--; }
  i = html.indexOf('{', p);
  let depth = 0, k = i, prevSig = '';
  while (k < html.length) {
    const c = html[k];
    if (c === '/' && html[k + 1] === '/') { k = html.indexOf('\n', k); continue; }
    if (c === '/' && html[k + 1] === '*') { k = html.indexOf('*/', k) + 2; continue; }
    if (c === '"' || c === "'" || c === '`') {
      const q = c; k++;
      while (k < html.length && html[k] !== q) { if (html[k] === '\\') k++; k++; }
      k++; prevSig = 'x'; continue;
    }
    if (c === '/' && /[(,=:[!&|?{};+\-*%<>~^]|^$|return$|typeof$/.test(prevSig)) {
      k++; let inClass = false;
      while (k < html.length) {
        const d = html[k];
        if (d === '\\') { k += 2; continue; }
        if (d === '[') inClass = true; else if (d === ']') inClass = false;
        else if (d === '/' && !inClass) break;
        k++;
      }
      k++; while (/[a-z]/i.test(html[k])) k++;
      prevSig = 'x'; continue;
    }
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (!depth) return html.slice(m.index, k + 1); }
    if (!/\s/.test(c)) {
      if (/[a-z0-9_$]/i.test(c)) { let w = k; while (/[a-z0-9_$]/i.test(html[w])) w++; prevSig = html.slice(k, w); k = w; continue; }
      prevSig = c;
    }
    k++;
  }
  throw new Error('no end for ' + name);
}
const valueOf = (decl) => { const m = new RegExp('(?:var|const|let)\\s+' + decl + '\\s*=\\s*([^;\\n]+);').exec(html); assert.ok(m, decl + ' not found'); return m[1]; };

// ---- a fake canvas that records drawing ----
function makeCanvas(w = 0, h = 0) {
  const calls = [];
  const ctx = new Proxy({ calls }, {
    get(t, k) {
      if (k === 'calls') return calls;
      if (k in t) return t[k];
      return (...args) => { calls.push([k, ...args]); return { data: new Uint8ClampedArray(4 * 64) }; };
    },
    set(t, k, v) { t[k] = v; return true; }
  });
  return { width: w, height: h, getContext: () => ctx, ctx, toDataURL: () => 'data:image/jpeg;base64,AAAA' };
}


const strip = (x0) => [0.06, 0.32, 0.58].map((y) => ({ x: x0, y, w: 0.40, h: 0.24 }));
const FRAMES = {
  double: { id: 'double', w: 1200, h: 1800, spots: [...strip(0.05), ...strip(0.55)] },      // 4x6 art that already holds two strips
  strip: { id: 'strip', w: 600, h: 1800, spots: strip(0.1) },
  whole: { id: 'whole', w: 1200, h: 1800, spots: [{ x: 0.08, y: 0.08, w: 0.84, h: 0.7 }] }
};
const PAPER = { '2x6': { name: '2x6', w: 50.8, h: 152.4 }, '3.5x5': { name: '3R', w: 88.9, h: 127 }, '4x6': { name: '4R', w: 101.6, h: 152.4 }, '5x7': { name: '5R', w: 127, h: 177.8 }, '6x8': { name: '6R', w: 152.4, h: 203.2 } };
const NAMES = ['isStripLayout', 'isDoubleStripDesign', 'frameIsDoubleStrip', 'framePairsGeom', 'spotsKey', 'frameById', 'activeFrame', 'printerKey', 'isCutQueueName', 'wholePrinterFor', 'printerFor', 'isDyeSubPrinter', 'printerCutsStripSheet', 'stripTwoUp', 'cutAllowanceNote', 'dyeSubSheetPx', 'buildPrintCanvas',
  'driverPaperKey', 'driverPaperSaved', 'isHitiPrinter', 'driverPaperFor', 'driverPaperShown', 'driverPaperAutoValue', 'driverPaperForCutSheet', 'paperCheckKey', 'hitiPaperAdvice', 'photoSizeChoices', 'sizedPhoto', 'sizeIsCutStrips', 'drawPhotoOnSheet', 'drawFitted', 'buildPlainPrint', 'pnRunSend', 'reprintOnCutSheet', 'reprintIsTwoUp', 'sendToStation'].filter((x, i, a) => a.indexOf(x) === i);
const SRC = NAMES.map(fnSource).join('\n') + '\nconst DYE_SUB_PRINTER_RE = ' + valueOf('DYE_SUB_PRINTER_RE') + ';\nvar DYE_SUB_CUT_LOSS_MM = ' + valueOf('DYE_SUB_CUT_LOSS_MM') + ';';
const GLOBALS = new Set(['Math', 'JSON', 'Object', 'Array', 'String', 'Number', 'Boolean', 'Date', 'Map', 'Set', 'Promise', 'RegExp', 'Error', 'console', 'undefined', 'NaN', 'Infinity', 'isFinite', 'parseInt', 'parseFloat', 'setTimeout', 'performance']);
const DNP = 'DNP DS-RX1';
// open: the template open on the booth. sent: what the last step (helper, USB or station) was given.
function booth({ open = 'double', printer = DNP, paper = '4x6', prefs = {}, usb = null } = {}) {
  const f = FRAMES[open], sent = [], map = usb ? {} : { '4x6': printer, 'strip:4x6': printer, '2x6': printer, 'strip:2x6': printer };
  const S = {
    sent, currentLayout: 'myframe', activeFrameId: f.id, myFrames: Object.values(FRAMES), printerMap: map, printPrefs: { fit: 'auto', ...prefs }, printSize: paper,
    helperOn: !usb, plainResult: null, previewCanvas: null, receiptPrintGrey: false, receiptPrint58: false, RECEIPT_W: 576, PRINT_DPI: 300, PAIR_CACHE: {},
    wifiPrinter: usb, sheet: null, driverPaperMap: {}, paperChecks: {}, scopedPrinterName: '', checkPaper: () => null, plainOpts: null,
    layoutDef: () => ({ kind: 'frame', shots: 3 }), paperFor: (k) => PAPER[k] || null, isReceiptPaper: () => false, isThermalPrintTarget: () => false, keychainMode: () => false,
    cleanEdges: (e) => Object.assign({ m: 1.5 }, e || {}), _pbRealPrint: false, canReusePreviewCanvas: () => false, btPrintCanvas: (c) => c, pbReleaseCanvas: () => {},
    renderCompositeToCanvas: (k, c) => { c.width = f.w; c.height = f.h; }, wifiForSize: () => null, isEpsonL8050: () => false, isSelphyName: (n) => /selphy/i.test(n || ''),
    canonDpiFor: () => 0, l8050DpiFor: () => 0, winL8050DpiFor: () => 0, l3210DpiFor: () => 0, frameManual: () => false, drawStripCutGuide: () => {}, logCutAllowance: () => {}, cutAllowanceNote: () => '',
    drawTwoUpStripsAroundCut: () => false, isInstaxPrinter: () => false, lanStationActive: () => false, useStation: () => false, logDyeSubSheet: () => {},
    document: { createElement: () => makeCanvas() }, window: {}, showToast: () => {}, showPrintingNote: () => {}, printTxt: () => '', refreshPrintUI: () => {}, refreshPrintCount: () => {}, refreshStationHints: () => {},
    printSettings: () => ['4x6', '2x6'], printing: false, pbGuestPrintNext: () => false, MAX_COPIES: 10, printLimits: () => ({}), printCount: null, reservePrints: async () => ({ ok: true }), limitReached: () => {},
    pnSheetsOut: 0, LAPTOP_PRINT: !usb, lanStationQueueNoPrinter: () => false, cleanKeychainCount: Number, cleanKeySize: () => null, keychainFit: () => null, printAdjustAll: (p) => p, pbPagesForHelper: (fn) => fn(),
    isLowRamIos: () => false, withPrinterContext: (n, k, fn) => fn(), lastHelperPrintQueued: false, station: {}, stationModeBusy: 0,
    printChunks: async (pages, p, name, o) => { sent.push({ via: 'helper', page: pages[0], paper: p, twoUp: !!(pages[0]._pbAutoTwoUp4x6 || o.twoUp), sizeKey: o.sizeKey }); return true; },
    wifiNetAvailable: () => !!usb, wifiRelink: () => {}, reprintFindWifiPrinter: () => usb, pwAuto: false, androidQueueOn: () => false,
    wifiOpts: () => ({ stripCut: open !== 'whole' }), printViaWifi: async (pages, p, wp, wo) => { sent.push({ via: 'usb', page: pages[0], paper: p, twoUp: !!wo.stripCut }); },
    postApi: async (u, b) => { sent.push({ via: 'station', twoUp: b.twoUp, key: b.paper.key, paper: b.paper }); return { status: 200, j: {} }; }
  };
  const scope = new Proxy(S, {
    has: (t, k) => typeof k === 'string' && !GLOBALS.has(k),
    get: (t, k) => { if (k === Symbol.unscopables) return undefined; if (k in t) return t[k]; if (k === 'IOS_APP' || k === 'DESKTOP') return false; throw new ReferenceError('booth test scope has no ' + String(k)); },
    set: (t, k, v) => { t[k] = v; return true; }
  });
  return Object.assign(new Function('scope', 'with (scope) { ' + SRC + '\n return { ' + NAMES.join(', ') + ' }; }')(scope), { sent });
}
// The pictures on a page, as [left, top, width, height] in inches at 300 dpi.
const pics = (c) => c.ctx.calls.filter((x) => x[0] === 'drawImage').map((x) => x.slice(-4).map((v) => Math.round(v / 30) / 10));
const FULL = [[0, 0, 4, 6]], PAIR = [[0, 0, 2, 6], [2, 0, 2, 6]];
const photo = (kind) => makeCanvas(FRAMES[kind].w, FRAMES[kind].h);
async function reprint(kind, opts, on) {
  const B = booth(on), r = await B.pnRunSend(photo(kind), opts);
  assert.equal(r.ok, true, r.error); assert.equal(B.sent.length, 1);
  return B.sent[0];
}

test('Photo size 2x6 with a two-strip 4x6 design on a DNP: the sheet is filled and cut (was 2x3 in, in the middle)', () => {
  const c = booth({ prefs: { fit: 'size', photoSize: '2x6' } }).buildPrintCanvas('4x6');
  assert.deepEqual(pics(c), FULL); assert.equal(c._pbAutoTwoUp4x6, true);
});
test('the same on a DNP plugged into an Android tablet', () => {
  const c = booth({ usb: { name: 'DNP DS-RX1 (USB)', dnp: true, usb: true, ip: 'usb:1' }, prefs: { fit: 'size', photoSize: '2x6' } }).buildPrintCanvas('4x6');
  assert.deepEqual(pics(c), FULL);
});
test('Photo size still does what it says for a 4R photo, for other sizes, and on a printer that does not cut', () => {
  const size = (open, photoSize, printer) => pics(booth({ open, printer, prefs: { fit: 'size', photoSize } }).buildPrintCanvas('4x6'));
  assert.deepEqual(size('whole', '2x6', DNP), [[1, 1.5, 2, 3]]);
  assert.deepEqual(size('strip', '2x6', DNP), [[1, 0, 2, 6]]);
  assert.notDeepEqual(size('double', '3.5x5', DNP), FULL);
  assert.deepEqual(size('double', '2x6', 'EPSON L8050 Series'), [[1, 1.5, 2, 3]]);
});
test('laptop reprint on 2x6 paper, DNP: a strip is printed twice and cut; a two-strip sheet is printed whole', async () => {
  let s = await reprint('strip', { size: '2x6', printer: 'helper:' + DNP });
  assert.deepEqual(pics(s.page), PAIR); assert.equal(s.twoUp, true); assert.equal(s.paper.w, 101.6);
  assert.equal(s.sizeKey, '2x6', 'the paper slot saved for 2x6 is still used');
  s = await reprint('double', { size: '2x6', printer: 'helper:' + DNP, cut: true });
  assert.deepEqual(pics(s.page), FULL); assert.equal(s.twoUp, true);
  s = await reprint('whole', { size: '2x6', printer: 'helper:' + DNP });
  assert.deepEqual(pics(s.page), FULL); assert.equal(s.twoUp, false, 'a photo not known to be two strips is not cut in half');
});
test('laptop reprint on 4x6 paper is unchanged, and so is 2x6 paper on a printer that does not cut', async () => {
  let s = await reprint('strip', { size: '4x6', printer: 'helper:' + DNP });
  assert.deepEqual(pics(s.page), PAIR); assert.equal(s.twoUp, true);
  s = await reprint('whole', { size: '4x6', printer: 'helper:' + DNP });
  assert.deepEqual(pics(s.page), FULL); assert.equal(s.twoUp, false);
  s = await reprint('strip', { size: '2x6', printer: 'helper:Brother' });
  assert.equal(s.paper.w, 50.8); assert.equal(s.page.width, 600);
});
test('tablet with a DNP on USB: a reprint is cut by the photo, whatever template is open', async () => {
  const usb = { name: 'DNP DS-RX1 (USB)', dnp: true, usb: true, ip: 'usb:1' };
  for (const size of ['4x6', '2x6']) for (const open of ['strip', 'whole', 'double']) {
    const s = await reprint('strip', { size, printer: 'wifi:usb:1' }, { usb, open });
    assert.equal(s.twoUp, true, size + ', open ' + open); assert.deepEqual(pics(s.page), PAIR);
  }
  for (const open of ['strip', 'whole']) assert.equal((await reprint('whole', { size: '4x6', printer: 'wifi:usb:1' }, { usb, open })).twoUp, false, '4R photo, open ' + open);
  assert.equal((await reprint('double', { size: '4x6', printer: 'wifi:usb:1' }, { usb, open: 'double' })).twoUp, true, 'two-strip sheet with its template open: still cut');
});
test('online print station: a reprint goes to the strips printer only when the photo is a strip', async () => {
  for (const open of ['strip', 'whole']) {
    let s = await reprint('strip', { size: '4x6', printer: 'station' }, { open });
    assert.equal(s.twoUp, true, 'open ' + open); assert.equal(s.key, 'strip:4x6');
    s = await reprint('whole', { size: '4x6', printer: 'station' }, { open });
    assert.equal(s.twoUp, false, 'open ' + open); assert.equal(s.key, '4x6');
  }
});

let failed = 0;
for (const [name, fn] of tests) {
  try { await fn(); passed++; console.log('PASS: ' + name); } catch (e) { failed++; console.log('FAIL: ' + name + '\n  ' + (e && e.message || e)); }
}
console.log(passed + '/' + tests.length + ' passed');
process.exit(failed ? 1 : 0);
