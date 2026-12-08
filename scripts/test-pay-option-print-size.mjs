// Payment option "Print size" (Strips only / 4R only) and the payment screen on the extended-monitor guest screen.
//
//   node scripts/test-pay-option-print-size.mjs      exit 1 on a problem
//
// Report (Bongalow client, laptop + portrait guest monitor): two options, "Strips" P250 and "Classic" P220. After paying for Strips,
// guests still saw the 4R templates. And a tap on START on the guest monitor seemed to do nothing: the payment screen opened only
// on the laptop. Runs the REAL functions from protected/booth.html (the built page) in a bare vm.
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
const cleanPaySrc = extractRange('function cleanPay(p)', '      // Optional self-hosted PayMongo endpoint');

let failed = 0;
function test(name, fn) {
  try { fn(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + (e && e.message)); }
}

function page(opts) {
  const ctx = vm.createContext({});
  vm.runInContext(`
    var currentLayout = 'grid';
    var LAYOUT_DEFS = {
      strip: { kind: 'strip' }, strip4: { kind: 'strip' }, grid: { kind: 'grid' }, land2: { kind: 'landscape' },
      receipt: { kind: 'receipt' }
    };
    function layoutDef(k) { return LAYOUT_DEFS[k] || { kind: /^pm:/.test(k) ? 'pm' : 'frame', strip: k === 'pm:s' }; }
    function isStripLayout(k) { var d = layoutDef(k); if (d.kind === 'pm') return !!d.strip; return d.kind === 'strip'; }
    var FRAMES = {
      s26: { w: 20, h: 60, spots: [] },                               // 2x6 strip frame
      r4: { w: 40, h: 60, spots: [{ x: .1, y: .1, w: .8, h: .8 }] },  // plain 4x6
      dbl: { w: 40, h: 60, spots: [
        { x: .05, y: .05, w: .4, h: .2 }, { x: .55, y: .05, w: .4, h: .2 },
        { x: .05, y: .3, w: .4, h: .2 }, { x: .55, y: .3, w: .4, h: .2 }] }   // two strips on one 4x6, the printer cuts it
    };
    function frameById(id) { return FRAMES[id] || null; }
    function activeFrame() { return FRAMES.s26; }
    function framePairsGeom(f) { return f === FRAMES.dbl; }
    var payOn = ${JSON.stringify(!!opts.payOn)};
    function payActive() { return payOn; }
    var payCfg = { dual: true, options: ${JSON.stringify(opts.options || [])} };
    var sessionPayLabel = ${JSON.stringify(opts.label || '')};
    function payOptionByLabel(l) { return payCfg.options.find(function (o) { return o.label === l; }) || null; }
    var PAY_MODES = ['off', 'qr', 'voucher', 'both'];
    function payTierText(t) { return t; }
    ${sizeFns}
    ${cleanPaySrc}
    this.__fn = { layoutPaySize: layoutPaySize, filterPaySize: filterPaySize, sessionPaySize: sessionPaySize, cleanPay: cleanPay, frameIsDoubleStrip: frameIsDoubleStrip, frames: FRAMES };
  `, ctx);
  return ctx.__fn;
}

const OPTS = [
  { label: 'Strips', price: 250, tier: 'photo', size: 'strip' },
  { label: 'Classic', price: 220, tier: 'photo', size: '4r' },
  { label: 'Any', price: 300, tier: 'all', size: '' }
];
const KEYS = ['strip', 'strip4', 'grid', 'land2', 'receipt', 'frame:s26', 'frame:r4', 'frame:dbl', 'myframe', 'sheet:a', 'framesheet', 'pm:s', 'pm:g'];

test('layoutPaySize: strips, 2x6 frames and two-strip 4x6 designs are strips; sheets and 4x6 frames are 4R; receipts neither', () => {
  const f = page({ payOn: true, options: OPTS });
  const got = Object.fromEntries(KEYS.map(k => [k, f.layoutPaySize(k)]));
  assert.deepEqual(got, {
    strip: 'strip', strip4: 'strip', grid: '4r', land2: '4r', receipt: 'receipt', 'frame:s26': 'strip', 'frame:r4': '4r',
    'frame:dbl': 'strip', myframe: 'strip', 'sheet:a': '4r', framesheet: '4r', 'pm:s': 'strip', 'pm:g': '4r'
  });
});

test('paid for Strips: only strip templates and layouts are offered', () => {
  const f = page({ payOn: true, options: OPTS, label: 'Strips' });
  assert.equal(f.sessionPaySize(), 'strip');
  assert.deepEqual(f.filterPaySize(KEYS), ['strip', 'strip4', 'frame:s26', 'frame:dbl', 'myframe', 'pm:s']);
});

test('paid for Classic (4R): only 4R templates and layouts are offered', () => {
  const f = page({ payOn: true, options: OPTS, label: 'Classic' });
  assert.equal(f.sessionPaySize(), '4r');
  assert.deepEqual(f.filterPaySize(KEYS), ['grid', 'land2', 'frame:r4', 'sheet:a', 'framesheet', 'pm:g']);
});

test('Print size set by hand on a frame wins over its shape (2x2 grid on 4R marked 4R; plain 4R marked Strips)', () => {
  const f = page({ payOn: true, options: OPTS, label: 'Classic' });
  assert.equal(f.layoutPaySize('frame:dbl'), 'strip');
  f.frames.dbl.size = '4r'; f.frames.r4.size = 'strip';
  assert.equal(f.layoutPaySize('frame:dbl'), '4r');
  assert.equal(f.frameIsDoubleStrip(f.frames.dbl), false, 'a frame marked 4R is never cut in two');
  assert.equal(f.layoutPaySize('frame:r4'), 'strip');
  assert.deepEqual(f.filterPaySize(['frame:dbl', 'frame:r4']), ['frame:dbl']);
});

test('an option with Any size, no payment, or payments off: nothing is filtered', () => {
  assert.deepEqual(page({ payOn: true, options: OPTS, label: 'Any' }).filterPaySize(KEYS), KEYS);
  assert.deepEqual(page({ payOn: true, options: OPTS, label: '' }).filterPaySize(KEYS), KEYS);
  assert.deepEqual(page({ payOn: false, options: OPTS, label: 'Strips' }).filterPaySize(KEYS), KEYS);
});

test('cleanPay keeps an option\'s Print size, drops anything else', () => {
  const f = page({ payOn: true, options: [] });
  const c = f.cleanPay({ dual: true, options: [
    { label: 'Strips', price: 250, tier: 'photo', size: 'strip' },
    { label: 'Classic', price: 220, tier: 'photo', size: '4r' },
    { label: 'Old', price: 100, tier: 'photo' },
    { label: 'Bad', price: 100, tier: 'photo', size: 'a4' }
  ] });
  assert.deepEqual(c.options.map(o => o.size), ['strip', '4r', '', '']);
});

test('guest screen (extended monitor) carries a copy of the payment screen that presses the laptop\'s buttons', () => {
  assert.match(html, /id="gPay"/, 'the guest window has a payment sheet');
  const render = extractRange('function guestPayRender()', 'var guestPayQueued');
  assert.match(render, /getElementById\('paySheet'\)/);
  assert.match(html, /new MutationObserver\(\(\) => \{\s*if \(guestPayQueued/, 'the copy follows every change on the laptop');
  const click = extractRange("G.gPay.addEventListener('click'", 'syncGuestUiScale();');
  assert.match(click, /m\.click\(\)/, 'a tap is passed to the same button on the laptop');
});

if (failed) { console.log(failed + ' failed'); process.exit(1); }
console.log('all passed');
