// Payment packages (protected/src/ui/pay-packages.js): Strip, 4R photo, Strip + keychain, Keychain only, Receipt.
//
//   node scripts/test-pay-packages.mjs      exit 1 on a problem
//
// Request (client): sell "Strip + keychain" as its own package with its own template, next to Coloured and Receipt, with little change
// for renters. Runs the REAL functions from protected/booth.html and the part file in a bare vm.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const html = read('protected/booth.html'), part = read('protected/src/ui/pay-packages.js'), stripPart = read('protected/src/ui/strip-keychain.js');
const cut = (a, b) => { const i = html.indexOf(a), j = html.indexOf(b, i); assert(i >= 0 && j > i, 'missing in protected/booth.html: ' + a); return html.slice(i, j); };
const plain = (v) => JSON.parse(JSON.stringify(v));
let failed = 0;
const test = (name, fn) => { try { fn(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + (e && e.message)); } };

function page(opts = {}) {
  const c = vm.createContext({ console, setTimeout, setImmediate });
  vm.runInContext(`
    var document = { getElementById: function () { return null; }, querySelector: function () { return null; }, querySelectorAll: function () { return []; } };
    var LAYOUT_DEFS = { strip: { kind: 'strip', name: 'Classic strip', shots: 3 }, strip4: { kind: 'strip', name: 'Strip 4', shots: 4 }, keychain: { kind: 'strip', keychain: true, name: 'Keychain strip' }, keychain4: { kind: 'strip', keychain: true, name: 'Keychain strip 4' }, grid: { kind: 'polaroid', name: 'Polaroid 4' }, receipt: { kind: 'receipt', name: 'Receipt' }, framesheet: { kind: 'frame', name: 'Frame collage' }, myframe: { kind: 'frame' } };
    var boothType = 'photo', currentLayout = 'strip', setupLayout = ${JSON.stringify(opts.setupLayout || 'strip')}, activeFrameId = ${JSON.stringify(opts.activeFrameId || null)};
    var myFrames = ${JSON.stringify(opts.frames || [])}, guestDesigns = [], activeDesignIdx = 0, guestPickOn = ${!!opts.pick}, guestLayoutSet = ${JSON.stringify(opts.gls || [])}, chooseIds = ${JSON.stringify(opts.choose || [])};
    var sheet = { pattern: 'two-strips', orient: 'portrait', items: [], overlays: [] }, sheetSize = 'A4', sheetPresets = [], activeSheetPresetId = null, setupActiveSheetPresetId = null, selItem = -1, layoutPaperMap = {}, pbLayoutSwapAt = 0, printers = {};
    function layoutDef(k) { return LAYOUT_DEFS[k] || { kind: 'frame' }; } function isStripLayout(k) { return layoutDef(k).kind === 'strip'; }
    function layoutTier(k) { return layoutDef(k).kind === 'receipt' ? 'receipt' : 'photo'; } function layoutFitsTier(k, t) { return layoutTier(k) === t; }
    function frameById(id) { return myFrames.filter(function (f) { return f.id === id; })[0] || null; } function activeFrame() { return frameById(activeFrameId) || myFrames[0] || null; } function orderedMyFrames() { return myFrames; }
    function isStripFrame(f) { return f && f.w / f.h < 0.45; } function framePairsGeom() { return false; }
    function isReadySheetId(id) { return /^ready:(strip|strip4|grid)$/.test(id || ''); }
    function sheetPieceById(id) { return frameById(id) || (isReadySheetId(id) ? { id: id, isReady: true, name: layoutDef(id.slice(6)).name, w: 600, h: id === 'ready:grid' ? 900 : 1800 } : null); }
    function isStripPiece(p) { return !!p && p.w / p.h < 0.45; } function pieceShotCount() { return 3; }
    function paperFor(k) { return k === 'A4' ? { w: 210, h: 297 } : { w: 101.6, h: 152.4 }; } function sheetPaper() { return paperFor(sheetSize); }
    function SW() { return Math.round(sheetPaper().w / 25.4 * 300); } function SH() { return Math.round(sheetPaper().h / 25.4 * 300); }
    function liveSheetItems() { return sheet.items.filter(function (i) { return !!sheetPieceById(i.f); }); }
    function presetById(id) { return sheetPresets.filter(function (p) { return p.id === id; })[0] || null; } function presetNow(p) { return p; }
    function applyPattern() { sheet.items = [fitItem(sheetPieceById('ready:strip'), 0, [0, 0, .5, 1])]; }
    function ensureDefaultSheetPreset() { if (!sheetPresets.length) { sheetPresets.push({ id: 'first', name: 'Collage A', paper: sheetSize, pattern: sheet.pattern, items: sheet.items.slice() }); activeSheetPresetId = 'first'; } }
    function cloneFrameOverlays(o) { return plainCopy(o || []); } function plainCopy(v) { return JSON.parse(JSON.stringify(v)); }
    function buildSheetPresetUI() { } function buildLayoutPicker() { } function refreshGuestLayoutChoices() { } function saveLayoutPaperMap() { } function layPrintersSave() { } function layPrinters() { return printers; } function framesChanged() { }
    function mainLayoutKey() { return setupLayout === 'myframe' ? 'frame:' + activeFrameId : setupLayout; } function pickName(k) { var f = /^frame:/.test(k) && frameById(k.slice(6)), p = /^sheet:/.test(k) && presetById(k.slice(6)); return f ? f.name : p ? p.name : layoutDef(k).name || k; }
    var LAYOUT_GROUPS = [{ keys: ['strip', 'strip4', 'keychain', 'keychain4'] }, { keys: ['grid'] }, { keys: ['receipt'] }];
    function payEsc(t) { return String(t); } function payTierText(t) { return t === 'receipt' ? 'Thermal' : t === 'photo' ? 'Coloured' : 'Any layout'; } function peso(n) { return '\\u20b1' + n; }
    var PAY_MODES = ['off', 'qr', 'voucher', 'both'], sessionPayLabel = '', sessionTier = null, changed = 0; function payActive() { return true; } function payChanged() { changed++; } function showToast() { }
    function payOptionByLabel(l) { return payCfg.options.filter(function (o) { return o.label === l; })[0] || null; }
    var payCfg = { dual: true, options: ${JSON.stringify(opts.options || [])} };
    ${cut('      var SHEET_PATTERNS = [', '      function patternCells(p)')}
    ${cut('function fitItem(f, r, cell)', '      // Frames currently ticked for the sheet')}
    ${stripPart}
    ${cut('function frameIsDoubleStrip(f)', '      const LAYOUTS = {')}
    ${cut('function payLayoutChoiceKeys()', 'function renderPayOptionsEditor()')}
    ${cut('function cleanPay(p)', '      // Optional self-hosted PayMongo endpoint')}
    ${cut('function payOptionGroups(opts)', '      // Short guest-facing line for an option')}
    ${part}`, c);
  return c;
}
const ADD = (c, ...kinds) => kinds.forEach((k) => c.payAddPackage(k));
const paid = (c, label, keys) => { c.sessionPayLabel = label; c.sessionTier = c.payOptionByLabel(label).tier; return plain(c.filterPaySize(keys)); };
const MINE = [{ id: 's1', name: 'My strip', w: 600, h: 1800, spots: [] }, { id: 'k1', name: 'My keychain', w: 600, h: 1800, spots: [], size: 'key' }, { id: 'r4', name: 'My 4R', w: 1200, h: 1800, spots: [{ x: .1, y: .1, w: .8, h: .8 }] }];

test('Strip + keychain: one tap makes the option and its template, from the ready strip', () => {
  const c = page(); const open = JSON.stringify([c.setupLayout, c.currentLayout, c.sheetSize]); ADD(c, 'stripkey');
  const o = plain(c.payCfg.options[0]), p = c.presetById(o.layouts[0].slice(6));
  assert.deepEqual([o.label, o.tier, o.size, o.pk], ['Strip + keychain', 'photo', 'stripkey', true]);
  assert.deepEqual([p.name, p.paper, p.pattern, p.cut, p.orient], ['Strip + keychain', '4x6', 'strip-key', true, 'portrait']);
  assert.deepEqual(plain(p.items.map((i) => [i.f, i.k || 0, i.cx])), [['ready:strip', 0, 0.25], ['ready:strip', 1, 0.75]]);
  assert.equal(c.sheetIsCut(p, p.paper), true, 'the strip printer cuts it in two'); assert.equal(c.layoutKeyKind(o.layouts[0]), 'stripkey');
  assert.equal(JSON.stringify([c.setupLayout, c.currentLayout, c.sheetSize]), open, 'what is open in Setup stays');
});
test('the renter’s own strip is used, and a template marked Keychain takes the keychain place', () => {
  const c = page({ frames: MINE, setupLayout: 'myframe', activeFrameId: 's1' }); ADD(c, 'stripkey');
  assert.deepEqual(plain(c.presetById(c.payCfg.options[0].layouts[0].slice(6)).items.map((i) => i.f)), ['s1', 'k1']);
});
test('a second Strip + keychain package uses the same template; its name gets a number', () => {
  const c = page(); ADD(c, 'stripkey', 'stripkey');
  assert.equal(c.sheetPresets.length, 2); assert.deepEqual(plain(c.payCfg.options.map((o) => o.label)), ['Strip + keychain', 'Strip + keychain 2']); assert.equal(c.payCfg.options[0].layouts[0], c.payCfg.options[1].layouts[0]);
});
test('Keychain only: own keychain frame, else the built-in one, else a sheet of the renter’s strip', () => {
  let c = page({ frames: MINE, setupLayout: 'myframe', activeFrameId: 's1' }); ADD(c, 'key'); assert.deepEqual(plain(c.payCfg.options[0].layouts), ['frame:k1']);
  c = page({ setupLayout: 'strip4' }); ADD(c, 'key'); assert.deepEqual(plain(c.payCfg.options[0].layouts), ['keychain4']);
  c = page({ frames: [MINE[0]], setupLayout: 'myframe', activeFrameId: 's1' }); ADD(c, 'key');
  const p = c.presetById(c.payCfg.options[0].layouts[0].slice(6)); assert.equal(p.keychain, true); assert.equal(c.layoutKeyKind('sheet:' + p.id), 'key'); assert.deepEqual(plain(p.items.map((i) => i.f)), ['s1', 's1']);
});
test('a guest who paid for a strip is not offered the keychain templates', () => {
  const c = page({ frames: MINE }); ADD(c, 'strip', '4r', 'stripkey', 'key'); const sk = c.payCfg.options[2].layouts[0], keys = ['strip', 'grid', 'keychain', 'frame:s1', 'frame:k1', 'frame:r4', sk];
  assert.deepEqual(paid(c, 'Strip', keys), ['strip', 'frame:s1']); assert.deepEqual(paid(c, 'Strip + keychain', keys), [sk]); assert.deepEqual(paid(c, 'Keychain only', keys), ['frame:k1']);
});
test('without a keychain package, keychains count as strips as before', () => {
  const c = page({ frames: MINE, options: [{ label: 'Strips', price: 100, tier: 'photo', size: 'strip' }] });
  assert.deepEqual(paid(c, 'Strips', ['strip', 'grid', 'keychain', 'frame:k1']), ['strip', 'keychain', 'frame:k1']);
});
test('a Strips only option that names a keychain layout itself keeps it', () => {
  const c = page({ options: [{ label: 'Combo', price: 150, tier: 'photo', size: 'strip', layouts: ['keychain'] }] }); ADD(c, 'stripkey');
  assert.deepEqual(paid(c, 'Combo', ['strip', 'keychain']), ['keychain']);
});
test('a package’s own template counts even while the open collage holds another sheet', () => {
  const c = page(); ADD(c, 'stripkey'); const k = c.payCfg.options[0].layouts[0]; c.presetNow = () => ({ items: [] }); assert.deepEqual(paid(c, 'Strip + keychain', ['strip', k]), [k]);
});
test('nothing ticked fits the paid size: the guest still gets that size, never the dearer one', () => {
  const c = page({ frames: MINE, setupLayout: 'myframe', activeFrameId: 's1' }); ADD(c, 'stripkey'); c.setupLayout = 'keychain';
  assert.equal(c.payFallbackLayout('strip'), 'frame:s1'); assert.equal(c.payFallbackLayout('4r'), 'frame:r4'); assert.equal(c.payFallbackLayout('stripkey'), c.payCfg.options[0].layouts[0]);
  c.sessionTier = 'receipt'; assert.equal(c.payFallbackLayout('strip'), '');
  const d = page(); ADD(d, 'key'); d.setupLayout = 'keychain'; assert.equal(d.payFallbackLayout('strip'), 'strip'); assert.equal(d.payFallbackLayout('4r'), 'grid');
  assert(/else if \(payUsesKeySize\(\)\) \{/.test(html), 'only with keychain packages on sale');
});
test('4R photo brings a 4R layout when guests have none, and nothing when they have one', () => {
  let c = page(); ADD(c, '4r'); assert.deepEqual(plain(c.payCfg.options[0].layouts), ['grid']); c = page({ setupLayout: 'grid' }); ADD(c, '4r'); assert.deepEqual(plain(c.payCfg.options[0].layouts), []);
});
test('template controls: another strip, another keychain, 1 or 2 keychains; overlays and separate photos stay', () => {
  const c = page({ frames: MINE }); ADD(c, 'stripkey'); const o = c.payCfg.options[0], p = () => c.presetById(o.layouts[0].slice(6)); p().sep = true; p().overlays = [{ a: 1 }];
  c.payChangeTemplate(o, 'strip', 's1'); c.payChangeTemplate(o, 'key', 'ready:strip4'); c.payChangeTemplate(o, 'count', '2');
  assert.deepEqual(plain(p().items.map((i) => [i.f, i.k || 0])), [['s1', 0], ['ready:strip4', 1], ['ready:strip4', 1]]); assert.equal(p().pattern, 'strip-2key'); assert.equal(p().sep, true); assert.deepEqual(plain(p().overlays), [{ a: 1 }]);
  c.payChangeTemplate(o, 'count', '1'); assert.equal(p().items.length, 2);
  const h = c.payKeyTemplateHtml(o, 0); assert(/data-pay-tpl="count"/.test(h)); c.sheetPresets = [c.sheetPresets[0]]; assert(/No strip \+ keychain template yet/.test(c.payKeyTemplateHtml(o, 0)));
});
test('the first collage keeps its ticks, its option, its paper and its printer when a second one is made', () => {
  const c = page({ pick: true, gls: ['strip', 'framesheet'], options: [{ label: 'Collage', price: 200, tier: 'photo', size: '', layouts: ['framesheet'] }] }); c.layoutPaperMap.framesheet = 'A4'; c.printers.framesheet = 'Epson'; ADD(c, 'stripkey');
  assert.deepEqual(plain(c.guestLayoutSet), ['strip', 'sheet:first']); assert.deepEqual(plain(c.payCfg.options[0].layouts), ['sheet:first']); assert.equal(c.layoutPaperMap['sheet:first'], 'A4'); assert.equal(c.printers['sheet:first'], 'Epson');
});
test('a tap while thumbnails are drawn waits until the renter’s own layout is back', () => {
  const c = page(); let ran = 0; c.fn = () => { ran++; }; c.pbLayoutSwapAt = Date.now(); c.payWhenSettled(c.fn); assert.equal(ran, 0); c.pbLayoutSwapAt = 0; c.payWhenSettled(c.fn); assert.equal(ran, 1);
});
test('saved and loaded: the new sizes stay, unknown ones are dropped', () => {
  const c = page(), o = plain(c.cleanPay({ dual: true, options: [{ label: 'A', price: 180, tier: 'photo', size: 'stripkey', pk: true }, { label: 'B', price: 90, tier: 'photo', size: 'key' }, { label: 'C', price: 90, tier: 'photo', size: 'poster' }] }).options);
  assert.deepEqual(o.map((x) => [x.size, x.pk]), [['stripkey', true], ['key', false], ['', false]]);
});
test('payment screen: headings only when Coloured and Receipt are both sold and there are 3 or more options', () => {
  const c = page(), g = (...t) => plain(c.payOptionGroups(t.map((tier) => ({ tier })))); assert.equal(g('photo', 'photo', 'photo', 'photo'), null); assert.equal(g('receipt', 'photo'), null);
  assert.deepEqual(g('receipt', 'photo', 'all', 'photo'), [{ name: 'Coloured', idx: [1, 3] }, { name: 'Receipt', idx: [0] }, { name: 'Any layout', idx: [2] }]);
});
if (failed) { console.error(failed + ' failed'); process.exit(1); }
console.log('OK: payment packages.');
