// Guards two small Design / guest-sticker additions from a client request (2026-12-04):
//
//   1. "Plain" text style: the first choice in Style on the guest "Decorate your photo" > Add Text screen.
//      Just the text, no pill box, no outline, no shadow, no glow (a name on a boarding pass looked wrong with an effect).
//   2. "Photos shown in the designs" (Design > Ready designs): the sample couple in the previews can be switched to
//      Blank or a face the renter picks (no camera chip in that row; the old "Preview with my camera" button
//      under the preview stays). Preview only.
//
//   node scripts/test-text-style-plain.mjs      exit 1 on a problem
//
// It runs the REAL paintCustomTextLayout() from protected/booth.html against a recording canvas.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(join(ROOT, 'protected/booth.html'), 'utf8');
let failed = 0;
function check(name, fn) {
  try { fn(); console.log('PASS: ' + name); } catch (e) { failed++; console.log('FAIL: ' + name + '\n      ' + e.message); }
}

// ---- 1. Style chips: Plain first, the three old ones kept in order ----
const chipsBlock = (html.match(/<div class="gso-style-chips" id="gsoStyleChips">([\s\S]*?)<\/div>/) || [])[1] || '';
const styles = [...chipsBlock.matchAll(/data-style="([a-z]+)"/g)].map(m => m[1]);
check('Style chips are Plain, Pill Badge, Outline, Neon Glow (Plain first)', () => {
  assert.deepEqual(styles, ['plain', 'pill', 'outline', 'neon']);
});
check('Pill Badge stays the highlighted default', () => {
  assert(/class="gso-style-chip on" data-style="pill"/.test(chipsBlock));
  assert(/let customTextState = \{ font: 'manrope', color: '#ffffff', style: 'pill' \}/.test(html));
});

// ---- 2. The real painter: 'plain' draws only the text ----
const p0 = html.indexOf('function paintCustomTextLayout(');
const p1 = html.indexOf('function drawCustomTextDecorItem(', p0);
assert(p0 >= 0 && p1 > p0, 'Could not find paintCustomTextLayout in protected/booth.html');
function paint(style, color) {
  const calls = [];
  const ctx = {
    save() { calls.push('save'); }, restore() { calls.push('restore'); },
    fill() { calls.push('fill'); }, stroke() { calls.push('stroke'); },
    fillText(t) { calls.push('fillText:' + t); }, strokeText(t) { calls.push('strokeText:' + t); },
    beginPath() { }, moveTo() { }, lineTo() { }, arcTo() { }, closePath() { }, quadraticCurveTo() { }, rect() { }
  };
  // Record every assignment to shadow* / lineWidth / strokeStyle, so "no glow, no shadow" is checked, not assumed.
  for (const k of ['shadowColor', 'shadowBlur', 'shadowOffsetY', 'lineWidth', 'strokeStyle', 'fillStyle', 'font', 'textAlign', 'textBaseline', 'lineJoin']) {
    let v;
    Object.defineProperty(ctx, k, { get() { return v; }, set(x) { v = x; calls.push('set:' + k + '=' + x); } });
  }
  const sandbox = { roundRectPath() { calls.push('roundRectPath'); } };
  vm.createContext(sandbox);
  vm.runInContext(html.slice(p0, p1) + '\nthis.paint = paintCustomTextLayout;', sandbox);
  sandbox.paint(ctx, { text: 'Nazip', font: 'manrope', color, style, fs: 60, bw: 400, bh: 120, fontStr: '800 60px Manrope' });
  return calls;
}
check("'plain' paints only the text: no box, outline, shadow or glow", () => {
  const c = paint('plain', '#ffffff');
  assert(c.includes('fillText:Nazip'), 'the text is drawn');
  assert(!c.includes('roundRectPath') && !c.includes('fill'), 'no pill box');
  assert(!c.some(x => x.startsWith('strokeText')) && !c.includes('stroke'), 'no outline');
  assert(!c.some(x => x.startsWith('set:shadow')), 'no shadow or glow set at all: ' + c.filter(x => x.startsWith('set:shadow')).join(', '));
  assert(c.includes('set:fillStyle=#ffffff'), 'text uses the chosen colour');
});
check("the other three styles still have their effects", () => {
  assert(paint('pill', '#ffffff').includes('roundRectPath'), 'pill has its box');
  assert(paint('outline', '#ffffff').some(x => x.startsWith('strokeText')), 'outline has its stroke');
  assert(paint('neon', '#ff66aa').some(x => x.startsWith('set:shadowBlur')), 'neon has its glow');
});
check("an unknown / missing style also falls back to plain text (old saved designs keep loading)", () => {
  const c = paint('whatever', '#111111');
  assert(c.includes('fillText:Nazip') && !c.includes('roundRectPath') && !c.some(x => x.startsWith('set:shadow')));
});

// ---- 3. Photos shown in the designs ----
check('Design tab has the Photos-shown row: Sample couple / Blank / A face (no camera chip)', () => {
  const row = (html.match(/id="sampleModeChips"[\s\S]*?<\/div>/) || [])[0] || '';
  const kinds = [...row.matchAll(/data-sample="([a-z]+)"/g)].map(m => m[1]);
  assert.deepEqual(kinds, ['couple', 'blank', 'upload']);
  assert(/id="sampleFaceInput"[^>]*accept="image\/\*"/.test(html), 'file picker for the face photo');
});
check('the choice feeds the sample photo and redraws the Ready designs thumbnails', () => {
  assert(/function applySample\(mode, canvas, kind\)/.test(html));
  const body = html.slice(html.indexOf('function applySample(mode, canvas, kind)'));
  const fn = body.slice(0, body.indexOf('if (sampleChips) sampleChips.addEventListener'));
  assert(/previewSample = sampleBlankCanvas\(\)/.test(fn), 'blank = flat canvas as the sample');
  assert(/previewSample = bgProcessedSample\(canvas\)/.test(fn), 'face / camera go through the background swap like before');
  assert(/renderSetupPreview\(\)/.test(fn) && /buildThemeGrid\(\)/.test(fn), 'preview and thumbnails both redraw');
});
check('guest-facing thumbnails (layout picker) still use the drawn couple, not the renter\'s sample', () => {
  const i = html.indexOf('function renderThumbBitmap(');
  assert(/previewSample = null;\s*\/\/ drawn sample couple/.test(html.slice(i, i + 400)));
});

if (failed) { console.log('\n' + failed + ' check(s) failed'); process.exit(1); }
console.log('\nOK: Plain text style and the Photos-shown-in-designs choice are in place.');
