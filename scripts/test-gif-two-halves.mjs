// "GIFs per session: Two GIFs" (Setup > Extras > GIF): a print cut in the middle gives two guests a half each, so one session
// makes two GIFs: the first half of the photos, then the second half (photos 1-2 and 3-4 on a 4-photo strip).
// Runs the REAL functions from protected/booth.html in a mocked canvas page.
//
//   node scripts/test-gif-two-halves.mjs      exit 1 on a problem
//
// What it guards:
//  - the switch is in the page, saved and loaded with the setup, off by default
//  - a GIF frame with a box for every photo (the chosen strip, a 4-box uploaded frame): each photo keeps its own box, only this half
//    moves (Story Replay skips the other half's boxes), the frame is cut to this half (across, at the middle of the print when that
//    falls between the photos, else halfway between them) and built bigger so the half is still sharp
//  - any other GIF frame (one-photo design, Solo, ...): the GIF just gets this half's photos, motion and crops (renumbered from 0)
//  - the slideshow "Chosen layout, still photos": only this half's photos drop in, then the frame is cut
//  - the second file is "<session>_gif_2", which every gallery / app / Drive sorter still reads as a GIF of that session
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(join(ROOT, 'protected', 'booth.html'), 'utf8');

// Values made inside the sandbox have its own Object/Array: compare them as JSON.
const same = (a, b, msg) => assert.equal(JSON.stringify(a), JSON.stringify(b), msg);

function extractRange(startMarker, endMarker) {
  const i0 = html.indexOf(startMarker);
  assert(i0 >= 0, 'Missing marker in protected/booth.html: ' + startMarker);
  const i1 = html.indexOf(endMarker, i0);
  assert(i1 > i0, 'Missing end marker in protected/booth.html: ' + endMarker);
  return html.slice(i0, i1);
}

// ---- 1. The switch, its save / load, and the file name ----
{
  assert(html.includes('id="gifSplitSelect"') && html.includes('<option value="halves"'), 'the GIFs per session switch is in Setup');
  assert(/var gifSplit = 'off';/.test(html), 'off by default');
  assert(/gifMp4Repeats: gifMp4Repeats, gifSplit: gifSplit,/.test(html), 'saved with the setup');
  assert(/gifSplit = s\.gifSplit === 'halves' \? 'halves' : 'off';/.test(html), 'loaded with the setup (an older setup = off)');
  assert(html.includes("src.session + '_gif' + (src.half === 2 ? '_2' : '')"), 'the second GIF is <session>_gif_2');
  const GIF_TAG = /_gif[._]/i;                                  // galleries, PBLocal.kt, LocalShareServer.swift, upload.gs, photos.mjs
  const FILE_NUM = /^(?:BONUS_)?(\d+)_(?!guestbook|360)/;       // gvFileNum: which guest page a file belongs to
  for (const n of ['12_gif.mp4', '12_gif_2.mp4', '12_gif_2_cam2.mp4', 'BONUS_12_gif_2.gif']) {
    assert(GIF_TAG.test(n), n + ' must still read as a GIF');
    assert.equal(Number(FILE_NUM.exec(n)[1]), 12, n + ' must belong to session 12');
  }
  console.log('PASS: switch in Setup, saved/loaded (off by default), second file "<session>_gif_2" still a GIF of the same guest page');
}

// ---- 2. Real GIF code in a mocked page ----
const helpers = extractRange('function gifThemeKey(t)', 'var gifSpeed = 0;');
const engine = extractRange('function sampleClipFrames(', 'var GIF_SLIDE_BGS =');
const layoutFn = extractRange('async function gifIntoLayout(framesObj)', 'function gifFrameSource(fr)') + 'function gifFrameSource(fr) { return fr.make ? fr.make() : createImageBitmap(fr.blob); }\n';
const srcFns = extractRange('var _gifSrc = null;', 'function gifHolds(list)');
const themeState = extractRange('function withThemeState(t, fn)', 'function drawThemeThumb(');
const sheetFns = extractRange('const SHEET_W = 1200, SHEET_H = 1800;', '// Every layout the booth offers.');
const cellFns = extractRange('function isMinimalFrameStyle()', 'function drawStyledCell(');
const slideFns = extractRange('// ---- Final Shots Slideshow ----', '// Puts every GIF frame inside the booth');

class MockCanvas {
  constructor(w = 300, h = 150) { this.width = w; this.height = h; this.draws = []; }
  getContext() {
    const self = this;
    return {
      canvas: self, imageSmoothingEnabled: true, imageSmoothingQuality: 'low', globalAlpha: 1, fillStyle: '#000',
      save() {}, restore() {}, translate() {}, rotate() {}, scale() {}, clearRect() {}, fillRect() {},
      drawImage(...a) { self.draws.push(a); },
      getImageData(x, y, w, h) { return { data: new Uint8ClampedArray(w * h * 4), width: w, height: h }; }
    };
  }
}

// A 4-photo strip, 600 x 1800. Photo boxes: rows at y = Y[i], 360 high.
const STRIP_Y_GAPPED = [40, 420, 800, 1180];      // standard strip, title at the bottom: the middle of the print (900) falls in photo 3
const STRIP_Y_CUTREADY = [40, 480, 940, 1380];    // made to be cut in half: the middle (900) falls between photos 2 and 3

function makeEnv(over, stripY) {
  const composeLog = [];
  const shots = [0, 1, 2, 3].map((i) => Object.assign(new MockCanvas(1600, 1200), { _isShot: true, tag: 'shot' + i }));
  const sandbox = {
    console, Math, Array, Object, Uint8ClampedArray, Promise, Error, Set, Map, JSON, String, Number, Boolean, RegExp, performance,
    document: { createElement(tag) { if (tag === 'canvas') return new MockCanvas(); throw new Error('unexpected element ' + tag); } },
    createImageBitmap(b) { return Promise.resolve(b); },
    shotCanvases: shots,
    shotMotionClips: shots.map((c, i) => [0, 1, 2].map(() => ({ isCanvas: true, canvas: c, shotIdx: i }))),
    shotCrops: { 2: { zoom: 2 } }, guestDecor: [],
    shotSlotBoxes: {},
    gifSplit: 'halves', gifLayoutMode: 'follow', gifThemeId: '', gifMotionStyle: 'auto', gifLoopMode: 'boomerang',
    gifSlideFrame: 'card', gifSlideThemeId: '', gifSlideCard: 'white', gifSlideBg: 'white', activeFrameId: '',
    setupLayout: 'strip4', currentLayout: 'strip4',
    overlay: null, currentFrameColor: '#ffffff',
    backdropPreset: 'none', backdropColor: '#ffffff', elementsChoice: 'auto', frameColorChoice: '#ffffff', textColor: '#000000',
    currentFont: 'Inter', currentDateFont: 'Inter', titleBgEnabled: false, titleBgColor: '#ffffff', useOutline: false, outlineColor: '#000000',
    useShadow: false, labelInput: { value: 'Event' }, accent: 'gold', logo: null, decor: [],
    titleStyle: 'classic', kickerText: '', titleUpper: false, themeArt: [], artPal: {}, receiptStyle: 'classic', receiptTexts: {},
    guestDesigns: [], guestPickOn: false,
    LAYOUT_DEFS: {
      solo: { name: 'Solo', shots: 1, kind: 'sheet' },
      strip4: { name: 'Strip 4', shots: 4, kind: 'strip' },
      receipt1c: { name: 'Receipt Solo colour', shots: 1, kind: 'receipt', color: true }
    },
    THEMES: [
      { id: 'music-color-receipt', name: 'Now Playing · Colour Card', cats: ['Receipt'], layout: 'receipt1c', receiptStyle: 'player', preset: 'none',
        color: '#faf8f5', elements: 'none', frame: '#ffffff', text: '#18181b', font: 'Inter', dateFont: 'Courier', titleStyle: 'classic', kicker: 'X', sample: 'S' }
    ],
    layoutDef(k) { return sandbox.LAYOUT_DEFS[k] || sandbox.LAYOUT_DEFS.strip4; },
    shotsNeeded(k) { return sandbox.layoutDef(k).shots; },
    frameById() { return null }, frameShotCount() { return 1 },
    camVideoSize() { return { w: 1280, h: 720 }; }, isLowRamIos() { return false; }, pbLowMemDevice() { return false; },
    applyFilterToCanvas() {}, stampTrialMark() {}, drawImageCover() {}, pbReleaseCanvas() {},
    arts: [], hasArt(n) { return sandbox.arts.indexOf(n) >= 0; },
    // The real composeCanvas records each photo's box when the canvas asks for it (_recordSlots); this one does the same for a strip.
    composeCanvas(key, box, slots) {
      const ld = sandbox.layoutDef(key);
      if (ld.shots === 4) { box.width = 600; box.height = 1800; } else { box.width = 600; box.height = 900; }
      if (box._recordSlots && ld.shots === 4) {
        slots.forEach((s, i) => { sandbox.shotSlotBoxes[typeof s._shotIndex === 'number' ? s._shotIndex : i] = { x: 30, y: (stripY || STRIP_Y_GAPPED)[i], w: 540, h: 360, rot: 0 }; });
      }
      composeLog.push({ key, slots: slots.slice(), probe: !!box._recordSlots });
    },
    composeLog
  };
  Object.assign(sandbox, over || {});
  sandbox.window = sandbox;
  const ctx = vm.createContext(sandbox);
  vm.runInContext([srcFns, sheetFns, cellFns, themeState, helpers, engine, layoutFn, slideFns].join('\n'), ctx);
  return { ctx, sandbox, composeLog };
}
const SRC = (e, over) => Object.assign({
  shots: e.sandbox.shotCanvases, clips: e.sandbox.shotMotionClips, layout: 'strip4', session: 12, boxAspect: 1.33,
  crops: e.sandbox.shotCrops, decor: [], flip: null, format: 'gif', repeats: 'auto', twoQr: true
}, over || {});

// 2a. labels and when the switch applies
{
  const { ctx, sandbox } = makeEnv({});
  assert.equal(ctx.gifHalfLabel(0, 4), 'photos 1–2'); assert.equal(ctx.gifHalfLabel(1, 4), 'photos 3–4');
  assert.equal(ctx.gifHalfLabel(0, 3), 'photos 1–2'); assert.equal(ctx.gifHalfLabel(1, 3), 'photo 3');
  assert.equal(ctx.gifHalfLabel(1, 6), 'photos 4–6');
  const e = { sandbox };
  assert.equal(ctx.gifSplitWanted(SRC(e)), true, '4 photos, switch on: two GIFs');
  assert.equal(ctx.gifSplitWanted(SRC(e, { flip: {} })), false, 'a flip book is never split');
  assert.equal(ctx.gifSplitWanted(SRC(e, { shots: [sandbox.shotCanvases[0]] })), false, 'one photo: one GIF');
  ctx.gifSplit = 'off';
  assert.equal(ctx.gifSplitWanted(SRC(e)), false, 'switch off: one GIF');
  console.log('PASS: half labels, and two GIFs only when switched on with 2+ photos (never a flip book)');
}

// 2b. chosen 4-photo strip, Story Replay: photos stay in their boxes, only this half moves, the frame is cut to this half
for (const [stripY, part, expect] of [
  [STRIP_Y_GAPPED, 0, { y: 0, h: 790 }],          // middle of the print (900) is inside photo 3: cut halfway between photos 2 and 3
  [STRIP_Y_GAPPED, 1, { y: 790, h: 1010 }],
  [STRIP_Y_CUTREADY, 0, { y: 0, h: 900 }],        // a strip made to be cut: cut exactly at the middle of the print
  [STRIP_Y_CUTREADY, 1, { y: 900, h: 900 }]
]) {
  const e = makeEnv({}, stripY);
  const hs = e.ctx.gifHalfSource(SRC(e), part);
  assert.equal(hs.keepPlaces, true, 'strip GIF frame has a box for every photo: photos keep their boxes');
  assert.equal(hs.shots.length, 4, 'all four photos stay (the other half is cut away)');
  assert.equal(hs.slotKind, part ? 'gif2' : 'gif');
  const lo = part ? 2 : 0;
  hs.clips.forEach((c, i) => assert.equal(c.length > 0, i >= lo && i < lo + 2, 'only this half has motion (box ' + i + ')'));
  e.ctx._gifSrc = hs;
  const out = await e.ctx.gifIntoLayout({ frames: [], width: 640, height: 480 });
  const r = hs.halfRegion;
  assert(r, 'the half of the frame was found');
  assert.equal(Math.round(r.y * 1800), expect.y, 'cut position (part ' + part + ')'); assert.equal(Math.round(r.h * 1800), expect.h, 'cut height');
  assert(r.scale > 1.5 && r.scale <= 2, 'built bigger so the half stays sharp');
  const moved = new Set();
  const before = e.composeLog.length;
  for (const f of out.frames) if (f.make) await f.make();
  for (const c of e.composeLog.slice(before)) c.slots.forEach((s, i) => { if (!s._stepShrink) moved.add(i); });
  assert.deepEqual([...moved].sort(), [lo, lo + 1], 'Story Replay plays only this half\'s boxes');
  const cut = e.ctx.gifCropFrames(out, r);
  assert.equal(cut.width, 600); assert.equal(cut.height, expect.h, 'the GIF is this half of the strip');
  const pic = await cut.frames.find((f) => f.make).make();
  const d = pic.draws[pic.draws.length - 1];
  same(d.slice(1, 9), [0, expect.y, 600, expect.h, 0, 0, 600, expect.h], 'each frame is cut from the right place');
  assert(cut.frames.some((f) => f.reuseOf != null), 'boomerang repeats are kept as repeats');
}
console.log('PASS: chosen strip: photos keep their boxes, only the half moves, frame cut at the print\'s middle (or between the photos), built bigger');

// 2c. Multi-Box Boomerang on the strip: the other half shows still photos (cut away), this half moves
{
  const e = makeEnv({ gifMotionStyle: 'multibox' });
  const hs = e.ctx.gifHalfSource(SRC(e), 1);
  e.ctx._gifSrc = hs;
  const out = await e.ctx.gifIntoLayout({ frames: [], width: 640, height: 480 });
  assert(hs.halfRegion && out.frames.length > 2, 'frames made, half found');
  console.log('PASS: Multi-Box Boomerang on a strip half');
}

// 2d. a one-photo GIF frame (Ready design): the GIF just gets this half's photos, motion and crops, renumbered from 0
{
  const e = makeEnv({ gifLayoutMode: 'design', gifThemeId: 'music-color-receipt' });
  const hs = e.ctx.gifHalfSource(SRC(e), 1);
  assert.equal(hs.keepPlaces, false);
  same(hs.shots.map((s) => s.tag), ['shot2', 'shot3'], 'only photos 3-4');
  same(hs.clips.map((c) => c[0].canvas.tag), ['shot2', 'shot3'], 'only their motion');
  same(hs.clips.map((c) => c[0].shotIdx), [0, 1], 'motion renumbered to its new place');
  same(e.sandbox.shotMotionClips[2][0].shotIdx, 2, 'the session\'s own motion is not changed');
  same(hs.crops, { 0: { zoom: 2 } }, 'photo 3\'s crop goes with it');
  e.ctx._gifSrc = hs;
  const seq = e.ctx.gifCollectSoloSequence(1);
  assert(seq.length && seq.every((it) => it.canvas.tag === 'shot2' || it.canvas.tag === 'shot3'), 'the one-photo GIF plays photos 3-4 only');
  const out = await e.ctx.gifIntoLayout({ frames: [], width: 640, height: 480 });
  assert(out.frames.length >= 2 && !hs.halfRegion, 'no cut for a one-photo frame');
  console.log('PASS: one-photo GIF frame: this half\'s photos, motion and crops only (renumbered), no cut');
}

// 2e. "Full Session" recording cannot be split: each half replays its own photos instead
{
  const e = makeEnv({ gifMotionStyle: 'session' });
  const hs = e.ctx.gifHalfSource(SRC(e), 0);
  e.ctx._gifSrc = hs;
  const out = await e.ctx.gifIntoLayout({ frames: [], width: 640, height: 480 });
  assert(out && out.frames.length > 2, 'a half with Full Session still makes a moving GIF');
  console.log('PASS: Full Session style: each half replays its own photos');
}

// 2f. slideshow "Chosen layout, still photos": only this half's photos drop in, then the frame is cut
{
  const e = makeEnv({ gifMotionStyle: 'slideshow', gifSlideFrame: 'layout' });
  const hs = e.ctx.gifHalfSource(SRC(e), 1);
  assert.equal(hs.keepPlaces, true);
  e.ctx._gifSrc = hs;
  const out = await e.ctx.gifSlideshowFrames({ video: false });
  assert.equal(out.frames.length, 2, 'two photos drop in, not four');
  assert(hs.halfRegion, 'the half of the frame was found');
  const before = e.composeLog.length;
  await out.frames[0].make();
  const slots = e.composeLog[before].slots;
  same(slots.map((s) => s.width === 64), [true, true, false, true], 'first picture: only photo 3 is in');
  const cut = e.ctx.gifCropFrames(out, hs.halfRegion);
  assert(cut.height < out.height && cut.width === out.width, 'cut to the half');
  console.log('PASS: slideshow in the chosen layout: only this half\'s photos drop in, then the frame is cut');
}

// 2g. slideshow Polaroid card: just this half's photos
{
  const e = makeEnv({ gifMotionStyle: 'slideshow', gifSlideFrame: 'card' });
  const hs = e.ctx.gifHalfSource(SRC(e), 0);
  assert.equal(hs.keepPlaces, false);
  same(hs.shots.map((s) => s.tag), ['shot0', 'shot1']);
  console.log('PASS: slideshow card: this half\'s photos only');
}

// 2h. switch off: nothing changes for the usual single GIF
{
  const e = makeEnv({ gifSplit: 'off' });
  e.ctx._gifSrc = SRC(e);
  const out = await e.ctx.gifIntoLayout({ frames: [], width: 640, height: 480 });
  const moved = new Set();
  const before = e.composeLog.length;
  for (const f of out.frames) if (f.make) await f.make();
  for (const c of e.composeLog.slice(before)) c.slots.forEach((s, i) => { if (!s._stepShrink) moved.add(i); });
  assert.deepEqual([...moved].sort(), [0, 1, 2, 3], 'one GIF: every box takes its turn');
  assert(!e.composeLog.some((c) => c.probe), 'no frame probe without two GIFs');
  console.log('PASS: switch off: the usual single GIF is unchanged');
}

console.log('OK: two GIFs per session (first half, second half) for prints cut in the middle');
