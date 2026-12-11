      // ---- Calibrated Built-in Photographic Filters (3D LUT + Optical FX) ----
      // Single source of truth for built-in looks across Setup swatches, Setup preview,
      // live WebGL camera view, iOS native CIColorCube, captured photos, stickers, GIFs, and Video Guestbook.
      // Pure ES5 (`var` only at top level) so it works identically in booth.html and Node QA tests.
      (function (root) {
        var PB_BUILTIN_LUT_SIZE = 17;

        var PB_FILTER_ORDER = ['none', 'korean', 'bw', 'sepia', 'warm', 'cool', 'film', 'faded', 'retro', 'instant', 'noir'];

        var PB_FILTER_SPECS = {
          none: {
            label: 'Normal',
            chipLabel: 'None',
            desc: 'Original — true-to-camera colours, no filter.',
            vintage: false,
            css: '',
            fx: null
          },
          korean: {
            label: 'Korean',
            chipLabel: '✨ K-Film',
            desc: 'K-Film — bright, airy Korean 4-cut studio tone with luminous skin.',
            vintage: false,
            css: 'brightness(1.13) contrast(1.04) saturate(.94)',
            fx: { bloom: 0.14, vig: 0, grain: 0, leak: null }
          },
          bw: {
            label: 'B&W',
            chipLabel: 'B&W',
            desc: 'B&W — balanced classic portrait monochrome with flattering skin.',
            vintage: false,
            css: 'grayscale(1) contrast(1.12) brightness(1.03)',
            fx: null
          },
          sepia: {
            label: 'Sepia',
            chipLabel: 'Sepia',
            desc: 'Sepia — rich archival warm bronze monochrome with espresso shadows.',
            vintage: false,
            css: 'sepia(.92) contrast(1.10) brightness(.98) saturate(1.15)',
            fx: { grain: 4, vig: 0.22, leak: null }
          },
          warm: {
            label: 'Warm',
            chipLabel: 'Warm',
            desc: 'Warm — clean golden-hour sunlight with crisp natural contrast.',
            vintage: false,
            css: 'sepia(.22) saturate(1.26) contrast(1.05) brightness(1.03)',
            fx: null
          },
          cool: {
            label: 'Cool',
            chipLabel: 'Cool',
            desc: 'Cool — crisp Nordic daylight tones with clean airy whites.',
            vintage: false,
            css: 'saturate(.92) contrast(1.06) brightness(1.03) hue-rotate(14deg)',
            fx: null
          },
          film: {
            label: 'Film',
            chipLabel: 'Film',
            desc: 'Film — 35mm matte blacks, cool-olive shadows, creamy highlights & grain.',
            vintage: true,
            css: 'contrast(.96) brightness(1.02) sepia(.16) saturate(.92) hue-rotate(6deg)',
            fx: { grain: 18, grainChroma: 0.26, vig: 0.34, halation: 0.16, leak: null }
          },
          faded: {
            label: 'Faded',
            chipLabel: 'Faded',
            desc: 'Faded — sun-bleached high matte blacks & calm low-saturation print.',
            vintage: true,
            css: 'contrast(.78) brightness(1.12) saturate(.60)',
            fx: { grain: 5, grainChroma: 0.1, vig: 0.14, leak: null }
          },
          retro: {
            label: '70s',
            chipLabel: '70s',
            desc: '70s — golden amber print, teal blues, rust reds & fiery edge light leak.',
            vintage: true,
            css: 'sepia(.48) saturate(1.42) contrast(1.12) brightness(.99) hue-rotate(-14deg)',
            fx: { grain: 16, grainChroma: 0.30, vig: 0.44, halation: 0.14, leak: '70s' }
          },
          instant: {
            label: 'Instant',
            chipLabel: 'Instant',
            desc: 'Instant — dreamy Polaroid contrast, cool cyan shadows & creamy flash.',
            vintage: true,
            css: 'contrast(.88) brightness(1.07) saturate(.84) hue-rotate(12deg)',
            fx: { grain: 8, grainChroma: 0.15, vig: 0.28, leak: 'instant' }
          },
          noir: {
            label: 'Noir',
            chipLabel: 'Noir',
            desc: 'Noir — dramatic crushed blacks, silver-gelatin grain & darkroom vignette.',
            vintage: true,
            css: 'grayscale(1) contrast(1.62) brightness(.90)',
            fx: { grain: 26, grainChroma: 0, vig: 0.56, leak: null }
          }
        };

        function clamp01(x) { return x < 0 ? 0 : x > 1 ? 1 : x; }
        function lerp(a, b, t) { return a + (b - a) * t; }
        function smoothstep(e0, e1, x) {
          var t = clamp01((x - e0) / (e1 - e0));
          return t * t * (3 - 2 * t);
        }

        // Smooth Hermite S-curve centered at 0.5: s > 0 increases midtone contrast, s < 0 softens it.
        function applySCurve(x, s) {
          x = clamp01(x);
          if (!s) return x;
          var sc = x * x * (3 - 2 * x);
          if (s > 0) return lerp(x, sc, Math.min(1, s));
          // Negative s: gently lift lows & pull highs toward midtones for dreamy instant/faded look
          var soft = 0.5 + (x - 0.5) * (1 + s * 0.65);
          return clamp01(soft);
        }

        // Smooth tone mapping: black crush (optional), gamma, S-curve, matte black lift, highlight shoulder cap.
        function toneMap(x, p) {
          x = clamp01(x);
          if (p.crush > 0) {
            x = clamp01((x - p.crush) / (1 - p.crush));
          }
          if (p.gamma && p.gamma !== 1) {
            x = Math.pow(x, p.gamma);
          }
          if (p.sCurve) {
            x = applySCurve(x, p.sCurve);
            if (p.sCurve > 1) x = applySCurve(x, p.sCurve - 1);
          }
          // Gentle highlight roll-off above 0.80 when shoulder > 0
          if (p.shoulder > 0 && x > 0.78) {
            var over = (x - 0.78) / 0.22;
            var rolled = 1 - Math.exp(-over * (1 + p.shoulder * 1.4)) / Math.exp(0);
            var norm = 1 - Math.exp(-(1 + p.shoulder * 1.4));
            x = 0.78 + 0.22 * lerp(over, rolled / norm, p.shoulder);
          }
          var lo = p.blackLift || 0;
          var hi = p.whiteCap != null ? p.whiteCap : 1;
          return clamp01(lo + x * (hi - lo));
        }

        function rgbToHsl(r, g, b) {
          var max = r > g ? (r > b ? r : b) : (g > b ? g : b);
          var min = r < g ? (r < b ? r : b) : (g < b ? g : b);
          var l = (max + min) * 0.5;
          var d = max - min;
          if (d < 1e-6) return [0, 0, l];
          var s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
          var h;
          if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
          else if (max === g) h = ((b - r) / d + 2) / 6;
          else h = ((r - g) / d + 4) / 6;
          return [h * 360, s, l];
        }

        function hue2rgb(p, q, t) {
          if (t < 0) t += 1;
          if (t > 1) t -= 1;
          if (t < 1 / 6) return p + (q - p) * 6 * t;
          if (t < 1 / 2) return q;
          if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
          return p;
        }

        function hslToRgb(h, s, l, out) {
          h = ((h % 360) + 360) % 360 / 360;
          s = clamp01(s);
          l = clamp01(l);
          if (s < 1e-6) { out[0] = l; out[1] = l; out[2] = l; return out; }
          var q = l < 0.5 ? l * (1 + s) : l + s - l * s;
          var p = 2 * l - q;
          out[0] = hue2rgb(p, q, h + 1 / 3);
          out[1] = hue2rgb(p, q, h);
          out[2] = hue2rgb(p, q, h - 1 / 3);
          return out;
        }

        // Smooth raised-cosine bell centered at `centerDeg` with half-width `widthDeg`.
        function hueWeight(hDeg, centerDeg, widthDeg) {
          var diff = Math.abs(hDeg - centerDeg);
          if (diff > 180) diff = 360 - diff;
          if (diff >= widthDeg) return 0;
          var t = diff / widthDeg;
          return 0.5 * (1 + Math.cos(Math.PI * t));
        }

        function applySplitTone(r, g, b, sh, md, hi, out) {
          var y = clamp01(0.299 * r + 0.587 * g + 0.114 * b);
          var wS = Math.pow(1 - y, 2.15);
          var wM = Math.pow(4 * y * (1 - y), 1.2);
          var wH = Math.pow(y, 1.85);
          out[0] = clamp01(r + (sh ? sh[0] * wS : 0) + (md ? md[0] * wM : 0) + (hi ? hi[0] * wH : 0));
          out[1] = clamp01(g + (sh ? sh[1] * wS : 0) + (md ? md[1] * wM : 0) + (hi ? hi[1] * wH : 0));
          out[2] = clamp01(b + (sh ? sh[2] * wS : 0) + (md ? md[2] * wM : 0) + (hi ? hi[2] * wH : 0));
          return out;
        }

        function applySaturation(r, g, b, sat, out) {
          var y = 0.299 * r + 0.587 * g + 0.114 * b;
          out[0] = clamp01(y + (r - y) * sat);
          out[1] = clamp01(y + (g - y) * sat);
          out[2] = clamp01(y + (b - y) * sat);
          return out;
        }

        /**
         * Master analytic color grade for every built-in filter.
         * Input & output are 0..255 RGB (floating point; caller clamps/rounds).
         */
        function pbEvaluateFilterRgb(key, r255, g255, b255, out) {
          if (!key || key === 'none' || !PB_FILTER_SPECS[key]) {
            out[0] = r255; out[1] = g255; out[2] = b255;
            return out;
          }
          var r = clamp01(r255 / 255), g = clamp01(g255 / 255), b = clamp01(b255 / 255);
          var tmp = [r, g, b];
          var hsl, h, s, l, wSkin, wBlue, wGreen, wRed, wYel, y;

          if (key === 'bw') {
            // Classic portrait monochrome: slightly boosted red channel weight flatters skin tones.
            y = clamp01(0.37 * r + 0.52 * g + 0.11 * b);
            y = toneMap(y, { gamma: 0.95, sCurve: 0.18, blackLift: 0.0, whiteCap: 1.0 });
            out[0] = y * 255; out[1] = y * 255; out[2] = y * 255;
            return out;
          }

          if (key === 'noir') {
            // High-contrast silver-gelatin cinema monochrome: dramatic deep blacks + sculptural highlights.
            y = clamp01(0.44 * r + 0.44 * g + 0.12 * b);
            y = toneMap(y, { crush: 0.065, gamma: 1.02, sCurve: 0.84, blackLift: 0.0, whiteCap: 1.0 });
            out[0] = y * 255; out[1] = y * 255; out[2] = y * 255;
            return out;
          }

          if (key === 'sepia') {
            // Rich archival bronze-sepia duotone ramp: dark espresso shadows -> warm antique bronze -> ivory parchment.
            y = clamp01(0.34 * r + 0.54 * g + 0.12 * b);
            y = toneMap(y, { gamma: 0.98, sCurve: 0.18, blackLift: 0.035, whiteCap: 0.98 });
            if (y < 0.5) {
              var t0 = y * 2;
              tmp[0] = lerp(0.085, 0.59, t0);
              tmp[1] = lerp(0.052, 0.44, t0);
              tmp[2] = lerp(0.030, 0.27, t0);
            } else {
              var t1 = (y - 0.5) * 2;
              tmp[0] = lerp(0.59, 0.99, t1);
              tmp[1] = lerp(0.44, 0.93, t1);
              tmp[2] = lerp(0.27, 0.80, t1);
            }
            out[0] = tmp[0] * 255; out[1] = tmp[1] * 255; out[2] = tmp[2] * 255;
            return out;
          }

          if (key === 'korean') {
            // ✨ K-Film (Korean 4-cut studio): airy lifted exposure, clean pastel cool shadows, glowing porcelain-peach skin.
            hsl = rgbToHsl(r, g, b);
            h = hsl[0]; s = hsl[1]; l = hsl[2];
            var satMask = smoothstep(0.06, 0.28, s);
            wSkin = hueWeight(h, 24, 24) * satMask;
            wYel = hueWeight(h, 52, 22) * satMask;
            wBlue = hueWeight(h, 215, 40) * satMask;
            // Nudge skin subtly toward rosy peach & brighten; calm yellow indoor cast
            h += -3.5 * wSkin - 4.0 * wYel;
            s = clamp01(s * (1 - 0.14 * wSkin - 0.16 * wYel + 0.06 * wBlue));
            l = clamp01(l + 0.042 * wSkin + 0.025 * wBlue);
            hslToRgb(h, s, l, tmp);
            // Bright airy tone curve with soft highlight roll-off
            var kp = { gamma: 0.80, sCurve: 0.10, shoulder: 0.45, blackLift: 0.028, whiteCap: 0.995 };
            tmp[0] = toneMap(tmp[0], kp);
            tmp[1] = toneMap(tmp[1], kp);
            tmp[2] = toneMap(tmp[2], kp);
            // Clean cool-pastel shadows, airy rosy-peach midtones, crisp cool-cream whites
            applySplitTone(tmp[0], tmp[1], tmp[2], [-0.018, 0.004, 0.036], [0.024, 0.004, 0.018], [0.008, 0.010, 0.018], tmp);
            applySaturation(tmp[0], tmp[1], tmp[2], 0.95, tmp);
            out[0] = tmp[0] * 255; out[1] = tmp[1] * 255; out[2] = tmp[2] * 255;
            return out;
          }

          if (key === 'warm') {
            // Clean golden-hour sunlit look: true deep blacks, vibrant warm WB, zero vintage haze.
            var wp = { gamma: 0.96, sCurve: 0.12, blackLift: 0.0, whiteCap: 1.0 };
            tmp[0] = toneMap(r, wp);
            tmp[1] = toneMap(g, wp);
            tmp[2] = toneMap(b, wp);
            applySplitTone(tmp[0], tmp[1], tmp[2], [0.012, 0.002, -0.014], [0.044, 0.014, -0.042], [0.032, 0.016, -0.030], tmp);
            applySaturation(tmp[0], tmp[1], tmp[2], 1.11, tmp);
            out[0] = tmp[0] * 255; out[1] = tmp[1] * 255; out[2] = tmp[2] * 255;
            return out;
          }

          if (key === 'cool') {
            // Crisp Nordic / airy studio daylight: true deep blacks, clean blue-cyan balance, healthy skin protection.
            hsl = rgbToHsl(r, g, b);
            h = hsl[0]; s = hsl[1]; l = hsl[2];
            wSkin = hueWeight(h, 24, 24) * smoothstep(0.08, 0.30, s);
            var cp = { gamma: 0.97, sCurve: 0.14, blackLift: 0.0, whiteCap: 1.0 };
            tmp[0] = toneMap(r, cp);
            tmp[1] = toneMap(g, cp);
            tmp[2] = toneMap(b, cp);
            // Protect skin band partially from cold blue shift so faces stay healthy
            var coldScale = 1 - 0.42 * wSkin;
            applySplitTone(
              tmp[0], tmp[1], tmp[2],
              [-0.036 * coldScale, 0.006, 0.062 * coldScale],
              [-0.048 * coldScale, 0.008, 0.066 * coldScale],
              [-0.026 * coldScale, 0.010, 0.042 * coldScale],
              tmp
            );
            applySaturation(tmp[0], tmp[1], tmp[2], 0.94, tmp);
            out[0] = tmp[0] * 255; out[1] = tmp[1] * 255; out[2] = tmp[2] * 255;
            return out;
          }

          if (key === 'film') {
            // Authentic 35mm color negative (Kodak Portra 400 / Fuji C200):
            // Matte lifted blacks (~18/255) + cool emerald-olive shadows + creamy warm highlights + analog S-curve.
            hsl = rgbToHsl(r, g, b);
            h = hsl[0]; s = hsl[1]; l = hsl[2];
            var smF = smoothstep(0.06, 0.26, s);
            wGreen = hueWeight(h, 125, 46) * smF;
            wBlue = hueWeight(h, 220, 40) * smF;
            wRed = hueWeight(h, 358, 22) * smF;
            wSkin = hueWeight(h, 26, 22) * smF;
            // Greens shift to rich Fuji emerald-forest; blues calm toward steel; skin stays naturally warm-peachy
            h += 16 * wGreen - 6 * wBlue + 3 * wRed;
            s = clamp01(s * (1 - 0.20 * wGreen - 0.18 * wBlue - 0.05 * wSkin));
            l = clamp01(l - 0.038 * wGreen + 0.014 * wSkin);
            hslToRgb(h, s, l, tmp);

            var fp = { gamma: 0.98, sCurve: 0.28, shoulder: 0.48, blackLift: 0.075, whiteCap: 0.955 };
            tmp[0] = toneMap(tmp[0], fp);
            tmp[1] = toneMap(tmp[1], fp);
            tmp[2] = toneMap(tmp[2], fp);
            // Signature 35mm split tone: cool emerald-olive shadows, warm analog midtones, creamy ivory-warm highlights
            applySplitTone(tmp[0], tmp[1], tmp[2], [-0.046, 0.036, 0.010], [0.020, 0.008, -0.018], [0.042, 0.026, -0.044], tmp);
            applySaturation(tmp[0], tmp[1], tmp[2], 0.91, tmp);
            out[0] = tmp[0] * 255; out[1] = tmp[1] * 255; out[2] = tmp[2] * 255;
            return out;
          }

          if (key === 'retro') {
            // Unmistakable 1970s Kodachrome / vintage print:
            // Golden amber cast, dusty teal-cyan blues, olive-moss greens, burnt rust-orange reds, warm faded shadows.
            hsl = rgbToHsl(r, g, b);
            h = hsl[0]; s = hsl[1]; l = hsl[2];
            var smR = smoothstep(0.06, 0.24, s);
            wBlue = hueWeight(h, 220, 44) * smR;
            wGreen = hueWeight(h, 118, 46) * smR;
            wRed = hueWeight(h, 0, 22) * smR;
            wSkin = hueWeight(h, 26, 20) * smR;
            wYel = hueWeight(h, 48, 22) * smR;
            // Signature 70s dye shifts: blue -> vintage teal, green -> 70s olive/avocado, red -> burnt rust-orange
            h += -28 * wBlue - 26 * wGreen + 13 * wRed - 4 * wYel;
            s = clamp01(s * (1 - 0.28 * wBlue - 0.22 * wGreen + 0.14 * wRed + 0.10 * wYel - 0.10 * wSkin));
            l = clamp01(l - 0.045 * wBlue - 0.035 * wGreen);
            hslToRgb(h, s, l, tmp);

            var rp = { gamma: 0.99, sCurve: 0.28, shoulder: 0.45, blackLift: 0.065, whiteCap: 0.945 };
            tmp[0] = toneMap(tmp[0], rp);
            tmp[1] = toneMap(tmp[1], rp);
            tmp[2] = toneMap(tmp[2], rp);
            // Warm mahogany-brown shadows, rich golden-amber midtones, vintage butter-gold highlights (gentle on skin blue floor)
            var skinGuard = 1 - 0.28 * wSkin;
            applySplitTone(
              tmp[0], tmp[1], tmp[2],
              [0.042, 0.014, -0.040 * skinGuard],
              [0.076, 0.026, -0.088 * skinGuard],
              [0.056, 0.032, -0.082 * skinGuard],
              tmp
            );
            applySaturation(tmp[0], tmp[1], tmp[2], 1.06, tmp);
            out[0] = tmp[0] * 255; out[1] = tmp[1] * 255; out[2] = tmp[2] * 255;
            return out;
          }

          if (key === 'instant') {
            // Polaroid 600 / SX-70 / Instax look:
            // Dreamy soft contrast, distinct cool cyan-teal shadows, creamy warm-blush highlights, nostalgic dye curve.
            hsl = rgbToHsl(r, g, b);
            h = hsl[0]; s = hsl[1]; l = hsl[2];
            var smI = smoothstep(0.06, 0.25, s);
            wGreen = hueWeight(h, 120, 44) * smI;
            wBlue = hueWeight(h, 218, 40) * smI;
            wRed = hueWeight(h, 355, 24) * smI;
            h += 14 * wGreen - 12 * wBlue - 6 * wRed;
            s = clamp01(s * (1 - 0.26 * wGreen - 0.10 * wBlue - 0.08 * wRed));
            l = clamp01(l + 0.028 * wBlue);
            hslToRgb(h, s, l, tmp);

            var ip = { gamma: 0.93, sCurve: -0.08, shoulder: 0.35, blackLift: 0.078, whiteCap: 0.962 };
            tmp[0] = toneMap(tmp[0], ip);
            tmp[1] = toneMap(tmp[1], ip);
            tmp[2] = toneMap(tmp[2], ip);
            // Signature Polaroid chemical split: distinctly cool cyan-blue shadows + creamy warm-magenta highlights
            applySplitTone(tmp[0], tmp[1], tmp[2], [-0.064, 0.036, 0.098], [0.004, 0.012, 0.022], [0.060, 0.014, 0.036], tmp);
            applySaturation(tmp[0], tmp[1], tmp[2], 0.90, tmp);
            out[0] = tmp[0] * 255; out[1] = tmp[1] * 255; out[2] = tmp[2] * 255;
            return out;
          }

          if (key === 'faded') {
            // Editorial sun-bleached matte film: highest lifted matte blacks (~43/255), soft ceiling, calm low-chroma slate.
            var fdp = { gamma: 0.95, sCurve: -0.10, shoulder: 0.28, blackLift: 0.145, whiteCap: 0.915 };
            tmp[0] = toneMap(r, fdp);
            tmp[1] = toneMap(g, fdp);
            tmp[2] = toneMap(b, fdp);
            applySaturation(tmp[0], tmp[1], tmp[2], 0.46, tmp);
            applySplitTone(tmp[0], tmp[1], tmp[2], [0.008, 0.008, 0.018], [0.008, 0.006, 0.004], [0.012, 0.010, 0.002], tmp);
            out[0] = tmp[0] * 255; out[1] = tmp[1] * 255; out[2] = tmp[2] * 255;
            return out;
          }

          out[0] = r255; out[1] = g255; out[2] = b255;
          return out;
        }

        // ---- Lazy 17x17x17 3D LUT cache for built-in looks ----
        var _builtinLutCache = {};
        function pbBuiltinLutData(key) {
          if (!key || key === 'none' || !PB_FILTER_SPECS[key]) return null;
          if (_builtinLutCache[key]) return _builtinLutCache[key];
          var size = PB_BUILTIN_LUT_SIZE;
          var maxI = size - 1;
          var w = size * size, h = size;
          var bytes = new Uint8Array(size * size * size * 3);
          var rgba = new Uint8Array(w * h * 4);
          var tmp = [0, 0, 0], idx = 0;
          for (var b = 0; b < size; b++) {
            var b255 = (b / maxI) * 255;
            for (var g = 0; g < size; g++) {
              var g255 = (g / maxI) * 255;
              for (var r = 0; r < size; r++) {
                var r255 = (r / maxI) * 255;
                pbEvaluateFilterRgb(key, r255, g255, b255, tmp);
                var rr = Math.max(0, Math.min(255, Math.round(tmp[0])));
                var gg = Math.max(0, Math.min(255, Math.round(tmp[1])));
                var bb = Math.max(0, Math.min(255, Math.round(tmp[2])));
                bytes[idx++] = rr;
                bytes[idx++] = gg;
                bytes[idx++] = bb;
                var x = b * size + r;
                var dst = (g * w + x) * 4;
                rgba[dst] = rr;
                rgba[dst + 1] = gg;
                rgba[dst + 2] = bb;
                rgba[dst + 3] = 255;
              }
            }
          }
          var packed = { size: size, bytes: bytes, width: w, height: h, rgba: rgba };
          _builtinLutCache[key] = packed;
          return packed;
        }

        function pbFilterSpec(key) {
          return (key && PB_FILTER_SPECS[key]) ? PB_FILTER_SPECS[key] : null;
        }

        function pbFilterFx(key) {
          var s = pbFilterSpec(key);
          return s ? (s.fx || null) : null;
        }

        function pbFilterDesc(key) {
          var s = pbFilterSpec(key);
          return s ? s.desc : '';
        }

        function pbLeakModeCode(leak) {
          if (leak === '70s' || leak === true) return 1;
          if (leak === 'instant') return 2;
          return 0;
        }

        // Apply resolution-independent organic film grain onto an RGBA pixel buffer (in-place).
        // Uses triangular noise weighted toward midtones so shadows and bright highlights stay clean.
        function pbApplyOrganicGrain(data, w, h, strength, chromaAmt, seedInit) {
          if (!data || !w || !h || !strength) return;
          var seed = (seedInit != null ? seedInit : ((w * 73856093) ^ (h * 19349663) ^ 0x9e3779b9)) >>> 0;
          if (!seed) seed = 0x6d2b79f5;
          var cAmt = chromaAmt || 0;
          // Mild clumping on high-res photos so 35mm grain stays visible instead of vanishing into 1px dust
          var clump = Math.max(1, Math.min(3, Math.round(Math.max(w, h) / 720)));
          if (clump === 1) {
            for (var i = 0; i < data.length; i += 4) {
              var r = data[i], g = data[i + 1], b = data[i + 2];
              var lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
              var midW = 0.34 + 0.66 * (4 * lum * (1 - lum));
              seed ^= (seed << 13); seed ^= (seed >>> 17); seed ^= (seed << 5);
              var u1 = (seed & 255) / 255;
              seed ^= (seed << 13); seed ^= (seed >>> 17); seed ^= (seed << 5);
              var u2 = (seed & 255) / 255;
              var n = (u1 + u2 - 1) * strength * midW;
              if (cAmt > 0) {
                var cBias = (((seed >>> 8) & 255) / 127.5 - 1) * strength * cAmt * midW;
                data[i] = r + n + cBias * 0.8;
                data[i + 1] = g + n - cBias * 0.25;
                data[i + 2] = b + n - cBias * 0.7;
              } else {
                data[i] = r + n;
                data[i + 1] = g + n;
                data[i + 2] = b + n;
              }
            }
          } else {
            var gw = Math.ceil(w / clump), gh = Math.ceil(h / clump);
            var gBuf = new Float32Array(gw * gh);
            var cBuf = cAmt > 0 ? new Float32Array(gw * gh) : null;
            for (var gi = 0; gi < gw * gh; gi++) {
              seed ^= (seed << 13); seed ^= (seed >>> 17); seed ^= (seed << 5);
              var a1 = (seed & 255) / 255;
              seed ^= (seed << 13); seed ^= (seed >>> 17); seed ^= (seed << 5);
              var a2 = (seed & 255) / 255;
              gBuf[gi] = (a1 + a2 - 1) * strength;
              if (cBuf) cBuf[gi] = (((seed >>> 8) & 255) / 127.5 - 1) * strength * cAmt;
            }
            for (var y = 0; y < h; y++) {
              var rowOff = y * w * 4;
              var gRow = Math.floor(y / clump) * gw;
              for (var x = 0; x < w; x++) {
                var pi = rowOff + x * 4;
                var idx = gRow + Math.floor(x / clump);
                var pr = data[pi], pg = data[pi + 1], pb = data[pi + 2];
                var l2 = (0.299 * pr + 0.587 * pg + 0.114 * pb) / 255;
                var mw = 0.34 + 0.66 * (4 * l2 * (1 - l2));
                var gn = gBuf[idx] * mw;
                if (cBuf) {
                  var cb = cBuf[idx] * mw;
                  data[pi] = pr + gn + cb * 0.8;
                  data[pi + 1] = pg + gn - cb * 0.25;
                  data[pi + 2] = pb + gn - cb * 0.7;
                } else {
                  data[pi] = pr + gn;
                  data[pi + 1] = pg + gn;
                  data[pi + 2] = pb + gn;
                }
              }
            }
          }
        }

        // Apply subtle highlight halation (warm 35mm glow) or airy bloom (K-Film) on a 2D canvas.
        function pbApplyGlow2d(ctx, c, fx, releaseFn) {
          if (!ctx || !c || !fx || !(fx.halation || fx.bloom)) return;
          if (typeof document === 'undefined' || !document.createElement) return;
          var w = c.width, h = c.height;
          if (w < 16 || h < 16) return;
          var sw = Math.max(8, Math.round(w / 14)), sh = Math.max(8, Math.round(h / 14));
          var tmp = document.createElement('canvas');
          tmp.width = sw; tmp.height = sh;
          try {
            var tx = tmp.getContext('2d');
            if (!tx) return;
            tx.imageSmoothingEnabled = true;
            tx.imageSmoothingQuality = 'high';
            tx.drawImage(c, 0, 0, sw, sh);
            // Isolate bright highlights cleanly so shadows stay untouched
            var im = tx.getImageData(0, 0, sw, sh), d = im.data;
            var isHal = !!(fx.halation);
            var thr = isHal ? 172 : 160;
            for (var i = 0; i < d.length; i += 4) {
              var lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
              if (lum <= thr) {
                d[i] = 0; d[i + 1] = 0; d[i + 2] = 0;
              } else {
                var k = (lum - thr) / (255 - thr);
                k = k * k;
                if (isHal) {
                  // Warm reddish-amber 35mm emulsion halation
                  d[i] = Math.min(255, d[i] * k * 1.15);
                  d[i + 1] = Math.min(255, d[i + 1] * k * 0.56);
                  d[i + 2] = Math.min(255, d[i + 2] * k * 0.26);
                } else {
                  // Airy porcelain K-Film highlight bloom
                  d[i] = Math.min(255, d[i] * k * 1.04);
                  d[i + 1] = Math.min(255, d[i + 1] * k * 0.98);
                  d[i + 2] = Math.min(255, d[i + 2] * k * 1.02);
                }
              }
            }
            tx.putImageData(im, 0, 0);
            ctx.save();
            ctx.globalCompositeOperation = 'screen';
            ctx.globalAlpha = isHal ? fx.halation : fx.bloom;
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';
            ctx.drawImage(tmp, 0, 0, w, h);
            ctx.restore();
          } finally {
            if (typeof releaseFn === 'function') releaseFn(tmp);
            else { try { tmp.width = 0; tmp.height = 0; } catch (e) { } }
          }
        }

        // Apply distinct vignette + light leak / flash overlays onto a 2D canvas.
        function pbApplyOpticalOverlay2d(ctx, w, h, fx) {
          if (!ctx || !w || !h || !fx) return;
          var diag = Math.sqrt(w * w + h * h) / 2;
          ctx.save();
          if (fx.vig && fx.vig > 0) {
            var vg = ctx.createRadialGradient(w / 2, h / 2, diag * 0.35, w / 2, h / 2, diag);
            vg.addColorStop(0, 'rgba(0,0,0,0)');
            vg.addColorStop(1, 'rgba(0,0,0,' + fx.vig + ')');
            ctx.fillStyle = vg;
            ctx.fillRect(0, 0, w, h);
          }
          var leakMode = pbLeakModeCode(fx.leak);
          if (leakMode === 1) {
            // 70s unmistakable fiery amber-red left-edge light leak + soft golden bottom-right warmth
            ctx.globalCompositeOperation = 'screen';
            var eg = ctx.createLinearGradient(0, h * 0.2, w * 0.42, h * 0.38);
            eg.addColorStop(0, 'rgba(255, 86, 22, 0.52)');
            eg.addColorStop(0.32, 'rgba(255, 148, 42, 0.30)');
            eg.addColorStop(0.68, 'rgba(255, 180, 68, 0.08)');
            eg.addColorStop(1, 'rgba(255, 160, 50, 0)');
            ctx.fillStyle = eg;
            ctx.fillRect(0, 0, w, h);

            var streak = ctx.createRadialGradient(w * 0.05, h * 0.14, 0, w * 0.05, h * 0.14, diag * 0.85);
            streak.addColorStop(0, 'rgba(255, 184, 76, 0.40)');
            streak.addColorStop(0.45, 'rgba(255, 96, 30, 0.18)');
            streak.addColorStop(1, 'rgba(255, 96, 30, 0)');
            ctx.fillStyle = streak;
            ctx.fillRect(0, 0, w, h);

            var br = ctx.createRadialGradient(w * 0.98, h * 0.92, 0, w * 0.98, h * 0.92, diag * 0.65);
            br.addColorStop(0, 'rgba(245, 130, 42, 0.22)');
            br.addColorStop(1, 'rgba(245, 130, 42, 0)');
            ctx.fillStyle = br;
            ctx.fillRect(0, 0, w, h);
          } else if (leakMode === 2) {
            // Instant Polaroid: soft center flash pop + dreamy cool cyan/blush corner veil (no orange 70s leak)
            ctx.globalCompositeOperation = 'screen';
            var fl = ctx.createRadialGradient(w * 0.5, h * 0.46, 0, w * 0.5, h * 0.46, diag * 0.72);
            fl.addColorStop(0, 'rgba(255, 248, 236, 0.13)');
            fl.addColorStop(0.6, 'rgba(255, 245, 232, 0.04)');
            fl.addColorStop(1, 'rgba(255, 245, 232, 0)');
            ctx.fillStyle = fl;
            ctx.fillRect(0, 0, w, h);

            var tl = ctx.createRadialGradient(0, h * 0.12, 0, 0, h * 0.12, diag * 0.85);
            tl.addColorStop(0, 'rgba(32, 135, 152, 0.18)');
            tl.addColorStop(1, 'rgba(32, 135, 152, 0)');
            ctx.fillStyle = tl;
            ctx.fillRect(0, 0, w, h);

            var mr = ctx.createRadialGradient(w, h * 0.85, 0, w, h * 0.85, diag * 0.80);
            mr.addColorStop(0, 'rgba(175, 92, 150, 0.15)');
            mr.addColorStop(1, 'rgba(175, 92, 150, 0)');
            ctx.fillStyle = mr;
            ctx.fillRect(0, 0, w, h);
          }
          ctx.restore();
        }

        // Build WebGL uniform pack from an optical FX spec (or null for pure LUT).
        function pbGlFxUniforms(fx, seed) {
          if (!fx) return null;
          return {
            vig: fx.vig || 0,
            leakMode: pbLeakModeCode(fx.leak),
            grain: fx.grain ? (fx.grain / 255) : 0,
            seed: seed != null ? seed : 1.0
          };
        }

        var api = {
          PB_BUILTIN_LUT_SIZE: PB_BUILTIN_LUT_SIZE,
          PB_FILTER_ORDER: PB_FILTER_ORDER,
          PB_FILTER_SPECS: PB_FILTER_SPECS,
          pbEvaluateFilterRgb: pbEvaluateFilterRgb,
          pbBuiltinLutData: pbBuiltinLutData,
          pbFilterSpec: pbFilterSpec,
          pbFilterFx: pbFilterFx,
          pbFilterDesc: pbFilterDesc,
          pbLeakModeCode: pbLeakModeCode,
          pbApplyOrganicGrain: pbApplyOrganicGrain,
          pbApplyGlow2d: pbApplyGlow2d,
          pbApplyOpticalOverlay2d: pbApplyOpticalOverlay2d,
          pbGlFxUniforms: pbGlFxUniforms
        };

        if (typeof module !== 'undefined' && module.exports) module.exports = api;
        if (root) {
          Object.keys(api).forEach(function (k) { root[k] = api[k]; });
        }
      })(typeof window !== 'undefined' ? window : null);
