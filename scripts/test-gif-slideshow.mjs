import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(join(ROOT, 'protected', 'booth.html'), 'utf8');

// 1. Parse every <script> tag in protected/booth.html to guarantee zero JS syntax errors.
{
  const scriptRe = /<script(?:\s+[^>]*)?>([\s\S]*?)<\/script>/gi;
  let m, count = 0;
  while ((m = scriptRe.exec(html)) !== null) {
    const code = m[1];
    if (!code.trim()) continue;
    new vm.Script(code, { filename: 'protected/booth.html#script-' + (++count) });
  }
  assert(count > 5, 'Expected multiple inline <script> blocks in protected/booth.html');
  console.log('PASS: all ' + count + ' inline <script> blocks in protected/booth.html parse cleanly');
}

// Helper to extract balanced block or functions from booth.html
function extractRange(startMarker, endMarker) {
  const i0 = html.indexOf(startMarker);
  assert(i0 >= 0, 'Missing marker: ' + startMarker);
  const i1 = html.indexOf(endMarker, i0);
  assert(i1 > i0, 'Missing end marker: ' + endMarker);
  return html.slice(i0, i1);
}

// Extract __gifencFactory + gifenc + GIF encoder + slideshow helpers
const gifencBlock = extractRange('function __gifencFactory()', '</script>');
const gifCodecBlock = extractRange('// Uniform 2D pixel sampler', 'function sampleClipFrames(');
const gifMotionHelpersBlock = extractRange('function gifShotCountForKey(k)', 'var gifSpeed = 0;');
const gifMotionEngineBlock = extractRange('function sampleClipFrames(', 'var GIF_SLIDE_BGS =');
const slideBlock = extractRange('var GIF_SLIDE_BGS =', '// Puts every GIF frame inside the booth');
const gifLayoutAndRawBlock = extractRange('async function gifIntoLayout(framesObj)', 'function gifFrameSource(fr)');
const pillifyBlock = extractRange('var pillSyncs = [];', 'function pillSyncAll()');
// Where a GIF job reads its photos, clips and layout from (the session it was started for, else the live lists)
const gifSrcBlock = extractRange('var _gifSrc = null;', 'function gifHolds(list)');
// How many photos a GIF frame needs, and the Solo shape / frame swap a GIF draws with (real page code)
// The one-photo Ready design a GIF or slideshow can sit in (real page code; nothing is picked in these tests)
const gifThemeBlock = extractRange('function gifThemeKey(t)', 'function gifFollowsFinalShape()');
const gifShapeBlock = 'var gifShapeAspect = 0;\n' + extractRange('function gifFollowsFinalShape()', 'function gifShotCountForKey(k)');
// The half of a frame one of two GIFs moves, and how big it is built (real page code; unused when a session has no half)
const gifHalfBlock = extractRange('function gifKeepRange()', 'function gifCropFrames(');

// Build a deterministic mock Canvas2D environment to test real functions from booth.html
function makeMockCanvasEnv() {
  const stats = { composeCalls: 0, cardDraws: 0 };
  class MockCanvas {
    constructor(w = 300, h = 150) { this.width = w; this.height = h; this._rgba = null; }
    getContext() {
      const self = this;
      return {
        canvas: self,
        imageSmoothingEnabled: true,
        imageSmoothingQuality: 'low',
        globalAlpha: 1,
        fillStyle: '#000',
        shadowColor: 'transparent',
        shadowBlur: 0,
        shadowOffsetY: 0,
        save() {}, restore() {}, translate() {}, rotate() {}, scale() {},
        clearRect() {}, fillRect() {},
        createLinearGradient() { return { addColorStop() {} }; },
        drawImage(src) {
          if (src && src._trackSlideDraw) stats.cardDraws++;
        },
        getImageData(x, y, w, h) {
          if (!self._rgba || self._rgba.length !== w * h * 4) {
            const buf = new Uint8ClampedArray(w * h * 4);
            const seed = (self._seed || 1);
            for (let yy = 0; yy < h; yy++) {
              for (let xx = 0; xx < w; xx++) {
                const i = (yy * w + xx) * 4;
                buf[i] = (xx * 3 + seed * 40) & 255;
                buf[i + 1] = (yy * 3 + seed * 70) & 255;
                buf[i + 2] = ((xx + yy) * 2 + seed * 90) & 255;
                buf[i + 3] = 255;
              }
            }
            self._rgba = buf;
          }
          return { data: new Uint8ClampedArray(self._rgba), width: w, height: h };
        }
      };
    }
  }

  class MockImageData {}
  class MockBlob {
    constructor(parts, opts) {
      this._buf = Buffer.concat(parts.map((p) => Buffer.from(p instanceof ArrayBuffer ? new Uint8Array(p) : p)));
      this.type = (opts && opts.type) || '';
      this.size = this._buf.length;
    }
    async arrayBuffer() { return this._buf.buffer.slice(this._buf.byteOffset, this._buf.byteOffset + this._buf.byteLength); }
  }

  // In-process Web Worker simulator using vm.Context + worker self/onmessage contract
  let workerInstances = 0;
  let lastWorkerAbort = false;
  class MockWorker {
    constructor(url) {
      workerInstances++;
      this._listeners = { message: [], error: [] };
      const code = url._src;
      const wSelf = {
        postMessage: (msg) => {
          queueMicrotask(() => {
            this._listeners.message.forEach((fn) => fn({ data: msg }));
          });
        }
      };
      wSelf.self = wSelf;
      const wCtx = vm.createContext(wSelf);
      vm.runInContext(code, wCtx);
      this._wSelf = wSelf;
    }
    addEventListener(type, fn) { if (this._listeners[type]) this._listeners[type].push(fn); }
    removeEventListener(type, fn) {
      if (!this._listeners[type]) return;
      this._listeners[type] = this._listeners[type].filter((f) => f !== fn);
    }
    postMessage(msg) {
      if (msg && msg.cmd === 'abort') lastWorkerAbort = true;
      queueMicrotask(() => {
        if (typeof this._wSelf.onmessage === 'function') this._wSelf.onmessage({ data: msg });
      });
    }
  }

  let nextShotSeed = 1;
  function makeShot(w, h) {
    const c = new MockCanvas(w, h);
    c._isShot = true;
    c._trackSlideDraw = true;
    c._seed = nextShotSeed++;
    return c;
  }

  const sandbox = {
    console, Math, Array, Object, Uint8Array, Uint8ClampedArray, Uint32Array, Int32Array, Float64Array,
    Promise, Error, Set, Map, JSON, String, Number, Boolean, RegExp, performance,
    setTimeout, clearTimeout,
    HTMLCanvasElement: MockCanvas,
    Blob: MockBlob,
    Worker: MockWorker,
    URL: {
      createObjectURL(blob) { return { _src: blob._buf.toString('utf8') }; },
      revokeObjectURL() {}
    },
    window: {},
    document: {
      createElement(tag) {
        if (tag === 'canvas') return new MockCanvas();
        throw new Error('Unexpected element creation in canvas env: ' + tag);
      }
    },
    gifFrameSource(fr) { return fr.make ? fr.make() : Promise.resolve(fr.blob); },
    createImageBitmap(b) { return Promise.resolve(b); },
    // Booth state stubs needed by gifSlideshowFrames / gifIntoLayout / gifRawFrames
    shotCanvases: [makeShot(3000, 2000), makeShot(3000, 2000), makeShot(3000, 2000), makeShot(3000, 2000)],
    shotMotionClips: [],
    shotCrops: {},
    guestDecor: [],
    gifThemeId: '',
    gifSlideThemeId: '',
    gifSlideCard: 'white',
    gifSlideBg: 'sunset',
    gifSlideFrame: 'card',
    gifLayoutMode: 'follow',
    gifMotionStyle: 'auto',
    gifLoopMode: 'boomerang',
    setupLayout: 'strip4',
    currentLayout: 'strip4',
    overlay: null,
    currentFrameColor: '#ffffff',
    LAYOUT_DEFS: {
      solo: { name: 'Solo', shots: 1, kind: 'sheet' },
      strip4: { name: 'Strip 4', shots: 4, kind: 'strip' },
      grid4: { name: 'Grid 4', shots: 4, kind: 'sheet' },
      receipt: { name: 'Receipt (3 shots)', shots: 3, kind: 'receipt' },
      framesheet: { name: 'Frame collage', shots: 4, kind: 'frame' }
    },
    frameById(id) {
      if (id === 'fstrip') return { id: 'fstrip', w: 600, h: 1800, spots: [{}, {}, {}] };
      if (id === 'fgrid') return { id: 'fgrid', w: 1200, h: 1800, spots: [{}, {}, {}, {}] };
      return null;
    },
    frameShotCount(f) { return (f && f.spots && f.spots.length) || 1; },
    isStripFrame(f) { return !!(f && f.w / Math.max(1, f.h) < 0.45); },
    pmTplById(id) {
      if (id === 'pmstrip') return { id: 'pmstrip', w: 600, h: 1800, strip: true, spots: [{}, {}, {}] };
      if (id === 'pmgrid') return { id: 'pmgrid', w: 1200, h: 1800, strip: false, spots: [{}, {}, {}, {}] };
      return null;
    },
    pmSpotCount(t) { return (t && t.spots && t.spots.length) || 1; },
    layoutDef(k) {
      if (k && k.startsWith('pm:')) {
        const pt = sandbox.pmTplById(k.slice(3));
        return { name: k, kind: 'pm', shots: sandbox.pmSpotCount(pt), strip: !!(pt && pt.strip) };
      }
      return sandbox.LAYOUT_DEFS[k] || sandbox.LAYOUT_DEFS.strip4;
    },
    shotsNeeded(k) {
      if (k && k.startsWith('sheet:')) return 4;
      return sandbox.layoutDef(k).shots || 4;
    },
    camVideoSize() { return { w: 1280, h: 720 }; },
    isLowRamIos() { return false; },
    applyFilterToCanvas() {},
    drawImageCover(ctx, img, x, y, w, h) { ctx.drawImage(img, 0, 0, img.width, img.height, x, y, w, h); },
    composeCanvas(key, box, slots) {
      stats.composeCalls++;
      box.width = key === 'solo' ? 1200 : 600;
      box.height = 1800;
      slots.forEach((s) => { if (s && s._trackSlideDraw) stats.cardDraws++; });
    },
    stampTrialMark() {},
    getWorkerStats() { return { workerInstances, lastWorkerAbort }; },
    resetAbortFlag() { lastWorkerAbort = false; },
    stats
  };
  sandbox.window = sandbox;
  const ctx = vm.createContext(sandbox);
  vm.runInContext(
    gifencBlock + '\n' + gifSrcBlock + '\n' + gifThemeBlock + '\n' + gifShapeBlock + '\n' + gifHalfBlock + '\n' + gifCodecBlock + '\n' + gifMotionHelpersBlock + '\n' + gifMotionEngineBlock + '\n' + slideBlock + '\n' + gifLayoutAndRawBlock,
    ctx
  );
  return { ctx, MockCanvas, stats };
}

const { ctx, stats } = makeMockCanvasEnv();

// 2. Verify slideCardGeometry dimensions across aspect ratios
{
  const ratios = [
    ['3:2 landscape', 1.5],
    ['16:9 wide', 16 / 9],
    ['1:1 square', 1],
    ['4:5 portrait', 0.8],
    ['2:3 portrait', 2 / 3]
  ];
  for (const [label, ar] of ratios) {
    const g = ctx.slideCardGeometry(ar);
    assert(g.outW <= 1200 && g.outH <= 1200, label + ' must fit within 1200px max side, got ' + g.outW + 'x' + g.outH);
    const drawnPhotoW = g.pw * g.k;
    assert(drawnPhotoW >= 470, label + ' photo width should be crisp (>=470px), got ' + Math.round(drawnPhotoW));
  }
  console.log('PASS: slideCardGeometry scales crisply (photo >=470px, max side <=1200px) across all aspect ratios');
}

// 3. Verify gifSlideshowFrames slide caching + localPalettes across all 3 frame modes
{
  // Card mode: 4 shots -> 4 frames (one per photo, 500 ms each, straight cuts with no fade in between), only 4 paintSlideCard draws
  ctx.gifSlideFrame = 'card';
  stats.cardDraws = 0;
  const cardObj = await ctx.gifSlideshowFrames();
  assert.equal(cardObj.localPalettes, true, 'card mode must set localPalettes=true');
  assert.equal(cardObj.frames.length, 4, '4 shots must produce 4 frames (one per photo, no crossfade frames)');
  assert.deepEqual(Array.from(cardObj.frames, (f) => f.time), [0, 500, 1000, 1500], 'each photo must show for 500 ms and the next must simply take its place');
  assert.equal(cardObj.durationMs, 2000, '4 photos x 500 ms');
  for (let i = 0; i < cardObj.frames.length; i++) {
    const f = await cardObj.frames[i].make();
    assert.equal(f.width, cardObj.width);
    assert.equal(f.height, cardObj.height);
  }
  assert.equal(stats.cardDraws, 4, 'card mode must render each shot once (4 draws), got ' + stats.cardDraws);

  // Design mode: 4 shots -> 4 frames, composeCanvas called 1 initial + 4 cached renders = 5 (not 21!)
  ctx.gifSlideFrame = 'design';
  stats.composeCalls = 0;
  const designObj = await ctx.gifSlideshowFrames();
  assert.equal(designObj.localPalettes, true, 'design mode must set localPalettes=true');
  assert(designObj.width <= 1200 && designObj.height <= 1200, 'design mode capped at 1200px');
  for (let i = 0; i < designObj.frames.length; i++) {
    await designObj.frames[i].make();
  }
  assert.equal(stats.composeCalls, 5, 'design mode must compose 1 initial + 4 cached shots = 5, got ' + stats.composeCalls);

  // Layout mode: 4 shots -> 4 frames, localPalettes=true
  ctx.gifSlideFrame = 'layout';
  stats.composeCalls = 0;
  const layoutObj = await ctx.gifSlideshowFrames();
  assert.equal(layoutObj.localPalettes, true, 'layout mode must set localPalettes=true');
  assert.equal(layoutObj.frames.length, 4, 'layout mode should drop 4 shots one by one');
  for (let i = 0; i < layoutObj.frames.length; i++) {
    await layoutObj.frames[i].make();
  }
  assert.equal(stats.composeCalls, 5, 'layout mode composes 1 initial + 4 steps = 5');
  console.log('PASS: gifSlideshowFrames caches slides (4 renders vs 20) and enables localPalettes across card/design/layout');
}

// Helper to verify GIF89a structure and count frames with Local Color Tables
function inspectGifBytes(buf) {
  assert.equal(buf.subarray(0, 6).toString('ascii'), 'GIF89a', 'Header must be GIF89a');
  assert.equal(buf[buf.length - 1], 0x3b, 'Trailer must be 0x3b');
  // Count Image Descriptors (0x2C) and check Local Color Table flag (bit 7 of packed field)
  // Note: simple structural walk from byte 13 + GCT
  let pos = 6;
  const lsdPacked = buf[10];
  assert((lsdPacked & 0x80) !== 0, 'Frame 0 must have Global Color Table');
  const gctCount = 1 << ((lsdPacked & 7) + 1);
  pos = 13 + gctCount * 3;
  let frameCount = 0, lctCount = 0;
  while (pos < buf.length) {
    const b = buf[pos++];
    if (b === 0x3b) break;
    if (b === 0x21) { // extension
      pos++; // label
      while (pos < buf.length) {
        const len = buf[pos++];
        if (len === 0) break;
        pos += len;
      }
    } else if (b === 0x2c) { // image descriptor
      frameCount++;
      const packed = buf[pos + 8];
      pos += 9;
      if (packed & 0x80) {
        lctCount++;
        pos += (1 << ((packed & 7) + 1)) * 3;
      }
      pos++; // LZW min code size
      while (pos < buf.length) {
        const len = buf[pos++];
        if (len === 0) break;
        pos += len;
      }
    } else {
      throw new Error('Unexpected GIF block byte 0x' + b.toString(16) + ' at ' + (pos - 1));
    }
  }
  return { frameCount, lctCount };
}

// 4. Verify Worker encoding (localPalettes=true vs false), fallback, and cancellation
{
  const makeTestFrames = (localPalettes, count) => {
    const frames = [];
    for (let i = 0; i < count; i++) {
      const c = new (ctx.HTMLCanvasElement)(240, 300);
      c._seed = i + 1;
      frames.push({ time: i * 500, make: async () => c });
    }
    return { frames, width: 240, height: 300, durationMs: count * 500, speed: 1, localPalettes };
  };

  // Worker localPalettes=true (with varying palette sizes across frames)
  const localFrames = makeTestFrames(true, 4);
  const t0 = performance.now();
  const localBlob = await ctx.encodeGif(localFrames);
  const localMs = Math.round(performance.now() - t0);
  const localBuf = Buffer.from(await localBlob.arrayBuffer());
  const localInfo = inspectGifBytes(localBuf);
  assert.equal(localInfo.frameCount, 4, 'Local GIF must contain 4 frames');
  assert.equal(localInfo.lctCount, 3, 'Frames 1..3 must carry their own Local Color Tables');
  assert.equal(ctx.getWorkerStats().workerInstances, 1, 'Should reuse singleton Web Worker');

  // Worker localPalettes=false (global palette)
  const globalFrames = makeTestFrames(false, 4);
  const globalBlob = await ctx.encodeGif(globalFrames);
  const globalBuf = Buffer.from(await globalBlob.arrayBuffer());
  const globalInfo = inspectGifBytes(globalBuf);
  assert.equal(globalInfo.frameCount, 4, 'Global GIF must contain 4 frames');
  assert.equal(globalInfo.lctCount, 0, 'Global palette GIF must not emit Local Color Tables');
  assert.equal(ctx.getWorkerStats().workerInstances, 1, 'Singleton Worker must be reused across jobs');

  // Fallback path (_noWorker: true)
  const fbBlob = await ctx.encodeGif(makeTestFrames(true, 3), { _noWorker: true });
  const fbInfo = inspectGifBytes(Buffer.from(await fbBlob.arrayBuffer()));
  assert.equal(fbInfo.frameCount, 3);
  assert.equal(fbInfo.lctCount, 2);

  // Mid-job cancellation aborts Worker cleanly and returns null
  ctx.resetAbortFlag();
  let calls = 0;
  const cancelled = await ctx.encodeGif(makeTestFrames(true, 5), {
    isCancelled() { return ++calls >= 3; }
  });
  assert.equal(cancelled, null, 'Cancelled encodeGif must return null');
  assert.equal(ctx.getWorkerStats().lastWorkerAbort, true, 'Cancelled encodeGif must post abort to Worker');

  console.log('PASS: Worker encoding (local & global palettes), main-thread fallback, and cancellation verified (' + localMs + ' ms)');

  // 5. Realistic 12-frame 760x648 slideshow throughput & size check
  const hdFrames = [];
  for (let i = 0; i < 12; i++) {
    const c = new (ctx.HTMLCanvasElement)(760, 648);
    c._seed = (i % 4) + 1;
    hdFrames.push({ time: i < 4 ? i * 500 : i * 70, make: async () => c });
  }
  const tHd0 = performance.now();
  const hdBlob = await ctx.encodeGif({ frames: hdFrames, width: 760, height: 648, durationMs: 5800, speed: 1, localPalettes: true });
  const hdMs = Math.round(performance.now() - tHd0);
  const hdBuf = Buffer.from(await hdBlob.arrayBuffer());
  const hdInfo = inspectGifBytes(hdBuf);
  assert.equal(hdInfo.frameCount, 12, '12-frame HD slideshow must encode all 12 frames');
  assert.equal(hdInfo.lctCount, 11, 'Frames 1..11 must carry Local Color Tables');
  assert(hdMs < 5000, '12-frame 760x648 encoding must stay fast, got ' + hdMs + ' ms');
  console.log('PASS: 12-frame 760x648 slideshow encoded in ' + hdMs + ' ms (' + Math.round(hdBuf.length / 1024) + ' KB)');
}

// 6. Verify encodeGif reuseOf caching (both Worker & _noWorker paths skip redundant renders/quantize)
{
  const runReuseCheck = async (noWorker, localPalettes) => {
    const called = [];
    const base = [];
    for (let i = 0; i < 4; i++) {
      const c = new (ctx.HTMLCanvasElement)(240, 240);
      c._seed = i + 10;
      base.push({ time: i * 100, make: async () => { called.push(i); return c; } });
    }
    base.push({ time: 400, reuseOf: 2, make: async () => { called.push(4); return base[2]; } });
    base.push({ time: 500, reuseOf: 1, make: async () => { called.push(5); return base[1]; } });
    const blob = await ctx.encodeGif(
      { frames: base, width: 240, height: 240, durationMs: 600, speed: 1, localPalettes },
      noWorker ? { _noWorker: true } : {}
    );
    const info = inspectGifBytes(Buffer.from(await blob.arrayBuffer()));
    assert.equal(info.frameCount, 6, 'reuseOf GIF must still emit all 6 frames');
    assert.equal(called.includes(4), false, 'reuseOf frame 4 must never invoke make()');
    assert.equal(called.includes(5), false, 'reuseOf frame 5 must never invoke make()');
    if (localPalettes) assert.equal(called.length, 4, 'localPalettes reuseOf encodes only 4 unique frames');
  };
  await runReuseCheck(false, false);
  await runReuseCheck(true, false);
  await runReuseCheck(false, true);
  console.log('PASS: encodeGif reuseOf skips re-rendering/re-quantizing on both Worker and main-thread fallback');
}

// 7. Verify resolveGifMotionStyle, gifRawFrames, and solo-fallback in gifIntoLayout
{
  ctx.gifMotionStyle = 'auto';
  assert.equal(ctx.gifShotCountForKey('solo'), 1);
  assert.equal(ctx.gifShotCountForKey('frame:fstrip'), 3);
  assert.equal(ctx.resolveGifMotionStyle('solo'), 'multibox', 'solo auto -> multibox (1-box solo loop)');
  assert.equal(ctx.resolveGifMotionStyle('strip4'), 'sequential', 'strip4 auto -> sequential');
  assert.equal(ctx.resolveGifMotionStyle('receipt'), 'sequential', 'receipt auto -> sequential');
  assert.equal(ctx.resolveGifMotionStyle('grid4'), 'multibox', 'grid4 auto -> multibox');
  assert.equal(ctx.resolveGifMotionStyle('frame:fstrip'), 'sequential', 'narrow custom strip frame auto -> sequential');
  assert.equal(ctx.resolveGifMotionStyle('frame:fgrid'), 'multibox', 'grid custom frame auto -> multibox');
  assert.equal(ctx.resolveGifMotionStyle('sheet:s1'), 'multibox', 'sheet preset auto -> multibox');
  assert.equal(ctx.resolveGifMotionStyle('pm:pmstrip'), 'sequential', 'pm strip template auto -> sequential');
  assert.equal(ctx.resolveGifMotionStyle('pm:pmgrid'), 'multibox', 'pm grid template auto -> multibox');

  // gifRawFrames: 4-frame motion clip with boomerang -> 4 fwd + 2 reuseOf = 6 frames, longest side capped at 1200px (same cap as every GIF)
  const mkClip = (n) => Array.from({ length: n }, (_, i) => {
    const c = new (ctx.HTMLCanvasElement)(1280, 720);
    c._seed = i + 1;
    return { isCanvas: true, canvas: c, time: i * 100 };
  });
  ctx.shotMotionClips = [mkClip(4)];
  ctx.gifLoopMode = 'boomerang';
  const rawBoom = await ctx.gifRawFrames(null);
  assert.equal(rawBoom.width, 1200, 'raw width capped at 1200px');
  assert.equal(rawBoom.height, 675, 'raw height preserves 16:9 aspect');
  assert.equal(rawBoom.frames.length, 6, '4 unique frames + 2 boomerang reuseOf');
  assert.equal(rawBoom.frames[4].reuseOf, 2);
  assert.equal(rawBoom.frames[5].reuseOf, 1);

  // Mixed guest choice fallback: slideshow selected globally, guest picked solo (1 shot)
  ctx.gifMotionStyle = 'slideshow';
  ctx.gifLayoutMode = 'follow';
  ctx.currentLayout = 'solo';
  ctx.shotCanvases = [ctx.shotCanvases[0]];
  ctx.shotMotionClips = [mkClip(4)];
  const soloFallback = await ctx.gifIntoLayout(null);
  assert(soloFallback && soloFallback.frames.length > 2, 'slideshow+solo fallback must yield moving frames, got ' + (soloFallback && soloFallback.frames.length));
  console.log('PASS: resolveGifMotionStyle, gifRawFrames, and slideshow+solo fallback verified');
}

// 8. Verify refreshGifLayoutUI & pillify disable/coercion rules
{
  class MockClassList {
    constructor() { this._set = new Set(); }
    toggle(cls, force) {
      const on = force === undefined ? !this._set.has(cls) : !!force;
      if (on) this._set.add(cls); else this._set.delete(cls);
      return on;
    }
    contains(cls) { return this._set.has(cls); }
    add(...c) { c.forEach((x) => this._set.add(x)); }
    remove(...c) { c.forEach((x) => this._set.delete(x)); }
  }
  class MockEl {
    constructor(tag) {
      this.tagName = tag.toUpperCase();
      this.classList = new MockClassList();
      this.dataset = {};
      this.attrs = {};
      this.style = {};
      this.children = [];
      this._listeners = {};
      this._text = '';
      this._value = '';
      this.disabled = false;
      this.parentNode = null;
      this.nextSibling = null;
    }
    get className() { return [...this.classList._set].join(' '); }
    set className(v) {
      this.classList._set = new Set(String(v || '').trim().split(/\s+/).filter(Boolean));
    }
    get textContent() { return this._text; }
    set textContent(v) { this._text = String(v); if (this._text === '') this.children = []; }
    get options() { return this.children; }
    get selectedIndex() { return this.children.findIndex((o) => o.value === this.value); }
    setAttribute(k, v) { this.attrs[k] = String(v); }
    getAttribute(k) { return this.attrs[k] ?? null; }
    appendChild(ch) {
      ch.parentNode = this;
      this.children.push(ch);
      return ch;
    }
    insertBefore(newNode, ref) {
      newNode.parentNode = this;
      const idx = ref ? this.children.indexOf(ref) : -1;
      if (idx >= 0) this.children.splice(idx, 0, newNode);
      else this.children.push(newNode);
      return newNode;
    }
    addEventListener(t, fn) { (this._listeners[t] = this._listeners[t] || []).push(fn); }
    dispatchEvent(ev) {
      ev.target = ev.target || this;
      (this._listeners[ev.type] || []).forEach((fn) => fn(ev));
    }
    closest(sel) { return sel === '.pill' && this.classList.contains('pill') ? this : null; }
    querySelector(sel) {
      const m = /option\[value="([^"]+)"\]/.exec(sel);
      if (m) return this.children.find((o) => o.value === m[1]) || null;
      return null;
    }
  }
  // Define native value property on MockSelectElement prototype just like HTMLSelectElement
  class MockSelectElement extends MockEl {
    constructor() { super('select'); }
  }
  Object.defineProperty(MockSelectElement.prototype, 'value', {
    configurable: true,
    get() { return this._value; },
    set(v) { this._value = String(v); }
  });
  function mkSelect(id, opts) {
    const parent = new MockEl('div');
    const s = new MockSelectElement();
    s.id = id;
    opts.forEach(([v, txt, attrs]) => {
      const o = new MockEl('option');
      o.value = v; o.textContent = txt;
      if (attrs) Object.assign(o.dataset, attrs);
      s.appendChild(o);
    });
    s.value = opts[0][0];
    parent.appendChild(s);
    return { s, parent };
  }

  const gls = mkSelect('gifLayoutSelect', [['follow', 'Chosen layout'], ['solo', 'Solo layout'], ['raw', 'Plain camera']]);
  const gms = mkSelect('gifMotionStyleSelect', [
    ['auto', 'Auto'], ['multibox', 'Multi-Box'], ['sequential', 'Story Replay'], ['session', 'Full Session'], ['slideshow', 'Slideshow']
  ]);
  const glm = mkSelect('gifLoopModeSelect', [['boomerang', 'Boomerang'], ['forward', 'Forward']]);
  const gsf = mkSelect('gifSlideFrameSelect', [['card', 'Card'], ['design', 'Design'], ['layout', 'Layout']]);
  const els = {
    gifLayoutSelect: gls.s,
    gifMotionStyleSelect: gms.s,
    gifLoopModeSelect: glm.s,
    gifSlideFrameSelect: gsf.s,
    gifLayoutHint: new MockEl('p'),
    gifMotionStyleHint: new MockEl('p'),
    gifLoopHint: new MockEl('p'),
    gifLayoutRow: new MockEl('div'),
    gifLoopRow: new MockEl('div'),
    gifSlideOpts: new MockEl('div'),
    gifSlideCardOpts: new MockEl('div'),
    gifSlideHint: new MockEl('p'),
    gifSlideCardSelect: new MockEl('select'),
    gifSlideBgSelect: new MockEl('select')
  };
  const toasts = [];
  const uiSandbox = {
    Math, String, Array, Object,
    Event: class { constructor(type) { this.type = type; } },
    HTMLSelectElement: MockSelectElement,
    document: {
      createElement(t) { return t === 'select' ? new MockSelectElement() : new MockEl(t); },
      getElementById(id) { return els[id] || null; }
    },
    showToast(msg) { toasts.push(msg); },
    LAYOUT_DEFS: {
      solo: { name: 'Solo', shots: 1, kind: 'sheet' },
      strip4: { name: 'Strip 4', shots: 4, kind: 'strip' },
      grid4: { name: 'Grid 4', shots: 4, kind: 'sheet' }
    },
    shotsNeeded(k) { return (uiSandbox.LAYOUT_DEFS[k] || { shots: 4 }).shots; },
    layoutDef(k) { return uiSandbox.LAYOUT_DEFS[k]; },
    pickName(k) { return (uiSandbox.LAYOUT_DEFS[k] && uiSandbox.LAYOUT_DEFS[k].name) || k; },
    guestPickOn: false,
    guestChoiceKeys() { return [uiSandbox.currentLayout, ...(uiSandbox._guestExtra || [])]; },
    _guestExtra: [],
    setupApplying: false,
    setupLayout: 'solo',
    currentLayout: 'solo',
    gifSlideFrame: 'card',
    gifSlideCard: 'white',
    gifSlideBg: 'white',
    gifThemeId: '',
    gifSlideThemeId: '',
    shotCanvases: [],
    shotMotionClips: []
  };
  uiSandbox.window = uiSandbox;
  const uiCtx = vm.createContext(uiSandbox);
  vm.runInContext(
    gifSrcBlock + '\n' + gifThemeBlock + '\n' + gifShapeBlock + '\n' + gifMotionHelpersBlock + '\n' + pillifyBlock + '\n[els.gifLayoutSelect, els.gifMotionStyleSelect, els.gifLoopModeSelect, els.gifSlideFrameSelect].forEach(pillify);',
    Object.assign(uiCtx, { els })
  );

  // Case A: Solo layout with stale gifMotionStyle='multibox' -> coerces to 'auto' and disables multi/seq/slide + 'solo' frame option
  uiCtx.gifLayoutMode = 'follow';
  uiCtx.gifMotionStyle = 'multibox';
  uiCtx.gifLoopMode = 'boomerang';
  uiCtx.refreshGifLayoutUI();
  assert.equal(uiCtx.gifMotionStyle, 'auto', 'Solo must coerce multibox to auto');
  assert.equal(els.gifMotionStyleSelect.querySelector('option[value="multibox"]').disabled, true);
  assert.equal(els.gifMotionStyleSelect.querySelector('option[value="sequential"]').disabled, true);
  assert.equal(els.gifMotionStyleSelect.querySelector('option[value="slideshow"]').disabled, true);
  assert.equal(els.gifMotionStyleSelect.querySelector('option[value="session"]').disabled, false);
  assert.equal(els.gifLayoutSelect.querySelector('option[value="solo"]').disabled, true);
  const motionPills = els.gifMotionStyleSelect.parentNode.children[1].children;
  assert.equal(motionPills[1].classList.contains('is-disabled'), true, 'multibox pill must get .is-disabled');
  assert.equal(motionPills[1].getAttribute('aria-disabled'), 'true');
  // Clicking disabled pill must NOT change value and must surface toast explanation
  motionPills[1].parentNode.dispatchEvent({ type: 'click', target: motionPills[1] });
  assert.equal(els.gifMotionStyleSelect.value, 'auto', 'clicking disabled pill must keep auto selected');
  assert(toasts.length >= 1, 'clicking disabled pill must explain why it is unavailable');

  // Case B: Switch to Strip 4 -> all motion styles enabled; switch GIF layout to 'raw' -> multibox & sequential disabled again
  uiCtx.setupLayout = 'strip4';
  uiCtx.currentLayout = 'strip4';
  uiCtx.refreshGifLayoutUI();
  assert.equal(els.gifMotionStyleSelect.querySelector('option[value="multibox"]').disabled, false);
  assert.equal(els.gifMotionStyleSelect.querySelector('option[value="slideshow"]').disabled, false);
  assert.equal(els.gifLayoutSelect.querySelector('option[value="solo"]').disabled, false);

  uiCtx.gifLayoutMode = 'raw';
  uiCtx.gifMotionStyle = 'sequential';
  uiCtx.refreshGifLayoutUI();
  assert.equal(uiCtx.gifMotionStyle, 'auto', 'raw frame layout must coerce sequential to auto');
  assert.equal(els.gifMotionStyleSelect.querySelector('option[value="multibox"]').disabled, true);
  assert.equal(els.gifMotionStyleSelect.querySelector('option[value="sequential"]').disabled, true);
  assert.equal(els.gifMotionStyleSelect.querySelector('option[value="slideshow"]').disabled, false);

  // Case C: Mixed guest choices (Solo + Strip 4) keeps multi-photo options enabled
  uiCtx.setupLayout = 'solo';
  uiCtx.currentLayout = 'solo';
  uiCtx.gifLayoutMode = 'follow';
  uiCtx.guestPickOn = true;
  uiCtx._guestExtra = ['strip4'];
  uiCtx.refreshGifLayoutUI();
  assert.equal(els.gifMotionStyleSelect.querySelector('option[value="multibox"]').disabled, false);
  assert.equal(els.gifMotionStyleSelect.querySelector('option[value="slideshow"]').disabled, false);
  assert.equal(els.gifLayoutSelect.querySelector('option[value="solo"]').disabled, false);
  console.log('PASS: refreshGifLayoutUI & pillify disable/coercion/tooltip rules verified');
}
