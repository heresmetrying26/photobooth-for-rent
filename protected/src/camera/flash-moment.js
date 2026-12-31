      // ---- The saved photo is the moment of the flash (iPad and Android tablets) ----
      // Client, 2026-12-31: "it captured, but if they move around 1 s after, what is saved is changed". The live-view frame of the flash was
      // taken in time, then the camera's own full-size photo, exposed up to 2.5 s later (Android ImageCapture) or a few tenths later (iPad,
      // AVCapturePhotoOutput), became the photo. shotSceneMatch() only asks "is this the same scene?" (it is for an old photo from the
      // camera's buffer); a guest who turned away in front of the same backdrop still scores 0.8. So the two are now compared part by part:
      // the full-size photo is only used when nobody moved and the light is the same, else the frame of the flash is the photo.
      // `var` and functions only.
      var FM_W = 160;             // the compared pictures are this wide: a face in a group of six is still about 15 px
      var FM_BLOCK = 8;           // parts of 8 x 8 px
      var FM_BLOCK_MAX = 7;       // grey levels (0-255) one part may differ on average, after edges and noise are allowed for
      var FM_PARTS = 3;           // this many parts that touch each other = somebody moved, or the light changed
      function fmTablet() { return !!(IS_ANDROID_APP || IS_IOS_APP); }
      function fmSize(w, h) { return { w: FM_W, h: Math.max(60, Math.min(300, Math.round(FM_W * h / Math.max(1, w)))) }; }
      function fmSig(src, sx, sy, sw, sh, mir, size) { size = size || fmSize(sw, sh); return fmSoft(shotSceneSig(src, sx, sy, sw, sh, mir, size.w, size.h)); }
      // A light 3 x 3 average: takes sensor noise and JPEG blocks out.
      function fmSoft(s) {
        var w = s.w, h = s.h, a = s.g, b = new Float32Array(w * h), x, y, i, j, t, n, yy, xx;
        for (y = 0; y < h; y++) for (x = 0; x < w; x++) {
          t = 0; n = 0;
          for (j = -1; j <= 1; j++) for (i = -1; i <= 1; i++) { yy = y + j; xx = x + i; if (yy >= 0 && yy < h && xx >= 0 && xx < w) { t += a[yy * w + xx]; n++; } }
          b[y * w + x] = t / n;
        }
        return { w: w, h: h, g: b };
      }
      function fmHalf(s, k) {      // k times smaller, by averaging
        var w = Math.floor(s.w / k), h = Math.floor(s.h / k), g = new Float32Array(w * h);
        for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) { var t = 0; for (var j = 0; j < k; j++) for (var i = 0; i < k; i++) t += s.g[(y * k + j) * s.w + x * k + i]; g[y * w + x] = t / (k * k); }
        return { w: w, h: h, g: g };
      }
      // How alike a and the zoomed / shifted b are (-1..1), on every `step`-th pixel. b is read between its pixels.
      function fmScore(a, b, z, dx, dy, step) {
        var w = a.w, h = a.h, A = a.g, B = b.g, cx = (w - 1) / 2, cy = (h - 1) / 2, n = 0, sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0;
        for (var y = 1; y < h - 1; y += step) {
          var py = cy + (y - cy) * z + dy, y0 = py | 0, fy = py - y0; if (py < 0 || y0 + 1 >= h) continue;
          for (var x = 1; x < w - 1; x += step) {
            var px = cx + (x - cx) * z + dx, x0 = px | 0; if (px < 0 || x0 + 1 >= w) continue;
            var fx = px - x0, i = y0 * w + x0, u = A[y * w + x];
            var v = (B[i] * (1 - fx) + B[i + 1] * fx) * (1 - fy) + (B[i + w] * (1 - fx) + B[i + w + 1] * fx) * fy;
            n++; sa += u; sb += v; saa += u * u; sbb += v * v; sab += u * v;
          }
        }
        if (n < w * h / (step * step) * 0.5) return -1;
        var va = saa - sa * sa / n, vb = sbb - sb * sb / n;
        return va < n * 4 || vb < n * 4 ? 0 : (sab - sa * sb / n) / Math.sqrt(va * vb);
      }
      // The camera's photo shows a little more or less at the sides than its live view, always about the same middle: find that zoom.
      // Only a small shift is allowed (FM_SHIFT): a bigger one is a guest who moved in front of a plain backdrop, not the camera.
      var FM_SHIFT = 3;
      function fmAlign(a, b, zoom) {      // zoom: how much more or less the photo may show (0.2 = 20 %)
        zoom = zoom || 0.21;
        var A = fmHalf(a, 4), B = fmHalf(b, 4), best = { s: -2, z: 1, dx: 0, dy: 0 }, z, i, j, k, s;
        for (z = 1 - Math.floor(zoom / 0.03) * 0.03; z < 1.005 + zoom; z += 0.03) for (j = -1; j <= 1; j++) for (i = -1; i <= 1; i++) {
          s = fmScore(A, B, z, i * 0.7, j * 0.7, 1) - Math.abs(z - 1) * 0.03 - (Math.abs(i) + Math.abs(j)) * 0.002;
          if (s > best.s) best = { s: s, z: z, dx: i * 2.8, dy: j * 2.8 };
        }
        [[0.015, 1.4], [0.0075, 0.7], [0.004, 0.35]].forEach(function (st) {
          var c = best; best = { s: -2, z: c.z, dx: c.dx, dy: c.dy };
          for (k = -1; k <= 1; k++) for (j = -1; j <= 1; j++) for (i = -1; i <= 1; i++) {
            var X = c.dx + i * st[1], Y = c.dy + j * st[1]; if (Math.abs(X) > FM_SHIFT || Math.abs(Y) > FM_SHIFT) continue;
            s = fmScore(a, b, c.z + k * st[0], X, Y, 3);
            if (s > best.s) best = { s: s, z: c.z + k * st[0], dx: X, dy: Y };
          }
        });
        return best;
      }
      // b read at one point between its pixels; -1 outside.
      function fmAt(b, px, py) {
        var x0 = Math.floor(px), y0 = Math.floor(py), w = b.w, g = b.g;
        if (x0 < 0 || y0 < 0 || x0 + 1 >= w || y0 + 1 >= b.h) return -1;
        var fx = px - x0, fy = py - y0, i = y0 * w + x0;
        return (g[i] * (1 - fx) + g[i + 1] * fx) * (1 - fy) + (g[i + w] * (1 - fx) + g[i + w + 1] * fx) * fy;
      }
      // Did anything move, or the light change, between the flash (a) and the camera's photo (b)? { moved, parts, score }.
      function fmCompare(a, b, zoom) {
        if (!a || !b || a.w !== b.w || a.h !== b.h) return { moved: false, parts: 0, score: 0 };
        var w = a.w, h = a.h, n = w * h, al = fmAlign(a, b, zoom), cx = (w - 1) / 2, cy = (h - 1) / 2, x, y, i, u, v;
        var S = new Float32Array(n), ok = new Uint8Array(n);
        for (y = 0; y < h; y++) for (x = 0; x < w; x++) { v = fmAt(b, cx + (x - cx) * al.z + al.dx, cy + (y - cy) * al.z + al.dy); i = y * w + x; if (v >= 0) { S[i] = v; ok[i] = 1; } }
        // One brightness curve for the whole picture (the photo is often a bit brighter, has more contrast or darker corners): fitted three
        // times, each time without what does not fit, so a guest who moved does not bend it.
        var R = new Float32Array(n), F = null;      // u = F0 * v + F1 + F2 * (distance from the middle, squared)
        for (y = 0; y < h; y++) for (x = 0; x < w; x++) R[y * w + x] = ((x - cx) * (x - cx) + (y - cy) * (y - cy)) / (cx * cx + cy * cy);
        for (var r = 0; r < 3; r++) {
          var c = 0, su = 0, sv = 0, sr = 0, svv = 0, srr = 0, svr = 0, suv = 0, sur = 0, q0 = r === 1 ? 24 : 14;
          for (i = 0; i < n; i++) {
            if (!ok[i]) continue; u = a.g[i]; v = S[i]; var e = R[i];
            if (F && Math.abs(u - (F[0] * v + F[1] + F[2] * e)) > q0) continue;
            c++; su += u; sv += v; sr += e; svv += v * v; srr += e * e; svr += v * e; suv += u * v; sur += u * e;
          }
          if (c < n * 0.12) break;
          var vv = svv - sv * sv / c, rr = srr - sr * sr / c, vr = svr - sv * sr / c, uv = suv - su * sv / c, ur = sur - su * sr / c, det = vv * rr - vr * vr;
          var g0 = 1, k0 = 0;
          if (vv > c && det > vv * rr * 0.02) { g0 = (uv * rr - ur * vr) / det; k0 = (ur * vv - uv * vr) / det; } else if (vv > c) g0 = uv / vv;
          g0 = Math.max(0.5, Math.min(2, g0)); k0 = Math.max(-50, Math.min(50, k0));
          F = [g0, su / c - g0 * sv / c - k0 * sr / c, k0];
        }
        F = F || [1, 0, 0];
        // What is left, minus what an edge that sits half a pixel off would give.
        var bw = Math.floor(w / FM_BLOCK), bh = Math.floor(h / FM_BLOCK), hit = new Uint8Array(bw * bh);
        for (var by = 0; by < bh; by++) for (var bx = 0; bx < bw; bx++) {
          var t = 0, m = 0;
          for (y = by * FM_BLOCK; y < (by + 1) * FM_BLOCK; y++) for (x = bx * FM_BLOCK; x < (bx + 1) * FM_BLOCK; x++) {
            if (x < 1 || y < 1 || x >= w - 1 || y >= h - 1) continue;
            i = y * w + x; if (!ok[i]) continue;
            var gx = Math.abs(a.g[i + 1] - a.g[i - 1]) / 2, gy = Math.abs(a.g[i + w] - a.g[i - w]) / 2;
            var d = Math.abs(a.g[i] - (F[0] * S[i] + F[1] + F[2] * R[i])) - 0.8 * (gx + gy) - 5; if (d > 0) t += d; m++;
          }
          if (m > FM_BLOCK * FM_BLOCK / 2 && t / m > FM_BLOCK_MAX) hit[by * bw + bx] = 1;
        }
        var most = 0, seen = new Uint8Array(bw * bh);      // the biggest group of parts that touch
        for (i = 0; i < hit.length; i++) {
          if (!hit[i] || seen[i]) continue;
          var q = [i], size = 0; seen[i] = 1;
          while (q.length) {
            var p = q.pop(), qx = p % bw, qy = (p - qx) / bw; size++;
            for (var yy = Math.max(0, qy - 1); yy <= Math.min(bh - 1, qy + 1); yy++) for (var xx = Math.max(0, qx - 1); xx <= Math.min(bw - 1, qx + 1); xx++) { var o = yy * bw + xx; if (hit[o] && !seen[o]) { seen[o] = 1; q.push(o); } }
          }
          most = Math.max(most, size);
        }
        return { moved: most >= FM_PARTS, parts: most, score: al.s, z: al.z, gain: F[0] };
      }
      // Android: the camera's full-size photo against the frame of the flash (sig, taken when the shutter fired). True = keep the frame.
      function fmMoved(sig, src, sx, sy, sw, sh, mir, index, what) {
        if (!sig || !fmTablet()) return false;
        try {
          var r = fmCompare(sig, fmSig(src, sx, sy, sw, sh, mir, sig));
          try { usbLog('flash-moment', { index: index + 1, from: what, kept: r.moved ? 'flash' : 'full-size', parts: r.parts, zoom: Math.round(r.z * 100) / 100 }); } catch (e) { }
          return r.moved;
        } catch (e) { return false; }
      }
      // iPad: the camera app hands out its live picture at any moment, so one is asked for together with the photo. It is only opened when the
      // photo is here. A webcam or capture card on the iPad needs none: its photo already is the live picture of that moment.
      function fmPadFrame() {
        try {
          if (nativeCam.meta && nativeCam.meta.isExternal) return Promise.resolve(null);
          var o = { cache: 'no-store' };
          if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') o.signal = AbortSignal.timeout(3000);
          return fetch(nativeCamUrl('/avcam/frame?max=2400&q=0.95&t=' + Date.now()), o)
            .then(function (r) { return r && r.ok && r.status !== 204 ? r.blob() : null; }).then(function (b) { return b && b.size ? b : null; }).catch(function () { return null; });
        } catch (e) { return Promise.resolve(null); }
      }
      // The photo to use: `still` (already flipped when `mir`; null = the camera gave none) or the frame of the flash, as a canvas of its own.
      async function fmPadPick(frame, still, mir, index) {
        var blob = null, f = null, use = false, r = null;
        try {
          blob = await frame; if (!blob) return still;
          f = await decodeBlobToCanvas(blob, document.createElement('canvas'));
          if (!f.width || !f.height) return still;
          if (!still) use = true;
          else if ((f.width >= f.height) === (still.width >= still.height)) {
            var fa = f.width / f.height, pa = still.width / still.height, sx = 0, sy = 0, sw = still.width, sh = still.height;
            if (pa > fa * 1.01) { sw = Math.round(sh * fa); sx = Math.round((still.width - sw) / 2); }
            else if (pa < fa / 1.01) { sh = Math.round(sw / fa); sy = Math.round((still.height - sh) / 2); }
            var sig = fmSig(f, 0, 0, f.width, f.height, mir);
            r = fmCompare(sig, fmSig(still, sx, sy, sw, sh, false, sig), 0.06);
            use = r.moved;
          }
          try { usbLog('flash-moment', { index: index + 1, from: 'ipad', kept: use ? 'flash' : 'full-size', parts: r ? r.parts : -1, zoom: r ? Math.round(r.z * 100) / 100 : 0, frame: f.width + 'x' + f.height }); } catch (e) { }
          if (!use) return still;
          var c = document.createElement('canvas'); c.width = f.width; c.height = f.height;
          var x = c.getContext('2d'); if (mir) { x.translate(c.width, 0); x.scale(-1, 1); }
          x.drawImage(f, 0, 0); x.setTransform(1, 0, 0, 1, 0, 0);
          if (still) pbReleaseShotCanvas(still);
          return c;
        } catch (e) { return still; }
        finally { if (f) try { pbReleaseCanvas(f); } catch (e) { } }
      }
      // The white screen used to go off 0.3 s after the shutter, whether or not the camera had taken its photo: the photo was then lit
      // differently, and guests took the dark as "done" and moved. On a tablet it now stays on, with "Hold still", until the camera has it.
      // A DSLR on a tablet has its photo long before it has sent it: unchanged. Laptops: unchanged.
      var FM_FLASH_MAX = 1500;    // never longer than this
      var fmStills = 0;           // full-size photos the camera is taking right now
      var fmFlashNo = 0;
      // The session goes on while an Android tablet takes its photo: the white screen must be gone well before the next countdown. The iPad and a
      // webcam at full resolution are waited for, so nothing is behind it.
      function fmFlashLimit(index, n, between, waits) {
        return waits || index >= n - 1 || nativeCam.active || webcamRes.photo === 'max' ? FM_FLASH_MAX : Math.min(FM_FLASH_MAX, between * 600);
      }
      function fmFlashOff(shot, ms, limit) {
        var no = ++fmFlashNo, t0 = Date.now(), busy = true;
        if (!fmTablet() || currentDeviceId === USB_CAM_ID) { setTimeout(screenFlashOff, ms); return; }
        var done = function () { busy = false; }; Promise.resolve(shot).then(done, done);
        var look = function () {
          if (no !== fmFlashNo) return;      // the next flash is on already
          if ((busy || fmStills > 0) && Date.now() - t0 < limit && !(sess && sess.cancelled)) { screenFlash.classList.add('hold'); setTimeout(look, 40); return; }
          screenFlash.classList.remove('hold'); screenFlashOff();
        };
        setTimeout(look, ms);
      }
