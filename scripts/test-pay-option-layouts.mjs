// Payment option "Only these layouts": how each frame / layout gets its own price.
//
//   node scripts/test-pay-option-layouts.mjs      exit 1 on a problem
//
// Request (client Alfie): "1 Grid Shot Receipt = 39, 2 Grid Shot Receipt = 45", a price for each frame. Guests pay BEFORE they
// pick a layout, so the price lives on the payment option: one option per frame, each limited to its own layout(s). After paying,
// the guest only sees those layouts. Runs the REAL functions from protected/booth.html (the built page) in a bare vm.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(join(ROOT, 'protected', 'booth.html'), 'utf8');

function extractRange(startMarker, endMarker) {
  const i0 = html.indexOf(startMarker);
  assert(i0 >= 0, 'Missing marker in protected/booth.html: ' + startMarker);
  const i1 = html.indexOf(endMarker, i0);
  assert(i1 > i0, 'Missing end marker in protected/booth.html: ' + endMarker);
  return html.slice(i0, i1);
}

const sizeFns = extractRange('function frameIsDoubleStrip(f)', '      const LAYOUTS = {');
const editorFns = extractRange('function payLayoutChoiceKeys()', 'function renderPayOptionsEditor()');
const cleanPaySrc = extractRange('function cleanPay(p)', '      // Optional self-hosted PayMongo endpoint');

let failed = 0;
function test(name, fn) {
  try { fn(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + (e && e.message)); }
}

function page(opts) {
  const ctx = vm.createContext({});
  vm.runInContext(`
    var currentLayout = 'grid';
    var boothType = 'photo';
    var activeFrameId = ${JSON.stringify(opts.activeFrameId || '')};
    var LAYOUT_DEFS = {
      strip: { kind: 'strip', name: 'Strip' }, grid: { kind: 'grid', name: 'Grid' }, land2: { kind: 'landscape', name: 'Landscape 2' },
      receipt: { kind: 'receipt', name: 'Receipt' }
    };
    var LAYOUT_GROUPS = [{ keys: ['strip'] }, { keys: ['grid', 'land2'] }, { keys: ['receipt'] }];
    function layoutDef(k) { return LAYOUT_DEFS[k] || { kind: 'frame' }; }
    function isStripLayout(k) { return layoutDef(k).kind === 'strip'; }
    var FRAMES = {
      g1: { id: 'g1', name: '1 Grid Shot Receipt', w: 40, h: 60, spots: [{ x: .1, y: .1, w: .8, h: .8 }], tier: 'receipt' },
      g2: { id: 'g2', name: '2 Grid Shot Receipt', w: 40, h: 60, spots: [{ x: .1, y: .1, w: .8, h: .3 }, { x: .1, y: .5, w: .8, h: .3 }], tier: 'receipt' },
      col: { id: 'col', name: 'Coloured 4R', w: 40, h: 60, spots: [{ x: .1, y: .1, w: .8, h: .8 }], tier: 'photo' }
    };
    function frameById(id) { return FRAMES[id] || null; }
    function orderedMyFrames() { return [FRAMES.g1, FRAMES.g2, FRAMES.col]; }
    var sheetPresets = [];
    function presetById(id) { return id === 'a' ? { id: 'a', name: 'Collage A' } : null; }
    function activeFrame() { return FRAMES[activeFrameId] || FRAMES.g1; }
    function framePairsGeom() { return false; }
    function layoutTier(k) {
      if (/^frame:/.test(k)) return (FRAMES[k.slice(6)] || {}).tier || 'photo';
      return layoutDef(k).kind === 'receipt' ? 'receipt' : 'photo';
    }
    function layoutFitsTier(k, tier) { var t = layoutTier(k); return tier === 'receipt' ? (t === 'receipt' || t === 'all') : (t === 'photo' || t === 'all'); }
    function pickName(k) { return /^frame:/.test(k) ? FRAMES[k.slice(6)].name : (/^sheet:/.test(k) ? 'Collage A' : (LAYOUT_DEFS[k] ? LAYOUT_DEFS[k].name : k)); }
    function payEsc(t) { return String(t == null ? '' : t).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
    var payOn = ${JSON.stringify(opts.payOn !== false)};
    function payActive() { return payOn; }
    var payCfg = { dual: ${JSON.stringify(opts.dual !== false)}, options: ${JSON.stringify(opts.options || [])} };
    var sessionPayLabel = ${JSON.stringify(opts.label || '')};
    function payOptionByLabel(l) { return payCfg.options.find(function (o) { return o.label === l; }) || null; }
    var PAY_MODES = ['off', 'qr', 'voucher', 'both'];
    function payTierText(t) { return t; }
    ${sizeFns}
    ${editorFns}
    ${cleanPaySrc}
    this.__fn = {
      sessionPayLayouts: sessionPayLayouts, filterPaySize: filterPaySize, cleanPay: cleanPay, payLayoutKeyExists: payLayoutKeyExists,
      payLayoutChoiceKeys: payLayoutChoiceKeys, payLayoutFitsOption: payLayoutFitsOption, payOptionLayoutKeys: payOptionLayoutKeys,
      payLayoutsSummary: payLayoutsSummary, payLayoutsBoxHtml: payLayoutsBoxHtml, payPruneLayouts: payPruneLayouts, setActive: function (v) { activeFrameId = v; }
    };
  `, ctx);
  return ctx.__fn;
}

// Alfie's two receipt prices, one option each, plus a normal coloured option for everything else.
const OPTS = [
  { label: '1 Grid Receipt', price: 39, tier: 'receipt', layouts: ['frame:g1'] },
  { label: '2 Grid Receipt', price: 45, tier: 'receipt', layouts: ['frame:g2'] },
  { label: 'Coloured', price: 100, tier: 'photo' },
  { label: 'Two frames', price: 60, tier: 'all', layouts: ['frame:g1', 'frame:col', 'strip'] }
];
const KEYS = ['strip', 'grid', 'receipt', 'frame:g1', 'frame:g2', 'frame:col', 'myframe', 'sheet:a'];

test('cleanPay keeps an option\'s layouts, drops junk and repeats, never more than 60', () => {
  const f = page({ options: [] });
  const many = Array.from({ length: 90 }, (_, i) => 'frame:f' + i);
  const c = f.cleanPay({ dual: true, options: [
    { label: 'A', price: 39, tier: 'receipt', layouts: ['frame:g1', 'frame:g1', 'strip', '', 7, null, '<b>x</b>', 'a b'] },
    { label: 'B', price: 45, tier: 'receipt' },
    { label: 'C', price: 45, tier: 'receipt', layouts: 'frame:g1' },
    { label: 'D', price: 45, tier: 'receipt', layouts: many }
  ] });
  assert.deepEqual(Array.from(c.options[0].layouts), ['frame:g1', 'strip']);
  assert.deepEqual(Array.from(c.options[1].layouts), [], 'no list = every layout');
  assert.deepEqual(Array.from(c.options[2].layouts), [], 'not a list = every layout');
  assert.equal(c.options[3].layouts.length, 60);
});

test('paid for the 39 option: only its layout is offered', () => {
  const f = page({ options: OPTS, label: '1 Grid Receipt' });
  assert.deepEqual(Array.from(f.sessionPayLayouts()), ['frame:g1']);
  assert.deepEqual(Array.from(f.filterPaySize(KEYS)), ['frame:g1']);
});

test('paid for the 45 option: only the other layout is offered', () => {
  const f = page({ options: OPTS, label: '2 Grid Receipt' });
  assert.deepEqual(Array.from(f.filterPaySize(KEYS)), ['frame:g2']);
});

test('an option for several layouts offers exactly those (frames and built-in layouts)', () => {
  const f = page({ options: OPTS, label: 'Two frames' });
  assert.deepEqual(Array.from(f.filterPaySize(KEYS)), ['strip', 'frame:g1', 'frame:col']);
});

test('an option with no layouts, no payment, payments off, or single-price mode: nothing is filtered', () => {
  assert.deepEqual(Array.from(page({ options: OPTS, label: 'Coloured' }).filterPaySize(KEYS)), KEYS);
  assert.deepEqual(Array.from(page({ options: OPTS, label: '' }).filterPaySize(KEYS)), KEYS);
  assert.deepEqual(Array.from(page({ options: OPTS, label: '1 Grid Receipt', payOn: false }).filterPaySize(KEYS)), KEYS);
  assert.equal(page({ options: OPTS, label: '1 Grid Receipt', dual: false }).sessionPayLayouts(), null);
});

test('"myframe" (the frame open in the session) counts as its own frame:<id>', () => {
  const f = page({ options: OPTS, label: '1 Grid Receipt', activeFrameId: 'g1' });
  assert.deepEqual(Array.from(f.filterPaySize(['strip', 'myframe'])), ['myframe']);
  f.setActive('g2');
  assert.deepEqual(Array.from(f.filterPaySize(['strip', 'myframe'])), []);
});

test('a deleted frame is not offered, and a list of only deleted layouts means "no list" in the editor', () => {
  const f = page({ options: [{ label: 'Gone', price: 39, tier: 'receipt', layouts: ['frame:deleted'] }], label: 'Gone' });
  assert.equal(f.payLayoutKeyExists('frame:deleted'), false);
  assert.equal(f.payLayoutKeyExists('frame:g1'), true);
  assert.equal(f.payLayoutKeyExists('sheet:a'), true);
  assert.equal(f.payLayoutKeyExists('sheet:nope'), false);
  assert.equal(f.payLayoutKeyExists('strip'), true);
  assert.equal(f.payLayoutKeyExists('nope'), false);
  assert.equal(f.payLayoutsSummary(f.cleanPay({ dual: true, options: [{ label: 'Gone', price: 39, layouts: ['frame:deleted'] }] }).options[0]), 'All layouts');
});

test('editor lists frames first, then collage, then built-in layouts; only those that fit the option\'s Thermal / Coloured choice', () => {
  const f = page({ options: OPTS });
  assert.deepEqual(Array.from(f.payLayoutChoiceKeys()), ['frame:g1', 'frame:g2', 'frame:col', 'framesheet', 'strip', 'grid', 'land2', 'receipt']);
  const thermal = Array.from(f.payLayoutChoiceKeys()).filter(k => f.payLayoutFitsOption(k, { tier: 'receipt' }));
  assert.deepEqual(thermal, ['frame:g1', 'frame:g2', 'receipt']);
  const coloured = Array.from(f.payLayoutChoiceKeys()).filter(k => f.payLayoutFitsOption(k, { tier: 'photo' }));
  assert.deepEqual(coloured, ['frame:col', 'framesheet', 'strip', 'grid', 'land2']);
  assert.equal(Array.from(f.payLayoutChoiceKeys()).filter(k => f.payLayoutFitsOption(k, { tier: 'all' })).length, 8, 'Any layout lists everything');
});

test('changing Thermal / Coloured drops ticked layouts that no longer suit the option', () => {
  const f = page({ options: [] });
  const opt = { tier: 'receipt', layouts: ['frame:g1', 'frame:col', 'strip'] };
  f.payPruneLayouts(opt);
  assert.deepEqual(Array.from(opt.layouts), ['frame:g1']);
  opt.tier = 'all'; opt.layouts = ['frame:g1', 'frame:col'];
  f.payPruneLayouts(opt);
  assert.deepEqual(Array.from(opt.layouts), ['frame:g1', 'frame:col']);
});

test('editor box: summary names the layout, ticks the chosen ones, says when nothing fits', () => {
  const f = page({ options: OPTS });
  const o1 = f.cleanPay({ dual: true, options: OPTS }).options;
  const h1 = f.payLayoutsBoxHtml(o1[0], 0);
  assert.match(h1, /Only these layouts: <span[^>]*>1 Grid Shot Receipt<\/span>/);
  assert.match(h1, /data-key="frame:g1" checked/);
  assert.doesNotMatch(h1, /data-key="frame:g2" checked/);
  assert.doesNotMatch(h1, /data-key="frame:col"/, 'a coloured frame is not listed on a Thermal option');
  assert.match(h1, /pay-opt-lay-clear/, 'Untick all shows once something is ticked');
  const h3 = f.payLayoutsBoxHtml(o1[2], 2);
  assert.match(h3, /Only these layouts: <span[^>]*>All layouts<\/span>/);
  assert.doesNotMatch(h3, /pay-opt-lay-clear/);
  const h4 = f.payLayoutsBoxHtml(o1[3], 3);
  assert.match(h4, /3 layouts/);
});

test('the guest flow really uses it: choices, design list, single-option shortcut, pay card pill, Setup price tags', () => {
  const gck = extractRange('function guestChoiceKeys(', 'function designSlotCandidateKeys(');
  assert.match(gck, /var payLy = sessionPayLayouts\(\);/, 'guestChoiceKeys adds the option\'s layouts');
  assert.match(gck, /var szKeys = filterPaySize\(keys\)/, 'and cuts the list down with filterPaySize');
  assert.match(extractRange('function guestTopDesignOptions(', 'function tierSplitSummary()'), /sessionPaySize\(\) \|\| sessionPayLayouts\(\)/);
  assert.match(html, /topOpts\.length === 1 && \(sessionPaySize\(\) \|\| sessionPayLayouts\(\)\)/);
  assert.match(extractRange('function payLayoutChoose()', 'function payGate()'), /payOptionLayoutKeys\(opt\)/, 'the pay card names the layout');
  assert.match(extractRange('function buildLayoutPicker()', 'const fdwInit'), /refreshLayoutPriceTags\(\)/, 'Setup layout cards show the price');
  assert.match(extractRange('function refreshPayUI()', 'function refreshPayWorkerUI()'), /refreshLayoutPriceTags\(\)/);
});

if (failed) { console.log(failed + ' failed'); process.exit(1); }
console.log('all passed');
