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
    titleStyle: 'filmframe', kickerText: 'CHRISTMAS', titleUpper: true, themeArt: ['holly'], artPal: { line: '#fff' }, receiptStyle: 'classic', receiptTexts: {},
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
  assert(/withGifSoloShape\(key, function \(\) \{ composeCanvas\(key, (?:box|cv), slots\); \}\)/.test(html), 'slideshow "layout" frames must use the Solo shape');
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
    vm.runInContext('const RECEIPT_W = 576, RECEIPT_DPI = 203;\n' + styleList + '\n' + readFileSync(new URL('../protected/src/ui/design-words.js', import.meta.url), 'utf8') + '\n' + receiptFn, c);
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
  assert(/gifSlideFrame = \(gsf\.value === 'design' \|\| gsf\.value === 'layout' \|\| gsf\.value === 'ready' \|\| gsf\.value === 'custom'\)/.test(html), 'the slide frame select must accept Ready design and Uploaded design');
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
  assert.equal(r.framesObj.frames.length, 3, '3 photos: one frame each, straight cuts');
  assert(r.framesObj.frames.every((f) => f.dither === true), 'every still photo of the slideshow is dithered');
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
  assert.equal(r.framesObj.width, 400); assert.equal(r.framesObj.height, 1200, 'the slideshow takes the size of the design (600x1800 scaled to 1200 high)');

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
    assert.equal(r.framesObj.frames.length, 3);
  }

  // the other slide frames never read the slideshow's design pick
  r = await run({ gifSlideFrame: 'design', gifSlideThemeId: 'music-color-receipt' });
  assert(r.log.every((c) => c.key !== 'receipt1c' || c.receiptStyle === 'classic'), 'slide frame = event design ignores the Ready design pick');
  r = await run({ gifSlideFrame: 'card', gifSlideThemeId: 'music-color-receipt' });
  assert.equal(r.log.length, 0, 'slide frame = Polaroid card ignores the Ready design pick');
  console.log('PASS: Ready design slideshow draws every final photo in the picked design, restores the booth, falls back to the Polaroid card');
}

// ---- 7. Final Shots Slideshow: straight cuts at half a second, photos that keep their colours, and a sharp 1080p video ----
// The slideshow held each photo 1.3 s and blended to the next through two 70 ms frames (33% / 66% double exposures). In a 256-colour GIF
// those blends were muddy, the whole loop felt slow, and a plain nearest-colour pass flattened skin tones and blush. Now: half a second per
// photo and a straight cut to the next (like a phone slideshow), each still photo colour-reduced with Floyd-Steinberg error diffusion, and
// for a GIF VIDEO (MP4) the photo fills a picture of up to 1080p with no card, a keyframe at every photo and a higher bitrate.
{
  // 7a. the timeline, in a recording canvas
  let nextId = 0;
  class RecCanvas {
    constructor(w = 300, h = 150) { this.width = w; this.height = h; this._id = nextId++; this.calls = []; this.ctxOpts = null; }
    getContext(type, opts) {
      const self = this; self.ctxOpts = opts || null;
      return {
        canvas: self, imageSmoothingEnabled: true, imageSmoothingQuality: 'low', globalAlpha: 1, fillStyle: '#000',
        save() {}, restore() {}, translate() {}, rotate() {}, scale() {}, createLinearGradient() { return { addColorStop() {} }; },
        fillRect() { self.calls.push(['fill']); },
        clearRect() { self.calls.push(['clear']); },
        drawImage(src, x, y) { self.calls.push(['draw', src && src._id, x, y, this.globalAlpha]); },
        getImageData(x, y, w, h) { return { data: new Uint8ClampedArray(w * h * 4), width: w, height: h }; }
      };
    }
  }
  const slideEnv = (shotCount, over, dims) => {
    const e = makeEnv(Object.assign({ gifSlideFrame: 'card', gifMotionStyle: 'slideshow', document: { createElement: () => new RecCanvas() } }, over || {}));
    const [sw, sh] = dims || [1600, 1200];
    const shots = Array.from({ length: shotCount }, () => Object.assign(new RecCanvas(sw, sh), { _isShot: true }));
    e.ctx._gifSrc = { layout: 'strip4', boxAspect: 1.33, crops: {}, decor: [], shots, clips: [] };
    e.sandbox.drawImageCover = (ctx, img, x, y, w, h) => { ctx.canvas.calls.push(['cover', img && img._id, x, y, w, h, img && img.width, img && img.height, img && img.calls && img.calls[0] && img.calls[0][1]]); };
    return e;
  };

  const e3 = slideEnv(3);
  const fo = await e3.ctx.gifSlideshowFrames();
  assert.equal(fo.frames.length, 3, '3 photos = 3 frames: straight cuts, no slide frame and no fade frames');
  assert.deepEqual(Array.from(fo.frames, (f) => f.time), [0, 500, 1000], 'each photo shows half a second (it was 1.3 s)');
  assert.equal(fo.durationMs, 1500, 'the loop is 3 x 500 ms (it was 4.3 s)');
  assert.equal(fo.localPalettes, true, 'every frame still gets its own palette');
  assert(fo.frames.every((f) => f.dither === true), 'every still photo is dithered so it keeps its real colours');
  assert.equal(fo.video, false, 'a GIF is not built as a video'); assert.equal(fo.stills, true, 'the encoder is told these are stills');

  // each frame = the photo's card, drawn once from scratch: cleared first, nothing blended, nothing slid in from the side
  const seenCards = [];
  for (let i = 0; i < 3; i++) {
    const cv = await fo.frames[i].make();
    const calls = cv.calls.slice(); cv.calls.length = 0;
    assert.equal(calls[0][0], 'clear', 'frame ' + i + ' is cleared first');
    const covers = calls.filter((c) => c[0] === 'cover');
    assert.equal(covers.length, 1, 'frame ' + i + ' draws exactly one photo');
    assert.equal(covers[0][8], e3.ctx._gifSrc.shots[i]._id, 'frame ' + i + ' shows photo ' + i + ' (through a copy made for the card)');
    const gcard = e3.ctx.slideCardGeometry(1600 / 1200);
    assert(covers[0][6] <= Math.ceil(Math.max(gcard.pw, gcard.ph) * gcard.k * 1.25) && covers[0][6] < 1600, 'frame ' + i + ' draws a copy sized for the card window, not the full camera photo, got ' + covers[0][6]);
    assert.notEqual(covers[0][1], e3.ctx._gifSrc.shots[i]._id);
    assert.equal(calls.filter((c) => c[0] === 'draw').length, 0, 'no picture is drawn over another one (no slide, no blend)');
    assert(calls.some((c) => c[0] === 'fill'), 'a GIF keeps the card and the coloured background');
    seenCards.push(covers[0][1]);
  }
  assert.equal(new Set(seenCards).size, 3, 'three different photos');
  assert.equal((await fo.frames[0].make()).ctxOpts.willReadFrequently, true, 'a GIF picture is read pixel by pixel: CPU-backed canvas');

  // one photo: nothing to cut to
  const one = await slideEnv(1).ctx.gifSlideshowFrames();
  assert.equal(one.frames.length, 1, 'a single photo is one still frame');
  assert.equal(one.frames[0].dither, true);

  // the Polaroid card is 1200 px wide on every device (low-RAM iPads too) and within the 1200 px cap
  const g = e3.ctx.slideCardGeometry(1.5);
  assert.equal(g.ow, 1200); assert(g.outW <= 1200 && g.outH <= 1200);
  const eLow = slideEnv(3); eLow.sandbox.isLowRamIos = () => true;
  assert.equal(eLow.ctx.slideCardGeometry(1.5).ow, 1200, 'low-RAM iPads get the same sharp card');
  assert(fo.width <= 1200 && fo.height <= 1200, 'a GIF stays within 1200 px');
  // the other slide frame that draws still photos (the event layout, photos dropping in) dithers too
  const eLay = slideEnv(4, { gifSlideFrame: 'layout' });
  eLay.sandbox.shotCanvases = eLay.ctx._gifSrc.shots; eLay.sandbox.layoutDef = () => ({ shots: 4, kind: 'strip' }); eLay.sandbox.shotsNeeded = () => 4;
  const lay = await eLay.ctx.gifSlideshowFrames();
  assert(lay.frames.length >= 2 && lay.frames.every((f) => f.dither === true), 'layout slideshow frames are dithered');
  console.log('PASS: slideshow = half a second per photo, straight cuts (one picture per photo, no blend), dithered stills, 1200 px card');
}

// 7a3. LAG: a photo's shrunken copy is made when ITS picture is drawn and handed back right after (not all photos at once)
{
  const made = [];
  class LCanvas {
    constructor(w = 300, h = 150) { this.width = w; this.height = h; this.calls = []; this._id = LCanvas.n = (LCanvas.n || 0) + 1; made.push(this); }
    getContext() {
      const self = this;
      return { canvas: self, imageSmoothingEnabled: true, imageSmoothingQuality: 'low', globalAlpha: 1, fillStyle: '#000', save() {}, restore() {}, translate() {}, rotate() {}, scale() {},
        createLinearGradient() { return { addColorStop() {} }; }, fillRect() {}, clearRect() {}, drawImage(src) { self.calls.push(['draw', src && src._id, src && src.width]); }, getImageData(x, y, w, h) { return { data: new Uint8ClampedArray(w * h * 4), width: w, height: h }; } };
    }
  }
  const lazyEnv = (style, video, W, H, n = 4, over) => {
    made.length = 0;
    const e = makeEnv(Object.assign({ gifSlideFrame: style, gifMotionStyle: 'slideshow', document: { createElement: () => new LCanvas() } }, over || {}));
    const shots = Array.from({ length: n }, () => Object.assign(new LCanvas(W, H), { _isShot: true }));
    const first = made.length;                                   // the camera photos themselves
    e.ctx._gifSrc = { layout: 'solo', boxAspect: W / H, crops: {}, decor: [], shots, clips: [] };
    e.sandbox.drawImageCover = () => {};
    return { e, shots, first, video };
  };
  const copiesMade = (env) => made.slice(env.first).filter((c) => c._isShot);
  for (const [style, video] of [['design', false], ['design', true], ['card', true], ['card', false]]) {
    // 4 big camera photos (6000x4000): the stepped shrink needs in-between sizes
    const env = lazyEnv(style, video, 6000, 4000);
    const fo = await env.e.ctx.gifSlideshowFrames(video ? { video: true } : undefined);
    const atStart = copiesMade(env).length;
    assert(atStart <= 1, style + (video ? ' video' : ' GIF') + ': at the start at most the first photo is shrunk (sizing the picture), not all 4 (' + atStart + ')');
    for (let i = 0; i < 4; i++) {
      await fo.frames[i].make();
      const live = copiesMade(env).filter((c) => c.width > 0);
      assert.equal(live.length, 0, style + (video ? ' video' : ' GIF') + ' frame ' + i + ': its copy is handed back (width 0) as soon as the picture is drawn, ' + live.length + ' still held');
    }
    assert.equal(copiesMade(env).length, 4, style + (video ? ' video' : ' GIF') + ': one copy per photo, each made once');
    // the in-between sizes of the stepped shrink are handed back too: nothing but the output picture / layout box keeps memory
    const holding = made.slice(env.first).filter((c) => c.width > 0);
    assert(holding.length <= 3, style + ': only the output picture (and its layout box) still hold memory, got ' + holding.map((c) => c.width + 'x' + c.height).join(', '));
    // a second make() of the same picture (a fallback encoder re-draws) simply makes its copy again
    await fo.frames[1].make();
    assert.equal(copiesMade(env).length, 5, 'a repeated make() rebuilds its copy');
  }
  // the built page wires it: copies are lazy and dropped, intermediate sizes released
  assert(html.includes('function copyOf(i, maxSide) { return copies[i] || (copies[i] = steppedShotCopy(shots[i], maxSide)); }'), 'copyOf makes a photo copy on demand');
  assert(html.split('dropCopy(idx);').length === 2, 'every picture hands its copy back');
  assert(!html.includes('shots.map(function (src) { return steppedShotCopy('), 'no style makes all photo copies up front any more (except the layout build-up, which reuses them)');
  assert(html.includes('if (curImg !== src) { curImg.width = 0; curImg.height = 0; }'), 'in-between shrink canvases are released');
  console.log('PASS: slideshow photo copies are lazy (one per picture, dropped after) so a big camera photo never freezes the screen all at once');
}

// 7a2. GIF VIDEO (MP4): the photo fills the picture, up to 1080p, no card; levels, shapes and low-RAM iPads
{
  class RecCanvas {
    constructor(w = 300, h = 150) { this.width = w; this.height = h; this.calls = []; this.ctxOpts = null; this._id = RecCanvas.n = (RecCanvas.n || 0) + 1; }
    getContext(type, opts) {
      const self = this; self.ctxOpts = opts || null;
      return {
        canvas: self, imageSmoothingEnabled: true, imageSmoothingQuality: 'low', globalAlpha: 1, fillStyle: '#000',
        save() {}, restore() {}, translate() {}, rotate() {}, scale() {}, createLinearGradient() { return { addColorStop() {} }; },
        fillRect() { self.calls.push(['fill']); }, clearRect() { self.calls.push(['clear']); },
        drawImage(src, x, y) { self.calls.push(['draw', src && src._id, x, y]); },
        getImageData(x, y, w, h) { return { data: new Uint8ClampedArray(w * h * 4), width: w, height: h }; }
      };
    }
  }
  const videoEnv = (w, h, over, n = 3) => {
    const e = makeEnv(Object.assign({ gifSlideFrame: 'card', gifMotionStyle: 'slideshow', document: { createElement: () => new RecCanvas() } }, over || {}));
    const shots = Array.from({ length: n }, () => Object.assign(new RecCanvas(w, h), { _isShot: true }));
    e.ctx._gifSrc = { layout: 'strip4', boxAspect: w / h, crops: {}, decor: [], shots, clips: [] };
    e.sandbox.drawImageCover = (ctx, img, x, y, ww, hh) => { ctx.canvas.calls.push(['cover', img && img._id, x, y, ww, hh]); };
    return e;
  };
  const macroblocks = (w, h) => Math.ceil(w / 16) * Math.ceil(h / 16);
  const checkDims = (d, label) => {
    assert(d.w % 2 === 0 && d.h % 2 === 0, label + ': even width and height');
    assert(Math.max(d.w, d.h) <= 1920, label + ': long side at most 1920');
    assert(macroblocks(d.w, d.h) <= 8192, label + ': within H.264 level 4.0 (' + macroblocks(d.w, d.h) + ' macroblocks)');
  };

  // the size helper itself
  const { ctx: sc } = makeEnv({});
  let d = sc.slideVideoDims(4000, 2250); assert.deepEqual([d.w, d.h], [1920, 1080], '16:9 camera photo -> 1920x1080'); checkDims(d, '16:9');
  d = sc.slideVideoDims(2250, 4000); assert.deepEqual([d.w, d.h], [1080, 1920], 'portrait phone photo -> 1080x1920'); checkDims(d, 'portrait');
  d = sc.slideVideoDims(4800, 3200); checkDims(d, '3:2'); assert(d.w * d.h <= 1920 * 1080 * 1.001 && d.w * d.h > 1920 * 1080 * 0.9, '3:2 DSLR photo: about the pixels of 1080p, got ' + d.w + 'x' + d.h);
  assert(Math.abs(d.w / d.h - 1.5) < 0.01, '3:2 keeps its shape');
  d = sc.slideVideoDims(4000, 3000); checkDims(d, '4:3'); assert(Math.abs(d.w / d.h - 4 / 3) < 0.01, '4:3 keeps its shape');
  d = sc.slideVideoDims(1280, 720); assert.deepEqual([d.w, d.h], [1280, 720], 'a 720p webcam photo is never enlarged');
  d = sc.slideVideoDims(1279, 719); assert(d.w <= 1280 && d.h <= 720, 'an odd size rounds to even without growing more than a pixel');
  for (const [w, h] of [[3000, 3000], [5472, 3648], [6000, 4000], [1920, 1920], [2000, 800], [800, 2000], [4032, 3024], [3024, 4032], [1777, 1333]]) checkDims(sc.slideVideoDims(w, h), w + 'x' + h);
  const eLowD = makeEnv({}); eLowD.sandbox.isLowRamIos = () => true;
  d = eLowD.ctx.slideVideoDims(4000, 3000); assert(d.w * d.h > 1920 * 1080 * 0.9 && d.w * d.h <= 1920 * 1080 * 1.001, 'low-RAM iPads: the same 1080p video picture, got ' + d.w + 'x' + d.h); assert(d.w % 2 === 0 && d.h % 2 === 0);

  // the Polaroid-card slideshow as a video: the photo fills the picture, no card, no background
  const ev = videoEnv(4000, 3000);
  const fv = await ev.ctx.gifSlideshowFrames({ video: true });
  assert.equal(fv.video, true); assert.equal(fv.stills, true);
  checkDims({ w: fv.width, h: fv.height }, 'card as video');
  assert(fv.width * fv.height > 1500000, 'the video is built big (1080p class), got ' + fv.width + 'x' + fv.height);
  assert(Math.abs(fv.width / fv.height - 4 / 3) < 0.01, 'the picture has the photo\'s own shape');
  assert.deepEqual(Array.from(fv.frames, (f) => f.time), [0, 500, 1000], 'same half-second straight cuts as the GIF');
  assert.equal(fv.durationMs, 1500);
  const covers = new Set();
  for (let i = 0; i < 3; i++) {
    const cv = await fv.frames[i].make();
    const calls = cv.calls.slice(); cv.calls.length = 0;
    const cover = calls.filter((c) => c[0] === 'cover');
    assert.equal(cover.length, 1, 'video frame ' + i + ': one photo');
    assert.deepEqual(cover[0].slice(2, 6), [0, 0, fv.width, fv.height], 'the photo fills the whole picture');
    assert(!calls.some((c) => c[0] === 'fill'), 'no card, no coloured background in a video');
    assert.equal(calls.filter((c) => c[0] === 'draw').length, 0);
    covers.add(cover[0][1]);
    assert.equal(cv.ctxOpts.willReadFrequently, false, 'a video picture stays on the graphics chip');
  }
  assert.equal(covers.size, 3);

  // the photo copies are made at the video size, not the 960 px GIF size
  const evBig = videoEnv(5000, 2813, { gifSlideFrame: 'ready', gifSlideThemeId: '' });          // "Ready design" with nothing usable picked = the card
  const fvBig = await evBig.ctx.gifSlideshowFrames({ video: true });
  assert.deepEqual([fvBig.width, fvBig.height], [1920, 1080], 'Ready design with no design picked: full-frame 1080p photo too');
  const evPort = videoEnv(3000, 4000);
  const fvPort = await evPort.ctx.gifSlideshowFrames({ video: true });
  checkDims({ w: fvPort.width, h: fvPort.height }, 'portrait card as video'); assert(fvPort.height > fvPort.width, 'a portrait photo stays portrait');
  const evExt = videoEnv(6000, 1000);
  const fvExt = await evExt.ctx.gifSlideshowFrames({ video: true });
  assert(Math.abs(fvExt.width / fvExt.height - 2.2) < 0.02, 'an extreme panorama is cropped to the card\'s 2.2 limit, not stretched into a sliver');
  const evLow = videoEnv(4000, 3000); evLow.sandbox.isLowRamIos = () => true;
  const fvLow = await evLow.ctx.gifSlideshowFrames({ video: true });
  assert(fvLow.width * fvLow.height > 1920 * 1080 * 0.9, 'low-RAM iPads: the video slideshow is 1080p like other devices, got ' + fvLow.width + 'x' + fvLow.height);

  // the same photos as a GIF are still small and carry the card
  const evGif = videoEnv(4000, 3000);
  const fg = await evGif.ctx.gifSlideshowFrames();
  assert(fg.width <= 1200 && fg.height <= 1200 && fg.video === false, 'no options = a GIF: small, with the card');

  // event design / Ready design as a video: the design is built bigger, still one photo per frame
  const evD = videoEnv(4000, 3000, { gifSlideFrame: 'ready', gifSlideThemeId: 'music-color-receipt' });
  evD.sandbox.composeCanvas = (key, target) => { target.width = 1800; target.height = 2400; };
  const fvD = await evD.ctx.gifSlideshowFrames({ video: true });
  checkDims({ w: fvD.width, h: fvD.height }, 'Ready design as video');
  assert(fvD.width * fvD.height > 1000000 && fvD.width * fvD.height <= 1920 * 1080 * 1.001, 'a 1800x2400 design is kept near 1080p, got ' + fvD.width + 'x' + fvD.height);
  const fgD = await videoEnv(4000, 3000, { gifSlideFrame: 'ready', gifSlideThemeId: 'music-color-receipt' }).ctx.gifSlideshowFrames();
  assert(fgD.width <= 1200 && fgD.height <= 1200, 'the same design as a GIF is still capped at 1200 px');

  // wiring in the built page
  assert.equal((html.match(/gifSlideshowFrames\(\{ video: src\.format === 'mp4' \}\)/g) || []).length, 2, 'gifJobBody asks for the video build in both places it builds a slideshow');
  assert(/async function gifSlideshowFrames\(opts\)/.test(html) && /var video = !!\(opts && opts\.video\);/.test(html));
  assert((html.match(/await gifRebuildSmall\(\);/g) || []).length === 2 && /var gifRebuildSmall = async function \(\)/.test(html), 'a failed video encode rebuilds the slideshow at GIF size before the GIF fallback');
  assert(/if \(!framesObj \|\| !framesObj\.video\) return;/.test(html), 'only a slideshow built as a video is rebuilt');
  console.log('PASS: slideshow GIF video = full-frame 1080p (level 4.0 safe, shape kept, never enlarged, 640 px on low-RAM iPads), GIF unchanged in size');
}

// 7b. gifDitherFS keeps colours without speckling flat areas, and runs inside the GIF worker with the real gifenc
{
  const ditherSrc = extractRange('function gifDitherFS(', 'var _gifWorker = null');
  const dctx = vm.createContext({ Int16Array, Float32Array, Uint8Array });
  vm.runInContext(ditherSrc, dctx);
  const dither = dctx.gifDitherFS;
  const px = (w, h, f) => { const a = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const [r, g, b] = f(x, y); const i = (y * w + x) * 4; a[i] = r; a[i + 1] = g; a[i + 2] = b; a[i + 3] = 255; } return a; };

  // a flat area that is already (almost) a palette colour must stay flat: no speckle, and it compresses small
  const PAL = [[0, 0, 0], [200, 200, 200], [255, 255, 255]];
  let out = dither(px(24, 24, () => [203, 199, 198]), 24, 24, PAL);
  assert.equal(out.length, 24 * 24); assert(out.every((v) => v === 1), 'a flat near-palette area gets one index everywhere (no dither speckle)');
  out = dither(px(8, 8, () => [255, 255, 255]), 8, 8, PAL);
  assert(out.every((v) => v === 2), 'pure white stays pure white');
  // an off-white card next to a slightly darker palette colour: it must not turn into a salt-and-pepper mix of the two
  out = dither(px(32, 32, () => [250, 250, 250]), 32, 32, [[240, 240, 240], [255, 255, 255]]);
  assert(out.every((v) => v === 1), 'a flat off-white card stays one colour (an already-close pixel passes no error on)');

  // a smooth ramp with only 4 greys available: the average of every small block is closer to the real grey than plain nearest-colour
  const GREY = [[0, 0, 0], [85, 85, 85], [170, 170, 170], [255, 255, 255]];
  const W = 64, H = 16, src = px(W, H, (x) => [x * 4, x * 4, x * 4]);
  const dith = dither(src, W, H, GREY);
  const nearest = new Uint8Array(W * H); for (let i = 0; i < W * H; i++) { let b = 0, bd = 1e9; for (let k = 0; k < 4; k++) { const d = Math.abs(src[i * 4] - GREY[k][0]); if (d < bd) { bd = d; b = k; } } nearest[i] = b; }
  const blockErr = (idx) => { let e = 0, n = 0; for (let y = 0; y + 4 <= H; y += 4) for (let x = 0; x + 8 <= W; x += 8) { let s = 0, t = 0; for (let yy = 0; yy < 4; yy++) for (let xx = 0; xx < 8; xx++) { const p = (y + yy) * W + x + xx; s += GREY[idx[p]][0]; t += src[p * 4]; } e += Math.abs(s - t) / 32; n++; } return e / n; };
  const eD = blockErr(dith), eN = blockErr(nearest);
  assert(eD < eN / 2, 'dithered blocks average much closer to the real colour than flat bands: ' + eD.toFixed(2) + ' vs ' + eN.toFixed(2));
  assert(dith.every((v) => v < 4), 'only real palette indices come out');
  assert.deepEqual(Array.from(dither(src, W, H, GREY)), Array.from(dith), 'same picture in, same picture out');

  // the worker: a frame marked dither goes through gifDitherFS; one that is not goes through the plain palette lookup (real gifenc)
  const gifencSrc = extractRange('function __gifencFactory()', '</script>');
  const helperSrc = extractRange('// Uniform 2D pixel sampler', 'var _gifWorker = null');
  const codeSrc = extractRange('var _gifWorkerCode = [', 'function getGifWorker()');
  const host = vm.createContext({ Uint8Array, Uint8ClampedArray, Int16Array, Float32Array, Int32Array, Uint32Array, Uint16Array, Map, Math, Array, Object, Error, console });
  vm.runInContext(helperSrc + '\n' + codeSrc + '\nvar __code = _gifWorkerCode;', host);
  assert(/function gifDitherFS\(/.test(host.__code), 'the worker is given gifDitherFS');
  const runWorker = (dith) => {
    const posts = [];
    const w = { postMessage: (m) => posts.push(m), console, Uint8Array, Uint8ClampedArray, Int16Array, Float32Array, Int32Array, Uint32Array, Uint16Array, Map, Math, Array, Object, Error };
    w.self = w; const wc = vm.createContext(w);
    vm.runInContext(gifencSrc + '\n' + host.__code, wc);
    const rgba = px(48, 48, (x, y) => [x * 5, y * 5, (x + y) * 2]);
    wc.self.onmessage({ data: { cmd: 'init', jobId: 7, sampleBuffer: null } });
    wc.self.onmessage({ data: { cmd: 'frame', jobId: 7, frameIndex: 0, width: 48, height: 48, delay: 900, localPalettes: true, dither: dith, reuseCount: 0, buffer: rgba.buffer } });
    wc.self.onmessage({ data: { cmd: 'finish', jobId: 7 } });
    assert(!posts.some((m) => m.cmd === 'error'), 'worker error: ' + JSON.stringify(posts.find((m) => m.cmd === 'error')));
    const done = posts.find((m) => m.cmd === 'done');
    assert(done && done.buffer, 'the worker returns the GIF');
    return Buffer.from(done.buffer);
  };
  const plainGif = runWorker(false), ditherGif = runWorker(true);
  assert.equal(plainGif.slice(0, 6).toString(), 'GIF89a'); assert.equal(ditherGif.slice(0, 6).toString(), 'GIF89a');
  assert(!plainGif.equals(ditherGif), 'a frame marked dither is colour-reduced differently from a plain one');
  // wired in the built page: the frame message carries the flag in the worker path, and the main-thread fallback honours it
  assert(/dither: !!\(frame && frame\.dither\)/.test(html), 'encodeGif passes the dither flag to the worker');
  assert(/\(frame && frame\.dither\) \? gifDitherFS\(rgba, width, height, pal\)/.test(html), 'the main-thread fallback dithers marked frames too');
  console.log('PASS: gifDitherFS keeps flat areas clean, restores colour on ramps, and runs in the worker with the real gifenc');
}

// ---- 8. Uploaded custom GIF frame design (separate from print layouts) ----
{
  // 8a. built page carries the option in both GIF frame layout & Slide frame, upload controls, save/load, and asset sync
  for (const needle of [
    '<option value="custom"', 'id="gifCustomHome"', 'id="gifCustomRow"', 'id="gifCustomThumb"',
    'id="gifCustomInput"', 'id="gifCustomRemove"', 'id="gifCustomFromFrames"', 'id="gifSlideCustomHost"',
    'data-tip-preview="gifcustom"', 'function cleanGifCustomFrame(', 'function composeGifCustomFrame(',
    'async function handleGifCustomFrameFile('
  ]) assert(html.includes(needle), 'built page is missing custom GIF frame piece: ' + needle);
  assert(/gifCustomFrame: \(typeof cleanGifCustomFrame === 'function' \? cleanGifCustomFrame\(gifCustomFrame\) : null\)/.test(html), 'gifCustomFrame must be saved with the setup');
  assert(/s\.gifLayout === 'custom'/.test(html) && /s\.gifSlideFrame === 'custom'/.test(html) && /gifCustomFrame = \(s\.gifCustomFrame/.test(html), 'custom GIF frame settings must be loaded from a saved setup');
  assert(/if \(typeof gifCustomFrame !== 'undefined' && gifCustomFrame && gifCustomFrame\.id\)/.test(html), 'designAssetIds must include gifCustomFrame.id for sync');
  console.log('PASS: built page has custom uploaded GIF frame UI, save/load, and asset sync');

  // 8b. cleanGifCustomFrame sanitization
  const { ctx } = makeEnv({});
  assert.equal(ctx.cleanGifCustomFrame(null), null);
  assert.equal(ctx.cleanGifCustomFrame({ id: 'bad', w: 1200, h: 1200, spots: [{ x: 0, y: 0, w: 1, h: 1 }] }), null, 'invalid asset id rejected');
  const cleaned = ctx.cleanGifCustomFrame({ id: 'a1234567890abcdef', name: 'Wedding GIF Border', w: 1200, h: 1500, spots: [{ x: 0.1, y: 0.1, w: 0.8, h: 0.7 }], overlayOnly: true });
  assert.equal(cleaned.id, 'a1234567890abcdef');
  assert.equal(cleaned.w, 1200); assert.equal(cleaned.h, 1500);
  assert.equal(cleaned.overlayOnly, true);

  // 8c. Live Motion GIF with uploaded 1-photo border overlay (never calls print composeCanvas, restores booth, falls back if empty)
  const drawCalls = [];
  const fakeImg = { width: 1200, height: 1500, _isFrameImg: true };
  const overlayFrame = { id: 'a1234567890abcdef', name: 'Party Border', w: 1200, h: 1500, spots: [{ x: 0, y: 0, w: 1, h: 1 }], overlayOnly: true };
  const eLive = makeEnv({
    gifLayoutMode: 'custom', gifCustomFrame: overlayFrame, currentLayout: 'strip4',
    assetImg: (id) => (id === overlayFrame.id ? fakeImg : null),
    drawImageCover: (cx, img, x, y, w, h) => drawCalls.push(['cover', x, y, w, h, !!img]),
    document: {
      createElement() {
        const cv = new MockCanvas();
        const origGet = cv.getContext.bind(cv);
        cv.getContext = function () {
          const c = origGet();
          c.drawImage = (src, ...args) => { if (src === fakeImg) drawCalls.push(['frameImg', ...args]); };
          return c;
        };
        return cv;
      }
    }
  });
  const beforeLive = boothSnapshot(eLive.sandbox);
  const outLive = await eLive.ctx.gifIntoLayout({ frames: [], width: 640, height: 480 });
  assert(outLive && outLive.frames && outLive.frames.length >= 1, 'custom uploaded frame produces live motion GIF frames');
  assert.equal(outLive.width, 960); assert.equal(outLive.height, 1200, 'live GIF preserves uploaded 1200x1500 aspect at 1200 cap');
  assert.equal(outLive.localPalettes, true, 'live motion GIF enables per-frame local palettes');
  assert(outLive.frames.some((fr) => fr.bayer === true && fr.sharpen > 0), 'live motion GIF frames use Bayer dithering and sharpening');
  drawCalls.length = 0;
  await outLive.frames[0].make();
  assert.equal(eLive.composeLog.length, 0, 'uploaded GIF frame must not compose the guest print layout');
  assert(drawCalls.some((c) => c[0] === 'frameImg'), 'uploaded transparent border PNG is drawn on top');
  assert.equal(boothSnapshot(eLive.sandbox), beforeLive, 'booth settings untouched');

  // Missing custom frame falls back cleanly to guest layout
  const eMiss = makeEnv({ gifLayoutMode: 'custom', gifCustomFrame: null, currentLayout: 'strip4' });
  const outMiss = await eMiss.ctx.gifIntoLayout({ frames: [], width: 640, height: 480 });
  await outMiss.frames[0].make();
  assert(eMiss.composeLog.every((c) => c.key === 'strip4'), 'missing uploaded GIF frame falls back to guest layout');

  // 8d. Final Shots Slideshow with uploaded 1-photo frame (GIF <=1200px & MP4 up to 1080p keeping the frame!)
  const eSlide = makeEnv({
    gifMotionStyle: 'slideshow', gifSlideFrame: 'custom', gifCustomFrame: overlayFrame,
    assetImg: (id) => (id === overlayFrame.id ? fakeImg : null),
    drawImageCover: () => {}
  });
  eSlide.ctx._gifSrc = { layout: 'strip4', boxAspect: 1.33, crops: {}, decor: [], shots: eSlide.sandbox.shotCanvases.slice(0, 3), clips: [], customFrame: overlayFrame };
  const sGif = await eSlide.ctx.gifSlideshowFrames();
  assert.equal(sGif.frames.length, 3, '1-photo uploaded frame slideshow makes 3 straight-cut frames');
  assert.equal(sGif.width, 960); assert.equal(sGif.height, 1200, 'slideshow GIF uses uploaded frame aspect at 1200px cap');
  assert(sGif.frames.every((fr) => fr.dither === true && fr.sharpen > 0), 'slideshow frames dither + sharpen');
  for (const fr of sGif.frames) await fr.make();
  assert.equal(eSlide.composeLog.length, 0, 'slideshow custom frame never invokes print composeCanvas');

  const bigCustom = { id: 'a1234567890abcdef', name: 'HD Poster Frame', w: 1800, h: 2400, spots: [{ x: 0.1, y: 0.1, w: 0.8, h: 0.7 }], overlayOnly: true };
  const eSlideVid = makeEnv({
    gifMotionStyle: 'slideshow', gifSlideFrame: 'custom', gifCustomFrame: bigCustom,
    assetImg: (id) => (id === bigCustom.id ? fakeImg : null),
    drawImageCover: () => {}
  });
  eSlideVid.ctx._gifSrc = { layout: 'strip4', boxAspect: 1.33, crops: {}, decor: [], shots: eSlideVid.sandbox.shotCanvases.slice(0, 3), clips: [], customFrame: bigCustom };
  const sVid = await eSlideVid.ctx.gifSlideshowFrames({ video: true });
  assert.equal(sVid.video, true); assert.equal(sVid.stills, true);
  assert(sVid.width * sVid.height > 1500000 && sVid.width * sVid.height <= 1920 * 1080 * 1.001, 'slideshow MP4 keeps uploaded frame at 1080p class, got ' + sVid.width + 'x' + sVid.height);

  // 8e. Multi-spot uploaded GIF frame in Slideshow drops photos in one by one
  const multiFrame = { id: 'a9876543210fedcba', name: '3-Spot Strip GIF', w: 600, h: 1800, spots: [{ x: 0.1, y: 0.05, w: 0.8, h: 0.25 }, { x: 0.1, y: 0.35, w: 0.8, h: 0.25 }, { x: 0.1, y: 0.65, w: 0.8, h: 0.25 }] };
  const eMulti = makeEnv({
    gifMotionStyle: 'slideshow', gifSlideFrame: 'custom', gifCustomFrame: multiFrame,
    frameShotCount: (f) => (f && f.spots ? f.spots.length : 1),
    assetImg: () => fakeImg, drawImageCover: () => {}
  });
  eMulti.ctx._gifSrc = { layout: 'solo', boxAspect: 1.33, crops: {}, decor: [], shots: eMulti.sandbox.shotCanvases.slice(0, 3), clips: [], customFrame: multiFrame };
  const sMulti = await eMulti.ctx.gifSlideshowFrames();
  assert.equal(sMulti.frames.length, 3, '3-spot uploaded frame drops 3 photos in one by one');
  assert.equal(sMulti.width, 400); assert.equal(sMulti.height, 1200);
  console.log('PASS: uploaded custom GIF frame works for live motion, 1-photo slideshow (GIF + 1080p MP4), multi-spot slideshow, and falls back safely');
}

// ---- 9. GIF sharpness, perceptual 555 palette, Bayer motion dithering, and camera capture quality ----
{
  const gifencSrc = extractRange('function __gifencFactory()', '</script>');
  const helperSrc = extractRange('// Uniform 2D pixel sampler', 'var _gifWorker = null');
  const codeSrc = extractRange('var _gifWorkerCode = [', 'function getGifWorker()');
  const ctx9 = vm.createContext({ Uint8Array, Uint8ClampedArray, Int16Array, Float32Array, Int32Array, Uint32Array, Uint16Array, Map, Math, Array, Object, Error, console });
  vm.runInContext(gifencSrc + '\nvar gifenc = __gifencFactory();\n' + helperSrc + '\n' + codeSrc + '\nvar __code = _gifWorkerCode;', ctx9);

  // 9a. Busy >1800 unique rgb565 bin photo uses quantizePerceptual555 (not rgb444) and returns <=256 valid colors
  const W = 128, H = 128, busy = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4;
    busy[i] = (x * 2) & 255;
    busy[i + 1] = (y * 2) & 255;
    busy[i + 2] = ((x * 3 + y * 5) & 255);
    busy[i + 3] = 255;
  }
  const pal = ctx9.pickLocalPalette(ctx9.gifenc, busy, W, H);
  assert(Array.isArray(pal) && pal.length >= 128 && pal.length <= 256, 'perceptual555 palette size valid: ' + pal.length);
  assert(pal.every((c) => c.length === 3 && c.every((v) => v >= 0 && v <= 255)), 'every palette color is valid 8-bit RGB');
  assert(!/format:\s*uniq <= 1800 \? 'rgb565' : 'rgb444'/.test(html), 'pickLocalPalette must no longer drop to coarse 4-bit rgb444');

  // 9b. gifSharpenRgba boosts blurred edges while keeping flat regions 100% untouched
  const SW = 24, SH = 24, edge = new Uint8ClampedArray(SW * SH * 4);
  for (let y = 0; y < SH; y++) for (let x = 0; x < SW; x++) {
    const i = (y * SW + x) * 4;
    const v = x < 10 ? 60 : x === 10 ? 100 : x === 11 ? 155 : 200; // slightly soft step edge
    edge[i] = edge[i + 1] = edge[i + 2] = v; edge[i + 3] = 255;
  }
  const beforeContrast = edge[(12 * SW + 11) * 4] - edge[(12 * SW + 10) * 4];
  const flatBefore = edge[(12 * SW + 3) * 4];
  ctx9.gifSharpenRgba(edge, SW, SH, 0.5, 2);
  const afterContrast = edge[(12 * SW + 11) * 4] - edge[(12 * SW + 10) * 4];
  assert(afterContrast > beforeContrast, 'gifSharpenRgba increases soft edge contrast: ' + beforeContrast + ' -> ' + afterContrast);
  assert.equal(edge[(12 * SW + 3) * 4], flatBefore, 'flat regions remain 100% untouched (no grain)');

  // 9c. gifDitherBayer keeps flat areas clean and cuts banding error on smooth ramps
  const PAL = [[0, 0, 0], [85, 85, 85], [170, 170, 170], [255, 255, 255]];
  const flat = new Uint8ClampedArray(16 * 16 * 4);
  for (let i = 0; i < flat.length; i += 4) { flat[i] = 252; flat[i + 1] = 252; flat[i + 2] = 252; flat[i + 3] = 255; }
  const bFlat = ctx9.gifDitherBayer(flat, 16, 16, PAL);
  assert(bFlat.every((v) => v === 3), 'gifDitherBayer keeps flat near-white border spotless');
  const ramp = new Uint8ClampedArray(64 * 16 * 4);
  for (let y = 0; y < 16; y++) for (let x = 0; x < 64; x++) {
    const i = (y * 64 + x) * 4; ramp[i] = ramp[i + 1] = ramp[i + 2] = x * 4; ramp[i + 3] = 255;
  }
  const bRamp = ctx9.gifDitherBayer(ramp, 64, 16, PAL);
  const nearRamp = new Uint8Array(64 * 16);
  for (let i = 0; i < 64 * 16; i++) { let b = 0, bd = 1e9; for (let k = 0; k < 4; k++) { const d = Math.abs(ramp[i * 4] - PAL[k][0]); if (d < bd) { bd = d; b = k; } } nearRamp[i] = b; }
  const blockErr = (idx) => { let e = 0, n = 0; for (let y = 0; y + 4 <= 16; y += 4) for (let x = 0; x + 8 <= 64; x += 8) { let s = 0, t = 0; for (let yy = 0; yy < 4; yy++) for (let xx = 0; xx < 8; xx++) { const p = (y + yy) * 64 + x + xx; s += PAL[idx[p]][0]; t += ramp[p * 4]; } e += Math.abs(s - t) / 32; n++; } return e / n; };
  assert(blockErr(bRamp) < blockErr(nearRamp) * 0.75, 'gifDitherBayer reduces gradient banding cleanly');

  // 9d. Worker supports bayer + sharpen with real gifenc
  const posts = [];
  const w = { postMessage: (m) => posts.push(m), console, Uint8Array, Uint8ClampedArray, Int16Array, Float32Array, Int32Array, Uint32Array, Uint16Array, Map, Math, Array, Object, Error };
  w.self = w; const wc = vm.createContext(w);
  vm.runInContext(gifencSrc + '\n' + ctx9.__code, wc);
  wc.self.onmessage({ data: { cmd: 'init', jobId: 9, sampleBuffer: null } });
  wc.self.onmessage({ data: { cmd: 'frame', jobId: 9, frameIndex: 0, width: 128, height: 128, delay: 100, localPalettes: true, dither: false, bayer: true, sharpen: 0.42, reuseCount: 0, buffer: busy.slice().buffer } });
  wc.self.onmessage({ data: { cmd: 'finish', jobId: 9 } });
  assert(!posts.some((m) => m.cmd === 'error'), 'worker error on bayer+sharpen: ' + JSON.stringify(posts.find((m) => m.cmd === 'error')));
  const done9 = posts.find((m) => m.cmd === 'done');
  assert(done9 && Buffer.from(done9.buffer).slice(0, 6).toString() === 'GIF89a', 'worker emits valid GIF89a for bayer+sharpen+perceptual555');

  // 9e. Capture & encoding quality wiring in built page + desktop spin.mjs
  assert(/if \(nativeCam\.motionCapturing\) return \{[^}]*max:\s*1080,\s*q:\s*0\.9/.test(html), 'iOS native camera motion capture must be 1080px / 0.90 (not 640px)');
  assert(/gifSharpenCanvas\(dst,\s*0\.45,\s*2\)/.test(html), 'steppedShotCopy must sharpen downscaled camera shots');
  const spinSrc = readFileSync(join(ROOT, 'desktop', 'lib', 'spin.mjs'), 'utf8');
  assert(spinSrc.includes("'-crf', '18'"), 'desktop FFmpeg GIF MP4 must encode at high quality CRF 18');
  console.log('PASS: perceptual 555 palette, edge-preserving sharpening, Bayer motion dithering, worker support, and 1080p capture verified');
}

// ---- 10. Photo-matched exposure/WB tone calibration, black-frame rejection, capture guards & MP4 sharpening ----
{
  const mkSolidImg = (w, h, fn) => {
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const [r, g, b] = fn(x, y);
      const i = (y * w + x) * 4;
      data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 255;
    }
    return data;
  };
  const meanRgb = (data) => {
    let r = 0, g = 0, b = 0, n = data.length / 4;
    for (let i = 0; i < data.length; i += 4) { r += data[i]; g += data[i + 1]; b += data[i + 2]; }
    return { r: r / n, g: g / n, b: b / n, lum: (0.299 * r + 0.587 * g + 0.114 * b) / n };
  };

  // Real canvas simulator backed by pixel buffers so drawImageCover + getImageData + putImageData work on real pixels
  class PixelCanvas {
    constructor(w = 48, h = 48, rgba = null) {
      this.width = w; this.height = h;
      this._rgba = rgba ? new Uint8ClampedArray(rgba) : new Uint8ClampedArray(w * h * 4);
    }
    getContext() {
      const self = this;
      return {
        canvas: self, imageSmoothingEnabled: true, imageSmoothingQuality: 'high', globalAlpha: 1, fillStyle: '#000',
        save() {}, restore() {}, translate() {}, rotate() {}, scale() {},
        clearRect() { self._rgba.fill(0); },
        fillRect() {},
        drawImage(src) {
          if (src && src._rgba && src._rgba.length === self._rgba.length) self._rgba.set(src._rgba);
          else if (src && src._rgba) {
            for (let y = 0; y < self.height; y++) {
              const sy = Math.min(src.height - 1, Math.floor(y * src.height / self.height));
              for (let x = 0; x < self.width; x++) {
                const sx = Math.min(src.width - 1, Math.floor(x * src.width / self.width));
                const si = (sy * src.width + sx) * 4, di = (y * self.width + x) * 4;
                self._rgba[di] = src._rgba[si]; self._rgba[di + 1] = src._rgba[si + 1];
                self._rgba[di + 2] = src._rgba[si + 2]; self._rgba[di + 3] = src._rgba[si + 3];
              }
            }
          }
        },
        getImageData(x, y, w, h) { return { data: new Uint8ClampedArray(self._rgba), width: w, height: h }; },
        putImageData(id) { self._rgba.set(id.data); }
      };
    }
  }

  // Synthetic studio scene: 20% deep dark jeans/hair, 55% skin/wall midtones, 25% bright white shirt
  const makeScene = (mode) => mkSolidImg(48, 48, (x, y) => {
    const t = y / 48;
    if (mode === 'black') return [x % 2, 0, y % 2];
    if (mode === 'dim_real') return t < 0.25 ? [8, 8, 7] : t < 0.75 ? [28, 26, 22] : [52, 50, 44];
    if (mode === 'ambient_dark') {
      // Matches a dark greenish LED live view (~Lum 101, G > R, B crushed)
      if (t < 0.20) return [16, 18, 16];
      if (t < 0.75) return [104, 107, 84];
      return x < 24 ? [182, 184, 170] : [208, 210, 196];
    }
    // Flash-lit studio print (~Lum 165, warm/neutral daylight balance R > G > B)
    if (t < 0.20) return [24, 24, 26];
    if (t < 0.75) return [176, 166, 152];
    return x < 24 ? [232, 228, 222] : [248, 246, 242];
  });

  const filterCalls = [];
  const pEnv = makeEnv({
    Uint8Array, Uint32Array,
    document: { createElement(tag) { if (tag === 'canvas') return new PixelCanvas(48, 48); throw new Error('unexpected ' + tag); } },
    drawImageCover(ctx, src) { ctx.drawImage(src); },
    createImageBitmap(blob) { return Promise.resolve(new PixelCanvas(48, 48, blob._rgba)); },
    applyFilterToCanvas(c, opts) { filterCalls.push(opts || null); }
  });
  const pCtx = pEnv.ctx;

  // 10a. Dark green-tinted ambient live view matches bright warm flash still
  const darkPx = makeScene('ambient_dark');
  const brightPx = makeScene('flash_bright');
  const sDark = pCtx.gifRgbaToneStats(darkPx, 48 * 48);
  const sBright = pCtx.gifRgbaToneStats(brightPx, 48 * 48);
  assert.equal(sDark.blank, false); assert.equal(sBright.blank, false);
  const lut = pCtx.gifComputeToneLutFromStats(sDark, sBright);
  assert(lut && lut.expGain > 1.8 && lut.expGain < 4.5, 'dark ambient clip gets strong linear exposure lift, got ' + (lut && lut.expGain));
  assert(lut.wbR > lut.wbG && lut.wbB > lut.wbG, 'green ambient cast is corrected (R & B lifted relative to G)');
  assert(lut.gamma >= 0.96, 'shadow-preserving gamma stays >= 0.96 when lifting dark clips, got ' + lut.gamma);
  const cvDark = new PixelCanvas(48, 48, darkPx);
  pCtx.gifApplyToneLutToContext(cvDark.getContext('2d'), 48, 48, lut);
  const mBefore = meanRgb(darkPx), mRef = meanRgb(brightPx), mAfter = meanRgb(cvDark._rgba);
  assert(Math.abs(mAfter.lum - mRef.lum) < 10, 'lifted GIF luminance (' + mAfter.lum.toFixed(1) + ') matches flash print (' + mRef.lum.toFixed(1) + '), was ' + mBefore.lum.toFixed(1));
  assert(mAfter.r > mAfter.g && mAfter.g > mAfter.b, 'white balance matches warm/neutral flash order R > G > B: ' + JSON.stringify(mAfter));
  assert(cvDark._rgba[0] < 45, 'deep dark jeans/shadows stay rich and dark (not milky grey), got ' + cvDark._rgba[0]);
  const hi1 = cvDark._rgba[(42 * 48 + 10) * 4], hi2 = cvDark._rgba[(42 * 48 + 36) * 4];
  assert(hi2 > hi1, 'highlight detail on white shirt is preserved without flat clipping (' + hi1 + ' < ' + hi2 + ')');

  // 10b. Already-matching live view is a zero-cost no-op (returns null)
  assert.equal(pCtx.gifComputeToneLutFromStats(sBright, sBright), null, 'matching live view and still photo returns null (no-op)');

  // 10c. Broken / misfired black still photo never darkens a normal live-view clip
  const sBlack = pCtx.gifRgbaToneStats(makeScene('black'), 48 * 48);
  assert.equal(sBlack.blank, true, 'pitch-black frame is flagged blank');
  assert.equal(pCtx.gifComputeToneLutFromStats(sDark, sBlack), null, 'blank reference still never darkens live clip');
  assert.equal(pCtx.gifComputeToneLutFromStats(sDark, { blank: false, y05: 0, y25: 0.01, y50: 0.02, y75: 0.04, y90: 0.06, y95: 0.08, r50: 0.02, g50: 0.02, b50: 0.02, r75: 0.04, g75: 0.04, b75: 0.04 }), null, 'underexposed misfired still (y90 < 0.12) never darkens live clip');

  // 10d. Dim-but-real low-light frame is NEVER falsely rejected as blank
  const sDim = pCtx.gifRgbaToneStats(makeScene('dim_real'), 48 * 48);
  assert.equal(sDim.blank, false, 'real dim-room frame is kept, not treated as black');

  // 10e. gifPrepareClipAndTone strips black wake-up/mid-clip frames, trims dark AE cold-start/tail outliers, uses median stats,
  //      matches against refShot._raw, falls back if all black, and respects bgRep
  const blackBlob = { blob: { _rgba: makeScene('black') }, time: 0, shotIdx: 0 };
  const dimOutlierBlob = { blob: { _rgba: makeScene('dim_real') }, time: 40, shotIdx: 0 };
  const darkBlob1 = { blob: { _rgba: darkPx }, time: 85, shotIdx: 0 };
  const darkBlob2 = { blob: { _rgba: darkPx }, time: 170, shotIdx: 0 };
  const darkBlob3 = { blob: { _rgba: darkPx }, time: 255, shotIdx: 0 };
  const darkBlob4 = { blob: { _rgba: darkPx }, time: 340, shotIdx: 0 };
  const refShot = new PixelCanvas(48, 48, brightPx);
  refShot._raw = new PixelCanvas(48, 48, brightPx);
  const prep = await pCtx.gifPrepareClipAndTone([blackBlob, darkBlob1, blackBlob, darkBlob2], refShot);
  assert.equal(prep.clip.length, 2, 'leading and mid-clip black frames are stripped');
  assert.equal(prep.clip[0], darkBlob1, 'first frame of cleaned clip is the first real frame');
  assert(prep.lut && prep.lut.expGain > 1.8, 'tone LUT is calibrated from the cleaned clip against refShot._raw');

  // Dark startup & tail AE outlier trimming (< 45% of median brightness)
  const outlierPrep = await pCtx.gifPrepareClipAndTone([dimOutlierBlob, darkBlob1, darkBlob2, darkBlob3, darkBlob4, dimOutlierBlob], refShot);
  assert.equal(outlierPrep.clip.length, 4, 'severely underexposed startup and tail AE outlier frames are trimmed');
  assert.equal(outlierPrep.clip[0], darkBlob1, 'first frame after outlier trim is properly settled');
  assert.equal(outlierPrep.clip[3], darkBlob4, 'last frame after outlier trim is properly settled');

  // Extreme dark mirror/club booth (-3.5 EV) triggers extraLift while keeping deep blacks rich
  const mirrorPx = mkSolidImg(48, 48, (x, y) => {
    const t = y / 48;
    if (t < 0.20) return [6, 6, 6];
    if (t < 0.75) return [46, 47, 40];
    return [92, 94, 84];
  });
  const sMirror = pCtx.gifRgbaToneStats(mirrorPx, 48 * 48);
  const lutMirror = pCtx.gifComputeToneLutFromStats(sMirror, sBright);
  assert(lutMirror && lutMirror.expGain === 6 && lutMirror.extraLift < 0.95, 'extreme dark mirror booth engages extraLift: ' + JSON.stringify({ exp: lutMirror && lutMirror.expGain, lift: lutMirror && lutMirror.extraLift }));
  const cvMirror = new PixelCanvas(48, 48, mirrorPx);
  pCtx.gifApplyToneLutToContext(cvMirror.getContext('2d'), 48, 48, lutMirror);
  const mMirAfter = meanRgb(cvMirror._rgba);
  assert(mMirAfter.lum > 125, 'extreme dark -3.5 EV booth lifts to bright usable luminance (' + mMirAfter.lum.toFixed(1) + ')');
  assert(cvMirror._rgba[0] < 38, 'extreme dark booth still keeps deep blacks dark, got ' + cvMirror._rgba[0]);

  // Warm tungsten 2800K ambient vs 5500K flash: blue lifted, red tamed cleanly
  const tungstenPx = mkSolidImg(48, 48, (x, y) => {
    const t = y / 48;
    if (t < 0.20) return [18, 12, 8];
    if (t < 0.75) return [124, 92, 56];
    return [192, 162, 118];
  });
  const lutTung = pCtx.gifComputeToneLutFromStats(pCtx.gifRgbaToneStats(tungstenPx, 48 * 48), sBright);
  assert(lutTung && lutTung.wbB > 1.25 && lutTung.wbR < 0.85, 'tungsten room WB boosts blue and tames orange cast');

  const allBlackPrep = await pCtx.gifPrepareClipAndTone([blackBlob, blackBlob], refShot);
  assert.equal(allBlackPrep.clip.length, 1);
  assert.equal(allBlackPrep.clip[0].isCanvas, true, '100% black clip falls back cleanly to the real final still photo');
  assert.equal(allBlackPrep.clip[0].canvas, refShot);

  pEnv.sandbox.bgRep = { mode: 'chroma' };
  const bgPrep = await pCtx.gifPrepareClipAndTone([blackBlob, darkBlob1], refShot);
  assert.equal(bgPrep.clip.length, 1, 'black frames are still stripped when bg replacement is on');
  assert.equal(bgPrep.lut, null, 'tone/WB matching skips when bg replacement altered the still background');
  pEnv.sandbox.bgRep = { mode: 'off' };

  // 10f. gifDrawMotionItem lifts raw blobs with toneLut and passes snapshotted filter settings, never double-applying on isCanvas stills
  pCtx._gifSrc = { filterKey: 'korean', softSkin: true, dateStamp: false };
  filterCalls.length = 0;
  const slotCv = new PixelCanvas(48, 48);
  await pCtx.gifDrawMotionItem(slotCv, darkBlob1, refShot, prep.lut);
  assert(meanRgb(slotCv._rgba).lum > 150, 'gifDrawMotionItem lifts dark blob using toneLut');
  assert.equal(filterCalls.length, 1);
  assert.equal(JSON.stringify(filterCalls[0]), JSON.stringify({ filterKey: 'korean', softSkin: true, noDateStamp: true }), 'gifDrawMotionItem applies the session-snapshotted filter');

  filterCalls.length = 0;
  const stillCv = new PixelCanvas(48, 48);
  await pCtx.gifDrawMotionItem(stillCv, { isCanvas: true, canvas: refShot }, refShot, prep.lut);
  assert.equal(filterCalls.length, 0, 'isCanvas still photo is never double-filtered or double-toned');
  assert(Math.abs(meanRgb(stillCv._rgba).lum - mRef.lum) < 1, 'isCanvas still photo brightness stays untouched');

  // 10g. Built page wiring: black-frame capture guard, sleep frameAt reset, USB stop before holdCam, filter snapshot, Mall Pick clip sync, BT.709 FFmpeg & MP4 sharpening
  assert(html.includes('function gifIsBlankCanvas('), 'built page includes gifIsBlankCanvas black-frame guard');
  assert(html.includes('function gifCamReadyForMotion('), 'built page includes gifCamReadyForMotion guard');
  assert(/usbCam\.ctx\.fillRect\(0, 0, usbCam\.canvas\.width, usbCam\.canvas\.height\); \} \} catch \(e\) \{ \}\s*\n\s*usbCam\.frameAt = 0;/.test(html), 'camLiveSleep clears usbCam.frameAt when blanking canvas to black');
  assert(/if \(usbCam\.active && currentDeviceId === USB_CAM_ID\) stopShotMotionCapture\(index\);\s*\n\s*\/\/ Pause new live-view frame prefetch[\s\S]{0,160}holdCam\(\);/.test(html), 'USB DSLR motion capture stops right before holdCam / liveAssistRelease');
  assert(/filterKey: \(typeof filterKey !== 'undefined'\) \? filterKey : 'none'/.test(html), 'showQRForCurrentGIF snapshots filterKey/softSkin/dateStamp');
  assert(/shotMotionClips = kept\.map\(function \(k, slotIdx\)/.test(html), 'Mall Pick remaps shotMotionClips to match the chosen photos');
  assert(html.includes('function gifMp4MaybeSharpen('), 'MP4 encoder applies frame.sharpen once per unique frame');
  const spinSrc10 = readFileSync(join(ROOT, 'desktop', 'lib', 'spin.mjs'), 'utf8');
  assert(spinSrc10.includes('out_color_matrix=bt709:out_range=tv') && spinSrc10.includes("'-colorspace', 'bt709'"), 'desktop FFmpeg GIF MP4 converts and tags BT.709 color space accurately');

  // 10h. Real gif-mp4-encoder.js calls gifSharpenCanvas once per unique sharpened frame (never on reuseOf or cloned repeats)
  const encSrc = readFileSync(join(ROOT, 'protected', 'src', 'media', 'gif-mp4-encoder.js'), 'utf8');
  const muxSrc = readFileSync(join(ROOT, 'protected', 'src', 'media', 'mp4-muxer.js'), 'utf8');
  const sharpLog = [];
  const mp4Sb = {
    console, Math, Array, Object, Uint8Array, Uint8ClampedArray, Uint16Array, Uint32Array, Int8Array, Int16Array, Int32Array, Float32Array, Float64Array, DataView, ArrayBuffer,
    Promise, Error, Set, Map, JSON, String, Number, Boolean, RegExp, Date, performance, setTimeout, clearTimeout, TextEncoder, TextDecoder,
    Blob: class { constructor(parts, o) { this.type = o && o.type; this.size = 16; } },
    HTMLCanvasElement: class {},
    gifFrameSource: (fr) => fr.make(),
    gifSharpenCanvas: (cv, amt, thr) => sharpLog.push({ w: cv.width, h: cv.height, amt, thr }),
    document: { createElement() { return { width: 0, height: 0, getContext() { return { imageSmoothingEnabled: true, imageSmoothingQuality: 'high', clearRect() {}, drawImage() {} }; } }; } },
    VideoFrame: class { constructor(s, i) { this.timestamp = i.timestamp; this.duration = i.duration; } close() {} },
    VideoEncoder: class {
      constructor({ output }) { this._o = output; this._p = []; this.encodeQueueSize = 0; }
      static async isConfigSupported(cfg) { return { supported: true, config: cfg }; }
      configure(cfg) { this._c = cfg; }
      encode(f, o) {
        const pay = new Uint8Array([0, 0, 0, 4, o && o.keyFrame ? 0x65 : 0x41, 1, 2, 3]);
        this._p.push({ type: o && o.keyFrame ? 'key' : 'delta', timestamp: f.timestamp, duration: f.duration, byteLength: 8, copyTo(d) { d.set(pay); } });
      }
      async flush() {
        const avcc = new Uint8Array([1, 0x42, 0xE0, 0x1E, 0xFF, 0xE1, 0, 4, 0x67, 0x42, 0xE0, 0x1E, 1, 0, 4, 0x68, 0xCE, 0x3C, 0x80]);
        this._p.forEach((ch, idx) => this._o(ch, idx === 0 ? { decoderConfig: { codec: this._c.codec, codedWidth: this._c.width, codedHeight: this._c.height, description: avcc } } : undefined));
      }
      close() {}
    },
    window: {}
  };
  mp4Sb.window = mp4Sb;
  const mp4Ctx = vm.createContext(mp4Sb);
  vm.runInContext(muxSrc + '\n' + encSrc, mp4Ctx);
  const dummyFrameCv = { width: 600, height: 800 };
  const mp4Frames = [
    { time: 0, sharpen: 0.42, sharpenThresh: 3, make: async () => dummyFrameCv },
    { time: 100, sharpen: 0.42, sharpenThresh: 3, make: async () => dummyFrameCv },
    { time: 200, reuseOf: 0 }
  ];
  await mp4Ctx.encodeMp4({ frames: mp4Frames, width: 600, height: 800, durationMs: 300, speed: 1 }, { repeats: '3' });
  assert.equal(sharpLog.length, 2, 'encodeMp4 sharpens only the 2 unique frames once across boomerang reuse & 3x repeats, got ' + sharpLog.length);
  assert.equal(sharpLog[0].amt, 0.42); assert.equal(sharpLog[0].thr, 3);
  console.log('PASS: photo-matched GIF tone/WB calibration, black-frame rejection, capture guards, filter snapshotting, and MP4 sharpening verified');
}

console.log('OK: GIF Ready design frame + Uploaded custom GIF frame + Solo / receipt follow the final shot + GIF timing line + CPU-backed frame canvases + slideshow Ready design + crisp slideshow + 1080p slideshow video + lazy photo copies + sharp perceptual GIF quality + photo-matched GIF tone & black-frame guard');
