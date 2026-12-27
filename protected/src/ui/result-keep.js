      // ---- A guest's photos stay until they are saved and on their way to the printer (2026-12-27) ----
      // Client report (laptop app, a new 4R template and strips): now and then a session came out as the empty template, on paper and in the
      // gallery, with no solo shots. The result screen appears first and the files are made a moment later (40 ms, plus whatever the laptop is
      // still busy with); the print page is made half a second later. Done, the clicker, Next on the guest screen or the Sharing Station
      // hand-over inside that gap cleared the photos and put the Setup template back, and the save then drew THAT template with no photos.
      //   pbKeepStart('save' | 'print')  the guest's photos are still needed for this
      //   pbKeepEnd(token)               they are drawn (the file or the page has its own copy now)
      //   pbKeepHolds()                  asked by resetForNextGuest: true = not yet; it runs by itself as soon as nothing needs them
      // It never waits longer than PB_KEEP_MAX_MS: a printer or a server that does not answer cannot lock the booth. (Low-memory devices wait up
      // to 3.5 s for the save before they draw the print page, and an event print limit asks the server for up to 6 s.)
      var PB_KEEP_MAX_MS = 12000;
      var pbKeep = { save: null, print: null, later: false, note: 0, wait: [] };
      function pbKeepLog(msg, data) { try { if (typeof window.pbDiag === 'function') window.pbDiag('KEEP', msg, data || {}, true); } catch (e) { } }
      function pbKeepStart(what, maxMs) {
        if (!pbKeep || state !== 'result' || window._deskActiveCtx) return null;      // the Photographer desk works on its own copies
        var t = { what: what, at: Date.now(), timer: 0 };
        if (pbKeep[what]) clearTimeout(pbKeep[what].timer);
        t.timer = setTimeout(function () { pbKeepLog('gave up waiting (' + what + ')', { ms: Date.now() - t.at }); pbKeepEnd(t); }, maxMs || PB_KEEP_MAX_MS);
        pbKeep[what] = t;
        return t;
      }
      function pbKeepEnd(t) {
        if (!t || !pbKeep || pbKeep[t.what] !== t) return;
        clearTimeout(t.timer);
        pbKeep[t.what] = null;
        if (pbKeepActive()) return;
        clearTimeout(pbKeep.note);
        var go = pbKeep.later, wait = pbKeep.wait;
        pbKeep.later = false; pbKeep.wait = [];
        // A tick later: the code that just finished with the photos carries on first (it still registers the solo shots).
        setTimeout(function () {
          if (go && state === 'result') { pbKeepLog('Done carried out now'); resetForNextGuest(); }
          wait.forEach(function (r) { r(); });
        }, 0);
      }
      function pbKeepActive() { return !!(pbKeep && (pbKeep.save || pbKeep.print)); }
      function pbKeepHolds() {
        if (state !== 'result' || !pbKeepActive()) return false;
        if (!pbKeep.later) {
          pbKeep.later = true;
          pbKeepLog('Done is waiting: the photos are still being saved or printed', { save: !!pbKeep.save, print: !!pbKeep.print });
          clearTimeout(pbKeep.note);
          pbKeep.note = setTimeout(function () { if (pbKeepActive()) try { showToast('One moment\u2026 keeping your photo.', 2500); } catch (e) { } }, 600);
        }
        return true;
      }
      // The next guest's start waits here (it is async, so it can simply wait).
      function pbKeepWait() { return pbKeepActive() ? new Promise(function (r) { pbKeep.wait.push(r); }) : Promise.resolve(); }
      // "Delete this session": nothing is kept.
      function pbKeepCancel() {
        if (!pbKeep) return;
        ['save', 'print'].forEach(function (k) { if (pbKeep[k]) { clearTimeout(pbKeep[k].timer); pbKeep[k] = null; } });
        clearTimeout(pbKeep.note);
        pbKeep.later = false;
        var w = pbKeep.wait; pbKeep.wait = [];
        w.forEach(function (r) { r(); });
        if (_pbNoFilterJob && !_pbNoFilterJob.made) _pbNoFilterJob.dead = true;
      }

      // ---- A guest's own print waits its turn (2026-12-28) ----
      // One print is made at a time (`printing`). An automatic print that came while another one was still going out (a reprint from the
      // owner's phone, the guest before on a slow printer) was skipped without a word. Now it waits, with the photos kept, and a reprint lets
      // it go first. Returns the hold on the photos, or null when there is nothing to print any more.
      // Some screens ask for the automatic print twice (Sharing Station hand-over): only the first one counts, also while it waits.
      var pbPrintedShots = null, pbTurnShots = null;
      function pbPrintAskedTwice() { return pbPrintedShots === shotCanvases || pbTurnShots === shotCanvases; }
      var PB_TURN_MAX_MS = 25000;
      var pbTurnWaiting = 0;
      function pbGuestPrintNext() { return pbTurnWaiting > 0 || _pbAutoPrintPendingUntil > Date.now(); }
      async function pbPrintTurn() {
        var shots = shotCanvases, sess = sessionNumber || 1, t0 = Date.now(), hold = pbKeepStart('print', PB_TURN_MAX_MS + 500);
        pbKeepLog('a print waits for the one before it', { session: sess });
        pbTurnWaiting++; pbTurnShots = shots;
        try { while (printing && state === 'result' && shotCanvases === shots && Date.now() - t0 < PB_TURN_MAX_MS) await wait(60); }
        finally { pbTurnWaiting--; pbTurnShots = null; }
        if (!printing && state === 'result' && shotCanvases === shots) return hold || {};
        pbKeepEnd(hold);
        if (Date.now() - t0 >= PB_TURN_MAX_MS) {
          pbKeepLog('a print was not made: the one before it took too long', { session: sess });
          try { showToast('Session #' + sess + ' was not printed: the printer was still busy with the print before it. Print it from Browse & Reprint.', 9000); } catch (e) { }
        }
        return null;
      }

      // ---- No empty photo boxes ----
      // Looked at right before a save and before a print, on the picture itself: is there a photo in it? One small copy of everything is read
      // once (about 0.4 MB), so it costs a few milliseconds also with 24-megapixel photos.
      // empty = photos with nothing in them (freed, never drawn, or their memory was lost: every pixel see-through).
      // blank = every photo box of a custom template is plain paper (or the "no photo" colour) while the photos themselves are not white.
      // Returns null when it could not look: a print is never stopped because of that.
      function pbProbePhotos(shots, comp, spots) {
        var cv = null;
        try {
          var out = { empty: [], blank: false }, i, n = Math.min(shots.length, 20), CELL = 32;
          cv = document.createElement('canvas'); cv.width = 320; cv.height = 320;
          var x = cv.getContext('2d');
          x.imageSmoothingEnabled = true;
          for (i = 0; i < n; i++) if (pbDrawableReady(shots[i])) x.drawImage(shots[i], (i % 10) * CELL, Math.floor(i / 10) * CELL, CELL, CELL);
          var box = null;
          if (comp && comp.width > 0 && comp.height > 0 && spots && spots.length) {
            var k = Math.min(256 / comp.width, 256 / comp.height);
            box = { x: 0, y: 64, w: Math.max(1, Math.round(comp.width * k)), h: Math.max(1, Math.round(comp.height * k)) };
            x.drawImage(comp, box.x, box.y, box.w, box.h);
          }
          var d = x.getImageData(0, 0, 320, 320).data, whiteShots = 0;
          for (i = 0; i < n; i++) {
            var x0 = (i % 10) * CELL, y0 = Math.floor(i / 10) * CELL, seen = 0, white = 0;
            for (var py = y0 + 2; py < y0 + CELL - 2; py++) for (var px = x0 + 2; px < x0 + CELL - 2; px++) {
              var p = (py * 320 + px) * 4;
              if (d[p + 3] > 8) seen++;
              if (d[p] >= 250 && d[p + 1] >= 250 && d[p + 2] >= 250) white++;
            }
            if (!seen) out.empty.push(i);
            else if (white > 0.5 * seen) whiteShots++;
          }
          if (box && !whiteShots) {
            out.blank = spots.every(function (sp) {
              var g = spotPx(sp, box.w, box.h), c = Math.cos(g.a), s = Math.sin(g.a), paper = 0, all = 0;
              for (var u = -3; u <= 3; u++) for (var v = -3; v <= 3; v++) {
                var lx = u * g.w * 0.1, ly = v * g.h * 0.1;
                var sx = Math.round(box.x + g.cx + lx * c - ly * s), sy = Math.round(box.y + g.cy + lx * s + ly * c);
                if (sx < box.x || sy < box.y || sx >= box.x + box.w || sy >= box.y + box.h) continue;
                all++;
                var q = (sy * 320 + sx) * 4, r = d[q], gr = d[q + 1], b = d[q + 2];
                if ((r >= 254 && gr >= 254 && b >= 254) || (Math.abs(r - 232) <= 3 && Math.abs(gr - 226) <= 3 && Math.abs(b - 216) <= 3)) paper++;
              }
              return all > 0 && paper >= all * 0.95;
            });
          }
          return out;
        } catch (e) { return null; }
        finally { if (cv) pbReleaseCanvas(cv); }
      }
      function pbResultSpots(layoutKey) {
        if (layoutKey !== 'myframe' || btViewBack) return null;
        var f = activeFrame();
        return f && Array.isArray(f.spots) && f.spots.length ? f.spots : null;
      }
      // A photo that lost its picture is drawn again from its unfiltered copy, with the same look.
      function pbReviveShots(shots, idxs) {
        idxs.forEach(function (i) {
          try {
            var c = shots[i], raw = c && c._raw;
            if (!raw || raw === c || !pbDrawableReady(raw) || typeof c.getContext !== 'function') return;
            var p = pbProbePhotos([raw]);
            if (!p || p.empty.length) return;
            c.width = raw.width; c.height = raw.height;
            c.getContext('2d').drawImage(raw, 0, 0);
            applyFilterToCanvas(c);
            pbClearShotTileCache(c);
            c._thumb = null;
          } catch (e) { }
        });
      }
      // '' = the photos are in the picture. 'some' / 'all' = photos still missing after everything was drawn again once.
      function pbEnsurePhotos(layoutKey, canvas, redraw, where) {
        if (plainResult || flipbookResult) return '';
        var shots = shotCanvases;
        if (!Array.isArray(shots) || !shots.some(Boolean)) { pbKeepLog('no photos to draw (' + where + ')', { layout: layoutKey }); return 'all'; }
        var p = pbProbePhotos(shots, canvas, pbResultSpots(layoutKey));
        if (!p || (!p.empty.length && !p.blank)) return '';
        pbKeepLog('empty photo box found (' + where + '), drawing it again', { layout: layoutKey, frame: activeFrameId || '', empty: p.empty.join(','), blank: p.blank });
        if (p.empty.length) pbReviveShots(shots, p.empty);
        try { pbTrimFrameMemory(true); } catch (e) { }        // the template's cut-out windows are made again too
        try { redraw(); } catch (e) { }
        p = pbProbePhotos(shots, canvas, pbResultSpots(layoutKey));
        if (!p) return '';
        var left = (p.blank || p.empty.length >= shots.length) ? 'all' : (p.empty.length ? 'some' : '');
        pbKeepLog(left ? 'still empty (' + where + '): stopped' : 'drawn again, photos are back (' + where + ')', { layout: layoutKey, left: left });
        return left;
      }
      // Set while the page of a real print is made (not the small previews in Setup, which have no photos on purpose).
      var _pbRealPrint = false;
      function pbRealPrintRun(fn) {
        var was = _pbRealPrint;
        _pbRealPrint = true;
        try { return fn(); } finally { _pbRealPrint = was; }
      }
      function pbBlankPrintError() { var e = new Error('The photos did not load, so nothing was printed.'); e.pbBlank = true; return e; }

      // ---- The copy without filters is always finished ----
      // It is drawn last, after the guest's own file is saved, and was skipped when the guest had already tapped Done. Now, when the photos are
      // about to be cleared (pbNoFilterFlush, from resetForNextGuest), it is drawn right then; saving it goes on in the background.
      var _pbNoFilterJob = null;
      function pbNoFilterStart(layoutKey, sessNum, shots, gen) {
        if ((typeof filterKey === 'undefined' || filterKey === 'none') && !softSkin) return null;
        if (!Array.isArray(shots) || !shots.length || !shots.some(function (c) { return c && c._raw; })) return null;
        var safeKey = String(layoutKey || 'photo').replace(/[^A-Za-z0-9_-]+/g, '_');
        _pbNoFilterJob = {
          layoutKey: layoutKey, shots: shots, gen: gen, made: false, dead: false, flat: null,
          name: filePrefix() + (sessNum || 1) + '_' + safeKey + '_nofilter' + deviceTag() + '.jpg',
          dest: { folderKey: rawFolderKey(), subfolder: driveSubfolder(), photoman: false }
        };
        return _pbNoFilterJob;
      }
      function pbNoFilterMake(job) {
        if (!job || job.made || job.dead) return;
        var shots = job.shots;
        if (job.gen !== qrGeneration || shots !== shotCanvases || state !== 'result' || !shots.every(function (c) { return c && c.width > 0 && c.height > 0; })) { job.dead = true; return; }
        job.made = true;
        var plain = shots.map(function (c) {
          var p = (c._raw && c._raw.width > 0) ? c._raw : c;
          if (p !== c) { p._isShot = c._isShot; p._cq = c._cq; }
          return p;
        });
        var out = document.createElement('canvas'), flat = null;
        out._hiRes = true;
        try {
          composeCanvas(job.layoutKey, out, plain);
          stampTrialMark(out);
          flat = document.createElement('canvas');
          flat.width = out.width; flat.height = out.height;
          var fctx = flat.getContext('2d', { alpha: false });
          fctx.fillStyle = '#ffffff'; fctx.fillRect(0, 0, flat.width, flat.height);
          fctx.imageSmoothingEnabled = true; fctx.imageSmoothingQuality = 'high';
          fctx.drawImage(out, 0, 0);
          job.flat = flat; flat = null;
        } catch (err) {
          console.warn('No-filter strip not made:', err);
          if (flat) pbReleaseCanvas(flat);
        } finally {
          pbReleaseCanvas(out);
          plain.forEach(function (p, i) {
            if (p === shots[i]) return;
            pbClearShotTileCache(p);
            delete p._shotIndex; delete p._crop; delete p._cq;
          });
        }
      }
      function pbNoFilterFlush() {
        if (_pbNoFilterJob && state === 'result') { try { pbNoFilterMake(_pbNoFilterJob); } catch (e) { console.warn('No-filter strip not made:', e); } }
      }
