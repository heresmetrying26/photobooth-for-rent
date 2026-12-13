      // ---- Photographer Desk: masks (Lightroom-style local adjustments) ----
      // A mask picks part of the photo; its own sliders change only that part. Masks live in the photo's adj as adj.mk,
      // so every place that runs deskApplyAdj (preview, thumbnails, print, QR copy) uses them. Positions are 0..1 of the
      // whole (uncropped) photo, so they fit at any size. Kinds:
      //   p  Person (AI, the booth's background-removal model); with i = 1 it is "Background"
      //   b  Brush strokes  s: [[radius, feather, erase, x1, y1, x2, y2, ...], ...]  (radius as part of the long side)
      //   r  Radial  x, y, rx, ry, f (feather %)       l  Linear  x0, y0 (full effect) -> x1, y1 (no effect)
      //   c  Colour range  col: [r, g, b], tol         y  Brightness range  lo, hi (0..100)
      //   f  Part of a person (AI, 6-class model): pt = f face skin, k body skin, h hair, c clothes
      // p / c / y / f find their area by themselves, so they may be saved in My presets; b / r / l stay on one photo.
      // Also per mask: amt = strength 0..100 (left out = 100); pa = up to 4 extra shapes, each { o: 'a' add | 's' subtract,
      // t, ...its shape } (like Lightroom's Add / Subtract). Blemish spots (adj.hl) are at the end of this file.
      // Top-level names are var / function: this file is pasted into the middle of the booth script.
      var DESK_MASK_MAX = 8;
      var DESK_MASK_LOCAL_KEYS = [
        ['b', 'Exposure', -60, 60], ['c', 'Contrast', -50, 50], ['hi', 'Highlights', -100, 40], ['sh', 'Shadows', -40, 100],
        ['w', 'Warmth (cool ↔ warm)', -50, 50], ['s', 'Saturation', -100, 60], ['sp', 'Sharpness', 0, 100], ['n', 'Soften (smooth)', 0, 100],
        ['wh', 'Whites', -100, 100], ['bk', 'Blacks', -100, 100], ['tmp', 'Temp (blue ↔ yellow)', -100, 100], ['tnt', 'Tint (green ↔ magenta)', -100, 100],
        ['vib', 'Vibrance', -100, 100], ['cla', 'Clarity', -100, 100], ['dhz', 'Dehaze', -100, 100]
      ];
      var DESK_MASK_HAND = 'brl', DESK_MASK_AUTO = 'pcyf', DESK_MASK_PARTS = 'fkhc', DESK_MASK_PARTS_MAX = 4;
      function deskMaskNum(v, lo, hi, dec) {
        v = Number(v); if (!isFinite(v)) v = lo < 0 && hi > 0 ? 0 : lo;
        v = Math.max(lo, Math.min(hi, v));
        var k = Math.pow(10, dec || 0); return Math.round(v * k) / k;
      }
      function deskMaskName(m) {
        if (m && m.t === 'f') return ({ f: 'Face skin', k: 'Body skin', h: 'Hair', c: 'Clothes' })[m.pt] || 'Person part';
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
          o.pt = (typeof m.pt === 'string' && m.pt.length === 1 && DESK_MASK_PARTS.indexOf(m.pt) >= 0) ? m.pt : 'f';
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
        if (m.t === 'f') return 'f' + (m.pt || 'f');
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
        p0: [['☀ Brighten', { b: 18, sh: 15 }], ['🔥 Warm', { w: 15 }], ['✨ Pop', { cla: 15, vib: 18 }]],
        p1: [['🌙 Darken', { b: -25, hi: -20 }], ['🩶 Calm colours', { s: -35 }], ['🌫 Soften', { n: 45, cla: -25 }]],
        ff: [['☀ Brighten', { b: 14, sh: 18 }], ['🫧 Smooth skin', { n: 35, cla: -15 }], ['🔥 Warm', { w: 12 }]],
        fk: [['☀ Brighten', { b: 12, sh: 12 }], ['🫧 Smooth skin', { n: 30, cla: -10 }], ['🔥 Warm', { w: 10 }]],
        fh: [['✨ Shine', { cla: 22, hi: 15 }], ['🌑 Deepen', { b: -12, s: 15 }]],
        fc: [['🎨 Pop', { vib: 28, cla: 12 }], ['🩶 Calm', { s: -35 }], ['🌙 Darken', { b: -15 }]],
        '*': [['☀ Brighten', { b: 20 }], ['🌙 Darken', { b: -20 }], ['🔥 Warm', { w: 15 }]]
      };
      function deskMaskQuick(m) { return DESK_MASK_QUICK[deskMaskKindOf(m)] || DESK_MASK_QUICK['*']; }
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
      function deskMaskPerson(src) {
        if (deskMaskSegState() !== 'ready') { deskMaskWantSeg(); return null; }
        var fp = deskMaskFingerprint(src), hit = deskMaskPersonCache.find(function (e) { return e.fp === fp; });
        if (hit) return hit.m;
        var m = personMask(src, src.width, src.height, 512);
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
          var parts = src ? deskMaskPersonParts(src) : null; if (!parts || !parts[m.pt || 'f']) return null;
          x.drawImage(parts[m.pt || 'f'], 0, 0, w, h);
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
      function deskApplyMasks(c, mk, src, cache) {
        var w = c.width, h = c.height, ctx = c.getContext('2d', { willReadFrequently: true });
        (mk || []).forEach(function (m) {
          var M = null, key = '', hit = null;
          if (cache) { key = deskMaskAreaKey(m, w, h, src); hit = cache.list.find(function (e) { return e.k === key; }); M = hit ? hit.M : null; }
          if (!M) {
            M = deskMaskCanvas(m, w, h, src); if (!M) return;
            if (cache) { cache.list.unshift({ k: key, M: M }); while (cache.list.length > 10) cache.list.pop().M.width = 0; }
          }
          var t = document.createElement('canvas'); t.width = w; t.height = h;
          var tx = t.getContext('2d', { willReadFrequently: true }); tx.drawImage(c, 0, 0);
          deskApplyGlobal(t, m.a || {});
          tx.globalCompositeOperation = 'destination-in'; tx.drawImage(M, 0, 0);
          var amt = m.amt == null ? 1 : Math.max(0, Math.min(1, m.amt / 100));
          ctx.save(); ctx.globalAlpha = amt; ctx.drawImage(t, 0, 0); ctx.restore();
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
              if (!(t && t.adj && Array.isArray(t.adj.mk) && t.adj.mk.some(function (m) { return m && (m.t === 'f' || (Array.isArray(m.pa) && m.pa.some(function (q) { return q && q.t === 'f'; }))); }))) return;
              t.canvas = null; t._pvCanvas = null; t._pvSig = '';
              try { deskThumb(t); } catch (e) { }
            });
            if (typeof deskSchedulePreview === 'function') deskSchedulePreview();
          } catch (e) { }
          try { if (typeof deskEdMaskUi === 'function') deskEdMaskUi(false); deskEdSchedule(); } catch (e) { }
        }, function () { deskMaskPartsAsked = false; try { deskEdMaskUi(false); } catch (e) { } });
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
          while (deskMaskPartsCache.length > 24) { var old = deskMaskPartsCache.pop(); try { Object.keys(old.m || {}).forEach(function (k) { old.m[k].width = 0; }); } catch (e) { } }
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
          try { if (typeof deskEdMaskUi === 'function') deskEdMaskUi(false); } catch (e) { }   // "Finding…" -> the usual hint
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
            cv = hit[m.pt || 'f'];
          } else return '';
          if (!cv) return 'empty';
          return deskMaskCoverage(cv) < 0.002 ? 'empty' : 'ok';
        } catch (e) { return ''; }
      }
      // Waits until the AI masks this look uses are ready for photo c (person / parts model loaded, parts found), so
      // deskApplyAdj right after includes them. At most 45 s; never throws.
      function deskMasksReady(c, adj) {
        try {
          var a = deskAdjClean(adj); if (!a || !a.mk || !c) return Promise.resolve();
          var kinds = '';
          a.mk.forEach(function (m) { kinds += m.t; (m.pa || []).forEach(function (q) { kinds += q.t; }); });
          var jobs = [];
          if (kinds.indexOf('p') >= 0 && deskMaskSegState() === 'loading') jobs.push(loadSegmenter().then(null, function () { }));
          var ps = deskMaskPartsState();
          if (kinds.indexOf('f') >= 0 && ps !== 'none' && ps !== 'failed') {
            var src = deskMaskSrc(c);   // same as deskApplyAdj makes from the same photo, so the result is found there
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
