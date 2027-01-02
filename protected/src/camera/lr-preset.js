      // ---- Lightroom presets (.dng and .xmp) as booth filters ----
      // A Lightroom mobile preset is a DNG file whose picture does not matter: the edit settings sit in its XMP text. This part
      // finds that text, reads the settings and works out what they do to every colour, as a 33-point 3D LUT. From there it is an
      // ordinary custom LUT (camera/lut-engine.js), so live view, prints, the Desk, iPad, tablets and 360 need nothing new.
      //   lrReadPreset(file)      -> Promise of { name, settings, leftOut, lut }   (rejects with err.code, see LR_ERRORS)
      //   lrParseXmp(text)        -> { name, settings, leftOut }
      //   lrBuildLut(settings, n) -> { title, size, data } like lutParseCube
      //   lrToDesk(settings, ref) -> { adj, error, tint, rough }: the same look as Photographer Desk sliders ("My presets"). The
      //                              roving phone apps list My presets, so a preset added at the Desk shows on them too.
      // The maths follows what each Lightroom slider is documented to do. Adobe's own code is not public, so it is a close
      // match, not the same picture. A LUT changes one colour into another: clarity, texture, grain, vignette, sharpening and
      // masks need the picture around a pixel and are left out (and named, so the renter is told).
      // Pure maths and parsing also run in Node (scripts/test-lr-preset.mjs).
      (function (root) {
        function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
        function smooth(a, b, x) { var t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); }
        function toLin(v) { return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }
        function toEnc(v) { return v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055; }
        function luma(c) { return 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]; }
        function lrError(code) { var e = new Error(code); e.code = code; return e; }

        // ---- Finding the XMP text in a file (only the parts that are needed are read: a DNG can be 50 MB) ----
        async function bytesOf(file, from, to) { return new Uint8Array(await file.slice(from, to).arrayBuffer()); }
        function utf8(u8) { return new TextDecoder('utf-8').decode(u8); }

        /** XMP packet of a TIFF / DNG: tag 700 of the first IFD. '' when there is none. */
        async function xmpFromTiff(file) {
          var h = await bytesOf(file, 0, 8);
          if (h.length < 8) return '';
          var le = h[0] === 0x49;
          var ifd = new DataView(h.buffer).getUint32(4, le);
          if (ifd < 8 || ifd + 2 > file.size) return '';
          var n = new DataView((await bytesOf(file, ifd, ifd + 2)).buffer).getUint16(0, le);
          var dir = await bytesOf(file, ifd + 2, ifd + 2 + n * 12), dv = new DataView(dir.buffer);
          for (var i = 0; i + 12 <= dir.length; i += 12) {
            if (dv.getUint16(i, le) !== 700) continue;
            var len = dv.getUint32(i + 4, le), at = dv.getUint32(i + 8, le);
            if (len < 16 || len > 16 * 1024 * 1024 || at + len > file.size) return '';
            return utf8(await bytesOf(file, at, at + len));
          }
          return '';
        }
        /** Last resort for a file put together in another way (also a JPEG saved by Lightroom): look for the packet itself. */
        async function xmpByScan(file) {
          var STEP = 4 * 1024 * 1024, LAP = 64, dec = new TextDecoder('latin1'), end = Math.min(file.size, 200 * 1024 * 1024);
          for (var at = 0; at < end; at += STEP) {
            var s = dec.decode(await bytesOf(file, at, at + STEP + LAP)), p = s.indexOf('<x:xmpmeta');
            if (p < 0) continue;
            var tail = await bytesOf(file, at + p, at + p + STEP), q = dec.decode(tail).indexOf('</x:xmpmeta>');
            return q < 0 ? '' : utf8(tail.subarray(0, q + 12));
          }
          return '';
        }

        // ---- Small XML reader (no DOMParser, so the tests run the same code). Settings of masks and of the profile use the same
        // names as the main ones, deeper in the tree: a text search would mix them up. ----
        function unesc(s) {
          return s.indexOf('&') < 0 ? s : s.replace(/&(#x?[0-9a-f]+|amp|lt|gt|quot|apos);/gi, function (m, e) {
            if (e.charAt(0) !== '#') return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[e.toLowerCase()];
            var n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
            return n > 0 && n < 0x10ffff ? String.fromCodePoint(n) : '';
          });
        }
        function parseXml(text) {
          var top = { n: '', a: {}, c: [], t: '' }, stack = [top], m;
          var re = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<\/([^\s>]+)\s*>|<([^\s\/>!?]+)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>|([^<]+)/g;
          while ((m = re.exec(text))) {
            var cur = stack[stack.length - 1];
            if (m[1] != null) cur.t += m[1];
            else if (m[6] != null) cur.t += unesc(m[6]);
            else if (m[2] != null) { if (stack.length > 1) stack.pop(); }
            else if (m[3] != null) {
              var el = { n: m[3], a: {}, c: [], t: '' }, ar = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g, x;
              while ((x = ar.exec(m[4] || ''))) el.a[x[1]] = unesc(x[2] != null ? x[2] : x[3]);
              cur.c.push(el);
              if (!m[5]) { if (stack.length > 200) throw lrError('unreadable'); stack.push(el); }
            }
          }
          return top;
        }
        function child(el, name) { for (var i = 0; el && i < el.c.length; i++) if (el.c[i].n === name) return el.c[i]; return null; }
        function findDeep(el, name) {
          if (el.n === name) return el;
          for (var i = 0; i < el.c.length; i++) { var r = findDeep(el.c[i], name); if (r) return r; }
          return null;
        }
        /** List items of a property written as Seq / Alt / Bag. null when it is not a list. */
        function listOf(el) {
          var box = el && (child(el, 'rdf:Seq') || child(el, 'rdf:Alt') || child(el, 'rdf:Bag'));
          return box ? box.c.filter(function (c) { return c.n === 'rdf:li'; }) : null;
        }
        /** crs: properties of one rdf:Description: attributes and child elements alike, without the "crs:". */
        function propsOf(desc, into) {
          var o = into || {};
          Object.keys(desc.a).forEach(function (k) { if (k.indexOf('crs:') === 0) o[k.slice(4)] = desc.a[k]; });
          desc.c.forEach(function (el) {
            if (el.n.indexOf('crs:') !== 0) return;
            var li = listOf(el);
            o[el.n.slice(4)] = li || el.c.length ? { el: el, list: li } : el.t.trim();
          });
          return o;
        }
        function num(v) { var n = typeof v === 'string' ? parseFloat(v) : NaN; return isFinite(n) ? n : 0; }
        function yes(v) { return typeof v === 'string' && v.toLowerCase() === 'true'; }
        function curveOf(v) {
          if (!v || !v.list) return null;
          var pts = v.list.map(function (li) { var p = li.t.split(','); return [num(p[0]), num(p[1])]; })
            .filter(function (p) { return p[0] >= 0 && p[0] <= 255; }).sort(function (a, b) { return a[0] - b[0]; })
            .filter(function (p, i, all) { return !i || p[0] > all[i - 1][0]; });
          return pts.length >= 2 && pts.some(function (p) { return Math.abs(p[0] - p[1]) > 0.5; }) ? pts : null;
        }

        var BANDS = ['Red', 'Orange', 'Yellow', 'Green', 'Aqua', 'Blue', 'Purple', 'Magenta'];
        var CEN = [0, 30, 60, 120, 180, 240, 270, 300];                                    // same bands as the Desk's colour mixer
        var SPL = [60, 30, 30, 60, 60, 60, 30, 30], SPR = [30, 30, 60, 60, 60, 30, 30, 60];
        var MASK_KEYS = ['MaskGroupBasedCorrections', 'GradientBasedCorrections', 'CircularGradientBasedCorrections', 'PaintBasedCorrections'];
        // Starting profiles of a RAW photo. The booth's photos are finished JPEGs, so there is nothing to add for these.
        var PLAIN_LOOKS = /^(Adobe (Color|Standard|Neutral|Monochrome)|Color|Monochrome|)$/i;

        /**
         * Settings of a preset from its XMP text.
         * settings: slider values as Lightroom shows them (Exposure in stops, the rest mostly -100..100), only those a LUT can do.
         * leftOut:  plain words for what the preset also does and a filter can't.
         */
        function lrParseXmp(text) {
          var rdf = findDeep(parseXml(String(text || '')), 'rdf:RDF');
          if (!rdf) throw lrError('unreadable');
          var p = {};
          rdf.c.forEach(function (d) { if (d.n === 'rdf:Description') propsOf(d, p); });
          if (!Object.keys(p).some(function (k) { return k !== 'RawFileName'; })) throw lrError('no-edits');
          if (p.PresetType === 'Look') throw lrError('profile');

          var s = {}, leftOut = [];
          function take(key, from) { var v = num(p[from || key]); if (v) s[key] = v; }
          s.ev = num(p.Exposure2012 != null ? p.Exposure2012 : p.Exposure);
          ['Contrast2012', 'Highlights2012', 'Shadows2012', 'Whites2012', 'Blacks2012', 'Saturation', 'Vibrance', 'Dehaze',
            'ParametricShadows', 'ParametricDarks', 'ParametricLights', 'ParametricHighlights',
            'SplitToningShadowHue', 'SplitToningShadowSaturation', 'SplitToningHighlightHue', 'SplitToningHighlightSaturation', 'SplitToningBalance',
            'ColorGradeMidtoneHue', 'ColorGradeMidtoneSat', 'ColorGradeGlobalHue', 'ColorGradeGlobalSat',
            'ColorGradeShadowLum', 'ColorGradeMidtoneLum', 'ColorGradeHighlightLum', 'ColorGradeGlobalLum',
            'ShadowTint', 'RedHue', 'RedSaturation', 'GreenHue', 'GreenSaturation', 'BlueHue', 'BlueSaturation'
          ].forEach(function (k) { take(k); });
          s.splits = [num(p.ParametricShadowSplit) || 25, num(p.ParametricMidtoneSplit) || 50, num(p.ParametricHighlightSplit) || 75];
          s.curve = curveOf(p.ToneCurvePV2012 || p.ToneCurve);
          s.curveR = curveOf(p.ToneCurvePV2012Red); s.curveG = curveOf(p.ToneCurvePV2012Green); s.curveB = curveOf(p.ToneCurvePV2012Blue);

          // White balance: a preset made on a JPEG says how far to move (Incremental...), which fits the booth's photos. One made
          // on a RAW photo names a colour temperature for that photo's sensor data; Lightroom skips it on a JPEG, and so do we.
          take('temp', 'IncrementalTemperature'); take('tint', 'IncrementalTint');
          if (!s.temp && !s.tint && p.Temperature != null && p.WhiteBalance !== 'As Shot') leftOut.push('white balance');

          var look = p.Look && p.Look.el ? p.Look.el : null, lookProps = {};
          if (look) { propsOf(look, lookProps); var ld = child(look, 'rdf:Description'); if (ld) propsOf(ld, lookProps); }
          var par = lookProps.Parameters && lookProps.Parameters.el, parProps = {};
          if (par) { propsOf(par, parProps); var pd = child(par, 'rdf:Description'); if (pd) propsOf(pd, parProps); }
          var lookName = typeof lookProps.Name === 'string' ? lookProps.Name : '';
          if (!PLAIN_LOOKS.test(lookName)) leftOut.push('the "' + lookName + '" profile');

          s.bw = yes(p.ConvertToGrayscale) || p.Treatment === 'Black & White' || yes(parProps.ConvertToGrayscale);
          BANDS.forEach(function (b) {
            if (s.bw) take('GrayMixer' + b);
            else { take('HueAdjustment' + b); take('SaturationAdjustment' + b); take('LuminanceAdjustment' + b); }
          });

          // For the Desk only (lrToDesk): its editor has these sliders, a LUT can't do them.
          s.desk = { cla: num(p.Clarity2012 != null ? p.Clarity2012 : p.Clarity), tex: num(p.Texture), vig: num(p.PostCropVignetteAmount), grn: num(p.GrainAmount) };
          if (num(p.Clarity2012) || num(p.Clarity) || num(p.Texture)) leftOut.push(num(p.Texture) && !num(p.Clarity2012) ? 'texture' : 'clarity');
          if (num(p.GrainAmount)) leftOut.push('grain');
          if (num(p.PostCropVignetteAmount) || num(p.VignetteAmount)) leftOut.push('vignette');
          if (p.PointColors && p.PointColors.list && p.PointColors.list.some(function (li) { return num(li.t) >= 0; })) leftOut.push('point colour');   // unused = -1
          if (MASK_KEYS.some(function (k) { return p[k] && p[k].list && p[k].list.length; })) leftOut.push('masks');

          var nm = p.Name && p.Name.list && p.Name.list[0] ? p.Name.list[0].t.trim() : (typeof p.Name === 'string' ? p.Name : '');
          return { name: nm, settings: s, leftOut: leftOut };
        }

        // ---- The maths ----
        /** Smooth curve through points (0..255), without overshoot (monotone cubic), as a function of 0..1. */
        function curveFn(pts) {
          var n = pts.length, x = [], y = [], d = [], m = [], i;
          for (i = 0; i < n; i++) { x[i] = pts[i][0] / 255; y[i] = clamp01(pts[i][1] / 255); }
          for (i = 0; i < n - 1; i++) d[i] = (y[i + 1] - y[i]) / (x[i + 1] - x[i]);
          m[0] = d[0]; m[n - 1] = d[n - 2];
          for (i = 1; i < n - 1; i++) {
            if (d[i - 1] * d[i] <= 0) { m[i] = 0; continue; }
            var h0 = x[i] - x[i - 1], h1 = x[i + 1] - x[i], w1 = 2 * h1 + h0, w2 = h1 + 2 * h0;
            m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i]);
          }
          return function (v) {
            if (v <= x[0]) return y[0];
            if (v >= x[n - 1]) return y[n - 1];
            var k = 0; while (v > x[k + 1]) k++;
            var h = x[k + 1] - x[k], t = (v - x[k]) / h, t2 = t * t, t3 = t2 * t;
            return clamp01((2 * t3 - 3 * t2 + 1) * y[k] + (t3 - 2 * t2 + t) * h * m[k] + (-2 * t3 + 3 * t2) * y[k + 1] + (t3 - t2) * h * m[k + 1]);
          };
        }
        function table(fn) { var t = new Float32Array(1025); for (var i = 0; i <= 1024; i++) t[i] = fn(i / 1024); return t; }
        function look1(t, v) { var f = clamp01(v) * 1024, i = f | 0; return i >= 1024 ? t[1024] : t[i] + (t[i + 1] - t[i]) * (f - i); }

        /** The Light panel plus the master curves as one 0..1 curve that never turns back. */
        function toneTable(s) {
          var dh = (s.Dehaze || 0) / 100;
          var g = Math.pow(2, s.ev || 0), c = ((s.Contrast2012 || 0) + 35 * dh) / 100;
          var hi = (s.Highlights2012 || 0) / 100, sh = (s.Shadows2012 || 0) / 100;
          var wh = (s.Whites2012 || 0) / 100, bk = ((s.Blacks2012 || 0) - 20 * dh) / 100;
          var P = [s.ParametricShadows, s.ParametricDarks, s.ParametricLights, s.ParametricHighlights].map(function (v) { return (v || 0) / 100; });
          var anyP = P.some(function (v) { return v; }), sp = s.splits || [25, 50, 75];
          var a = sp[0] / 100, m = sp[1] / 100, b = sp[2] / 100;
          var hat = function (t, l, mid, r) { return t <= l || t >= r ? 0 : t < mid ? smooth(l, mid, t) : 1 - smooth(mid, r, t); };
          var pt = s.curve ? curveFn(s.curve) : null;
          var out = table(function (t) {
            if (g !== 1) {
              var x = toLin(t);
              x = g > 1 ? g * x / Math.sqrt(1 + (g * g - 1) * x * x) : g * x;    // brighter: white stays white, midtones move a full stop
              t = toEnc(x);
            }
            if (c) t += c * (c > 0 ? 0.95 : 0.8) * t * (1 - t) * (2 * t - 1);
            if (sh) t += sh * (sh > 0 ? 1.4 : 0.85) * t * Math.pow(1 - t, 3);
            if (hi) t += hi * (hi > 0 ? 0.85 : 1.2) * (1 - t) * t * t * t;
            if (wh) t += wh * 0.16 * t * t * t;
            if (bk) t += bk * 0.10 * Math.pow(1 - t, 4);
            t = clamp01(t);
            if (anyP) {
              t += 0.11 * (P[0] * hat(t, 0, a * 0.55, m) + P[1] * hat(t, 0, (a + m) / 2, b) + P[2] * hat(t, a, (m + b) / 2, 1) + P[3] * hat(t, m, b + (1 - b) * 0.45, 1));
              t = clamp01(t);
            }
            return pt ? pt(t) : t;
          });
          if (!s.curve || s.curve.every(function (p, i, all) { return !i || p[1] >= all[i - 1][1]; })) {
            for (var i = 1; i <= 1024; i++) if (out[i] < out[i - 1]) out[i] = out[i - 1];
          }
          return out;
        }
        /** One curve on all three channels with the hue kept (the way the DNG specification applies a tone curve). */
        function toneRgb(c, t) {
          var hi = c[0] >= c[1] ? (c[0] >= c[2] ? 0 : 2) : (c[1] >= c[2] ? 1 : 2);
          var lo = c[0] < c[1] ? (c[0] < c[2] ? 0 : 2) : (c[1] < c[2] ? 1 : 2);
          var H = look1(t, c[hi]), L = look1(t, c[lo]);
          if (hi === lo) { c[0] = c[1] = c[2] = H; return; }
          var mid = 3 - hi - lo, k = (c[mid] - c[lo]) / ((c[hi] - c[lo]) || 1);
          c[mid] = L + (H - L) * k; c[hi] = H; c[lo] = L;
        }
        /** Camera Calibration: the three primaries turned and stretched, as a matrix on linear light that keeps greys grey. */
        function calibMatrix(s) {
          var H = [s.RedHue, s.GreenHue, s.BlueHue].map(function (v) { return (v || 0) / 100; });
          var S = [s.RedSaturation, s.GreenSaturation, s.BlueSaturation].map(function (v) { return (v || 0) / 100; });
          if (!H.concat(S).some(function (v) { return v; })) return null;
          var P = [0, 1, 2].map(function (i) {
            var c = [0, 0, 0], up = (i + 1) % 3, dn = (i + 2) % 3;             // + turns red to orange, green to aqua, blue to purple
            c[i] = 1; c[H[i] > 0 ? up : dn] += 0.30 * Math.abs(H[i]);
            var y = (c[0] + c[1] + c[2]) / 3, k = 1 + 0.45 * S[i];
            return c.map(function (v) { return y + (v - y) * k; });
          });
          // White must stay white: solve P * w = 1 and scale the primaries by w (Cramer's rule).
          var det = function (a, b, c) { return a[0] * (b[1] * c[2] - b[2] * c[1]) - b[0] * (a[1] * c[2] - a[2] * c[1]) + c[0] * (a[1] * b[2] - a[2] * b[1]); };
          var one = [1, 1, 1], D = det(P[0], P[1], P[2]);
          if (Math.abs(D) < 1e-4) return null;
          var w = [det(one, P[1], P[2]) / D, det(P[0], one, P[2]) / D, det(P[0], P[1], one) / D];
          return [0, 1, 2].map(function (row) { return [P[0][row] * w[0], P[1][row] * w[1], P[2][row] * w[2]]; });
        }
        function rgb2hsl(c) {
          var r = c[0], g = c[1], b = c[2], mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
          if (d <= 1e-6) return [0, 0, l];
          return [(mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4) * 60, l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn), l];
        }
        function hsl2rgb(h, s, l) {
          h = h / 360; h -= Math.floor(h);
          var q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
          return [h + 1 / 3, h, h - 1 / 3].map(function (t) {
            t -= Math.floor(t);
            return t < 1 / 6 ? p + (q - p) * 6 * t : t < 0.5 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p;
          });
        }
        function bandSum(hue, vals) {
          var sum = 0;
          for (var i = 0; i < 8; i++) {
            if (!vals[i]) continue;
            var e = hue - CEN[i]; e -= 360 * Math.floor((e + 180) / 360);
            var w = e < 0 ? 1 + e / SPL[i] : 1 - e / SPR[i];
            if (w > 0) sum += w * vals[i];
          }
          return sum;
        }
        /** Colour of a grading wheel as an offset that does not change the brightness. */
        function wheel(hue, sat) {
          if (!sat) return null;
          var c = hsl2rgb(hue || 0, 1, 0.5), y = luma(c), k = 0.30 * sat / 100;
          return [(c[0] - y) * k, (c[1] - y) * k, (c[2] - y) * k];
        }

        /** All settings as one 3D LUT, in the shape lutParseCube returns. */
        function lrBuildLut(s, size, title) {
          var n = size || 33, N = n - 1, data = new Float32Array(n * n * n * 3), at = 0;
          var tone = toneTable(s), cal = calibMatrix(s), st = (s.ShadowTint || 0) / 100;
          var cv = [s.curveR, s.curveG, s.curveB].map(function (p) { return p ? table(curveFn(p)) : null; });
          var band = function (k) { var on = false, v = BANDS.map(function (b) { var x = (s[k + b] || 0) / 100; if (x) on = true; return x; }); return on ? v : null; };
          var mh = band('HueAdjustment'), ms = band('SaturationAdjustment'), ml = band('LuminanceAdjustment'), gm = band('GrayMixer');
          var wb = null, tp = (s.temp || 0) / 100, tn = (s.tint || 0) / 100;
          if (tp || tn) {
            wb = [1 + 0.28 * tp + 0.12 * tn, 1 - 0.30 * tn, 1 - 0.28 * tp + 0.12 * tn];       // same gains as the Desk's Temp / Tint
            var wl = 0.2126 * wb[0] + 0.7152 * wb[1] + 0.0722 * wb[2];
            wb = wb.map(function (v) { return v / wl; });
          }
          var sat = 1 + ((s.Saturation || 0) + 22 * (s.Dehaze || 0) / 100) / 100, vib = (s.Vibrance || 0) / 100;
          var gS = wheel(s.SplitToningShadowHue, s.SplitToningShadowSaturation), gH = wheel(s.SplitToningHighlightHue, s.SplitToningHighlightSaturation);
          var gM = wheel(s.ColorGradeMidtoneHue, s.ColorGradeMidtoneSat), gG = wheel(s.ColorGradeGlobalHue, s.ColorGradeGlobalSat);
          var lS = (s.ColorGradeShadowLum || 0) / 100, lM = (s.ColorGradeMidtoneLum || 0) / 100, lH = (s.ColorGradeHighlightLum || 0) / 100, lG = (s.ColorGradeGlobalLum || 0) / 100;
          var grade = !!(gS || gH || gM || gG || lS || lM || lH || lG), pivot = 0.5 - 0.25 * (s.SplitToningBalance || 0) / 100;

          for (var bi = 0; bi < n; bi++) for (var gi = 0; gi < n; gi++) for (var ri = 0; ri < n; ri++) {
            var c = [ri / N, gi / N, bi / N], i, y, h;
            if (wb || cal) {
              c = c.map(toLin);
              if (wb) for (i = 0; i < 3; i++) c[i] *= wb[i];
              if (cal) c = cal.map(function (r) { return r[0] * c[0] + r[1] * c[1] + r[2] * c[2]; });
              c = c.map(function (v) { return toEnc(clamp01(v)); });
            }
            if (st) { y = luma(c); h = st * 0.10 * Math.pow(1 - y, 3) * Math.min(1, y * 8); c[1] -= h; c[0] += h * 0.5; c[2] += h * 0.5; c = c.map(clamp01); }
            toneRgb(c, tone);
            for (i = 0; i < 3; i++) if (cv[i]) c[i] = look1(cv[i], c[i]);
            if (s.bw) {
              y = luma(c);
              if (gm) { h = rgb2hsl(c); y = clamp01(y + 0.35 * bandSum(h[0], gm) * Math.min(1, (Math.max(c[0], c[1], c[2]) - Math.min(c[0], c[1], c[2])) * 1.6)); }
              c = [y, y, y];
            } else {
              if (mh || ms || ml) {
                h = rgb2hsl(c);
                if (h[1] > 0) {
                  var sw = Math.min(1, h[1] * 4);                                    // near-greys have no clear colour: fade out
                  var dh = mh ? bandSum(h[0], mh) : 0, ds = ms ? bandSum(h[0], ms) : 0, dl = ml ? bandSum(h[0], ml) : 0;
                  c = hsl2rgb(h[0] + dh * 30 * sw, clamp01(h[1] * (1 + ds * sw)), clamp01(h[2] + dl * 0.3 * sw * Math.min(1, 4 * h[2] * (1 - h[2]))));
                }
              }
              if (vib) {
                var mx = Math.max(c[0], c[1], c[2]), mn = Math.min(c[0], c[1], c[2]), cs = mx > 0 ? (mx - mn) / mx : 0, f = 1 + vib * 0.8;
                if (vib > 0) {
                  h = rgb2hsl(c)[0];
                  f = 1 + vib * (1 - cs) * (1 - 0.45 * Math.max(0, 1 - Math.abs(h - 25) / 35));   // Vibrance goes easy on skin
                }
                y = luma(c); for (i = 0; i < 3; i++) c[i] = clamp01(y + (c[i] - y) * f);
              }
              if (sat !== 1) { y = luma(c); for (i = 0; i < 3; i++) c[i] = clamp01(y + (c[i] - y) * Math.max(0, sat)); }
            }
            if (grade) {
              y = luma(c);
              var wS = 1 - smooth(pivot - 0.38, pivot + 0.28, y), wH = smooth(pivot - 0.28, pivot + 0.38, y), wM = Math.max(0, 1 - Math.pow((y - 0.5) / 0.5, 2));
              var env = Math.min(1, 7 * y * (1 - y) + 0.12);                          // hardly any tint on pure black and white
              var lift = 0.18 * Math.min(1, 5 * y * (1 - y) + 0.1) * (lS * wS + lM * wM + lH * wH + lG);
              for (i = 0; i < 3; i++) {
                c[i] = clamp01(c[i] + lift + env * ((gS ? gS[i] * wS : 0) + (gH ? gH[i] * wH : 0) + (gM ? gM[i] * wM : 0) + (gG ? gG[i] : 0)));
              }
            }
            data[at++] = clamp01(c[0]); data[at++] = clamp01(c[1]); data[at++] = clamp01(c[2]);
          }
          return { title: title || '', size: n, data: data };
        }
        /** Largest change the LUT makes to any colour, 0..1. */
        function lrLutChange(lut) {
          var n = lut.size, N = n - 1, d = lut.data, mx = 0, k = 0;
          for (var b = 0; b < n; b++) for (var g = 0; g < n; g++) for (var r = 0; r < n; r++, k += 3) {
            mx = Math.max(mx, Math.abs(d[k] - r / N), Math.abs(d[k + 1] - g / N), Math.abs(d[k + 2] - b / N));
          }
          return mx;
        }

        // ---- The same look as Photographer Desk sliders ----
        // The Desk and the roving phones have sliders, no LUT. Copying Lightroom's numbers across is not enough: curves and
        // calibration have no slider there, and equal numbers do not move a photo equally far. So the numbers are only the start,
        // then the sliders are fitted (damped least squares) until the Desk's own maths (pbDevRef.dev) comes closest to the LUT,
        // on greys, skin tones and a spread of colours. Limits as in EDIT_ADJ_RANGES, netlify/lib/profiles-merge.mjs.
        var DESK_LIMITS = { b: [-60, 60], c: [-50, 50], hi: [-100, 40], sh: [-40, 100], wh: [-100, 100], bk: [-100, 100], tmp: [-100, 100], tnt: [-100, 100], w: [-50, 50], vib: [-100, 100], s: [-100, 60] };
        var MIX_LETTERS = ['r', 'o', 'y', 'g', 'a', 'b', 'p', 'm'];
        function deskSamples() {
          var out = [], i, j, k;
          for (i = 0; i <= 16; i++) out.push([i * 255 / 16, i * 255 / 16, i * 255 / 16, 2.2]);
          [12, 20, 28].forEach(function (h) { [0.25, 0.42, 0.58].forEach(function (sat) { [0.25, 0.42, 0.58, 0.74].forEach(function (l) { var c = hsl2rgb(h, sat, l); out.push([c[0] * 255, c[1] * 255, c[2] * 255, 1.6]); }); }); });
          for (i = 0; i < 12; i++) [0.35, 0.7].forEach(function (sat) { [0.25, 0.5, 0.72].forEach(function (l) { var c = hsl2rgb(i * 30, sat, l); out.push([c[0] * 255, c[1] * 255, c[2] * 255, 0.8]); }); });
          for (i = 0; i < 3; i++) for (j = 0; j < 3; j++) for (k = 0; k < 3; k++) out.push([i * 127.5, j * 127.5, k * 127.5, 0.4]);
          return out.map(function (c) { return [Math.round(c[0]), Math.round(c[1]), Math.round(c[2]), c[3]]; });
        }
        function solve(A, b) {                                                   // Gauss with pivoting, in place
          var n = b.length, i, j, k;
          for (i = 0; i < n; i++) {
            var p = i; for (j = i + 1; j < n; j++) if (Math.abs(A[j][i]) > Math.abs(A[p][i])) p = j;
            var ta = A[i]; A[i] = A[p]; A[p] = ta; var tb = b[i]; b[i] = b[p]; b[p] = tb;
            if (Math.abs(A[i][i]) < 1e-12) return null;
            for (j = i + 1; j < n; j++) { var f = A[j][i] / A[i][i]; if (!f) continue; for (k = i; k < n; k++) A[j][k] -= f * A[i][k]; b[j] -= f * b[i]; }
          }
          for (i = n - 1; i >= 0; i--) { for (j = i + 1; j < n; j++) b[i] -= A[i][j] * b[j]; b[i] /= A[i][i]; }
          return b;
        }
        function lrToDesk(s, ref) {
          var plain = {}; Object.keys(s).forEach(function (k) { if (k !== 'Dehaze') plain[k] = s[k]; });   // the Desk has its own Dehaze slider
          var lut = lrBuildLut(plain, 33), N = lut.size - 1, pts = deskSamples();
          // Target colours, read from the LUT between its points.
          var want = pts.map(function (c) {
            var f = [c[0] / 255 * N, c[1] / 255 * N, c[2] / 255 * N], lo = f.map(function (v) { return Math.min(N - 1, Math.floor(v)); }), o = [0, 0, 0];
            for (var m = 0; m < 8; m++) {
              var x = [m & 1, (m >> 1) & 1, m >> 2], w = 1;
              for (var i = 0; i < 3; i++) w *= x[i] ? f[i] - lo[i] : 1 - (f[i] - lo[i]);
              if (!w) continue;
              var at = (((lo[2] + x[2]) * lut.size + lo[1] + x[1]) * lut.size + lo[0] + x[0]) * 3;
              for (i = 0; i < 3; i++) o[i] += w * lut.data[at + i] * 255;
            }
            return o;
          });
          var keys = Object.keys(DESK_LIMITS), start = { b: (s.ev || 0) * 32 / 1.15, c: (s.Contrast2012 || 0) * 0.5, hi: s.Highlights2012, sh: s.Shadows2012, wh: s.Whites2012, bk: s.Blacks2012, tmp: s.temp, tnt: s.tint, vib: s.Vibrance, s: s.bw ? -100 : s.Saturation };
          MIX_LETTERS.forEach(function (l, i) {
            if (!s.bw) { keys.push('m' + l + 'h', 'm' + l + 's'); start['m' + l + 'h'] = s['HueAdjustment' + BANDS[i]]; start['m' + l + 's'] = s['SaturationAdjustment' + BANDS[i]]; }
            keys.push('m' + l + 'l'); start['m' + l + 'l'] = s.bw ? s['GrayMixer' + BANDS[i]] : s['LuminanceAdjustment' + BANDS[i]];
          });
          if (s.bw) keys = keys.filter(function (k) { return k !== 's' && k !== 'vib'; });
          var lim = function (k, v) { var r = DESK_LIMITS[k] || [-100, 100]; return Math.max(r[0], Math.min(r[1], v)); };
          var fixed = s.bw ? { s: -100 } : {};
          var x0 = keys.map(function (k) { return lim(k, start[k] || 0); }), x = x0.slice();
          var tones = {};                                                        // tone tables by slider values: most steps do not touch them
          var run = function (v) {
            var a = {}, k; for (k in fixed) a[k] = fixed[k];
            keys.forEach(function (n, i) { a[n] = v[i]; });
            var P = ref.prep(a), res = [], o = [0, 0, 0], tk = [a.b, a.c, a.hi, a.sh, a.wh, a.bk].join();
            if (tones[tk]) P.lut = tones[tk]; else { ref.toneFast(0, P); tones[tk] = P.lut; }
            pts.forEach(function (c, i) { ref.dev(c[0], c[1], c[2], P, 0.5, 0.5, null, o); for (var q = 0; q < 3; q++) res.push((o[q] - want[i][q]) * c[3]); });
            return res;
          };
          // Small pull back to Lightroom's own numbers, so a slider only moves away from them when that helps.
          var PULL = keys.map(function (k) { return k.charAt(0) === 'm' && k.length === 3 ? 0.10 : 0.04; });
          var cost = function (r, v) { var t = 0, i; for (i = 0; i < r.length; i++) t += r[i] * r[i]; for (i = 0; i < v.length; i++) t += Math.pow(PULL[i] * (v[i] - x0[i]), 2); return t; };
          var r = run(x), best = cost(r, x), damp = 1, n = keys.length, i, j, k;
          for (var it = 0; it < 14; it++) {
            var J = keys.map(function (_, q) { var y = x.slice(), d = x[q] + 2 > lim(keys[q], 1e9) ? -2 : 2; y[q] += d; var ry = run(y); return ry.map(function (v, z) { return (v - r[z]) / d; }); });
            var H = [], g = [];
            for (i = 0; i < n; i++) {
              H[i] = []; g[i] = -PULL[i] * PULL[i] * (x[i] - x0[i]);
              for (k = 0; k < r.length; k++) g[i] -= J[i][k] * r[k];
              for (j = 0; j < n; j++) { var t = 0; for (k = 0; k < r.length; k++) t += J[i][k] * J[j][k]; H[i][j] = t; }
            }
            var better = false;
            for (var tries = 0; tries < 5 && !better; tries++) {
              var A = H.map(function (row, a) { var c = row.slice(); c[a] += PULL[a] * PULL[a] + damp * (1 + 0.02 * row[a]); return c; });
              var step = solve(A, g.slice()); if (!step) break;
              var y = x.map(function (v, a) { return lim(keys[a], v + step[a]); }), ry = run(y), cy = cost(ry, y);
              if (cy < best) { better = true; var gain = (best - cy) / (best + 1e-9); x = y; r = ry; best = cy; damp = Math.max(1e-3, damp / 4); } else damp *= 6;
            }
            if (!better || gain < 0.002) break;
          }
          var adj = {}; for (k in fixed) adj[k] = fixed[k];
          keys.forEach(function (key, q) { var v = Math.round(x[q]); if (Math.abs(v) >= (key.length === 3 && key.charAt(0) === 'm' ? 2 : 1)) adj[key] = v; });
          var d = s.desk || {};
          if (d.cla) adj.cla = Math.max(-100, Math.min(100, Math.round(d.cla)));
          if (d.tex) adj.tex = Math.max(-100, Math.min(100, Math.round(d.tex)));
          if (s.Dehaze) adj.dhz = Math.max(-100, Math.min(100, Math.round(s.Dehaze)));
          if (d.vig) adj.vig = Math.max(-100, Math.min(100, Math.round(d.vig)));
          if (d.grn > 0) adj.grn = Math.min(100, Math.round(d.grn));
          // How far off it still is (0..255): average over all test colours, and the colour tint missing on greys.
          var sum = 0, tint = 0, P = ref.prep(adj), o = [0, 0, 0];
          P.vig = 0;
          pts.forEach(function (c, z) {
            ref.dev(c[0], c[1], c[2], P, 0.5, 0.5, null, o);
            sum += (Math.abs(o[0] - want[z][0]) + Math.abs(o[1] - want[z][1]) + Math.abs(o[2] - want[z][2])) / 3;
            if (z < 17) tint = Math.max(tint, Math.abs((o[0] - o[2]) - (want[z][0] - want[z][2])), Math.abs((o[0] - o[1]) - (want[z][0] - want[z][1])));
          });
          return { adj: adj, error: sum / pts.length, tint: tint, rough: sum / pts.length > 5 || tint > 12 };
        }

        // ---- Whole import ----
        // 'cube' | 'xmp' | 'tiff' | 'jpeg' | 'other', by what is in the file: a phone may hand over a file without its ending.
        async function lrSniff(file) {
          var h = await bytesOf(file, 0, 64);
          if ((h[0] === 0x49 && h[1] === 0x49 && h[2] === 0x2a) || (h[0] === 0x4d && h[1] === 0x4d && h[3] === 0x2a)) return 'tiff';
          if (h[0] === 0xff && h[1] === 0xd8) return 'jpeg';
          if (/^\uFEFF?\s*</.test(utf8(h))) return 'xmp';
          return h.indexOf(0) >= 0 ? 'other' : 'cube';
        }
        // What to tell the renter, by err.code.
        var LR_ERRORS = {
          'no-edits': 'That photo has no Lightroom edits saved in it, so there is no look to copy. In Lightroom, export the preset again as a DNG.',
          'profile': 'That file is a Lightroom profile, not a preset. Use the preset’s .dng or .xmp file.',
          'neutral': 'That preset has no colour or light changes the booth can use.',
          'photo': 'That is a normal photo, not a preset. On an iPad or iPhone, pick the DNG with “Choose Files”, not from Photos.',
          'unreadable': 'Could not read that preset. Use the .dng or .xmp file from Lightroom, unzipped.'
        };
        async function lrReadPreset(file, kind, forDesk) {
          kind = kind || await lrSniff(file);
          var text = kind === 'xmp' ? (file.size < 8 * 1024 * 1024 ? await file.text() : '') : kind === 'tiff' ? await xmpFromTiff(file) : '';
          if (!text && kind !== 'xmp') text = await xmpByScan(file);
          if (!text) throw lrError(kind === 'jpeg' ? 'photo' : kind === 'tiff' ? 'no-edits' : 'unreadable');
          var p;
          try { p = lrParseXmp(text); } catch (e) { throw e.code === 'no-edits' && kind === 'jpeg' ? lrError('photo') : e.code ? e : lrError('unreadable'); }
          p.lut = lrBuildLut(p.settings, 33, p.name);
          var dk = p.settings.desk, deskCan = forDesk && (dk.cla || dk.tex || dk.vig || dk.grn > 0);   // the Desk has sliders for these
          if (lrLutChange(p.lut) < 0.008 && !deskCan) { var ne = lrError('neutral'); ne.leftOut = p.leftOut; throw ne; }
          return p;
        }

        /** The message for a file that could not be used. */
        function lrErrorText(err) {
          var code = err && err.code;
          if (code === 'neutral' && err.leftOut && err.leftOut.length) return 'That preset only changes ' + err.leftOut.join(', ') + ', which the app can’t copy.';
          return LR_ERRORS[code] || LR_ERRORS.unreadable;
        }

        var api = {
          lrReadPreset: lrReadPreset, lrSniff: lrSniff, lrParseXmp: lrParseXmp, lrBuildLut: lrBuildLut, lrToDesk: lrToDesk, lrLutChange: lrLutChange, lrErrorText: lrErrorText
        };
        if (typeof module !== 'undefined' && module.exports) module.exports = api;
        if (root) Object.keys(api).forEach(function (k) { root[k] = api[k]; });
      })(typeof window !== 'undefined' ? window : null);
