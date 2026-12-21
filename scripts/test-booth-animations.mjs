// Verifies the booth animation upgrade in protected/booth.html:
// - All attract presets, Auto resolution (receipt vs theme), floating sample strip, Look-Up cue,
//   Receipt Thermal Printer Feed, Normal result reveals, Print Thank-You beat, and 2nd Monitor Guest Screen hooks.
// - Synthesized 'receipt' thermal printer feed sound in fx-sounds.js.
// - Low-RAM iPad (2-3 GB), Android tablet, and laptop crash/lag/memory-leak guards.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const built = readFileSync(join(ROOT, 'protected', 'booth.html'), 'utf8');
let bad = 0;
const fail = (m) => { bad++; console.error('FAIL:', m); };
const ok = (m) => console.log('PASS:', m);

// 1. Check built HTML contains all required DOM elements & presets
for (const id of [
  'welcomeAnimChips', 'welcomeFloatSampleToggle', 'welcomeCornerSampleToggle',
  'lookUpCueToggle', 'pbLookUpCue', 'readyIntroToggle', 'readyIntroStyleChips',
  'readyIntroThemeChips', 'readyIntroThemeHint', 'readyIntroPreviewBtn',
  'pbReadySplash', 'readyKicker', 'readyTitle',
  'resultAnimChips', 'resultAnimPreviewBtn',
  'printThankYouToggle', 'pbReceiptSlot', 'pbQrReceiptSlot', 'pbPrintSheen', 'pbPrintBeat'
]) {
  if (!built.includes('id="' + id + '"')) fail('missing DOM id #' + id + ' in protected/booth.html');
}
ok('All animation Setup controls & stage overlay DOM elements present in protected/booth.html');

// 2. Check Guest Screen (2nd monitor) template carries mirrored animation elements
for (const gid of ['id="gLookUp"', 'id="gReadyKicker"', 'id="gReadyTitle"', 'id="gReadySplash"', 'id="gReceiptSlot"', 'id="gPrintSheen"', 'id="gPrintBeat"']) {
  if (!built.includes(gid)) fail('missing 2nd-monitor Guest Screen element ' + gid);
}
ok('2nd-monitor Guest Screen template includes Look-Up cue, themed Are You Ready splash & kicker, Receipt slot, Print sheen & Thank-You beat');

// 3. Check top-level var hygiene & zero shadowBlur in protected/src/ui/booth-animations.js
const animSrc = readFileSync(join(ROOT, 'protected', 'src', 'ui', 'booth-animations.js'), 'utf8');
animSrc.split(/\r?\n/).forEach((line, i) => {
  if (/^(const|let|class)\s/.test(line)) fail('booth-animations.js:' + (i + 1) + ' uses top-level ' + line.split(/\s/)[0] + ' (must use var)');
});
const animSrcNoComments = animSrc.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
if (/\bshadowBlur\b/.test(animSrcNoComments)) fail('booth-animations.js must not use ctx.shadowBlur inside animation loops');
ok('booth-animations.js uses top-level var/function only and zero ctx.shadowBlur');

// 4. Verify zero animated CSS filter (blur/drop-shadow/brightness) in our new animation CSS block
const cssStart = built.indexOf('TRENDY BOOTH ANIMATIONS:');
const cssEnd = built.indexOf('</style>', cssStart);
if (cssStart < 0 || cssEnd < 0) {
  fail('could not locate TRENDY BOOTH ANIMATIONS CSS block');
} else {
  const animCss = built.slice(cssStart, cssEnd).replace(/\/\*[\s\S]*?\*\//g, '');
  // What stalls a 2-3 GB iPad / Mali GPU is a filter that CHANGES every frame, so no @keyframes may carry one. This block also holds static
  // rules: `filter: none !important` (resets any filter on the animated photo) and the one soft drop-shadow on the reveal photo
  // (.pb-ar-photo), which is drawn once with the layer, not per frame. Any other static filter (blur, brightness...) is still refused.
  const keyframeBodies = [];
  for (let at = animCss.indexOf('@keyframes'); at >= 0; at = animCss.indexOf('@keyframes', at + 10)) {
    const open = animCss.indexOf('{', at);
    let depth = 0, i = open;
    for (; i < animCss.length; i++) { if (animCss[i] === '{') depth++; else if (animCss[i] === '}' && --depth === 0) break; }
    keyframeBodies.push({ name: animCss.slice(at, open).trim(), body: animCss.slice(open, i + 1) });
  }
  if (!keyframeBodies.length) fail('expected @keyframes in the animation CSS block');
  for (const k of keyframeBodies) if (/filter\s*:/.test(k.body)) fail(k.name + ' must not animate filter (GPU blur/shadow stalls 2-3 GB iPads & Mali GPUs)');
  const staticCss = keyframeBodies.reduce((css, k) => css.replace(k.body, ''), animCss);
  for (const m of staticCss.matchAll(/([^{}]+)\{[^{}]*?\bfilter\s*:\s*([^;}]+)/g)) {
    const val = m[2].trim();
    const okNone = /^none\s*(?:!important)?$/.test(val);
    const okShadow = /^drop-shadow\((?:[^()]|\([^()]*\))*\)$/.test(val) && /\.pb-ar-photo\s*$/.test(m[1].trim());
    if (!okNone && !okShadow) fail('TRENDY BOOTH ANIMATIONS CSS has a static filter that is not allowed: "' + m[1].trim().slice(0, 60) + '" { filter: ' + val.slice(0, 60) + ' }');
  }
  if (/backdrop-filter\s*:/.test(animCss)) fail('TRENDY BOOTH ANIMATIONS CSS must not use backdrop-filter');
  if (/(?:^|[\n}])\s*\.pb-rs-lip i\s*\{[^}]*animation\s*:/.test(animCss)) fail('.pb-rs-lip i must only animate when .pb-receipt-slot.on is active (avoid hidden infinite compositor animations)');
  ok('Animation CSS uses pure GPU transform/opacity only (zero filter / backdrop-filter / hidden infinite animations)');
}
const gCssStart = built.indexOf('.pb-ready-splash[data-rtheme="christmas"]{');
const gCssEnd = built.indexOf('</style></head>', gCssStart);
if (gCssStart < 0 || gCssEnd < 0) {
  fail('could not locate 2nd-monitor Guest Screen themed Ready splash CSS');
} else {
  const gAnimCss = built.slice(gCssStart, gCssEnd);
  if (/filter\s*:|backdrop-filter\s*:/.test(gAnimCss)) fail('Guest Screen themed Ready CSS must not use filter or backdrop-filter');
  ok('2nd-monitor Guest Screen themed Ready CSS uses pure GPU transform/opacity only (zero filter / backdrop-filter)');
}

// 5. Functional VM tests: sound synthesis, Auto matching, perf tiers, VRAM release, sprite cap, confetti cleanup
const fxSrc = readFileSync(join(ROOT, 'protected', 'src', 'sound', 'fx-sounds.js'), 'utf8');
const makeMockCanvas = () => ({
  width: 0, height: 0, clientWidth: 1024, clientHeight: 768,
  style: {}, dataset: {}, parentNode: {},
  classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
  setAttribute() {},
  getContext: () => ({
    createRadialGradient: () => ({ addColorStop() {} }),
    createLinearGradient: () => ({ addColorStop() {} }),
    beginPath() {}, arc() {}, ellipse() {}, fill() {}, stroke() {}, clearRect() {},
    save() {}, restore() {}, translate() {}, rotate() {}, scale() {},
    fillRect() {}, drawImage() {}, moveTo() {}, lineTo() {},
    quadraticCurveTo() {}, bezierCurveTo() {}, closePath() {}
  }),
  toDataURL: () => 'data:image/jpeg;base64,AA=='
});
let rafSeq = 1;
const cancelledRafs = [];
const ctxObj = {
  Math, Date, Float32Array, Int16Array, Uint8Array, ArrayBuffer, DataView,
  btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
  performance: { now: () => 1000 },
  navigator: { deviceMemory: 8, hardwareConcurrency: 8 },
  window: {
    matchMedia: () => ({ matches: false }),
    addEventListener() {},
    devicePixelRatio: 2,
    requestAnimationFrame: () => ++rafSeq,
    cancelAnimationFrame: (id) => cancelledRafs.push(id)
  },
  document: {
    hidden: false,
    getElementById: () => null,
    addEventListener() {},
    createElement: () => makeMockCanvas()
  },
  welcomeDecoStyle: 'none',
  welcomePalette: 'charm-pink',
  welcomeBtnColor: '#F28DA0',
  welcomeCardBg: '#ffffff',
  isReceiptLayoutNow: () => false,
  isLowRamIos: () => false,
  lumOf: () => 0.9
};
ctxObj.window.window = ctxObj.window;
const ctx = vm.createContext(ctxObj);
vm.runInContext(fxSrc + '\n' + animSrc, ctx, { filename: 'anim_test.js' });

// Verify receipt sound renders non-silent finite samples & valid WAV data URL
const rcSamples = vm.runInContext("fxSoundRender('receipt')", ctx);
if (!(rcSamples instanceof Float32Array) || rcSamples.length < 44100) fail('fxSoundRender("receipt") returned unexpected length');
let maxAmp = 0;
for (let i = 0; i < rcSamples.length; i++) {
  if (!Number.isFinite(rcSamples[i])) { fail('NaN/Inf in receipt sound'); break; }
  maxAmp = Math.max(maxAmp, Math.abs(rcSamples[i]));
}
if (maxAmp < 0.2 || maxAmp > 0.6) fail('receipt sound peak amplitude out of tasteful range: ' + maxAmp.toFixed(3));
const wavUrl = vm.runInContext("fxWavUrl('receipt')", ctx);
if (!/^data:audio\/wav;base64,/.test(wavUrl)) fail('fxWavUrl("receipt") did not return WAV data URL');
ok('fxSoundRender("receipt") synthesizes clean thermal stepper + tear sound (peak=' + maxAmp.toFixed(2) + ')');

// Verify Auto resolution for normal vs receipt & theme mappings
if (vm.runInContext('pbResolveWelcomeAnim()', ctx) !== 'bokeh') fail('default auto welcome anim should be bokeh');
if (vm.runInContext('pbResolveResultAnim()', ctx) !== 'studio-slide') fail('normal auto result anim should be studio-slide');
vm.runInContext("welcomeDecoStyle = 'coquette-stitch'", ctx);
if (vm.runInContext('pbResolveWelcomeAnim()', ctx) !== 'coquette') fail('coquette-stitch should resolve auto welcome anim to coquette');
vm.runInContext("welcomeDecoStyle = 'aurora-sparkles'", ctx);
if (vm.runInContext('pbResolveWelcomeAnim()', ctx) !== 'aurora') fail('aurora-sparkles should resolve auto welcome anim to aurora');
vm.runInContext("welcomeDecoStyle = 'pop-retro'", ctx);
if (vm.runInContext('pbResolveWelcomeAnim()', ctx) !== 'confetti') fail('pop-retro should resolve auto welcome anim to confetti');
vm.runInContext("isReceiptLayoutNow = () => true", ctx);
if (vm.runInContext('pbResolveWelcomeAnim()', ctx) !== 'receipt-live') fail('receipt layout should resolve auto welcome anim to receipt-live');
if (vm.runInContext('pbResolveResultAnim()', ctx) !== 'receipt-feed') fail('receipt layout should resolve auto result anim to receipt-feed');
vm.runInContext("welcomeAnimStyle = 'y2k'; resultAnimStyle = 'polaroid';", ctx);
if (vm.runInContext('pbResolveWelcomeAnim()', ctx) !== 'y2k') fail('explicit welcomeAnimStyle must override auto');
if (vm.runInContext('pbResolveResultAnim()', ctx) !== 'polaroid') fail('explicit resultAnimStyle must override auto');
ok('Auto & explicit preset resolution verified across Normal themes and Receipt Photobooth mode');

// Verify performance tiering (2-3 GB iPad app & Safari -> ultra-lite, 4 GB / Android tablet -> lite, 8 GB laptop -> full)
if (vm.runInContext('_pbPerfTier = ""; pbPerfTier()', ctx) !== 'full') fail('8GB laptop should resolve to full tier');
vm.runInContext('_pbPerfTier = ""; navigator.deviceMemory = 4;', ctx);
if (vm.runInContext('pbPerfTier()', ctx) !== 'lite') fail('4GB tablet should resolve to lite tier');
vm.runInContext('_pbPerfTier = ""; navigator.deviceMemory = undefined; navigator.hardwareConcurrency = 6; navigator.userAgent = "Mozilla/5.0 (iPad; CPU OS 16_0 like Mac OS X)";', ctx);
if (vm.runInContext('pbPerfTier()', ctx) !== 'ultra-lite') fail('3GB Safari iPad (no deviceMemory, 6 cores) should resolve to ultra-lite tier');
vm.runInContext('_pbPerfTier = ""; navigator.hardwareConcurrency = 8; navigator.userAgent = "Mozilla/5.0 (Linux; Android 13; Tablet)";', ctx);
if (vm.runInContext('pbPerfTier()', ctx) !== 'lite') fail('Android browser tablet without deviceMemory should resolve to lite tier');
vm.runInContext('_pbPerfTier = ""; navigator.userAgent = ""; navigator.deviceMemory = 8; isLowRamIos = () => true;', ctx);
if (vm.runInContext('pbPerfTier()', ctx) !== 'ultra-lite') fail('2-3GB low-RAM iPad should resolve to ultra-lite tier');
const ultraBokeh = vm.runInContext("pbSeedParticles('bokeh', 300, 300, false)", ctx);
if (ultraBokeh.length > 14) fail('ultra-lite bokeh particle count too high: ' + ultraBokeh.length);
ok('Performance tiering verified (ultra-lite on 2-3 GB iPad app & Safari, lite on Android/4 GB tablets, full on laptops)');

// Verify pb-memory-pressure immediately frees attract canvases, bokeh sprites, and confetti to prevent iOS Jetsam
vm.runInContext(`
  _pbAnimKilled = false;
  pbGetBokehSprite('#F6C978', true);
  var mc = { width: 300, height: 225, style: { display: 'block' }, parentNode: {} };
  _pbAttractHosts.main = { id: 'main', canvas: mc, win: window, raf: 88 };
  pbFreeAnimationsForMemoryPressure();
`, ctx);
if (!vm.runInContext('_pbAnimKilled', ctx)) fail('pbFreeAnimationsForMemoryPressure did not latch _pbAnimKilled');
if (vm.runInContext('_pbBokehKeys.length', ctx) !== 0) fail('pbFreeAnimationsForMemoryPressure did not clear bokeh sprites');
if (vm.runInContext('_pbAttractHosts.main.canvas.width', ctx) !== 0) fail('pbFreeAnimationsForMemoryPressure did not zero attract canvas VRAM');
vm.runInContext('_pbAnimKilled = false; delete _pbAttractHosts.main;', ctx);
ok('pb-memory-pressure handler immediately zeroes attract canvases, sprites, and confetti');

// Verify bokeh sprite cache caps at 12 & clears canvas VRAM to 0x0
vm.runInContext(`
  for (var i = 0; i < 20; i++) pbGetBokehSprite('#' + String(100000 + i), true);
`, ctx);
if (vm.runInContext('_pbBokehKeys.length', ctx) > 12) fail('bokeh sprite cache exceeded cap of 12');
const sampleSprite = vm.runInContext('_pbBokehSprites[_pbBokehKeys[0]]', ctx);
vm.runInContext('pbClearBokehSprites()', ctx);
if (sampleSprite.width !== 0 || sampleSprite.height !== 0) fail('pbClearBokehSprites did not release sprite VRAM to 0x0');
ok('Bokeh sprite cache enforces max-12 cap and releases canvas VRAM to 0x0');

// Verify pbStopAttractHost zeroes canvas VRAM and drops detached guest host
vm.runInContext(`
  var gc = { width: 500, height: 400, style: { display: 'block' }, parentNode: {} };
  _pbAttractHosts.guest = { id: 'guest', canvas: gc, win: window, raf: 77 };
  pbStopAttractHost('guest', true);
`, ctx);
if (vm.runInContext('!!_pbAttractHosts.guest', ctx)) fail('pbStopAttractHost("guest", true) did not delete host reference');
if (vm.runInContext('gc.width !== 0 || gc.height !== 0', ctx)) fail('pbStopAttractHost did not release canvas backing store to 0x0');
if (!cancelledRafs.includes(77)) fail('pbStopAttractHost did not cancel active rAF');
ok('Stopping/closing attract host cancels rAF, zeroes canvas VRAM, and prevents detached-window leaks');

// Verify confetti burst deduplicates rAF and releases VRAM on stop
const mockHost = {
  ownerDocument: ctxObj.document,
  clientWidth: 800, clientHeight: 600,
  _cv: null,
  querySelector() { return this._cv; },
  appendChild(el) { this._cv = el; el.parentNode = this; return el; }
};
ctxObj._mockConfHost = mockHost;
vm.runInContext('pbBurstConfetti(_mockConfHost, window); pbBurstConfetti(_mockConfHost, window);', ctx);
if (!mockHost._cv || !mockHost._cv._pbConfRaf) fail('pbBurstConfetti did not track rAF id');
if (mockHost._cv.width > 360 || mockHost._cv.height > 360) fail('ultra-lite confetti canvas exceeded 360px cap');
vm.runInContext('pbStopAllConfetti()', ctx);
if (mockHost._cv.width !== 0 || mockHost._cv.height !== 0) fail('pbStopAllConfetti did not zero confetti canvas VRAM');
// Verify direct pbStopConfettiCanvas (natural 1.45s finish) also removes canvas from _pbConfettiCanvases (no detached guest window leak)
vm.runInContext('pbBurstConfetti(_mockConfHost, window); pbStopConfettiCanvas(_mockConfHost._cv);', ctx);
if (vm.runInContext('_pbConfettiCanvases.length', ctx) !== 0) fail('pbStopConfettiCanvas left stale canvas reference in _pbConfettiCanvases');
ok('Confetti burst deduplicates rAF, respects low-RAM canvas cap, and zeroes VRAM / drops references on cleanup');

// Verify attract host yields CPU/GPU completely while a background GIF build is running (_pbGifBuildBusy > 0)
{
  let drawn = 0;
  let queuedStep = null;
  const yieldWin = { closed: false, requestAnimationFrame: (fn) => { queuedStep = fn; return ++rafSeq; }, cancelAnimationFrame() {} };
  const yieldContainer = {
    ownerDocument: ctxObj.document, clientWidth: 1280, clientHeight: 720, dataset: {},
    _cv: null,
    querySelector(sel) { return sel === '.pb-anim-canvas' ? this._cv : null; },
    appendChild(el) { this._cv = el; el.parentNode = this; return el; }
  };
  ctxObj._yieldWin = yieldWin;
  ctxObj._yieldContainer = yieldContainer;
  ctxObj._onYieldDraw = () => { drawn++; };
  vm.runInContext(`
    _pbPerfTier = 'full';
    _pbAnimKilled = false;
    welcomeAnimStyle = 'bokeh';
    var _origRender = pbRenderAttractFrame;
    pbRenderAttractFrame = function(h, now) { _onYieldDraw(); return _origRender(h, now); };
    window._pbGifBuildBusy = 1;
    pbRunAttractHost('yieldTest', _yieldContainer, _yieldWin, false, true);
  `, ctx);
  if (typeof queuedStep === 'function') queuedStep(2000);
  if (drawn !== 0) fail('attract animation drew frame while _pbGifBuildBusy > 0');
  vm.runInContext('window._pbGifBuildBusy = 0;', ctx);
  if (typeof queuedStep === 'function') queuedStep(2100);
  if (drawn !== 1) fail('attract animation did not resume after _pbGifBuildBusy returned to 0 (drawn=' + drawn + ')');
  vm.runInContext('pbStopAttractHost("yieldTest", true); pbRenderAttractFrame = _origRender; _pbPerfTier = "ultra-lite";', ctx);
  ok('Attract animation pauses drawing while a background GIF is building and resumes cleanly after');
}

// Verify particle seeding & multi-frame rendering work cleanly with low-RAM particle caps across ALL 14 presets
const allPresets = [
  'bokeh', 'confetti', 'aurora', 'coquette', 'y2k', 'film', 'spotlight', 'receipt-live',
  'christmas', 'newyear', 'wedding', 'valentine', 'halloween', 'graduation'
];
for (const preset of allPresets) {
  const arr = vm.runInContext(`pbSeedParticles('${preset}', 380, 380, false)`, ctx);
  if (!Array.isArray(arr) || arr.length === 0) fail('pbSeedParticles failed for ' + preset);
  if (arr.length > 24) fail('ultra-lite particle count too high for ' + preset + ': ' + arr.length);
  vm.runInContext(`
    (function () {
      var cv = document.createElement('canvas'); cv.width = 380; cv.height = 280;
      var host = { canvas: cv, ctx: cv.getContext('2d'), style: '${preset}', items: pbSeedParticles('${preset}', 380, 280, false), lastT: 1000, pal: pbAnimPalette() };
      pbRenderAttractFrame(host, 1050);
      pbRenderAttractFrame(host, 1100);
      pbRenderAttractFrame(host, 3200);
    })();
  `, ctx);
}
ok('All 14 attract animation presets (incl. Christmas, New Year, Wedding, Valentine, Halloween, Graduation) seed & render under low-RAM particle caps');

// Verify batched New Year fireworks keep canvas beginPath flushes low on mobile GPUs
{
  let beginCount = 0;
  const countCtx = {
    beginPath() { beginCount++; }, arc() {}, ellipse() {}, fill() {}, stroke() {}, clearRect() {},
    save() {}, restore() {}, translate() {}, rotate() {}, scale() {},
    fillRect() {}, drawImage() {}, moveTo() {}, lineTo() {}, quadraticCurveTo() {}, bezierCurveTo() {}, closePath() {}
  };
  ctxObj._nyHost = {
    canvas: { width: 300, height: 225 },
    ctx: countCtx,
    style: 'newyear',
    items: vm.runInContext("pbSeedParticles('newyear', 300, 225, false)", ctx),
    lastT: 1000,
    pal: vm.runInContext('pbAnimPalette()', ctx)
  };
  vm.runInContext('pbRenderAttractFrame(_nyHost, 1060);', ctx);
  if (beginCount > 12) fail('newyear fireworks issued too many canvas beginPath flushes per frame: ' + beginCount);
  ok('Batched New Year fireworks render in ' + beginCount + ' path flushes/frame (low mobile GPU load)');
}

// Verify "ARE YOU READY?" intro styles, all 10 event/holiday themes, Auto theme sync, ink contrast, and timer cleanup
if (vm.runInContext('readyIntroOn', ctx) !== true) fail('readyIntroOn should default to true');
if (vm.runInContext("pbValidReadyStyle('curtain')", ctx) !== 'curtain') fail('pbValidReadyStyle should accept curtain');
if (vm.runInContext("pbValidReadyStyle('minimal')", ctx) !== 'minimal') fail('pbValidReadyStyle should accept minimal');
if (vm.runInContext("pbValidReadyStyle('bogus')", ctx) !== 'pop') fail('pbValidReadyStyle should fall back to pop');
for (const rt of ['auto', 'classic', 'christmas', 'newyear', 'wedding', 'birthday', 'valentine', 'halloween', 'graduation', 'fiesta']) {
  if (vm.runInContext(`pbValidReadyTheme('${rt}')`, ctx) !== rt) fail('pbValidReadyTheme rejected ' + rt);
  const meta = vm.runInContext(`pbReadyThemeMeta('${rt}', 4, false)`, ctx);
  if (!meta || !meta.kicker || !meta.title || !meta.goTitle || !meta.accent) fail('pbReadyThemeMeta missing fields for ' + rt);
}
vm.runInContext("readyIntroTheme = 'auto'; welcomeAnimStyle = 'christmas';", ctx);
if (vm.runInContext('pbResolveReadyTheme()', ctx) !== 'christmas') fail('Auto ready theme should follow Christmas welcome animation');
vm.runInContext("welcomeAnimStyle = 'newyear';", ctx);
if (vm.runInContext('pbResolveReadyTheme()', ctx) !== 'newyear') fail('Auto ready theme should follow New Year welcome animation');
vm.runInContext("welcomeAnimStyle = 'confetti';", ctx);
if (vm.runInContext('pbResolveReadyTheme()', ctx) !== 'birthday') fail('Auto ready theme should map Balloons & Confetti to birthday');
vm.runInContext("readyIntroTheme = 'halloween';", ctx);
if (vm.runInContext('pbResolveReadyTheme()', ctx) !== 'halloween') fail('Explicit readyIntroTheme must override auto');
if (vm.runInContext("pbReadyInkFor('#FFFFFF')", ctx) !== '#1C1A1E') fail('pbReadyInkFor should pick dark ink on bright accent');
vm.runInContext("lumOf = () => 0.2", ctx);
if (vm.runInContext("pbReadyInkFor('#C93D27')", ctx) !== '#FFFFFF') fail('pbReadyInkFor should pick white ink on dark accent');
const goRet = vm.runInContext("pbPlayReadySplash(); pbPlayReadyGo();", ctx);
if (!goRet || typeof goRet.then !== 'function') fail('pbPlayReadyGo should return a Promise so startSession can await it cleanly');
if (vm.runInContext('_pbReadyTimers.length', ctx) !== 0) fail('pbPlayReadyGo must leave no timers: the countdown follows the tap at once');
vm.runInContext("pbClearReadySplash();", ctx);
if (vm.runInContext('_pbReadyTimers.length', ctx) !== 0) fail('pbClearReadySplash did not clear active splash timers');
if (vm.runInContext('_pbReadyGoResolve', ctx) !== null) fail('pbClearReadySplash did not clear pending _pbReadyGoResolve');
ok('"ARE YOU READY?" intro styles, all 10 event/holiday themes, Auto matching, instant start (no launch card), contrast ink, and timer cleanup verified');

// 6. End-to-End Virtual-Clock + DOM Behavioral Test:
//    Proves live session splash/go timings, Cancel abort, and Setup 4-step tap-to-advance simulator across ALL 30 (theme x style) combos
{
  let vNow = 0;
  let tidSeq = 1;
  const timers = new Map();
  const fakeSetTimeout = (fn, ms) => {
    const id = tidSeq++;
    timers.set(id, { at: vNow + Math.max(0, Number(ms) || 0), fn });
    return id;
  };
  const fakeClearTimeout = (id) => { timers.delete(id); };
  const advanceClock = (ms) => {
    const target = vNow + ms;
    while (true) {
      let nextId = null, nextAt = Infinity;
      for (const [id, t] of timers.entries()) {
        if (t.at <= target && t.at < nextAt) { nextAt = t.at; nextId = id; }
      }
      if (nextId === null) break;
      const entry = timers.get(nextId);
      timers.delete(nextId);
      vNow = entry.at;
      entry.fn();
    }
    vNow = target;
  };

  // Minimal DOM node with real classList, attributes, querySelector, innerHTML parser for our simulator & stage elements, and events
  class MockEl {
    constructor(tag, id = '', classes = [], attrs = {}) {
      this.tagName = tag.toUpperCase();
      this.id = id;
      this._classes = new Set(classes.filter(Boolean));
      this._attrs = { ...attrs };
      this.hidden = !!attrs.hidden;
      this.textContent = '';
      this.children = [];
      this.parentNode = null;
      this.listeners = {};
      this.style = { _props: {}, setProperty(k, v) { this._props[k] = v; } };
      this.classList = {
        add: (...cs) => cs.forEach((c) => c && this._classes.add(c)),
        remove: (...cs) => cs.forEach((c) => this._classes.delete(c)),
        toggle: (c, f) => { const on = f === undefined ? !this._classes.has(c) : !!f; if (on) this._classes.add(c); else this._classes.delete(c); },
        contains: (c) => this._classes.has(c)
      };
    }
    get offsetWidth() { return 460; }
    setAttribute(k, v) { this._attrs[k] = String(v); if (k === 'id') this.id = String(v); if (k === 'hidden') this.hidden = true; }
    getAttribute(k) { return this._attrs[k] ?? null; }
    removeAttribute(k) { delete this._attrs[k]; if (k === 'hidden') this.hidden = false; }
    appendChild(ch) { ch.parentNode = this; this.children.push(ch); return ch; }
    remove() { if (this.parentNode) { const i = this.parentNode.children.indexOf(this); if (i >= 0) this.parentNode.children.splice(i, 1); this.parentNode = null; } }
    addEventListener(ev, fn) { (this.listeners[ev] = this.listeners[ev] || []).push(fn); }
    removeEventListener(ev, fn) { if (this.listeners[ev]) this.listeners[ev] = this.listeners[ev].filter((f) => f !== fn); }
    click() {
      let stopped = false;
      const ev = { target: this, stopPropagation() { stopped = true; }, preventDefault() {} };
      let cur = this;
      while (cur && !stopped) {
        for (const fn of (cur.listeners.click || []).slice()) fn(ev);
        cur = cur.parentNode;
      }
    }
    set innerHTML(html) {
      this.children = [];
      const stack = [this];
      const tagRe = /<\/?([a-zA-Z0-9]+)([^>]*)>/g;
      let m;
      while ((m = tagRe.exec(html))) {
        const full = m[0], tag = m[1], attrStr = m[2] || '';
        if (full.startsWith('</')) {
          if (stack.length > 1) stack.pop();
          continue;
        }
        const attrs = {};
        const aRe = /([a-zA-Z0-9_-]+)(?:="([^"]*)")?/g;
        let am;
        while ((am = aRe.exec(attrStr))) {
          attrs[am[1]] = am[2] !== undefined ? am[2] : true;
        }
        const classes = typeof attrs.class === 'string' ? attrs.class.split(/\s+/) : [];
        const node = new MockEl(tag, typeof attrs.id === 'string' ? attrs.id : '', classes, attrs);
        stack[stack.length - 1].appendChild(node);
        if (!full.endsWith('/>') && !['img', 'input', 'br'].includes(tag.toLowerCase())) stack.push(node);
      }
    }
    matches(sel) {
      if (sel.startsWith('#')) return this.id === sel.slice(1);
      if (sel.startsWith('.')) return this._classes.has(sel.slice(1));
      return this.tagName === sel.toUpperCase();
    }
    querySelector(sel) {
      for (const ch of this.children) {
        if (ch.matches(sel)) return ch;
        const found = ch.querySelector(sel);
        if (found) return found;
      }
      return null;
    }
  }

  const body = new MockEl('body');
  const pbReadySplash = new MockEl('div', 'pbReadySplash', ['pb-ready-splash'], { hidden: true });
  pbReadySplash.appendChild(new MockEl('span', '', ['pb-rs-kicker']));
  pbReadySplash.appendChild(new MockEl('strong', '', ['pb-rs-title']));
  pbReadySplash.appendChild(new MockEl('span', '', ['pb-rs-sub']));
  const readyOverlay = new MockEl('div', 'readyOverlay', ['ready-overlay']);
  const readyKicker = new MockEl('span', 'readyKicker', ['pb-ro-kicker'], { hidden: true });
  const readyTitle = new MockEl('p', 'readyTitle', ['ready-title']);
  readyOverlay.appendChild(readyKicker);
  readyOverlay.appendChild(readyTitle);
  body.appendChild(readyOverlay);
  body.appendChild(pbReadySplash);

  let chimeCount = 0, shutterCount = 0;
  const guestEvents = [];
  const docListeners = {};
  const simDoc = {
    hidden: false,
    body,
    getElementById(id) { return body.querySelector('#' + id); },
    createElement(tag) { return new MockEl(tag); },
    addEventListener(ev, fn) { (docListeners[ev] = docListeners[ev] || []).push(fn); },
    removeEventListener(ev, fn) { if (docListeners[ev]) docListeners[ev] = docListeners[ev].filter((f) => f !== fn); }
  };
  const simWin = {
    matchMedia: () => ({ matches: false }),
    addEventListener() {},
    requestAnimationFrame: () => 1,
    cancelAnimationFrame() {}
  };
  simWin.window = simWin;
  const simCtx = vm.createContext({
    Math, Date, Promise, Float32Array, Int16Array, Uint8Array, ArrayBuffer, DataView,
    setTimeout: fakeSetTimeout, clearTimeout: fakeClearTimeout,
    performance: { now: () => vNow },
    navigator: { deviceMemory: 8, hardwareConcurrency: 8 },
    window: simWin, document: simDoc,
    welcomeDecoStyle: 'none', welcomePalette: 'charm-pink', welcomeBtnColor: '#C93D27', welcomeCardBg: '#ffffff',
    isReceiptLayoutNow: () => false, isLowRamIos: () => false, lumOf: () => 0.3,
    shotsNeeded: () => 4,
    fxStartChime: () => { chimeCount++; },
    fxShutter: () => { shutterCount++; },
    guestCall: (what, a, b) => { guestEvents.push({ what, a, b, at: vNow }); }
  });
  vm.runInContext(animSrc, simCtx, { filename: 'sim_anim.js' });

  // A. Live Booth Timing Verification (Valentine + Kinetic Pop, Christmas + Curtain)
  vm.runInContext("readyIntroOn = true; readyIntroStyle = 'pop'; readyIntroTheme = 'valentine'; pbPlayReadySplash();", simCtx);
  if (pbReadySplash.hidden || !pbReadySplash.classList.contains('on')) fail('live pbPlayReadySplash did not show #pbReadySplash');
  if (pbReadySplash.getAttribute('data-rtheme') !== 'valentine') fail('live #pbReadySplash missing data-rtheme="valentine"');
  if (readyOverlay.getAttribute('data-rtheme') !== 'valentine') fail('live #readyOverlay missing persistent data-rtheme="valentine"');
  if (!readyKicker.hidden || readyKicker.textContent !== '') fail('live #readyKicker must stay hidden: "Are you ready?" shows only its title');
  if (pbReadySplash.querySelector('.pb-rs-title').textContent !== 'ARE YOU READY?') fail('live splash title should be ARE YOU READY?');
  if (pbReadySplash.querySelector('.pb-rs-kicker').textContent !== '') fail('live splash must not show a tag above ARE YOU READY?');
  if (readyTitle.textContent !== 'Ready for Love?') fail('live #readyTitle wrong for valentine: ' + readyTitle.textContent);
  advanceClock(1200);
  if (pbReadySplash.hidden || pbReadySplash.classList.contains('leaving')) fail('live "ARE YOU READY?" disappeared too early at 1200ms (must hold >= 1550ms)');
  advanceClock(400); // t=1600
  if (!pbReadySplash.classList.contains('leaving')) fail('live #pbReadySplash should enter .leaving at 1550ms');
  advanceClock(450); // t=2050
  if (!pbReadySplash.hidden) fail('live #pbReadySplash should hide cleanly after exit animation');
  if (readyOverlay.getAttribute('data-rtheme') !== 'valentine') fail('live #readyOverlay lost its theme after splash hid');

  // Verify Curtain hold >= 1650ms
  vm.runInContext("readyIntroStyle = 'curtain'; readyIntroTheme = 'christmas'; pbPlayReadySplash();", simCtx);
  if (!pbReadySplash.classList.contains('is-curtain')) fail('Curtain style did not set .is-curtain');
  advanceClock(1400);
  if (pbReadySplash.classList.contains('leaving') || pbReadySplash.hidden) fail('Curtain splash left too early at 1400ms (must hold >= 1650ms)');
  advanceClock(900); // t=2300
  if (!pbReadySplash.hidden) fail('Curtain splash did not finish cleanly after parting');

  // Tap to start: pbPlayReadyGo() plays the chime and resolves at once (no "LOVE & POSE!" card holding the countdown back)
  vm.runInContext("readyIntroStyle = 'pop'; readyIntroTheme = 'valentine'; pbPlayReadySplash();", simCtx);
  const chimesBefore = chimeCount;
  let goResolved = false;
  vm.runInContext("pbPlayReadyGo();", simCtx).then(() => { goResolved = true; });
  await Promise.resolve();
  if (!goResolved) fail('pbPlayReadyGo must resolve at once so the countdown starts right after the tap');
  if (!pbReadySplash.hidden || pbReadySplash.classList.contains('is-go')) fail('pbPlayReadyGo must not show a launch card');
  if (chimeCount !== chimesBefore + 1) fail('pbPlayReadyGo should still play the start chime');
  if (timers.size !== 0) fail('pbPlayReadyGo left ' + timers.size + ' timer(s)');
  ok('Live booth timings verified (1.55s Pop / 1.65s Curtain hold, persistent Mirror theme, countdown right after the tap)');

  // B. Interactive Setup Preview Simulator across ALL 30 (10 themes x 3 styles) combinations
  const allThemes = ['auto', 'classic', 'christmas', 'newyear', 'wedding', 'birthday', 'valentine', 'halloween', 'graduation', 'fiesta'];
  const allStyles = ['pop', 'curtain', 'minimal'];
  for (const rt of allThemes) {
    for (const st of allStyles) {
      vm.runInContext(`readyIntroTheme = '${rt}'; readyIntroStyle = '${st}'; pbPreviewReadyIntro();`, simCtx);
      const ov = simDoc.getElementById('pbReadyDemoOv');
      if (!ov) { fail(`pbPreviewReadyIntro failed to mount for ${rt}/${st}`); continue; }
      const stage = ov.querySelector('.pb-ready-demo-stage');
      const sp = ov.querySelector('.pb-ready-splash');
      const ui = ov.querySelector('.pb-ready-demo-ui');
      const badge = ov.querySelector('#pbDemoStepBadge');
      const closeBtn = ov.querySelector('#pbDemoCloseBtn');
      if (st !== 'minimal') {
        // Step 1: Must hold indefinitely (test 10 full seconds without clicking!)
        advanceClock(10000);
        if (sp.hidden || !sp.classList.contains('on') || sp.classList.contains('leaving')) {
          fail(`Simulator Step 1 vanished prematurely after 10s for ${rt}/${st}`);
        }
        if (st === 'curtain' && !sp.classList.contains('is-curtain')) fail(`Simulator missing .is-curtain for ${rt}/${st}`);
        // Tap stage -> reveal mirror
        stage.click();
        advanceClock(600);
        if (!sp.hidden || ui.hidden || !badge.textContent.includes('Step 2 / 3')) {
          fail(`Simulator failed to transition to Step 2 for ${rt}/${st} (badge=${badge.textContent})`);
        }
        // Step 2: Must hold indefinitely until Tap to start
        advanceClock(10000);
        if (ui.hidden || !simDoc.getElementById('pbReadyDemoOv')) {
          fail(`Simulator Step 2 auto-closed after 10s for ${rt}/${st}`);
        }
        // Tap "Tap to start" -> Step 3 Countdown straight away (no launch card) -> Look Up -> Flash -> Preview complete (stays open!)
        const tapBtn = ov.querySelector('.pb-demo-tap-btn');
        tapBtn.click();
        if (!badge.textContent.includes('Step 3 / 3') || sp.classList.contains('is-go')) {
          fail(`Simulator Tap to start did not go straight to the countdown for ${rt}/${st} (badge=${badge.textContent})`);
        }
        advanceClock(4500);
        if (!badge.textContent.includes('Preview complete') || !simDoc.getElementById('pbReadyDemoOv')) {
          fail(`Simulator Step 3 did not complete cleanly for ${rt}/${st} (badge=${badge.textContent})`);
        }
      } else {
        // Minimal starts directly at Live Mirror (Step 1 / 2) and waits indefinitely
        advanceClock(10000);
        if (!sp.hidden || ui.hidden || !badge.textContent.includes('Step 1 / 2')) {
          fail(`Minimal simulator Step 1 invalid for ${rt}`);
        }
        stage.click();
        advanceClock(4500);
        if (!badge.textContent.includes('Preview complete')) {
          fail(`Minimal simulator did not complete countdown for ${rt}`);
        }
      }
      closeBtn.click();
      if (simDoc.getElementById('pbReadyDemoOv')) fail(`Simulator Close button failed for ${rt}/${st}`);
    }
  }
  if (timers.size !== 0) fail('Simulator left ' + timers.size + ' active timer(s) after close');
  ok('Interactive Setup Preview Simulator verified across all 30 (theme x style) combos (10s tap-wait holds, tap-to-advance, 0 leaked timers)');

  // C. Verify built booth.html wiring for ghost-click guard, awaited start (chime), and upgraded reveal durations
  for (const snippet of [
    'Date.now() - _readyOpenedAt < 420',
    'await readyGoPromise',
    'pbReceiptFeed 1.95s',
    'pbStudioSlide 1.05s',
    'pbPolaroidDev 1.60s',
    'pbFlashPop 0.95s',
    'pbResultSheen 1.45s',
    'pbDevelopVeil 1.55s'
  ]) {
    if (!built.includes(snippet)) fail('missing upgraded animation timing/guard in protected/booth.html: ' + snippet);
  }
  ok('Built protected/booth.html verified for ghost-click guard, awaited start, and upgraded reveal durations');
}

if (bad) { console.error(bad + ' failure(s).'); process.exit(1); }
console.log('ALL ANIMATION CHECKS PASSED.');
