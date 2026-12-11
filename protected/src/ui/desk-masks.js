      // ---- Photographer Desk: masks (Lightroom-style local adjustments) ----
      // A mask picks part of the photo; its own sliders change only that part. Masks live in the photo's adj as adj.mk,
      // so every place that runs deskApplyAdj (preview, thumbnails, print, QR copy) uses them. Positions are 0..1 of the
      // whole (uncropped) photo, so they fit at any size. Kinds:
      //   p  Person (AI, the booth's background-removal model); with i = 1 it is "Background"
      //   b  Brush strokes  s: [[radius, feather, erase, x1, y1, x2, y2, ...], ...]  (radius as part of the long side)
      //   r  Radial  x, y, rx, ry, f (feather %)       l  Linear  x0, y0 (full effect) -> x1, y1 (no effect)
      //   c  Colour range  col: [r, g, b], tol         y  Brightness range  lo, hi (0..100)
      // p / c / y find their area by themselves, so they may be saved in My presets; b / r / l stay on one photo.
      // Top-level names are var / function: this file is pasted into the middle of the booth script.
      var DESK_MASK_MAX = 8;
      var DESK_MASK_LOCAL_KEYS = [
        ['b', 'Exposure', -60, 60], ['c', 'Contrast', -50, 50], ['hi', 'Highlights', -100, 40], ['sh', 'Shadows', -40, 100],
        ['w', 'Warmth (cool ↔ warm)', -50, 50], ['s', 'Saturation', -100, 60], ['sp', 'Sharpness', 0, 100], ['n', 'Soften (smooth)', 0, 100]
      ];
      var DESK_MASK_HAND = 'brl', DESK_MASK_AUTO = 'pcy';
      function deskMaskNum(v, lo, hi, dec) {
        v = Number(v); if (!isFinite(v)) v = lo < 0 && hi > 0 ? 0 : lo;
        v = Math.max(lo, Math.min(hi, v));
        var k = Math.pow(10, dec || 0); return Math.round(v * k) / k;
      }
      function deskMaskName(m) {
        return ({ p: m && m.i ? 'Background' : 'Person', b: 'Brush', r: 'Radial', l: 'Linear', c: 'Colour', y: 'Brightness' })[m && m.t] || 'Mask';
      }
      // A clean copy of one mask, or null when it is not a mask. effective: also null when it changes nothing yet.
      function deskMaskClean(m, effective) {
        if (!m || typeof m !== 'object' || typeof m.t !== 'string' || m.t.length !== 1 || (DESK_MASK_HAND + DESK_MASK_AUTO).indexOf(m.t) < 0) return null;
        var o = { t: m.t }, any = false;
        if (m.i) o.i = 1;
        o.a = {};
        DESK_MASK_LOCAL_KEYS.forEach(function (k) {
          var v = Math.round(Number(m.a && m.a[k[0]]) || 0);
          if (v) { o.a[k[0]] = Math.max(k[2], Math.min(k[3], v)); any = true; }
        });
        if (m.t === 'b') {
          var pts = 0;
          o.s = (Array.isArray(m.s) ? m.s : []).slice(0, 300).map(function (st) {
            if (!Array.isArray(st) || st.length < 5) return null;
            var out = [deskMaskNum(st[0], 0.002, 0.3, 4), deskMaskNum(st[1], 0, 100, 0), st[2] ? 1 : 0];
            for (var j = 3; j + 1 < st.length && pts < 8000; j += 2, pts++) out.push(deskMaskNum(st[j], -0.2, 1.2, 4), deskMaskNum(st[j + 1], -0.2, 1.2, 4));
            return out.length > 3 ? out : null;
          }).filter(Boolean);
          if (!o.s.some(function (st) { return !st[2]; })) { if (effective && !o.i) return null; }
        } else if (m.t === 'r') {
          o.x = deskMaskNum(m.x, -0.5, 1.5, 4); o.y = deskMaskNum(m.y, -0.5, 1.5, 4);
          o.rx = deskMaskNum(m.rx, 0.005, 1.5, 4); o.ry = deskMaskNum(m.ry, 0.005, 1.5, 4); o.f = deskMaskNum(m.f, 0, 100, 0);
        } else if (m.t === 'l') {
          o.x0 = deskMaskNum(m.x0, -0.5, 1.5, 4); o.y0 = deskMaskNum(m.y0, -0.5, 1.5, 4);
          o.x1 = deskMaskNum(m.x1, -0.5, 1.5, 4); o.y1 = deskMaskNum(m.y1, -0.5, 1.5, 4);
          if (o.x0 === o.x1 && o.y0 === o.y1) o.y1 = deskMaskNum(o.y1 + 0.01, -0.5, 1.5, 4);
        } else if (m.t === 'c') {
          if (!Array.isArray(m.col) || m.col.length !== 3) { if (effective) return null; }
          else o.col = m.col.map(function (v) { return deskMaskNum(v, 0, 255, 0); });
          o.tol = deskMaskNum(m.tol == null ? 30 : m.tol, 0, 100, 0);
        } else if (m.t === 'y') {
          var lo = deskMaskNum(m.lo, 0, 100, 0), hi = deskMaskNum(m.hi == null ? 100 : m.hi, 0, 100, 0);
          o.lo = Math.min(lo, hi); o.hi = Math.max(lo, hi);
        }
        if (effective && !any) return null;
        return o;
      }
      function deskMasksClean(list, effective) {
        return (Array.isArray(list) ? list : []).slice(0, DESK_MASK_MAX).map(function (m) { return deskMaskClean(m, effective); }).filter(Boolean);
      }
      // Without the hand-drawn masks (brush / radial / linear): for My presets and "auto-apply to new photos".
      function deskAdjNoHandMasks(a) {
        if (!a || !a.mk) return a;
        var o = Object.assign({}, a), mk = a.mk.filter(function (m) { return m && DESK_MASK_AUTO.indexOf(m.t) >= 0; });
        if (mk.length) o.mk = mk; else delete o.mk;
        return Object.keys(o).length ? o : null;
      }
      function deskAdjHasHandMasks(a) { return !!(a && Array.isArray(a.mk) && a.mk.some(function (m) { return m && DESK_MASK_HAND.indexOf(m.t) >= 0; })); }
      // A preset picked in the editor keeps this photo's masks; a preset that brings its own (person / colour /
      // brightness) masks replaces those, and the hand-drawn ones stay.
      function deskEdKeepMasks(next) {
        next = JSON.parse(JSON.stringify(next || {}));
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
        var d = src.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, src.width, src.height).data, h = 2166136261, step = Math.max(4, Math.floor(d.length / 4 / 211) * 4);
        for (var i = 0; i < d.length; i += step) { h ^= d[i] + (d[i + 1] << 8) + (d[i + 2] << 16); h = Math.imul(h, 16777619); }
        return src.width + 'x' + src.height + ':' + (h >>> 0);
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
              if (!(t && t.adj && Array.isArray(t.adj.mk) && t.adj.mk.some(function (m) { return m && m.t === 'p'; }))) return;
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
        var out = document.createElement('canvas'); out.width = w; out.height = h;
        var x = out.getContext('2d'); x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
        if (m.t === 'p') {
          var pm = src ? deskMaskPerson(src) : null; if (!pm) return null;
          x.drawImage(pm, 0, 0, w, h);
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
      function deskApplyMasks(c, mk, src) {
        var w = c.width, h = c.height, ctx = c.getContext('2d', { willReadFrequently: true });
        (mk || []).forEach(function (m) {
          var M = deskMaskCanvas(m, w, h, src); if (!M) return;
          var t = document.createElement('canvas'); t.width = w; t.height = h;
          var tx = t.getContext('2d', { willReadFrequently: true }); tx.drawImage(c, 0, 0);
          deskApplyGlobal(t, m.a || {});
          tx.globalCompositeOperation = 'destination-in'; tx.drawImage(M, 0, 0);
          ctx.drawImage(t, 0, 0);
          t.width = 0; M.width = 0;
        });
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
