// Behaviour tests for the cut line between two strips on one sheet (Setup > Print > "Cut line between the 2 strips": Off / Faint / Clear).
// Run: node scripts/test-cut-line.mjs      (no printer or browser needed)
//
// What this proves: the three modes draw (or do not draw) the line the way Setup describes, a Canon SELPHY (a dye-sub printer WITHOUT a
// cutter) is not treated as a printer that cuts the sheet itself, and DNP / HiTi / Mitsubishi still are (so they get no line).
// What it CANNOT prove: how the line looks on a real print.
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(join(ROOT, 'protected', 'src', 'booth.src.html'), 'utf8');
let passed = 0;
const test = (name, fn) => { try { fn(); passed++; console.log('PASS: ' + name); } catch (e) { console.error('FAIL: ' + name + '\n  ' + (e && e.stack || e)); process.exitCode = 1; } };

// Cut a piece of the booth script: from the first line that contains `start`, to the first later line that is exactly `end`.
function piece(start, end) {
  const lines = html.split('\n');
  const a = lines.findIndex(l => l.includes(start));
  assert.ok(a >= 0, 'not found in booth.src.html: ' + start);
  let b = a;
  if (end !== null) { b = lines.findIndex((l, i) => i > a && l === end); assert.ok(b > a, 'no end line for: ' + start); }
  return lines.slice(a, b + 1).join('\n');
}
const code = [
  piece('var CUT_LINE_MODES', null),
  piece('function cleanCutLine', null),
  piece('function drawStripCutGuide', '      }'),
  piece('const DYE_SUB_PRINTER_RE', null),
  piece('function isDyeSubPrinter', null),
  piece('function isSelphyName', null),
  piece('function printerCutsStripSheet', '      }'),
].join('\n');

function run(printPrefs) {
  const calls = [];
  const ctx = {
    save() { calls.push(['save']); }, restore() { calls.push(['restore']); },
    beginPath() { }, moveTo(x, y) { calls.push(['moveTo', x, y]); }, lineTo(x, y) { calls.push(['lineTo', x, y]); },
    stroke() { calls.push(['stroke']); }, setLineDash(d) { ctx.dash = d; },
    globalAlpha: 1, strokeStyle: '', lineWidth: 0, lineCap: '',
  };
  const sandbox = { printPrefs, ctx, out: null };
  vm.runInNewContext(code + '\nout = { draw: (mode) => drawStripCutGuide(ctx, 1200, 1800, 300, mode), clean: cleanCutLine, cuts: printerCutsStripSheet };', sandbox);
  return { ctx, calls, fns: sandbox.out };
}
const stroked = (r) => r.calls.some(c => c[0] === 'stroke');

test('the default (nothing saved) is Faint, and junk values fall back to Faint', () => {
  const r = run({});
  assert.equal(r.fns.clean(undefined), 'faint');
  assert.equal(r.fns.clean('bold'), 'faint');
  assert.equal(r.fns.clean('off'), 'off');
  assert.equal(r.fns.clean('clear'), 'clear');
});

test('Faint draws the same line as before: 28% grey, 2 px wide at 300 dpi, in the middle', () => {
  const r = run({ cutLine: 'faint' });
  r.fns.draw();
  assert.ok(stroked(r));
  assert.equal(r.ctx.globalAlpha, 0.28);
  assert.equal(r.ctx.strokeStyle, '#555555');
  assert.equal(r.ctx.lineWidth, 2);
  assert.deepEqual(r.calls.filter(c => c[0] === 'moveTo' || c[0] === 'lineTo'), [['moveTo', 600, 0], ['lineTo', 600, 1800]]);
});

test('Clear is darker and thicker than Faint', () => {
  const f = run({ cutLine: 'faint' }); f.fns.draw();
  const c = run({ cutLine: 'clear' }); c.fns.draw();
  assert.ok(stroked(c));
  assert.ok(c.ctx.globalAlpha > f.ctx.globalAlpha * 2);
  assert.ok(c.ctx.lineWidth > f.ctx.lineWidth);
  assert.equal(c.ctx.strokeStyle, '#222222');
  assert.deepEqual(c.calls.filter(x => x[0] === 'moveTo'), [['moveTo', 600, 0]]);
});

test('Off draws nothing at all', () => {
  const r = run({ cutLine: 'off' });
  r.fns.draw();
  assert.equal(r.calls.length, 0);
});

test('an explicit mode wins over the saved setting', () => {
  const r = run({ cutLine: 'off' });
  r.fns.draw('clear');
  assert.ok(stroked(r));
});

test('Canon SELPHY has no cutter, so it is NOT a printer that cuts the sheet (it gets the line)', () => {
  const r = run({});
  for (const n of ['Canon SELPHY CP1500', 'Canon SELPHY CP1300', 'SELPHY CP1200', 'Canon CP1500 (Copy 1)']) {
    assert.equal(r.fns.cuts(n, null), false, n);
    assert.equal(r.fns.cuts('', { name: n, dialog: false }), false, n + ' on Wi-Fi');
  }
});

test('printers that cut the sheet themselves still get no line', () => {
  const r = run({});
  for (const n of ['DNP DS-RX1', 'DP-DS620', 'HiTi P525L', 'Mitsubishi CP-D80DW', 'Citizen CX-02']) assert.equal(r.fns.cuts(n, null), true, n);
});

test('an ink-tank or unknown printer is not a printer that cuts (it gets the line)', () => {
  const r = run({});
  for (const n of ['EPSON L8050 Series', 'Canon G1010 series', 'Microsoft Print to PDF', '']) assert.equal(r.fns.cuts(n, null), false, n || '(no printer)');
});

test('setup wiring: every place that copies the printer options carries cutLine', () => {
  const must = [
    /cutLine: 'faint'/,                                   // printPrefs default
    /cutLine: cleanCutLine\(p\.cutLine\)/,               // saved setup
    /cutLine: cleanCutLine\(o\.cutLine\)/,               // per-printer options
    /cutLine: cleanCutLine\(printPrefs\.cutLine\)/,      // save per printer
    /printPrefs\.cutLine = cleanCutLine\(o\.cutLine\)/,  // load per printer
    /o1\.cutLine !== o2\.cutLine/,                       // second printer differs
    /id="cutLineRow"/, /data-cut="off"/, /data-cut="faint"/, /data-cut="clear"/,
    /printerCutsStripSheet\(_hp2x6, _wpDirect \? _wp2x6 : null\)\) drawStripCutGuide/,
  ];
  for (const re of must) assert.ok(re.test(html), 'missing in booth.src.html: ' + re);
});

console.log(process.exitCode ? 'FAILED' : 'OK: ' + passed + ' tests passed');
