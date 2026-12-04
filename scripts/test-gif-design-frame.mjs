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
//  - a GIF in the Solo layout (or a one-photo receipt design) takes the shape of the guest's final shot when the guest used a custom
//    frame or a landscape layout (a landscape custom frame is no longer cut at the sides); strips and every other built-in layout keep
//    the fixed portrait Solo card, and prints, previews and a guest already in Solo are untouched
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
const sheetFns = extractRange('const SHEET_W = 1200, SHEET_H = 1800;', '// Every layout the booth offers.');   // sheet sizes, Solo shape helpers
const cellFns = extractRange('function isMinimalFrameStyle()', 'function drawStyledCell(');                       // the photo border (styledCellPad)
const slideFns = extractRange('// ---- Final Shots Slideshow ----', '// Puts every GIF frame inside the booth');                  // Polaroid card geometry + gifSlideshowFrames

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
    gifSlideFrame: 'card', gifSlideThemeId: '', gifSlideCard: 'white', gifSlideBg: 'white', activeFrameId: '',
    setupLayout: 'strip4', currentLayout: 'strip4',
    overlay: { id: 'christmas-frame' }, currentFrameColor: '#222222',
    backdropPreset: 'christmas', backdropColor: '#aa0000', elementsChoice: 'auto', frameColorChoice: '#222222', textColor: '#ffffff',
    currentFont: 'Cinzel', currentDateFont: 'Cinzel', titleBgEnabled: false, titleBgColor: '#ffffff', useOutline: true, outlineColor: '#000000',
    useShadow: true, labelInput: { value: 'CZ Click Event' }, accent: 'gold', logo: { id: 'logo1' }, decor: [{ id: 'd1' }],
    titleStyle: 'filmframe', kickerText: 'CHRISTMAS', titleUpper: true, themeArt: ['holly'], artPal: { line: '#fff' }, receiptStyle: 'classic',
    guestDesigns: [], guestPickOn: false,
    LAYOUT_DEFS: {
      solo: { name: 'Solo', shots: 1, kind: 'sheet' },
      myframe: { name: 'My frame', shots: 1, kind: 'frame' },
      grid4: { name: 'Grid 4', shots: 4, kind: 'sheet' },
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
    arts: [], hasArt(n) { return sandbox.arts.indexOf(n) >= 0; },
    // what the real composeCanvas would see: the state at the moment it is called
    composeCanvas(key, box, slots) {
      composeLog.push({
        key, receiptStyle: sandbox.receiptStyle, titleStyle: sandbox.titleStyle, kicker: sandbox.kickerText, overlay: sandbox.overlay,
        text: sandbox.textColor, label: sandbox.labelInput.value, logo: sandbox.logo, decor: sandbox.decor, backdrop: sandbox.backdropPreset,
        shape: sandbox.gifShapeAspect
      });
      sandbox.currentFrameColor = sandbox.frameColorChoice;       // like frameColorFor() inside the real composeCanvas
      box.width = key === 'receipt1c' ? 600 : 1200; box.height = 1800;
    },
    composeLog
  };
  Object.assign(sandbox, over || {});
  sandbox.window = sandbox;
  const ctx = vm.createContext(sandbox);
  vm.runInContext([srcFns, sheetFns, cellFns, themeState, helpers, engine, layoutFn, slideFns].join('\n'), ctx);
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

// ---- 3. GIF in the Solo layout follows the shape of the guest's final shot ----
// 3a. the Solo photo window really comes out at the wanted shape, whatever the border style
{
  const styles = [
    ['classic border', { titleStyle: 'classic', frameColorChoice: '#222222', arts: [] }],
    ['flat, frame colour auto (no border)', { titleStyle: 'filmframe', frameColorChoice: 'auto', arts: [] }],
    ['flat, fixed frame colour', { titleStyle: 'minimal', frameColorChoice: '#ffffff', arts: [] }],
    ['gold frame art', { titleStyle: 'classic', frameColorChoice: '#222222', arts: ['goldframe'] }]
  ];
  for (const [label, over] of styles) {
    const { ctx } = makeEnv(over);
    for (const aspect of [0.5, 0.8, 1, 4 / 3, 1.5, 16 / 9, 2.2]) {
      const W = 1200, H = ctx.soloContentHForAspect(W, aspect);
      const cell = ctx.sheetCells('solo', W, H)[0];
      const pad = ctx.styledCellPad(cell.w, cell.h, 0.035, 6);
      const got = (cell.w - 2 * pad) / (cell.h - 2 * pad);
      assert(Math.abs(got / aspect - 1) < 0.004, label + ': photo window aspect ' + got.toFixed(4) + ' for wanted ' + aspect.toFixed(4));
      assert(cell.w <= W && cell.h > 0 && H > 0, label + ': the window fits the sheet');
    }
  }
  console.log('PASS: the Solo photo window gets exactly the wanted shape in every border style');
}

// 3b. nothing else changes: with no shape set a sheet keeps the fixed 4R height; only Solo reads the shape
{
  const { ctx } = makeEnv({});
  assert.equal(ctx.sheetContentHeight('solo', 1200, 1800, 260, 0), 1540, 'default Solo = 4R height minus the band');
  assert.equal(ctx.sheetContentHeight('duo', 1200, 1800, 260, 30), 1510, 'other sheets: 4R height minus band and art');
  ctx.gifShapeAspect = 1.5;
  assert.equal(ctx.sheetContentHeight('duo', 1200, 1800, 260, 30), 1510, 'a shape set for Solo never changes another sheet');
  assert(ctx.sheetContentHeight('solo', 1200, 1800, 260, 0) < 1000, 'a landscape shape makes the Solo photo area short and wide');
  // the borders drawStyledCell paints use the same helper (so the window above is the window really drawn)
  assert(/const pad = styledCellPad\(w, h, padRatio, minPad\);\s*drawImageCover\(ctx, img, x \+ pad/.test(html), 'drawStyledCell must use styledCellPad');
  assert(/layout\.contentH = sheetContentHeight\(layoutKey, layout\.w, sheetH, bandH, artTop\)/.test(html), 'composeCanvas must size sheets with sheetContentHeight');
  console.log('PASS: other sheets and the default Solo keep their fixed 4R height');
}

// 3c. the GIF applies the shape only while it draws, only in Solo, only when the guest was not already in Solo
const SRC = (over) => Object.assign({ shots: null, clips: null, layout: 'myframe', boxAspect: 1.5, crops: {}, decor: [] }, over || {});
async function soloRun(env, src) {
  const e = makeEnv(env);
  e.ctx._gifSrc = Object.assign(src, { shots: e.sandbox.shotCanvases, clips: e.sandbox.shotMotionClips });
  const before = boothSnapshot(e.sandbox);
  const out = await e.ctx.gifIntoLayout({ frames: [], width: 640, height: 480 });
  assert(out && out.frames && out.frames.length >= 1, 'GIF frames are produced');
  await out.frames[0].make();
  assert.equal(boothSnapshot(e.sandbox), before, 'booth restored');
  assert.equal(e.sandbox.gifShapeAspect, 0, 'the fixed 4R shape is back after the GIF frame is drawn');
  return e.composeLog;
}
{
  let log = await soloRun({ gifLayoutMode: 'solo', currentLayout: 'myframe' }, SRC({ layout: 'myframe', boxAspect: 1.5 }));
  assert(log.length >= 2 && log.every((c) => c.key === 'solo' && c.shape === 1.5), 'Solo GIF from a landscape custom frame: window follows the final shot (1.5), got ' + JSON.stringify(log.map((c) => c.shape)));

  log = await soloRun({ gifLayoutMode: 'solo', currentLayout: 'strip4' }, SRC({ layout: 'strip4', boxAspect: 1 }));
  assert(log.every((c) => c.key === 'solo' && c.shape === 0), 'Solo GIF from a strip keeps the portrait Solo card (no square-ish GIF)');
  log = await soloRun({ gifLayoutMode: 'solo', currentLayout: 'grid4' }, SRC({ layout: 'grid4', boxAspect: 1.5 }));
  assert(log.every((c) => c.key === 'solo' && c.shape === 0), 'Solo GIF from a built-in sheet layout keeps the portrait Solo card');
  log = await soloRun({ gifLayoutMode: 'solo', currentLayout: 'land2' }, SRC({ layout: 'land2', boxAspect: 1.3 }));
  assert(log.every((c) => c.key === 'solo' && c.shape === 1.3), 'Solo GIF from a landscape layout follows the final shot');
  log = await soloRun({ gifLayoutMode: 'solo', currentLayout: 'myframe' }, SRC({ layout: 'frame:abc123', boxAspect: 0.7 }));
  assert(log.every((c) => c.key === 'solo' && c.shape === 0.7), 'a frame:<id> guest layout is a custom frame too (a portrait spot gives a portrait window)');

  log = await soloRun({ gifLayoutMode: 'solo', currentLayout: 'solo' }, SRC({ layout: 'solo', boxAspect: 0.73 }));
  assert(log.every((c) => c.key === 'solo' && c.shape === 0), 'a guest already in Solo keeps the Solo sheet exactly as before');

  log = await soloRun({ gifLayoutMode: 'solo' }, SRC({ boxAspect: undefined }));
  assert(log.every((c) => c.shape === 0), 'no known final shot shape: the fixed Solo sheet');
  log = await soloRun({ gifLayoutMode: 'solo' }, SRC({ boxAspect: 6 }));
  assert(log.every((c) => c.shape === 2.2), 'a very wide shape is held to 2.2');
  log = await soloRun({ gifLayoutMode: 'solo' }, SRC({ boxAspect: 0.2 }));
  assert(log.every((c) => c.shape === 0.5), 'a very tall shape is held to 0.5');

  log = await soloRun({ gifLayoutMode: 'follow', currentLayout: 'strip4' }, SRC({ layout: 'strip4', boxAspect: 1.5 }));
  assert(log.every((c) => c.key === 'strip4' && c.shape === 0), 'Chosen layout (not Solo): untouched');

  log = await soloRun({ gifLayoutMode: 'design', gifThemeId: 'classic-no-layout', currentLayout: 'myframe' }, SRC({ boxAspect: 1.5 }));
  assert(log.every((c) => c.key === 'solo' && c.shape === 1.5 && c.backdrop === 'none'), 'a Ready design that sits in Solo also follows the final shot');

  log = await soloRun({ gifLayoutMode: 'design', gifThemeId: 'music-color-receipt', currentLayout: 'myframe' }, SRC({ boxAspect: 1.5 }));
  assert(log.every((c) => c.key === 'receipt1c' && c.shape === 1.5), 'the one-photo receipt design follows the final shot of a custom frame guest');

  log = await soloRun({ gifLayoutMode: 'design', gifThemeId: 'music-color-receipt', currentLayout: 'strip4' }, SRC({ layout: 'strip4', boxAspect: 1.5 }));
  assert(log.every((c) => c.key === 'receipt1c' && c.shape === 0), 'the receipt design keeps its own window for a strip guest');
  console.log('PASS: the Solo / receipt GIF follows the guest\'s final shot only while drawing, only for custom frame and landscape guests, never for strips or a guest already in Solo');
}

// 3d. the result screen records the shape, and both slideshow frame styles that fall back to Solo use it too
{
  assert(/boxAspect: gifFinalBoxAspect\(\), crops: shotCrops/.test(html), 'the GIF source snapshot must carry boxAspect');
  assert(/withGifSoloShape\(key, function \(\) \{ composeCanvas\(key, box, slots\); \}\)/.test(html), 'slideshow "layout" frames must use the Solo shape');
  assert(/withGifSoloShape\(key, function \(\) \{ composeCanvas\(key, box, \[slot\]\); \}\)/.test(html), 'slideshow "design" frames must use the Solo shape');
  console.log('PASS: boxAspect is recorded and the slideshow frame styles use the Solo shape');
}

// 3e. the real composeReceipt: every receipt style's one-photo window follows the shape, never taller than its own, other counts untouched
{
  const receiptFn = extractRange('function composeReceipt(layoutKey, targetCanvas, shots) {', '// ---- Setup controls (Event name section) ----');
  const styleList = html.slice(html.indexOf('var RECEIPT_STYLES = ['), html.indexOf('];', html.indexOf('var RECEIPT_STYLES = [')) + 2);
  const styleIds = [...styleList.matchAll(/\['([a-z]+)',/g)].map((m) => m[1]);
  assert(styleIds.length >= 16, 'found the receipt styles: ' + styleIds.join(','));
  const photoBoxes = [];
  const cvCtx = () => {
    const t = { measureText: (txt) => ({ width: String(txt).length * 7 }), createLinearGradient: () => ({ addColorStop() {} }), getTransform: () => ({ a: 1, b: 0 }) };
    return new Proxy(t, { get: (o, k) => (k in o ? o[k] : (typeof k === 'string' ? () => {} : undefined)), set: (o, k, v) => { o[k] = v; return true; } });
  };
  function receiptEnv() {
    const sb = {
      console, Math, Array, Object, Promise, Error, Set, Map, JSON, String, Number, Boolean, RegExp, Date,
      document: { createElement() { return { width: 1, height: 1, getContext: cvCtx }; } },
      layoutDef(k) { return { shots: k === 'receipt1c' ? 1 : (k === 'receipt' ? 3 : 1), color: true, kind: 'receipt' }; },
      labelInput: { value: 'Alitha Rose turns SEVEN' }, kickerText: 'KUROMI PARTY', currentDateLabel: () => 'DEC 4', receiptTime: () => new Date(2026, 11, 4, 12, 0),
      sessionNumber: 7, receiptStyle: 'classic', receiptCustomNote: '', receiptPrintGrey: false, isOutputTarget: () => false,
      backdropColor: '#ffffff', textColor: '#000000', lumOf: () => 0.9, overlay: null, gifShapeAspect: 0,
      roundRect() {}, ditherRegion() {}, pbCaptureDecorBase() {}, drawDecorLayer() {},
      drawImageCover(ctx, img, x, y, w, h) { photoBoxes.push({ w, h }); },
      shots: []
    };
    sb.window = sb;
    const c = vm.createContext(sb);
    vm.runInContext('const RECEIPT_W = 576, RECEIPT_DPI = 203;\n' + styleList + '\n' + receiptFn, c);
    return { c, sb };
  }
  function photoSize(style, key, shape) {
    const { c, sb } = receiptEnv();
    sb.receiptStyle = style; sb.gifShapeAspect = shape; photoBoxes.length = 0;
    const cv = { width: 0, height: 0, getContext: cvCtx };
    c.composeReceipt(key, cv, [{ _isShot: true, width: 1600, height: 1200 }, { _isShot: true }, { _isShot: true }]);
    assert(photoBoxes.length >= 1, style + ': a photo was drawn');
    return { w: photoBoxes[0].w, h: photoBoxes[0].h, canvasH: cv.height };
  }
  for (const style of styleIds) {
    const base = photoSize(style, 'receipt1c', 0);
    const wide = photoSize(style, 'receipt1c', 1.5);
    assert(Math.abs(wide.w / wide.h - 1.5) < 0.02, style + ': a 1.5 shape gives a 1.5 photo window, got ' + (wide.w / wide.h).toFixed(3));
    assert(wide.h < base.h && wide.canvasH < base.canvasH, style + ': the receipt gets shorter with a wide photo');
    const tall = photoSize(style, 'receipt1c', 0.5);
    assert(tall.h === base.h && tall.w === base.w, style + ': a final shot taller than the receipt window keeps the style\'s own window');
    const multi = photoSize(style, 'receipt', 1.5);
    const multiBase = photoSize(style, 'receipt', 0);
    assert(multi.h === multiBase.h, style + ': a 3-photo receipt ignores the shape');
  }
  assert(!/const ph = n === 1 \? Math\.round\(/.test(receiptFn), 'every receipt style must size its one-photo window through soloPh');
  console.log('PASS: all ' + styleIds.length + ' receipt styles follow a wider final shot, keep their own window otherwise, and ignore the shape for 2+ photos');
}

// ---- 4. Every GIF / GIF video leaves one timing line in the on-device diagnostics log (build time + longest screen freeze) ----
{
  const watchSrc = extractRange('function gifFreezeWatch()', 'function gifTimingEntry(');
  const entrySrc = extractRange('function gifTimingEntry(', 'async function gifJobBody(');
  const compactSrc = extractRange('function boxCompact(data)', 'function boxSave()');

  // 4a. the freeze watch: a 40 ms timer that arrives late by as long as the page was busy; hidden time is ignored; stop() is safe to repeat
  let now = 0, cb = null, cleared = 0, hidden = false, safety = 0;
  const sb = {
    Math, performance: { now: () => now },
    document: { get hidden() { return hidden; } },
    setInterval(f, ms) { assert.equal(ms, 40, 'the watch ticks every 40 ms'); cb = f; return 7; },
    clearInterval(id) { assert.equal(id, 7); cb = null; cleared++; },
    setTimeout(f, ms) { safety = ms; return 9; }
  };
  vm.createContext(sb);
  vm.runInContext(watchSrc + '\n' + entrySrc + '\n' + compactSrc, sb);
  const watch = sb.gifFreezeWatch();
  assert(safety > 0 && safety <= 300000, 'a watch that is never stopped ends itself');
  const tick = (t) => { now = t; if (cb) cb(); };
  tick(40); tick(80); tick(120);                 // on time
  tick(420);                                     // 300 ms since the last tick: the page was busy for 260 ms
  tick(460);
  hidden = true; tick(1460); hidden = false;     // tab / app in the background: timers are slowed down on purpose, not a freeze
  tick(2460); tick(2500);
  assert.equal(watch.stop(), 260, 'longest freeze is the late tick, not the hidden spell');
  assert.equal(watch.stop(), 260, 'stop() can be called again');
  assert.equal(cleared, 1, 'the timer is cleared once');
  tick(9999);                                    // no timer left
  assert.equal(watch.stop(), 260);
  console.log('PASS: freeze watch reports the longest busy moment, ignores hidden time, stops cleanly');

  // 4b. the log line is short, readable, and the black box keeps all of its values
  const typical = sb.gifTimingEntry({ mp4: false, totalMs: 3240, frameMs: 1130, encMs: 2110, freezeMs: 139.6, w: 900, h: 731, frames: 32, kb: 2539.7, waitMs: 41, fb: false });
  assert.equal(typical.msg, 'GIF built in 3.2s (frames 1.1s + encode 2.1s), longest freeze 140ms, 900x731, 32 frames, 2540KB');
  const worst = sb.gifTimingEntry({ mp4: true, totalMs: 123456, frameMs: 45678, encMs: 77778, freezeMs: 12345.6, w: 1920, h: 1920, frames: 120, kb: 12345.6, waitMs: 99999, fb: true });
  assert(worst.msg.length <= 150, 'the black box cuts a line at 150 characters, this one is ' + worst.msg.length);
  assert(/^GIF video built in 123\.5s/.test(worst.msg) && /MP4 not supported$/.test(worst.msg), 'a video that fell back to GIF says so');
  assert.deepEqual(Object.keys(typical.data), ['fmt', 'ms', 'frameMs', 'encMs', 'freezeMs', 'frames', 'kb', 'waitMs', 'fb']);
  assert.equal(typical.data.fmt, 'gif'); assert.equal(sb.gifTimingEntry({ mp4: true, totalMs: 1, frameMs: 1, encMs: 1, freezeMs: 1, w: 2, h: 2, frames: 1, kb: 1, waitMs: 0 }).data.fmt, 'mp4');
  const kept = sb.boxCompact(typical.data);
  assert.equal(Object.keys(kept).length, Object.keys(typical.data).length, 'the black box keeps every value of the timing line');
  assert.equal(kept.freezeMs, 140);
  console.log('PASS: timing line "' + typical.msg + '"');

  // 4c. it is wired into the real GIF job, on the black box (not the skipped tags), and the watch is stopped on every way out
  assert(/window\.pbDiag\('GIF', _dgLine\.msg, _dgLine\.data, false\)/.test(html), 'gifJobBody writes the GIF timing line');
  assert(!/var BOX_SKIP = \{[^}]*GIF/.test(html), 'GIF lines must not be skipped by the black box');
  const jobStart = html.indexOf('async function gifJobBody(');
  assert(jobStart > 0, 'gifJobBody is in the built page');
  const nextFn = /\n {6}(async )?function \w+\(/g; nextFn.lastIndex = jobStart + 30;
  const nextAt = nextFn.exec(html);
  assert(nextAt, 'something follows gifJobBody');
  const jobBody = html.slice(jobStart, nextAt.index);
  assert.equal((jobBody.match(/_dgGifFz\.stop\(\)/g) || []).length, 3, 'stopped when capture fails, when encoding fails and after encoding');
  assert(jobBody.indexOf('var _dgGifFz = gifFreezeWatch()') < jobBody.indexOf('var framesObj;'), 'the watch starts before the frames are made');
  assert(jobBody.indexOf('_dgEnc0 = performance.now()') < jobBody.indexOf('await encodeMp4('), 'the encode clock starts before encoding');
  console.log('PASS: the timing line is wired into the GIF job and the watch stops on every way out');
}

// ---- 5. The small canvases a GIF frame is filtered on and read back from are CPU-backed; the big layout canvas is not ----
// (on the graphics chip every read waited for it: a 4-photo GIF with a colour filter took 2.7 s and froze the screen 130 ms at a time, now 1.2 s / ~40 ms;
//  drawing the whole layout sheet in software was the opposite: 2.9 s and 100-160 ms freezes, so that one must stay on the chip)
{
  const drawFn = extractRange('async function gifDrawMotionItem(', 'function gifComposeScaledFrame(');
  const asked = [];
  const sbx = {
    Promise, Math, Object,
    drawImageCover() {}, applyFilterToCanvas() {}, createImageBitmap: async () => ({ close() {} }),
  };
  vm.createContext(sbx);
  vm.runInContext(drawFn, sbx);
  const sc = { width: 8, height: 6, getContext(type, opts) { asked.push(opts); return { imageSmoothingEnabled: true, imageSmoothingQuality: 'low', clearRect() {} }; } };
  await sbx.gifDrawMotionItem(sc, { isCanvas: true, canvas: { width: 4, height: 3 } }, null);
  assert.equal(asked.length, 1, 'the slot canvas context is asked for once');
  assert(asked[0] && asked[0].willReadFrequently === true && Object.keys(asked[0]).length === 1, 'a GIF slot canvas is CPU-backed (read often)');

  const layoutSrc = extractRange('async function gifIntoLayout(framesObj)', 'async function gifRawFrames(');
  assert(/var sc = src\.getContext\('2d', \{ willReadFrequently: true \}\)/.test(layoutSrc), 'the session-recording frame canvas is CPU-backed');
  const encSrc = extractRange('async function encodeGif(', '// 2. Prefer Web Worker encoding');
  assert(/var sCtx = sampleCanvas\.getContext\('2d', \{ willReadFrequently: true \}\)/.test(encSrc), 'the palette sample canvas is CPU-backed');
  const mbSrc = extractRange('async function gifIntoLayoutMultiBox(', '// ---- Final Shots Slideshow ----');
  assert(/small\.getContext\('2d', \{ willReadFrequently: true \}\)/.test(mbSrc), 'the small output canvas stays CPU-backed');
  assert(!/box\.getContext\(/.test(mbSrc) && !/box\.getContext\(/.test(layoutSrc), 'the big layout canvas must stay on the graphics chip (software drawing of the whole sheet was twice as slow)');
  console.log('PASS: GIF slot / frame / sample canvases are CPU-backed, the layout canvas is not');
}

// ---- 6. Final Shots Slideshow: its own Ready design pick, and the option stays clickable ----
// A renter with a 3-spot Christmas custom frame in the preview and a one-photo Receipt Solo as the saved main layout could not click
// "Final Shots Slideshow" (it looked only at the main layout: 1 photo) and "Chosen layout" was named after Receipt Solo. They also could not
// choose which Ready design the slideshow photos sit in: it was tied to the chosen layout / the GIF's design.
{
  // 6a. the built page carries the new option, its list host and the save / load
  for (const needle of ['<option value="ready"', 'id="gifSlideDesignHost"', 'id="gifDesignHome"', 'data-tip-preview="slidedesign"', 'function gifSlideDesignTheme()', 'function gifPickerMode()']) {
    assert(html.includes(needle), 'built page is missing: ' + needle);
  }
  assert(/gifSlideFrame: gifSlideFrame, gifSlideThemeId: gifSlideThemeId/.test(html), 'gifSlideThemeId must be saved with the setup');
  assert(/s\.gifSlideFrame === 'ready'/.test(html) && /s\.gifSlideThemeId/.test(html), 'the Ready design slide frame and its design must be loaded from a saved setup');
  assert(/gifSlideFrame = \(gsf\.value === 'design' \|\| gsf\.value === 'layout' \|\| gsf\.value === 'ready'\)/.test(html), 'the slide frame select must accept Ready design');
  assert(/var slideBlocked = noMultiPossible && !anyMultiFrame;\s*slideOpt\.disabled = slideBlocked;/.test(html), 'the slideshow option is only blocked when no layout can hold 2+ photos');
  console.log('PASS: built page has the slideshow Ready design option, its list host and its save / load');
}

const XMAS = { id: 'xmas', spots: [1, 2, 3] };
const frameEnv = (over) => {
  const e = makeEnv(Object.assign({
    frameById: (id) => (id === 'xmas' ? XMAS : null), frameShotCount: (f) => f.spots.length,
    setupLayout: 'receipt1c', currentLayout: 'myframe', activeFrameId: 'xmas'
  }, over || {}));
  e.sandbox.mainLayoutKey = () => e.sandbox.setupLayout;
  return e;
};

// 6b. the slideshow's own design pick
{
  const { ctx } = makeEnv({ gifSlideFrame: 'ready', gifSlideThemeId: 'music-color-receipt', gifMotionStyle: 'slideshow' });
  assert.equal(ctx.gifSlideDesignTheme().id, 'music-color-receipt', 'the slideshow uses the design picked for it');
  assert.equal(ctx.gifPickerMode(), 'slide'); assert.equal(ctx.gifPickerId(), 'music-color-receipt'); assert.equal(ctx.gifPickerTheme().id, 'music-color-receipt');
  ctx.gifSlideThemeId = 'two-up'; assert.equal(ctx.gifSlideDesignTheme(), null, 'a 2-photo design cannot be a slideshow frame');
  ctx.gifSlideThemeId = 'gone'; assert.equal(ctx.gifSlideDesignTheme(), null, 'a design that no longer exists is ignored');
  ctx.gifSlideThemeId = 'classic-no-layout'; assert.equal(ctx.gifSlideDesignTheme().id, 'classic-no-layout', 'a theme with no layout of its own sits in Solo');
  ctx.gifSlideFrame = 'card'; assert.equal(ctx.gifSlideDesignTheme(), null, 'only slide frame = Ready design uses it');
  assert.equal(ctx.gifPickerMode(), '', 'slideshow with another frame: the design list is hidden');

  // the two picks never touch each other
  const e = makeEnv({ gifMotionStyle: 'auto', gifLayoutMode: 'design', gifThemeId: 'music-color-receipt', gifSlideFrame: 'ready', gifSlideThemeId: 'classic-no-layout' });
  assert.equal(e.ctx.gifPickerMode(), 'gif'); assert.equal(e.ctx.gifPickerId(), 'music-color-receipt'); assert.equal(e.ctx.gifDesignTheme().id, 'music-color-receipt');
  e.ctx.gifMotionStyle = 'slideshow';
  assert.equal(e.ctx.gifPickerMode(), 'slide'); assert.equal(e.ctx.gifPickerId(), 'classic-no-layout', 'with the slideshow on, the list edits the slideshow pick');
  assert.equal(e.ctx.gifDesignTheme().id, 'music-color-receipt', 'the live GIF design pick is left alone');
  e.ctx.gifMotionStyle = 'auto'; e.ctx.gifLayoutMode = 'follow';
  assert.equal(e.ctx.gifPickerMode(), '', 'no Ready design anywhere: the list is hidden');
  console.log('PASS: the slideshow has its own Ready design pick, separate from the GIF design and the chosen layout');
}

// 6c. the layout shown in the preview counts: a 3-spot frame means 3 photos, and "Chosen layout" is not named after Receipt Solo
{
  let { ctx } = frameEnv();
  assert.equal(ctx.gifPreviewLayoutKey(), 'frame:xmas', 'a custom frame in the preview is frame:<id>');
  let st = ctx.gifEffectiveShotCount('receipt1c');
  assert.equal(st.curShots, 1); assert.equal(st.maxShots, 3, 'the 3-spot frame in the preview can give guests 3 photos');
  assert.equal(ctx.gifGuestLayoutVaries(), true, 'preview frame and saved main layout differ: do not name "Chosen layout" after Receipt Solo');

  ({ ctx } = frameEnv({ currentLayout: 'receipt1c' }));
  st = ctx.gifEffectiveShotCount('receipt1c');
  assert.equal(st.maxShots, 1, 'preview and main layout agree on one photo: no multi-photo');
  assert.equal(ctx.gifGuestLayoutVaries(), false, 'one layout everywhere: it can be named');

  ({ ctx } = frameEnv({ activeFrameId: '' }));
  assert.equal(ctx.gifPreviewLayoutKey(), '', 'a custom frame with no id yields no key');
  assert.equal(ctx.gifEffectiveShotCount('receipt1c').maxShots, 1);

  ({ ctx } = frameEnv({ setupLayout: 'sheet:abc', currentLayout: 'framesheet' }));
  assert.equal(ctx.gifGuestLayoutVaries(), false, 'a collage sheet is the same layout whether called sheet:<id> or framesheet');
  ({ ctx } = frameEnv({ setupLayout: 'myframe', currentLayout: 'myframe' }));
  ctx.mainLayoutKey = () => 'frame:xmas';
  assert.equal(ctx.gifGuestLayoutVaries(), false, 'the preview frame IS the main layout: it can be named');
  console.log('PASS: the preview layout counts for the shot count and the "Chosen layout" label');
}

// 6d. every slide sits in the picked design, whatever the guest's layout; the booth is put back exactly
{
  const SRC3 = (over) => Object.assign({ layout: 'frame:xmas', boxAspect: 1.5, crops: {}, decor: [] }, over || {});
  const run = async (env, srcOver) => {
    const made = [];
    const e = makeEnv(Object.assign({
      gifSlideFrame: 'ready', gifSlideThemeId: 'music-color-receipt', gifMotionStyle: 'slideshow', currentLayout: 'myframe',
      document: { createElement(tag) { const c = new MockCanvas(); made.push(c); return c; } }
    }, env || {}));
    e.ctx._gifSrc = Object.assign(SRC3(srcOver), { shots: e.sandbox.shotCanvases.slice(0, 3), clips: e.sandbox.shotMotionClips });
    const before = boothSnapshot(e.sandbox);
    const framesObj = await e.ctx.gifSlideshowFrames();
    assert(framesObj && framesObj.frames.length >= 3, 'slideshow frames are produced');
    for (const f of framesObj.frames) await f.make();
    assert.equal(boothSnapshot(e.sandbox), before, 'every booth setting is put back after the slides are drawn');
    assert.equal(e.sandbox.gifShapeAspect, 0, 'the fixed shape is back after drawing');
    return { framesObj, log: e.composeLog, sandbox: e.sandbox, fills: made.flatMap((c) => c._fills) };
  };

  // a 3-photo guest (3-spot Christmas frame), chosen layout = a multi-photo layout, GIF design = something else entirely
  let r = await run({ gifLayoutMode: 'follow', gifThemeId: 'two-up', setupLayout: 'myframe' });
  assert.equal(r.framesObj.frames.length, 3 * 3, '3 photos: 3 holds + 2 fade steps each');
  assert(r.log.length >= 3, 'the design is composed for sizing and for the slides');
  for (const c of r.log) {
    assert.equal(c.key, 'receipt1c', 'composed in the design\'s own layout, not the guest\'s frame and not the GIF design\'s layout, got ' + c.key);
    assert.equal(c.receiptStyle, 'player', 'the design\'s receipt style is applied while a slide is drawn');
    assert.equal(c.kicker, 'ON REPEAT · LIVE'); assert.equal(c.text, '#18181b');
    assert.equal(c.overlay, null, 'the guest\'s custom frame overlay must not be drawn on the design');
    assert.equal(c.logo, null); assert.equal(JSON.stringify(c.decor), '[]');
    assert.equal(c.label, 'CZ Click Event', 'the event name typed in Setup is kept');
    assert.equal(c.shape, 1.5, 'a custom frame guest: the slide takes the shape of the final shot');
  }
  assert.equal(r.framesObj.width, 320); assert.equal(r.framesObj.height, 960, 'the slideshow takes the size of the design (600x1800 scaled to 960 high)');

  // the design's own frame colour fills the slide (read while the design is applied), not the booth's
  assert(r.fills.includes('#ffffff'), 'slide fill follows the design\'s frame colour');
  assert(!r.fills.includes('#222222'), 'the booth\'s own frame colour must not leak into the design\'s slide');

  // a guest in a strip: still the design, no shape change
  r = await run({}, { layout: 'strip4', boxAspect: 1.2 });
  assert(r.log.every((c) => c.key === 'receipt1c' && c.shape === 0), 'a strip guest keeps the receipt design\'s own window');

  // a design with no layout of its own sits in Solo, in its own look
  r = await run({ gifSlideThemeId: 'classic-no-layout' });
  assert(r.log.every((c) => c.key === 'solo' && c.backdrop === 'none'), 'a classic theme with no layout uses the Solo layout in its own look');

  // nothing usable picked: the Polaroid card, never a broken slideshow
  for (const bad of ['', 'gone', 'two-up']) {
    r = await run({ gifSlideThemeId: bad });
    assert.equal(r.log.length, 0, 'no usable design (' + (bad || 'none') + '): the Polaroid card is used, the booth layout engine is not');
    assert.equal(r.framesObj.frames.length, 9);
  }

  // the other slide frames never read the slideshow's design pick
  r = await run({ gifSlideFrame: 'design', gifSlideThemeId: 'music-color-receipt' });
  assert(r.log.every((c) => c.key !== 'receipt1c' || c.receiptStyle === 'classic'), 'slide frame = event design ignores the Ready design pick');
  r = await run({ gifSlideFrame: 'card', gifSlideThemeId: 'music-color-receipt' });
  assert.equal(r.log.length, 0, 'slide frame = Polaroid card ignores the Ready design pick');
  console.log('PASS: Ready design slideshow draws every final photo in the picked design, restores the booth, falls back to the Polaroid card');
}

console.log('OK: GIF Ready design frame + Solo / receipt follow the final shot + GIF timing line + CPU-backed frame canvases + slideshow Ready design');
