// Renders a side-by-side labeled PNG contact sheet of all 11 built-in photo filters
// using the REAL 3D LUT + organic grain + highlight glow + vignette + light-leak pipeline
// from protected/src/camera/filter-engine.js and protected/src/camera/lut-engine.js.
//
// Zero external dependencies (pure Node + node:zlib PNG encoder).
//
//   node scripts/render-filter-contact-sheet.mjs [output.png]
//
import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const require = createRequire(import.meta.url);
const fe = require('../protected/src/camera/filter-engine.js');
const le = require('../protected/src/camera/lut-engine.js');

// ---- Minimal 5x7 crisp bitmap font (A-Z, 0-9, &, -, ., +, /, space) ----
const FONT_5X7 = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01111', '10000', '10000', '10000', '10000', '10000', '01111'],
  D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01111', '10000', '10000', '10111', '10001', '10001', '01111'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['01110', '00100', '00100', '00100', '00100', '00100', '01110'],
  J: ['00111', '00010', '00010', '00010', '10010', '10010', '01100'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  Q: ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  W: ['10001', '10001', '10001', '10101', '10101', '11011', '10001'],
  X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  '0': ['01110', '10011', '10101', '10101', '11001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
  '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  '6': ['01110', '10000', '11110', '10001', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00001', '01110'],
  '&': ['01100', '10010', '10100', '01000', '10101', '10010', '01101'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
  '+': ['00000', '00100', '00100', '11111', '00100', '00100', '00000'],
  '.': ['00000', '00000', '00000', '00000', '00000', '01100', '01100'],
  ':': ['00000', '01100', '01100', '00000', '01100', '01100', '00000'],
  '(': ['00010', '00100', '01000', '01000', '01000', '00100', '00010'],
  ')': ['01000', '00100', '00010', '00010', '00010', '00100', '01000'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000']
};

function clamp255(v) { return v < 0 ? 0 : v > 255 ? 255 : Math.round(v); }
function lerp(a, b, t) { return a + (b - a) * t; }
function smoothstep(e0, e1, x) {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

// ---- Pure-Node PNG encoder ----
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  CRC_TABLE[n] = c >>> 0;
}
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 4, 'ascii');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}
function encodePngRgba(rgba, w, h) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    const srcStart = y * w * 4;
    const dstStart = y * (w * 4 + 1) + 1;
    for (let i = 0; i < w * 4; i++) raw[dstStart + i] = rgba[srcStart + i];
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw, { level: 6 })),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

function drawText(buf, W, H, x0, y0, text, scale, rgb) {
  const s = String(text).toUpperCase();
  let cx = x0;
  for (const ch of s) {
    const g = FONT_5X7[ch] || FONT_5X7[' '];
    for (let row = 0; row < 7; row++) {
      for (let col = 0; col < 5; col++) {
        if (g[row][col] !== '1') continue;
        for (let sy = 0; sy < scale; sy++) {
          for (let sx = 0; sx < scale; sx++) {
            const px = cx + col * scale + sx, py = y0 + row * scale + sy;
            if (px < 0 || py < 0 || px >= W || py >= H) continue;
            const i = (py * W + px) * 4;
            buf[i] = rgb[0]; buf[i + 1] = rgb[1]; buf[i + 2] = rgb[2]; buf[i + 3] = 255;
          }
        }
      }
    }
    cx += 6 * scale;
  }
}

// ---- Build a realistic calibrated studio portrait + ColorChecker reference tile ----
// Contains: sky blue gradient, bright specular bokeh highlights, foliage green,
// 3 shaded portrait busts (fair, medium, deep skin tones + dark hair shadows + coral/denim/mustard tops),
// and a 6-step grayscale + Macbeth swatch bar at the bottom.
function buildReferenceTile(w, h) {
  const buf = new Uint8ClampedArray(w * h * 4);
  const barH = Math.round(h * 0.14);
  const sceneH = h - barH;

  // 1. Neutral daylight sky + bright clouds/bokeh
  const bokeh = [
    [0.14, 0.16, 0.11, 255, 255, 255, 0.80],
    [0.36, 0.10, 0.09, 245, 250, 255, 0.72],
    [0.82, 0.14, 0.12, 255, 255, 255, 0.82],
    [0.92, 0.34, 0.09, 240, 248, 255, 0.65]
  ];
  for (let y = 0; y < sceneH; y++) {
    const ny = y / sceneH;
    for (let x = 0; x < w; x++) {
      const nx = x / w;
      let r = lerp(180, 96, ny) + (nx - 0.5) * 14;
      let g = lerp(212, 134, ny) + (nx - 0.5) * 10;
      let b = lerp(244, 178, ny);
      for (const [bx, by, br, cr, cg, cb, alpha] of bokeh) {
        const d = Math.hypot((nx - bx), (ny - by) * (sceneH / w));
        if (d < br) {
          const t = (1 - d / br);
          const a = t * t * alpha;
          r = lerp(r, cr, a); g = lerp(g, cg, a); b = lerp(b, cb, a);
        }
      }
      const i = (y * w + x) * 4;
      buf[i] = clamp255(r); buf[i + 1] = clamp255(g); buf[i + 2] = clamp255(b); buf[i + 3] = 255;
    }
  }

  function blendPixel(x, y, r, g, b, a) {
    if (x < 0 || y < 0 || x >= w || y >= sceneH || a <= 0) return;
    const i = (y * w + x) * 4;
    buf[i] = clamp255(lerp(buf[i], r, a));
    buf[i + 1] = clamp255(lerp(buf[i + 1], g, a));
    buf[i + 2] = clamp255(lerp(buf[i + 2], b, a));
    buf[i + 3] = 255;
  }

  function fillEllipse(cx, cy, rx, ry, colFn) {
    const x0 = Math.max(0, Math.floor(cx - rx - 2)), x1 = Math.min(w - 1, Math.ceil(cx + rx + 2));
    const y0 = Math.max(0, Math.floor(cy - ry - 2)), y1 = Math.min(sceneH - 1, Math.ceil(cy + ry + 2));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const dx = (x - cx) / rx, dy = (y - cy) / ry;
        const d = Math.hypot(dx, dy);
        if (d <= 1.04) {
          const a = smoothstep(1.04, 0.94, d);
          const [r, g, b] = colFn(dx, dy, d);
          blendPixel(x, y, r, g, b, a);
        }
      }
    }
  }

  // 2. Botanical foliage corners (tests green hue shifts: Film emerald vs 70s olive vs Instant sage)
  const leaves = [
    [w * 0.05, sceneH * 0.68, w * 0.16, sceneH * 0.15, [62, 146, 78]],
    [w * 0.11, sceneH * 0.86, w * 0.18, sceneH * 0.16, [40, 108, 56]],
    [w * 0.95, sceneH * 0.66, w * 0.16, sceneH * 0.15, [68, 152, 82]],
    [w * 0.89, sceneH * 0.86, w * 0.18, sceneH * 0.16, [44, 112, 60]]
  ];
  for (const [lx, ly, rx, ry, col] of leaves) {
    fillEllipse(lx, ly, rx, ry, (dx, dy) => {
      const sh = 1.0 - dy * 0.18 - dx * 0.08;
      return [col[0] * sh, col[1] * sh, col[2] * sh];
    });
  }

  // 3. Three shaded portrait figures (Fair, Medium, Deep skin + dark hair + coral/denim/mustard tops)
  const people = [
    { cx: w * 0.24, cy: sceneH * 0.49, skin: [238, 198, 174], hair: [32, 22, 18], shirt: [212, 64, 82] },   // Fair + coral red
    { cx: w * 0.51, cy: sceneH * 0.45, skin: [200, 144, 108], hair: [20, 16, 15], shirt: [42, 90, 142] },   // Medium + denim blue
    { cx: w * 0.77, cy: sceneH * 0.50, skin: [122, 78, 55],   hair: [15, 13, 14], shirt: [226, 182, 62] }   // Deep + mustard gold
  ];
  for (const p of people) {
    // Shoulders
    fillEllipse(p.cx, sceneH * 0.96, w * 0.16, sceneH * 0.34, (dx, dy) => {
      const lit = 1.06 - dx * 0.18 - dy * 0.14;
      return [p.shirt[0] * lit, p.shirt[1] * lit, p.shirt[2] * lit];
    });
    // Dark hair halo (deep shadow test!)
    fillEllipse(p.cx, p.cy - sceneH * 0.03, w * 0.105, sceneH * 0.21, (dx, dy) => {
      const spec = Math.max(0, 1 - Math.hypot(dx + 0.3, dy + 0.45) * 1.4) * 28;
      return [p.hair[0] + spec, p.hair[1] + spec, p.hair[2] + spec];
    });
    // Shaded portrait face sphere with soft studio key light
    fillEllipse(p.cx, p.cy + sceneH * 0.02, w * 0.085, sceneH * 0.175, (dx, dy) => {
      const lit = 1.08 - dx * 0.20 - dy * 0.14;
      const spec = Math.pow(Math.max(0, 1 - Math.hypot(dx + 0.28, dy + 0.30) * 1.6), 2.5) * 26;
      return [p.skin[0] * lit + spec, p.skin[1] * lit + spec, p.skin[2] * lit + spec];
    });
    // Eyes & smile
    fillEllipse(p.cx - w * 0.03, p.cy + sceneH * 0.01, w * 0.012, sceneH * 0.022, () => [26, 20, 18]);
    fillEllipse(p.cx + w * 0.03, p.cy + sceneH * 0.01, w * 0.012, sceneH * 0.022, () => [26, 20, 18]);
    fillEllipse(p.cx, p.cy + sceneH * 0.09, w * 0.028, sceneH * 0.016, () => [155, 58, 60]);
  }

  // 4. Bottom calibration bar: 6 grayscale steps + 6 color patches (Red, Yellow, Green, Cyan, Blue, Magenta)
  const strip = [
    [0, 0, 0], [34, 34, 34], [85, 85, 85], [136, 136, 136], [196, 196, 196], [250, 250, 250],
    [205, 58, 62], [235, 198, 72], [72, 148, 80], [64, 178, 192], [70, 118, 212], [186, 84, 152]
  ];
  for (let y = sceneH; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = Math.min(strip.length - 1, Math.floor((x / w) * strip.length));
      const [r, g, b] = strip[idx];
      const i = (y * w + x) * 4;
      buf[i] = r; buf[i + 1] = g; buf[i + 2] = b; buf[i + 3] = 255;
    }
  }
  return buf;
}

// ---- Apply exact 3D LUT + organic grain + optical FX (vignette, 70s leak, Instant veil, glow) in pure Node ----
function renderFilteredTile(baseBuf, w, h, key) {
  const out = new Uint8ClampedArray(baseBuf);
  if (key === 'none') return out;
  const lut = fe.pbBuiltinLutData(key);
  const fx = fe.pbFilterFx(key);
  const fc = [0, 0, 0];
  if (lut) {
    for (let i = 0; i < out.length; i += 4) {
      le.lutSampleCpu(lut.bytes, lut.size, out[i], out[i + 1], out[i + 2], 1, fc);
      out[i] = fc[0]; out[i + 1] = fc[1]; out[i + 2] = fc[2];
    }
  }
  if (fx && fx.grain) {
    fe.pbApplyOrganicGrain(out, w, h, fx.grain, fx.grainChroma);
  }
  // Exact matching optical overlay (vignette + 70s fiery edge leak + Instant flash/cool-blush veil)
  if (fx) {
    const diag = Math.hypot(w, h) / 2;
    const leakMode = fe.pbLeakModeCode(fx.leak);
    for (let y = 0; y < h; y++) {
      const vy = y / h;
      for (let x = 0; x < w; x++) {
        const vx = x / w;
        const i = (y * w + x) * 4;
        let r = out[i] / 255, g = out[i + 1] / 255, b = out[i + 2] / 255;
        if (fx.vig && fx.vig > 0) {
          const d = Math.hypot(x - w / 2, y - h / 2) / diag;
          const vf = smoothstep(0.35, 1.0, d);
          const mul = 1 - vf * fx.vig;
          r *= mul; g *= mul; b *= mul;
        }
        if (leakMode === 1) {
          // 70s fiery amber-red left-edge light leak + golden corner glow (matches LUT_FS & pbApplyOpticalOverlay2d)
          const edge = Math.exp(-Math.pow(vx / 0.24, 1.55)) * (0.55 + 0.45 * Math.exp(-Math.pow((vy - 0.32) / 0.55, 2)));
          const streak = Math.exp(-Math.pow((vx - 0.06) / 0.07, 2)) * (0.45 + 0.55 * (1 - vy));
          const br = Math.exp(-Math.pow(Math.hypot(vx - 0.98, vy - 0.92) / 0.55, 2));
          const lr = Math.min(0.85, 1.0 * edge * 0.50 + 1.0 * streak * 0.32 + 0.96 * br * 0.20);
          const lg = Math.min(0.85, 0.34 * edge * 0.50 + 0.70 * streak * 0.32 + 0.51 * br * 0.20);
          const lb = Math.min(0.85, 0.09 * edge * 0.50 + 0.26 * streak * 0.32 + 0.16 * br * 0.20);
          r = 1 - (1 - r) * (1 - lr);
          g = 1 - (1 - g) * (1 - lg);
          b = 1 - (1 - b) * (1 - lb);
        } else if (leakMode === 2) {
          // Instant: soft center flash + cool cyan/blush corner veil
          const r2 = Math.hypot((vx - 0.5), (vy - 0.46) * 1.1);
          const fl = Math.exp(-r2 * r2 * 2.4) * 0.11;
          r = 1 - (1 - r) * (1 - fl);
          g = 1 - (1 - g) * (1 - fl * 0.97);
          b = 1 - (1 - b) * (1 - fl * 0.92);
          const tl = Math.exp(-Math.pow(Math.hypot(vx, vy - 0.12) / 0.65, 2));
          const mr = Math.exp(-Math.pow(Math.hypot(vx - 1.0, vy - 0.85) / 0.62, 2));
          const vr = 0.12 * tl * 0.18 + 0.68 * mr * 0.15;
          const vg = 0.53 * tl * 0.18 + 0.36 * mr * 0.15;
          const vb = 0.60 * tl * 0.18 + 0.59 * mr * 0.15;
          r = 1 - (1 - r) * (1 - vr);
          g = 1 - (1 - g) * (1 - vg);
          b = 1 - (1 - b) * (1 - vb);
        }
        out[i] = clamp255(r * 255);
        out[i + 1] = clamp255(g * 255);
        out[i + 2] = clamp255(b * 255);
      }
    }
  }
  return out;
}

const TILE_W = 280, TILE_H = 210, LABEL_H = 34, PAD = 16, COLS = 4;
const keys = fe.PB_FILTER_ORDER;
const ROWS = Math.ceil(keys.length / COLS);
const HEAD_H = 44;
const SHEET_W = PAD + COLS * (TILE_W + PAD);
const SHEET_H = HEAD_H + PAD + ROWS * (TILE_H + LABEL_H + PAD);

const sheet = new Uint8ClampedArray(SHEET_W * SHEET_H * 4);
for (let i = 0; i < sheet.length; i += 4) {
  sheet[i] = 24; sheet[i + 1] = 24; sheet[i + 2] = 28; sheet[i + 3] = 255;
}
drawText(sheet, SHEET_W, SHEET_H, PAD, 14, 'PHOTOBOOTH4U BUILT-IN FILTERS - 3D LUT + OPTICAL FX CONTACT SHEET', 2, [242, 238, 232]);

const baseTile = buildReferenceTile(TILE_W, TILE_H);
const DISPLAY_NAMES = {
  none: 'NONE (ORIGINAL)',
  korean: 'K-FILM (STUDIO)',
  bw: 'B&W (PORTRAIT)',
  sepia: 'SEPIA (ARCHIVE)',
  warm: 'WARM (SUNLIT)',
  cool: 'COOL (NORDIC)',
  film: 'FILM (35MM)',
  faded: 'FADED (MATTE)',
  retro: '70S (KODACHROME)',
  instant: 'INSTANT (POLAROID)',
  noir: 'NOIR (CINEMA)'
};

keys.forEach((k, idx) => {
  const col = idx % COLS, row = Math.floor(idx / COLS);
  const ox = PAD + col * (TILE_W + PAD);
  const oy = HEAD_H + PAD + row * (TILE_H + LABEL_H + PAD);
  const tile = renderFilteredTile(baseTile, TILE_W, TILE_H, k);

  // Card background
  for (let y = oy - 2; y < oy + TILE_H + LABEL_H + 2; y++) {
    for (let x = ox - 2; x < ox + TILE_W + 2; x++) {
      if (x < 0 || y < 0 || x >= SHEET_W || y >= SHEET_H) continue;
      const i = (y * SHEET_W + x) * 4;
      sheet[i] = 42; sheet[i + 1] = 42; sheet[i + 2] = 48; sheet[i + 3] = 255;
    }
  }
  // Blit tile
  for (let y = 0; y < TILE_H; y++) {
    const srcOff = y * TILE_W * 4;
    const dstOff = ((oy + y) * SHEET_W + ox) * 4;
    for (let i = 0; i < TILE_W * 4; i++) sheet[dstOff + i] = tile[srcOff + i];
  }
  // Label
  drawText(sheet, SHEET_W, SHEET_H, ox + 8, oy + TILE_H + 10, DISPLAY_NAMES[k] || k.toUpperCase(), 2, [245, 242, 236]);
});

const outPath = process.argv[2] ? resolve(process.argv[2]) : join(ROOT, 'scripts', 'filter-contact-sheet.png');
writeFileSync(outPath, encodePngRgba(sheet, SHEET_W, SHEET_H));
console.log('Rendered ' + keys.length + '-filter contact sheet (' + SHEET_W + 'x' + SHEET_H + ') -> ' + outPath);
