// GIF frame layout = "Ready design (1 photo)": the GIF sits in a one-photo Ready design (for example Now Playing · Colour Card)
// whatever layout the guest used.  Runs the REAL functions from protected/booth.html in a mocked canvas page.
//
//   node scripts/test-gif-design-frame.mjs      exit 1 on a problem
//
// What it guards:
//  - the picked design is applied while every GIF frame is drawn (its layout, receipt style, colours, no guest overlay)
//    and every booth setting is put back afterwards (the next guest must never see a half-swapped booth)
//  - "Chosen layout" / "Solo layout" behave exactly as before
//  - a missing / multi-photo design falls back to the guest's layout instead of breaking the GIF
//  - the Extras tab bar (Output mode | Decorations | Video guestbook) is in the built page
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(join(ROOT, 'protected', 'booth.html'), 'utf8');

function extractRange(startMarker, endMarker) {
  const i0 = html.indexOf(startMarker);
  assert(i0 >= 0, 'Missing marker in protected/booth.html: ' + startMarker);
  const i1 = html.indexOf(endMarker, i0);
  assert(i1 > i0, 'Missing end marker in protected/booth.html: ' + endMarker);
  return html.slice(i0, i1);
}

// ---- 1. The built page carries the Extras tabs and the GIF design picker ----
{
  for (const needle of [
    'id="extrasMainTabs"', 'data-pane="output"', 'data-pane="decor"', 'data-pane="guestbook"',
    'data-ex="output" id="gifModeSection"', 'data-ex="decor" id="decorSection"', 'data-ex="guestbook" id="gbSetupCard"',
    '<option value="design"', 'id="gifDesignRow"', 'id="gifDesignGrid"', 'function refreshExtrasTabs()'
  ]) assert(html.includes(needle), 'built page is missing: ' + needle);
  assert(/gifLayout: gifLayoutMode, gifThemeId: gifThemeId/.test(html), 'gifThemeId must be saved with the setup');
  assert(/s\.gifLayout === 'design'/.test(html) && /s\.gifThemeId/.test(html), 'gifThemeId / design must be loaded from a saved setup');
  console.log('PASS: built page has the Extras tabs, the Ready design option, the picker and the save/load of gifThemeId');
}

// ---- 2. Real GIF code in a mocked page ----
const helpers = extractRange('function gifThemeKey(t)', 'var gifSpeed = 0;');                       // theme helpers, motion style, layout UI, picker
const engine = extractRange('function sampleClipFrames(', 'var GIF_SLIDE_BGS =');                    // sampling + withGifComposeState + MultiBox
const layoutFn = extractRange('async function gifIntoLayout(framesObj)', 'function gifFrameSource(fr)');
const srcFns = extractRange('var _gifSrc = null;', 'function gifHolds(list)');
const themeState = extractRange('function withThemeState(t, fn)', 'function drawThemeThumb(');

class MockCanvas {
  constructor(w = 300, h = 150) { this.width = w; this.height = h; this._fills = []; }
  getContext() {
    const self = this;
    return {
      canvas: self, imageSmoothingEnabled: true, imageSmoothingQuality: 'low', globalAlpha: 1, fillStyle: '#000',
      save() {}, restore() {}, translate() {}, rotate() {}, scale() {}, clearRect() {},
      fillRect() { self._fills.push(this.fillStyle); },
      drawImage() {}, getImageData(x, y, w, h) { return { data: new Uint8ClampedArray(w * h * 4), width: w, height: h }; }
    };
  }
}

function makeEnv(over) {
  const composeLog = [];
  const shots = [0, 1, 2, 3].map(() => Object.assign(new MockCanvas(1600, 1200), { _isShot: true }));   // a finished 4-photo strip session
  const sandbox = {
    console, Math, Array, Object, Uint8ClampedArray, Promise, Error, Set, Map, JSON, String, Number, Boolean, RegExp, performance,
    document: { createElement(tag) { if (tag === 'canvas') return new MockCanvas(); throw new Error('unexpected element ' + tag); } },
    createImageBitmap(b) { return Promise.resolve(b); },
    // the guest's booth state (a Christmas custom frame in the middle of a session)
    shotCanvases: shots,
    shotMotionClips: shots.map((c) => [{ isCanvas: true, canvas: c }, { isCanvas: true, canvas: c }, { isCanvas: true, canvas: c }]),   // live motion recorded before each photo
    shotCrops: {}, guestDecor: [{ src: 'sticker' }],
    gifLayoutMode: 'follow', gifThemeId: '', gifMotionStyle: 'auto', gifLoopMode: 'boomerang',
    setupLayout: 'strip4', currentLayout: 'strip4',
    overlay: { id: 'christmas-frame' }, currentFrameColor: '#222222',
    backdropPreset: 'christmas', backdropColor: '#aa0000', elementsChoice: 'auto', frameColorChoice: '#222222', textColor: '#ffffff',
    currentFont: 'Cinzel', currentDateFont: 'Cinzel', titleBgEnabled: false, titleBgColor: '#ffffff', useOutline: true, outlineColor: '#000000',
    useShadow: true, labelInput: { value: 'CZ Click Event' }, accent: 'gold', logo: { id: 'logo1' }, decor: [{ id: 'd1' }],
    titleStyle: 'filmframe', kickerText: 'CHRISTMAS', titleUpper: true, themeArt: ['holly'], artPal: { line: '#fff' }, receiptStyle: 'classic',
    guestDesigns: [], guestPickOn: false,
    LAYOUT_DEFS: {
      solo: { name: 'Solo', shots: 1, kind: 'sheet' },
      strip4: { name: 'Strip 4', shots: 4, kind: 'strip' },
      land2: { name: 'Landscape 2', shots: 2, kind: 'landscape' },
      receipt1c: { name: 'Receipt Solo colour', shots: 1, kind: 'receipt', color: true }
    },
    THEMES: [
      { id: 'music-color-receipt', name: 'Now Playing · Colour Card', cats: ['Receipt'], layout: 'receipt1c', receiptStyle: 'player', preset: 'none',
        color: '#faf8f5', elements: 'none', frame: '#ffffff', text: '#18181b', font: 'Inter', dateFont: 'Courier', titleStyle: 'classic', kicker: 'ON REPEAT · LIVE', sample: 'Afterglow' },
      { id: 'two-up', name: 'Two Up', cats: ['Wedding'], layout: 'land2', preset: 'none', color: '#fff', frame: '#fff', text: '#000', font: 'x', sample: 'S' },
      { id: 'classic-no-layout', name: 'Classic Theme', cats: ['Birthday'], preset: 'none', color: '#fdd', frame: '#eee', text: '#111', font: 'y', sample: 'S' }
    ],
    layoutDef(k) { return sandbox.LAYOUT_DEFS[k] || sandbox.LAYOUT_DEFS.strip4; },
    shotsNeeded(k) { return sandbox.layoutDef(k).shots; },
    frameById() { return null }, frameShotCount() { return 1 },
    camVideoSize() { return { w: 1280, h: 720 }; }, isLowRamIos() { return false; }, applyFilterToCanvas() {}, stampTrialMark() {},
    drawImageCover() {},
    // what the real composeCanvas would see: the state at the moment it is called
    composeCanvas(key, box, slots) {
      composeLog.push({
        key, receiptStyle: sandbox.receiptStyle, titleStyle: sandbox.titleStyle, kicker: sandbox.kickerText, overlay: sandbox.overlay,
        text: sandbox.textColor, label: sandbox.labelInput.value, logo: sandbox.logo, decor: sandbox.decor, backdrop: sandbox.backdropPreset
      });
      sandbox.currentFrameColor = sandbox.frameColorChoice;       // like frameColorFor() inside the real composeCanvas
      box.width = key === 'receipt1c' ? 600 : 1200; box.height = 1800;
    },
    composeLog
  };
  Object.assign(sandbox, over || {});
  sandbox.window = sandbox;
  const ctx = vm.createContext(sandbox);
  vm.runInContext([srcFns, themeState, helpers, engine, layoutFn].join('\n'), ctx);
  return { ctx, sandbox, composeLog };
}

const boothSnapshot = (s) => JSON.stringify({
  receiptStyle: s.receiptStyle, titleStyle: s.titleStyle, kickerText: s.kickerText, overlay: s.overlay, textColor: s.textColor,
  label: s.labelInput.value, logo: s.logo, decor: s.decor, backdrop: s.backdropPreset, backdropColor: s.backdropColor,
  frameColorChoice: s.frameColorChoice, currentFrameColor: s.currentFrameColor, guestDecor: s.guestDecor, shotCrops: s.shotCrops,
  font: s.currentFont, outline: s.useOutline, art: s.themeArt
});

// 2a. helpers: which designs can the GIF use?
{
  const { ctx, sandbox } = makeEnv({ gifLayoutMode: 'design', gifThemeId: 'music-color-receipt' });
  assert.equal(ctx.gifDesignTheme().id, 'music-color-receipt', 'a picked one-photo design is used');
  assert.equal(ctx.gifThemeKey(sandbox.THEMES[0]), 'receipt1c', 'the GIF uses the design\'s own layout');
  assert.equal(ctx.gifThemeUsable(sandbox.THEMES[1]), false, 'a 2-photo design cannot be a one-photo GIF frame');
  assert.equal(ctx.gifThemeUsable(sandbox.THEMES[2]), true, 'a design with no layout of its own is a Solo-layout design');
  assert.equal(ctx.gifThemeKey(sandbox.THEMES[2]), 'solo');
  ctx.gifThemeId = 'two-up'; assert.equal(ctx.gifDesignTheme(), null, 'a multi-photo design is ignored');
  ctx.gifThemeId = 'gone'; assert.equal(ctx.gifDesignTheme(), null, 'a design that no longer exists is ignored');
  ctx.gifThemeId = 'music-color-receipt'; ctx.gifLayoutMode = 'follow'; assert.equal(ctx.gifDesignTheme(), null, 'only GIF frame layout = design uses it');
  console.log('PASS: gifDesignTheme / gifThemeUsable / gifThemeKey pick only usable one-photo designs');
}

// 2b. the "Chosen layout" label must not name one layout when guests can end up in different ones
{
  const { ctx } = makeEnv({});
  assert.equal(ctx.gifGuestLayoutVaries(), false, 'single design, no choice: the layout can be named');
  ctx.guestDesigns = [{}, {}];
  assert.equal(ctx.gifGuestLayoutVaries(), true, 'two designs: guests end up in different layouts');
  console.log('PASS: gifGuestLayoutVaries');
}

// 2c. design mode: every GIF frame is drawn as the design, then the booth is put back
{
  const { ctx, sandbox, composeLog } = makeEnv({ gifLayoutMode: 'design', gifThemeId: 'music-color-receipt', currentLayout: 'myframe' });
  const before = boothSnapshot(sandbox);
  const out = await ctx.gifIntoLayout({ frames: [], width: 640, height: 480 });
  assert(out && out.frames && out.frames.length >= 1, 'design mode must produce GIF frames');
  const f = await out.frames[0].make();
  assert(f, 'a frame is returned');
  assert(composeLog.length >= 2, 'the layout is composed for sizing and for the frame');
  for (const c of composeLog) {
    assert.equal(c.key, 'receipt1c', 'composed in the design\'s own layout, not the guest\'s (myframe) or Solo');
    assert.equal(c.receiptStyle, 'player', 'the design\'s receipt style is applied while drawing');
    assert.equal(c.titleStyle, 'classic'); assert.equal(c.kicker, 'ON REPEAT · LIVE'); assert.equal(c.text, '#18181b');
    assert.equal(c.overlay, null, 'the guest\'s custom frame overlay must not be drawn on the design');
    assert.equal(c.logo, null); assert.equal(JSON.stringify(c.decor), '[]');
    assert.equal(c.label, 'CZ Click Event', 'the event name typed in Setup is kept');
  }
  assert.equal(boothSnapshot(sandbox), before, 'every booth setting must be put back after the GIF frames are drawn');
  // the frame is painted on the design's own frame colour (read while the design is applied), not the booth's
  assert.equal(f._fills[0], '#ffffff', 'frame fill follows the design\'s frame colour, got ' + f._fills[0]);
  console.log('PASS: design mode draws each GIF frame as Now Playing · Colour Card and restores the booth exactly');
}

// 2d. a design with no layout of its own sits in the Solo layout
{
  const { ctx, sandbox, composeLog } = makeEnv({ gifLayoutMode: 'design', gifThemeId: 'classic-no-layout' });
  const before = boothSnapshot(sandbox);
  const out = await ctx.gifIntoLayout({ frames: [], width: 640, height: 480 });
  await out.frames[0].make();
  assert(composeLog.every((c) => c.key === 'solo' && c.backdrop === 'none'), 'no-layout design: Solo layout in the design\'s look');
  assert.equal(boothSnapshot(sandbox), before, 'booth restored');
  console.log('PASS: a classic theme with no layout uses the Solo layout in its own look');
}

// 2e. design mode with a missing design follows the guest's layout (the GIF is never broken)
{
  const { ctx, sandbox, composeLog } = makeEnv({ gifLayoutMode: 'design', gifThemeId: 'gone' });
  const before = boothSnapshot(sandbox);
  const out = await ctx.gifIntoLayout({ frames: [], width: 640, height: 480 });
  assert(out && out.frames && out.frames.length >= 1);
  await out.frames[0].make();
  assert(composeLog.every((c) => c.key === 'strip4'), 'missing design: the guest\'s layout (strip4) is used');
  assert(composeLog.every((c) => c.receiptStyle === 'classic' && c.overlay && c.overlay.id === 'christmas-frame'), 'booth look untouched');
  assert.equal(boothSnapshot(sandbox), before);
  console.log('PASS: a missing design falls back to the guest\'s layout');
}

// 2f. the other modes behave exactly as before
{
  let e = makeEnv({ gifLayoutMode: 'follow', gifThemeId: 'music-color-receipt' });
  let out = await e.ctx.gifIntoLayout({ frames: [], width: 640, height: 480 });
  await out.frames[0].make();
  assert(e.composeLog.every((c) => c.key === 'strip4' && c.receiptStyle === 'classic' && c.overlay), 'follow: guest layout, booth look, a stale design id changes nothing');

  e = makeEnv({ gifLayoutMode: 'solo', gifThemeId: 'music-color-receipt' });
  out = await e.ctx.gifIntoLayout({ frames: [], width: 640, height: 480 });
  await out.frames[0].make();
  assert(e.composeLog.every((c) => c.key === 'solo' && c.receiptStyle === 'classic'), 'solo: built-in Solo layout in the booth look');
  assert(e.composeLog.every((c) => c.overlay === null), 'solo: the guest overlay is still left off the Solo layout');
  console.log('PASS: Chosen layout and Solo layout are unchanged');
}

console.log('OK: GIF Ready design frame');
