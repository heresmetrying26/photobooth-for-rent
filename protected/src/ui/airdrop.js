      // ---- AirDrop: guests send their photo, GIF or video message straight to their iPhone (iPad / iPhone booths, 2026-12-29) ----
      // Off by default: Setup > Result & QR, or the Video guestbook card (one switch, shown in both places). The QR code stays as it is.
      //   iPad app      window.__PBShare (ViewController.swift, pbShare) opens Apple's share panel with everything but AirDrop taken out
      //                 that Apple lets an app take out. No app can skip that panel or read who is nearby.
      //   older iPad app, Safari    navigator.share, the same panel with all its other choices.
      // Each file is offered the moment it is made, so AirDrop also works with no Wi-Fi or internet at all.
      var AIR_MAX_MS = 180000;      // a guest who walks away with the panel open must not lock the booth
      var AIR_SVG = '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M7.9 20.1a9.2 9.2 0 1 1 8.2 0"/><path d="M9.2 16.4a5.2 5.2 0 1 1 5.6 0"/><path d="M12 13l4.2 7.6H7.8z" fill="currentColor" stroke="none"/></svg>';
      var airdropOn = false;        // saved with the setup
      var air = { want: {}, got: {}, bad: {}, open: null, can: null };
      function airNative() { return !!(window.__PBShare && typeof window.__PBShare.share === 'function'); }
      function airCan() {
        if (airNative()) return true;
        if (air.can !== null) return air.can;
        air.can = false;
        try {
          var ua = navigator.userAgent || '';
          var apple = /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
          air.can = !!(apple && navigator.share && navigator.canShare && navigator.canShare({ files: [new File(['x'], 'photo.jpg', { type: 'image/jpeg' })] }));
        } catch (e) { }
        return air.can;
      }
      function airReady() { return !!(airdropOn && airCan()); }
      function airBusy() { return !!(air && air.open); }

      // ---- The files of the guest on screen. kind: 'photo' | 'gif' | 'gif2' ----
      function airWant(kind) { air.want[kind] = true; air.got[kind] = null; air.bad[kind] = false; airRefresh(); }
      function airPut(kind, blob, name) {
        if (!air.want[kind] || !blob) return;
        air.got[kind] = airItem(blob, name); airRefresh();
      }
      function airItem(blob, name) { return { blob: blob, name: String(name || 'photo.jpg'), type: String(blob.type || '').split(';')[0], file: '' }; }
      // Saved on this iPad: the app shares the saved file itself, so the page can let go of its copy (3 GB iPads).
      function airSaved(item, fileId) {
        if (item && LOCALSHARE && airNative() && String(fileId || '').indexOf('/') > 0) { item.file = String(fileId); item.blob = null; }
      }
      function airBad(kind) { if (air.want[kind] && !air.got[kind]) { air.bad[kind] = true; airRefresh(); } }
      function airClear() { air.want = {}; air.got = {}; air.bad = {}; airClose(); airRefresh(); }
      function airClose() { if (air.open) air.open('closed'); }

      // ---- The button on the result screen ----
      function airState() {
        var kinds = Object.keys(air.want), got = kinds.filter(function (k) { return air.got[k]; });
        var wait = kinds.filter(function (k) { return !air.got[k] && !air.bad[k]; });
        var show = airReady() && state === 'result' && (got.length > 0 || wait.length > 0) && !printFirstHolding
          && !(typeof shareStationOn !== 'undefined' && shareStationOn);
        var note = '';
        if (got.length && kinds.length > 1) {
          var gifs = got.filter(function (k) { return k !== 'photo'; }).length, gifWord = gifs > 1 ? gifs + ' GIFs' : 'GIF';
          note = !air.got.photo ? gifWord : (gifs ? 'Photo + ' + gifWord : 'Photo');
          if (wait.length) note += ' \u00b7 ' + (gifs || !air.want.photo ? 'one more coming' : 'GIF coming');
        }
        return { show: show, items: got.map(function (k) { return air.got[k]; }), note: note };
      }
      function airRefresh() {
        var b = document.getElementById('resAirBtn'); if (!b || !air) return;      // (updateUI also runs before this file has)
        var s = airState();
        b.hidden = !s.show;
        if (!s.show) return;
        var ready = s.items.length > 0, word = airBusy() ? 'Sharing\u2026' : ready ? 'AirDrop' : 'Getting ready\u2026';
        var tile = document.body.classList.contains('rb-mode-icon') || document.body.classList.contains('rb-mode-top');
        b.disabled = !ready || airBusy();
        b.classList.toggle('rb-tilebtn', tile);
        b.setAttribute('aria-label', word + (s.note ? ', ' + s.note : ''));
        b.innerHTML = tile
          ? '<span class="rb-h">AirDrop</span><span class="rb-tile">' + AIR_SVG + '</span><span class="rb-c">' + (ready ? s.note : word) + '</span>'
          : AIR_SVG + '<span class="air-t">' + word + (s.note ? '<small>' + s.note + '</small>' : '') + '</span>';
      }

      // ---- Sharing ----
      // Resolves when the panel is closed: 'sent', 'closed' (cancelled, or unknown in Safari) or 'failed'.
      function airShare(items) {
        if (air.open || !items.length) return Promise.resolve('closed');
        return new Promise(function (resolve) {
          var timer = 0;
          var end = function (how) {
            if (air.open !== end) return;
            air.open = null; clearTimeout(timer);
            document.getElementById('airTip').hidden = true;
            if (how === 'closed' && airNative()) { try { window.__PBShare.close(); } catch (e) { } }
            resolve(how);
          };
          air.open = end;
          timer = setTimeout(function () { end('closed'); }, AIR_MAX_MS);
          document.getElementById('airTip').hidden = false;
          var p;
          try { p = airNative() ? airShareNative(items, function () { return air.open === end; }) : airShareWeb(items); } catch (e) { p = Promise.reject(e); }
          p.then(end, function (e) {
            if (e && e.name === 'AbortError') return end('closed');      // the guest closed the panel
            console.error('AirDrop:', e); end('failed');
          });
        });
      }
      function airShareWeb(items) {      // called straight from the tap: Safari refuses it after any wait
        return navigator.share({ files: items.map(function (i) { return new File([i.blob], i.name, { type: i.type }); }) }).then(function () { return 'closed'; });
      }
      async function airShareNative(items, still) {
        var list = [];
        for (var i = 0; i < items.length; i++) {
          list.push(items[i].file ? { file: items[i].file, name: items[i].name } : { b64: await blobToBase64(items[i].blob), name: items[i].name });
        }
        if (!still()) return 'closed';
        var r = JSON.parse(await window.__PBShare.share(list) || '{}');
        if (!r.ok) throw new Error(r.error || 'The share panel did not open');
        return r.sent ? 'sent' : 'closed';
      }

      (function () {
        var b = document.getElementById('resAirBtn'), acts = document.getElementById('resultActions');
        if (!b || !acts) return;
        b.addEventListener('click', async function (e) {
          e.stopPropagation();
          var s = airState();
          if (!s.show || !s.items.length || airBusy()) return;
          clearTimeout(resultTimer); runResultTimerBar(0);      // no "next guest" while someone is choosing their phone
          var sharing = airShare(s.items); airRefresh();
          var how = await sharing;
          airRefresh();
          if (state !== 'result') return;
          if (how === 'sent') showToast('Sent! Check your iPhone.', 4000);
          else if (how === 'failed') showToast('AirDrop did not open.' + (hideQrOn ? ' Please try again.' : ' Please scan the QR code instead.'), 5000);
          scheduleResultReset();
        });
      })();

      // ---- Setup: one setting, two switches ----
      function airSetupUI() {
        ['airdropToggle', 'gbAirdrop'].forEach(function (id) {
          var el = document.getElementById(id); if (!el) return;
          el.checked = airdropOn;
          var box = el.closest('.air-set'); if (box) box.hidden = !airCan();      // a laptop or Android booth has no AirDrop
        });
        airRefresh();
      }
      ['airdropToggle', 'gbAirdrop'].forEach(function (id) {
        var el = document.getElementById(id); if (!el) return;
        el.addEventListener('change', function () {
          airdropOn = el.checked; airSetupUI();
          if (typeof vgUi === 'function') try { vgUi(); } catch (e) { }
          if (typeof scheduleSetupSave === 'function') scheduleSetupSave();
        });
      });
      airSetupUI();
