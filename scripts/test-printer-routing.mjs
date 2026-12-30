// Behaviour tests for which printer a template prints on (strip templates vs whole 4R pages).
// Run: node scripts/test-printer-routing.mjs      (no printer or browser needed)
//
// Why: a booth that picked its printer while a strip template was open had the printer saved only for strips ("strip:4x6"),
// so 4R photo templates had no printer: the test prints worked, a real session printed nothing (a toast, then silence).
// What this proves: the lookup rules, and that Printer 1 now saves to the whole-page slot whichever template is open.
// What it CANNOT prove: the on-screen look of the pop-up, or a real print on a HiTi / DNP queue.
import { strict as assert } from 'node:assert';
import { assemble } from './assemble-booth.mjs';

let passed = 0;
const test = (name, fn) => { try { fn(); passed++; console.log('PASS: ' + name); } catch (e) { console.error('FAIL: ' + name + '\n  ' + (e && e.stack || e)); process.exitCode = 1; } };

const html = assemble().html;
const a = html.indexOf('function printerKey(key)');
const b = html.indexOf('function savePrinterMap()', a);
assert.ok(a > 0 && b > a, 'printerKey .. printerFor block found');

// The real functions from the page, with a given saved printer map and "a strip template is open" switch.
function lookup(map, stripOpen) {
  return new Function('printerMap', 'stripTwoUp',
    html.slice(a, b) + '; return { isCutQueueName, wholePrinterFor, printerFor, printerKey };')(map, () => !!stripOpen);
}

test('the client case: printer saved only under the strip slot also prints whole 4R pages', () => {
  const map = { 'strip:4x6': 'HiTi P525 (Main)' };
  assert.equal(lookup(map, true).printerFor('4x6'), 'HiTi P525 (Main)', 'strip template');
  assert.equal(lookup(map, false).printerFor('4x6'), 'HiTi P525 (Main)', '4R photo template used to find no printer');
  assert.equal(lookup(map, false).wholePrinterFor('4x6'), 'HiTi P525 (Main)', 'Printer 1 shows it');
});

test('a dedicated 2x6 cut queue is never used for whole pages', () => {
  for (const n of ['HiTi 2x6 cut', 'DNP 2x6 Strips', 'DS620 Split', 'HiTi P525 2×6']) {
    const map = { 'strip:4x6': n };
    assert.equal(lookup(map, true).printerFor('4x6'), n, n + ' still prints strips');
    assert.equal(lookup(map, false).printerFor('4x6'), '', n + ' must not print a whole 4x6 (it would be cut in half)');
  }
});

test('which printer names count as a cut queue', () => {
  const { isCutQueueName } = lookup({}, false);
  for (const n of ['HiTi 2x6 cut', 'DNP 2x6 Strips', 'HiTi 2 x 6', 'Shinko Split']) assert.equal(isCutQueueName(n), true, n);
  for (const n of ['HiTi P525 (Main)', 'DNP DS620', 'Canon SELPHY CP1300', 'EPSON L8050 Series', 'Printer 12x60', 'Mitsubishi CP-D70DW']) assert.equal(isCutQueueName(n), false, n);
});

test('two different printers: each kind of template uses its own', () => {
  const map = { '4x6': 'HiTi P525 (Main)', 'strip:4x6': 'HiTi 2x6 cut' };
  assert.equal(lookup(map, false).printerFor('4x6'), 'HiTi P525 (Main)');
  assert.equal(lookup(map, true).printerFor('4x6'), 'HiTi 2x6 cut');
});

test('whole printer only: strip templates use it too; nothing saved: no printer', () => {
  assert.equal(lookup({ '4x6': 'HiTi P525 (Main)' }, true).printerFor('4x6'), 'HiTi P525 (Main)');
  assert.equal(lookup({}, true).printerFor('4x6'), '');
  assert.equal(lookup({}, false).printerFor('4x6'), '');
  assert.equal(lookup({}, false).printerFor(''), '');
  assert.equal(lookup({}, false).wholePrinterFor(null), '');
});

test('an explicit whole printer wins over one inferred from the strip slot', () => {
  const map = { '4x6': 'DNP DS620', 'strip:4x6': 'HiTi P525 (Main)' };
  assert.equal(lookup(map, false).wholePrinterFor('4x6'), 'DNP DS620');
});

test('Printer 1 saves to the whole-page slot even while a strip template is open', () => {
  assert.ok(/const cur = printSize \? wholePrinterFor\(printSize\) : '';/.test(html), 'Printer 1 list shows the whole-page printer');
  assert.ok(/const v = printerSelect\.value, k = printSize;/.test(html), 'Printer 1 change handler writes printerMap[printSize], not the strip slot');
  assert.ok(/const v = printerNameInput\.value\.trim\(\), k = printSize;/.test(html), 'typed printer name writes the whole-page slot');
  assert.ok(/const name = wholePrinterFor\(printSize\); if \(!name\) return showToast\('Choose a printer first\.'/.test(html), 'Configure printer opens the whole-page printer');
  assert.ok(!/const v = printerSelect\.value, k = printerKey\(printSize\)/.test(html), 'old strip-slot write is gone');
});

test('pop-up layout: route summary above the cards, strip printer card outside "More printers"', () => {
  const route = html.indexOf('id="printRouteNow"');
  const pick = html.indexOf('id="printerPick"');
  const strip = html.indexOf('id="stripPrinterCard"');
  const more = html.indexOf('id="multiPrinterDetails"');
  assert.ok(route > 0 && route < pick, 'Where prints go summary comes before Printer 1');
  assert.ok(pick < strip && strip < more, 'strip printer card sits between Printer 1 and "More printers"');
  assert.ok(/<details class="pr-card" id="stripPrinterCard" open hidden/.test(html), 'strip card is open by default (hidden until the paper can take strips)');
  assert.ok(!/Same as 4(?:&times;|×)6/.test(html.slice(strip, more)), 'old "Same as 4x6 (auto-split)" wording is gone from the strip card');
  assert.ok(!html.includes('2\\u00d76 Split Strips Printer') && !html.includes('2&times;6 Split Strips Printer') && !html.includes('2×6 Split Strips Printer'), 'old "Split Strips Printer" name is gone');
});

// "Copy all settings from Printer 1" while a strip template is open: it read the strip printer instead of Printer 1.
test('Copy all settings from Printer 1 copies Printer 1, whichever template is open', () => {
  const i = html.indexOf('function copyAllSettingsFromPrinter1('), j = html.indexOf('// Runs fn() with global printSize', i);
  assert.ok(i > 0 && j > i);
  const run = (map, target, size, strip, o = {}) => {
    const out = { opts: {}, colour: {}, slots: Object.assign({}, o.slots) };
    const src = Object.assign({ DNP: { q: 'normal', mediaType: 'dnp-only' }, HiTi: { q: 'draft', mediaType: '' } }, o.opts);
    const done = new Function('printSize', 'wholePrinterFor', 'optsOfPrinter', 'capsChecks', 'saveOptsForPrinter', 'saveColorForPrinter', 'colorOfPrinter', 'driverPaperSaved', 'paperFor',
      'paperChecks', 'paperCheckKey', 'driverPaperMap', 'driverPaperKey', 'saveDriverPaperMap', html.slice(i, j) + '; return copyAllSettingsFromPrinter1;')(
      '4x6', lookup(map, true).wholePrinterFor, (n) => Object.assign({}, src[n]), o.caps || {}, (n, v) => { out.opts[n] = v; }, (n, v) => { out.colour[n] = v; }, (n) => 'colour of ' + n,
      (n, k, s) => out.slots[n + '|' + (s === false ? '' : 'strip:') + k] || '', () => ({}), o.papers || {}, (n) => n, out.slots, (n, k, s) => n + '|' + (s === false ? '' : 'strip:') + k, () => {})(target, size, strip);
    return Object.assign(out, { done });
  };
  const map = { '4x6': 'DNP', 'strip:4x6': 'HiTi' }, slots = { 'DNP|4x6': 'PR (4x6)', 'HiTi|strip:4x6': '6x4-Split' };
  let r = run(map, 'HiTi', '4x6', true, { slots });
  assert.equal(r.done, true); assert.equal(r.opts.HiTi.q, 'normal', 'the strip printer gets the settings of Printer 1'); assert.equal(r.colour.HiTi, 'colour of DNP');
  assert.deepEqual(r.slots, slots, 'the slot that cuts the strips is left alone');
  r = run(map, 'Epson', '4x6', undefined, { slots });
  assert.equal(r.opts.Epson.q, 'normal', 'Printer 2 gets Printer 1, not the strip printer'); assert.equal(r.opts.Epson.mediaType, '', 'a paper type it does not have goes back to Auto');
  assert.deepEqual(r.slots, slots, 'and no paper slot it does not have');
  r = run(map, 'DNP 2', '4x6', undefined, { slots, caps: { 'DNP 2': { state: 'ok', mediaTypes: ['dnp-only'] } }, papers: { 'DNP 2': { paperList: [{ name: 'PR (4x6)' }] } } });
  assert.equal(r.opts['DNP 2'].mediaType, 'dnp-only', 'the same model keeps the paper type'); assert.equal(r.slots['DNP 2|4x6'], 'PR (4x6)', 'and the paper slot');
  assert.equal(run(map, 'Epson', 'A4', undefined, { slots }).slots['Epson|A4'], undefined, 'no 4x6 slot on another paper size');
  assert.equal(run({ 'strip:4x6': 'HiTi 2x6 cut' }, 'Epson', '4x6').done, false, 'no Printer 1: nothing copied, and it says so');
});

console.log(passed + ' passed' + (process.exitCode ? ', some FAILED' : ''));
