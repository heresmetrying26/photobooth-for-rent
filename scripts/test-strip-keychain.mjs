// Strips and keychains on one sheet (protected/src/ui/strip-keychain.js): real size, cut in two, same or different photos, saved with the setup.
import assert from 'node:assert/strict'; import { readFileSync } from 'node:fs'; import vm from 'node:vm';
const part = readFileSync(new URL('../protected/src/ui/strip-keychain.js', import.meta.url), 'utf8'), html = readFileSync(new URL('../protected/booth.html', import.meta.url), 'utf8');
const plain = (v) => JSON.parse(JSON.stringify(v)); let groups = 0; const ok = (t) => { groups++; console.log('ok  ' + t); };
const fn = (name) => { const i = html.indexOf(name); assert(i > 0, 'not found: ' + name); let d = 0, j = html.indexOf(') {', i) + 2; for (let k = j; k < html.length; k++) { if (html[k] === '{') d++; else if (html[k] === '}' && !--d) return html.slice(i, k + 1); } };
const F = { big: { id: 'big', w: 600, h: 1800, n: 3 }, key: { id: 'key', w: 600, h: 1800, n: 3, size: 'key' }, four: { id: 'ready:strip4', isReady: true, w: 600, h: 1800, n: 4 }, grid: { id: 'grid', w: 1200, h: 1800, n: 4 } };
const box = (over) => { const c = { console, Math, Number, JSON, String, currentLayout: 'framesheet', sheetSize: '4x6', sheet: { orient: 'portrait', items: [] }, document: { querySelectorAll: () => [], getElementById: () => null },
  paperFor: (k) => ({ '4x6': { w: 101.6, h: 152.4 }, A4: { w: 210, h: 297 } })[k], sheetPaper: () => c.paperFor(c.sheetSize), SW: () => Math.round(c.sheetPaper().w / 25.4 * 300), SH: () => Math.round(c.sheetPaper().h / 25.4 * 300),
  sheetPieceById: (id) => Object.values(F).find((f) => f.id === id) || null, isStripFrame: (f) => f.w / f.h < 0.45, isStripPiece: (f) => !!f && f.w / f.h < 0.45, pieceShotCount: (f) => f.n, activeFrame: () => c.af, myFrames: Object.values(F),
  liveSheetItems: () => c.sheet.items.filter((i) => c.sheetPieceById(i.f)), framesChanged() {}, readySheetPiece: () => F.four, frameById: (id) => c.sheetPieceById(id), selItem: -1, ...over };
  vm.createContext(c); vm.runInContext(part, c); const i = html.indexOf('      var SHEET_PATTERNS = ['); vm.runInContext(html.slice(i, html.indexOf('      ];', i) + 8), c);
  for (const n of ['function patternCells(p)', 'function sheetItemSize(it)', 'function fitItem(f, r, cell)', 'function sheetFrameIds()', 'function gridCells(n)', 'function assignCells(cells, frames, strict)', 'function framesFromIds(ids)', 'function applyPattern(pid, ids)', 'function bestPatternFor(ids)']) vm.runInContext(fn(n), c);
  return c; };
const mm = (px) => Math.round(px / 300 * 254) / 10;

{ const c = box(); c.applyPattern('strip-key', ['big', 'ready:strip4']); let [a, b] = c.sheet.items;
  assert.equal(c.sheet.cut, true, 'cut is on with this arrangement'); assert.deepEqual([a.f, a.s, a.cx, a.k], ['big', 0.5, 0.25, undefined], 'the strip fills its half'); assert.deepEqual([b.f, b.k, b.cx, b.cy], ['ready:strip4', 1, 0.75, 0.5]);
  let z = c.sheetItemSize(b); assert.deepEqual([mm(z.fw), mm(z.fh)], [25, 75], 'real size'); c.keySizeMm = c.cleanKeySize({ w: 23.5, h: 74.3 }); z = c.sheetItemSize(b); assert.deepEqual([mm(z.fw), mm(z.fh)], [23.5, 74.3]); assert.equal(c.keySizeText(), '2.35\u00d77.43 cm');
  c.sheetSize = 'A4'; z = c.sheetItemSize(b); assert.deepEqual([mm(z.fw), mm(z.fh)], [23.5, 74.3], 'the same on any sheet'); c.sheetSize = '4x6';
  c.applyPattern('strip-2key', ['big', 'ready:strip4']); assert.deepEqual(plain(c.sheet.items.map((i) => i.f)), ['big', 'ready:strip4', 'ready:strip4'], 'both keychains take the other template'); c.applyPattern('strip-key', ['big']); assert.deepEqual(plain(c.sheet.items.map((i) => [i.f, i.k])), [['big', null], ['big', 1]].map(([f, k]) => k ? [f, k] : [f, null]), 'one template: the same design twice');
  c.applyPattern('strip-key', ['key', 'big']); assert.deepEqual(plain(c.sheet.items.map((i) => i.f)), ['big', 'key'], 'a template marked Keychain takes the keychain place');
  assert.equal(c.bestPatternFor(['big', 'key']), 'strip-key', 'ticking another frame keeps the arrangement'); c.applyPattern('two-strips', ['big']); assert.equal(c.sheet.cut, undefined, 'other arrangements are not cut by themselves'); assert.notEqual(c.bestPatternFor(['big', 'key']), 'strip-key', 'never picked by itself');
  ok('Strip + keychain: the strip fills its half, the keychain has its real size'); }
{ const c = box(); c.sheet.items = [{ f: 'big', cx: 0.25, cy: 0.5, s: 0.5, r: 0 }, { f: 'key', cx: 0.75, cy: 0.5, s: 0.5, r: 0 }];
  assert.equal(c.itemIsKey(c.sheet.items[1]), true, 'the template says keychain'); c.sheet.items[1].k = 0; assert.equal(c.itemIsKey(c.sheet.items[1]), false, 'this one not'); c.sheet.items[1] = { ...c.sheet.items[1], f: 'grid', k: 1 }; assert.equal(c.itemIsKey(c.sheet.items[1]), false, 'only strips');
  c.currentLayout = 'myframe'; c.af = F.key; assert.equal(c.keyFrameOn(), true); c.af = F.big; assert.equal(c.keyFrameOn(), false); c.af = { ...F.grid, size: 'key' }; assert.equal(c.keyFrameOn(), false);
  ok('the switch works per template and per piece, for uploaded frames and ready designs'); }
{ const c = box(), two = [{ f: 'big', cx: 0.25, cy: 0.5, s: 0.5, r: 0 }, { f: 'ready:strip4', cx: 0.75, cy: 0.5, s: 0.5, r: 0 }];
  c.sheet.items = two; assert.equal(c.sheetCutsInTwo(), false, 'off unless asked: existing collages stay whole'); c.sheet.cut = true; assert.equal(c.sheetCutsInTwo(), true);
  c.sheet.keychain = true; assert.equal(c.sheetCutsInTwo(), false); delete c.sheet.keychain; c.sheet.orient = 'landscape'; assert.equal(c.sheetCutsInTwo(), false); c.sheet.orient = 'portrait'; c.sheetSize = 'A4'; assert.equal(c.sheetCutsInTwo(), false); c.sheetSize = '4x6';
  c.sheet.items = [...two, { f: 'big', cx: 0.5, cy: 0.5, s: 0.2, r: 0 }]; assert.equal(c.sheetCutsInTwo(), false, 'never through a picture in the middle'); c.sheet.items = [two[0]]; assert.equal(c.sheetCutsInTwo(), false, 'one side empty');
  assert(/if \(k === 'framesheet'\) return typeof sheetCutsInTwo === 'function' && sheetCutsInTwo\(\);/.test(fn('function isDoubleStripDesign(key)')), 'the printer, the cut and the reprint all ask this');
  ok('cut in two only when asked, on a portrait 4x6 with nothing in the middle'); }
{ const c = box(); c.sheet.items = [{ f: 'big', cx: 0.25, cy: 0.5, s: 0.5, r: 0 }, { f: 'ready:strip4', cx: 0.75, cy: 0.3, s: 0.2, r: 0, k: 1 }, { f: 'big', cx: 0.75, cy: 0.75, s: 0.2, r: 0, k: 1 }];
  assert.equal(c.sheetShotCountOf(c.sheet, '4x6'), 4); c.sheet.sep = true; assert.equal(c.sheetShotCountOf(c.sheet, '4x6'), 7, '3 left, then 4 on the right'); assert.deepEqual(plain(c.sheetPhotoStarts(c.sheet, '4x6')), [0, 3, 3]);
  const shots = [1, 2, 3, 4, 5, 6, 7]; assert.deepEqual(plain(c.sheetItemShots(c.sheet.items[1], shots)), [4, 5, 6, 7]); assert.deepEqual(plain(c.sheetItemShots(c.sheet.items[0], shots)), shots); assert.deepEqual(plain(c.sheetItemShots(c.sheet.items[1], [1, 2])), [1, 2], 'fewer photos than planned: never empty boxes');
  ok('same photos on both sides, or different ones'); }
{ const c = box(); assert.equal(c.cleanKeySize({ w: 25, h: 75 }), null, 'the standard size is not stored'); for (const bad of [null, {}, { w: 5, h: 75 }, { w: 90, h: 30 }, { w: 'x', h: 70 }]) assert.equal(c.cleanKeySize(bad), null);
  assert.deepEqual(plain(c.sheetItemCopy({ f: 'a', cx: 1, cy: 1, s: 1, k: 1 })), { f: 'a', cx: 1, cy: 1, s: 1, r: 0, k: 1 }); assert.deepEqual(plain(c.sheetItemCopy({ f: 'a', cx: 1, cy: 1, s: 1 })), { f: 'a', cx: 1, cy: 1, s: 1, r: 0 }, 'older sheets are saved as before'); assert.deepEqual(plain(c.sheetOptsTo({ cut: true }, { sep: true })), { sep: true });
  assert(!/items: \((?:sheet|p)\.items \|\| \[\]\)\.map\(function \(it\) \{ return \{ f:/.test(html), 'every copy of a sheet keeps the new switches');
  ok('saved with the setup; setups from before do not change'); }
{ // the arranged sheet stays for every guest
  assert(!/loadSheetPreset\(setupActiveSheetPresetId, true\)/.test(html), 'the stored preset is not put over the arranged sheet after a guest'); assert(/setupSheetBack\(\);      \/\/ a guest picked another collage/.test(html), 'and it is put back when a guest used another one');
  const c = box({ activeSheetPresetId: 'A', sheetPresets: [{ id: 'A', items: [], paper: '4x6' }, { id: 'B', paper: 'A4', pattern: 'one', items: [{ f: 'big', cx: 0.5, cy: 0.5, s: 0.5, r: 0 }] }], SHEET_SIZES: ['4x6', 'A4'], cloneFrameOverlays: (o) => o || [], buildSheetPatterns() {}, buildFramePick() {}, buildSheetPresetUI() {}, selFrameOv: -1, setupSheetKeep: null, setupActiveSheetPresetId: 'A' });
  for (const n of ['function presetById(id)', 'function setupSheetBack()', 'function presetNow(p)', 'function loadSheetPreset(id, skipSave)']) vm.runInContext(fn(n), c);
  c.applyPattern('strip-key', ['big']); const mine = JSON.stringify(c.sheet); c.setupSheetBack(); c.loadSheetPreset('A', true); assert.equal(JSON.stringify(c.sheet), mine, 'its own preset: the latest arrangement');
  c.loadSheetPreset('B', true); assert.equal(c.sheet.pattern, 'one'); assert.equal(c.sheet.cut, undefined); assert.equal(c.sheetSize, 'A4'); c.setupSheetBack(); assert.equal(JSON.stringify(c.sheet), mine); assert.deepEqual([c.sheetSize, c.activeSheetPresetId], ['4x6', 'A']); assert.equal(c.presetNow(c.sheetPresets[0]).cut, true); assert.equal(c.presetNow(c.sheetPresets[1]).id, 'B');
  ok('the collage arranged in Setup comes back after every guest'); }
console.log('OK: strips and keychains (' + groups + ' groups).');
