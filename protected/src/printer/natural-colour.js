      // ---- Natural print colour (Lightness & Colour Correction, "Natural colour" switch) ----
      // The old formula (printAdjust, classic) adds the same amount to every pixel, so a fix for the faces moves the backdrop too:
      // Green -18 took the green tint off the skin and also turned a teal curtain blue (L8050 client, Dec 2026).
      // This engine works like a photo editor instead:
      //  - Lightness, Red, Green, Blue are smooth curves fixed at black and white: midtones move, paper white and black stay put.
      //  - Red / Green / Blue act fully on skin and on near-neutral tones (white shirts, greys), and only a little on strong
      //    colours that are not skin (a teal curtain, the frame's cartoon art), so the backdrop keeps its colour.
      //  - Face brightness and Skin warmth change skin-coloured pixels only. Skin hue (the Magenta / Hue slider) also acts on skin only.
      //  - Contrast is a gentle S curve on brightness: midtones get more depth, black and paper white stay put, colours keep their hue.
      //  - Saturation is vibrance: + lifts dull colours more than strong ones and goes easy on skin; - calms strong colours most.
      // Pure ES5 with `var` only (it is pasted into the booth script, and Node tests require() it). A named function, so the print page
      // worker (printer/page-worker.js) can run a copy of it.
      function pbNaturalFactory(root) {
        function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
        function num(v) { v = Number(v); return isFinite(v) ? clamp(Math.round(v), -100, 100) : 0; }
        function smooth(e0, e1, x) { var t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); }

        // Which formula a saved setting uses. Settings saved before the switch existed have no engine: if they hold values they
        // keep the old formula, so nobody's prints change on update; empty settings start on the natural one.
        function pbAdjEngine(a) {
          if (!a) return 'natural';
          if (a.engine === 'natural' || a.engine === 'classic') return a.engine;
          return (a.brightness || a.red || a.green || a.blue || a.hue || a.sat) ? 'classic' : 'natural';
        }

        // Skin weight 0..1 by colour (same rules as the Photographer Desk's deskSkinWeight, a little wider so skin that the printer
        // turned yellow-green or that sits in shade still counts). Rejects white shirts, teal/blue backdrops, grey and black.
        function pbNatSkinWeight(r, g, b) {
          if (r <= g || r <= b) return 0;
          var mx = r, mn = g < b ? g : b, ch = mx - mn;
          if (ch < 12) return 0;
          var f = 1.2;
          var y = 0.299 * r + 0.587 * g + 0.114 * b, ylo = 34;
          if (y < ylo || y > 250) return 0;
          var hue = 60 * (g - b) / ch;              // red is the max channel: -60..60
          var hLo = 8 * f, hCore = 33, hFall = 7;
          var wh = hue < 0 ? (hue > -hLo ? 1 + hue / hLo : 0) : hue <= hCore ? 1 : hue < hCore + hFall ? (hCore + hFall - hue) / hFall : 0;
          if (!wh) return 0;
          var sat = ch / mx, sMin = 0.10, sFull = 0.17, sTop = 0.66;
          var ws = sat < sFull ? Math.max(0, (sat - sMin) / (sFull - sMin)) : sat <= sTop ? 1 : Math.max(0, (sTop + 0.12 - sat) / 0.12);
          if (!ws) return 0;
          var cr = 0.5 * r - 0.4187 * g - 0.0813 * b, crMin = 7, crFull = 12;
          var wcr = cr < crFull ? Math.max(0, (cr - crMin) / (crFull - crMin)) : 1;
          if (!wcr) return 0;
          var wy = y < ylo + 30 ? (y - ylo) / 30 : y > 238 ? (250 - y) / 12 : 1;
          return wh * ws * wcr * wy;
        }
        // How much of the Red / Green / Blue balance a colour takes: all of it for skin and near-neutral tones, 20% for strong
        // colours that are not skin.
        // Near-white (paper white, a white shirt) takes about half, so a strong balance never tints white clothes.
        function pbNatBalanceWeight(r, g, b, ws) {
          var mx = Math.max(r, g, b), mn = Math.min(r, g, b), c = (mx - mn) / 255;
          var keep = (1 - 0.8 * smooth(0.07, 0.30, c)) * (1 - 0.5 * smooth(200, 245, 0.299 * r + 0.587 * g + 0.114 * b));
          return ws > keep ? ws : keep;
        }

        // 32x32x32 tables of the two weights (5 bits per channel). They do not depend on the settings, so they are made once.
        var _natW = null;
        function natWeights() {
          if (_natW) return _natW;
          var S = new Float32Array(32768), B = new Float32Array(32768), r, g, b, i, rv, gv, bv;
          for (r = 0; r < 32; r++) for (g = 0; g < 32; g++) for (b = 0; b < 32; b++) {
            i = (r << 10) | (g << 5) | b; rv = r * 8 + 4; gv = g * 8 + 4; bv = b * 8 + 4;
            S[i] = pbNatSkinWeight(rv, gv, bv);
            B[i] = pbNatBalanceWeight(rv, gv, bv, S[i]);
          }
          _natW = { S: S, B: B };
          return _natW;
        }

        // A smooth curve fixed at 0 and 255 that moves the middle grey by `mid` (-0.25..0.25 of full scale). Returned as the
        // change in levels for each input level (so a weight can scale it).
        function natCurveDelta(mid) {
          var d = new Float32Array(256), k, v;
          mid = clamp(mid, -0.25, 0.25);
          if (!mid) return null;
          for (k = 0; k < 256; k++) { v = k / 255; d[k] = mid * 4 * v * (1 - v) * 255; }
          return d;
        }
        // Contrast: an S curve fixed at 0, middle grey and 255, as the change in levels for each brightness level. Full = 1.4x in the middle.
        function natContrastDelta(c) {
          if (!c) return null;
          var d = new Float32Array(256), k, v;
          for (k = 0; k < 256; k++) { v = k / 255; d[k] = c / 100 * 0.8 * v * (1 - v) * (2 * v - 1) * 255; }
          return d;
        }
        function natPlan(a) {
          var L = num(a.brightness), R = num(a.red), G = num(a.green), U = num(a.blue), H = num(a.hue), S = num(a.sat);
          var F = num(a.face), W = num(a.warm);
          return {
            light: natCurveDelta(L / 100 * 0.5),       // +5 lifts middle grey ~6 levels; +50 and up = the most (+64)
            red: natCurveDelta(R / 100 * 0.6), green: natCurveDelta(G / 100 * 0.6), blue: natCurveDelta(U / 100 * 0.6),
            face: natCurveDelta(F / 100 * 0.4),
            warm: natCurveDelta(W / 100 * 0.15),
            hueRad: -H * 0.15 * Math.PI / 180,          // up to 15 degrees, on skin only
            sat: S / 100,
            contrast: natContrastDelta(num(a.contrast))
          };
        }
        function natHasAny(a) {
          return !!(a && (num(a.brightness) || num(a.red) || num(a.green) || num(a.blue) || num(a.hue) || num(a.sat) || num(a.face) || num(a.warm) || num(a.contrast)));
        }

        // Applies the natural engine to RGBA pixel data in place.
        function pbNaturalColour(d, a) {
          if (!d || !natHasAny(a)) return d;
          var P = natPlan(a), Wt = natWeights(), WS = Wt.S, WB = Wt.B;
          var dR = P.red, dG = P.green, dB = P.blue, dL = P.light, dF = P.face, dW = P.warm, sat = P.sat, dC = P.contrast;
          var useBal = !!(dR || dG || dB), useHue = !!P.hueRad;
          var M = null;
          if (useHue) {
            var c = Math.cos(P.hueRad), s = Math.sin(P.hueRad);
            M = [0.213 + c * 0.787 - s * 0.213, 0.715 - c * 0.715 - s * 0.715, 0.072 - c * 0.072 + s * 0.928,
              0.213 - c * 0.213 + s * 0.143, 0.715 + c * 0.285 + s * 0.140, 0.072 - c * 0.072 - s * 0.283,
              0.213 - c * 0.213 - s * 0.787, 0.715 - c * 0.715 + s * 0.715, 0.072 + c * 0.928 + s * 0.072];
          }
          var n = d.length, i, r, g, b, r0, g0, b0, ix, ws, wb, t, ri, gi, bi, y, k, mx, mn;
          for (i = 0; i < n; i += 4) {
            r = r0 = d[i]; g = g0 = d[i + 1]; b = b0 = d[i + 2];
            ix = ((r0 >> 3) << 10) | ((g0 >> 3) << 5) | (b0 >> 3);
            ws = WS[ix];
            if (useBal) {
              wb = WB[ix];
              if (dR) r += wb * dR[r0];
              if (dG) g += wb * dG[g0];
              if (dB) b += wb * dB[b0];
            }
            if (useHue && ws > 0) {
              ri = M[0] * r + M[1] * g + M[2] * b; gi = M[3] * r + M[4] * g + M[5] * b; bi = M[6] * r + M[7] * g + M[8] * b;
              r += ws * (ri - r); g += ws * (gi - g); b += ws * (bi - b);
            }
            r = r < 0 ? 0 : r > 255 ? 255 : r; g = g < 0 ? 0 : g > 255 ? 255 : g; b = b < 0 ? 0 : b > 255 ? 255 : b;
            if (dL) { r += dL[r | 0]; g += dL[g | 0]; b += dL[b | 0]; }
            if (dC) {
              t = dC[(0.299 * r + 0.587 * g + 0.114 * b + 0.5) | 0]; r += t; g += t; b += t;
              r = r < 0 ? 0 : r > 255 ? 255 : r; g = g < 0 ? 0 : g > 255 ? 255 : g; b = b < 0 ? 0 : b > 255 ? 255 : b;
            }
            if (ws > 0) {
              if (dF) { t = ws; r += t * dF[r | 0]; g += t * dF[g | 0]; b += t * dF[b | 0]; }
              if (dW) { r += ws * dW[r | 0]; b -= ws * dW[b | 0]; g += ws * 0.35 * dW[g | 0]; }
              r = r < 0 ? 0 : r > 255 ? 255 : r; g = g < 0 ? 0 : g > 255 ? 255 : g; b = b < 0 ? 0 : b > 255 ? 255 : b;
            }
            if (sat) {
              y = 0.299 * r + 0.587 * g + 0.114 * b;
              mx = r > g ? (r > b ? r : b) : (g > b ? g : b); mn = r < g ? (r < b ? r : b) : (g < b ? g : b);
              t = (mx - mn) / 255;
              k = sat > 0 ? 1 + sat * (1 - t) * (1 - 0.6 * ws) : 1 + sat * (0.3 + 0.7 * t);
              r = y + (r - y) * k; g = y + (g - y) * k; b = y + (b - y) * k;
            }
            d[i] = r; d[i + 1] = g; d[i + 2] = b;     // Uint8ClampedArray clamps and rounds
          }
          return d;
        }

        var api = { pbAdjEngine: pbAdjEngine, pbNaturalColour: pbNaturalColour, pbNatSkinWeight: pbNatSkinWeight, pbNatBalanceWeight: pbNatBalanceWeight };
        if (typeof module !== 'undefined' && module.exports) module.exports = api;
        if (root) Object.keys(api).forEach(function (k) { root[k] = api[k]; });
      }
      pbNaturalFactory(typeof window !== 'undefined' ? window : null);
