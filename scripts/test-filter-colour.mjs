// Photo / print / GIF colour filters (B&W, Sepia, Film ...): the speed-up must not change a single pixel.
// Runs the REAL filterColourFn / filterColour / applyFilterToCanvas from protected/booth.html in a mocked page and compares them
// with a frozen copy of the ORIGINAL code (the version that looked the filter up again for every pixel).
//
//   node scripts/test-filter-colour.mjs      exit 1 on a problem
//
// What it guards:
//  - every filter (and no filter, and an unknown name) gives exactly the same r, g, b as the original, over a grid of colours plus 40,000 random ones
//  - a custom colour (LUT) filter gives the same result as before, and an unknown "lut_" name stays untouched
//  - applyFilterToCanvas gives exactly the same pixels as the original loop for every filter, with and without grain (Film, Noir ...) and soft skin
//  - the filter is looked up a handful of times per picture, not once per pixel (that lookup was the slow part: 20-90 ms per GIF frame)
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(join(ROOT, 'protected', 'booth.html'), 'utf8');
function extractRange(a, b) {
  const i0 = html.indexOf(a); assert(i0 >= 0, 'Missing marker in protected/booth.html: ' + a);
  const i1 = html.indexOf(b, i0); assert(i1 > i0, 'Missing end marker in protected/booth.html: ' + b);
  return html.slice(i0, i1);
}
const realSrc = extractRange('var VINTAGE_FX = ', '// Active printer name for the current print target');

// ---- Frozen copy of the original per-pixel code (before the filter was looked up once per picture). Do not "tidy" this. ----
const originalFilterColour = `
function refFilterColour(key, r, g, b, out) {
  var y;
  if (isCustomLutKey(key)) {
    var dLut = customLutData(key);
    if (dLut && typeof lutSampleCpu === 'function') return lutSampleCpu(dLut.bytes, dLut.size, r, g, b, customLutStrength(key), out);
  }
  if (key === 'bw') { y = (0.299 * r + 0.587 * g + 0.114 * b - 128) * 1.08 + 128; r = g = b = y; }
  else if (key === 'korean') {
    r = Math.min(255, (r - 128) * 1.06 + 135);
    g = Math.min(255, (g - 128) * 1.05 + 134);
    b = Math.min(255, (b - 128) * 1.04 + 135);
  }
  else if (key === 'sepia') {
    var tr = 0.393 * r + 0.769 * g + 0.189 * b, tg = 0.349 * r + 0.686 * g + 0.168 * b, tb = 0.272 * r + 0.534 * g + 0.131 * b;
    r = ((r * 0.15 + tr * 0.85) - 128) * 1.05 + 131; g = ((g * 0.15 + tg * 0.85) - 128) * 1.05 + 131; b = ((b * 0.15 + tb * 0.85) - 128) * 1.05 + 131;
  }
  else if (key === 'warm') { r = r * 1.07 + 8; g = g * 1.02 + 3; b = b * 0.9; }
  else if (key === 'cool') { r = r * 0.92; g = g + 3; b = b * 1.08 + 10; }
  else if (key === 'film') { r = r * 0.9 + 24; g = g * 0.9 + 20; b = b * 0.82 + 22; }
  else if (key === 'faded') { y = 0.299 * r + 0.587 * g + 0.114 * b; r = (r * 0.8 + y * 0.2) * 0.84 + 34; g = (g * 0.8 + y * 0.2) * 0.84 + 33; b = (b * 0.8 + y * 0.2) * 0.84 + 36; }
  else if (key === 'retro') { r = ((r * 1.12 + 10) - 128) * 1.05 + 128; g = ((g * 0.98 + 4) - 128) * 1.05 + 128; b = ((b * 0.78 + 6) - 128) * 1.05 + 128; }
  else if (key === 'instant') { r = r * 0.95 + 16; g = g * 0.93 + 16; b = b * 0.86 + 26; }
  else if (key === 'noir') { y = (0.299 * r + 0.587 * g + 0.114 * b - 128) * 1.3 + 124; r = g = b = y; }
  out[0] = r; out[1] = g; out[2] = b;
  return out;
}
// the original pixel loop of applyFilterToCanvas (grain, soft skin), minus the canvas calls
function refPixelPass(d, w, h, key, soft) {
  var fx = VINTAGE_FX[key] || null, i, r, g, b, n = 0;
  var seed = (w * 73856093) ^ (h * 19349663) ^ 0x9e3779b9, grain = fx ? fx.grain : 0;
  var fc = [0, 0, 0];
  for (i = 0; i < d.length; i += 4) {
    refFilterColour(key, d[i], d[i + 1], d[i + 2], fc);
    r = fc[0]; g = fc[1]; b = fc[2];
    if (grain) { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; n = (((seed & 255) - 128) / 128) * grain; r += n; g += n; b += n; }
    if (soft) { r = r * 1.02 + 3; g = g * 1.02 + 3; b = b * 1.02 + 3; }
    d[i] = r; d[i + 1] = g; d[i + 2] = b;
  }
}`;

// ---- Mocked page ----
let lookups = { isCustomLutKey: 0, customLutData: 0, customLutStrength: 0, filterExists: 0 };
const lutBytes = new Uint8Array(8 * 8 * 8 * 3).map((_, i) => (i * 37) % 256);
class MockCanvas {
  constructor(w, h, data) { this.width = w; this.height = h; this.data = data || new Uint8ClampedArray(w * h * 4); }
  getContext() {
    const self = this;
    return {
      canvas: self, imageSmoothingEnabled: true, imageSmoothingQuality: 'low', globalAlpha: 1, globalCompositeOperation: 'source-over',
      getImageData(x, y, w, h) { return { data: new Uint8ClampedArray(self.data), width: w, height: h }; },
      putImageData(img) { self.data = new Uint8ClampedArray(img.data); },
      save() {}, restore() {}, drawImage() {}, fillRect() {}, fillText() {}, createRadialGradient() { return { addColorStop() {} }; }
    };
  }
}
function makeEnv(extra) {
  const sb = {
    Math, Date, Object, Uint8ClampedArray, Uint8Array, Float64Array, Array, Number, String, JSON, console,
    document: { createElement() { return new MockCanvas(1, 1); } },
    pbReleaseCanvas() {}, lutApplyToCanvasWebgl: null,
    filterKey: 'none', softSkin: false, dateStamp: false, colorAdj: {},
    isCustomLutKey(k) { lookups.isCustomLutKey++; return typeof k === 'string' && k === 'lut_demo'; },
    customLutData(k) { lookups.customLutData++; return k === 'lut_demo' ? { bytes: lutBytes, size: 8 } : null; },
    customLutStrength() { lookups.customLutStrength++; return 0.8; },
    customLutById(k) { return k === 'lut_demo' ? { assetId: 'demo' } : null; },
    filterExists(k) { lookups.filterExists++; return ['bw', 'korean', 'sepia', 'warm', 'cool', 'film', 'faded', 'retro', 'instant', 'noir', 'lut_demo'].includes(k); },
    lutSampleCpu(bytes, size, r, g, b, strength, out) {   // deterministic stand-in for the real LUT sampler
      const i = ((Math.min(255, Math.max(0, r)) >> 5) * 64 + (Math.min(255, Math.max(0, g)) >> 5) * 8 + (Math.min(255, Math.max(0, b)) >> 5)) * 3;
      out[0] = r + (bytes[i] - r) * strength; out[1] = g + (bytes[i + 1] - g) * strength; out[2] = b + (bytes[i + 2] - b) * strength; return out;
    }
  };
  sb.window = sb;
  Object.assign(sb, extra || {});
  const c = vm.createContext(sb);
  vm.runInContext(realSrc + '\n' + originalFilterColour, c);
  return { c, sb };
}

const KEYS = ['none', 'bw', 'korean', 'sepia', 'warm', 'cool', 'film', 'faded', 'retro', 'instant', 'noir', 'lut_demo', 'lut_missing', 'not-a-filter', ''];
function rnd(seed) { let s = seed >>> 0; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; }

// ---- 1. filterColour: same r, g, b as the original, bit for bit ----
{
  const { c } = makeEnv();
  const colours = [];
  for (let r = 0; r <= 255; r += 17) for (let g = 0; g <= 255; g += 17) for (let b = 0; b <= 255; b += 17) colours.push([r, g, b]);
  const R = rnd(12345);
  for (let i = 0; i < 40000; i++) colours.push([R() * 255, R() * 255, R() * 255]);          // also fractional values: stickers and re-filtered data
  colours.push([-20, 300, 128], [0, 0, 0], [255, 255, 255]);                                 // out of range stays out of range, as before
  let checked = 0;
  for (const key of KEYS) {
    const fn = c.filterColourFn(key);
    for (const [r, g, b] of colours) {
      const a = [0, 0, 0], e = [0, 0, 0];
      const ra = fn(r, g, b, a), re = c.refFilterColour(key, r, g, b, e);
      assert(ra === a && re === e, 'both return their out array');
      const viaWrapper = c.filterColour(key, r, g, b, [0, 0, 0]);
      for (let k = 0; k < 3; k++) {
        assert(Object.is(a[k], e[k]), 'filter "' + key + '" channel ' + k + ' for ' + [r, g, b] + ': ' + a[k] + ' vs original ' + e[k]);
        assert(Object.is(viaWrapper[k], e[k]), 'filterColour() wrapper "' + key + '"');
      }
      checked++;
    }
  }
  console.log('PASS: filterColour identical to the original for ' + KEYS.length + ' filters x ' + colours.length + ' colours (' + checked + ' checks)');
}

// ---- 2. applyFilterToCanvas: identical pixels to the original loop (grain, soft skin), for every filter ----
{
  const W = 83, H = 61;                                                                        // odd size on purpose
  const R = rnd(777), base = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < base.length; i++) base[i] = (R() * 256) | 0;
  let cases = 0;
  for (const key of KEYS) for (const soft of [false, true]) {
    const { c, sb } = makeEnv();
    const cv = new MockCanvas(W, H, new Uint8ClampedArray(base));
    sb.filterKey = key; sb.softSkin = soft;
    vm.runInContext('applyFilterToCanvas(__cv)', Object.assign(c, { __cv: cv }) && c);
    // expected: what the original did to the same pixels (nothing at all when no filter / unknown filter / no soft skin)
    const exp = new Uint8ClampedArray(base);
    const known = key !== 'none' && ['bw', 'korean', 'sepia', 'warm', 'cool', 'film', 'faded', 'retro', 'instant', 'noir', 'lut_demo'].includes(key);
    if (known || soft) c.refPixelPass(exp, W, H, key, soft);
    let diff = 0; for (let i = 0; i < exp.length; i++) if (cv.data[i] !== exp[i]) diff++;
    assert.equal(diff, 0, 'applyFilterToCanvas "' + key + '"' + (soft ? ' + soft skin' : '') + ': ' + diff + ' bytes differ from the original');
    cases++;
  }
  console.log('PASS: applyFilterToCanvas pixel-identical to the original for ' + cases + ' filter / soft-skin combinations (grain included)');
}

// ---- 3. the filter is looked up per picture, not per pixel ----
{
  const W = 200, H = 150, px = W * H;
  for (const key of ['bw', 'film', 'sepia', 'lut_demo']) {
    const { c, sb } = makeEnv();
    const cv = new MockCanvas(W, H, new Uint8ClampedArray(W * H * 4).fill(100));
    sb.filterKey = key; sb.softSkin = false;
    lookups = { isCustomLutKey: 0, customLutData: 0, customLutStrength: 0, filterExists: 0 };
    vm.runInContext('applyFilterToCanvas(__cv)', Object.assign(c, { __cv: cv }) && c);
    const total = Object.values(lookups).reduce((a, b) => a + b, 0);
    assert(total < 40, 'filter "' + key + '": ' + total + ' lookups for ' + px + ' pixels (should be a handful, not one per pixel): ' + JSON.stringify(lookups));
  }
  // the original really did look it up for every pixel: this is the number the test protects against
  {
    const { c, sb } = makeEnv();
    lookups = { isCustomLutKey: 0, customLutData: 0, customLutStrength: 0, filterExists: 0 };
    const d = new Uint8ClampedArray(px * 4).fill(100);
    c.refPixelPass(d, W, H, 'bw', false);
    assert(lookups.isCustomLutKey >= px, 'the frozen original looks the filter up once per pixel (' + lookups.isCustomLutKey + ' for ' + px + ')');
  }
  // the sticker tone loop is wired the same way
  assert(/var fk = tone\.slice\(2\), fkFn = filterColourFn\(fk\);/.test(html), 'sticker tone loop looks the filter up once');
  assert(/\{ fkFn\(p\[i \* 4\], p\[i \* 4 \+ 1\], p\[i \* 4 \+ 2\], fc\);/.test(html) && !/\{ filterColour\(fk, p\[i/.test(html), 'sticker tone loop uses that function for every pixel');
  assert(!/filterColour\(filterKey, d\[i\]/.test(html), 'applyFilterToCanvas must not call filterColour() per pixel');
  console.log('PASS: the filter is looked up a handful of times per picture, not once per pixel');
}

console.log('OK: colour filters unchanged and no longer looked up per pixel');
