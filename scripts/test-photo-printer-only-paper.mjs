// Behaviour tests for "the paper keeps going back to Receipt 80 mm" (Windows 1.1.148, Epson L8050, every guest).
// Run: node scripts/test-photo-printer-only-paper.mjs      (no printer or browser needed)
//
// Why: a layout tagged B&W / thermal (a built-in B&W receipt layout, a frame tagged thermal, or a guest's "B&W" pick) moved the paper onto
// "Receipt 80 mm" in setLayout(), and refreshPrintUI() fell back to usable[0] (Receipt 80 mm on many codes) or to the roll for a B&W
// receipt layout even with 4x6 saved. On a booth with only a photo printer that printed the strip as a 72 x 290 mm grey receipt page squeezed
// onto the 4x6 sheet, for every guest, and a saved profile brought it back each time.
// What this proves: the real paper-choice code of the page, run against stand-ins for the printer list; photoPrinterOnly() and the rules for
// when a roll may still be chosen; that a booth stuck on a roll with a photo printer is put back on photo paper.
// What it CANNOT prove: the on-screen look, or a real print on the client's L8050.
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

// ---- the real helpers ----
const helperSrc = between('function photoPrinterOnly()', 'function buildPrintCanvas(key)');
const thermalNameSrc = between('function isThermalPrinterName(name)', 'function voucherEventDateStr()');
const isRoll = k => /^receipt/.test(k);
const paperFor = k => (k ? { name: k } : null);

// A device: which paper sizes the code allows, which printers the helper lists, the saved printer map, and the other routes.
function device(o = {}) {
  const printerMap = Object.assign({}, o.map || {});
  const ctx = {
    isBtThermalAvailable: () => !!o.bt && o.btBridge !== false, btThermalOn: !!o.bt, useStation: () => !!o.station, lanStationActive: () => false,
    tierSplitOn: () => !!o.tierPrinter, tierPrinters: { receipt: o.tierPrinter || '', photo: '' },
    printSettings: () => o.sizes || ['receipt80', 'receipt58', '4x6', '2x6'], paperFor, isReceiptPaper: isRoll,
    helperOn: !!o.printers, helper: { ok: true, printers: o.printers || [] }, wifiPrinter: o.wifi || null,
    printerFor: k => printerMap[k] || printerMap['strip:' + k] || '', printerMap,
  };
  const names = Object.keys(ctx);
  const fns = new Function(...names,
    thermalNameSrc + '\nfunction isThermalPrintTarget(k) { return isThermalPrinterName(printerFor(k)); }\n' + helperSrc +
    '; return { photoPrinterOnly, isPhotoPrinterName, isThermalPrinterName };')(...names.map(n => ctx[n]));
  return Object.assign({ ctx, printerMap }, fns);
}

// ---- the paper choice at the top of refreshPrintUI(), as written in the page ----
const pickSrc = between("const usable = sizes.filter(sizeFitsLayout);", "printSizeRow.innerHTML = '';");
function refresh(dev, o) {
  const store = { pb_print_paper: o.saved === undefined ? null : o.saved, pb_print_paper_owner: o.owner === undefined ? null : o.owner };
  const args = {
    sizes: dev.ctx.printSettings(), printSize: o.printSize === undefined ? null : o.printSize, sizeFitsLayout: () => true,
    localStorage: { getItem: k => store[k], setItem: (k, v) => { store[k] = v; } },
    isMobileOS: () => false, isStripLayout: () => !!o.strip, layoutDef: () => o.layout || { kind: 'frame' },
    isReceiptPaper: isRoll, photoPrinterOnly: dev.photoPrinterOnly, isPhotoPrinterName: dev.isPhotoPrinterName,
    printerFor: dev.ctx.printerFor, printerKey: k => (o.strip && !isRoll(k) ? 'strip:' + k : k), printerMap: dev.printerMap,
    savePrinterMap: () => { }, activePrinterName: () => o.printerName || '', is58mmPrinterName: n => !!o.is58 && !!n,
  };
  const names = Object.keys(args);
  const out = new Function(...names, pickSrc + '; return printSize;')(...names.map(n => args[n]));
  return { printSize: out, store };
}

const L8050 = 'EPSON L8050 Series';
const bwReceipt = { kind: 'receipt', color: false };

test('photoPrinterOnly: an Epson on the laptop and nothing thermal', () => {
  assert.equal(device({ printers: [L8050] }).photoPrinterOnly(), true);
  assert.equal(device({ map: { '4x6': L8050 } }).photoPrinterOnly(), true, 'printer saved for 4x6, helper not up yet');
});

test('photoPrinterOnly: any sign of a thermal route says false (those booths keep the old behaviour)', () => {
  assert.equal(device({ printers: [L8050, 'XP-80C'] }).photoPrinterOnly(), false, 'thermal printer listed');
  assert.equal(device({ printers: [L8050], map: { receipt80: 'POS-80' } }).photoPrinterOnly(), false, 'thermal name on the roll');
  assert.equal(device({ printers: [L8050], bt: true }).photoPrinterOnly(), false, 'Bluetooth thermal');
  assert.equal(device({ printers: [L8050], station: true }).photoPrinterOnly(), false, 'Print Station prints elsewhere');
  assert.equal(device({ printers: [L8050], tierPrinter: 'XP-80C' }).photoPrinterOnly(), false, 'B&W printer chosen');
  assert.equal(device({ printers: [L8050], wifi: { name: 'RP80', raw: true } }).photoPrinterOnly(), false, 'raw Wi-Fi thermal');
  assert.equal(device({}).photoPrinterOnly(), false, 'no printer known at all: nothing is assumed');
});

test('photo printer names (never a thermal one)', () => {
  const d = device({});
  for (const n of [L8050, 'EPSON L3210 Series', 'Canon SELPHY CP1500', 'Canon G1010 series', 'DNP DS620', 'HiTi P525L', 'Mitsubishi CP-D70DW']) assert.equal(d.isPhotoPrinterName(n), true, n);
  for (const n of ['XP-80C', 'POS-80', 'EPSON TM-T20II', 'Printer80', 'Microsoft Print to PDF', '', null]) assert.equal(d.isPhotoPrinterName(n), false, String(n));
});

test('the client case: B&W receipt layout, 4x6 saved, only the L8050 -> stays on 4x6 (it went to Receipt 80 mm)', () => {
  const dev = device({ printers: [L8050], map: { receipt80: L8050 } });
  assert.equal(refresh(dev, { printSize: null, saved: '4x6', layout: bwReceipt }).printSize, '4x6');
});

test('control: with the guard switched off the same booth lands on Receipt 80 mm (the reported bug), so the checks above are meaningful', () => {
  const dev = device({ printers: [L8050], map: { receipt80: L8050 } });
  dev.photoPrinterOnly = () => false;
  assert.equal(refresh(dev, { printSize: null, saved: '4x6', layout: bwReceipt }).printSize, 'receipt80');
  assert.equal(refresh(dev, { printSize: null, saved: null, layout: { kind: 'frame' } }).printSize, 'receipt80', 'usable[0]');
});

test('no saved paper: a photo printer booth starts on photo paper, not on usable[0] = Receipt 80 mm', () => {
  const dev = device({ printers: [L8050] });
  assert.equal(refresh(dev, { printSize: null, saved: null, layout: { kind: 'frame' }, strip: true }).printSize, '4x6');
  assert.equal(refresh(dev, { printSize: null, saved: null, layout: bwReceipt }).printSize, '4x6');
});

test('a booth stuck on Receipt 80 mm with the L8050 on it goes back to 4x6, on the same printer', () => {
  const dev = device({ printers: [L8050], map: { receipt80: L8050 } });
  const r = refresh(dev, { printSize: 'receipt80', saved: 'receipt80', layout: { kind: 'frame' }, strip: true });
  assert.equal(r.printSize, '4x6');
  assert.equal(r.store.pb_print_paper, '4x6', 'remembered, so a restart or a profile does not bring the roll back');
  assert.equal(dev.printerMap['strip:4x6'], L8050, 'the L8050 is also set for 4x6 so printing goes on');
});

test('a real thermal booth is untouched: B&W receipt layout still moves onto the roll', () => {
  const dev = device({ printers: ['XP-80C', L8050], map: { receipt80: 'XP-80C', '4x6': L8050 } });
  assert.equal(refresh(dev, { printSize: null, saved: null, layout: bwReceipt }).printSize, 'receipt80');
  assert.equal(refresh(dev, { printSize: null, saved: '4x6', layout: bwReceipt }).printSize, 'receipt80', 'unchanged: a thermal booth routes B&W receipts to the roll');
  assert.equal(refresh(dev, { printSize: 'receipt80', saved: 'receipt80', layout: bwReceipt }).printSize, 'receipt80', 'stays on the roll');
});

test('a thermal printer with an odd name is never moved off its roll', () => {
  const dev = device({ printers: ['Printer80', L8050], map: { receipt80: 'Printer80' } });
  assert.equal(refresh(dev, { printSize: 'receipt80', saved: 'receipt80', layout: bwReceipt }).printSize, 'receipt80');
});

test('nothing known yet (printers not listed, none saved): the old choice is kept', () => {
  const dev = device({});
  assert.equal(refresh(dev, { printSize: null, saved: null, layout: bwReceipt }).printSize, 'receipt80');
});

test('colour receipt layouts and photo layouts: unchanged', () => {
  const dev = device({ printers: [L8050] });
  assert.equal(refresh(dev, { printSize: null, saved: '4x6', layout: { kind: 'receipt', color: true } }).printSize, '4x6');
  assert.equal(refresh(dev, { printSize: '4x6', saved: '4x6', layout: { kind: 'strip' } }).printSize, '4x6');
  assert.equal(refresh(dev, { printSize: '2x6', saved: '2x6', layout: { kind: 'strip' } }).printSize, '2x6');
});

const SELPHY = 'Canon SELPHY CP1500';
test('Android client: the owner tapped Receipt 80 mm herself -> it stays on Receipt 80 mm (it flipped back to the SELPHY every session)', () => {
  const dev = device({ wifi: { name: SELPHY, selphy: true }, map: { receipt80: SELPHY, selphy: SELPHY }, sizes: ['receipt80', 'selphy', '4x6'] });
  assert.equal(dev.photoPrinterOnly(), true, 'the page cannot see her thermal printer');
  const r = refresh(dev, { printSize: 'receipt80', saved: 'receipt80', owner: 'receipt80', layout: bwReceipt });
  assert.equal(r.printSize, 'receipt80');
  assert.equal(r.store.pb_print_paper, 'receipt80');
  assert.equal(refresh(dev, { printSize: 'receipt80', saved: 'receipt80', owner: 'selphy', layout: bwReceipt }).printSize, '4x6', 'a roll she did not pick is still put back');
});

test('Bluetooth thermal switch on but the printer bridge not up yet: not a photo-printer-only booth', () => {
  assert.equal(device({ printers: [L8050], bt: true, btBridge: false }).photoPrinterOnly(), false);
});

test('Receipt 80 mm tapped by the owner is not snapped to 58 mm by a printer-name guess (she could not pick 80 mm at all)', () => {
  const dev = device({ printers: ['XP-80C'], map: { receipt80: 'XP-80C' } });
  const guess = { printerName: '192.168.1.58', is58: true, layout: bwReceipt };
  assert.equal(refresh(dev, Object.assign({ printSize: 'receipt80', saved: 'receipt80', owner: 'receipt80' }, guess)).printSize, 'receipt80');
  assert.equal(refresh(dev, Object.assign({ printSize: 'receipt80', saved: 'receipt80', owner: null }, guess)).printSize, 'receipt58', 'not picked by hand: the old 58 mm upgrade still runs');
});

// ---- setLayout(): the B&W tag no longer pushes a photo-printer booth onto the roll ----
const layoutSrc = (() => {
  const a = html.indexOf('const activeKeyNow = layoutCardKey();');
  const end = html.indexOf("if (typeof refreshTitleUI === 'function') refreshTitleUI();", a);
  const b = html.lastIndexOf('refreshPrintUI();', end);
  assert.ok(a > 0 && b > a, 'setLayout paper block found');
  return html.slice(a, b);
})();
// The booth's own paper, for layouts with no size of their own (ui/layout-print.js).
const boothPaperSrc = between('function boothPaperGet()', '// The owner picked a paper size on the Printer step') + '; var layPaperLastKey = "";';
function setLayoutPaper(dev, o) {
  const args = {
    layoutCardKey: () => 'k', layoutPaperMap: o.mapped ? { k: o.mapped } : {}, paperFor, printSettings: dev.ctx.printSettings,
    localStorage: { getItem: k => (k === 'pb_print_paper_owner' ? (o.owner || null) : null), setItem: () => { } }, isReceiptPaper: isRoll, effectiveLayoutTier: () => o.tier, key: 'myframe',
    printSize: o.printSize, activePrinterName: () => o.printerName || '', is58mmPrinterName: n => !!o.is58 && !!n, photoPrinterOnly: dev.photoPrinterOnly,
  };
  const names = Object.keys(args);
  return new Function(...names, boothPaperSrc + layoutSrc + '; return printSize;')(...names.map(n => args[n]));
}

test('setLayout: a B&W-tagged layout leaves a photo-printer booth on 4x6 (every guest used to land on Receipt 80 mm)', () => {
  const dev = device({ printers: [L8050] });
  assert.equal(setLayoutPaper(dev, { tier: 'receipt', printSize: '4x6' }), '4x6');
  assert.equal(setLayoutPaper(dev, { tier: 'receipt', printSize: '2x6' }), '2x6');
});

test('control: setLayout with the guard switched off moves the photo-printer booth onto Receipt 80 mm (the reported bug)', () => {
  const dev = device({ printers: [L8050] });
  dev.photoPrinterOnly = () => false;
  assert.equal(setLayoutPaper(dev, { tier: 'receipt', printSize: '4x6' }), 'receipt80');
});

test('setLayout: a thermal booth still moves a B&W layout onto its roll, and a colour layout off it', () => {
  const dev = device({ printers: ['XP-80C', L8050] });
  assert.equal(setLayoutPaper(dev, { tier: 'receipt', printSize: '4x6' }), 'receipt80');
  assert.equal(setLayoutPaper(dev, { tier: 'photo', printSize: 'receipt80' }), '4x6');
});

test('setLayout: a paper the operator mapped to this layout is still honoured', () => {
  const dev = device({ printers: [L8050] });
  assert.equal(setLayoutPaper(dev, { tier: 'receipt', printSize: 'receipt80', mapped: '2x6' }), '2x6');
});

test('setLayout: a B&W receipt layout keeps the owner pick of Receipt 80 mm even when the printer name looks 58 mm', () => {
  const dev = device({ printers: ['XP-80C'], map: { receipt80: 'XP-80C' } });
  const g = { tier: 'receipt', printSize: '4x6', printerName: 'POS58', is58: true };
  assert.equal(setLayoutPaper(dev, Object.assign({ owner: 'receipt80' }, g)), 'receipt80');
  assert.equal(setLayoutPaper(dev, g), 'receipt58', 'no owner pick: the name guess still applies');
});

// ---- wifiForSize(): a roll with no printer of its own borrows the other roll's thermal printer (not the Canon default) ----
const twinSrc = between('function wifiForSize(size)', 'function wifiByName(n)');
function wifiFor(map, def, size) {
  const f = new Function('wifiSizeMap', 'wifiDefault', 'printerKey', 'isReceiptPaper', 'isThermalPrinterName',
    twinSrc + '; return wifiForSize;')(map, def, k => k, isRoll, n => /pos|xp-?\d|80|58/i.test(n));
  return f(size);
}
test('Android client: Receipt 58 mm with no printer set prints on the 80 mm thermal, not through Android print on the Canon', () => {
  const canon = { name: 'Canon CP1500', ip: '192.168.1.24', ipp: true, selphy: true };
  const thermal = { name: 'Printer', ip: '192.168.1.30', raw: true };
  assert.equal(wifiFor({ receipt80: thermal }, canon, 'receipt58'), thermal);
  assert.equal(wifiFor({ receipt80: thermal }, canon, 'receipt80'), thermal);
  assert.equal(wifiFor({ receipt80: thermal }, canon, '4x6'), canon, 'photo paper still uses the default');
  assert.equal(wifiFor({ receipt80: canon }, canon, 'receipt58'), canon, 'no thermal anywhere: unchanged');
  const own58 = { name: 'POS-58', ip: '192.168.1.31', raw: true };
  assert.equal(wifiFor({ receipt80: thermal, receipt58: own58 }, canon, 'receipt58'), own58, 'its own printer wins');
});

console.log(passed + ' passed' + (process.exitCode ? ', with failures' : ''));
if (!process.exitCode) console.log('OK');
