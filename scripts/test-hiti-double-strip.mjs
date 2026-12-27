// The HiTi P525L client case (2026-12-06): a DSLRBooth-style 4x6 layout that holds two strips, printed on a HiTi set to
// "6x4-Split (6x2 2 prints)". It must print as ONE whole 4x6 sheet the printer cuts in two: never shrunk into one 2x6 strip,
// never two copies of the 4x6 side by side.
// Run: node scripts/test-hiti-double-strip.mjs      (no printer or browser needed)
//
// The booth's own functions are taken from the built page and run as they are; only what they reach outside (canvas,
// the frame art, the helper's HTTP call) is stood in for. A fake canvas records every drawing call.
// What this CANNOT prove: what a real HiTi does with the job (see desktop/test/test-hiti-dyesub.mjs for the laptop side).
import { strict as assert } from 'node:assert';
import { pathToFileURL } from 'node:url';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assemble } from './assemble-booth.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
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

// ---- a fake 2D canvas that records drawing ----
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

// The client's frame: 1200 x 1800 (4x6 portrait), two strips of 3 photos side by side, mirrored, nothing across the middle.
const strip = (x0) => [0.06, 0.32, 0.58].map((y) => ({ x: x0, y, w: 0.40, h: 0.24 }));
const clientFrame = { id: 'f-client', w: 1200, h: 1800, spots: [...strip(0.05), ...strip(0.55)] };

const PAPER = { '4x6': { name: '4R (4×6)', w: 101.6, h: 152.4 }, '2x6': { name: '2×6 strip', w: 50.8, h: 152.4 }, '6x8': { name: '6×8', w: 152.4, h: 203.2 } };

// Everything the booth functions below reach. Names missing here fail loudly (no silent stand-ins).
function makeScope(over = {}) {
  const S = {
    currentLayout: 'myframe', activeFrameId: clientFrame.id, myFrames: [clientFrame],
    printerMap: { '4x6': 'HiTi P525L' }, printPrefs: {}, helperOn: true, plainResult: false,
    previewCanvas: null, receiptPrintGrey: false, receiptPrint58: false, RECEIPT_W: 576, PRINT_DPI: 300,
    PAIR_CACHE: {}, wifiPrinter: null, sheet: null,
    driverPaperMap: {}, paperChecks: {}, checkPaper: () => null,
    layoutDef: (k) => ({ kind: (k || S.currentLayout) === 'myframe' ? 'frame' : 'strip', shots: 3 }),
    paperFor: (k) => PAPER[k] || null, isReceiptPaper: () => false, isThermalPrintTarget: () => false,
    keychainMode: () => false, cleanEdges: (e) => Object.assign({ t: 0, b: 0, l: 0, r: 0, s: 100, x: 0, y: 0, m: 1.5 }, e || {}),
    _pbRealPrint: false, canReusePreviewCanvas: () => false, btPrintCanvas: (c) => c, pbReleaseCanvas: () => {},
    renderCompositeToCanvas: (k, c) => { c.width = 1200; c.height = 1800; c.rendered = k; },
    wifiForSize: () => null, sizedPhoto: () => false, isEpsonL8050: () => false, isSelphyName: (n) => /selphy/i.test(n || ''),
    canonDpiFor: () => 0, l8050DpiFor: () => 0, winL8050DpiFor: () => 0, l3210DpiFor: () => 0, frameManual: () => false,
    drawFitted: (ctx, src, x, y, w, h) => ctx.calls.push(['drawFitted', x, y, w, h]),
    drawPhotoOnSheet: (ctx, src, w, h, dpi) => ctx.calls.push(['drawPhotoOnSheet', w, h, dpi]),
    drawStripCutGuide: (ctx) => ctx.calls.push(['drawStripCutGuide']),
    drawTwoUpStripsAroundCut: (ctx, src, w, h, half) => { ctx.calls.push(['drawTwoUpStripsAroundCut', w, h, half]); return true; },
    logCutAllowance: () => {},   // print log line only (camera.log); nothing to check here
    isInstaxPrinter: () => false, lanStationActive: () => false, useStation: () => false, logDyeSubSheet: () => {},
    document: { createElement: () => makeCanvas() },
    ...over
  };
  return S;
}
const GLOBALS = new Set(['Math', 'JSON', 'Object', 'Array', 'String', 'Number', 'Boolean', 'Date', 'Map', 'Set', 'Promise', 'RegExp', 'Error', 'console', 'undefined', 'NaN', 'Infinity', 'isFinite', 'parseInt', 'parseFloat', 'setTimeout', 'Symbol']);
const NAMES = ['isStripLayout', 'isDoubleStripDesign', 'frameIsDoubleStrip', 'framePairsGeom', 'spotsKey', 'frameById', 'activeFrame', 'printerKey', 'isCutQueueName', 'wholePrinterFor', 'printerFor', 'isDyeSubPrinter', 'printerCutsStripSheet', 'stripTwoUp', 'cutAllowanceNote', 'dyeSubSheetPx', 'buildPrintCanvas',
  'driverPaperKey', 'driverPaperSaved', 'isHitiPrinter', 'driverPaperFor', 'driverPaperShown', 'driverPaperAutoValue', 'driverPaperForCutSheet', 'paperCheckKey', 'hitiPaperAdvice'];
const SRC = NAMES.map(fnSource).join('\n') + '\nconst DYE_SUB_PRINTER_RE = ' + valueOf('DYE_SUB_PRINTER_RE') + ';\nvar DYE_SUB_CUT_LOSS_MM = ' + valueOf('DYE_SUB_CUT_LOSS_MM') + ';';
function booth(over) {
  const S = makeScope(over);
  const scope = new Proxy(S, {
    has: (t, k) => typeof k === 'string' && !GLOBALS.has(k),
    get: (t, k) => { if (k === Symbol.unscopables) return undefined; if (k in t) return t[k]; throw new ReferenceError('booth test scope has no ' + String(k)); },
    set: (t, k, v) => { t[k] = v; return true; }
  });
  return new Function('scope', 'with (scope) { ' + SRC + '\n return { ' + NAMES.join(', ') + ' }; }')(scope);
}

// ---------------- the client case ----------------
test('the client frame (4x6, two strips of 3, mirrored) is a two-strip 4x6 design', () => {
  assert.equal(booth().isDoubleStripDesign(), true);
  assert.equal(booth().isStripLayout(), false, 'it is not a 2x6 strip template (so it is never duplicated)');
});

test('client prints on 4R paper to a HiTi: one whole 4x6 sheet, 1200x1800 at 300 dpi, sent as a cut (two-strip) job', () => {
  const c = booth().buildPrintCanvas('4x6');
  assert.equal(c.width, 1200); assert.equal(c.height, 1800);
  assert.equal(c._pbAutoTwoUp4x6, true, 'the helper gets twoUp=true at 101.6 x 152.4 mm, so the HiTi picks its Split paper');
  assert.equal(c._pbSheet4x6, true);
  const names = c.ctx.calls.map((x) => x[0]);
  assert.deepEqual(c.ctx.calls.find((x) => x[0] === 'drawPhotoOnSheet'), ['drawPhotoOnSheet', 1200, 1800, 300], 'the whole design fills the sheet');
  for (const bad of ['drawFitted', 'drawTwoUpStripsAroundCut', 'drawStripCutGuide']) assert.ok(!names.includes(bad), 'no ' + bad + ' (no shrinking, no duplicate, no cut line)');
});

test('client picks 2x6 paper instead (the photo-1 case): still the whole 4x6 sheet, NOT shrunk into one strip or duplicated', () => {
  const c = booth({ printerMap: { 'strip:2x6': 'HiTi P525L', '2x6': 'HiTi P525L' } }).buildPrintCanvas('2x6');
  assert.equal(c.width, 1200); assert.equal(c.height, 1800);
  assert.equal(c._pbAutoTwoUp4x6, true);
  const names = c.ctx.calls.map((x) => x[0]);
  assert.ok(names.includes('drawPhotoOnSheet'));
  assert.ok(!names.includes('drawFitted') && !names.includes('drawTwoUpStripsAroundCut'));
});

test('a separate "HiTi 2x6 cut" queue gets the two-strip 4x6; a single-photo 4R still goes to the main queue', () => {
  const map = { '4x6': 'HiTi P525L', 'strip:4x6': 'HiTi 2x6 cut' };
  assert.equal(booth({ printerMap: map }).printerFor('4x6'), 'HiTi 2x6 cut');
  const single = { id: 'f-one', w: 1200, h: 1800, spots: [{ x: 0.08, y: 0.08, w: 0.84, h: 0.7 }] };
  assert.equal(booth({ printerMap: map, myFrames: [single], activeFrameId: 'f-one' }).printerFor('4x6'), 'HiTi P525L');
  assert.equal(booth({ printerMap: { '4x6': 'HiTi P525L' } }).printerFor('4x6'), 'HiTi P525L', 'one queue only: that one');
});

// ---------------- what must NOT change ----------------
test('a single-photo 4x6 frame prints as a normal whole 4R (not a cut job)', () => {
  const single = { id: 'f-one', w: 1200, h: 1800, spots: [{ x: 0.08, y: 0.08, w: 0.84, h: 0.7 }] };
  const B = booth({ myFrames: [single], activeFrameId: 'f-one' });
  assert.equal(B.isDoubleStripDesign(), false);
  const c = B.buildPrintCanvas('4x6');
  assert.ok(!c._pbAutoTwoUp4x6, 'never cut a single photo in half');
});

test('designs that only look similar are not two-strip designs', () => {
  const cases = {
    'a photo across the middle': [...strip(0.05).slice(0, 2), { x: 0.3, y: 0.6, w: 0.4, h: 0.3 }, ...strip(0.55).slice(0, 2), { x: 0.3, y: 0.0, w: 0.1, h: 0.05 }],
    'left and right not mirrored': [...strip(0.05), ...[0.10, 0.40, 0.70].map((y) => ({ x: 0.55, y, w: 0.4, h: 0.2 }))],
    'a 2x2 grid (4 photos, each across nothing but not two strips of the same rows)': [{ x: 0.05, y: 0.05, w: 0.4, h: 0.4 }, { x: 0.55, y: 0.05, w: 0.4, h: 0.4 }, { x: 0.05, y: 0.55, w: 0.4, h: 0.4 }, { x: 0.55, y: 0.6, w: 0.4, h: 0.3 }]
  };
  for (const [label, spots] of Object.entries(cases)) {
    const f = { id: 'f-' + label, w: 1200, h: 1800, spots };
    assert.equal(booth({ myFrames: [f], activeFrameId: f.id }).isDoubleStripDesign(), false, label);
  }
  const land = { id: 'f-land', w: 1800, h: 1200, spots: clientFrame.spots };
  assert.equal(booth({ myFrames: [land], activeFrameId: 'f-land' }).isDoubleStripDesign(), false, 'landscape 6x4');
  const s26 = { id: 'f-26', w: 600, h: 1800, spots: strip(0.1) };
  assert.equal(booth({ myFrames: [s26], activeFrameId: 'f-26' }).isDoubleStripDesign(), false, 'a 2x6 strip frame');
  assert.equal(booth({ currentLayout: 'strip' }).isDoubleStripDesign(), false, 'a built-in layout');
});

test('two-strip design on a printer that does NOT cut (Epson, SELPHY): printed whole, never sent as a cut job', () => {
  for (const name of ['EPSON L8050 Series', 'Canon SELPHY CP1500']) {
    const c = booth({ printerMap: { '4x6': name } }).buildPrintCanvas('4x6');
    assert.ok(!c._pbAutoTwoUp4x6, name);
    assert.ok(c.ctx.calls.some((x) => x[0] === 'drawPhotoOnSheet'), name + ' whole sheet');
  }
});

test('a real 2x6 strip template on a HiTi still makes the classic two-strips sheet', () => {
  const s26 = { id: 'f-26', w: 600, h: 1800, spots: strip(0.1) };
  const c = booth({ myFrames: [s26], activeFrameId: 'f-26', printerMap: { 'strip:2x6': 'HiTi P525L' }, renderCompositeToCanvas: (k, cv) => { cv.width = 600; cv.height = 1800; } }).buildPrintCanvas('2x6');
  assert.equal(c.width, 1200); assert.equal(c.height, 1800);
  assert.equal(c._pbAutoTwoUp4x6, true);
  assert.ok(c.ctx.calls.some((x) => x[0] === 'drawTwoUpStripsAroundCut'), 'two copies side by side');
});

// ---------------- HiTi follows its own Paper Size (like DSLRBooth) ----------------
test('a HiTi with nothing saved uses the HiTi window’s Paper Size ("driver"); other printers keep Auto match', () => {
  const B = booth();
  for (const n of ['HiTi P525L', 'HiTi 2x6 cut', 'HiTi_P525L', 'HITI P750L']) {
    assert.equal(B.driverPaperFor(n, '4x6'), 'driver', n + ' 4R');
    assert.equal(B.driverPaperFor(n, '4x6', true), 'driver', n + ' strips');
    assert.equal(B.driverPaperShown(n, '4x6'), 'driver', n + ' list shows it');
  }
  for (const n of ['DNP DS-RX1', 'Mitsubishi CP-D80DW', 'EPSON L8050 Series', 'Canon SELPHY CP1500']) {
    assert.equal(B.driverPaperFor(n, '4x6'), '', n + ' unchanged (Auto match)');
    assert.equal(B.driverPaperAutoValue(n), '', n);
  }
  assert.equal(B.driverPaperFor('HiTi P525L', ''), '', 'no paper: nothing');
});

test('on a HiTi, picking Auto match brings back the app’s own paper choice; a picked slot is sent as picked', () => {
  const map = {};
  const B = booth({ driverPaperMap: map });
  assert.equal(B.driverPaperAutoValue('HiTi P525L'), 'auto');
  map['HiTi P525L|4x6'] = 'auto';
  assert.equal(B.driverPaperFor('HiTi P525L', '4x6'), '', 'auto match: the app picks (helper gets no paper name)');
  assert.equal(B.driverPaperShown('HiTi P525L', '4x6'), 'auto', 'the list shows Auto match');
  map['HiTi P525L|4x6'] = '6x4-Split (6x2 2 prints)';
  assert.equal(B.driverPaperFor('HiTi P525L', '4x6'), '6x4-Split (6x2 2 prints)');
  map['DNP DS-RX1|4x6'] = 'auto';                                     // copied from a HiTi: still plain Auto match
  assert.equal(B.driverPaperFor('DNP DS-RX1', '4x6'), '');
  assert.equal(B.driverPaperShown('DNP DS-RX1', '4x6'), '');
});

test('the HiTi advice reads the HiTi window’s Paper Size and says what will happen', () => {
  const list = [
    { key: '6x4', name: '6x4 / 152x100mm', w: 104.9, h: 156.2 },
    { key: 's', name: '6x4-Split (6x2 2 prints)', w: 105.9, h: 157.0 },
    { key: 'u', name: '6x8-2UP/6x4', w: 105.4, h: 156.7 },
    { key: '6x8', name: '6x8 / 152x203mm', w: 156.2, h: 206.0 },
    { key: 's16', name: '6x4-Split (6x1.6 2 prints)', w: 88.9, h: 157.0 }
  ];
  const adv = (def, paperKey, strip) => {
    const checks = {};
    const B0 = booth();
    checks[B0.paperCheckKey('HiTi P525L', PAPER[paperKey], true)] = { state: 'ok', def, paperList: list };
    return booth({ paperChecks: checks }).hitiPaperAdvice('HiTi P525L', PAPER[paperKey], strip);
  };
  assert.match(adv('6x4-Split (6x2 2 prints)', '4x6', true), /cut into two 2×6 strips\. ✓/, 'two-strip layout on Split: good');
  assert.match(adv('6x4 / 152x100mm', '4x6', true), /uncut.*6x4-Split \(6x2 2 prints\)/, 'two-strip layout on 6x4: tells how to cut');
  assert.match(adv('6x4 / 152x100mm', '4x6', false), /whole 4R prints\. ✓/, 'single 4R on 6x4: good');
  assert.match(adv('6x4-Split (6x2 2 prints)', '4x6', false), /cut in half.*set it to “6x4”/, 'single 4R on Split: warns');
  assert.match(adv('6x4 / 152x100mm', '2x6', true), /uncut/, '2x6 paper on 6x4: warns');
  assert.match(adv('6x8-2UP/6x4', '4x6', false), /several photos on one sheet/, 'multi-print slot: warns');
  assert.match(adv('6x8 / 152x203mm', '4x6', false), /set to “6x8 \/ 152x203mm” but this booth prints 4R/, 'wrong size: warns');
  assert.match(adv('6x8 / 152x203mm', '6x8', false) || 'nothing', /nothing/, '6x8 on 6x8: nothing to say');
  assert.equal(booth().hitiPaperAdvice('HiTi P525L', PAPER['4x6'], true), '', 'setting not read yet: says nothing (and asks for it)');
  assert.equal(booth().hitiPaperAdvice('DNP DS-RX1', PAPER['4x6'], true), '', 'not a HiTi');
});

test('the built page has the one-time HiTi notice, shown only from the Printer settings', () => {
  for (const needle of ['id="hitiPaperModal"', 'HiTi printers now print like DSLRBooth', "const HITI_NOTICE_KEY = 'pb_hiti_driver_paper_notice'", 'if (!ps || !ps.offsetParent) return;', 'maybeShowHitiNotice(isHitiPrinter(name)']) {
    assert.ok(html.includes(needle), 'missing: ' + needle);
  }
});

// ---------------- the laptop side, with what the booth sends ----------------
test('the laptop helper picks the HiTi Split paper for what the booth sends (both ways the driver may list it)', async () => {
  const { _helperTest } = await import(pathToFileURL(join(ROOT, 'desktop', 'lib', 'helper.mjs')).href);
  const { pickPaper, PAPER_CACHE } = _helperTest;
  const list = (splitW) => [
    { key: '6x4', name: '6x4 / 152x100mm', w: 101.6, h: 152.4, borderless: true },
    { key: '5x7', name: '5x7 / 127x178mm', w: 127, h: 177.8, borderless: true },
    { key: '6x8', name: '6x8 / 152x203mm', w: 152.4, h: 203.2, borderless: true },
    { key: 'split', name: '6x4-Split (6x2 2 prints)', w: splitW, h: 152.4, borderless: true },
    { key: '6x8s', name: '6x8-Split', w: 152.4, h: 203.2, borderless: true },
    { key: '57u', name: '5x7-2UP', w: 127, h: 177.8, borderless: true },
    { key: '68u', name: '6x8-2UP/6x4', w: 101.6, h: 152.4, borderless: true },
    { key: '682', name: '6x8 for 6x4 2 Splits', w: 152.4, h: 203.2, borderless: true },
    { key: 'combo', name: '6x4 Combo print (3up)', w: 101.6, h: 152.4, borderless: true }
  ];
  let qn = 0;
  for (const splitW of [50.8, 101.6]) for (const def of ['6x4', 'split', '68u', 'combo']) {
    const q = 'HiTi P525L #' + (++qn);      // a plain queue name ("split" / "cut" in a name means a dedicated cut queue)
    PAPER_CACHE.set(q, { at: Date.now(), def, sizes: list(splitW) });
    const cut = await pickPaper(q, 101.6, 152.4, true);           // the client's two-strip 4x6 (booth: _pbAutoTwoUp4x6)
    assert.equal(cut.name, '6x4-Split (6x2 2 prints)', 'cut sheet, split listed ' + splitW + ' mm wide, default ' + def);
    const whole = await pickPaper(q, 101.6, 152.4, false);        // a single-photo 4R
    assert.equal(whole.name, '6x4 / 152x100mm', 'whole 4R, default ' + def);
  }
  // The REAL HiTi P52x Windows driver (P52xL_Driver_1.7.48.76, HiTiP52x.gpd, 300 dpi PageDimensions): "6x4-Split (6x2 2 prints)"
  // is a whole 4x6 page (1244 x 1848 dots) the printer cuts in two, NOT a 2x6 page. Sizes as Windows reports them (1/100 in -> mm).
  const mm = (px) => Math.round(px / 300 * 100) * 0.254;
  const gpd = [['4X6', '6x4 / 152x100mm', 1240, 1844], ['5X7', '5x7 / 127x178mm', 1548, 2140], ['6X8', '6x8 / 152x203mm', 1844, 2434],
    ['6X4_SPLIT', '6x4-Split (6x2 2 prints)', 1244, 1848], ['6X9_SPLIT', '6x8-Split', 1844, 2492], ['5X7_2UP', '5x7-2UP', 1072, 1548], ['6X9_2UP', '6x8-2UP', 1248, 1852]]
    .map(([key, name, w, h]) => ({ key: name, name, w: mm(w), h: mm(h), borderless: false }));
  for (const def of gpd.map((s) => s.key)) {
    const q = 'HiTi P525L gpd #' + (++qn);
    PAPER_CACHE.set(q, { at: Date.now(), def, sizes: gpd });
    assert.equal((await pickPaper(q, 101.6, 152.4, true)).name, '6x4-Split (6x2 2 prints)', 'real driver, cut 4x6, default ' + def);
    assert.equal((await pickPaper(q, 50.8, 152.4, true)).name, '6x4-Split (6x2 2 prints)', 'real driver, 2x6 strip pair, default ' + def);
    assert.equal((await pickPaper(q, 101.6, 152.4, false)).name, '6x4 / 152x100mm', 'real driver, whole 4R, default ' + def);
    assert.equal((await pickPaper(q, 152.4, 203.2, false)).name, '6x8 / 152x203mm', 'real driver, 6x8, default ' + def);
    assert.equal((await pickPaper(q, 127, 177.8, false)).name, '5x7 / 127x178mm', 'real driver, 5x7, default ' + def);
  }
  // DNP / Mitsubishi set-ups that already worked keep working.
  PAPER_CACHE.set('DNP DS-RX1 t', { at: Date.now(), def: 'PR (4x6)', sizes: [{ key: 'PR (4x6)', name: 'PR (4x6)', w: 105, h: 156.1, borderless: true }, { key: 'PR (4x6) x 2', name: 'PR (4x6) x 2', w: 105, h: 156.1, borderless: true }] });
  assert.equal((await pickPaper('DNP DS-RX1 t', 101.6, 152.4, true)).key, 'PR (4x6)');
});

test('client 2026-12-07: "6x4-Split" picked on the main printer card also cuts the session print (not only the All photos reprint)', () => {
  const map = {};
  const B = booth({ driverPaperMap: map });
  // Nothing saved: follow the HiTi window, both ways.
  assert.equal(B.driverPaperForCutSheet('HiTi P525L', '4x6'), 'driver');
  // Saved on the main card (key "4x6"): the reprint used it, the session cut-sheet job looked only at "strip:4x6".
  map['HiTi P525L|4x6'] = '6x4-Split (6x2 2 prints)';
  assert.equal(B.driverPaperFor('HiTi P525L', '4x6'), '6x4-Split (6x2 2 prints)', 'reprint');
  assert.equal(B.driverPaperForCutSheet('HiTi P525L', '4x6'), '6x4-Split (6x2 2 prints)', 'session print');
  // Two 2x6 strips paired on a 4x6: the 2x6 card's setting counts, but a narrow "6x2" page never goes on a 4x6 sheet.
  delete map['HiTi P525L|4x6'];
  map['HiTi P525L|strip:2x6'] = '6x4-Split (6x2 2 prints)';
  assert.equal(B.driverPaperForCutSheet('HiTi P525L', '2x6'), '6x4-Split (6x2 2 prints)');
  map['HiTi P525L|strip:2x6'] = '6x2';
  assert.equal(B.driverPaperForCutSheet('HiTi P525L', '2x6'), 'driver');
  // The 2x6 strips printer card's own slot still wins; Auto match there means the app picks.
  map['HiTi P525L|4x6'] = '6x4 / 152x100mm';
  map['HiTi P525L|strip:4x6'] = 'auto';
  assert.equal(B.driverPaperForCutSheet('HiTi P525L', '4x6'), '');
  map['HiTi P525L|strip:4x6'] = '6x4-Split (6x2 2 prints)';
  assert.equal(B.driverPaperForCutSheet('HiTi P525L', '4x6'), '6x4-Split (6x2 2 prints)');
  // Other printers: unchanged (nothing saved = nothing sent).
  assert.equal(B.driverPaperForCutSheet('DNP DS-RX1', '4x6'), '');
});

test('4x6 portrait double-strip frame marked Print size: Strips cuts even when left/right columns are slightly off-symmetry (still refuses spots across middle)', () => {
  // Slightly shifted right column (fails framePairsGeom 0.04 tolerance), explicitly marked Strips by the renter:
  const asym = { id: 'f-asym', w: 1200, h: 1800, size: 'strip', spots: [...strip(0.03), ...strip(0.58)] };
  const map = { '4x6': 'DNP 4x6', 'strip:4x6': 'DNP 2x6 Strips' };
  const B = booth({ myFrames: [asym], activeFrameId: 'f-asym', printerMap: map });
  assert.equal(B.isDoubleStripDesign(), true, 'honours manual Print size: Strips when spots clear the middle');
  assert.equal(B.printerFor('4x6'), 'DNP 2x6 Strips', 'routes to DNP 2x6 Strips cut queue');
  const c = B.buildPrintCanvas('4x6');
  assert.equal(c._pbAutoTwoUp4x6, true, 'sends as twoUp cut sheet');
  // A frame marked Strips whose photo crosses the middle must NOT be cut through a face:
  const cross = { id: 'f-cross', w: 1200, h: 1800, size: 'strip', spots: [{ x: 0.1, y: 0.1, w: 0.8, h: 0.4 }, { x: 0.1, y: 0.55, w: 0.8, h: 0.35 }] };
  assert.equal(booth({ myFrames: [cross], activeFrameId: 'f-cross' }).isDoubleStripDesign(), false, 'never cuts across a photo');
});

for (const [name, fn] of tests) {
  try { await fn(); passed++; console.log('PASS: ' + name); }
  catch (e) { console.error('FAIL: ' + name + '\n  ' + (e && e.stack || e)); process.exitCode = 1; }
}
console.log('\n' + passed + '/' + tests.length + ' passed');
