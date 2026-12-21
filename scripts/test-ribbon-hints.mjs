// Ribbon-saving notes for dye-sub printers (client 2026-12-19: iPad + Mitsubishi CPD80D, ribbon ran out with half the paper left).
//  - The Best / Normal / Draft buttons never reach a dye-sub printer (the print helper leaves its driver settings alone), so the
//    page says so instead of promising "the driver's best quality".
//  - The reprint dialog tells the operator that an odd number of 4x6 copies can leave half a ribbon panel unused.
//  - "1 full strip per sheet" no longer reads as if it controlled ribbon use.
//  - The iPad AirPrint guard grows with the page count instead of cutting a long job off at a flat 60 s.
// Runs the real code from protected/booth.html / ViewController.swift.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = process.cwd();
const html = fs.readFileSync(path.join(ROOT, 'protected/booth.html'), 'utf8');
const swift = fs.readFileSync(path.join(ROOT, 'ios/photobooth4u/ViewController.swift'), 'utf8');
let passed = 0;
function test(name, fn) { fn(); console.log('PASS:', name); passed++; }

// Pull a piece of the page's own source between two markers.
function slice(from, to, label) {
  const a = html.indexOf(from);
  assert(a > 0, label + ': start marker found');
  const b = html.indexOf(to, a + from.length);
  assert(b > a, label + ': end marker found');
  return html.slice(a, b + to.length);
}

const reLine = html.match(/const DYE_SUB_PRINTER_RE = .*;/);
assert(reLine, 'dye-sub name pattern found');
const noteFn = slice('function dyeSubQualityNote(name) {', "'.');\n      }", 'quality note');
const sandbox = vm.createContext({});
vm.runInContext(reLine[0].replace('const DYE_SUB_PRINTER_RE', 'var DYE_SUB_PRINTER_RE') + '\nfunction isDyeSubPrinter(name) { return DYE_SUB_PRINTER_RE.test(String(name || \'\')); }\n' + noteFn.replace(/^function dyeSubQualityNote/, 'function dyeSubQualityNote'), sandbox);

test('dye-sub quality note: says the buttons do not change the printer and points to Configure printer', () => {
  const m = sandbox.dyeSubQualityNote('MITSUBISHI CPD80D');
  assert(/do not change this printer/.test(m) && /Configure printer/.test(m), m);
  assert(/Fine quality turns off the ribbon rewind/.test(m), 'Mitsubishi gets the ribbon rewind warning: ' + m);
  const dnp = sandbox.dyeSubQualityNote('DNP DS620');
  assert(/do not change this printer/.test(dnp) && !/Mitsubishi|rewind/.test(dnp), 'other dye-sub makes get no Mitsubishi advice: ' + dnp);
  assert(/Fine quality/.test(sandbox.dyeSubQualityNote('CP-D80DW')), 'a printer named by model only is still a Mitsubishi');
});

test('both quality panels use the note for dye-sub printers and keep the old text for ink printers', () => {
  assert(/isDyeSubPrinter\(pname\) && !isInstaxPrinter\(pname\)\)\s*\? dyeSubQualityNote\(pname\)/.test(html), 'Print settings hint');
  assert(html.includes("if (isDyeSubPrinter(pName)) body.appendChild(Object.assign(mkP('panel-hint', dyeSubQualityNote(pName))"), 'per-printer panel');
  assert(html.includes('The driver’s best quality (slowest, most ink). This is how the app has always printed.'), 'ink printers keep their hint');
});

// The ribbon tip block from rpUpdateUI, run with the dialog's own names stubbed.
const tipBlock = slice('var rbEl = rgEl(\'rpRibbonHint\');', "wastes the least.' : '';", 'ribbon tip');
function tip({ copies, label = 'MITSUBISHI CPD80D', kind = 'helper', size = { w: 101.6, h: 152.4, receipt: false }, browserOnly = false, hasPrinter = true }) {
  const el = { hidden: true, textContent: '' };
  const ctx = vm.createContext({
    rgEl: () => el, RG: { copies }, sz: size, hasPrinter, isBrowserOnly: browserOnly,
    pObj: { kind, label }, pVal: 'helper:' + label,
    isInstaxPrinter: (n) => /instax/i.test(n)
  });
  vm.runInContext(reLine[0].replace('const DYE_SUB_PRINTER_RE', 'var DYE_SUB_PRINTER_RE') + '\nfunction isDyeSubPrinter(name) { return DYE_SUB_PRINTER_RE.test(String(name || \'\')); }', ctx);
  vm.runInContext(tipBlock, ctx);
  return el;
}

test('reprint dialog: an odd number of 4x6 copies on a dye-sub printer shows the ribbon tip, an even number does not', () => {
  const one = tip({ copies: 1 });
  assert.equal(one.hidden, false);
  assert(/2 prints of 4x6 for each panel/.test(one.textContent) && /1 copy can leave half a panel unused/.test(one.textContent), one.textContent);
  assert.equal(tip({ copies: 3 }).hidden, false);
  assert(/3 copies can leave/.test(tip({ copies: 3 }).textContent));
  assert.equal(tip({ copies: 2 }).hidden, true);
  assert.equal(tip({ copies: 4 }).textContent, '');
});

test('reprint dialog: no tip for ink printers, other sizes, receipts, Instax, Bluetooth or the browser print dialog', () => {
  assert.equal(tip({ copies: 1, label: 'EPSON L8050' }).hidden, true);
  assert.equal(tip({ copies: 1, size: { w: 127, h: 177.8, receipt: false } }).hidden, true, '5x7');
  assert.equal(tip({ copies: 1, size: { w: 152.4, h: 203.2, receipt: false } }).hidden, true, '6x8');
  assert.equal(tip({ copies: 1, size: { w: 80, h: 200, receipt: true } }).hidden, true, 'receipt');
  assert.equal(tip({ copies: 1, label: '📷 Instax Link (Instax Bluetooth)' }).hidden, true);
  assert.equal(tip({ copies: 1, kind: 'bt' }).hidden, true);
  assert.equal(tip({ copies: 1, browserOnly: true }).hidden, true);
  assert.equal(tip({ copies: 1, hasPrinter: false }).hidden, true);
  assert.equal(tip({ copies: 1, size: { w: 152.4, h: 101.6, receipt: false } }).hidden, false, 'landscape 4x6 counts');
});

test('the "1 strip per sheet" wording no longer reads as a ribbon control, in the reprint dialog and in Print settings', () => {
  assert(!html.includes('1 full strip per sheet'), 'old reprint label gone');
  assert(!html.includes('don&rsquo;t pair 2 side-by-side') && !html.includes('don’t pair 2 side-by-side'), 'old wording gone');
  assert(html.includes('1 strip per sheet (full size). Leave off to print 2 side by side: half the paper and ribbon.'));
  assert(html.includes('id="rpRibbonHint"') && html.includes('.rp-ribbon {'));
});

test('iPad AirPrint: the give-up time grows with the page count and the page count travels with the job', () => {
  assert(swift.includes('pages: Int)] = []'), 'queue carries pages');
  assert(swift.includes('pages: pageCount))'), 'pages filled from the drawn count');
  assert(swift.includes('let guardSecs = min(300.0, 60.0 + 25.0 * Double(max(0, next.pages - 1)))'), 'guard scales with pages');
  assert(swift.includes('DispatchQueue.main.asyncAfter(deadline: .now() + guardSecs, execute: guardWork)'));
  assert(!swift.includes('.now() + 60.0, execute: guardWork'), 'no flat 60 s any more');
  assert(!/pages: drawnCount\)/.test(swift), 'the mutable counter is not captured in the async closure');
  // The same numbers, worked out: 1 page 60 s, 2 pages 85 s, 4 pages 135 s, 12 pages capped at 300 s.
  const g = (n) => Math.min(300, 60 + 25 * Math.max(0, n - 1));
  assert.deepEqual([1, 2, 4, 12].map(g), [60, 85, 135, 300]);
});

console.log(`${passed} passed`);
