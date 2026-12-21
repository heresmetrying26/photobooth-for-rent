// ---- Video guestbook picture settings: brightness, contrast, colour, warmth, sharpness ----
// The settings are the guestbook's own: photos are not touched. They are turned into one colour table (a 33-point 3D LUT) together with the
// chosen look, so every way of recording gives the same colours: the canvas (website, laptop webcam, Android), the iPad / iPhone app
// (pushed with setCustomLut) and the DSLR movie (ffmpeg lut3d). Correction first, look after it, as if the camera itself were brighter.
// This file is pasted into the middle of the booth script: `var` and function declarations on purpose (see protected/src/bridge).
var GB_PIC_KEYS = ['bright', 'contrast', 'color', 'warm', 'sharp'];
var GB_PIC_N = 33;
var _gbPicCache = { sig: '', lut: null };

function gbCleanPic(p) {
  p = p && typeof p === 'object' ? p : {};
  var out = {};
  GB_PIC_KEYS.forEach(function (k) {
    var v = Math.round(Number(p[k]) || 0);
    out[k] = Math.max(k === 'sharp' ? 0 : -50, Math.min(50, v));
  });
  return out;
}
function gbPicColourOn(p) { return !!(p && (p.bright || p.contrast || p.color || p.warm)); }
function gbPicOn(p) { return !!(gbPicColourOn(p) || (p && p.sharp)); }
// 0 .. 0.9 for the shader (edge boost) from the 0 .. 50 slider
function gbPicSharp(p) { return p && p.sharp ? p.sharp / 50 * 0.9 : 0; }

function gbClamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
// One colour through the four sliders. Brightness bends the mid-tones (gamma), so faces lift without white shirts burning out.
function gbPicPixel(p, c) {
  var r = c[0], g = c[1], b = c[2], w = p.warm / 50;
  if (w) { r = gbClamp01(r * (1 + 0.16 * w)); g = gbClamp01(g * (1 + 0.02 * w)); b = gbClamp01(b * (1 - 0.20 * w)); }
  if (p.bright) { var gm = Math.pow(2, -p.bright / 50 * 0.9); r = Math.pow(r, gm); g = Math.pow(g, gm); b = Math.pow(b, gm); }
  if (p.contrast) { var k = 1 + p.contrast / 50 * 0.45; r = gbClamp01((r - .5) * k + .5); g = gbClamp01((g - .5) * k + .5); b = gbClamp01((b - .5) * k + .5); }
  if (p.color) {
    var s = 1 + p.color / 50 * (p.color > 0 ? 0.7 : 1), y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    r = gbClamp01(y + (r - y) * s); g = gbClamp01(y + (g - y) * s); b = gbClamp01(y + (b - y) * s);
  }
  c[0] = r; c[1] = g; c[2] = b;
  return c;
}

// The looks are CSS filters. The same maths here (Filter Effects spec), so a look can go into the table with the picture settings.
function gbCssSteps(css) {
  var steps = [], re = /([a-z-]+)\(\s*(-?[\d.]+)(deg|%)?\s*\)/gi, m;
  while ((m = re.exec(String(css || '')))) {
    var n = m[1].toLowerCase(), v = Number(m[2]); if (m[3] === '%') v /= 100;
    if (n === 'brightness' || n === 'contrast') { steps.push({ k: v, o: n === 'contrast' ? 0.5 - 0.5 * v : 0 }); continue; }
    var M = null;
    if (n === 'saturate') M = [.213 + .787 * v, .715 - .715 * v, .072 - .072 * v, .213 - .213 * v, .715 + .285 * v, .072 - .072 * v, .213 - .213 * v, .715 - .715 * v, .072 + .928 * v];
    else if (n === 'grayscale') { var q = 1 - Math.min(1, v); M = [.2126 + .7874 * q, .7152 - .7152 * q, .0722 - .0722 * q, .2126 - .2126 * q, .7152 + .2848 * q, .0722 - .0722 * q, .2126 - .2126 * q, .7152 - .7152 * q, .0722 + .9278 * q]; }
    else if (n === 'sepia') { var z = 1 - Math.min(1, v); M = [.393 + .607 * z, .769 - .769 * z, .189 - .189 * z, .349 - .349 * z, .686 + .314 * z, .168 - .168 * z, .272 - .272 * z, .534 - .534 * z, .131 + .869 * z]; }
    else if (n === 'hue-rotate') {
      var a = v * Math.PI / 180, C = Math.cos(a), S = Math.sin(a);
      M = [.213 + C * .787 - S * .213, .715 - C * .715 - S * .715, .072 - C * .072 + S * .928, .213 - C * .213 + S * .143, .715 + C * .285 + S * .140, .072 - C * .072 - S * .283, .213 - C * .213 - S * .787, .715 - C * .715 + S * .715, .072 + C * .928 + S * .072];
    }
    if (M) steps.push({ m: M });
  }
  return steps;
}
function gbCssPixel(steps, c) {
  for (var i = 0; i < steps.length; i++) {
    var s = steps[i], r = c[0], g = c[1], b = c[2];
    if (s.m) { var M = s.m; c[0] = gbClamp01(M[0] * r + M[1] * g + M[2] * b); c[1] = gbClamp01(M[3] * r + M[4] * g + M[5] * b); c[2] = gbClamp01(M[6] * r + M[7] * g + M[8] * b); }
    else { c[0] = gbClamp01(r * s.k + s.o); c[1] = gbClamp01(g * s.k + s.o); c[2] = gbClamp01(b * s.k + s.o); }
  }
  return c;
}
// look: { css, lut: { data: { bytes, size }, strength, keySig } | null }. Returns { data: { bytes, size }, keySig } (same shape as activeFilterLut).
function gbPicLut(p, look) {
  look = look || {};
  var lut = look.lut || null;
  var sig = 'gb|' + [p.bright, p.contrast, p.color, p.warm].join(',') + '|' + (look.css || '') + '|' + (lut ? lut.keySig + '@' + lut.strength : '');
  if (_gbPicCache.sig === sig) return _gbPicCache.lut;
  var N = GB_PIC_N, bytes = new Uint8Array(N * N * N * 3), steps = gbCssSteps(look.css), c = [0, 0, 0], o = [0, 0, 0], i = 0;
  for (var b = 0; b < N; b++) for (var g = 0; g < N; g++) for (var r = 0; r < N; r++) {
    c[0] = r / (N - 1); c[1] = g / (N - 1); c[2] = b / (N - 1);
    gbPicPixel(p, c);
    if (steps.length) gbCssPixel(steps, c);
    if (lut && lut.data) { lutSampleCpu(lut.data.bytes, lut.data.size, c[0] * 255, c[1] * 255, c[2] * 255, lut.strength, o); c[0] = o[0] / 255; c[1] = o[1] / 255; c[2] = o[2] / 255; }
    bytes[i++] = Math.round(gbClamp01(c[0]) * 255); bytes[i++] = Math.round(gbClamp01(c[1]) * 255); bytes[i++] = Math.round(gbClamp01(c[2]) * 255);
  }
  var rgba = new Uint8Array(N * N * N * 4), q = 0;
  for (var b2 = 0; b2 < N; b2++) for (var g2 = 0; g2 < N; g2++) for (var r2 = 0; r2 < N; r2++) {
    var dst = (g2 * N * N + b2 * N + r2) * 4;
    rgba[dst] = bytes[q++]; rgba[dst + 1] = bytes[q++]; rgba[dst + 2] = bytes[q++]; rgba[dst + 3] = 255;
  }
  _gbPicCache = { sig: sig, lut: { data: { bytes: bytes, size: N, width: N * N, height: N, rgba: rgba }, strength: 1, keySig: sig } };
  return _gbPicCache.lut;
}
// Only when the graphics card cannot be used: near enough with the browser's own filters.
function gbPicCss(p) {
  var s = '';
  if (p.bright) s += ' brightness(' + (1 + p.bright / 50 * 0.35).toFixed(3) + ')';
  if (p.contrast) s += ' contrast(' + (1 + p.contrast / 50 * 0.45).toFixed(3) + ')';
  if (p.color) s += ' saturate(' + (1 + p.color / 50 * (p.color > 0 ? 0.7 : 1)).toFixed(3) + ')';
  if (p.warm > 0) s += ' sepia(' + (p.warm / 50 * 0.25).toFixed(3) + ')';
  return s.trim();
}
