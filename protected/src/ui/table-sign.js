      // ---- Printable table signs (A5, 300 dpi PNG) ----
      //   'wifi'    "Join our Wi-Fi": the booth Wi-Fi QR, name and password (the apps). The photos' QR is not on it: guests get that
      //             on the booth screen after each session.
      //   'photos'  "Scan for your photos": the event gallery QR (the website booth).
      // No logo at the bottom unless the operator picks "My logo". The photobooth4u logo is never printed on a sign.
      // The preview (mouse over the QR or a button, or a tap) shows the very picture that Download saves.
      // Top-level names are `var` / function only: this part is pasted into the middle of the booth script.
      var SIGN_W = 1748, SIGN_H = 2480;
      var SIGN_LOGO_BOX = { w: 680, h: 230, cy: 2205 };   // where the own logo goes, under the last line of text
      var SIGN_NO_LOGO_DY = 75;                           // without a logo everything moves down a little, so the card is not empty at the bottom
      var signLogo = { on: false, id: '' };               // saved with the setup
      var signPv = { kind: '', sig: '', url: '', gen: 0, timer: 0, modal: '', back: null };

      function cleanSignLogo(v) {
        v = v && typeof v === 'object' ? v : {};
        return { on: v.on === true, id: typeof v.id === 'string' && /^a[A-Za-z0-9]{8,32}$/.test(v.id) ? v.id : '' };
      }
      // The sign's own logo, or else the one the operator already uses on the Welcome screen, in the top-left corner or on the print.
      function signLogoId() {
        if (signLogo.id) return signLogo.id;
        try { return brandId('w') || brandId('c') || ''; } catch (e) { return ''; }
      }
      async function signLogoPicture() {
        var id = signLogo.on ? signLogoId() : '';
        if (!id) return null;
        if (!ASSETS[id]) { try { await ensureAssets([id]); } catch (e) { } }
        if (!ASSETS[id]) return null;
        var im = assetImg(id);
        if (im && im.naturalWidth) return im;
        return new Promise(function (resolve) {
          var p = new Image();
          p.onload = function () { resolve(p.naturalWidth ? p : null); };
          p.onerror = function () { resolve(null); };
          p.src = ASSETS[id].url;
        });
      }
      // The part of the logo that is not see-through (many PNG logos have a wide empty border), and whether it is a pale logo that
      // would not show on the white card.
      function signLogoLook(im) {
        var iw = im.naturalWidth, ih = im.naturalHeight, all = { x: 0, y: 0, w: iw, h: ih, pale: false };
        var k = Math.min(1, 200 / Math.max(iw, ih)), w = Math.max(1, Math.round(iw * k)), h = Math.max(1, Math.round(ih * k));
        var c = document.createElement('canvas'); c.width = w; c.height = h;
        try {
          var x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(im, 0, 0, w, h);
          var d = x.getImageData(0, 0, w, h).data, x0 = w, y0 = h, x1 = -1, y1 = -1, sum = 0, n = 0, clear = 0;
          for (var i = 0, p = 0; i < d.length; i += 4, p++) {
            if (d[i + 3] < 24) { clear++; continue; }
            var px = p % w, py = (p - px) / w;
            if (px < x0) x0 = px; if (px > x1) x1 = px; if (py < y0) y0 = py; if (py > y1) y1 = py;
            sum += (d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114) * d[i + 3]; n += d[i + 3];
          }
          if (x1 < 0) return all;
          x0 = Math.max(0, x0 - 1); y0 = Math.max(0, y0 - 1); x1 = Math.min(w, x1 + 2); y1 = Math.min(h, y1 + 2);
          return { x: x0 / w * iw, y: y0 / h * ih, w: (x1 - x0) / w * iw, h: (y1 - y0) / h * ih, pale: clear > w * h * 0.08 && sum / n > 205 };
        } catch (e) { return all; }
        finally { pbReleaseCanvas(c); }
      }
      function drawSignLogo(x, im) {
        var a = signLogoLook(im), B = SIGN_LOGO_BOX, pad = a.pale ? 34 : 0;
        var s = Math.min((B.w - pad * 2) / a.w, (B.h - pad * 2) / a.h), w = a.w * s, h = a.h * s, lx = (SIGN_W - w) / 2, ly = B.cy - h / 2;
        if (a.pale) {      // a white logo: on a dark plate
          var X = lx - pad - 14, Y = ly - pad, W = w + pad * 2 + 28, H = h + pad * 2, r = Math.min(36, H / 2);
          x.fillStyle = '#1C1A1E'; x.beginPath(); x.moveTo(X + r, Y);
          x.arcTo(X + W, Y, X + W, Y + H, r); x.arcTo(X + W, Y + H, X, Y + H, r); x.arcTo(X, Y + H, X, Y, r); x.arcTo(X, Y, X + W, Y, r);
          x.closePath(); x.fill();
        }
        x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
        x.drawImage(im, a.x, a.y, a.w, a.h, lx, ly, w, h);
      }
      // What is on the sign. null = there is nothing to make a sign of yet.
      function signText(kind) {
        var ink = '#1C1A1E', dim = '#6B666C';
        if (kind === 'wifi') {
          var w = wifiInfo(); if (!w) return null;
          return {
            qr: wifiQrText(w), head: 'JOIN OUR WI-FI', file: 'wifi-sign', title: 'Wi-Fi sign',
            lines: [
              { t: w.ssid, y: 1860, wt: 800, size: 72, c: ink, fit: true },
              { t: w.pass ? 'Password: ' + w.pass : 'No password', y: 1940, wt: 600, size: 54, c: dim, fit: true },
              { t: 'Point your phone camera here, then scan your photo QR at the booth.', y: 2030, wt: 600, size: 46, c: dim, fit: true }   // 46 px touched the edges of the card
            ]
          };
        }
        if (!currentFolderLink) return null;
        return {
          qr: String(currentFolderLink), head: 'SCAN FOR YOUR PHOTOS', file: 'qr-sign', title: 'QR sign',
          lines: [
            { t: 'Open your phone camera and point it here.', y: 1880, wt: 700, size: 58, c: ink },
            { t: 'Every photo from the booth lands in this gallery.', y: 1960, wt: 600, size: 46, c: dim },
            { t: 'No signal at the booth? Your photo still arrives later.', y: 2030, wt: 600, size: 46, c: dim }
          ]
        };
      }
      function signEventName() { return ((labelInput && labelInput.value) || '').trim(); }
      function signMissing(kind) { return kind === 'wifi' ? 'Add the booth Wi-Fi name first.' : 'Set up the event folder first.'; }

      // Draws the whole sign. Resolves to { canvas, info, name, logoMissing }, or null when there is nothing to show yet.
      async function drawSign(kind) {
        var info = signText(kind); if (!info) return null;
        var q = qrcode(0, 'M'); q.addData(String(info.qr)); q.make();
        try { if (document.fonts && document.fonts.ready) await document.fonts.ready; } catch (e) { }
        var pic = await signLogoPicture(), dy = pic ? 0 : SIGN_NO_LOGO_DY, W = SIGN_W, H = SIGN_H;
        var c = document.createElement('canvas'); c.width = W; c.height = H;
        var x = c.getContext('2d'), name = signEventName();
        var fit = function (t, font, size, maxW) { var f = size; do { x.font = font.replace('#', f); f -= 4; } while (f > 40 && x.measureText(t).width > maxW); };
        x.fillStyle = '#F5F1EA'; x.fillRect(0, 0, W, H);
        x.fillStyle = '#ffffff'; x.fillRect(110, 110, W - 220, H - 220);
        x.textAlign = 'center';
        x.fillStyle = '#6B666C'; fit(info.head, "800 #px 'Manrope', system-ui, sans-serif", 64, W - 400);
        x.fillText(info.head, W / 2, 330 + dy);
        x.fillStyle = '#1C1A1E'; fit(name || 'Photo booth', "600 #px 'Fraunces', Georgia, serif", 150, W - 360);
        x.fillText(name || 'Photo booth', W / 2, 500 + dy);
        var n = q.getModuleCount(), cell = Math.floor(1100 / (n + 4)), qs = cell * (n + 4), ox = Math.round((W - qs) / 2), oy = 620 + dy;
        x.fillStyle = '#ffffff'; x.fillRect(ox, oy, qs, qs);
        x.fillStyle = '#000000';
        for (var r = 0; r < n; r++) for (var k = 0; k < n; k++) if (q.isDark(r, k)) x.fillRect(ox + (k + 2) * cell, oy + (r + 2) * cell, cell, cell);
        x.strokeStyle = '#E4DCCF'; x.lineWidth = 6; x.strokeRect(ox - 3, oy - 3, qs + 6, qs + 6);
        info.lines.forEach(function (l) {
          var font = l.wt + " #px 'Manrope', system-ui, sans-serif";
          x.fillStyle = l.c;
          if (l.fit) fit(l.t, font, l.size, W - 360); else x.font = font.replace('#', l.size);
          x.fillText(l.t, W / 2, l.y + dy);
        });
        if (pic) drawSignLogo(x, pic);
        return { canvas: c, info: info, name: name, logoMissing: !!(signLogo.on && signLogoId() && !pic) };
      }

      async function downloadSign(kind) {
        var s = null;
        try { s = await drawSign(kind); } catch (e) { showToast('The sign could not be made: ' + ((e && e.message) || e), 5000); return; }
        if (!s) { showToast(signMissing(kind)); return; }
        try {
          if (s.logoMissing) { showToast('Your logo did not load, so the sign was not saved. Tap Change to add it again, or pick No logo.', 6000); return; }
          await saveSignPng(s.canvas, s.info.file, s.name, s.info.title);
        } finally { pbReleaseCanvas(s.canvas); }
      }

      // ---- Preview ----
      // Kept until something on the sign changes, so moving the mouse over it again costs nothing.
      function signSig(kind) {
        var i = signText(kind); if (!i) return '';
        return JSON.stringify([kind, i.qr, i.lines[0].t, i.lines[1].t, signEventName(), signLogo.on ? signLogoId() : '']);
      }
      async function signPreviewUrl(kind) {
        var sig = signSig(kind); if (!sig) return '';
        if (signPv.sig === sig && signPv.url) return signPv.url;
        var s = await drawSign(kind); if (!s) return '';
        var small = document.createElement('canvas'), url = '';
        try {
          small.width = SIGN_W / 2; small.height = SIGN_H / 2;
          var x = small.getContext('2d'); x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
          x.drawImage(s.canvas, 0, 0, small.width, small.height);
          url = small.toDataURL('image/png');
        } finally { pbReleaseCanvas(s.canvas); pbReleaseCanvas(small); }
        if (!s.logoMissing) { signPv.sig = sig; signPv.url = url; }
        return url;
      }
      // Beside the thing the mouse is on (and beside the buttons, so it never hides them): right, else left, else above or below.
      // Always whole on the screen.
      function placeSignPeek(el, by, row) {
        var a = by.getBoundingClientRect(), r = { top: a.top, bottom: a.bottom, height: a.height, left: a.left, right: a.right, width: a.width };
        [].forEach.call(row ? row.children : [], function (b) {
          var q = b.getBoundingClientRect(); if (!q.width) return;
          r.left = Math.min(r.left, q.left); r.right = Math.max(r.right, q.right);
        });
        r.width = r.right - r.left;
        var gap = 14, m = 10, vw = window.innerWidth, vh = window.innerHeight;
        var h = Math.min(480, vh - m * 2), w = Math.round((h - 16) * SIGN_W / SIGN_H) + 16, left, top = r.top + r.height / 2 - h / 2;
        if (vw - r.right >= w + gap + m) left = r.right + gap;
        else if (r.left >= w + gap + m) left = r.left - gap - w;
        else {
          var up = r.top > vh - r.bottom;
          h = Math.max(160, Math.min(h, (up ? r.top : vh - r.bottom) - gap - m)); w = Math.round((h - 16) * SIGN_W / SIGN_H) + 16;
          left = r.left + r.width / 2 - w / 2; top = up ? r.top - gap - h : r.bottom + gap;
        }
        el.style.width = w + 'px'; el.style.height = h + 'px';
        el.style.left = Math.max(m, Math.min(left, vw - w - m)) + 'px';
        el.style.top = Math.max(m, Math.min(top, vh - h - m)) + 'px';
      }
      function hideSignPeek() {
        clearTimeout(signPv.timer); signPv.gen++;
        var el = document.getElementById('signPeek'); if (el) el.hidden = true;
      }
      function showSignPeek(kind, by, row) {
        hideSignPeek();
        var gen = signPv.gen;
        signPv.timer = setTimeout(async function () {
          var url = ''; try { url = await signPreviewUrl(kind); } catch (e) { }
          var el = document.getElementById('signPeek');
          if (!url || !el || gen !== signPv.gen || signPv.modal || !by.isConnected) return;
          el.querySelector('img').src = url;
          placeSignPeek(el, by, row);
          el.hidden = false;
        }, 140);
      }
      async function renderSignModal() {
        var kind = signPv.modal, img = document.getElementById('signPvImg'); if (!kind || !img) return;
        var url = ''; try { url = await signPreviewUrl(kind); } catch (e) { }
        if (signPv.modal !== kind) return;
        if (!url) { closeSignModal(); showToast(signMissing(kind)); return; }
        img.src = url;
      }
      function openSignModal(kind) {
        hideSignPeek();
        if (!signText(kind)) { showToast(signMissing(kind)); return; }
        signPv.modal = kind; signPv.back = document.activeElement;
        document.getElementById('signPvTitle').textContent = kind === 'wifi' ? 'Your Wi-Fi sign' : 'Your QR sign';
        document.getElementById('signPvModal').hidden = false;
        refreshSignUI();
        renderSignModal();
        try { document.getElementById('signPvClose').focus({ preventScroll: true }); } catch (e) { }
      }
      function closeSignModal() {
        var m = document.getElementById('signPvModal'); if (!m || m.hidden) return;
        m.hidden = true; signPv.modal = '';
        document.getElementById('signPvImg').removeAttribute('src');
        try { if (signPv.back && signPv.back.isConnected) signPv.back.focus({ preventScroll: true }); } catch (e) { }
        signPv.back = null;
      }

      // ---- "Logo on the sign": No logo / My logo (under each sign's QR and in the preview) ----
      function refreshSignUI() {
        var id = signLogoId(), a = id && typeof ASSETS !== 'undefined' && ASSETS ? ASSETS[id] : null;
        document.querySelectorAll('.sign-logo').forEach(function (box) {
          box.querySelectorAll('[data-sign-logo]').forEach(function (b) {
            var on = (b.dataset.signLogo === 'own') === !!signLogo.on;
            b.classList.toggle('active', on); b.setAttribute('aria-pressed', on ? 'true' : 'false');
          });
          box.querySelector('.sign-own').hidden = !signLogo.on;
          var im = box.querySelector('.sign-own img');
          if (a) { if (im.getAttribute('src') !== a.url) im.src = a.url; } else im.removeAttribute('src');
          im.hidden = !a;
        });
      }
      function signLogoChanged() {
        refreshSignUI();
        scheduleSetupSave();
        if (signPv.modal) renderSignModal();
      }
      (function initTableSigns() {
        var file = document.getElementById('signLogoFile'), modal = document.getElementById('signPvModal');
        if (!file || !modal) return;
        document.querySelectorAll('.sign-logo').forEach(function (box) {
          box.addEventListener('click', function (e) {
            var b = e.target.closest('button'); if (!b) return;
            if (b.dataset.signLogo === 'none') { signLogo.on = false; signLogoChanged(); }
            else if (b.dataset.signLogo === 'own') {
              if (!signLogoId()) { file.click(); return; }       // nothing to show yet: pick one first
              signLogo.on = true; signLogoChanged();
            } else if (b.classList.contains('sign-change')) file.click();
          });
        });
        file.addEventListener('change', async function () {
          var f = file.files[0]; file.value = '';
          if (!f) return;
          try {
            signLogo.id = await addAsset(await readImageFile(f, 1000));
            signLogo.on = true;
            signLogoChanged();
          } catch (err) { showToast((err && err.message) || 'That image could not be opened.', 4000); }
        });
        [['wifi', ['deskWifiQrImg', 'wifiSignPvBtn', 'wifiSignBtn']], ['photos', ['driveFolderQrImg', 'qrSignPvBtn', 'qrSignBtn']]].forEach(function (g) {
          g[1].forEach(function (id) {
            var el = document.getElementById(id); if (!el) return;
            var isImg = el.tagName === 'IMG';
            // The apps show the gallery QR without a sign: no preview there.
            var has = function () { var t = document.getElementById(g[1][1]); return !isImg || !!(t && t.offsetParent !== null); };
            el.addEventListener('pointerenter', function (e) { if (e.pointerType === 'mouse' && has()) showSignPeek(g[0], el, document.getElementById(g[1][2]).parentElement); });
            el.addEventListener('pointerleave', hideSignPeek);
            el.addEventListener('click', function () {
              hideSignPeek();
              if (id === g[1][2]) downloadSign(g[0]); else if (has()) openSignModal(g[0]);
            });
          });
        });
        document.addEventListener('scroll', hideSignPeek, { capture: true, passive: true });
        document.getElementById('signPvClose').addEventListener('click', closeSignModal);
        document.getElementById('signPvSave').addEventListener('click', function () { var k = signPv.modal; closeSignModal(); if (k) downloadSign(k); });
        modal.addEventListener('click', function (e) { if (e.target === modal) closeSignModal(); });
        document.addEventListener('keydown', function (e) {
          if (e.key === 'Escape' && !modal.hidden) { e.preventDefault(); e.stopPropagation(); closeSignModal(); }
        }, true);
      })();
