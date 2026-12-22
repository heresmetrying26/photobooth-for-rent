// Behaviour tests for Print alignment (Scale / Horizontal / Vertical), per printer, in Print settings.
// Run: node scripts/test-print-alignment.mjs      (no printer or browser needed)
//
// Why: a HiTi P525 client (laptop app, 2-strip 4x6 sheets cut by the printer) saw a white line at the top or bottom of some layouts and a cut
// that was not in the middle (a sliver of one strip on the other). Their old app had "Printer alignment": Scale, Horizontal and Vertical.
// The booth now keeps s (scale %), x and y (mm) with the per-printer Edges and edgeAdjust scales and moves the page, filling what the move
// uncovers with the page's own edge pixels (so a coloured frame never gets a white band).
// What this proves: the real cleanEdges / edgeAdjust / alignFillGaps code, run against stand-in canvases: clamping, where the picture lands
// for a move and a scale, the sideways-layout mapping, and that the gap is filled from the edge rows, not left white.
// What it CANNOT prove: how far the client's printer is really off. That still needs their test prints.
import { strict as assert } from 'node:assert';
import { assemble } from './assemble-booth.mjs';

let passed = 0;
const test = (name, fn) => { try { fn(); passed++; console.log('PASS: ' + name); } catch (e) { console.error('FAIL: ' + name + '\n  ' + (e && e.stack || e)); process.exitCode = 1; } };

const html = assemble().html;
const between = (from, to) => {
  const a = html.indexOf(from), b = a < 0 ? -1 : html.indexOf(to, a);
  assert.ok(a >= 0 && b > a, 'found: ' + from.slice(0, 50));
  return html.slice(a, b);
};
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
  cleanSrc + '\n' + adjSrc + '\n; return { cleanEdges, edgeAdjust, edgesAreSet, alignIsSet };')(
  { createElement: () => fakeCanvas() }, () => { }, { edges }, '4x6', () => false, () => ({ w: 101.6, h: 152.4 }));

// A 4x6 page at 300 dpi: 1200 x 1800, ~11.81 px per mm.
const page = (turned) => { const c = fakeCanvas(); c.width = 1200; c.height = 1800; if (turned) c._pbTurned = true; c.getContext('2d'); return c; };
const ppm = 1800 / 152.4;
const mainDraw = (c) => c._ctx.calls.find(a => a.length === 5);   // the picture itself: drawImage(tmp, x, y, w, h)

test('cleanEdges keeps old saves working and clamps the new fields', () => {
  const { cleanEdges } = make({});
  assert.deepEqual(cleanEdges({ t: 1, b: 0, l: 0, r: 0 }), { t: 1, b: 0, l: 0, r: 0, s: 100, x: 0, y: 0, m: 1.5 });
  assert.deepEqual(cleanEdges({ s: 200, x: -40, y: 3.3 }), { t: 0, b: 0, l: 0, r: 0, s: 110, x: -10, y: 3.5, m: 1.5 });
  assert.equal(cleanEdges({ s: 'x' }).s, 100);
});

// Middle cut (Bongalow 2026-12-13, HiTi P525 strips): how much of each strip the printer's cutter takes where it splits the sheet.
test('Middle cut: not set = 1.5 mm (every saved printer prints as before); 0 to 4 mm in half steps', () => {
  const { cleanEdges } = make({});
  assert.equal(cleanEdges({}).m, 1.5);
  assert.equal(cleanEdges({ t: 2, b: 3 }).m, 1.5, 'an old save without the field');
  assert.equal(cleanEdges({ m: 0 }).m, 0, '0 is kept, not replaced by the default');
  assert.equal(cleanEdges({ m: 0.74 }).m, 0.5);
  assert.equal(cleanEdges({ m: -2 }).m, 0);
  assert.equal(cleanEdges({ m: 9 }).m, 4);
  assert.equal(cleanEdges({ m: 'x' }).m, 1.5);
});

test('Middle cut never moves the page itself: not counted as Edges or alignment, edgeAdjust ignores it', () => {
  const { edgesAreSet, alignIsSet, cleanEdges } = make({});
  assert.equal(edgesAreSet(cleanEdges({ m: 0 })), false);
  assert.equal(alignIsSet(cleanEdges({ m: 3 })), false);
  const a = make({ t: 1, b: 3, l: 1.5, r: 2, m: 1.5 }), b = make({ t: 1, b: 3, l: 1.5, r: 2, m: 0 });
  const ca = page(), cb = page(); a.edgeAdjust(ca); b.edgeAdjust(cb);
  assert.deepEqual(mainDraw(ca).slice(1), mainDraw(cb).slice(1));
});

test('Bongalow 4R promise: Scale 98 % + Vertical +1 mm lands in the same place with any Middle cut', () => {
  const a = make({ s: 98, y: 1 }), b = make({ s: 98, y: 1, m: 0 });
  const ca = page(), cb = page(); a.edgeAdjust(ca); b.edgeAdjust(cb);
  assert.deepEqual(mainDraw(ca).slice(1), mainDraw(cb).slice(1));
});

test('Middle cut in the page: the two-strip sheet uses the printer\'s own value, Reset to 0 keeps it, both settings screens show it', () => {
  assert.match(html, /const midCutMm = cutsSheet \? cleanEdges\(printPrefs && printPrefs\.edges\)\.m : 0;\s*const cutLoss = cutsSheet \? Math\.round\(midCutMm \/ 25\.4 \* dpi\) : 0;/);
  assert.ok(/const e = cleanEdges\(p1Prefs\(\)\.edges\);\s*if \(b\.id === 'edgeAdjReset'\) p1Save\(\{ edges: cleanEdges\(\{ m: e\.m \}\) \}\);/.test(html), 'Print settings Reset keeps it');
  assert.ok(html.includes("saveOptsForPrinter(pName, { edges: cleanEdges({ m: cleanEdges(optsOfPrinter(pName).edges).m }) })"), 'printer card Reset keeps it');
  assert.ok(/if \(cutsSheet\) body\.appendChild\(buildMidCutRow\(/.test(html), 'printer card: only for a printer that cuts the sheet');
  assert.ok(/mcBox\.classList\.toggle\('hidden', !\(paired && selfCuts\)\)/.test(html), 'Print settings: only two strips on a sheet the printer cuts');
  assert.ok(html.includes('<div id="midCutBox" class="hidden"></div>'));
});


test('nothing set: the page is not touched', () => {
  const { edgeAdjust } = make({ t: 0, b: 0, l: 0, r: 0 });
  const c = page(); edgeAdjust(c);
  assert.equal(c._ctx.calls.length, 0);
});

test('Vertical +3 mm moves the whole picture down 3 mm and fills the top from the first row', () => {
  const { edgeAdjust } = make({ y: 3 });
  const c = page(); edgeAdjust(c);
  const m = mainDraw(c);
  assert.equal(m[1], 0); assert.equal(m[2], Math.round(3 * ppm)); assert.equal(m[3], 1200); assert.equal(m[4], 1800);
  const top = c._ctx.calls.find(a => a.length === 9 && a[2] === 0 && a[4] === 1 && a[6] === 0);   // source row 0 stretched into the top band
  assert.ok(top, 'top band filled from the page\'s first row');
  assert.ok(top[8] >= Math.round(3 * ppm), 'band reaches the picture');
  assert.ok(c._pbEdgeDone);
});

test('Horizontal -1 mm moves left (a 2-strip sheet moves against the cutter) and fills the right side', () => {
  const { edgeAdjust } = make({ x: -1 });
  const c = page(); edgeAdjust(c);
  const m = mainDraw(c);
  assert.equal(m[1], -Math.round(ppm));
  const right = c._ctx.calls.find(a => a.length === 9 && a[1] === 1199 && a[3] === 1);
  assert.ok(right, 'right band filled from the last column');
});

test('Scale 98% shrinks about the centre', () => {
  const { edgeAdjust } = make({ s: 98 });
  const c = page(); edgeAdjust(c);
  const m = mainDraw(c);
  assert.equal(m[3], 1176); assert.equal(m[4], 1764);
  assert.equal(m[1], 12); assert.equal(m[2], 18);
});

// Bongalow 2026-12-12 (HiTi P525): Scale 98 % + Vertical +1 mm made portrait 4R right, but landscape layouts (guests pick either at
// the same event) came out off, because the move turned with the layout (+1 mm went sideways). The printer's offset belongs to the paper.
test('a sideways layout gets the same move on the paper as a portrait one (Vertical stays down the paper)', () => {
  const { edgeAdjust } = make({ s: 98, y: 1 });
  const portrait = page(false); edgeAdjust(portrait);
  const landscape = page(true); edgeAdjust(landscape);
  assert.deepEqual(mainDraw(landscape).slice(1), mainDraw(portrait).slice(1));
  const m = mainDraw(landscape);
  assert.equal(m[1], 12); assert.equal(m[2], 18 + Math.round(ppm));
});

test('a sideways layout: Horizontal stays across the paper', () => {
  const { edgeAdjust } = make({ x: 2 });
  const c = page(true); edgeAdjust(c);
  const m = mainDraw(c);
  assert.equal(m[1], Math.round(2 * ppm)); assert.equal(m[2], 0);
});

test('Edges still follow a sideways layout (the edge test is drawn that way)', () => {
  const { edgeAdjust } = make({ t: 2 });
  const c = page(true); edgeAdjust(c);
  const m = mainDraw(c);
  assert.equal(m[1], 0); assert.equal(m[2], 0); assert.ok(Math.abs(m[3] - (1200 - 2 * ppm)) < 1e-6, 'top of the design = right of the sheet'); assert.equal(m[4], 1800);
});

test('the Print alignment hint says it is the same for portrait and landscape', () => {
  assert.match(html, /var ALIGN_HINT = 'Moves or resizes the whole print on the paper, the same way for every layout on this printer, portrait or landscape\. '/);
});

test('Edges alone still leave a white margin (unchanged behaviour)', () => {
  const { edgeAdjust } = make({ t: 2 });
  const c = page(); edgeAdjust(c);
  assert.equal(c._ctx.calls.filter(a => a.length === 9).length, 0, 'no edge fill without alignment');
});

// Bongalow 2026-12-12: the 2×6 printer's edge test came out sideways because a landscape layout was picked in Setup, so its
// TOP / LEFT ... did not match the strips (they stand tall side by side on the 4x6 sheet).
const etSrc = between('function edgeTestSheet(paper, printerName, upright) {', 'let edgeTesting = false;');
function sheetWith(layoutW, layoutH) {
  const made = [];
  const doc = { createElement: () => {
    const cv = { width: 0, height: 0 };
    const ctx = { rotations: [] };
    for (const m of ['fillRect', 'fillText', 'save', 'restore', 'translate', 'drawImage']) ctx[m] = () => { };
    ctx.rotate = (r) => ctx.rotations.push(r);
    cv.getContext = () => ctx; cv._ctx = ctx;
    made.push(cv); return cv;
  } };
  const fn = new Function('document', 'composeCanvas', 'currentLayout', 'shotCanvases', 'PRINT_DPI', etSrc + '\n; return edgeTestSheet;')(
    doc, (l, s) => { s.width = layoutW; s.height = layoutH; }, 'any', [], 300);
  return { fn, made };
}
const paper4R = { w: 101.6, h: 152.4, name: '4R (4×6)' };

test('edge test: a landscape layout still turns the main printer\'s test (unchanged)', () => {
  const { fn, made } = sheetWith(1800, 1200);
  const out = fn(paper4R, 'HiTi P525 (Main)');
  assert.equal(made.length, 3, 'probe, drawing, turned copy');
  assert.equal(out, made[2]);
  assert.equal(made[1].width, 1800, 'drawn landscape, then turned onto the sheet');
});

test('edge test: the 2×6 printer\'s test is drawn tall, like its strips, even with a landscape layout picked', () => {
  const { fn, made } = sheetWith(1800, 1200);
  const out = fn(paper4R, 'HiTi P525 (Secondary)', true);
  assert.equal(made.length, 1, 'no layout probe, no turned copy');
  assert.equal(out, made[0]);
  assert.equal(out.width, 1200); assert.equal(out.height, 1800);
  assert.ok(out._pbEdgeDone, 'still printed without the Edges / alignment settings');
});

test('edge test: the 2×6 printer card asks for the upright test', () => {
  assert.match(html, /edgeTestSheet\(paper, pName, forceStrip === true\)/);
});

test('strip printer card edits (Horizontal / Middle cut / Colour) sync straight into active printPrefs so real prints use them and Auto-print never wipes them', () => {
  assert.ok(html.includes("window._pfReloadIfActive(name)"), 'saveOptsForPrinter reloads active printPrefs');
  assert.ok(html.includes("window._pfReloadColorIfActive(name)"), 'saveColorForPrinter reloads active colorAdj');
  assert.ok(html.includes("window._pfReloadIfActive = function (name)"), '_pfReloadIfActive defined');
  assert.ok(html.includes("if (name && name === liveKey()) loadPrintOptsForPrinter(name)"), 'reloads only when editing the live printer');
  assert.ok(html.includes("if (typeof refreshStripPrinterUI === 'function') refreshStripPrinterUI()"), 'printPrefsChanged keeps strip card in sync');
});

test('Android Direct USB DNP cuts 4x6 double-strip custom frames too (stripCut on isDoubleStripDesign and _pbAutoTwoUp4x6)', () => {
  assert.match(html, /o\.stripCut = !!\(printSize && \(stripTwoUp\(printSize\) \|\| \(typeof isDoubleStripDesign === 'function' && isDoubleStripDesign\(\)\)\) && !sizedPhoto\(\)\);/);
  assert.match(html, /const dnpWo = Array\.isArray\(all\) && all\.some\(cv => cv && cv\._pbAutoTwoUp4x6\) \? Object\.assign\(\{\}, wo, \{ stripCut: true \}\) : wo;/);
});

test('Where prints go marks Strip templates as open now for 4x6 double-strip custom frames', () => {
  assert.match(html, /nowStrip = !!\(\(stripTwoUp\(printSize\) \|\| \(typeof isDoubleStripDesign === 'function' && isDoubleStripDesign\(\)\)\) && !sizedPhoto\(\)\);/);
});

console.log(passed + ' checks passed');
