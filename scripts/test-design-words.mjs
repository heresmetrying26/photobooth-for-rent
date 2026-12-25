// "Edit text" for receipt and newspaper designs (protected/src/ui/design-words.js), its box in the design preview
// (ui/design-preview-text.js), and the printed number.
// Run: node scripts/test-design-words.mjs
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(join(ROOT, 'protected', 'booth.html'), 'utf8');
const part = (f) => readFileSync(join(ROOT, 'protected', 'src', 'ui', f), 'utf8');
const cut = (a, b) => { const s = html.indexOf(a); assert.ok(s >= 0, 'missing ' + a); const e = html.indexOf(b, s); assert.ok(e > s, 'missing ' + b); return html.slice(s, e); };
let n = 0;
const test = (name, fn) => { fn(); n++; console.log('PASS:', name); };

function env() {
  let log = [];
  const makeCtx = () => {
    const c = {
      font: '10px x', textAlign: 'left', fillStyle: '#000',
      createRadialGradient: () => ({ addColorStop() {} }),
      measureText(t) { return { width: String(t).length * 0.6 * parseFloat(/([\d.]+)px/.exec(c.font)[1]) }; },
      fillText(t, x, y) {
        if (!String(t)) return;
        const w = c.measureText(t).width, L = c.textAlign === 'left' ? x : c.textAlign === 'right' ? x - w : x - w / 2;
        log.push({ t: String(t), L, R: L + w, y, size: parseFloat(/([\d.]+)px/.exec(c.font)[1]) });
      }
    };
    return new Proxy(c, { get: (o, k) => (k in o ? o[k] : (typeof k === 'string' ? () => {} : undefined)), set: (o, k, v) => { o[k] = v; return true; } });
  };
  const canvas = () => { const x = makeCtx(); return { width: 1, height: 1, getContext: () => x }; };
  const store = {};
  const sb = {
    console, document: { createElement: canvas, getElementById: () => null },
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } },
    folder: 'Party', currentFolderKey: () => sb.folder, sessionNumStorageKey: () => 'photoBoothDrive:' + sb.folder + ':sessionNum',
    layoutDef: (k) => (/^news/.test(k) ? { shots: Number(k.slice(-1)), kind: 'news', wide: k === 'newsw2' } : { shots: k === 'receipt4' ? 4 : 1, color: false, kind: 'receipt' }), currentLayout: 'receipt1',
    labelInput: { value: 'Rice Distribution' }, kickerText: '', receiptCustomNote: '', currentDateLabel: () => '12/25/26',
    receiptTime: () => new Date(2026, 11, 25, 13, 43), sessionNumber: 7, themeArt: [], ART_KEYS: [],
    receiptPrintGrey: false, receiptDigitalColour: false, isOutputTarget: () => false, backdropColor: '#ffffff', textColor: '#000000', lumOf: () => 0.9,
    overlay: null, gifShapeAspect: 0, roundRect() {}, ditherRegion() {}, drawImageCover() {}, scheduleTextPreviewRedraw() {},
    dateInput: { value: '2026-12-25' }, currentFont: '', filterKey: 'none', cropFocus: 'center', offlineOutputScale: () => 1,
    seededRand: (seed) => { let s = seed % 2147483647; if (s <= 0) s += 2147483646; return () => (s = (s * 16807) % 2147483647) / 2147483647; },
    drawSpaced(ctx, t, x, y) { ctx.textAlign = 'center'; ctx.fillText(t, x, y); }
  };
  sb.window = sb;
  vm.createContext(sb);
  vm.runInContext('const RECEIPT_W = 576;\n' + part('newspaper.js') + '\n' + part('receipt-occasions.js') + '\n' + part('design-words.js') + '\n' + cut("var receiptCustomNote = '';", '// ---- Setup controls (Event name section) ----'), sb);
  sb.draw = (style, lay) => { sb.receiptStyle = style; log = []; sb.composeReceipt(lay || 'receipt1', canvas(), [1, 2, 3, 4]); return log; };
  sb.page = (id, lay) => { sb.themeArt = [id]; log = []; sb.composeNewspaper(lay || sb.NP_STYLES[id].lay, canvas(), []); return log.map((l) => l.t); };
  sb.words = (style, lay) => sb.draw(style, lay).map((l) => l.t);
  sb.store = store;
  return sb;
}
const IDS = env().RECEIPT_STYLES.map((s) => s[0]);

test('every receipt design lists its words, without the renter\'s own name in them', () => {
  const sb = env();
  for (const id of IDS) {
    sb.receiptStyle = id;
    const f = sb.rtFields();
    assert.ok(f.length >= 2, id + ' has no words to edit');
    assert.equal(new Set(f.map((x) => x.k)).size, f.length, id + ' lists a box twice');
    assert.ok(!f.some((x) => /rice distribution/i.test(x.d)), id + ' lists the event name');
    assert.ok(!f.some((x) => /12\/25\/26|0007|0001|1:43/.test(x.d)), id + ' has a date, time or number that would change: ' + JSON.stringify(f));
  }
});

test('the words asked for by a client (Daily Gazette) can be changed or left off', () => {
  const sb = env();
  assert.ok(sb.words('gazette').includes('EXTRA EDITION') && sb.words('gazette').includes('VOL. 01 · #0007'));
  sb.receiptTexts = { gazette: { 'EXTRA EDITION': '', 'MEMORIES FOR KEEPS': 'SALAMAT PO', 'VOL. 01 · {no}': 'Print {no}' } };
  const w = sb.words('gazette');
  assert.ok(!w.includes('EXTRA EDITION') && !w.includes('MEMORIES FOR KEEPS'));
  assert.ok(w.includes('SALAMAT PO') && w.includes('Print #0007') && w.includes('PAGE 01 · PRICELESS'));
  assert.ok(sb.words('zine').includes('SPECIAL'), 'another design keeps its own words');
});

test('the same word twice on a receipt has its own box each', () => {
  const sb = env();
  sb.receiptTexts = { classic: { 'FREE~2': 'SOLD OUT' } };
  const w = sb.words('classic');
  assert.equal(w.filter((t) => t === 'FREE').length, 1);
  assert.equal(w.filter((t) => t === 'SOLD OUT').length, 1);
});

test('long words shrink: nothing runs off the paper or over its neighbour', () => {
  for (const id of IDS) for (const lay of ['receipt1', 'receipt4']) {
    const sb = env(); sb.receiptStyle = id; sb.currentLayout = lay;
    const mine = {}; sb.rtFields().forEach((f) => { mine[f.k] = 'MARAMING SALAMAT PO SA INYONG LAHAT NGAYONG PASKO'; });
    sb.receiptTexts = { [id]: mine };
    const L = sb.draw(id, lay).filter((l) => !/^[- ]+$/.test(l.t) && l.t !== 'RICE DISTRIBUTION');
    L.forEach((a, i) => {
      assert.ok(a.L >= 0 && a.R <= 576, id + ' off the paper: ' + JSON.stringify(a));
      L.slice(i + 1).forEach((b) => assert.ok(Math.abs(a.y - b.y) > 0.5 || a.R <= b.L + 1 || b.R <= a.L + 1, id + ' overlap ' + JSON.stringify([a, b])));
    });
  }
});

test('every newspaper design lists its words, each story after its column title', () => {
  const sb = env();
  for (const id of Object.keys(sb.NP_STYLES)) {
    sb.themeArt = [id];
    const f = sb.rtFields(sb.NP_STYLES[id].lay);
    assert.ok(f.length >= 4, id + ' has only ' + f.length + ' boxes');
    assert.equal(new Set(f.map((x) => x.k)).size, f.length, id + ' lists a box twice');
    assert.ok(!f.some((x) => /rice distribution/i.test(x.d)), id + ' lists the event name');
    assert.ok(!f.some((x) => /December 25|DECEMBER 25|Dec 25|0007|0001/.test(x.d)), id + ' has a date or number that would change: ' + JSON.stringify(f.map((x) => x.d)));
  }
  sb.themeArt = ['np-candle-courier'];
  const k = sb.rtFields('news3').map((x) => x.k);
  assert.equal(k.indexOf('story1'), k.indexOf('CAKE REPORT') + 1);
});

test('a newspaper story, headline and small ad can be changed or left off', () => {
  const sb = env(), id = 'np-candle-courier', before = sb.page(id).join(' ');
  assert.ok(/EVERY CANDLE COUNTED/.test(before) && /WANTED/.test(before) && /see p\.2/.test(before));
  sb.receiptTexts = { [id]: { story1: 'Lolo danced and Lola cried.', 'EVERY CANDLE COUNTED': 'LIA IS ONE', WANTED: '' } };
  const after = sb.page(id).join(' ');
  assert.ok(/Lolo danced and Lola cried\./.test(after) && /LIA IS ONE/.test(after));
  assert.ok(!/EVERY CANDLE COUNTED/.test(after) && !/WANTED/.test(after));
  assert.ok(/LOST/.test(after), 'the other words stay');
  sb.kickerText = 'EVERY CANDLE COUNTED';
  assert.ok(/EVERY CANDLE COUNTED/.test(sb.page(id).join(' ')), 'a headline typed in Aa Text is printed as typed');
});

test('design preview: Edit text is there, a receipt has no Keep choice, the colour copy is easy to find', () => {
  const src = readFileSync(join(ROOT, 'protected', 'src', 'booth.src.html'), 'utf8');
  assert.ok(/id="tplEditBtn"/.test(src) && /className = 'theme-edit'/.test(src));
  assert.ok(!/Keep my/.test(src.slice(src.indexOf('} else if (isRcTheme) {'), src.indexOf("LAYOUT_DEFS[design].kind === 'news'"))));
  const at = src.indexOf('id="colourDigitalRow"');
  assert.ok(at > src.indexOf('id="step3"') && at < src.indexOf('id="step4"'), 'in step 2, Layout');
  assert.ok(/id="tplColour"/.test(src), 'and in the design preview');
});

test('saved data is cleaned', () => {
  const sb = env(), c = (o) => JSON.parse(JSON.stringify(sb.rtClean(o)));
  assert.deepEqual(c(undefined), {}); assert.deepEqual(c('x'), {}); assert.deepEqual(c([1]), {});
  assert.deepEqual(c({ gazette: { A: 'b\nc', B: 5 }, 'bad id!': { A: 'x' }, zine: {} }), { gazette: { A: 'b c' } });
  assert.equal(c({ gazette: { A: 'x'.repeat(500) } }).gazette.A.length, 48);
  assert.equal(c({ 'np-bday-bugle': { story1: 'x'.repeat(900) } })['np-bday-bugle'].story1.length, 420);
});

test('the printed number starts again, the photo files keep counting', () => {
  const sb = env();
  sb.localStorage.setItem(sb.sessionNumStorageKey(), '7');
  assert.equal(sb.rtNextNo(), 8);
  sb.rtNoRestart();
  assert.equal(sb.rtNextNo(), 1);
  assert.equal(sb.store[sb.sessionNumStorageKey()], '7', 'the file count is untouched');
  assert.equal(sb.printedNo(8), 1); assert.equal(sb.printedNo(9), 2);
  assert.equal(sb.printedNo(5), 5, 'a reprint of an older photo keeps its number');
  sb.sessionNumber = 8;
  assert.ok(sb.words('gazette').includes('VOL. 01 · #0001'));
  sb.folder = 'Another event';
  assert.equal(sb.printedNo(8), 8, 'only the event it was used on');
});

test('the setting is saved, synced with designs and never shown in the built-in design pictures', () => {
  assert.ok(/receiptTexts: rtClean\(receiptTexts\)/.test(html) && /receiptTexts = rtClean\(s\.receiptTexts\)/.test(html));
  assert.ok(/GUEST_SLOT_KEYS = \[[^\]]*'receiptTexts'/.test(html) && /var DESIGN_KEYS = \[[^\]]*'receiptTexts'/.test(html));
  assert.ok(/receiptTexts = \{\};/.test(cut('function withThemeState(t, fn) {', 'function drawThemeThumb(')));
});
console.log('OK: ' + n + ' design word checks passed');
