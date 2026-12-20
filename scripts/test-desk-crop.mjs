// Regression tests for two Photoman / Photographer Desk fixes (2026-12-05):
//  1. Template Maker: a sticker lying over a photo spot is still the box you grab, even while that spot is selected.
//  2. Photographer Desk: Crop & Reframe is findable (Edit photo window, relabelled button) and reachable after Auto-frame
//     (Crop & remake on the result card).
// Run: node scripts/test-desk-crop.mjs
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(join(ROOT, 'protected', 'booth.html'), 'utf8');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('PASS:', name); }
  catch (e) { console.error('FAIL:', name + '\n  ' + ((e && e.message) || e)); process.exitCode = 1; }
}

// The z-index a CSS selector sets in the page (last matching rule wins), or null.
function zOf(selector) {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp('(?:^|[\\s,}])' + esc + '\\s*\\{([^}]*)\\}', 'g');
  let z = null, m;
  while ((m = re.exec(html))) {
    const d = /z-index:\s*(-?\d+)/.exec(m[1]);
    if (d) z = Number(d[1]);
  }
  return z;
}
function slice(startMarker, endMarker) {
  const s = html.indexOf(startMarker);
  assert.ok(s >= 0, 'Missing: ' + startMarker);
  const e = html.indexOf(endMarker, s + startMarker.length);
  assert.ok(e > s, 'Missing: ' + endMarker);
  return html.slice(s, e);
}

// ---- 1. Template Maker stacking ----
test('the canvas draws photo spots, then stickers, then text, then the logo', () => {
  const body = slice('function composePmCanvas(', 'function composeCanvas(');
  const order = ['// 2. Photo spots', '// 3b. Independent Stickers', '// 4. Independent text layers', '// 5. Independent studio'].map((k) => body.indexOf(k));
  order.forEach((i, n) => assert.ok(i >= 0, 'section ' + n + ' missing'));
  assert.deepEqual(order, order.slice().sort((a, b) => a - b), 'draw order changed: ' + order);
});

test('editor boxes stack the same way: spot < sticker < text < logo', () => {
  const [sp, st, tx, lg] = ['.pm-box.kind-spot', '.pm-box.kind-sticker', '.pm-box.kind-text', '.pm-box.kind-logo'].map(zOf);
  [sp, st, tx, lg].forEach((z) => assert.ok(Number.isFinite(z), 'every box kind needs its own z-index'));
  assert.ok(sp < st && st < tx && tx < lg, 'order is ' + [sp, st, tx, lg]);
});

test('a SELECTED photo spot stays below a sticker (it used to jump to z-index 5 and steal the hat)', () => {
  const selSpot = zOf('.pm-box.kind-spot.sel'), sticker = zOf('.pm-box.kind-sticker');
  assert.ok(Number.isFinite(selSpot) && selSpot < sticker, 'selected spot ' + selSpot + ' must be below sticker ' + sticker);
  assert.equal(zOf('.pm-box.sel'), null, '.pm-box.sel must not set a z-index of its own any more');
});

test('a selected box only rises inside its own layer', () => {
  const pairs = [['spot', 'sticker'], ['sticker', 'text'], ['text', 'logo']];
  pairs.forEach(([a, b]) => assert.ok(zOf('.pm-box.kind-' + a + '.sel') < zOf('.pm-box.kind-' + b), a + '.sel must stay below ' + b));
  ['spot', 'sticker', 'text', 'logo'].forEach((k) => assert.ok(zOf('.pm-box.kind-' + k + '.sel') > zOf('.pm-box.kind-' + k), k + '.sel must beat its own unselected box'));
});

test('snap guides stay above every box', () => {
  // .pm-snap-v and .pm-snap-h share one rule ("a, b {"), so read it through the second selector.
  const snap = zOf('.pm-snap-h');
  assert.ok(Number.isFinite(snap) && snap > zOf('.pm-box.kind-logo.sel'), 'snap line z-index ' + snap + ' is hidden behind a box');
});

test('the sticker panel tells the user stickers sit on top of the photos', () => {
  assert.match(slice('id="pmInspSticker"', 'id="pmInspLogo"'), /Stickers always sit on top of the photos/);
});

// ---- 2. Photographer Desk crop ----
test('the old "View & Adjust" is now called Crop & Reframe everywhere the photographer sees it', () => {
  assert.match(html, /id="deskViewBtn"[^>]*>✂ Crop &amp; Reframe<\/button>/);
  assert.match(html, /✂ Crop &amp; reframe before Make print \+ QR/);
  assert.match(html, /id="deskViewTitle">✂ Crop &amp; Reframe Before Print/);
  assert.ok(!/👁️ View &amp; Adjust/.test(html), 'an old "View & Adjust" label is left');
});

test('Edit photo has a Crop & reframe button and shows whether the photo is cropped', () => {
  const ed = slice('id="deskEdOverlay"', 'id="deskViewOverlay"');
  assert.match(ed, /id="deskEdCropBtn"/);
  assert.match(ed, /id="deskEdCropInfo"/);
  assert.match(html, /function deskEdCropInfoSync\(\)/);
  assert.match(html, /deskEdOv\.hidden = false; (?:deskEdMaskUi\(true\); )?deskEdSync\(\); deskEdPaint\(\); deskEdCropInfoSync\(\);/, 'status must refresh when Edit photo opens');
});

test('Crop & Reframe can be opened for one photo from Edit photo and just keeps the crop (no print)', () => {
  assert.match(html, /function deskViewOpen\(original, opts\)/);
  const open = slice('function deskViewOpen(original, opts)', 'function deskViewClose()');
  assert.match(open, /opts\.picks/);
  assert.match(open, /opts\.tpl/);
  assert.match(open, /deskViewSt\.noMake = opts\.noMake === true/);
  assert.match(open, /Done — keep this crop/);
  const confirm = slice("confirmBtn.addEventListener('click', function () {", "var zOut = document.getElementById('deskViewZoomOut')");
  assert.ok(confirm.indexOf('deskViewSt.noMake') >= 0 && confirm.indexOf('deskViewSt.noMake') < confirm.indexOf('deskMake('), 'the noMake branch must run before deskMake');
  assert.match(html, /deskEdCropBtn\.addEventListener\('click'[\s\S]{0,400}noMake: true/);
});

test('the result card has Crop & remake, hidden until there is a print and disabled while printing', () => {
  assert.match(html, /id="deskResReframeBtn"[^>]*>✂ Crop &amp; remake<\/button>/);
  assert.match(html, /rfBtn\.hidden = !deskLastCtx; rfBtn\.disabled = isBusy;/);
});

test('Crop & remake reopens the print’s own photos and frame, and says so if the photo left the list', () => {
  const h = slice("var resReframeBtn = document.getElementById('deskResReframeBtn');", 'deskGrid.addEventListener(');
  assert.match(h, /ctx\.itemIds/);
  assert.match(h, /deskSel = items\.map/);
  assert.match(h, /deskViewOpen\(!!ctx\.isOriginal, \{ tpl: ctx\.isOriginal \? 'solo' : ctx\.tpl \}\)/);
  assert.match(h, /no longer in the list/);
});

test('Auto-frame still waits while a crop window is open (it must not print under the photographer)', () => {
  assert.match(slice('function deskAutoBusy()', 'function deskAutoSoon('), /deskViewOverlay[\s\S]*dvOv\.hidden/);
});

console.log('\nTotal passed:', passed);
if (process.exitCode) console.log('SOME TESTS FAILED');
