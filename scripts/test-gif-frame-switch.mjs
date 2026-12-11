// A GIF (or GIF video) keeps building after its guest is done. With custom frames ("My frame" reads activeFrameId) the next
// guest could pick another frame mid-build, and the GIF drew that frame squeezed into its own size (a client's 2x2 4R frame
// came out stretched into a strip shape). Runs the REAL functions from protected/booth.html in a small mocked scope.
//
//   node scripts/test-gif-frame-switch.mjs      exit 1 on a problem
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(join(ROOT, 'protected', 'booth.html'), 'utf8');

function fnSource(name) {
  const i0 = html.indexOf('function ' + name + '(');
  assert(i0 >= 0, 'missing function ' + name);
  const i1 = html.indexOf('\n      function ', i0 + 10);
  const i2 = html.indexOf('\n      async function ', i0 + 10);
  const end = Math.min(i1 > 0 ? i1 : Infinity, i2 > 0 ? i2 : Infinity);
  return html.slice(i0, end);
}

// ---- 1. The GIF remembers its guest's frame, and every frame-dependent GIF call goes through it ----
assert(/frameId: currentLayout === 'myframe' \? activeFrameId : null/.test(html), 'GIF source must keep the guest\'s frame id');
assert(/try \{ return withGifFrame\(fn\); \} finally \{ gifShapeAspect = prevShape; \}/.test(html), 'withGifSoloShape must draw with the GIF\'s own frame');
assert(/var nSlots = Math\.max\(1, gifShotsNeeded\(key\)\)/.test(html), 'slideshow slot count must use the GIF\'s own frame');
assert(/hasLayD && gifShotsNeeded\(gifSrcLayout\(\)\) === 1/.test(html), 'slideshow one-photo check must use the GIF\'s own frame');
assert(/var n = Math\.max\(1, gifShotsNeeded\(key\)\)/.test(html), 'gifIntoLayout shot count must use the GIF\'s own frame');

// ---- 2. withGifFrame swaps the frame in only for the call, and always puts it back ----
{
  const ctx = vm.createContext({
    _gifSrc: null, activeFrameId: 'B',
    frameById: (id) => (id === 'A' || id === 'B') ? { id } : null,
    shotsNeeded: () => ctx.activeFrameId === 'A' ? 4 : 3,
  });
  vm.runInContext(fnSource('withGifFrame') + '\n' + fnSource('gifShotsNeeded'), ctx);
  const seen = () => vm.runInContext('withGifFrame(function () { return activeFrameId; })', ctx);

  assert.equal(seen(), 'B', 'no GIF running: the booth frame is used');
  ctx._gifSrc = { frameId: 'A' };
  assert.equal(seen(), 'A', 'GIF draws with its own guest\'s frame');
  assert.equal(ctx.activeFrameId, 'B', 'the next guest\'s frame is put back');
  assert.equal(vm.runInContext('gifShotsNeeded("myframe")', ctx), 4, 'shot count follows the GIF\'s frame');
  assert.throws(() => vm.runInContext('withGifFrame(function () { throw new Error("x"); })', ctx));
  assert.equal(ctx.activeFrameId, 'B', 'frame put back even when drawing throws');
  ctx._gifSrc = { frameId: 'gone' };
  assert.equal(seen(), 'B', 'a deleted frame falls back to the booth frame instead of breaking the GIF');
  ctx._gifSrc = { frameId: null };
  assert.equal(seen(), 'B', 'a GIF from a built-in layout is unchanged');

  // framesheet preset snapshot is swapped and restored identically
  ctx.sheet = { orient: 'portrait', items: ['B'] };
  ctx.sheetSize = '4x6';
  ctx._gifSrc = { frameId: null, sheetSnap: { sheet: { orient: 'landscape', items: ['A'] }, size: '5x7' } };
  const gotSheet = vm.runInContext('withGifFrame(function () { return sheet.orient + ":" + sheetSize; })', ctx);
  assert.equal(gotSheet, 'landscape:5x7', 'GIF draws with its own guest\'s framesheet snapshot');
  assert.equal(ctx.sheet.orient, 'portrait', 'next guest\'s framesheet is put back');
  assert.equal(ctx.sheetSize, '4x6', 'next guest\'s sheetSize is put back');
}

// ---- 2b. resolveGifMotionStyle('myframe') uses the GIF's own frame, not the next guest's ----
{
  const frames = {
    strip: { id: 'strip', w: 600, h: 1800, spots: [1, 2, 3] },
    grid4r: { id: 'grid4r', w: 1200, h: 1800, spots: [1, 2, 3, 4] }
  };
  const ctx = vm.createContext({
    _gifSrc: { frameId: 'grid4r' },
    activeFrameId: 'strip',
    gifMotionStyle: 'auto',
    currentLayout: 'myframe',
    LAYOUT_DEFS: {},
    frameById: (id) => frames[id] || null,
    activeFrame: () => frames[ctx.activeFrameId] || null,
    isStripFrame: (f) => f.w / Math.max(1, f.h) < 0.45,
    shotsNeeded: () => (frames[ctx.activeFrameId]?.spots.length) || 1,
    frameShotCount: (f) => f.spots.length
  });
  vm.runInContext([fnSource('withGifFrame'), fnSource('gifShotCountForKey'), fnSource('resolveGifMotionStyle')].join('\n'), ctx);
  assert.equal(vm.runInContext('resolveGifMotionStyle("myframe")', ctx), 'multibox',
    '4R 2x2 GIF keeps multibox even after next guest picked a strip frame');
  assert.equal(ctx.activeFrameId, 'strip', 'next guest\'s activeFrameId restored after resolveGifMotionStyle');
  ctx._gifSrc = { frameId: 'strip' };
  ctx.activeFrameId = 'grid4r';
  assert.equal(vm.runInContext('resolveGifMotionStyle("myframe")', ctx), 'sequential',
    'strip GIF keeps sequential even after next guest picked a 4R frame');
  assert.equal(ctx.activeFrameId, 'grid4r', 'activeFrameId restored');
}

// ---- 2c. gifSlideshowFrames isolates crops/decor and uses drawBoxFit ----
assert(/function drawBoxFit\(ctx, b, w, h\)/.test(html), 'gifSlideshowFrames must guard against stretched frames via drawBoxFit');
assert(/function withSrcEdits\(fn\)/.test(html), 'gifSlideshowFrames must isolate _gifSrc crops and decor');
assert(/sheetSnap:\s*\(currentLayout === 'framesheet'/.test(html), 'GIF source must snapshot framesheet preset state');

// ---- 3. gifComposeScaledFrame never stretches a frame of another shape ----
{
  const draws = [];
  const sx = { fillStyle: '', fillRect() {}, drawImage(img, x, y, w, h) { draws.push([x, y, w, h]); } };
  const ctx = vm.createContext({
    gifDesignTheme: () => null, stampTrialMark() {}, currentFrameColor: '#fff',
    withGifComposeState: (key, fn) => fn(), composeCanvas() {},
  });
  vm.runInContext(fnSource('gifComposeScaledFrame'), ctx);
  ctx.box = { width: 800, height: 1200 };            // a portrait 4R frame (2:3)
  ctx.sx = sx;
  vm.runInContext('gifComposeScaledFrame("myframe", box, [], null, sx, 400, 1200)', ctx);   // GIF size of a 2x6 strip (1:3)
  assert.deepEqual(draws.pop(), [0, 300, 400, 600], '4R frame is fitted whole, not stretched into a strip');
  vm.runInContext('gifComposeScaledFrame("myframe", box, [], null, sx, 400, 600)', ctx);
  assert.deepEqual(draws.pop(), [0, 0, 400, 600], 'a frame of the same shape fills the GIF as before');
}

console.log('OK: GIF keeps its own guest\'s custom frame while the next guest picks another, and never stretches a frame');
