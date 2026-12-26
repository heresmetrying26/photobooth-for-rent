      // ---- Guest QR card: booth Wi-Fi as step 1, the operator's own instructions, Large size (styles: ui/qr-guide.css) ----
      // Offline guests who scan the photo QR first get a page that never opens: their phone must join the booth Wi-Fi before that.
      // Setup > Session > "QR, timer & sharing" > "Help guests get their copy". All off / Normal by default: no booth changes by itself.
      var qrWifiStepOn = false;    // the Join Wi-Fi QR as step 1, above the photo QR (offline sharing only)
      var qrNoteOn = false;        // show qrNoteText under the QR
      var qrNoteText = '';
      var qrCardSize = 'm';        // 'm' Normal | 'l' Large
      var QR_NOTE_MAX = 240;
      // Only a network that is really set (typed by the operator, or the one this device is making right now). wifiInfo() also falls
      // back to the name waiting in the hotspot boxes, which is fine for a sign but would send guests to a Wi-Fi that is off.
      function qrStepWifi() {
        if (!LOCALSHARE) return null;
        try {
          var w = JSON.parse(localStorage.getItem(WIFI_KEY) || 'null');
          return w && w.ssid ? { ssid: String(w.ssid), pass: String(w.pass || '') } : null;
        } catch (e) { return null; }
      }
      function qrCleanNote(t) {
        return String(t == null ? '' : t).replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').slice(0, QR_NOTE_MAX);
      }
      function qrNoteNow() { return qrNoteOn ? qrCleanNote(qrNoteText).trim() : ''; }
      function qrNoteSample(lang) {
        var tl = lang === 'tl';
        if (qrWifiStepOn && LOCALSHARE) {   // step 1 already says to join: help with what goes wrong next
          return tl ? 'Ayaw bumukas? I-off muna ang mobile data, tapos i-scan ulit ang QR sa step 2.'
            : 'Page won\u2019t open? Turn off mobile data, then scan the QR in step 2 again.';
        }
        if (!LOCALSHARE) {
          return tl ? 'Buksan ang camera ng phone, i-scan ang QR, tapos i-save ang photo.'
            : 'Open your phone camera, scan the QR, then save your photo.';
        }
        return tl ? '1. Mag-connect muna sa booth Wi-Fi.\n2. Okay lang kung \u201cno internet\u201d. Huwag mag-disconnect.\n3. I-scan ang QR para makuha ang soft copy.'
          : '1. Connect to the booth Wi-Fi first.\n2. \u201cNo internet\u201d is OK. Stay connected.\n3. Scan the QR to get your soft copy.';
      }
      function qrNoteIsSample(t) {
        t = String(t || '').trim(); if (!t) return true;
        var was = qrWifiStepOn, hit = false;
        [true, false].forEach(function (w) { qrWifiStepOn = w; if (t === qrNoteSample('en') || t === qrNoteSample('tl')) hit = true; });
        qrWifiStepOn = was;
        return hit;
      }
      // Brings the card on screen in line with the settings. Safe to call at any time, as often as needed.
      function syncQrGuide() {
        if (!qrResults || !qrSection) return;
        var wifi = qrWifiStepOn ? qrStepWifi() : null, slot = null, own = [];
        [].forEach.call(qrResults.children, function (el) {
          if (!el.classList.contains('qr-result') || !el.dataset.kind) return;
          if (el.dataset.kind === 'wifi') slot = el; else own.push(el);
        });
        var steps = !!(wifi && own.length);
        if (!steps) { if (slot) qrResults.removeChild(slot); }
        else {
          if (!slot) {
            slot = document.createElement('div'); slot.className = 'qr-result'; slot.dataset.kind = 'wifi';
            slot.innerHTML = '<div class="qr-box"><img class="qr-img" alt="Join the booth Wi-Fi QR code"></div>' +
              '<div class="qr-side"><p class="qr-step-t">Join the booth Wi-Fi</p><p class="qr-net" data-net="ssid"></p><p class="qr-net" data-net="pass"></p>' +
              '<p class="qr-net-tip">\u201cNo internet\u201d on your phone is OK. Stay connected.</p></div>';
          }
          var sig = wifi.ssid + '\n' + wifi.pass;
          if (slot.dataset.sig !== sig) {
            slot.dataset.sig = sig;
            slot.querySelector('.qr-img').src = qrImageUrl(wifiQrText(wifi));
            var line = function (key, label, val) {
              var p = slot.querySelector('[data-net="' + key + '"]'); p.textContent = '';
              if (label) { var s = document.createElement('span'); s.textContent = label + ' '; p.appendChild(s); }
              p.appendChild(document.createTextNode(val));
            };
            line('ssid', 'Wi-Fi:', wifi.ssid);
            if (wifi.pass) line('pass', 'Password:', wifi.pass); else line('pass', '', 'No password');
          }
          if (qrResults.firstElementChild !== slot) qrResults.insertBefore(slot, qrResults.firstChild);
        }
        own.forEach(function (el) {
          var side = el.querySelector('.qr-side'), cap = el.querySelector('.qr-caption');
          if (steps && !side && cap) {
            side = document.createElement('div'); side.className = 'qr-side';
            var t = document.createElement('p'); t.className = 'qr-step-t';
            t.textContent = el.dataset.kind === 'gif2' ? 'Scan for the second one' : 'Scan to save your copy';
            el.insertBefore(side, cap); side.appendChild(t); side.appendChild(cap);
          } else if (!steps && side) {
            if (cap) el.insertBefore(cap, side);
            el.removeChild(side);
          }
        });
        var note = qrNoteNow(), noteEl = document.getElementById('qrNote'), large = qrCardSize === 'l';
        if (noteEl && noteEl.textContent !== note) noteEl.textContent = note;
        qrSection.classList.toggle('qr-steps', steps);
        qrSection.classList.toggle('qr-steps-3', steps && own.length > 1);   // two GIFs, each with its own code: smaller codes so Done stays on screen
        qrSection.classList.toggle('qr-noted', !!note);
        qrSection.classList.toggle('qr-card-l', large);
        var shell = document.querySelector('.app-shell');
        if (shell) {
          var show = !hideQrOn && !shareStationOn;
          shell.classList.toggle('qr-wide', show && !large && (steps || !!note));
          shell.classList.toggle('qr-wide-l', show && large);
        }
      }
      // For the guest monitor and the paired tablet: the same QR codes, numbered, with the Wi-Fi name and password as plain lines.
      function qrGuideSlotInfo(el) {
        var steps = qrSection.classList.contains('qr-steps');
        var n = steps ? [].indexOf.call(qrResults.children, el) + 1 : 0;
        var cap = el.querySelector('.qr-caption') || el.querySelector('.qr-step-t');
        return {
          label: (n ? n + ' \u00b7 ' : '') + ((cap && cap.textContent) || ''),
          sub: [].map.call(el.querySelectorAll('.qr-net'), function (p) { return p.textContent; })
        };
      }
      function refreshQrGuideUI() {
        var box = document.getElementById('qrGuideBox'); if (!box) return;
        var g = function (id) { return document.getElementById(id); };
        box.hidden = !!(hideQrOn || shareStationOn);
        g('qrWifiStepWrap').hidden = !LOCALSHARE;
        g('qrWifiStepToggle').checked = qrWifiStepOn;
        var mirror = g('deskWifiStepToggle'); if (mirror) mirror.checked = qrWifiStepOn;
        g('qrWifiStepWarn').hidden = !(LOCALSHARE && qrWifiStepOn && !qrStepWifi());
        g('qrNoteToggle').checked = qrNoteOn;
        g('qrNoteBox').hidden = !qrNoteOn;
        var ta = g('qrNoteText'); if (document.activeElement !== ta && ta.value !== qrNoteText) ta.value = qrNoteText;
        g('qrNoteCount').textContent = qrNoteText.length + ' / ' + QR_NOTE_MAX;
        var canSample = qrNoteIsSample(qrNoteText);   // never write over words the operator typed
        [].forEach.call(box.querySelectorAll('[data-qr-sample]'), function (b) { b.style.display = canSample ? '' : 'none'; });
        if (typeof setSelectValue === 'function') setSelectValue('qrCardSizeSelect', qrCardSize);
      }
      function qrGuideChanged() {
        syncQrGuide(); refreshQrGuideUI();
        try { if (state === 'result') updateUI(); else guestRender(); } catch (e) { }
        try { if (typeof tabletBridgeSync === 'function') tabletBridgeSync(); } catch (e) { }
        try { scheduleAfterPreview(); } catch (e) { }
        if (typeof scheduleSetupSave === 'function') scheduleSetupSave();
      }
      function applyQrGuideSetup(s) {
        qrWifiStepOn = s.qrWifiStep === true;
        qrNoteOn = s.qrNoteOn === true;
        qrNoteText = qrCleanNote(typeof s.qrNote === 'string' ? s.qrNote : '');
        qrCardSize = s.qrCard === 'l' ? 'l' : 'm';
        syncQrGuide(); refreshQrGuideUI();
      }
      // Setup's picture of the result screen: the steps and the note, drawn in the space between the title and the buttons.
      function qrGuidePreviewOn() { return !!((qrWifiStepOn && LOCALSHARE) || qrNoteNow()); }
      function drawQrGuidePreview(ctx, x, y, w, h, o) {
        var wifi = (qrWifiStepOn && LOCALSHARE) ? (qrStepWifi() || { ssid: 'Your booth Wi-Fi', pass: '' }) : null;
        var note = qrNoteNow(), font = 'px Manrope, sans-serif', lines = [], fs = o.small ? 17 : 19, lh = Math.round(fs * 1.4);
        ctx.save();
        ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
        var cut = function (t, max) { t = String(t); if (ctx.measureText(t).width <= max) return t; while (t.length > 1 && ctx.measureText(t + '\u2026').width > max) t = t.slice(0, -1); return t + '\u2026'; };
        if (note) {
          ctx.font = '700 ' + fs + font;
          note.split('\n').forEach(function (para) {
            var cur = '';
            para.split(' ').forEach(function (wd) {
              var next = cur ? cur + ' ' + wd : wd;
              if (cur && ctx.measureText(next).width > w - 32) { lines.push(cur); cur = wd; } else cur = next;
            });
            lines.push(cur);
          });
          var maxL = Math.max(1, Math.floor((h * 0.42 - 20) / lh));
          if (lines.length > maxL) { lines = lines.slice(0, maxL); lines[maxL - 1] = cut(lines[maxL - 1] + '\u2026', w - 40); }
        }
        var noteH = lines.length ? lines.length * lh + 20 : 0, room = h - (noteH ? noteH + 12 : 0);
        if (wifi) {
          // Same places as the real card: top to bottom, or beside each other on a tall screen (o.side).
          var gap = 10, cw = o.side ? (w - gap) / 2 : w, rowH = o.side ? room : Math.floor((room - gap) / 2);
          var qs = Math.min(rowH - 16, Math.round(cw * (o.side ? 0.36 : 0.38)), qrCardSize === 'l' ? 210 : 160);
          rowH = Math.min(rowH, qs + 20);
          [0, 1].forEach(function (i) {
            var rx = o.side ? x + i * (cw + gap) : x, ry = o.side ? y : y + i * (rowH + gap), tx = rx + qs + 26, tw = cw - qs - 36, my = ry + rowH / 2;
            if (!i) { roundRectPath(ctx, rx, ry, cw, rowH, 16); ctx.fillStyle = 'rgba(128,128,128,.14)'; ctx.fill(); }
            drawAfterPreviewMiniQr(ctx, rx + 10, Math.round(my - qs / 2), qs);
            var top = i ? my - 14 : my - 38;
            ctx.beginPath(); ctx.arc(tx + 14, top, 15, 0, Math.PI * 2); ctx.fillStyle = o.accent; ctx.fill();
            ctx.fillStyle = o.accentInk; ctx.font = '800 17' + font; ctx.textAlign = 'center'; ctx.fillText(String(i + 1), tx + 14, top + 1); ctx.textAlign = 'left';
            ctx.fillStyle = o.ink; ctx.font = '800 ' + (o.small ? 18 : 20) + font;
            if (o.side) {   // narrow: the title takes two lines, as on the real card
              ctx.font = '800 16' + font;
              (i ? ['Scan to save', 'your copy'] : ['Join the', 'booth Wi-Fi']).forEach(function (t, k) { ctx.fillText(t, tx + 36, top - 8 + k * 18); });
              top += 4;
            } else ctx.fillText(cut(i ? 'Scan to save your copy' : 'Join the booth Wi-Fi', tw - 40), tx + 38, top + 1);
            ctx.font = '700 ' + (o.side ? 13 : o.small ? 15 : 17) + font;
            if (i) { ctx.fillStyle = o.soft; ctx.fillText('Your photo', tx, top + 32); }
            else {
              var gapY = o.side ? 19 : 24;
              ctx.fillText(cut('Wi-Fi: ' + wifi.ssid, tw), tx, top + 32);
              ctx.fillText(cut(wifi.pass ? 'Password: ' + wifi.pass : 'No password', tw), tx, top + 32 + gapY);
              ctx.fillStyle = o.soft; ctx.font = '600 ' + (o.side ? 11.5 : o.small ? 13 : 14.5) + font; ctx.fillText(cut('\u201cNo internet\u201d is OK. Stay connected.', tw), tx, top + 32 + gapY * 2);
            }
          });
          y += o.side ? rowH : rowH * 2 + gap;
        } else {
          var one = Math.min(room - 8, w * 0.8, qrCardSize === 'l' ? 330 : 240);
          drawAfterPreviewMiniQr(ctx, Math.round(x + (w - one) / 2), y, Math.round(one));
          y += one;
        }
        if (noteH) {
          ctx.font = '700 ' + fs + font;
          var nw = Math.min(w, 32 + Math.max.apply(null, lines.map(function (t) { return ctx.measureText(t).width; }))), nx = x + (w - nw) / 2;
          y += 12;
          roundRectPath(ctx, nx, y, nw, noteH, 14); ctx.fillStyle = 'rgba(128,128,128,.14)'; ctx.fill();
          ctx.fillStyle = o.ink;
          lines.forEach(function (t, i) { ctx.fillText(t, nx + 16, y + 10 + lh * (i + 0.5)); });
        }
        ctx.restore();
      }
      (function () {
        var g = function (id) { return document.getElementById(id); };
        if (!g('qrGuideBox')) return;
        ['qrWifiStepToggle', 'deskWifiStepToggle'].forEach(function (id) {
          var t = g(id); if (t) t.addEventListener('change', function () { qrWifiStepOn = t.checked; qrGuideChanged(); });
        });
        g('qrWifiStepGo').addEventListener('click', function () {
          try {
            goStep(6);
            if (typeof setSharePane === 'function') setSharePane('share', true);
            var hot = g('deskHotspotBox'), to = hot && hot.style.display !== 'none' ? hot : g('deskExternalWifiBox');
            setTimeout(function () { if (to) to.scrollIntoView({ behavior: 'smooth', block: 'center' }); }, 120);
          } catch (e) { }
        });
        g('qrNoteToggle').addEventListener('change', function () {
          qrNoteOn = this.checked; qrGuideChanged();
          if (qrNoteOn && !qrNoteText) try { g('qrNoteText').focus({ preventScroll: true }); } catch (e) { }
        });
        g('qrNoteText').addEventListener('input', function () { qrNoteText = qrCleanNote(this.value); qrGuideChanged(); });
        [].forEach.call(document.querySelectorAll('[data-qr-sample]'), function (b) {
          b.addEventListener('click', function () { qrNoteText = qrNoteSample(b.dataset.qrSample); g('qrNoteText').value = qrNoteText; qrGuideChanged(); });
        });
        g('qrCardSizeSelect').addEventListener('change', function () { qrCardSize = this.value === 'l' ? 'l' : 'm'; qrGuideChanged(); });
        refreshQrGuideUI();
      })();
