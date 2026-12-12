      // ---- Photographer Desk develop engine (Lightroom-style edits on the GPU) ----
      // pbDevRef  : the edit maths in plain JS. The CPU path (deskApplyGlobal) and the Node tests use it; the shader below is
      //             the same maths line for line, so the GPU preview and the CPU result match (within rounding).
      // pbDevelop : runs those edits as one WebGL pass (works on WebGL1 and 2). No-lag rules:
      //   - it does nothing until the Desk editor opens it (pbDevelop.open) and gives its GPU context back on close, so the
      //     guest booth, live view, capture and printing never share the GPU with it;
      //   - software GL (SwiftShader, llvmpipe), no highp, a lost context, an error or a slow first frame switch it off for the
      //     rest of the session and the existing CPU code takes over;
      //   - photos larger than the GPU allows also use the CPU code.
      // Order per pixel: white balance (tmp/tnt) -> tone (b exposure, sh, hi, wh whites, bk blacks, c contrast) ->
      // clarity (cla) / dehaze (dhz) -> colour mixer (m?h / m?s / m?l) -> saturation (s) -> vibrance (vib) -> warmth (w) ->
      // vignette (vig) -> sharpen (sp) -> grain (grn). Noise reduction and skin stay on the CPU (cached by the editor), so a
      // slider drag only reruns this pass. Clarity / dehaze read a small blurred brightness map of the photo (buildMap),
      // made once by the same JS for both paths.
      // Keys used here must stay <= 4 lowercase letters (desktop/lib/photos.mjs) and be listed in EDIT_ADJ_RANGES in
      // netlify/lib/profiles-merge.mjs, or My presets sync drops them.
      var pbDevRef = (function () {
        // Colour mixer bands, like Lightroom: red, orange, yellow, green, aqua, blue, purple, magenta (hue centres in degrees).
        var MIX = ['r', 'o', 'y', 'g', 'a', 'b', 'p', 'm'];
        var MIX_NAMES = ['Red', 'Orange', 'Yellow', 'Green', 'Aqua', 'Blue', 'Purple', 'Magenta'];
        var CEN = [0, 30, 60, 120, 180, 240, 270, 300];
        var SPL = [60, 30, 30, 60, 60, 60, 30, 30], SPR = [30, 30, 60, 60, 60, 30, 30, 60];   // gap to the band before / after
        var MAP_SIDE = 160;   // long side of the clarity / dehaze brightness map
        function n100(a, k) { return (Number(a[k]) || 0) / 100; }
        function prep(a) {
          a = a || {};
          var b = Number(a.b) || 0, tmp = n100(a, 'tmp'), tnt = n100(a, 'tnt');
          var gr = 1 + 0.28 * tmp + 0.12 * tnt, gg = 1 - 0.30 * tnt, gb = 1 - 0.28 * tmp + 0.12 * tnt;
          var L = 0.2126 * gr + 0.7152 * gg + 0.0722 * gb;   // keep brightness: only the colour moves
          var mh = [], ms = [], ml = [], mixOn = false;
          for (var i = 0; i < 8; i++) {
            mh[i] = n100(a, 'm' + MIX[i] + 'h'); ms[i] = n100(a, 'm' + MIX[i] + 's'); ml[i] = n100(a, 'm' + MIX[i] + 'l');
            if (mh[i] || ms[i] || ml[i]) mixOn = true;
          }
          var P = {
            hasExp: !!b, g: b ? Math.pow(2, (b / 32) * 1.15) : 1,
            sh: n100(a, 'sh'), hi: n100(a, 'hi'), wh: n100(a, 'wh'), bk: n100(a, 'bk'),
            cf: 1 + n100(a, 'c'),
            sf: 1 + n100(a, 's'), vib: n100(a, 'vib'),
            wo: (Number(a.w) || 0) * 0.4,                    // 0..255 units, as before
            hasWb: !!(tmp || tnt), wb: [gr / L, gg / L, gb / L],
            cla: n100(a, 'cla'), dhz: n100(a, 'dhz'), vig: n100(a, 'vig'), grn: Math.max(0, n100(a, 'grn')),
            mixOn: mixOn, mh: mh, ms: ms, ml: ml,
            sp: Number(a.sp) > 0 ? Math.min(1, a.sp / 100) * 1.15 : 0
          };
          P.needMap = !!(P.cla || P.dhz);
          return P;
        }
        // One channel, 0..1 in, 0..1 out. The first part is the Desk's original curve (unchanged for old presets).
        function tone(t, P) {
          if (P.hasExp) t = (t * P.g) / (1 + t * (P.g - 1));
          if (P.sh) t += P.sh * 0.48 * Math.pow(Math.max(0, 1 - t), 2.2) * (1 - Math.exp(-t * 14));
          if (P.hi) t += P.hi * 0.30 * (t * t) * (1 - t * 0.15);
          if (P.wh) t += P.wh * 0.30 * t * t * t;                          // Whites: moves the top end
          if (P.bk) t += P.bk * 0.20 * Math.pow(Math.max(0, 1 - t), 3);    // Blacks: moves the bottom end
          if (t < 0) t = 0; else if (t > 1) t = 1;
          if (P.cf !== 1) t = (t - 0.5) * P.cf + 0.5;
          return t < 0 ? 0 : (t > 1 ? 1 : t);
        }
        function toneFast(t, P) {                                            // table version for the CPU loop (error < 1e-5)
          if (!P.lut) { P.lut = new Float32Array(4097); for (var i = 0; i <= 4096; i++) P.lut[i] = tone(i / 4096, P); }
          var f = t * 4096, i0 = f | 0; if (i0 >= 4096) return P.lut[4096]; if (i0 < 0) return P.lut[0];
          return P.lut[i0] + (P.lut[i0 + 1] - P.lut[i0]) * (f - i0);
        }
        function wb(v, gain) {                                             // v 0..255 -> 0..255
          var l = Math.pow(Math.max(0, v / 255), 2.2) * gain;
          return Math.pow(l > 1 ? 1 : l, 1 / 2.2) * 255;
        }
        // Saturation, vibrance, warmth on 0..255 floats (after tone). Vibrance lifts dull colours most, leaves strong ones.
        function color(r, g, b, P, out) {
          var y;
          if (P.sf !== 1) { y = 0.299 * r + 0.587 * g + 0.114 * b; r = y + (r - y) * P.sf; g = y + (g - y) * P.sf; b = y + (b - y) * P.sf; }
          if (P.vib) {
            var mx = Math.max(r, g, b), mn = Math.min(r, g, b), st = mx > 0 ? (mx - mn) / mx : 0;
            var f = P.vib > 0 ? 1 + P.vib * (1 - (st > 1 ? 1 : st)) : 1 + P.vib;
            y = 0.299 * r + 0.587 * g + 0.114 * b; r = y + (r - y) * f; g = y + (g - y) * f; b = y + (b - y) * f;
          }
          if (P.wo) { r += P.wo; b -= P.wo; }
          out[0] = r; out[1] = g; out[2] = b; return out;
        }
        // Whole point pass for one pixel (0..255) without the map / position steps, for tests and the old-slider CPU path.
        function pixel(r, g, b, P, out) {
          out = out || [0, 0, 0];
          if (P.hasWb) { r = wb(r, P.wb[0]); g = wb(g, P.wb[1]); b = wb(b, P.wb[2]); }
          r = tone(r / 255, P) * 255; g = tone(g / 255, P) * 255; b = tone(b / 255, P) * 255;
          color(r, g, b, P, out);
          for (var i = 0; i < 3; i++) out[i] = out[i] < 0 ? 0 : (out[i] > 255 ? 255 : out[i]);
          return out;
        }
        function cl(v) { return v < 0 ? 0 : (v > 1 ? 1 : v); }
        function smooth(a, b, x) { var t = cl((x - a) / (b - a)); return t * t * (3 - 2 * t); }
        // Colour mixer on 0..1 rgb (in place). Greys are left alone; each hue is a blend of its two nearest bands.
        var HSL = [0, 0, 0];
        function mixer(c, P) {
          var r = c[0], g = c[1], b = c[2], mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn, h = 0, s = 0;
          if (d <= 1e-6) return;
          s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
          h = (mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4) * 60;
          var dh = 0, ds = 0, dl = 0;
          for (var i = 0; i < 8; i++) {
            var e = h - CEN[i]; e = e - 360 * Math.floor((e + 180) / 360);
            var w = e < 0 ? 1 + e / SPL[i] : 1 - e / SPR[i];
            if (w > 0) { dh += w * P.mh[i]; ds += w * P.ms[i]; dl += w * P.ml[i]; }
          }
          var sw = Math.min(1, s * 4);
          h += dh * 30 * sw;
          s = cl(s * (1 + ds * sw));
          l = cl(l + dl * 0.3 * sw * Math.min(1, 4 * l * (1 - l)));
          hsl2rgb(h, s, l, c);
        }
        function hue2rgb(p, q, t) { t -= Math.floor(t); return t < 1 / 6 ? p + (q - p) * 6 * t : t < 0.5 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p; }
        function hsl2rgb(h, s, l, c) {
          h = h / 360;
          var q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
          c[0] = hue2rgb(p, q, h + 1 / 3); c[1] = hue2rgb(p, q, h); c[2] = hue2rgb(p, q, h - 1 / 3);
        }
        // Blurred brightness map (MAP_SIDE px long side, 8-bit) of canvas c: clarity and dehaze compare each pixel with it.
        function buildMap(c) {
          var w = c.width, h = c.height, k = Math.min(1, MAP_SIDE / Math.max(w, h));
          var mw = Math.max(2, Math.round(w * k)), mh = Math.max(2, Math.round(h * k));
          var t = document.createElement('canvas'); t.width = mw; t.height = mh;
          var x = t.getContext('2d', { willReadFrequently: true }); x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
          x.drawImage(c, 0, 0, mw, mh);
          var px = x.getImageData(0, 0, mw, mh).data; t.width = 0;
          var a = new Float32Array(mw * mh), bb = new Float32Array(mw * mh), i;
          for (i = 0; i < mw * mh; i++) a[i] = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2];
          boxBlur(a, bb, mw, mh, 3); boxBlur(bb, a, mw, mh, 3);
          var out = new Uint8Array(mw * mh);
          for (i = 0; i < mw * mh; i++) out[i] = Math.round(a[i]);
          return { w: mw, h: mh, data: out };
        }
        function boxBlur(src, dst, w, h, r) {                           // separable box blur, edges clamped
          var tmp = new Float32Array(w * h), x, y, k, s, n = 2 * r + 1;
          for (y = 0; y < h; y++) for (x = 0; x < w; x++) { s = 0; for (k = -r; k <= r; k++) s += src[y * w + Math.min(w - 1, Math.max(0, x + k))]; tmp[y * w + x] = s / n; }
          for (y = 0; y < h; y++) for (x = 0; x < w; x++) { s = 0; for (k = -r; k <= r; k++) s += tmp[Math.min(h - 1, Math.max(0, y + k)) * w + x]; dst[y * w + x] = s / n; }
        }
        // Bilinear read of the map at u, v (0..1, top-left origin), like the GPU's LINEAR filter. Returns 0..1.
        function sampleMap(m, u, v) {
          var fx = u * m.w - 0.5, fy = v * m.h - 0.5;
          if (fx < 0) fx = 0; else if (fx > m.w - 1) fx = m.w - 1;
          if (fy < 0) fy = 0; else if (fy > m.h - 1) fy = m.h - 1;
          var x0 = fx | 0, y0 = fy | 0, x1 = x0 + 1 < m.w ? x0 + 1 : x0, y1 = y0 + 1 < m.h ? y0 + 1 : y0, tx = fx - x0, ty = fy - y0, d = m.data;
          var top = d[y0 * m.w + x0] + (d[y0 * m.w + x1] - d[y0 * m.w + x0]) * tx, bot = d[y1 * m.w + x0] + (d[y1 * m.w + x1] - d[y1 * m.w + x0]) * tx;
          return (top + (bot - top) * ty) / 255;
        }
        // Full pass for one pixel (0..255 in / out, clamped) at u, v with the map: what the shader's dev() does.
        var C3 = [0, 0, 0];
        function dev(r, g, b, P, u, v, map, out) {
          var Lin = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
          if (P.hasWb) {                                                   // r, g, b are whole 0..255 values here: use tables
            if (!P.wbT) { P.wbT = [new Float32Array(256), new Float32Array(256), new Float32Array(256)]; for (var t = 0; t < 256; t++) for (var ch = 0; ch < 3; ch++) P.wbT[ch][t] = wb(t, P.wb[ch]); }
            r = P.wbT[0][r | 0]; g = P.wbT[1][g | 0]; b = P.wbT[2][b | 0];
          }
          var c = C3;
          c[0] = toneFast(r / 255, P); c[1] = toneFast(g / 255, P); c[2] = toneFast(b / 255, P);
          if (P.needMap && map) {
            var B = sampleMap(map, u, v), i;
            if (P.cla) {
              var Lt = 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2], mid = Math.min(1, 4 * Lt * (1 - Lt)), dc = P.cla * 0.8 * (Lin - B) * mid;
              c[0] += dc; c[1] += dc; c[2] += dc;
            }
            if (P.dhz > 0) {
              var k = P.dhz * 0.3 * B, y0, sf2 = 1 + 0.3 * P.dhz;
              for (i = 0; i < 3; i++) c[i] = (c[i] - k) / (1 - k);
              y0 = 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
              for (i = 0; i < 3; i++) c[i] = y0 + (c[i] - y0) * sf2;
            } else if (P.dhz < 0) {
              var fog = 0.72 + 0.25 * B, a = -P.dhz * 0.35;
              for (i = 0; i < 3; i++) c[i] = c[i] + (fog - c[i]) * a;
            }
            c[0] = cl(c[0]); c[1] = cl(c[1]); c[2] = cl(c[2]);
          }
          if (P.mixOn) mixer(c, P);
          color(c[0] * 255, c[1] * 255, c[2] * 255, P, out);
          if (P.vig) {
            var dx = (u - 0.5) * 2, dy = (v - 0.5) * 2, m = smooth(0.30, 1.0, Math.sqrt(dx * dx + dy * dy) / 1.41421356);
            for (var j = 0; j < 3; j++) {
              var cc = out[j] / 255; cc = cl(cc);
              cc = P.vig < 0 ? cc * (1 + P.vig * 0.75 * m) : cc + (1 - cc) * P.vig * 0.75 * m;
              out[j] = cc * 255;
            }
          }
          for (var q = 0; q < 3; q++) out[q] = out[q] < 0 ? 0 : (out[q] > 255 ? 255 : out[q]);
          return out;
        }
        function hash(x, y) {                                            // same formula as the shader's hash()
          var a = x * 0.1031, b = y * 0.1031, c = x * 0.1031;
          a -= Math.floor(a); b -= Math.floor(b); c -= Math.floor(c);
          var dd = a * (b + 33.33) + b * (c + 33.33) + c * (a + 33.33);
          a += dd; b += dd; c += dd;
          var r = (a + b) * c; return r - Math.floor(r);
        }
        // The whole dev() pass over RGBA data, written as one tight loop for the CPU path (prints with the editor closed):
        // white balance + tone become one 256-entry table per channel (inputs are whole bytes), the vignette distance is
        // split into row and column parts, and only the steps in use run. Same result as calling dev() per pixel.
        function devData(d, w, h, P, map) {
          var T = [new Float32Array(256), new Float32Array(256), new Float32Array(256)], v, ch;
          for (ch = 0; ch < 3; ch++) for (v = 0; v < 256; v++) T[ch][v] = toneFast((P.hasWb ? wb(v, P.wb[ch]) : v) / 255, P);
          var T0 = T[0], T1 = T[1], T2 = T[2], useMap = !!(P.needMap && map), cla = P.cla, dhz = P.dhz, mixOn = P.mixOn;
          var sf = P.sf, vib = P.vib, wo = P.wo / 255, vig = P.vig, c = [0, 0, 0];
          var vx = null;
          if (vig) { vx = new Float32Array(w); for (var xx = 0; xx < w; xx++) { var dxv = ((xx + 0.5) / w - 0.5) * 2; vx[xx] = dxv * dxv; } }
          for (var y = 0; y < h; y++) {
            var vv = (y + 0.5) / h, dyv = (vv - 0.5) * 2, dy2 = dyv * dyv;
            for (var x = 0, i = y * w * 4; x < w; x++, i += 4) {
              var r = d[i], g = d[i + 1], b = d[i + 2];
              var c0 = T0[r], c1 = T1[g], c2 = T2[b], yl;
              if (useMap) {
                var B = sampleMap(map, (x + 0.5) / w, vv);
                if (cla) {
                  var Lin = (0.299 * r + 0.587 * g + 0.114 * b) / 255, Lt = 0.299 * c0 + 0.587 * c1 + 0.114 * c2;
                  var dc = cla * 0.8 * (Lin - B) * Math.min(1, 4 * Lt * (1 - Lt)); c0 += dc; c1 += dc; c2 += dc;
                }
                if (dhz > 0) {
                  var k = dhz * 0.3 * B, ik = 1 / (1 - k), sf2 = 1 + 0.3 * dhz;
                  c0 = (c0 - k) * ik; c1 = (c1 - k) * ik; c2 = (c2 - k) * ik;
                  yl = 0.299 * c0 + 0.587 * c1 + 0.114 * c2; c0 = yl + (c0 - yl) * sf2; c1 = yl + (c1 - yl) * sf2; c2 = yl + (c2 - yl) * sf2;
                } else if (dhz < 0) {
                  var fog = 0.72 + 0.25 * B, fa = -dhz * 0.35;
                  c0 += (fog - c0) * fa; c1 += (fog - c1) * fa; c2 += (fog - c2) * fa;
                }
                c0 = c0 < 0 ? 0 : c0 > 1 ? 1 : c0; c1 = c1 < 0 ? 0 : c1 > 1 ? 1 : c1; c2 = c2 < 0 ? 0 : c2 > 1 ? 1 : c2;
              }
              if (mixOn) { c[0] = c0; c[1] = c1; c[2] = c2; mixer(c, P); c0 = c[0]; c1 = c[1]; c2 = c[2]; }
              if (sf !== 1) { yl = 0.299 * c0 + 0.587 * c1 + 0.114 * c2; c0 = yl + (c0 - yl) * sf; c1 = yl + (c1 - yl) * sf; c2 = yl + (c2 - yl) * sf; }
              if (vib) {
                var mx = c0 > c1 ? (c0 > c2 ? c0 : c2) : (c1 > c2 ? c1 : c2), mn = c0 < c1 ? (c0 < c2 ? c0 : c2) : (c1 < c2 ? c1 : c2);
                var st = mx > 0 ? (mx - mn) / mx : 0, f = vib > 0 ? 1 + vib * (1 - (st > 1 ? 1 : st)) : 1 + vib;
                yl = 0.299 * c0 + 0.587 * c1 + 0.114 * c2; c0 = yl + (c0 - yl) * f; c1 = yl + (c1 - yl) * f; c2 = yl + (c2 - yl) * f;
              }
              if (wo) { c0 += wo; c2 -= wo; }
              if (vig) {
                var m = smooth(0.30, 1.0, Math.sqrt(vx[x] + dy2) / 1.41421356), vm = vig * 0.75 * m;
                c0 = c0 < 0 ? 0 : c0 > 1 ? 1 : c0; c1 = c1 < 0 ? 0 : c1 > 1 ? 1 : c1; c2 = c2 < 0 ? 0 : c2 > 1 ? 1 : c2;
                if (vig < 0) { c0 *= 1 + vm; c1 *= 1 + vm; c2 *= 1 + vm; } else { c0 += (1 - c0) * vm; c1 += (1 - c1) * vm; c2 += (1 - c2) * vm; }
              }
              d[i] = c0 * 255; d[i + 1] = c1 * 255; d[i + 2] = c2 * 255;   // Uint8ClampedArray clamps and rounds
            }
          }
        }
        function grainSize(w, h) { return Math.max(1, Math.round(Math.max(w, h) / 1800)); }
        // Film grain on RGBA data (after sharpening), monochrome, strongest in the midtones.
        function grainData(d, w, h, P) {
          if (!P.grn) return;
          var gs = grainSize(w, h), amt = P.grn * 0.18 * 255;
          for (var y = 0; y < h; y++) {
            var cy = Math.floor(y / gs);
            for (var x = 0; x < w; x++) {
              var p = (y * w + x) * 4, L = (0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2]) / 255;
              var nz = (hash(Math.floor(x / gs), cy) - 0.5) * amt * (0.35 + 2.6 * L * (1 - L));
              d[p] += nz; d[p + 1] += nz; d[p + 2] += nz;
            }
          }
        }
        // Any key this pass changes (sp included: the shader sharpens too).
        function active(a) {
          if (!a) return false;
          if (a.b || a.c || a.w || a.s || a.sh || a.hi || a.wh || a.bk || a.tmp || a.tnt || a.vib || a.sp > 0 || a.cla || a.dhz || a.vig || a.grn > 0) return true;
          for (var i = 0; i < 8; i++) if (a['m' + MIX[i] + 'h'] || a['m' + MIX[i] + 's'] || a['m' + MIX[i] + 'l']) return true;
          return false;
        }
        // Old-slider-only looks keep the original fast CPU loop (and give exactly the old result).
        function simple(P) { return !(P.hasWb || P.vib || P.needMap || P.mixOn || P.vig); }
        return {
          MIX: MIX, MIX_NAMES: MIX_NAMES, CEN: CEN, SPL: SPL, SPR: SPR, MAP_SIDE: MAP_SIDE,
          prep: prep, tone: tone, wb: wb, color: color, pixel: pixel, dev: dev, mixer: mixer, buildMap: buildMap, boxBlur: boxBlur,
          sampleMap: sampleMap, hash: hash, grainSize: grainSize, grainData: grainData, devData: devData, active: active, simple: simple
        };
      })();

      var pbDevelop = (function () {
        var VS = 'attribute vec2 p;void main(){gl_Position=vec4(p,0.0,1.0);}';
        var FS = [
          'precision highp float;',
          'uniform sampler2D u_img,u_map;uniform vec2 u_px,u_size;uniform float u_step,u_gs;',
          'uniform float u_hasExp,u_g,u_sh,u_hi,u_wh,u_bk,u_cf,u_sf,u_vib,u_wo,u_hasWb,u_sp,u_cla,u_dhz,u_vig,u_grn,u_map_on,u_mix;uniform vec3 u_wb;',
          'uniform float u_mh[8],u_ms[8],u_ml[8],u_cen[8],u_spl[8],u_spr[8];',
          'const vec3 Y=vec3(0.299,0.587,0.114);',
          'float tone(float t){',
          ' if(u_hasExp>0.5)t=(t*u_g)/(1.0+t*(u_g-1.0));',
          ' t+=u_sh*0.48*pow(max(0.0,1.0-t),2.2)*(1.0-exp(-t*14.0));',
          ' t+=u_hi*0.30*(t*t)*(1.0-t*0.15);',
          ' t+=u_wh*0.30*t*t*t;',
          ' t+=u_bk*0.20*pow(max(0.0,1.0-t),3.0);',
          ' t=clamp(t,0.0,1.0);',
          ' t=(t-0.5)*u_cf+0.5;',
          ' return clamp(t,0.0,1.0);}',
          'float h2r(float p,float q,float t){t=fract(t);return t<1.0/6.0?p+(q-p)*6.0*t:t<0.5?q:t<2.0/3.0?p+(q-p)*(2.0/3.0-t)*6.0:p;}',
          'vec3 mixer(vec3 c){',
          ' float mx=max(c.r,max(c.g,c.b)),mn=min(c.r,min(c.g,c.b)),l=(mx+mn)*0.5,d=mx-mn;',
          ' if(d<=1e-6)return c;',
          ' float s=l>0.5?d/(2.0-mx-mn):d/(mx+mn);',
          ' float h=(mx==c.r?(c.g-c.b)/d+(c.g<c.b?6.0:0.0):mx==c.g?(c.b-c.r)/d+2.0:(c.r-c.g)/d+4.0)*60.0;',
          ' float dh=0.0,ds=0.0,dl=0.0;',
          ' for(int i=0;i<8;i++){float e=h-u_cen[i];e=e-360.0*floor((e+180.0)/360.0);',
          '  float w=e<0.0?1.0+e/u_spl[i]:1.0-e/u_spr[i];if(w>0.0){dh+=w*u_mh[i];ds+=w*u_ms[i];dl+=w*u_ml[i];}}',
          ' float sw=min(1.0,s*4.0);h+=dh*30.0*sw;s=clamp(s*(1.0+ds*sw),0.0,1.0);l=clamp(l+dl*0.3*sw*min(1.0,4.0*l*(1.0-l)),0.0,1.0);',
          ' h=h/360.0;float q=l<0.5?l*(1.0+s):l+s-l*s,p=2.0*l-q;',
          ' return vec3(h2r(p,q,h+1.0/3.0),h2r(p,q,h),h2r(p,q,h-1.0/3.0));}',
          'vec3 dev(vec3 c,vec2 uv){',
          ' float Lin=dot(c,Y);',
          ' if(u_hasWb>0.5){c=pow(clamp(pow(c,vec3(2.2))*u_wb,0.0,1.0),vec3(1.0/2.2));}',
          ' c=vec3(tone(c.r),tone(c.g),tone(c.b));',
          ' if(u_map_on>0.5){',
          '  float B=texture2D(u_map,uv).r;',
          '  if(u_cla!=0.0){float Lt=dot(c,Y);c+=u_cla*0.8*(Lin-B)*min(1.0,4.0*Lt*(1.0-Lt));}',
          '  if(u_dhz>0.0){float k=u_dhz*0.3*B;c=(c-k)/(1.0-k);float y0=dot(c,Y);c=y0+(c-y0)*(1.0+0.3*u_dhz);}',
          '  else if(u_dhz<0.0){c=c+(vec3(0.72+0.25*B)-c)*(-u_dhz*0.35);}',
          '  c=clamp(c,0.0,1.0);}',
          ' if(u_mix>0.5)c=mixer(c);',
          ' float y;',
          ' if(u_sf!=1.0){y=dot(c,Y);c=y+(c-y)*u_sf;}',
          ' if(u_vib!=0.0){float mx=max(c.r,max(c.g,c.b)),mn=min(c.r,min(c.g,c.b));float st=mx>0.0?(mx-mn)/mx:0.0;',
          '  float f=u_vib>0.0?1.0+u_vib*(1.0-min(st,1.0)):1.0+u_vib;y=dot(c,Y);c=y+(c-y)*f;}',
          ' c.r+=u_wo;c.b-=u_wo;',
          ' if(u_vig!=0.0){vec2 dd=(uv-0.5)*2.0;float m=smoothstep(0.30,1.0,length(dd)/1.41421356);c=clamp(c,0.0,1.0);',
          '  c=u_vig<0.0?c*(1.0+u_vig*0.75*m):c+(1.0-c)*u_vig*0.75*m;}',
          ' return clamp(c,0.0,1.0);}',
          'float lum(vec2 uv){return dot(dev(texture2D(u_img,uv).rgb,uv),vec3(77.0,150.0,29.0)/256.0)*255.0;}',
          'float hash(vec2 p){vec3 p3=fract(vec3(p.x,p.y,p.x)*0.1031);p3+=dot(p3,p3.yzx+33.33);return fract((p3.x+p3.y)*p3.z);}',
          'void main(){',
          ' vec2 uv=gl_FragCoord.xy*u_px;vec4 s=texture2D(u_img,uv);vec3 c=dev(s.rgb,uv);',
          ' if(u_sp>0.0){',
          '  vec2 d=u_px*u_step;float l0=dot(c,vec3(77.0,150.0,29.0)/256.0)*255.0;',
          '  float avg=(lum(uv+vec2(-d.x,-d.y))+lum(uv+vec2(0.0,-d.y))+lum(uv+vec2(d.x,-d.y))+lum(uv+vec2(-d.x,0.0))',
          '   +lum(uv+vec2(d.x,0.0))+lum(uv+vec2(-d.x,d.y))+lum(uv+vec2(0.0,d.y))+lum(uv+vec2(d.x,d.y)))*0.125;',
          '  float df=l0-avg;',
          '  if(abs(df)>3.5){float e=df>0.0?df-3.5:df+3.5;float dl=clamp(e*u_sp,-44.0,44.0);c=clamp(c+dl/255.0,0.0,1.0);}',
          ' }',
          ' if(u_grn>0.0){',
          '  vec2 ip=vec2(gl_FragCoord.x-0.5,u_size.y-gl_FragCoord.y-0.5);',   // image pixel, top-left origin like the CPU
          '  float L=dot(c,Y);float nz=(hash(floor(ip/u_gs))-0.5)*u_grn*0.18*(0.35+2.6*L*(1.0-L));c=clamp(c+nz,0.0,1.0);',
          ' }',
          ' gl_FragColor=vec4(c,s.a);}'
        ].join('\n');
        var UNI = ['u_img', 'u_map', 'u_px', 'u_size', 'u_step', 'u_gs', 'u_hasExp', 'u_g', 'u_sh', 'u_hi', 'u_wh', 'u_bk', 'u_cf', 'u_sf', 'u_vib', 'u_wo',
          'u_hasWb', 'u_sp', 'u_wb', 'u_cla', 'u_dhz', 'u_vig', 'u_grn', 'u_map_on', 'u_mix', 'u_mh', 'u_ms', 'u_ml', 'u_cen', 'u_spl', 'u_spr'];
        var S = { allowed: false, off: false, cv: null, gl: null, prog: null, tex: null, mapTex: null, mapRef: null, buf: null, loc: null, maxSize: 0, frames: 0, why: '', lastMs: 0 };
        function off(why) { S.off = true; S.why = why || 'off'; release(); }
        function release() {
          var gl = S.gl;
          if (gl) {
            try { if (S.tex) gl.deleteTexture(S.tex); if (S.mapTex) gl.deleteTexture(S.mapTex); if (S.buf) gl.deleteBuffer(S.buf); if (S.prog) gl.deleteProgram(S.prog); } catch (e) { }
            try { var lc = gl.getExtension('WEBGL_lose_context'); if (lc) lc.loseContext(); } catch (e) { }
          }
          if (S.cv) { S.cv.width = 1; S.cv.height = 1; }
          S.gl = null; S.cv = null; S.prog = null; S.tex = null; S.mapTex = null; S.mapRef = null; S.buf = null; S.loc = null;
        }
        function sh(gl, type, src) {
          var s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
          if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || 'shader');
          return s;
        }
        function mkTex(gl, filter) {
          var t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          return t;
        }
        function init() {
          if (S.gl) return true;
          if (S.off || !S.allowed) return false;
          try {
            var cv = document.createElement('canvas'); cv.width = 1; cv.height = 1;
            var o = { alpha: true, premultipliedAlpha: false, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: false, powerPreference: 'default' };
            var gl = cv.getContext('webgl2', o) || cv.getContext('webgl', o);
            if (!gl) { off('no WebGL'); return false; }
            var hp = gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT);
            if (!hp || !hp.precision) { off('no highp'); return false; }
            try {
              var ri = gl.getExtension('WEBGL_debug_renderer_info');
              var rn = String(ri ? gl.getParameter(ri.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER) || '');
              if (/swiftshader|llvmpipe|software|basic render/i.test(rn)) { off('software GL'); return false; }
            } catch (e) { }
            var prog = gl.createProgram();
            gl.attachShader(prog, sh(gl, gl.VERTEX_SHADER, VS)); gl.attachShader(prog, sh(gl, gl.FRAGMENT_SHADER, FS));
            gl.linkProgram(prog);
            if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) || 'link');
            gl.useProgram(prog);
            var buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
            gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);   // one big triangle
            var pl = gl.getAttribLocation(prog, 'p'); gl.enableVertexAttribArray(pl); gl.vertexAttribPointer(pl, 2, gl.FLOAT, false, 0, 0);
            gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
            gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
            gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
            gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
            var mapTex = mkTex(gl, gl.LINEAR);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, 1, 1, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, new Uint8Array([128]));
            var tex = mkTex(gl, gl.NEAREST);
            var loc = {};
            UNI.forEach(function (n) { loc[n] = gl.getUniformLocation(prog, n) || gl.getUniformLocation(prog, n + '[0]'); });
            gl.uniform1i(loc.u_img, 0); gl.uniform1i(loc.u_map, 1);
            gl.uniform1fv(loc.u_cen, new Float32Array(pbDevRef.CEN)); gl.uniform1fv(loc.u_spl, new Float32Array(pbDevRef.SPL)); gl.uniform1fv(loc.u_spr, new Float32Array(pbDevRef.SPR));
            var vp = gl.getParameter(gl.MAX_VIEWPORT_DIMS) || [4096, 4096];
            S.maxSize = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE) || 4096, gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) || 4096, vp[0] || 4096, vp[1] || 4096);
            cv.addEventListener('webglcontextlost', function (e) { e.preventDefault(); off('context lost'); }, false);
            S.cv = cv; S.gl = gl; S.prog = prog; S.tex = tex; S.mapTex = mapTex; S.mapRef = null; S.buf = buf; S.loc = loc; S.frames = 0;
            return true;
          } catch (e) { off('init: ' + (e && e.message)); return false; }
        }
        // Runs every edit of this pass on canvas c in place. map: pbDevRef.buildMap(c) (made here if clarity / dehaze need it
        // and none is given). Returns false (canvas untouched) when the CPU must do it.
        function apply(c, adj, map) {
          if (!c || !pbDevRef.active(adj) || !init()) return false;
          var w = c.width, h = c.height;
          if (w < 2 || h < 2 || w > S.maxSize || h > S.maxSize) return false;
          var gl = S.gl, L = S.loc, P = pbDevRef.prep(adj), t0 = performance.now();
          try {
            if (P.needMap && !map) map = pbDevRef.buildMap(c);
            if (S.cv.width !== w || S.cv.height !== h) { S.cv.width = w; S.cv.height = h; }
            if (gl.drawingBufferWidth !== w || gl.drawingBufferHeight !== h) return false;   // the browser capped it
            gl.viewport(0, 0, w, h);
            if (P.needMap && map !== S.mapRef) {
              gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, S.mapTex);
              gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, map.w, map.h, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, map.data);
              S.mapRef = map;
            }
            gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, S.tex);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c);
            gl.uniform2f(L.u_px, 1 / w, 1 / h); gl.uniform2f(L.u_size, w, h);
            gl.uniform1f(L.u_step, Math.max(1, Math.round(Math.max(w, h) / 1100)));
            gl.uniform1f(L.u_gs, pbDevRef.grainSize(w, h));
            gl.uniform1f(L.u_hasExp, P.hasExp ? 1 : 0); gl.uniform1f(L.u_g, P.g);
            gl.uniform1f(L.u_sh, P.sh); gl.uniform1f(L.u_hi, P.hi); gl.uniform1f(L.u_wh, P.wh); gl.uniform1f(L.u_bk, P.bk);
            gl.uniform1f(L.u_cf, P.cf); gl.uniform1f(L.u_sf, P.sf); gl.uniform1f(L.u_vib, P.vib); gl.uniform1f(L.u_wo, P.wo / 255);
            gl.uniform1f(L.u_hasWb, P.hasWb ? 1 : 0); gl.uniform3f(L.u_wb, P.wb[0], P.wb[1], P.wb[2]);
            gl.uniform1f(L.u_sp, P.sp);
            gl.uniform1f(L.u_cla, P.cla); gl.uniform1f(L.u_dhz, P.dhz); gl.uniform1f(L.u_vig, P.vig); gl.uniform1f(L.u_grn, P.grn);
            gl.uniform1f(L.u_map_on, P.needMap ? 1 : 0); gl.uniform1f(L.u_mix, P.mixOn ? 1 : 0);
            gl.uniform1fv(L.u_mh, new Float32Array(P.mh)); gl.uniform1fv(L.u_ms, new Float32Array(P.ms)); gl.uniform1fv(L.u_ml, new Float32Array(P.ml));
            gl.drawArrays(gl.TRIANGLES, 0, 3);
            if (gl.getError() !== gl.NO_ERROR) return false;
            var ctx = c.getContext('2d', { willReadFrequently: true });
            ctx.save(); ctx.globalCompositeOperation = 'copy'; ctx.drawImage(S.cv, 0, 0); ctx.restore();
          } catch (e) { off('draw: ' + (e && e.message)); return false; }
          // A GPU slower than this on the 1080 px preview is a weak or emulated one: the CPU code is no worse there.
          var ms = performance.now() - t0; S.frames++; S.lastMs = ms;
          if (S.frames > 1 && w * h <= 1400000 && ms > 250) off('slow (' + Math.round(ms) + ' ms)');
          return true;
        }
        return {
          open: function () { S.allowed = true; },                 // Desk editor opened: the GPU may be used
          close: function () { S.allowed = false; release(); },     // editor closed: give the GPU back
          ready: function () { return S.allowed && !S.off; },
          apply: apply,
          status: function () { return { allowed: S.allowed, off: S.off, why: S.why, live: !!S.gl, maxSize: S.maxSize, frames: S.frames, lastMs: Math.round(S.lastMs * 10) / 10 }; }
        };
      })();
