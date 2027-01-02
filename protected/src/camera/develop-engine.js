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
      // texture (tex) / clarity (cla) / dehaze (dhz) -> colour mixer (m?h / m?s / m?l) -> saturation (s) -> vibrance (vib) ->
      // warmth (w) -> vignette (vig) -> sharpen (sp) -> grain (grn). Noise reduction stays on the CPU (cached by the editor),
      // and skin retouch runs on the GPU when open (pbDevelop.applySkin) with matching CPU fallback, so slider drags stay crisp.
      // Texture / clarity / dark-channel dehaze read one small RGBA map of the photo (buildMap: R=coarse luma, G=dark channel,
      // B=medium luma), made once by the same JS for both paths.
      // Keys used here must stay <= 4 lowercase letters (desktop/lib/photos.mjs) and be listed in EDIT_ADJ_RANGES in
      // netlify/lib/profiles-merge.mjs, or My presets sync drops them.
      var pbDevRef = (function () {
        // Colour mixer bands, like Lightroom: red, orange, yellow, green, aqua, blue, purple, magenta (hue centres in degrees).
        var MIX = ['r', 'o', 'y', 'g', 'a', 'b', 'p', 'm'];
        var MIX_NAMES = ['Red', 'Orange', 'Yellow', 'Green', 'Aqua', 'Blue', 'Purple', 'Magenta'];
        var CEN = [0, 30, 60, 120, 180, 240, 270, 300];
        var SPL = [60, 30, 30, 60, 60, 60, 30, 30], SPR = [30, 30, 60, 60, 60, 30, 30, 60];   // gap to the band before / after
        var MAP_SIDE = 240;   // long side of the texture / clarity / dark-channel dehaze map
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
            cla: n100(a, 'cla'), tex: n100(a, 'tex'), dhz: n100(a, 'dhz'), vig: n100(a, 'vig'), grn: Math.max(0, n100(a, 'grn')),
            mixOn: mixOn, mh: mh, ms: ms, ml: ml,
            sp: Number(a.sp) > 0 ? Math.min(1, a.sp / 100) * 1.15 : 0,
            skLift: (a._skLift && ((Number(a.sh) || 0) > 0 || (Number(a.bk) || 0) > 0 || (Number(a.b) || 0) > 0)) ? 1 : 0
          };
          P.needMap = !!(P.cla || P.tex || P.dhz);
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
        // Multi-channel local map (MAP_SIDE px long side) of canvas c:
        //   data (R) = coarse blurred luminance (Clarity & negative Dehaze mist)
        //   dark (G) = local dark channel min(R,G,B), 3x3 eroded + smoothed (Dark-Channel Dehaze: no halos around subjects)
        //   tex  (B) = medium-scale blurred luminance (Lightroom-style Texture: pores / hair / fabric)
        //   rgba     = packed [R, G, B, 255] for a single GPU texture upload
        function erode3(src, dst, w, h) {
          for (var y = 0; y < h; y++) {
            var ym = y > 0 ? y - 1 : 0, yp = y + 1 < h ? y + 1 : h - 1;
            for (var x = 0; x < w; x++) {
              var xm = x > 0 ? x - 1 : 0, xp = x + 1 < w ? x + 1 : w - 1;
              var m = src[ym * w + xm], v;
              v = src[ym * w + x]; if (v < m) m = v; v = src[ym * w + xp]; if (v < m) m = v;
              v = src[y * w + xm]; if (v < m) m = v; v = src[y * w + x]; if (v < m) m = v; v = src[y * w + xp]; if (v < m) m = v;
              v = src[yp * w + xm]; if (v < m) m = v; v = src[yp * w + x]; if (v < m) m = v; v = src[yp * w + xp]; if (v < m) m = v;
              dst[y * w + x] = m;
            }
          }
        }
        function buildMap(c) {
          var w = c.width, h = c.height, k = Math.min(1, MAP_SIDE / Math.max(w, h));
          var mw = Math.max(2, Math.round(w * k)), mh = Math.max(2, Math.round(h * k)), n = mw * mh;
          var t = document.createElement('canvas'); t.width = mw; t.height = mh;
          var x = t.getContext('2d', { willReadFrequently: true }); x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
          x.drawImage(c, 0, 0, mw, mh);
          var px = x.getImageData(0, 0, mw, mh).data; t.width = 0;
          var lum = new Float32Array(n), mn = new Float32Array(n), tmp = new Float32Array(n), i;
          for (i = 0; i < n; i++) {
            var r = px[i * 4], g = px[i * 4 + 1], b = px[i * 4 + 2];
            lum[i] = 0.299 * r + 0.587 * g + 0.114 * b;
            mn[i] = r < g ? (r < b ? r : b) : (g < b ? g : b);
          }
          var rCoarse = Math.max(3, Math.round(Math.max(mw, mh) / 48));
          var rTex = Math.max(1, Math.round(Math.max(mw, mh) / 160));
          var texF = new Float32Array(n), coarseF = new Float32Array(n), darkF = new Float32Array(n);
          boxBlur(lum, texF, mw, mh, rTex);
          boxBlur(lum, tmp, mw, mh, rCoarse); boxBlur(tmp, coarseF, mw, mh, rCoarse);
          erode3(mn, tmp, mw, mh); boxBlur(tmp, darkF, mw, mh, rCoarse); boxBlur(darkF, tmp, mw, mh, rCoarse);
          var data = new Uint8Array(n), dark = new Uint8Array(n), tex = new Uint8Array(n), rgba = new Uint8Array(n * 4);
          for (i = 0; i < n; i++) {
            var bv = Math.round(coarseF[i]), dv = Math.round(tmp[i]), tv = Math.round(texF[i]);
            data[i] = bv; dark[i] = dv; tex[i] = tv;
            rgba[i * 4] = bv; rgba[i * 4 + 1] = dv; rgba[i * 4 + 2] = tv; rgba[i * 4 + 3] = 255;
          }
          return { w: mw, h: mh, data: data, dark: dark, tex: tex, rgba: rgba };
        }
        function boxBlur(src, dst, w, h, r) {                           // separable O(N) sliding box blur, edges clamped
          var tmp = new Float32Array(w * h), x, y, k, s, n = 2 * r + 1, inv = 1 / n;
          for (y = 0; y < h; y++) {
            var row = y * w; s = 0;
            for (k = -r; k <= r; k++) s += src[row + (k < 0 ? 0 : k >= w ? w - 1 : k)];
            tmp[row] = s * inv;
            for (x = 1; x < w; x++) {
              var add = x + r < w ? x + r : w - 1, rem = x - r - 1 >= 0 ? x - r - 1 : 0;
              s += src[row + add] - src[row + rem];
              tmp[row + x] = s * inv;
            }
          }
          for (x = 0; x < w; x++) {
            s = 0;
            for (k = -r; k <= r; k++) s += tmp[(k < 0 ? 0 : k >= h ? h - 1 : k) * w + x];
            dst[x] = s * inv;
            for (y = 1; y < h; y++) {
              var addY = y + r < h ? y + r : h - 1, remY = y - r - 1 >= 0 ? y - r - 1 : 0;
              s += tmp[addY * w + x] - tmp[remY * w + x];
              dst[y * w + x] = s * inv;
            }
          }
        }
        // Bilinear read of a channel array (0..255) at u, v (0..1, top-left origin), like the GPU's LINEAR filter. Returns 0..1.
        function sampleArr(d, mw, mh, u, v) {
          var fx = u * mw - 0.5, fy = v * mh - 0.5;
          if (fx < 0) fx = 0; else if (fx > mw - 1) fx = mw - 1;
          if (fy < 0) fy = 0; else if (fy > mh - 1) fy = mh - 1;
          var x0 = fx | 0, y0 = fy | 0, x1 = x0 + 1 < mw ? x0 + 1 : x0, y1 = y0 + 1 < mh ? y0 + 1 : y0, tx = fx - x0, ty = fy - y0;
          var top = d[y0 * mw + x0] + (d[y0 * mw + x1] - d[y0 * mw + x0]) * tx, bot = d[y1 * mw + x0] + (d[y1 * mw + x1] - d[y1 * mw + x0]) * tx;
          return (top + (bot - top) * ty) / 255;
        }
        function sampleMap(m, u, v) { return sampleArr(m.data, m.w, m.h, u, v); }
        function sampleMap3(m, u, v, out) {
          var mw = m.w, mh = m.h, fx = u * mw - 0.5, fy = v * mh - 0.5;
          if (fx < 0) fx = 0; else if (fx > mw - 1) fx = mw - 1;
          if (fy < 0) fy = 0; else if (fy > mh - 1) fy = mh - 1;
          var x0 = fx | 0, y0 = fy | 0, x1 = x0 + 1 < mw ? x0 + 1 : x0, y1 = y0 + 1 < mh ? y0 + 1 : y0, tx = fx - x0, ty = fy - y0;
          var i00 = y0 * mw + x0, i01 = y0 * mw + x1, i10 = y1 * mw + x0, i11 = y1 * mw + x1;
          var w00 = (1 - tx) * (1 - ty), w01 = tx * (1 - ty), w10 = (1 - tx) * ty, w11 = tx * ty;
          var d0 = m.data, d1 = m.dark || d0, d2 = m.tex || d0;
          out[0] = (d0[i00] * w00 + d0[i01] * w01 + d0[i10] * w10 + d0[i11] * w11) / 255;
          out[1] = (d1[i00] * w00 + d1[i01] * w01 + d1[i10] * w10 + d1[i11] * w11) / 255;
          out[2] = (d2[i00] * w00 + d2[i01] * w01 + d2[i10] * w10 + d2[i11] * w11) / 255;
          return out;
        }
        // Full pass for one pixel (0..255 in / out, clamped) at u, v with the map: what the shader's dev() does.
        var C3 = [0, 0, 0], M3 = [0, 0, 0];
        function dev(r, g, b, P, u, v, map, out) {
          var Lin = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
          if (P.hasWb) {                                                   // r, g, b are whole 0..255 values here: use tables
            if (!P.wbT) { P.wbT = [new Float32Array(256), new Float32Array(256), new Float32Array(256)]; for (var t = 0; t < 256; t++) for (var ch = 0; ch < 3; ch++) P.wbT[ch][t] = wb(t, P.wb[ch]); }
            r = P.wbT[0][r | 0]; g = P.wbT[1][g | 0]; b = P.wbT[2][b | 0];
          }
          var c = C3;
          var rIn = r / 255, gIn = g / 255, bIn = b / 255;
          c[0] = toneFast(rIn, P); c[1] = toneFast(gIn, P); c[2] = toneFast(bIn, P);
          if (P.skLift) {
            var yIn = 0.299 * rIn + 0.587 * gIn + 0.114 * bIn;
            var yOut = 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
            if (yOut > yIn && yIn > 0.02) {
              var lw = 0.80 * smooth(0.02, 0.10, yIn) * (1 - smooth(0.75, 0.96, yOut)), sc = yOut / yIn;
              c[0] += (cl(rIn * sc) - c[0]) * lw;
              c[1] += (cl(gIn * sc) - c[1]) * lw;
              c[2] += (cl(bIn * sc) - c[2]) * lw;
            }
          }
          if (P.needMap && map) {
            sampleMap3(map, u, v, M3);
            var B = M3[0], D = M3[1], Tm = M3[2], i;
            if (P.tex) {
              var Lt0 = 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2], mid0 = Math.min(1, 4 * Lt0 * (1 - Lt0));
              var df0 = Lin - Tm, ef0 = 1 / (1 + Math.abs(df0) * 7.0), dt0 = P.tex * 0.95 * df0 * ef0 * mid0;
              c[0] += dt0; c[1] += dt0; c[2] += dt0;
            }
            if (P.cla) {
              var Lt = 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2], mid = Math.min(1, 4 * Lt * (1 - Lt)), dc = P.cla * 0.8 * (Lin - B) * mid;
              c[0] += dc; c[1] += dc; c[2] += dc;
            }
            if (P.dhz > 0) {
              var k = Math.min(0.75, P.dhz * 0.55 * D), y0;
              for (i = 0; i < 3; i++) c[i] = Math.max(0, (c[i] - k) / (1 - k));
              var mx0 = Math.max(c[0], c[1], c[2]), mn0 = Math.min(c[0], c[1], c[2]);
              var st0 = mx0 > 0 ? (mx0 - mn0) / mx0 : 0;
              var sf2 = 1 + 0.35 * P.dhz * (1 - Math.min(1, st0 * 0.85));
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
          var T0 = T[0], T1 = T[1], T2 = T[2], useMap = !!(P.needMap && map), cla = P.cla, tex = P.tex, dhz = P.dhz, mixOn = P.mixOn, skLift = P.skLift;
          var W0 = null, W1 = null, W2 = null;
          if (skLift) {
            W0 = new Float32Array(256); W1 = new Float32Array(256); W2 = new Float32Array(256);
            for (v = 0; v < 256; v++) {
              W0[v] = (P.hasWb ? wb(v, P.wb[0]) : v) / 255;
              W1[v] = (P.hasWb ? wb(v, P.wb[1]) : v) / 255;
              W2[v] = (P.hasWb ? wb(v, P.wb[2]) : v) / 255;
            }
          }
          var sf = P.sf, vib = P.vib, wo = P.wo / 255, vig = P.vig, c = [0, 0, 0], mv = [0, 0, 0];
          var vx = null;
          if (vig) { vx = new Float32Array(w); for (var xx = 0; xx < w; xx++) { var dxv = ((xx + 0.5) / w - 0.5) * 2; vx[xx] = dxv * dxv; } }
          for (var y = 0; y < h; y++) {
            var vv = (y + 0.5) / h, dyv = (vv - 0.5) * 2, dy2 = dyv * dyv;
            for (var x = 0, i = y * w * 4; x < w; x++, i += 4) {
              var r = d[i], g = d[i + 1], b = d[i + 2];
              var c0 = T0[r], c1 = T1[g], c2 = T2[b], yl;
              if (skLift) {
                var rIn = W0[r], gIn = W1[g], bIn = W2[b];
                var yIn = 0.299 * rIn + 0.587 * gIn + 0.114 * bIn;
                var yOut = 0.299 * c0 + 0.587 * c1 + 0.114 * c2;
                if (yOut > yIn && yIn > 0.02) {
                  var lw = 0.80 * smooth(0.02, 0.10, yIn) * (1 - smooth(0.75, 0.96, yOut)), sc = yOut / yIn;
                  var l0 = rIn * sc; if (l0 > 1) l0 = 1;
                  var l1 = gIn * sc; if (l1 > 1) l1 = 1;
                  var l2 = bIn * sc; if (l2 > 1) l2 = 1;
                  c0 += (l0 - c0) * lw; c1 += (l1 - c1) * lw; c2 += (l2 - c2) * lw;
                }
              }
              if (useMap) {
                sampleMap3(map, (x + 0.5) / w, vv, mv);
                var B = mv[0], D = mv[1], Tm = mv[2];
                var Lin = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
                if (tex) {
                  var Lt0 = 0.299 * c0 + 0.587 * c1 + 0.114 * c2, df0 = Lin - Tm;
                  var dt0 = tex * 0.95 * df0 / (1 + (df0 < 0 ? -df0 : df0) * 7.0) * Math.min(1, 4 * Lt0 * (1 - Lt0));
                  c0 += dt0; c1 += dt0; c2 += dt0;
                }
                if (cla) {
                  var Lt = 0.299 * c0 + 0.587 * c1 + 0.114 * c2;
                  var dc = cla * 0.8 * (Lin - B) * Math.min(1, 4 * Lt * (1 - Lt)); c0 += dc; c1 += dc; c2 += dc;
                }
                if (dhz > 0) {
                  var k = dhz * 0.55 * D; if (k > 0.75) k = 0.75;
                  var ik = 1 / (1 - k);
                  c0 = (c0 - k) * ik; if (c0 < 0) c0 = 0;
                  c1 = (c1 - k) * ik; if (c1 < 0) c1 = 0;
                  c2 = (c2 - k) * ik; if (c2 < 0) c2 = 0;
                  var mx0 = c0 > c1 ? (c0 > c2 ? c0 : c2) : (c1 > c2 ? c1 : c2), mn0 = c0 < c1 ? (c0 < c2 ? c0 : c2) : (c1 < c2 ? c1 : c2);
                  var st0 = mx0 > 0 ? (mx0 - mn0) / mx0 : 0, sf2 = 1 + 0.35 * dhz * (1 - (st0 * 0.85 > 1 ? 1 : st0 * 0.85));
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
          if (a.b || a.c || a.w || a.s || a.sh || a.hi || a.wh || a.bk || a.tmp || a.tnt || a.vib || a.sp > 0 || a.cla || a.tex || a.dhz || a.vig || a.grn > 0) return true;
          for (var i = 0; i < 8; i++) if (a['m' + MIX[i] + 'h'] || a['m' + MIX[i] + 's'] || a['m' + MIX[i] + 'l']) return true;
          return false;
        }
        // Old-slider-only looks keep the original fast CPU loop (and give exactly the old result).
        function simple(P) { return !(P.hasWb || P.vib || P.needMap || P.mixOn || P.vig || P.skLift); }
        return {
          MIX: MIX, MIX_NAMES: MIX_NAMES, CEN: CEN, SPL: SPL, SPR: SPR, MAP_SIDE: MAP_SIDE,
          prep: prep, tone: tone, toneFast: toneFast, wb: wb, color: color, pixel: pixel, dev: dev, mixer: mixer, buildMap: buildMap, boxBlur: boxBlur,
          sampleMap: sampleMap, sampleMap3: sampleMap3, hash: hash, grainSize: grainSize, grainData: grainData, devData: devData, active: active, simple: simple
        };
      })();

      var pbDevelop = (function () {
        var VS = 'attribute vec2 p;void main(){gl_Position=vec4(p,0.0,1.0);}';
        var FS = [
          'precision highp float;',
          'uniform sampler2D u_img,u_map;uniform vec2 u_px,u_size;uniform float u_step,u_gs;',
          'uniform float u_hasExp,u_g,u_sh,u_hi,u_wh,u_bk,u_cf,u_sf,u_vib,u_wo,u_hasWb,u_sp,u_cla,u_tex,u_dhz,u_vig,u_grn,u_map_on,u_mix,u_skLift;uniform vec3 u_wb;',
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
          ' vec3 cIn=c;',
          ' c=vec3(tone(c.r),tone(c.g),tone(c.b));',
          ' if(u_skLift>0.5){float yIn=dot(cIn,Y),yOut=dot(c,Y);if(yOut>yIn&&yIn>0.02){float lw=0.80*smoothstep(0.02,0.10,yIn)*(1.0-smoothstep(0.75,0.96,yOut));c=mix(c,min(vec3(1.0),cIn*(yOut/yIn)),lw);}}',
          ' if(u_map_on>0.5){',
          '  vec3 M=texture2D(u_map,uv).rgb;float B=M.r,D=M.g,Tm=M.b;',
          '  if(u_tex!=0.0){float Lt0=dot(c,Y);float df0=Lin-Tm;c+=u_tex*0.95*df0/(1.0+abs(df0)*7.0)*min(1.0,4.0*Lt0*(1.0-Lt0));}',
          '  if(u_cla!=0.0){float Lt=dot(c,Y);c+=u_cla*0.8*(Lin-B)*min(1.0,4.0*Lt*(1.0-Lt));}',
          '  if(u_dhz>0.0){float k=min(0.75,u_dhz*0.55*D);c=max(vec3(0.0),(c-k)/(1.0-k));float mx0=max(c.r,max(c.g,c.b)),mn0=min(c.r,min(c.g,c.b));float st0=mx0>0.0?(mx0-mn0)/mx0:0.0;float y0=dot(c,Y);c=y0+(c-y0)*(1.0+0.35*u_dhz*(1.0-min(1.0,st0*0.85)));}',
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
          'u_hasWb', 'u_sp', 'u_wb', 'u_cla', 'u_tex', 'u_dhz', 'u_vig', 'u_grn', 'u_map_on', 'u_mix', 'u_skLift', 'u_mh', 'u_ms', 'u_ml', 'u_cen', 'u_spl', 'u_spr'];
        // GPU skin pass shader: runs the exact same frequency-separation smooth, glow, even skin tone, tame shine,
        // redness, hue, saturation and luminance maths as deskSkinPass at full preview resolution (<2 ms, no drag blur).
        var SKIN_FS = [
          'precision highp float;',
          'uniform sampler2D u_img,u_msk,u_b1,u_b2;uniform vec2 u_px;uniform vec3 u_med;',
          'uniform float u_ks,u_kc,u_ke,u_ksh,u_kr,u_kh,u_ksa,u_kb,u_tint;',
          'const vec3 Y=vec3(0.299,0.587,0.114);',
          'const vec3 L256=vec3(77.0,150.0,29.0)/256.0;',
          'float h2r(float p,float q,float t){t=fract(t);return t<1.0/6.0?p+(q-p)*6.0*t:t<0.5?q:t<2.0/3.0?p+(q-p)*(2.0/3.0-t)*6.0:p;}',
          'vec3 toYcc(vec3 c){float y=dot(c,Y);return vec3(y,-0.168736*c.r-0.331264*c.g+0.5*c.b,0.5*c.r-0.418688*c.g-0.081312*c.b);}',
          'vec3 fromYcc(vec3 q){return clamp(vec3(q.x+1.402*q.z,q.x-0.344136*q.y-0.714136*q.z,q.x+1.772*q.y),0.0,1.0);}',
          'void main(){',
          ' vec2 uv=gl_FragCoord.xy*u_px;vec4 s=texture2D(u_img,uv);vec3 c=s.rgb;',
          ' float mk=texture2D(u_msk,uv).a;',
          ' if(mk<0.02){gl_FragColor=s;return;}',
          ' if(u_tint>0.5){float tA=mk*0.65;gl_FragColor=vec4(mix(c,vec3(1.0,70.0/255.0,170.0/255.0),tA),s.a);return;}',
          ' if(u_ks>0.0){',
          '  vec3 b1=texture2D(u_b1,uv).rgb;float dl=abs(dot(c,L256)-dot(b1,L256))*255.0;',
          '  float keep=clamp((28.0-dl)/18.0,0.0,1.0);',
          '  if(keep>0.0){vec3 y0=toYcc(c),y1=toYcc(b1);float kL=mk*u_ks*0.66*keep,kC=mk*u_ks*0.90*keep;',
          '   c=fromYcc(vec3(mix(y0.x,y1.x,kL),mix(y0.y,y1.y,kC),mix(y0.z,y1.z,kC)));}',
          ' }',
          ' if(u_kc>0.0){',
          '  vec3 b2=texture2D(u_b2,uv).rgb;float dl2=abs(dot(c,L256)-dot(b2,L256))*255.0;',
          '  float keep2=clamp((42.0-dl2)/28.0,0.0,1.0);',
          '  c=mix(c,b2,mk*u_kc*0.42*keep2);',
          ' }',
          ' if(u_ke>0.0||u_ksh>0.0){',
          '  vec3 q=toYcc(c);',
          '  if(u_ke>0.0){float ke=mk*u_ke*0.65;q.y=mix(q.y,u_med.x,ke);q.z=mix(q.z,u_med.y,ke);}',
          '  if(u_ksh>0.0){float shLo=clamp(u_med.z+0.06,0.56,0.72);float hiW=smoothstep(shLo,shLo+0.20,q.x);float shA=hiW*mk*u_ksh;',
          '   q.x-=shA*0.20*max(0.0,q.x-(shLo-0.10));q.y=mix(q.y,u_med.x,shA*0.60);q.z=mix(q.z,u_med.y,shA*0.60);}',
          '  c=fromYcc(q);',
          ' }',
          ' if(u_kr>0.0||u_kh!=0.0||u_ksa!=0.0){',
          '  float mx=max(c.r,max(c.g,c.b)),mn=min(c.r,min(c.g,c.b)),l=(mx+mn)*0.5,d=mx-mn,hh=0.0,ss=0.0;',
          '  if(d>1e-6){ss=l>0.5?d/(2.0-mx-mn):d/(mx+mn);hh=(mx==c.r?(c.g-c.b)/d+(c.g<c.b?6.0:0.0):mx==c.g?(c.b-c.r)/d+2.0:(c.r-c.g)/d+4.0)*60.0;}',
          '  if(u_kr>0.0){float hd=hh>180.0?hh-360.0:hh;float rw=hd<-30.0?0.0:hd<=12.0?1.0:hd>=24.0?0.0:(24.0-hd)/12.0;float kk=mk*u_kr*rw;if(kk>0.0){hd+=(24.0-hd)*kk*0.7;ss*=1.0-0.28*kk;hh=hd;}}',
          '  if(u_kh!=0.0)hh+=u_kh*mk;',
          '  if(u_ksa!=0.0)ss=clamp(ss*(1.0+u_ksa*mk),0.0,1.0);',
          '  if(ss<=0.0)c=vec3(l);else{float h=hh/360.0;float q2=l<0.5?l*(1.0+ss):l+ss-l*ss,p2=2.0*l-q2;c=vec3(h2r(p2,q2,h+1.0/3.0),h2r(p2,q2,h),h2r(p2,q2,h-1.0/3.0));}',
          ' }',
          ' if(u_kb>0.0){float k=mk*u_kb;c+=k*0.7*c*(1.0-c);float yl=dot(c,Y);c=yl+(c-yl)*(1.0-0.12*k);}',
          ' else if(u_kb<0.0){float kd=-mk*u_kb;float yl=dot(c,Y);c*=1.0-kd*0.46*(0.4+0.6*yl);}',
          ' gl_FragColor=vec4(clamp(c,0.0,1.0),s.a);}'
        ].join('\n');
        var SKIN_UNI = ['u_img', 'u_msk', 'u_b1', 'u_b2', 'u_px', 'u_med', 'u_ks', 'u_kc', 'u_ke', 'u_ksh', 'u_kr', 'u_kh', 'u_ksa', 'u_kb', 'u_tint'];
        var S = { allowed: false, off: false, cv: null, gl: null, prog: null, tex: null, mapTex: null, mapRef: null, buf: null, loc: null, skProg: null, skLoc: null, skTex: null, skRefs: null, maxSize: 0, frames: 0, why: '', lastMs: 0 };
        function off(why) { S.off = true; S.why = why || 'off'; release(); }
        function release() {
          var gl = S.gl;
          if (gl) {
            try {
              if (S.tex) gl.deleteTexture(S.tex); if (S.mapTex) gl.deleteTexture(S.mapTex); if (S.buf) gl.deleteBuffer(S.buf); if (S.prog) gl.deleteProgram(S.prog);
              if (S.skProg) gl.deleteProgram(S.skProg);
              if (S.skTex) S.skTex.forEach(function (t) { if (t) gl.deleteTexture(t); });
            } catch (e) { }
            try { var lc = gl.getExtension('WEBGL_lose_context'); if (lc) lc.loseContext(); } catch (e) { }
          }
          if (S.cv) { S.cv.width = 1; S.cv.height = 1; }
          S.gl = null; S.cv = null; S.prog = null; S.tex = null; S.mapTex = null; S.mapRef = null; S.buf = null; S.loc = null; S.skProg = null; S.skLoc = null; S.skTex = null; S.skRefs = null;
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
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([128, 128, 128, 255]));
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
            gl.useProgram(S.prog);
            if (P.needMap) {
              gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, S.mapTex);
              if (map !== S.mapRef) {
                if (map.rgba) {
                  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, map.w, map.h, 0, gl.RGBA, gl.UNSIGNED_BYTE, map.rgba);
                } else {
                  var rg = new Uint8Array(map.w * map.h * 4);
                  for (var mi = 0; mi < map.w * map.h; mi++) { rg[mi * 4] = map.data[mi]; rg[mi * 4 + 1] = (map.dark || map.data)[mi]; rg[mi * 4 + 2] = (map.tex || map.data)[mi]; rg[mi * 4 + 3] = 255; }
                  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, map.w, map.h, 0, gl.RGBA, gl.UNSIGNED_BYTE, rg);
                }
                S.mapRef = map;
              }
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
            gl.uniform1f(L.u_cla, P.cla); gl.uniform1f(L.u_tex, P.tex); gl.uniform1f(L.u_dhz, P.dhz); gl.uniform1f(L.u_vig, P.vig); gl.uniform1f(L.u_grn, P.grn);
            gl.uniform1f(L.u_map_on, P.needMap ? 1 : 0); gl.uniform1f(L.u_mix, P.mixOn ? 1 : 0); gl.uniform1f(L.u_skLift, P.skLift ? 1 : 0);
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
        function initSkin() {
          if (S.skProg) return true;
          if (!init()) return false;
          var gl = S.gl;
          try {
            var prog = gl.createProgram();
            gl.attachShader(prog, sh(gl, gl.VERTEX_SHADER, VS)); gl.attachShader(prog, sh(gl, gl.FRAGMENT_SHADER, SKIN_FS));
            gl.linkProgram(prog);
            if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) || 'skin link');
            gl.useProgram(prog);
            var pl = gl.getAttribLocation(prog, 'p'); gl.enableVertexAttribArray(pl); gl.vertexAttribPointer(pl, 2, gl.FLOAT, false, 0, 0);
            var loc = {};
            SKIN_UNI.forEach(function (n) { loc[n] = gl.getUniformLocation(prog, n); });
            gl.uniform1i(loc.u_img, 0); gl.uniform1i(loc.u_msk, 2); gl.uniform1i(loc.u_b1, 3); gl.uniform1i(loc.u_b2, 4);
            var skTex = [];
            for (var si = 0; si < 3; si++) {
              gl.activeTexture(gl.TEXTURE2 + si);
              var tx = mkTex(gl, gl.LINEAR);
              gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 0]));
              skTex.push(tx);
            }
            gl.activeTexture(gl.TEXTURE0);
            S.skProg = prog; S.skLoc = loc; S.skTex = skTex; S.skRefs = [null, null, null];
            gl.useProgram(S.prog);
            return true;
          } catch (e) { return false; }
        }
        // Runs skin retouching on the GPU using pre-built mask / blur canvases. Returns false when CPU must handle it.
        function applySkin(c, maskCv, blur1Cv, blur2Cv, o) {
          if (!c || !maskCv || !o || !initSkin()) return false;
          var w = c.width, h = c.height;
          if (w < 2 || h < 2 || w > S.maxSize || h > S.maxSize) return false;
          var gl = S.gl, L = S.skLoc;
          try {
            if (S.cv.width !== w || S.cv.height !== h) { S.cv.width = w; S.cv.height = h; }
            if (gl.drawingBufferWidth !== w || gl.drawingBufferHeight !== h) return false;
            gl.viewport(0, 0, w, h);
            gl.useProgram(S.skProg);
            gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, S.tex);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c);
            var cvs = [maskCv, blur1Cv, blur2Cv];
            for (var ti = 0; ti < 3; ti++) {
              if (!cvs[ti]) continue;
              gl.activeTexture(gl.TEXTURE2 + ti); gl.bindTexture(gl.TEXTURE_2D, S.skTex[ti]);
              var tag = cvs[ti]._pbKey;
              if (!tag || tag !== S.skRefs[ti]) {
                gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cvs[ti]);
                S.skRefs[ti] = tag || null;
              }
            }
            gl.uniform2f(L.u_px, 1 / w, 1 / h);
            gl.uniform3f(L.u_med, o.medCb || 0, o.medCr || 0, o.medY != null ? o.medY : 0.60);
            gl.uniform1f(L.u_ks, o.ks || 0); gl.uniform1f(L.u_kc, o.kc || 0);
            gl.uniform1f(L.u_ke, o.ke || 0); gl.uniform1f(L.u_ksh, o.ksh || 0);
            gl.uniform1f(L.u_kr, o.kr || 0); gl.uniform1f(L.u_kh, o.kh || 0);
            gl.uniform1f(L.u_ksa, o.ksa || 0); gl.uniform1f(L.u_kb, o.kb || 0);
            gl.uniform1f(L.u_tint, o.tint ? 1 : 0);
            gl.drawArrays(gl.TRIANGLES, 0, 3);
            if (gl.getError() !== gl.NO_ERROR) return false;
            var ctx = c.getContext('2d', { willReadFrequently: true });
            ctx.save(); ctx.globalCompositeOperation = 'copy'; ctx.drawImage(S.cv, 0, 0); ctx.restore();
            return true;
          } catch (e) { return false; }
        }
        return {
          open: function () { S.allowed = true; },                 // Desk editor opened: the GPU may be used
          close: function () { S.allowed = false; release(); },     // editor closed: give the GPU back
          ready: function () { return S.allowed && !S.off; },
          apply: apply,
          applySkin: applySkin,
          status: function () { return { allowed: S.allowed, off: S.off, why: S.why, live: !!S.gl, maxSize: S.maxSize, frames: S.frames, lastMs: Math.round(S.lastMs * 10) / 10 }; }
        };
      })();
