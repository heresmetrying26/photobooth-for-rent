// Calibrated 3D LUT + Optical FX filter verification suite.
// Runs the REAL filter-engine.js, lut-engine.js, and filterColourFn / filterColour / applyFilterToCanvas
// extracted from protected/booth.html (plus static parity checks on iOS NativeCameraBridge.swift).
//
//   node scripts/test-filter-colour.mjs      exit 1 on a problem
//
// What it guards:
//  1. 3D LUT accuracy & custom LUT support: CPU trilinear sampling matches analytic curves cleanly,
//     monochrome filters stay strictly R === G === B, custom .cube LUTs & unknown keys behave safely.
//  2. Pairwise perceptual distinctness (CIELAB dE): every pair of built-in looks is clearly separated
//     so filters never collapse into one another (e.g. Film != 70s != Warm != Instant != Faded).
//  3. Per-filter signature & skin-tone invariants: Film is truly 35mm (matte olive-emerald shadows,
//     creamy highlights, grain, halation, vignette, NO light leak); 70s is unmistakably 70s (golden amber,
//     teal blues, olive greens, rust reds, fiery edge light leak); Instant is cool-cyan Polaroid; K-Film is bright airy; etc.
//  4. Performance: applyFilterToCanvas & sticker tone loops look up the filter once per image, not per pixel.
//  5. Cross-surface parity: Setup swatches, Hold-to-Compare, WebGL live view (no double CSS), and iOS NativeCameraBridge.swift.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const fe = require('../protected/src/camera/filter-engine.js');
const le = require('../protected/src/camera/lut-engine.js');
const html = readFileSync(join(ROOT, 'protected', 'booth.html'), 'utf8');
const swift = readFileSync(join(ROOT, 'ios', 'photobooth4u', 'NativeCameraBridge.swift'), 'utf8');

function extractRange(a, b) {
  const i0 = html.indexOf(a); assert(i0 >= 0, 'Missing marker in protected/booth.html: ' + a);
  const i1 = html.indexOf(b, i0); assert(i1 > i0, 'Missing end marker in protected/booth.html: ' + b);
  return html.slice(i0, i1);
}
const realSrc = extractRange('var VINTAGE_FX = ', '// Active printer name for the current print target');

function rgb2lab(r, g, b) {
  const lin = (v) => {
    const x = Math.max(0, Math.min(255, v)) / 255;
    return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
  };
  const R = lin(r), G = lin(g), B = lin(b);
  const X = (R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047;
  const Y = R * 0.2126 + G * 0.7152 + B * 0.0722;
  const Z = (R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883;
  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : (7.787 * t + 16 / 116));
  const fx = f(X), fy = f(Y), fz = f(Z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}
function deltaE(c1, c2) {
  const l1 = rgb2lab(c1[0], c1[1], c1[2]), l2 = rgb2lab(c2[0], c2[1], c2[2]);
  return Math.hypot(l1[0] - l2[0], l1[1] - l2[1], l1[2] - l2[2]);
}

// ---- Mocked page environment ----
let lookups = { isCustomLutKey: 0, customLutData: 0, customLutStrength: 0, filterExists: 0, pbBuiltinLutData: 0 };
const lutBytes = new Uint8Array(8 * 8 * 8 * 3).map((_, i) => (i * 37) % 256);

class MockCanvas {
  constructor(w, h, data) {
    this.width = w; this.height = h;
    this.data = data || new Uint8ClampedArray(w * h * 4);
    this.ops = [];
  }
  getContext() {
    const self = this;
    return {
      canvas: self, imageSmoothingEnabled: true, imageSmoothingQuality: 'low', globalAlpha: 1, globalCompositeOperation: 'source-over',
      getImageData(x, y, w, h) { return { data: new Uint8ClampedArray(self.data), width: w, height: h }; },
      putImageData(img) { self.data = new Uint8ClampedArray(img.data); },
      save() {}, restore() {},
      drawImage() { self.ops.push('drawImage:' + this.globalCompositeOperation); },
      fillRect() { self.ops.push('fillRect:' + this.globalCompositeOperation); },
      fillText() { self.ops.push('fillText'); },
      createRadialGradient() { return { addColorStop() {} }; },
      createLinearGradient() { return { addColorStop() {} }; }
    };
  }
}

function makeEnv(extra) {
  const sb = {
    Math, Date, Object, Uint8ClampedArray, Uint8Array, Float32Array, Float64Array, Array, Number, String, JSON, console,
    document: { createElement() { return new MockCanvas(16, 16); } },
    pbReleaseCanvas(c) { if (c) { c.width = 0; c.height = 0; } },
    lutApplyToCanvasWebgl: null,
    PB_FILTER_ORDER: fe.PB_FILTER_ORDER,
    PB_FILTER_SPECS: fe.PB_FILTER_SPECS,
    pbFilterFx: fe.pbFilterFx,
    pbApplyOrganicGrain: fe.pbApplyOrganicGrain,
    pbApplyGlow2d: fe.pbApplyGlow2d,
    pbApplyOpticalOverlay2d: fe.pbApplyOpticalOverlay2d,
    pbGlFxUniforms: fe.pbGlFxUniforms,
    pbBuiltinLutData(k) { lookups.pbBuiltinLutData++; return fe.pbBuiltinLutData(k); },
    lutSampleCpu: le.lutSampleCpu,
    filterKey: 'none', softSkin: false, dateStamp: false, colorAdj: {},
    isCustomLutKey(k) { lookups.isCustomLutKey++; return typeof k === 'string' && k === 'lut_demo'; },
    customLutData(k) { lookups.customLutData++; return k === 'lut_demo' ? { bytes: lutBytes, size: 8 } : null; },
    customLutStrength() { lookups.customLutStrength++; return 0.8; },
    customLutById(k) { return k === 'lut_demo' ? { assetId: 'demo' } : null; },
    activeFilterLut(k) {
      if (k === 'lut_demo') return { data: { bytes: lutBytes, size: 8 }, strength: 0.8, keySig: 'lut_demo|demo|8', fx: null, isCustom: true };
      const bd = fe.pbBuiltinLutData(k);
      return bd ? { data: bd, strength: 1, keySig: 'builtin|' + k + '|' + bd.size, fx: fe.pbFilterFx(k), isCustom: false } : null;
    },
    filterExists(k) { lookups.filterExists++; return fe.PB_FILTER_ORDER.includes(k) || k === 'lut_demo'; }
  };
  sb.window = sb;
  Object.assign(sb, extra || {});
  const c = vm.createContext(sb);
  vm.runInContext(realSrc, c);
  return { c, sb };
}

// ---- 1. LUT accuracy, monochrome purity, custom LUT & unknown-key safety ----
{
  const { c } = makeEnv();
  for (const key of fe.PB_FILTER_ORDER) {
    const fn = c.filterColourFn(key);
    let errSum = 0, n = 0;
    for (let r = 0; r <= 255; r += 32) {
      for (let g = 0; g <= 255; g += 32) {
        for (let b = 0; b <= 255; b += 32) {
          const out = [0, 0, 0], ref = [0, 0, 0];
          const ret = fn(r, g, b, out);
          assert(ret === out, 'filterColourFn returns out array');
          const viaWrap = c.filterColour(key, r, g, b, [0, 0, 0]);
          assert.deepEqual(viaWrap, out, 'filterColour wrapper matches filterColourFn for ' + key);
          fe.pbEvaluateFilterRgb(key, r, g, b, ref);
          if (key === 'bw' || key === 'noir') {
            assert(Math.abs(out[0] - out[1]) < 1e-6 && Math.abs(out[1] - out[2]) < 1e-6, key + ' must stay strictly monochrome');
          }
          errSum += (Math.abs(out[0] - ref[0]) + Math.abs(out[1] - ref[1]) + Math.abs(out[2] - ref[2])) / 3;
          n++;
        }
      }
    }
    const meanErr = errSum / n;
    assert(meanErr < 2.2, `17x17x17 LUT mean error for "${key}" too high: ${meanErr.toFixed(2)}/255`);
  }
  // Custom LUT & unknown keys
  const cust = c.filterColour('lut_demo', 120, 80, 200, [0, 0, 0]);
  assert(cust[0] !== 120 || cust[1] !== 80 || cust[2] !== 200, 'custom LUT transforms colour');
  for (const unk of ['none', 'lut_missing', 'not-a-filter', '']) {
    const uOut = c.filterColour(unk, 77, 133, 211, [0, 0, 0]);
    assert.deepEqual(uOut, [77, 133, 211], 'unknown/none filter "' + unk + '" keeps pixels untouched');
  }
  console.log('PASS: 3D LUT accuracy, monochrome purity, custom LUT & unknown-key safety');
}

// ---- 2. Pairwise perceptual distinctness (CIELAB dE) ----
const PATCHES = [
  ['Black', 0, 0, 0], ['Shadow', 30, 30, 30], ['MidGray', 128, 128, 128], ['White', 250, 250, 250],
  ['FairSkin', 235, 195, 170], ['MedSkin', 198, 142, 106], ['DeepSkin', 115, 74, 52],
  ['SkyBlue', 95, 155, 225], ['Green', 72, 145, 78], ['Red', 205, 58, 62]
];
const patchOut = {};
{
  const { c } = makeEnv();
  for (const k of fe.PB_FILTER_ORDER) {
    const fn = c.filterColourFn(k);
    patchOut[k] = {};
    for (const [name, r, g, b] of PATCHES) {
      patchOut[k][name] = fn(r, g, b, [0, 0, 0]);
    }
  }
  const pairDE = (a, b) => {
    let sum = 0;
    for (const [name] of PATCHES) sum += deltaE(patchOut[a][name], patchOut[b][name]);
    return sum / PATCHES.length;
  };
  let minColorDE = Infinity, minPair = '';
  for (let i = 0; i < fe.PB_FILTER_ORDER.length; i++) {
    for (let j = i + 1; j < fe.PB_FILTER_ORDER.length; j++) {
      const a = fe.PB_FILTER_ORDER[i], b = fe.PB_FILTER_ORDER[j];
      const de = pairDE(a, b);
      const isBwNoir = (a === 'bw' && b === 'noir') || (a === 'noir' && b === 'bw');
      const threshold = isBwNoir ? 5.5 : 8.5;
      assert(de >= threshold, `Filters "${a}" and "${b}" are too similar (mean dE=${de.toFixed(2)} < ${threshold})`);
      if (!isBwNoir && de < minColorDE) { minColorDE = de; minPair = `${a} vs ${b}`; }
    }
  }
  // Critical pairs requested by the user: Film vs 70s, 70s vs Warm, Film vs Instant, Faded vs Instant
  assert(pairDE('film', 'retro') >= 15, 'Film and 70s must be strongly distinct');
  assert(pairDE('warm', 'retro') >= 10, 'Warm and 70s must be clearly distinct');
  assert(pairDE('film', 'instant') >= 11, 'Film and Instant must be clearly distinct');
  assert(pairDE('faded', 'instant') >= 9, 'Faded and Instant must be clearly distinct');
  console.log(`PASS: all 55 built-in filter pairs are perceptually distinct (closest color pair: ${minPair} @ dE=${minColorDE.toFixed(2)})`);
}

// ---- 3. Per-filter signature & skin-tone safety invariants ----
{
  const luma = (c) => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
  const chroma = (c) => Math.max(c[0], c[1], c[2]) - Math.min(c[0], c[1], c[2]);

  // K-Film: bright lifted midtones & glowing skin, clean cool shadows, airy bloom, zero grain
  assert(luma(patchOut.korean.MidGray) >= luma(patchOut.none.MidGray) + 20, 'K-Film visibly lifts midtone brightness');
  assert(luma(patchOut.korean.MedSkin) >= luma(patchOut.none.MedSkin) + 18, 'K-Film brightens skin tones cleanly');
  assert(patchOut.korean.Black[2] > patchOut.korean.Black[0], 'K-Film keeps cool clean shadows (no muddy yellow)');
  assert(fe.pbFilterFx('korean').bloom > 0 && !fe.pbFilterFx('korean').grain, 'K-Film uses airy bloom with zero grain');

  // Film (35mm): matte lifted blacks, cool emerald-olive shadow tint, creamy warm highlights, organic grain, halation, vignette, NO light leak
  assert(luma(patchOut.film.Black) >= 14 && luma(patchOut.film.Black) <= 30, 'Film lifts matte black floor');
  assert(patchOut.film.Black[1] > patchOut.film.Black[0] + 8, 'Film has cool emerald-olive shadow cast');
  assert(patchOut.film.White[0] > patchOut.film.White[2] + 12, 'Film has creamy warm highlight roll-off');
  const filmFx = fe.pbFilterFx('film');
  assert(filmFx.grain >= 14 && filmFx.vig >= 0.30 && filmFx.halation > 0 && !filmFx.leak, 'Film has grain + halation + vignette and NO light leak');

  // 70s (retro): strong golden amber cast, teal-shifted blues, olive-shifted greens, rust reds, warm shadows, fiery 70s edge light leak, safe skin tones
  assert(patchOut.retro.MidGray[0] - patchOut.retro.MidGray[2] >= 50, '70s has unmistakable warm amber midtones');
  assert(patchOut.retro.Black[0] > patchOut.retro.Black[2] + 18, '70s has warm mahogany shadow cast (opposite of Film)');
  assert(patchOut.retro.SkyBlue[1] > patchOut.retro.SkyBlue[2] + 15, '70s shifts sky blue unmistakably toward vintage teal');
  assert(patchOut.retro.Green[0] > patchOut.none.Green[0] + 30 && patchOut.retro.Green[2] < patchOut.none.Green[2] - 25, '70s shifts foliage green toward vintage olive');
  assert(patchOut.retro.MedSkin[2] >= 65 && patchOut.retro.DeepSkin[2] >= 25, '70s preserves flattering skin tone headroom');
  const retroFx = fe.pbFilterFx('retro');
  assert(retroFx.leak === '70s' && retroFx.vig >= 0.40 && retroFx.grain >= 12, '70s has distinct 70s edge light leak + deeper vignette + warm grain');

  // Instant (Polaroid): lifted cool cyan-blue shadows, creamy blush highlights, distinct instant veil (NOT 70s orange leak)
  assert(patchOut.instant.Black[2] > patchOut.instant.Black[0] + 20, 'Instant has cool cyan-blue shadow cast');
  assert(patchOut.instant.White[0] > patchOut.instant.White[1] + 4, 'Instant has creamy blush highlight cast');
  assert(fe.pbFilterFx('instant').leak === 'instant', 'Instant uses dedicated Polaroid veil, not 70s orange light leak');

  // Faded: highest matte black floor & lowest saturation among all color looks
  assert(luma(patchOut.faded.Black) >= 40, 'Faded has strong editorial matte black lift');
  assert(chroma(patchOut.faded.Red) < chroma(patchOut.film.Red) * 0.55 && chroma(patchOut.faded.Red) < chroma(patchOut.instant.Red) * 0.65, 'Faded has visibly lowest chroma among color looks');

  // Warm & Cool: clean true blacks, zero vintage artifacts, clear WB separation
  assert(luma(patchOut.warm.Black) <= 5 && !fe.pbFilterFx('warm'), 'Warm has clean true blacks and zero vintage FX');
  assert(luma(patchOut.cool.Black) <= 5 && !fe.pbFilterFx('cool'), 'Cool has clean true blacks and zero vintage FX');
  assert(patchOut.warm.MidGray[0] - patchOut.warm.MidGray[2] >= 22, 'Warm shifts cleanly warmer');
  assert(patchOut.cool.MidGray[2] - patchOut.cool.MidGray[0] >= 25, 'Cool shifts cleanly cooler');

  // Sepia: archival warm bronze across shadows, midtones & highlights
  for (const p of ['Black', 'MidGray', 'White']) {
    assert(patchOut.sepia[p][0] > patchOut.sepia[p][1] && patchOut.sepia[p][1] > patchOut.sepia[p][2], 'Sepia maintains warm bronze ramp at ' + p);
  }

  // B&W vs Noir: Noir crushes shadows dramatically and adds heavy grain + darkroom vignette
  assert(luma(patchOut.bw.Shadow) - luma(patchOut.noir.Shadow) >= 18, 'Noir crushes dark shadows much harder than B&W');
  assert(!fe.pbFilterFx('bw') && fe.pbFilterFx('noir').grain >= 22 && fe.pbFilterFx('noir').vig >= 0.50, 'Noir adds heavy grain & vignette while B&W stays clean');

  console.log('PASS: per-filter photographic signatures & skin-tone safety invariants verified');
}

// ---- 4. Performance: lookup happens per picture, never per pixel ----
{
  const W = 200, H = 150, px = W * H;
  for (const key of ['bw', 'film', 'retro', 'sepia', 'lut_demo']) {
    const { c, sb } = makeEnv();
    const cv = new MockCanvas(W, H, new Uint8ClampedArray(W * H * 4).fill(110));
    sb.filterKey = key; sb.softSkin = false;
    lookups = { isCustomLutKey: 0, customLutData: 0, customLutStrength: 0, filterExists: 0, pbBuiltinLutData: 0 };
    vm.runInContext('applyFilterToCanvas(__cv)', Object.assign(c, { __cv: cv }) && c);
    const total = Object.values(lookups).reduce((a, b) => a + b, 0);
    assert(total < 40, 'filter "' + key + '": ' + total + ' lookups for ' + px + ' pixels (must be O(1), not per pixel): ' + JSON.stringify(lookups));
  }
  // Ensure opts.filterKey override works without touching global filterKey (used by Setup swatches & Hold-to-Compare)
  {
    const { c, sb } = makeEnv();
    const cv = new MockCanvas(40, 30, new Uint8ClampedArray(40 * 30 * 4).fill(128));
    sb.filterKey = 'none';
    vm.runInContext("applyFilterToCanvas(__cv, { filterKey: 'retro', softSkin: false, noDateStamp: true })", Object.assign(c, { __cv: cv }) && c);
    assert(cv.data[0] > cv.data[2] + 30, 'opts.filterKey applies 70s grade without mutating global filterKey');
    assert.equal(sb.filterKey, 'none', 'global filterKey remains untouched');
  }
  assert(/var fk = tone\.slice\(2\), fkFn = filterColourFn\(fk\);/.test(html), 'sticker tone loop looks the filter up once');
  assert(/\{ fkFn\(p\[i \* 4\], p\[i \* 4 \+ 1\], p\[i \* 4 \+ 2\], fc\);/.test(html) && !/\{ filterColour\(fk, p\[i/.test(html), 'sticker tone loop uses cached function per pixel');
  assert(!/filterColour\(filterKey, d\[i\]/.test(html), 'applyFilterToCanvas must not call filterColour() per pixel');
  console.log('PASS: per-picture lookup budget & opts.filterKey isolation verified');
}

// ---- 5. Cross-surface parity: Setup swatches, Hold-to-Compare, WebGL live view & iOS NativeCameraBridge.swift ----
{
  assert(html.includes('function pbBuiltinLutData('), 'built booth.html includes camera/filter-engine.js');
  assert(html.includes('function refreshFilterSwatches('), 'Setup renders real filtered portrait swatches');
  assert(html.includes('id="sampleCompareBtn"') && html.includes('id="previewOrigBadge"'), 'Setup preview includes Hold-to-Compare original UI');
  assert(html.includes('function liveLutStageCss('), 'WebGL live view avoids double-applying CSS filters over 3D LUT');
  // iOS native parity checks
  const applyStart = swift.indexOf('func apply(to input: CIImage, filter: String, softSkin: Bool)');
  assert(applyStart > 0, 'iOS NativeCameraBridge apply() found');
  const applyBody = swift.slice(applyStart);
  const cubeIdx = applyBody.indexOf('runColorCube(to: img');
  const switchIdx = applyBody.indexOf('switch filter {');
  assert(cubeIdx > 0 && switchIdx > cubeIdx, 'iOS NativeCameraBridge checks pushed 3D LUT before fallback switch');
  assert(!swift.includes('case "warm", "retro":'), 'iOS NativeCameraBridge no longer merges Warm and 70s');
  assert(!swift.includes('case "faded", "instant":'), 'iOS NativeCameraBridge no longer merges Faded and Instant');
  assert(swift.includes('func runLightLeak70s(') && swift.includes('func runInstantVeil('), 'iOS NativeCameraBridge renders distinct 70s and Instant optical FX');
  console.log('PASS: cross-surface parity across web, Setup swatches, compare UI & iOS NativeCameraBridge.swift');
}

console.log('OK: all 11 calibrated filters are distinct, accurate, fast, and synced across surfaces');
