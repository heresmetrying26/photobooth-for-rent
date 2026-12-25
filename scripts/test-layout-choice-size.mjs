// "Layout choices size" (Setup > Session > Display, and the Layout choices view of the live Resize tool).
//   node scripts/test-layout-choice-size.mjs      exit 1 on a problem
// 1. The size steps, limits and "biggest that fits" wording of protected/src/ui/pick-size.js, run for real on a small fake page.
// 2. The operator's preview may never pick a layout, start a guest or tell the cash box anything.
// 3. The guest tablet gets the size and uses it.
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (...p) => readFileSync(join(ROOT, ...p), 'utf8');
const part = read('protected', 'src', 'ui', 'pick-size.js');
const src = read('protected', 'src', 'booth.src.html');
const built = read('protected', 'booth.html');
const bridge = read('protected', 'src', 'bridge', 'tablet-bridge.js');
const tablet = read('desktop', 'lib', 'guest-bridge.mjs');

// ---- 1. sizes
const store = {}, els = {};
const el = (id) => (els[id] = els[id] || { textContent: '', value: '', setAttribute() { }, classList: { contains: () => false } });
const ctx = vm.createContext({
  Math, parseFloat, String, Number, console, requestAnimationFrame: (f) => f(),
  localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } },
  document: { getElementById: (id) => (['pickOverlay', 'pickGrid'].includes(id) ? null : el(id)), querySelectorAll: () => [], body: { classList: { contains: () => false } } }
});
vm.runInContext(part, ctx);
const run = (s) => vm.runInContext(s, ctx);
assert.equal(run('getUiPickScale()'), 1, 'a booth that never set it keeps the normal size');
assert.equal(run('pickThumbH()'), 420, 'the normal size keeps the light 420 px sample pictures');
assert.equal(run("pickThumbSigH()"), '', 'the normal size keeps the saved sample pictures');
run('stepUiPickScale(1)'); assert.equal(run('getUiPickScale()'), 1.1);
run('stepUiPickScale(-1); stepUiPickScale(-1)'); assert.equal(run('getUiPickScale()'), 0.9);
run('applyUiPickScale(99)'); assert.equal(run('getUiPickScale()'), 3);
run('applyUiPickScale(0.1)'); assert.equal(run('getUiPickScale()'), 0.7);
run('applyUiPickScale("x")'); assert.equal(run('getUiPickScale()'), 1);
// 180% chosen, but this screen fits 162%: say so, + does nothing, and the first tap on - is seen at once (160%)
run('var pickOpen = true; applyUiPickScale(1.8); pickFitK = 1.62; syncPickSizeUi()');
assert.equal(els.lebPickVal.textContent, '162%');
assert.match(els.lebPickHint.textContent, /biggest that fits/);
run('stepUiPickScale(1)'); assert.equal(run('getUiPickScale()'), 1.8);
run('stepUiPickScale(-1)'); assert.equal(run('getUiPickScale()'), 1.6);
// a guest tablet fits the cards itself, so the laptop's own screen does not limit it
run('var tabletGuestOpen = function () { return true; }; applyUiPickScale(1.8); pickFitK = 1.2');
assert.equal(run('pickSizeCapped()'), false);

// ---- 2. the preview is only for looking
const body = (text, name) => { const a = text.indexOf('function ' + name + '('); assert(a >= 0, name); return text.slice(a, a + 700); };
assert.match(body(src, 'finishPick'), /if \(pickPreviewOn \|\| lebChoices\) return;/, 'a tap in the preview must not pick a layout');
assert.match(body(src, 'beginGuestFlow'), /if \(pickPreviewOn\) closeLayoutEditor\(/, 'a guest who starts must get the real choice screen');
const sends = src.match(/^.*cashSend\('template_selection'\).*$/gm) || [];
assert.equal(sends.length, 3);
sends.forEach((l) => assert.match(l, /!pickPreviewOn/, 'the preview must not tell the cash box'));
assert.match(src, /pickOpen && !pickPreviewOn\) return balCmd \? \['template_selection'/);
assert.match(body(part, 'closePickPreview'), /pickResolve = null;[\s\S]*finishPick\(null\)/, 'closing the preview must not cancel a guest');
assert(!/^\s{0,6}(const|let) /m.test(part), 'top-level names in pick-size.js must be var (initUiScale runs while the page starts)');
for (const id of ['pickSizeBlock', 'pickSizeLiveBtn', 'pickSizeLayoutBtn', 'lebViewTabs', 'lebPickRange']) assert(built.includes('id="' + id + '"'), id + ' missing in protected/booth.html (run npm run build)');

// ---- 3. guest tablet
assert.match(bridge, /o\.pick = typeof getUiPickScale === 'function' \? getUiPickScale\(\) : 1;/);
assert.match(tablet, /function fitChoices\(st\)/);
assert.match(tablet, /fitChoices\(st\);/);
console.log('OK: layout choices size');
