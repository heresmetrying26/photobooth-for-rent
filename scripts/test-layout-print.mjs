// Each layout or frame can have its own paper size and printer (protected/src/ui/layout-print.js).
//   node scripts/test-layout-print.mjs      (no browser or printer needed)
// Why: a client's 4R frames turned A4 after a newspaper was set to A4.
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { cleanDevice } from '../netlify/lib/profiles-merge.mjs';

const part = readFileSync(new URL('../protected/src/ui/layout-print.js', import.meta.url), 'utf8');
const page = readFileSync(new URL('../protected/booth.html', import.meta.url), 'utf8');
let passed = 0;
const test = (name, fn) => { try { fn(); passed++; console.log('PASS: ' + name); } catch (e) { console.error('FAIL: ' + name + '\n  ' + (e && e.stack || e)); process.exitCode = 1; } };

function booth(o = {}) {
  const store = Object.assign({}, o.store);
  const env = {
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } },
    document: { getElementById: () => null }, window: {},
    PAPER: { '4x6': [102, 152], A4: [210, 297], '2x6': [51, 152], receipt80: [72, 290] },
    map: o.map || {}, size: o.size || '4x6', printers: o.printers || [],
  };
  const api = new Function('env', `
    var localStorage = env.localStorage, document = env.document, window = env.window, layoutPaperMap = env.map, printSize = env.size, card = 'grid';
    var soloPaper = null, helperOn = true, helper = { printers: env.printers }, btThermalOn = true;
    function paperFor(k) { var p = env.PAPER[k]; return p ? { name: k, w: p[0], h: p[1] } : null; }
    function printSettings() { return Object.keys(env.PAPER); }
    function isReceiptPaper(k) { return /^receipt/.test(k); }
    function layoutCardKey() { return card; }
    function layoutName(k) { return k; } function showToast() {}
    function wifiByName() { return null; } function btProfileName() { return 'BT'; }
    ${part}
    return {
      // What setLayout does with the two hooks.
      open: function (k) { card = k; var own = layoutPaperMap[k]; if (own) { layPaperEnter(); printSize = own; } else layPaperLeave(); return printSize; },
      give: function (v) { layPaperEnter(); layoutPaperMap[card] = v; printSize = v; },
      pick: function (v) { printSize = v; boothPaperPicked(v); },
      printer: function (n) { layPrinters()[card] = n; }, now: layoutPrinterNow,
      solo: function () { soloPaper = '4x6'; }, desk: function () { window._deskActiveCtx = {}; }
    };`)(env);
  return Object.assign(api, { store });
}

test('the client case: a newspaper on A4 leaves the frames on 4R', () => {
  const b = booth();
  b.open('news1'); b.give('A4');
  assert.equal(b.open('frame:a'), '4x6');
  assert.equal(b.open('news1'), 'A4');
  assert.equal(b.open('frame:b'), '4x6');
});
test('a size picked on the Printer step is what the other layouts print on', () => {
  const b = booth({ map: { news1: 'A4' } });
  b.open('news1'); b.pick('4x6');
  assert.equal(b.open('news1'), 'A4');
  assert.equal(b.open('grid'), '4x6');
});
test('a booth where no layout has its own size is left alone', () => {
  const b = booth({ size: 'A4', store: { pb_booth_paper: '4x6' } });
  assert.equal(b.open('grid'), 'A4');
});
test('older settings: an unknown booth paper is not guessed', () => {
  const b = booth({ size: 'A4', map: { news1: 'A4' } });
  b.open('news1');
  assert.equal(b.open('grid'), 'A4');
  assert.equal(b.store.pb_booth_paper, undefined);
});
test('the printer of a frame is used only for that frame, and only when this device has it', () => {
  const b = booth({ printers: ['L8050'] });
  b.open('frame:a'); b.printer('L8050');
  assert.equal(b.now(), 'L8050');
  b.open('frame:b'); assert.equal(b.now(), '');
  b.printer('Gone'); assert.equal(b.now(), '');
});
test('a Bluetooth thermal printer is not used for photo paper', () => {
  const b = booth(); b.printer('BT'); assert.equal(b.now(), '');
  b.pick('receipt80'); assert.equal(b.now(), 'BT');
});
test('the Photoman desk keeps its own printer choice', () => {
  const b = booth({ printers: ['L8050'] }); b.printer('L8050');
  b.solo(); assert.equal(b.now(), '');
  const c = booth({ printers: ['L8050'] }); c.printer('L8050'); c.desk(); assert.equal(c.now(), '');
});
test('the booth page calls the hooks', () => {
  for (const s of ['if (hasMappedPaper) layPaperEnter(); else layPaperLeave();', 'var ownPr = layoutPrinterNow();', 'layPaperLastKey !== layoutCardKey()'])
    assert.ok(page.includes(s), s);
});
test('profiles keep the sizes and printers, and drop bad values', () => {
  const d = cleanDevice({ boothPaper: '4x6', layoutPaperMap: { news1: 'A4', 'frame:abc': '4x6', 'bad key!': 'A4', grid: 5 }, layoutPrinterMap: { 'frame:abc': 'EPSON L8050', solo: 'x'.repeat(121) } });
  assert.deepEqual(d, { boothPaper: '4x6', layoutPaperMap: { news1: 'A4', 'frame:abc': '4x6' }, layoutPrinterMap: { 'frame:abc': 'EPSON L8050' } });
  assert.equal(cleanDevice({ layoutPaperMap: [] }), null);
});
console.log(passed + ' passed');
