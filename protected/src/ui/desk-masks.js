      // ---- Photographer Desk: masks (Lightroom-style local adjustments) ----
      // A mask picks part of the photo; its own sliders change only that part. Masks live in the photo's adj as adj.mk,
      // so every place that runs deskApplyAdj (preview, thumbnails, print, QR copy) uses them. Positions are 0..1 of the
      // whole (uncropped) photo, so they fit at any size. Kinds:
      //   p  Person (AI, the booth's background-removal model); with i = 1 it is "Background"
      //   b  Brush strokes  s: [[radius, feather, erase, x1, y1, x2, y2, ...], ...]  (radius as part of the long side)
      //   r  Radial  x, y, rx, ry, f (feather %)       l  Linear  x0, y0 (full effect) -> x1, y1 (no effect)
      //   c  Colour range  col: [r, g, b], tol         y  Brightness range  lo, hi (0..100)
      //   f  Part of a person (AI, 6-class model): pt = s all skin (face+neck/body), f face skin, k body/neck skin, h hair, c clothes, or combo (e.g. fkh)
      // p / c / y / f find their area by themselves, so they may be saved in My presets; b / r / l stay on one photo.
      // Also per mask: amt = strength 0..100 (left out = 100); sub = 1 main subject(s) only (drops distant bystanders);
      // pa = up to 4 extra shapes, each { o: 'a' add | 's' subtract, t, ...its shape } (like Lightroom's Add / Subtract).
      // Blemish spots (adj.hl) are at the end of this file.
      // Top-level names are var / function: this file is pasted into the middle of the booth script.
      var DESK_MASK_MAX = 8;
      var DESK_MASK_LOCAL_KEYS = [
        ['b', 'Exposure', -60, 60], ['c', 'Contrast', -50, 50], ['hi', 'Highlights', -100, 40], ['sh', 'Shadows', -40, 100],
        ['wh', 'Whites', -100, 100], ['bk', 'Blacks', -100, 100],
        ['tmp', 'Temp (blue ↔ yellow)', -100, 100], ['tnt', 'Tint (green ↔ magenta)', -100, 100],
        ['w', 'Warmth (cool ↔ warm)', -50, 50], ['vib', 'Vibrance', -100, 100], ['s', 'Saturation', -100, 60],
        ['tex', 'Texture (smooth ↔ crisp)', -100, 100], ['cla', 'Clarity (soft ↔ punchy)', -100, 100], ['dhz', 'Dehaze (misty ↔ clear)', -100, 100],
        ['sp', 'Sharpness', 0, 100], ['n', 'Soften (denoise)', 0, 100], ['blr', 'Background blur (bokeh)', 0, 100],
        ['skb', 'Skin fairness (darker ↔ brighter)', -50, 100], ['sks', 'Smooth skin (keep detail)', 0, 100],
        ['ske', 'Even skin tone (unify colour)', 0, 100], ['skrd', 'Even out redness', 0, 100],
        ['sksh', 'Tame shine (oil / flash)', 0, 100], ['skh', 'Skin hue (pinker ↔ golden)', -50, 50],
        ['sksa', 'Skin saturation', -100, 50]
      ];
      var DESK_MASK_SKIN_KEYS = ['skb', 'sks', 'ske', 'skrd', 'sksh', 'skh', 'sksa'];
      var DESK_MASK_HAND = 'brl', DESK_MASK_AUTO = 'pcyf', DESK_MASK_PARTS = 'sfkhc', DESK_MASK_PARTS_MAX = 4;
      function deskMaskNum(v, lo, hi, dec) {
        v = Number(v); if (!isFinite(v)) v = lo < 0 && hi > 0 ? 0 : lo;
        v = Math.max(lo, Math.min(hi, v));
        var k = Math.pow(10, dec || 0); return Math.round(v * k) / k;
      }
      // Normalises a person-part code: 's' (all skin = f+k), single 'f'/'k'/'h'/'c', or a multi-part combo like 'fkh'.
      // Invalid strings fall back to 'f'.
      function deskMaskPtClean(pt) {
        if (typeof pt !== 'string' || !pt.length || pt.length > 4) return 'f';
        if (pt === 's') return 's';
        var has = { f: false, k: false, h: false, c: false };
        for (var i = 0; i < pt.length; i++) {
          var ch = pt.charAt(i);
          if (ch === 's') { has.f = true; has.k = true; }
          else if (has.hasOwnProperty(ch)) has[ch] = true;
          else return 'f';
        }
        if (has.f && has.k && !has.h && !has.c) return 's';
        var out = (has.f ? 'f' : '') + (has.k ? 'k' : '') + (has.h ? 'h' : '') + (has.c ? 'c' : '');
        return out || 'f';
      }
      function deskMaskPtParts(pt) {
        var c = deskMaskPtClean(pt);
        if (c === 's') return ['f', 'k'];
        return c.split('');
      }
      function deskMaskIsSkinPt(pt) {
        var c = deskMaskPtClean(pt);
        return c === 's' || c === 'f' || c === 'k';
      }
      function deskMaskName(m) {
        if (m && m.t === 'f') {
          var pt = deskMaskPtClean(m.pt);
          var one = { s: 'All skin (Face + Neck)', f: 'Face skin', k: 'Neck & body skin', h: 'Hair', c: 'Clothes' };
          if (one[pt]) return one[pt];
          var ps = [];
          if (pt.indexOf('f') >= 0 && pt.indexOf('k') >= 0) ps.push('Skin');
          else { if (pt.indexOf('f') >= 0) ps.push('Face'); if (pt.indexOf('k') >= 0) ps.push('Neck/body'); }
          if (pt.indexOf('h') >= 0) ps.push('Hair');
          if (pt.indexOf('c') >= 0) ps.push('Clothes');
          return ps.join(' + ') || 'Person part';
        }
        return ({ p: m && m.i ? 'Background' : 'Person', b: 'Brush', r: 'Radial', l: 'Linear', c: 'Colour', y: 'Brightness' })[m && m.t] || 'Mask';
      }
      // The shape of one mask or one of its add / subtract parts (no sliders). null when it isn't a shape.
      function deskMaskShapeClean(m, part) {
        if (!m || typeof m !== 'object' || typeof m.t !== 'string' || m.t.length !== 1 || (DESK_MASK_HAND + DESK_MASK_AUTO).indexOf(m.t) < 0) return null;
        var o = { t: m.t };
        if (m.i) o.i = 1;
        if (part) o.o = m.o === 's' ? 's' : 'a';
        if (m.t === 'b') {
          var pts = 0;
          o.s = (Array.isArray(m.s) ? m.s : []).slice(0, 300).map(function (st) {
            if (!Array.isArray(st) || st.length < 5) return null;
            var out = [deskMaskNum(st[0], 0.002, 0.3, 4), deskMaskNum(st[1], 0, 100, 0), st[2] ? 1 : 0];
            for (var j = 3; j + 1 < st.length && pts < 8000; j += 2, pts++) out.push(deskMaskNum(st[j], -0.2, 1.2, 4), deskMaskNum(st[j + 1], -0.2, 1.2, 4));
            return out.length > 3 ? out : null;
          }).filter(Boolean);
        } else if (m.t === 'r') {
          o.x = deskMaskNum(m.x, -0.5, 1.5, 4); o.y = deskMaskNum(m.y, -0.5, 1.5, 4);
          o.rx = deskMaskNum(m.rx, 0.005, 1.5, 4); o.ry = deskMaskNum(m.ry, 0.005, 1.5, 4); o.f = deskMaskNum(m.f, 0, 100, 0);
        } else if (m.t === 'l') {
          o.x0 = deskMaskNum(m.x0, -0.5, 1.5, 4); o.y0 = deskMaskNum(m.y0, -0.5, 1.5, 4);
          o.x1 = deskMaskNum(m.x1, -0.5, 1.5, 4); o.y1 = deskMaskNum(m.y1, -0.5, 1.5, 4);
          if (o.x0 === o.x1 && o.y0 === o.y1) o.y1 = deskMaskNum(o.y1 + 0.01, -0.5, 1.5, 4);
        } else if (m.t === 'c') {
          if (Array.isArray(m.col) && m.col.length === 3) o.col = m.col.map(function (v) { return deskMaskNum(v, 0, 255, 0); });
          o.tol = deskMaskNum(m.tol == null ? 30 : m.tol, 0, 100, 0);
        } else if (m.t === 'y') {
          var lo = deskMaskNum(m.lo, 0, 100, 0), hi = deskMaskNum(m.hi == null ? 100 : m.hi, 0, 100, 0);
          o.lo = Math.min(lo, hi); o.hi = Math.max(lo, hi);
        } else if (m.t === 'f') {
          o.pt = deskMaskPtClean(m.pt);
          if (m.sub) o.sub = 1;
        }
        return o;
      }
      // A clean copy of one mask, or null when it is not a mask. effective: also null when it changes nothing yet.
      function deskMaskClean(m, effective) {
        var o = deskMaskShapeClean(m, false); if (!o) return null;
        var any = false;
        o.a = {};
        DESK_MASK_LOCAL_KEYS.forEach(function (k) {
          var v = Math.round(Number(m.a && m.a[k[0]]) || 0);
          if (v) { o.a[k[0]] = Math.max(k[2], Math.min(k[3], v)); any = true; }
        });
        if (m.amt != null && Math.round(Number(m.amt)) < 100) o.amt = deskMaskNum(m.amt, 0, 100, 0);
        if (Array.isArray(m.pa)) {
          var parts = m.pa.slice(0, DESK_MASK_PARTS_MAX).map(function (q) { return deskMaskShapeClean(q, true); }).filter(Boolean);
          if (parts.length) o.pa = parts;
        }
        if (effective) {
          if (o.t === 'b' && !o.s.some(function (st) { return !st[2]; }) && !o.i) return null;
          if (o.t === 'c' && !o.col) return null;
          if (o.amt === 0) return null;
        }
        if (effective && !any) return null;
        return o;
      }
      // The button kind a mask came from ('p0' Person, 'p1' Background, 'ff' Face skin ... 'b', 'r', ...).
      function deskMaskKindOf(m) {
        if (!m || typeof m.t !== 'string') return '';
        if (m.t === 'p') return m.i ? 'p1' : 'p0';
        if (m.t === 'f') return 'f' + deskMaskPtClean(m.pt);
        return m.t;
      }
      // Tapping a mask button again while the same kind of mask is still unused picks that one instead of stacking
      // another empty mask (a client on Mac ended up with 7 masks, each "no change yet"). -1 when there is none.
      function deskMaskReusable(list, kind) {
        list = Array.isArray(list) ? list : [];
        for (var i = list.length - 1; i >= 0; i--) {
          var m = list[i];
          if (deskMaskKindOf(m) !== kind || deskMaskClean(m, true) || (Array.isArray(m.pa) && m.pa.length)) continue;
          if (m.t === 'b' && Array.isArray(m.s) && m.s.length) continue;   // painted already: that's work, keep it
          if (m.t === 'c' && m.col) continue;
          if (m.amt != null && Number(m.amt) < 100) continue;
          return i;
        }
        return -1;
      }
      // One-tap starting points shown on each mask, so a change shows at once without knowing which slider does what.
      // Each sets only its own sliders; the rest of the mask stays.
      var DESK_MASK_QUICK = {
        p0: [['✨ Subject pop', { b: 12, sh: 16, tex: 18, vib: 14 }], ['☀ Brighten', { b: 18, sh: 15 }], ['🔥 Warm', { w: 15 }]],
        p1: [['📷 Soft bokeh', { blr: 45, b: -10 }], ['🌫 Dehaze', { dhz: 32, cla: 10 }], ['🌙 Darken', { b: -25, hi: -20 }], ['🩶 Calm colours', { s: -35 }]],
        fs: [['✨ Clean & Fair', { skb: 28, ske: 35, sks: 38 }], ['🎨 Even tone', { ske: 65, skrd: 45, sksh: 40, sks: 28 }], ['🫧 Natural smooth', { sks: 60, ske: 30, sksh: 30, tex: -25 }], ['🔥 Warm glow', { skh: 14, skb: 20, sksa: 12, sks: 22 }]],
        ff: [['✨ Clean & Fair', { skb: 28, ske: 35, sks: 38 }], ['🎨 Even tone', { ske: 65, skrd: 45, sksh: 40, sks: 28 }], ['🫧 Natural smooth', { sks: 60, ske: 30, sksh: 30, tex: -25 }], ['🔥 Warm glow', { skh: 14, skb: 20, sksa: 12, sks: 22 }]],
        fk: [['✨ Clean & Fair', { skb: 24, ske: 35, sks: 34 }], ['🎨 Even tone', { ske: 60, skrd: 40, sks: 24 }], ['🫧 Natural smooth', { sks: 55, ske: 25, tex: -20 }]],
        fh: [['✨ Shine', { sh: 18, c: 12, hi: 22, tex: 32, cla: 20, sp: 24 }], ['🌑 Deepen', { b: -14, c: 10, s: 15 }]],
        fc: [['🎨 Pop', { vib: 36, s: 12, c: 10, tex: 22, cla: 16 }], ['🩶 Calm', { s: -40 }], ['🌙 Darken', { b: -18 }]],
        '*': [['☀ Brighten', { b: 20 }], ['🌙 Darken', { b: -20 }], ['🌫 Dehaze', { dhz: 28 }]]
      };
      function deskMaskQuick(m) {
        var k = deskMaskKindOf(m);
        if (DESK_MASK_QUICK[k]) return DESK_MASK_QUICK[k];
        if (m && m.t === 'f' && deskMaskIsSkinPt(m.pt)) return DESK_MASK_QUICK.fs;
        return DESK_MASK_QUICK['*'];
      }
      // How much of the photo an AI mask covers (0..1), from its small canvas. Kept on the canvas: it never changes.
      function deskMaskCoverage(cv) {
        if (!cv || !cv.width || !cv.height) return 0;
        if (cv._pbcov != null) return cv._pbcov;
        try {
          var d = cv.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, cv.width, cv.height).data, s = 0, n = 0;
          for (var i = 3; i < d.length; i += 16) { s += d[i]; n++; }
          return (cv._pbcov = n ? s / (n * 255) : 0);
        } catch (e) { return 0.5; }
      }
      function deskMasksClean(list, effective) {
        return (Array.isArray(list) ? list : []).slice(0, DESK_MASK_MAX).map(function (m) { return deskMaskClean(m, effective); }).filter(Boolean);
      }
      // Without the hand-drawn masks (brush / radial / linear): for My presets and "auto-apply to new photos".
      function deskAdjNoHandMasks(a) {
        if (a && a.hl) { a = Object.assign({}, a); delete a.hl; if (!Object.keys(a).length) return null; }   // blemish spots: one photo only
        if (!a || !a.mk) return a;
        var o = Object.assign({}, a), mk = a.mk.filter(function (m) { return m && DESK_MASK_AUTO.indexOf(m.t) >= 0; }).map(deskMaskNoHandParts);
        if (mk.length) o.mk = mk; else delete o.mk;
        return Object.keys(o).length ? o : null;
      }
      function deskMaskNoHandParts(m) {
        if (!m || !Array.isArray(m.pa)) return m;
        var o = Object.assign({}, m), x = m.pa.filter(function (q) { return q && DESK_MASK_AUTO.indexOf(q.t) >= 0; });
        if (x.length) o.pa = x; else delete o.pa;
        return o;
      }
      function deskAdjHasHandMasks(a) {
        return !!(a && ((Array.isArray(a.mk) && a.mk.some(function (m) {
          return m && (DESK_MASK_HAND.indexOf(m.t) >= 0 || (Array.isArray(m.pa) && m.pa.some(function (q) { return q && DESK_MASK_HAND.indexOf(q.t) >= 0; })));
        })) || (Array.isArray(a.hl) && a.hl.length)));
      }
      // A preset picked in the editor keeps this photo's masks; a preset that brings its own (person / colour /
      // brightness) masks replaces those, and the hand-drawn ones stay.
      function deskEdKeepMasks(next) {
        next = JSON.parse(JSON.stringify(next || {}));
        var curHl = deskEd && deskEd.adj && Array.isArray(deskEd.adj.hl) ? deskEd.adj.hl : null;
        if (curHl && curHl.length) next.hl = curHl.slice(); else delete next.hl;   // blemish spots belong to this photo
        var cur = deskEd && deskEd.adj && Array.isArray(deskEd.adj.mk) ? deskEd.adj.mk : [];
        if (!cur.length) return next;
        if (Array.isArray(next.mk) && next.mk.length) next.mk = cur.filter(function (m) { return m && DESK_MASK_HAND.indexOf(m.t) >= 0; }).concat(next.mk).slice(0, DESK_MASK_MAX);
        else next.mk = cur;
        return next;
      }

      // A small copy of the photo before any change: person / colour / brightness masks are found on it.
      function deskMaskSrc(c) {
        var k = Math.min(1, 512 / Math.max(c.width, c.height)), s = document.createElement('canvas');
        s.width = Math.max(2, Math.round(c.width * k)); s.height = Math.max(2, Math.round(c.height * k));
        var x = s.getContext('2d', { willReadFrequently: true }); x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
        x.drawImage(c, 0, 0, s.width, s.height);
        return s;
      }
      var deskMaskPersonCache = [], deskMaskSegAsked = false;
      function deskMaskFingerprint(src) {
        if (src._pbfp) return src._pbfp;   // a mask source is never drawn on again once made, so its fingerprint is kept
        var d = src.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, src.width, src.height).data, h = 2166136261, step = Math.max(4, Math.floor(d.length / 4 / 211) * 4);
        for (var i = 0; i < d.length; i += step) { h ^= d[i] + (d[i + 1] << 8) + (d[i + 2] << 16); h = Math.imul(h, 16777619); }
        return (src._pbfp = src.width + 'x' + src.height + ':' + (h >>> 0));
      }
      // The AI model loads the first time a Person / Background mask is used; the photos that wanted one are then redone.
      function deskMaskSegState() {
        if (typeof personMask !== 'function' || typeof segReady !== 'function' || typeof loadSegmenter !== 'function') return 'none';
        if (segReady()) return 'ready';
        return (typeof seg !== 'undefined' && seg.failed) ? 'failed' : 'loading';
      }
      // force: the user just added a Person / Background mask (after a failed load, only that tries again).
      function deskMaskWantSeg(force) {
        var st = deskMaskSegState();
        if (deskMaskSegAsked || (st !== 'loading' && st !== 'failed') || (st === 'failed' && !force)) return;
        deskMaskSegAsked = true;
        loadSegmenter().then(function () {
          try {
            (typeof deskQueue !== 'undefined' ? deskQueue : []).forEach(function (t) {
              if (!(t && t.adj && Array.isArray(t.adj.mk) && t.adj.mk.some(function (m) { return m && (m.t === 'p' || (Array.isArray(m.pa) && m.pa.some(function (q) { return q && q.t === 'p'; }))); }))) return;
              t.canvas = null; t._pvCanvas = null; t._pvSig = '';
              try { deskThumb(t); } catch (e) { }
            });
            if (typeof deskSchedulePreview === 'function') deskSchedulePreview();
          } catch (e) { }
          try { if (typeof deskEdMaskUi === 'function') deskEdMaskUi(false); deskEdSchedule(); } catch (e) { }
        }, function () { deskMaskSegAsked = false; try { deskEdMaskUi(false); } catch (e) { } });
      }
      // O(N) sliding separable box blur on Float32Array (clamped edges), shared by guided edge refinement & bokeh.
      function deskMaskBoxBlur(src, dst, w, h, r) {
        var tmp = new Float32Array(w * h), x, y, k, s, n = 2 * r + 1, inv = 1 / n;
        for (y = 0; y < h; y++) {
          var row = y * w; s = 0;
          for (k = -r; k <= r; k++) s += src[row + (k < 0 ? 0 : k >= w ? w - 1 : k)];
          tmp[row] = s * inv;
          for (x = 1; x < w; x++) {
            s += src[row + (x + r < w ? x + r : w - 1)] - src[row + (x - r - 1 >= 0 ? x - r - 1 : 0)];
            tmp[row + x] = s * inv;
          }
        }
        for (x = 0; x < w; x++) {
          s = 0;
          for (k = -r; k <= r; k++) s += tmp[(k < 0 ? 0 : k >= h ? h - 1 : k) * w + x];
          dst[x] = s * inv;
          for (y = 1; y < h; y++) {
            s += tmp[(y + r < h ? y + r : h - 1) * w + x] - tmp[(y - r - 1 >= 0 ? y - r - 1 : 0) * w + x];
            dst[y * w + x] = s * inv;
          }
        }
      }
      // Guided edge refinement (He et al.): snaps a low-res 256px AI probability map tightly to real luminance boundaries
      // (jawline, hair, collar, bright white backdrop) so there is no glowing halo around the mask.
      function deskMaskGuidedRefine(prob, lum, w, h, r, eps) {
        var n = w * h, mI = new Float32Array(n), mP = new Float32Array(n);
        var II = new Float32Array(n), IP = new Float32Array(n), cI = new Float32Array(n), cIP = new Float32Array(n);
        var a = new Float32Array(n), b = new Float32Array(n), mA = new Float32Array(n), mB = new Float32Array(n), out = new Float32Array(n), i;
        r = Math.max(1, r || Math.round(Math.max(w, h) / 64)); eps = eps || 0.008;
        for (i = 0; i < n; i++) { II[i] = lum[i] * lum[i]; IP[i] = lum[i] * prob[i]; }
        deskMaskBoxBlur(lum, mI, w, h, r); deskMaskBoxBlur(prob, mP, w, h, r);
        deskMaskBoxBlur(II, cI, w, h, r); deskMaskBoxBlur(IP, cIP, w, h, r);
        for (i = 0; i < n; i++) {
          var vI = cI[i] - mI[i] * mI[i]; if (vI < 0) vI = 0;
          a[i] = (cIP[i] - mI[i] * mP[i]) / (vI + eps);
          b[i] = mP[i] - a[i] * mI[i];
        }
        deskMaskBoxBlur(a, mA, w, h, r); deskMaskBoxBlur(b, mB, w, h, r);
        for (i = 0; i < n; i++) {
          var q = mA[i] * lum[i] + mB[i];
          var t = (q - 0.28) / 0.44;
          out[i] = t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t);
        }
        return out;
      }
      // Protects dark facial features (eyes, pupils, eyebrows, lashes, nostrils), eye whites (sclera), vivid lips, and
      // cool/white backdrop edge spillover inside AI skin masks. Adaptive to this subject's own median skin tone so fair
      // through deep skin tones all stay intact while eyes & brows never wash out like a glowing overlay.
      function deskMaskSkinFeatureGate(prob, rgba, rawF, w, h) {
        var n = w * h, ys = [], crs = [], i;
        for (i = 0; i < n; i++) {
          if (prob[i] < 0.6) continue;
          var p = i * 4, r = rgba[p], g = rgba[p + 1], b = rgba[p + 2];
          if (r <= g || r <= b) continue;
          var y0 = 0.299 * r + 0.587 * g + 0.114 * b;
          if (y0 < 28 || y0 > 246) continue;
          ys.push(y0);
          crs.push(0.5 * r - 0.4187 * g - 0.0813 * b);
        }
        if (ys.length < 16) return prob;
        ys.sort(function (a, b) { return a - b; }); crs.sort(function (a, b) { return a - b; });
        var medY = ys[ys.length >> 1], medCr = crs[crs.length >> 1];
        var out = new Float32Array(n);
        for (i = 0; i < n; i++) {
          var w0 = prob[i]; if (w0 <= 0.01) continue;
          var q = i * 4, R = rgba[q], G = rgba[q + 1], B = rgba[q + 2];
          var Y = 0.299 * R + 0.587 * G + 0.114 * B;
          var mx = R > G ? (R > B ? R : B) : (G > B ? G : B), mn = R < G ? (R < B ? R : B) : (G < B ? G : B);
          var ch = mx - mn, sat = mx > 0 ? ch / mx : 0, cr = 0.5 * R - 0.4187 * G - 0.0813 * B;
          // 1. Dark eyes / eyebrows / eyelashes / nostrils / hair edge (relative to this person's own skin median)
          var wDark = deskSmooth(0.30, 0.54, Y / Math.max(40, medY));
          // 2. Eye whites (sclera) inside face-skin
          var inFace = rawF ? rawF[i] > 55 : true;
          var wSclera = (inFace && Y > medY * 0.70) ? deskSmooth(0.04, 0.12, sat) : 1;
          // 3. Vivid red / magenta lips inside face-skin
          var wLip = 1;
          if (inFace && R > G && ch > 18 && cr > medCr + 10) {
            var hue = 60 * (G - B) / ch;
            if (hue < 11) wLip = 0.2 + 0.8 * deskSmooth(2, 11, hue) * (1 - 0.45 * deskSmooth(medCr + 12, medCr + 26, cr));
          }
          // 4. Cool blue/green clothes or pure white backdrop edge bleed
          var wCol = deskSmooth(-5, 3, Math.min(R - G, R - B));
          if (sat < 0.045 && Y > 226) wCol *= 0.2;
          out[i] = w0 * wDark * wSclera * wLip * wCol;
        }
        var sm = new Float32Array(n);
        deskMaskBoxBlur(out, sm, w, h, 1);
        for (i = 0; i < n; i++) out[i] = out[i] * 0.65 + sm[i] * 0.35;
        return out;
      }
      // Foreground subject(s) filter: keeps primary foreground face(s) and their connected neck + below-face arms/hands
      // (supporting solo portraits AND multi-person couples/groups) while dropping small distant bystanders in crowded rooms.
      function deskMaskSubjectFilter(rawF, rawK, w, h) {
        if (!rawF || !rawK || w < 8 || h < 8) return null;
        var k = Math.min(1, 128 / Math.max(w, h)), sw = Math.max(8, Math.round(w * k)), sh = Math.max(8, Math.round(h * k)), sn = sw * sh;
        var fS = new Uint8Array(sn), kS = new Uint8Array(sn), x, y, i;
        for (y = 0; y < sh; y++) {
          var sy = Math.min(h - 1, Math.round(y * (h - 1) / Math.max(1, sh - 1)));
          for (x = 0; x < sw; x++) {
            var sx = Math.min(w - 1, Math.round(x * (w - 1) / Math.max(1, sw - 1)));
            fS[y * sw + x] = rawF[sy * w + sx]; kS[y * sw + x] = rawK[sy * w + sx];
          }
        }
        function components(bin) {
          var vis = new Int32Array(sn), list = [], q = new Int32Array(sn), cid = 0;
          for (i = 0; i < sn; i++) {
            if (!bin[i] || vis[i]) continue;
            cid++; var hd = 0, tl = 0; q[tl++] = i; vis[i] = cid;
            var area = 0, x0 = sw, x1 = 0, y0 = sh, y1 = 0, sx2 = 0, sy2 = 0;
            while (hd < tl) {
              var u = q[hd++], ux = u % sw, uy = (u / sw) | 0;
              area++; sx2 += ux; sy2 += uy;
              if (ux < x0) x0 = ux; if (ux > x1) x1 = ux; if (uy < y0) y0 = uy; if (uy > y1) y1 = uy;
              if (ux > 0 && bin[u - 1] && !vis[u - 1]) { vis[u - 1] = cid; q[tl++] = u - 1; }
              if (ux + 1 < sw && bin[u + 1] && !vis[u + 1]) { vis[u + 1] = cid; q[tl++] = u + 1; }
              if (uy > 0 && bin[u - sw] && !vis[u - sw]) { vis[u - sw] = cid; q[tl++] = u - sw; }
              if (uy + 1 < sh && bin[u + sw] && !vis[u + sw]) { vis[u + sw] = cid; q[tl++] = u + sw; }
            }
            list.push({ id: cid, area: area, x0: x0, x1: x1, y0: y0, y1: y1, w: x1 - x0 + 1, h: y1 - y0 + 1, cx: sx2 / area, cy: sy2 / area });
          }
          return { vis: vis, list: list };
        }
        var fBin = new Uint8Array(sn), sBin = new Uint8Array(sn);
        for (i = 0; i < sn; i++) { fBin[i] = fS[i] >= 90 ? 1 : 0; sBin[i] = (fS[i] + kS[i]) >= 85 ? 1 : 0; }
        var fc = components(fBin), minFace = Math.max(6, sn * 0.0012);
        var faces = fc.list.filter(function (c) { return c.area >= minFace; });
        if (!faces.length) return null;
        var maxA = 0; faces.forEach(function (c) { if (c.area > maxA) maxA = c.area; });
        var prim = [], bgF = [];
        faces.forEach(function (c) { if (c.area >= maxA * 0.30) prim.push(c); else bgF.push(c); });
        if (!prim.length || !bgF.length && faces.length === 1) {
          // Even with 1 face, still drop unattached bystander skin components far outside the main subject's torso!
        }
        var sc = components(sBin), keepId = {};
        sc.list.forEach(function (comp) {
          var hitPrim = false, hitBg = false, idx;
          for (var yy = comp.y0; yy <= comp.y1 && !(hitPrim && hitBg); yy++) {
            for (var xx = comp.x0; xx <= comp.x1; xx++) {
              idx = yy * sw + xx; if (sc.vis[idx] !== comp.id || !fc.vis[idx]) continue;
              var fid = fc.vis[idx];
              for (var pi = 0; pi < prim.length; pi++) if (prim[pi].id === fid) hitPrim = true;
              for (var bi = 0; bi < bgF.length; bi++) if (bgF[bi].id === fid) hitBg = true;
            }
          }
          if (hitPrim) { keepId[comp.id] = 1; return; }
          if (hitBg) return;
          // Separated arm / hand below shirt sleeve: sits well below chin and within natural shoulder width (~1.85x face width).
          // Compare distance normalised by face scale so a small distant bystander face never steals the main subject's arm.
          var bestP = Infinity, bestPf = null, bestB = Infinity;
          for (var p2 = 0; p2 < prim.length; p2++) {
            var pf = prim[p2];
            if (comp.cy < pf.y1 + pf.h * 0.55) continue;
            var dx = Math.abs(comp.cx - pf.cx), maxDx = Math.max(pf.w * 1.85, sw * 0.14);
            if (dx > maxDx) continue;
            if ((comp.x0 <= 1 || comp.x1 >= sw - 2) && dx > pf.w * 1.3) continue;   // edge-cropped bystander at frame border
            var dist = Math.hypot((comp.cx - pf.cx) / Math.max(4, pf.w), (comp.cy - pf.y1) / Math.max(8, pf.h * 2.4));
            if (dist < bestP) { bestP = dist; bestPf = pf; }
          }
          if (!bestPf || comp.area < bestPf.area * 0.05) return;
          for (var b2 = 0; b2 < bgF.length; b2++) {
            var bf = bgF[b2];
            if (comp.cy < bf.y1) continue;
            var d2 = Math.hypot((comp.cx - bf.cx) / Math.max(4, bf.w), (comp.cy - bf.y1) / Math.max(8, bf.h * 2.4));
            if (d2 < bestB) bestB = d2;
          }
          if (bestP <= bestB) keepId[comp.id] = 1;
        });
        var km = new Float32Array(sn), tmp = new Float32Array(sn);
        for (i = 0; i < sn; i++) km[i] = keepId[sc.vis[i]] ? 1 : 0;
        // Dilate slightly by 2px so kept subject edges never clip, then feather
        for (y = 0; y < sh; y++) for (x = 0; x < sw; x++) {
          var m = 0;
          for (var dy = -2; dy <= 2 && !m; dy++) {
            var yy2 = y + dy; if (yy2 < 0 || yy2 >= sh) continue;
            for (var dx2 = -2; dx2 <= 2; dx2++) {
              var xx2 = x + dx2; if (xx2 < 0 || xx2 >= sw) continue;
              if (km[yy2 * sw + xx2] > 0.5) { m = 1; break; }
            }
          }
          tmp[y * sw + x] = m;
        }
        deskMaskBoxBlur(tmp, km, sw, sh, 2);
        var full = new Float32Array(w * h);
        var fx = (sw - 1) / Math.max(1, w - 1), fy = (sh - 1) / Math.max(1, h - 1);
        for (y = 0; y < h; y++) {
          var gy = y * fy, y0 = gy | 0, y1 = y0 + 1 < sh ? y0 + 1 : y0, ty = gy - y0;
          for (x = 0; x < w; x++) {
            var gx = x * fx, x0 = gx | 0, x1 = x0 + 1 < sw ? x0 + 1 : x0, tx = gx - x0;
            full[y * w + x] = km[y0 * sw + x0] * (1 - tx) * (1 - ty) + km[y0 * sw + x1] * tx * (1 - ty) + km[y1 * sw + x0] * (1 - tx) * ty + km[y1 * sw + x1] * tx * ty;
          }
        }
        return full;
      }
      // Builds a refined alpha canvas for person-parts mask pt ('s', 'f', 'k', 'h', 'c', or combo) from raw AI probabilities.
      // Combines raw probabilities BEFORE thresholding (zero jawline seam), runs guided edge refinement, and protects
      // eyes/brows/lips on pure skin parts. Cached per (photo, pt, subOnly, featGate).
      function deskMaskBuildPartCanvas(parts, src, pt, subOnly, featGate) {
        if (!parts || !src) return null;
        pt = deskMaskPtClean(pt);
        var key = pt + '|' + (subOnly ? '1' : '0') + '|' + (featGate ? '1' : '0');
        if (parts._built && parts._built[key]) return parts._built[key];
        var raw = parts._raw, w = parts._w, h = parts._h;
        if (!raw || !w || !h) return parts[pt] || parts.f || null;
        var n = w * h, list = deskMaskPtParts(pt);
        var prob = new Float32Array(n), i;
        for (var li = 0; li < list.length; li++) {
          var arr = raw[list[li]]; if (!arr) continue;
          for (i = 0; i < n; i++) { var s = prob[i] + arr[i] / 255; prob[i] = s > 1 ? 1 : s; }
        }
        // Sample src at (w x h) once and cache its RGBA + luminance on parts for all part builds on this photo.
        if (!parts._srcRgba) {
          var sc = document.createElement('canvas'); sc.width = w; sc.height = h;
          var sx = sc.getContext('2d', { willReadFrequently: true }); sx.imageSmoothingEnabled = true; sx.imageSmoothingQuality = 'high';
          sx.drawImage(src, 0, 0, w, h);
          var sd = sx.getImageData(0, 0, w, h).data; sc.width = 0;
          var lum = new Float32Array(n);
          for (i = 0; i < n; i++) lum[i] = (0.299 * sd[i * 4] + 0.587 * sd[i * 4 + 1] + 0.114 * sd[i * 4 + 2]) / 255;
          parts._srcRgba = sd; parts._srcLum = lum;
        }
        var refined = deskMaskGuidedRefine(prob, parts._srcLum, w, h, Math.max(2, Math.round(Math.max(w, h) / 64)), 0.008);
        if (subOnly && raw.f && raw.k) {
          if (parts._subMap === undefined) parts._subMap = deskMaskSubjectFilter(raw.f, raw.k, w, h);
          if (parts._subMap) for (i = 0; i < n; i++) refined[i] *= parts._subMap[i];
        }
        if (featGate && deskMaskIsSkinPt(pt)) {
          refined = deskMaskSkinFeatureGate(refined, parts._srcRgba, raw.f, w, h);
        }
        var out = document.createElement('canvas'); out.width = w; out.height = h;
        var ox = out.getContext('2d'), id = ox.createImageData(w, h), d = id.data;
        for (i = 0; i < n; i++) { var v = refined[i]; d[i * 4 + 3] = v <= 0 ? 0 : v >= 1 ? 255 : Math.round(v * 255); }
        ox.putImageData(id, 0, 0);
        if (!parts._built) parts._built = {};
        parts._built[key] = out;
        return out;
      }
      function deskMaskPerson(src) {
        if (deskMaskSegState() !== 'ready') { deskMaskWantSeg(); return null; }
        var fp = deskMaskFingerprint(src), hit = deskMaskPersonCache.find(function (e) { return e.fp === fp; });
        if (hit) return hit.m;
        var m = personMask(src, src.width, src.height, 512);
        // Refine the 256px person mask edges against src luminance so hair & shoulders stay crisp for bokeh / background edits.
        try {
          if (m && m.width && m.height) {
            var mw = m.width, mh = m.height, mn = mw * mh, md = m.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, mw, mh).data;
            var sc = document.createElement('canvas'); sc.width = mw; sc.height = mh;
            var sx = sc.getContext('2d', { willReadFrequently: true }); sx.drawImage(src, 0, 0, mw, mh);
            var sd = sx.getImageData(0, 0, mw, mh).data; sc.width = 0;
            var pr = new Float32Array(mn), lm = new Float32Array(mn), i;
            for (i = 0; i < mn; i++) { pr[i] = md[i * 4 + 3] / 255; lm[i] = (0.299 * sd[i * 4] + 0.587 * sd[i * 4 + 1] + 0.114 * sd[i * 4 + 2]) / 255; }
            var ref = deskMaskGuidedRefine(pr, lm, mw, mh, Math.max(2, Math.round(Math.max(mw, mh) / 64)), 0.006);
            var ox = m.getContext('2d'), id = ox.createImageData(mw, mh), od = id.data;
            for (i = 0; i < mn; i++) od[i * 4 + 3] = ref[i] <= 0 ? 0 : ref[i] >= 1 ? 255 : Math.round(ref[i] * 255);
            ox.putImageData(id, 0, 0);
          }
        } catch (e) { }
        deskMaskPersonCache.unshift({ fp: fp, m: m });
        if (deskMaskPersonCache.length > 6) deskMaskPersonCache.length = 6;
        return m;
      }
      function deskSmooth(a, b, x) { var t = (x - a) / (b - a); t = t < 0 ? 0 : t > 1 ? 1 : t; return t * t * (3 - 2 * t); }
      // Colour / brightness range: alpha = how much each pixel of src belongs to the mask.
      function deskMaskRange(src, m) {
        var w = src.width, h = src.height, d = src.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data;
        var out = document.createElement('canvas'); out.width = w; out.height = h;
        var ox = out.getContext('2d'), id = ox.createImageData(w, h), o = id.data, i, r, g, b, Y;
        if (m.t === 'c') {
          var tr = m.col[0], tg = m.col[1], tb = m.col[2];
          var tY = 0.299 * tr + 0.587 * tg + 0.114 * tb, tCb = -0.1687 * tr - 0.3313 * tg + 0.5 * tb, tCr = 0.5 * tr - 0.4187 * tg - 0.0813 * tb;
          var tol = 6 + m.tol * 0.9, soft = 10 + tol * 0.5;
          for (i = 0; i < d.length; i += 4) {
            r = d[i]; g = d[i + 1]; b = d[i + 2];
            var dy = (0.299 * r + 0.587 * g + 0.114 * b - tY) * 0.35, dcb = -0.1687 * r - 0.3313 * g + 0.5 * b - tCb, dcr = 0.5 * r - 0.4187 * g - 0.0813 * b - tCr;
            o[i + 3] = 255 * (1 - deskSmooth(tol, tol + soft, Math.sqrt(dy * dy + dcb * dcb + dcr * dcr)));
          }
        } else {
          var lo = m.lo, hi = m.hi;
          for (i = 0; i < d.length; i += 4) {
            Y = (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) / 2.55;
            o[i + 3] = 255 * deskSmooth(lo - 6, lo, Y) * (1 - deskSmooth(hi, hi + 6, Y));
          }
        }
        ox.putImageData(id, 0, 0);
        return out;
      }
      // The mask as a w x h canvas whose alpha is the mask (soft edges). null = nothing to show yet.
      function deskMaskCanvas(m, w, h, src) {
        var out = deskMaskShapeCanvas(m, w, h, src);
        if (!m || !Array.isArray(m.pa) || !m.pa.length) return out;
        // Add / subtract parts. A part that can't be drawn yet (AI still loading) is skipped for now.
        if (!out) { out = document.createElement('canvas'); out.width = w; out.height = h; }
        var x = out.getContext('2d');
        m.pa.forEach(function (q) {
          var P = deskMaskShapeCanvas(q, w, h, src); if (!P) return;
          x.globalCompositeOperation = q.o === 's' ? 'destination-out' : 'source-over';
          x.drawImage(P, 0, 0); P.width = 0;
        });
        x.globalCompositeOperation = 'source-over';
        return out;
      }
      function deskMaskShapeCanvas(m, w, h, src) {
        var out = document.createElement('canvas'); out.width = w; out.height = h;
        var x = out.getContext('2d'); x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
        if (m.t === 'p') {
          var pm = src ? deskMaskPerson(src) : null; if (!pm) return null;
          x.drawImage(pm, 0, 0, w, h);
        } else if (m.t === 'f') {
          var parts = src ? deskMaskPersonParts(src) : null; if (!parts) return null;
          var pt = deskMaskPtClean(m.pt);
          var cv = deskMaskBuildPartCanvas(parts, src, pt, !!m.sub, deskMaskIsSkinPt(pt));
          if (!cv) return null;
          x.drawImage(cv, 0, 0, w, h);
        } else if (m.t === 'c' || m.t === 'y') {
          if (!src || (m.t === 'c' && !m.col)) return null;
          x.drawImage(deskMaskRange(src, m), 0, 0, w, h);
        } else if (m.t === 'r') {
          x.save(); x.translate(m.x * w, m.y * h); x.scale(Math.max(0.5, m.rx * w), Math.max(0.5, m.ry * h));
          var gr = x.createRadialGradient(0, 0, 0, 0, 0, 1), inner = Math.max(0, Math.min(0.995, 1 - (m.f || 0) / 100));
          gr.addColorStop(0, 'rgba(0,0,0,1)'); gr.addColorStop(inner, 'rgba(0,0,0,1)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
          x.fillStyle = gr; x.beginPath(); x.arc(0, 0, 1, 0, Math.PI * 2); x.fill(); x.restore();
        } else if (m.t === 'l') {
          var gl = x.createLinearGradient(m.x0 * w, m.y0 * h, m.x1 * w, m.y1 * h);
          gl.addColorStop(0, 'rgba(0,0,0,1)'); gl.addColorStop(1, 'rgba(0,0,0,0)');
          x.fillStyle = gl; x.fillRect(0, 0, w, h);
        } else if (m.t === 'b') {
          var L = Math.max(w, h), OFF = (w + h) * 2 + 400;
          x.lineCap = 'round'; x.lineJoin = 'round'; x.strokeStyle = '#000'; x.shadowColor = '#000';
          (m.s || []).forEach(function (st) {
            var lw = Math.max(1, st[0] * L * 2), blur = st[0] * L * st[1] / 100;
            x.globalCompositeOperation = st[2] ? 'destination-out' : 'source-over';
            x.lineWidth = lw;
            // Soft edge without ctx.filter (not on iPad): draw the stroke far off the canvas and let its blurred shadow land here.
            var off = blur > 0.5 ? OFF : 0;
            x.shadowBlur = blur > 0.5 ? blur : 0; x.shadowOffsetX = off;
            x.beginPath(); x.moveTo(st[3] * w - off, st[4] * h);
            if (st.length <= 5) x.lineTo(st[3] * w - off + 0.01, st[4] * h);
            for (var j = 5; j + 1 < st.length; j += 2) x.lineTo(st[j] * w - off, st[j + 1] * h);
            x.stroke();
          });
          x.globalCompositeOperation = 'source-over'; x.shadowBlur = 0; x.shadowOffsetX = 0;
        }
        if (m.i) {
          var inv = document.createElement('canvas'); inv.width = w; inv.height = h;
          var ix = inv.getContext('2d'); ix.fillStyle = '#000'; ix.fillRect(0, 0, w, h);
          ix.globalCompositeOperation = 'destination-out'; ix.drawImage(out, 0, 0);
          out.width = 0; return inv;
        }
        return out;
      }
      // Each mask: the photo as it is now, with that mask's sliders, laid over the masked part only.
      // cache (the editor's, optional): each mask's area is kept while only its sliders move, so a slider drag redoes the
      // colour change, not the drawing / AI scaling of the area. Up to 10 areas.
      function deskMaskCacheClear(cache) { if (cache && cache.list) { cache.list.forEach(function (e) { e.M.width = 0; }); cache.list = []; } }
      function deskMaskAreaKey(m, w, h, src) {
        var o = {}; for (var k in m) if (k !== 'a' && k !== 'amt') o[k] = m[k];
        var fp = src ? deskMaskFingerprint(src) : '';
        return w + 'x' + h + '|' + fp + '|' + deskMaskSegState() + deskMaskPartsState() + (fp && deskMaskPartsHit(fp) ? 'P' : '') + '|' + JSON.stringify(o);
      }
      // Halo-free masked blur (Portrait Bokeh): normalised convolution blur(RGB * M) / blur(M) so foreground subject
      // colours never bleed into the blurred background. Scales with photo size so preview and print match.
      function deskMaskApplyBokeh(t, M, blr) {
        if (!(blr > 0) || !t || !M) return;
        var w = t.width, h = t.height, L = Math.max(w, h);
        var k = Math.min(1, 320 / L), bw = Math.max(8, Math.round(w * k)), bh = Math.max(8, Math.round(h * k)), n = bw * bh;
        var sC = document.createElement('canvas'); sC.width = bw; sC.height = bh;
        var sX = sC.getContext('2d', { willReadFrequently: true }); sX.imageSmoothingEnabled = true; sX.imageSmoothingQuality = 'high';
        sX.drawImage(t, 0, 0, bw, bh);
        var sd = sX.getImageData(0, 0, bw, bh).data;
        var mC = document.createElement('canvas'); mC.width = bw; mC.height = bh;
        var mX = mC.getContext('2d', { willReadFrequently: true }); mX.drawImage(M, 0, 0, bw, bh);
        var md = mX.getImageData(0, 0, bw, bh).data; mC.width = 0;
        var rA = new Float32Array(n), gA = new Float32Array(n), bA = new Float32Array(n), wA = new Float32Array(n), tmp = new Float32Array(n), i;
        for (i = 0; i < n; i++) {
          var wm = md[i * 4 + 3] / 255;
          // Small floor keeps edge normalisation stable without pulling deep foreground pixels in
          var wg = wm > 0.05 ? wm : 0;
          rA[i] = sd[i * 4] * wg; gA[i] = sd[i * 4 + 1] * wg; bA[i] = sd[i * 4 + 2] * wg; wA[i] = wg;
        }
        var rad = Math.max(1, Math.round((blr / 100) * Math.max(bw, bh) * 0.036));
        deskMaskBoxBlur(rA, tmp, bw, bh, rad); deskMaskBoxBlur(tmp, rA, bw, bh, rad);
        deskMaskBoxBlur(gA, tmp, bw, bh, rad); deskMaskBoxBlur(tmp, gA, bw, bh, rad);
        deskMaskBoxBlur(bA, tmp, bw, bh, rad); deskMaskBoxBlur(tmp, bA, bw, bh, rad);
        deskMaskBoxBlur(wA, tmp, bw, bh, rad); deskMaskBoxBlur(tmp, wA, bw, bh, rad);
        var id = sX.createImageData(bw, bh), od = id.data;
        for (i = 0; i < n; i++) {
          var den = wA[i];
          if (den > 0.01) { od[i * 4] = rA[i] / den; od[i * 4 + 1] = gA[i] / den; od[i * 4 + 2] = bA[i] / den; }
          else { od[i * 4] = sd[i * 4]; od[i * 4 + 1] = sd[i * 4 + 1]; od[i * 4 + 2] = sd[i * 4 + 2]; }
          od[i * 4 + 3] = 255;
        }
        sX.putImageData(id, 0, 0);
        var tx = t.getContext('2d', { willReadFrequently: true });
        tx.save(); tx.imageSmoothingEnabled = true; tx.imageSmoothingQuality = 'high';
        tx.drawImage(sC, 0, 0, w, h); tx.restore();
        sC.width = 0;
      }
      function deskApplyMasks(c, mk, src, cache) {
        var w = c.width, h = c.height, ctx = c.getContext('2d', { willReadFrequently: true });
        (mk || []).forEach(function (m) {
          var M = null, key = '', hit = null;
          if (cache) { key = deskMaskAreaKey(m, w, h, src); hit = cache.list.find(function (e) { return e.k === key; }); M = (hit && hit.M && hit.M.width === w && hit.M.height === h) ? hit.M : null; }
          if (!M) {
            M = deskMaskCanvas(m, w, h, src); if (!M) return;
            if (cache) { cache.list.unshift({ k: key, M: M }); while (cache.list.length > 10) cache.list.pop().M.width = 0; }
          }
          var t = document.createElement('canvas'); t.width = w; t.height = h;
          var tx = t.getContext('2d', { willReadFrequently: true }); tx.drawImage(c, 0, 0);
          var ma = m.a || {};
          if (ma.blr > 0) deskMaskApplyBokeh(t, M, ma.blr);
          var skinDirect = (m.t === 'f' && deskMaskIsSkinPt(m.pt) && !(Array.isArray(m.pa) && m.pa.some(function (q) { return q && q.o === 'a' && !(q.t === 'f' && deskMaskIsSkinPt(q.pt)); })));
          var maRun = ((skinDirect || (m.t === 'p' && !m.i)) && (ma.sh > 0 || ma.bk > 0 || ma.b > 0)) ? Object.assign({ _skLift: 1 }, ma) : ma;
          deskApplyGlobal(t, maRun, null, M, skinDirect ? 'direct' : 'gate');
          tx.globalCompositeOperation = 'destination-in'; tx.drawImage(M, 0, 0, w, h);
          var amt = m.amt == null ? 1 : Math.max(0, Math.min(1, m.amt / 100));
          ctx.save(); ctx.globalAlpha = amt; ctx.drawImage(t, 0, 0, w, h); ctx.restore();
          t.width = 0; if (!cache) M.width = 0;
        });
      }
      // Face skin / body skin / hair / clothes (AI, the 6-class selfie model). Loads the first time such a mask is used.
      var deskMaskPartsCache = [], deskMaskPartsAsked = false;
      function deskMaskPartsState() {
        if (typeof personPartsMasks !== 'function' || typeof partsSegReady !== 'function') return 'none';
        if (partsSegReady()) return 'ready';
        return (typeof segParts !== 'undefined' && segParts.failed) ? 'failed' : 'loading';
      }
      function deskMaskWantParts(force) {
        var st = deskMaskPartsState();
        if (deskMaskPartsAsked || (st !== 'loading' && st !== 'failed') || (st === 'failed' && !force)) return;
        deskMaskPartsAsked = true;
        loadPartsSegmenter().then(function () {
          try {
            (typeof deskQueue !== 'undefined' ? deskQueue : []).forEach(function (t) {
              var hasMk = !!(t && t.adj && Array.isArray(t.adj.mk) && t.adj.mk.some(function (m) { return m && (m.t === 'f' || (Array.isArray(m.pa) && m.pa.some(function (q) { return q && q.t === 'f'; }))); }));
              var hasAiSkin = !!(t && t.adj && typeof deskSkinActive === 'function' && deskSkinActive(t.adj) && t.adj.skm !== 2);
              if (!(hasMk || hasAiSkin)) return;
              t.canvas = null; t._pvCanvas = null; t._pvSig = '';
              try { deskThumb(t); } catch (e) { }
            });
            if (typeof deskSchedulePreview === 'function') deskSchedulePreview();
          } catch (e) { }
          try { if (typeof deskEdMaskUi === 'function') deskEdMaskUi(false); if (typeof deskEdSync === 'function') deskEdSync(); deskEdSchedule(); } catch (e) { }
        }, function () { deskMaskPartsAsked = false; try { deskEdMaskUi(false); if (typeof deskEdSync === 'function') deskEdSync(); } catch (e) { } });
      }
      // Cached per photo (fingerprint). The work runs in a worker: the editor asks, gets null, and repaints when it's done;
      // thumbnails / prints / QR wait for it first (deskMasksReady).
      var deskMaskPartsPending = {}, deskMaskPartsMiss = {};
      function deskMaskPartsHit(fp) { var e = deskMaskPartsCache.find(function (x) { return x.fp === fp; }); return e ? e.m : null; }
      function deskMaskPartsFor(src) {
        var fp = deskMaskFingerprint(src), hit = deskMaskPartsHit(fp);
        if (hit) return Promise.resolve(hit);
        if (deskMaskPartsPending[fp]) return deskMaskPartsPending[fp];
        var p = personPartsRun(src).then(function (m) {
          delete deskMaskPartsPending[fp]; delete deskMaskPartsMiss[fp];
          deskMaskPartsCache.unshift({ fp: fp, m: m });
          while (deskMaskPartsCache.length > 24) {
            var old = deskMaskPartsCache.pop();
            try {
              ['f', 'k', 'h', 'c', 's'].forEach(function (k) { if (old.m && old.m[k]) old.m[k].width = 0; });
              if (old.m && old.m._built) Object.keys(old.m._built).forEach(function (k) { if (old.m._built[k]) old.m._built[k].width = 0; });
            } catch (e) { }
          }
          return m;
        }, function () { delete deskMaskPartsPending[fp]; deskMaskPartsMiss[fp] = 1; return null; });
        deskMaskPartsPending[fp] = p;
        return p;
      }
      function deskMaskPersonParts(src) {
        if (deskMaskPartsState() !== 'ready') { deskMaskWantParts(); return null; }
        var hit = deskMaskPartsHit(deskMaskFingerprint(src));
        if (hit) return hit;
        deskMaskPartsFor(src).then(function (m) {
          try { if (typeof deskEdMaskUi === 'function') deskEdMaskUi(false); if (typeof deskEdSync === 'function') deskEdSync(); } catch (e) { }   // "Finding…" -> the usual hint
          if (m) { try { deskEdSchedule(); } catch (e) { } }
        });
        return null;
      }
      // For the mask panel: what the AI found for mask m (Person / Background / a part) on src, the editor's mask source.
      // 'finding' (this photo is being analysed), 'miss' (the analysis failed), 'empty' (nobody / no such part found),
      // 'ok', or '' (not an AI mask, or its model isn't ready: the loading text covers that).
      function deskMaskAiFound(m, src) {
        if (!m || !src) return '';
        try {
          var cv = null;
          if (m.t === 'p') { if (deskMaskSegState() !== 'ready') return ''; cv = deskMaskPerson(src); }
          else if (m.t === 'f') {
            if (deskMaskPartsState() !== 'ready') return '';
            var fp = deskMaskFingerprint(src), hit = deskMaskPartsHit(fp);
            if (!hit) { if (deskMaskPartsMiss[fp] && !deskMaskPartsPending[fp]) return 'miss'; deskMaskPersonParts(src); return 'finding'; }
            cv = deskMaskBuildPartCanvas(hit, src, m.pt, !!m.sub, deskMaskIsSkinPt(m.pt));
          } else return '';
          if (!cv) return 'empty';
          return deskMaskCoverage(cv) < 0.002 ? 'empty' : 'ok';
        } catch (e) { return ''; }
      }
      // Returns the refined AI All-Skin canvas (Face + Neck/Body) for Skin tone enhance (main subject(s) or all people),
      // or null while the model is still loading / analysing (kicks off loading/analysis and repaints the editor when ready).
      function deskMaskSkinAiCanvas(src, subOnly) {
        if (!src) return null;
        var parts = deskMaskPersonParts(src);
        if (!parts) return null;
        return deskMaskBuildPartCanvas(parts, src, 's', !!subOnly, true);
      }
      // Waits until the AI masks this look uses are ready for photo c (person / parts model loaded, parts found), so
      // deskApplyAdj right after includes them. Also waits for AI skin when Skin tone enhance uses AI mode. At most 45 s; never throws.
      function deskMasksReady(c, adj) {
        try {
          var a = deskAdjClean(adj); if (!a || !c) return Promise.resolve();
          var kinds = '';
          if (Array.isArray(a.mk)) a.mk.forEach(function (m) { kinds += m.t; (m.pa || []).forEach(function (q) { kinds += q.t; }); });
          var wantAiSkin = (typeof deskSkinActive === 'function' && deskSkinActive(a) && a.skm !== 2);
          if (!kinds && !wantAiSkin) return Promise.resolve();
          var jobs = [];
          if (kinds.indexOf('p') >= 0 && deskMaskSegState() === 'loading') jobs.push(loadSegmenter().then(null, function () { }));
          var ps = deskMaskPartsState();
          if ((kinds.indexOf('f') >= 0 || wantAiSkin) && ps !== 'none' && ps !== 'failed') {
            var src = deskMaskSrc(c);   // same as deskApplyAdj makes from the same photo, so the result is found there
            c._pbReadySrc = src; c._pbReadyDim = c.width + 'x' + c.height;
            jobs.push(loadPartsSegmenter().then(function () { return deskMaskPartsFor(src); }).then(null, function () { }));
          }
          if (!jobs.length) return Promise.resolve();
          return Promise.race([Promise.all(jobs), new Promise(function (r) { setTimeout(r, 45000); })]);
        } catch (e) { return Promise.resolve(); }
      }

      // ---- Blemish remover (like Lightroom's Heal / Photoshop's Spot Healing Brush) ----
      // adj.hl = [[x, y, r], ...]: centre (0..1 of the whole photo) and radius (part of the long side). Each spot is covered
      // with the best-matching patch from around it, its colour matched to the spot's edge, with a soft edge. Runs first,
      // on the unedited photo, so every other change applies to the healed skin.
      var DESK_HEAL_MAX = 60;
      function deskHealClean(list) {
        return (Array.isArray(list) ? list : []).slice(0, DESK_HEAL_MAX).map(function (q) {
          if (!Array.isArray(q) || q.length < 3) return null;
          var x = Number(q[0]), y = Number(q[1]), r = Number(q[2]);
          if (!isFinite(x) || !isFinite(y) || !isFinite(r)) return null;
          return [deskMaskNum(x, 0, 1, 4), deskMaskNum(y, 0, 1, 4), deskMaskNum(r, 0.002, 0.08, 4)];
        }).filter(Boolean);
      }
      function deskHealSpots(c, hl) {
        var W = c.width, H = c.height, L = Math.max(W, H), ctx = c.getContext('2d', { willReadFrequently: true });
        (hl || []).forEach(function (q) { try { deskHealOne(ctx, W, H, q[0] * W, q[1] * H, Math.max(1.5, q[2] * L)); } catch (e) { } });
      }
      function deskHealOne(ctx, W, H, cx, cy, R) {
        var reach = R * 3.4, pad = Math.ceil(R * 1.4) + 1;
        var x0 = Math.max(0, Math.floor(cx - reach - pad)), y0 = Math.max(0, Math.floor(cy - reach - pad));
        var x1 = Math.min(W, Math.ceil(cx + reach + pad)), y1 = Math.min(H, Math.ceil(cy + reach + pad));
        var bw = x1 - x0, bh = y1 - y0; if (bw < 4 || bh < 4) return;
        var img = ctx.getImageData(x0, y0, bw, bh), d = img.data;
        var tx = cx - x0, ty = cy - y0, Rin = R, Rout = R * 1.35, Ro2 = Rout * Rout, Ri2 = Rin * Rin;
        // Sample points: the ring around the spot (its edge) and the inside.
        var ring = [], inner = [], step = Math.max(1, Math.round(R / 7));
        for (var yy = -Math.ceil(Rout); yy <= Math.ceil(Rout); yy += step) for (var xx = -Math.ceil(Rout); xx <= Math.ceil(Rout); xx += step) {
          var r2 = xx * xx + yy * yy; if (r2 > Ro2) continue;
          (r2 >= Ri2 ? ring : inner).push(xx, yy);
        }
        function px(x, y, k) { x = Math.max(0, Math.min(bw - 1, Math.round(x))); y = Math.max(0, Math.min(bh - 1, Math.round(y))); return d[(y * bw + x) * 4 + k]; }
        var best = null, bestS = Infinity;
        [2.2, 2.9].forEach(function (dist) {
          for (var a = 0; a < 16; a++) {
            var ang = a / 16 * Math.PI * 2 + (dist > 2.5 ? Math.PI / 16 : 0), sx = tx + Math.cos(ang) * R * dist, sy = ty + Math.sin(ang) * R * dist;
            if (sx - Rout < 0 || sy - Rout < 0 || sx + Rout > bw - 1 || sy + Rout > bh - 1) continue;
            var sc = 0, i, k;
            for (i = 0; i < ring.length; i += 2) for (k = 0; k < 3; k++) { var df = px(sx + ring[i], sy + ring[i + 1], k) - px(tx + ring[i], ty + ring[i + 1], k); sc += df * df; }
            sc /= Math.max(1, ring.length / 2);
            // Prefer a calm source (no other spot inside it).
            var m0 = [0, 0, 0], v0 = 0, n = inner.length / 2 || 1;
            for (i = 0; i < inner.length; i += 2) for (k = 0; k < 3; k++) m0[k] += px(sx + inner[i], sy + inner[i + 1], k);
            for (k = 0; k < 3; k++) m0[k] /= n;
            for (i = 0; i < inner.length; i += 2) for (k = 0; k < 3; k++) { var dv = px(sx + inner[i], sy + inner[i + 1], k) - m0[k]; v0 += dv * dv; }
            sc += 0.6 * v0 / n;
            if (sc < bestS) { bestS = sc; best = [sx, sy]; }
          }
        });
        if (!best) return;
        var ox = best[0] - tx, oy = best[1] - ty;
        // Colour match: the source ring's average moved to the spot ring's average.
        var off = [0, 0, 0], nr = ring.length / 2 || 1;
        for (var i2 = 0; i2 < ring.length; i2 += 2) for (var k2 = 0; k2 < 3; k2++) off[k2] += px(tx + ring[i2], ty + ring[i2 + 1], k2) - px(best[0] + ring[i2], best[1] + ring[i2 + 1], k2);
        for (k2 = 0; k2 < 3; k2++) off[k2] /= nr;
        var orig = new Uint8ClampedArray(d), bx0 = Math.max(0, Math.floor(tx - Rout)), by0 = Math.max(0, Math.floor(ty - Rout));
        var bx1 = Math.min(bw - 1, Math.ceil(tx + Rout)), by1 = Math.min(bh - 1, Math.ceil(ty + Rout));
        for (var y = by0; y <= by1; y++) for (var x = bx0; x <= bx1; x++) {
          var dd = Math.hypot(x - tx, y - ty); if (dd > Rout) continue;
          var al = dd <= R * 0.7 ? 1 : 1 - deskSmooth(R * 0.7, Rout, dd); if (al <= 0) continue;
          var sxp = Math.max(0, Math.min(bw - 1, Math.round(x + ox))), syp = Math.max(0, Math.min(bh - 1, Math.round(y + oy)));
          var si = (syp * bw + sxp) * 4, ti = (y * bw + x) * 4;
          for (var k3 = 0; k3 < 3; k3++) d[ti + k3] = orig[ti + k3] * (1 - al) + (orig[si + k3] + off[k3]) * al;
        }
        ctx.putImageData(img, x0, y0);
      }

      // ---- Looks sent by the roving phone app ----
      // The phone's Skin & Masks tab puts its skin sliders and masks (desk keys, positions already on the sent photo) in a
      // JPEG comment: "PB4U-LOOK1:" + JSON. The desk adds them to the photo's look when it arrives (deskAdd, phone photos).
      function deskPhoneLookRead(blob) {
        if (!blob || typeof blob.slice !== 'function') return Promise.resolve(null);
        return blob.slice(0, 196608).arrayBuffer().then(function (buf) {
          var b = new Uint8Array(buf), i = 2;
          if (b[0] !== 0xFF || b[1] !== 0xD8) return null;
          while (i + 4 <= b.length && b[i] === 0xFF) {
            var mk = b[i + 1], len = (b[i + 2] << 8) | b[i + 3];
            if (mk === 0xDA || mk === 0xD9 || len < 2) break;
            if (mk === 0xFE && len > 13 && i + 2 + len <= b.length) {
              var s = '';
              for (var j = i + 4; j < i + 2 + len; j++) s += String.fromCharCode(b[j]);
              if (s.indexOf('PB4U-LOOK1:') === 0) { try { return JSON.parse(s.slice(11)); } catch (e) { return null; } }
            }
            i += 2 + len;
          }
          return null;
        }).catch(function () { return null; });
      }
      // The phone's skin sliders replace the preset's; its masks are added after the preset's.
      function deskMergePhoneLook(base, look) {
        var lk = look && typeof look === 'object' ? look : null; if (!lk) return base;
        var o = Object.assign({}, base || {}), skinOnly = {};
        DESK_SKIN_KEYS.forEach(function (k) { if (lk[k[0]] != null) skinOnly[k[0]] = lk[k[0]]; });
        var sk = deskAdjClean(skinOnly) || {};
        if (Object.keys(sk).length) { DESK_SKIN_KEYS.forEach(function (k) { delete o[k[0]]; }); Object.assign(o, sk); }
        var mk = deskMasksClean(lk.mk, true);
        if (mk.length) o.mk = (Array.isArray(o.mk) ? o.mk : []).concat(mk).slice(0, DESK_MASK_MAX);
        return deskAdjClean(o);
      }
