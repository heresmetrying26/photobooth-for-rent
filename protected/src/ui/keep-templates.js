      // ---- Same tablet, new code: the client's templates stay (Android and iPad apps) ----
      // Uploaded frames and card / certificate templates are saved under the code's folder name, so a new code used to start with
      // none although they were still on the tablet. When the app opens, templates another code left on THIS tablet are added to
      // the code in use, and the usual sync then saves them (and their pictures) to that code.
      //  - It only adds: a template the code already has is never changed, and the other code's own list is left alone.
      //  - Each template is brought to a code once, so one that is deleted afterwards stays deleted.
      //  - Apps only. A browser may have opened the codes of several clients (Admin preview, support), and the laptop app
      //    already keeps one library for the whole laptop.
      function keepTemplatesOn() { return TABLET_LOCAL && !LANREMOTE; }
      function keptIdsKey() { return 'pb_tpl_kept:' + framesAccountBase(); }
      function keptIdsRead() { try { return JSON.parse(localStorage.getItem(keptIdsKey()) || '{}') || {}; } catch (e) { return {}; } }
      function keptIdsAdd(ids) {
        var m = keptIdsRead();
        ids.forEach(function (id) { m[id] = 1; });
        try { localStorage.setItem(keptIdsKey(), JSON.stringify(m)); } catch (e) { }
      }
      // What the other codes used on this tablet have saved: [{ frames, tpls }], the code used last first.
      function otherCodesTemplates() {
        var cur = framesAccountBase(), by = {}, i, k, o, rest, base;
        var slot = function (b) { return by[b] || (by[b] = { lib: null, del: {}, setupFrames: [], tpls: [], at: 0 }); };
        for (i = 0; i < localStorage.length; i++) {
          k = localStorage.key(i) || '';
          try {
            if (k.indexOf('pb_frames:') === 0) {
              rest = k.slice(10);
              if (rest === cur || /(#rescued|:order)$/.test(rest)) continue;
              o = JSON.parse(localStorage.getItem(k) || 'null');
              if (!o || !Array.isArray(o.frames)) continue;
              slot(rest).lib = o.frames; slot(rest).del = o.del || {};
            } else if (k.indexOf('pb_setup:') === 0) {
              rest = k.slice(9);
              if (rest === cur || rest.indexOf(cur + '|') === 0 || /#(img|dirty|adminPresetTs)$/.test(rest)) continue;
              o = JSON.parse(localStorage.getItem(k) || 'null');
              if (!o || !o.settings) continue;
              base = slot(rest.split('|')[0]);
              if (Array.isArray(o.settings.frames)) base.setupFrames = base.setupFrames.concat(o.settings.frames);
              // Card templates have no list of deleted ones, so only that code's newest setup counts.
              if ((+o.updatedAt || 0) >= base.at) { base.at = +o.updatedAt || 0; base.tpls = Array.isArray(o.settings.tpls) ? o.settings.tpls : []; }
            }
          } catch (e) { }
        }
        return Object.keys(by).map(function (b) { return by[b]; }).sort(function (x, y) { return y.at - x.at; }).map(function (s) {
          // A code last used before the frames library existed has its frames only inside its setups.
          return { frames: mergeFrameLists(s.lib || s.setupFrames, s.del, [], {}).list, tpls: s.tpls };
        });
      }
      // Ids of the pictures on this tablet (names only: loading them all would fill a small tablet's memory). null = could not look.
      function picturesOnDevice() {
        var look = (async function () {
          var have = {}, d = await boothDb();
          for (var i = 0; i < localStorage.length; i++) { var k = localStorage.key(i) || ''; if (k.indexOf('pb_asset:') === 0) have[k.slice(9)] = 1; }
          await new Promise(function (res, rej) {
            var r = d.transaction('assets', 'readonly').objectStore('assets').getAllKeys();
            r.onsuccess = function () { r.result.forEach(function (id) { have[id] = 1; }); res(); };
            r.onerror = function () { rej(r.error); };
          });
          return have;
        })().catch(function () { return null; });
        return Promise.race([look, new Promise(function (res) { setTimeout(function () { res(null); }, 3000); })]);
      }
      // Frames of other codes that this code does not have yet. have: pictures on the tablet (left out = don't check).
      function framesToKeep(own, have) {
        var done = keptIdsRead(), seen = {}, out = [];
        own.list.forEach(function (f) { seen[f.id] = 1; });
        otherCodesTemplates().forEach(function (o) {
          o.frames.forEach(function (f) {
            if (seen[f.id] || done[f.id] || own.tomb[f.id] || (have && !have[f.id])) return;
            seen[f.id] = 1; out.push(f);
          });
        });
        return out.slice(0, Math.max(0, MAX_FRAMES - own.list.length));
      }
      var keptFramesCount = 0;
      // Start-up: brings the frames over (when there are any), then loads the library as usual.
      async function startAccountFrames() {
        try {
          if (keepTemplatesOn() && framesToKeep(framesReadLocal(), null).length) {
            var have = await picturesOnDevice();
            if (have) {
              // No waiting between reading the list, saving it and loadAccountFrames: nothing can save an older list in between.
              var own = framesReadLocal(), add = framesToKeep(own, have);
              if (add.length) {
                localStorage.setItem(framesAccountKey(), JSON.stringify({ frames: serializeFramesList(own.list.concat(add)), del: own.tomb }));
                keptIdsAdd(add.map(function (f) { return f.id; }));
                keptFramesCount = add.length;
              }
            }
          }
        } catch (e) { console.warn('Templates of the last code were not brought over:', e); }
        return loadAccountFrames();
      }
      // After the code's own setup is in: the card / certificate templates, which are part of the setup.
      async function keepCardTemplates() {
        if (!keepTemplatesOn()) return;
        var n = 0;
        try {
          var hasOwn = !!localStorage.getItem(localSetupKey());
          // A brand-new code that has not reached the server yet may still get its first setup from there. Wait for the next start.
          if (hasOwn || setupServerSeen) {
            var pick = function (have) {
              var done = keptIdsRead(), seen = {}, out = [];
              myTpls.forEach(function (f) { seen[f.id] = 1; });
              otherCodesTemplates().forEach(function (o) {
                o.tpls.forEach(function (f) {
                  if (!f || typeof f.id !== 'string' || seen[f.id] || done[f.id] || (have && !have[f.id])) return;
                  seen[f.id] = 1;
                  if (have && f.b && !have[f.b.id]) { f = Object.assign({}, f); delete f.b; }
                  out.push(f);
                });
              });
              return out.slice(0, Math.max(0, MAX_TPLS - myTpls.length));
            };
            if (pick(null).length) {
              var have = await picturesOnDevice(), add = have ? pick(have) : [];
              if (add.length) {
                applyTplsSetup(tplsSnapshot().concat(add));
                await ensureAssets(collectAllAssetIds(add.map(function (f) { return [f.id, f.b && f.b.id]; })));
                btTplChanged();
                await saveSetupNow();
                var saved = localStorage.getItem(localSetupKey()) || '';
                var ids = add.map(function (f) { return f.id; }).filter(function (id) { return saved.indexOf(id) >= 0; });
                keptIdsAdd(ids);
                n = ids.length;
              }
            }
          }
        } catch (e) { console.warn('Card templates of the last code were not brought over:', e); }
        n += keptFramesCount; keptFramesCount = 0;
        if (n) showToast(n === 1 ? 'Your template from the last code is here too ✓' : 'Your ' + n + ' templates from the last code are here too ✓', 6000);
      }

      // ---- Pictures really are in the code (Android and iPad apps) ----
      // The tablet remembers which pictures it has uploaded, per folder name. A new code with the SAME folder name found that list
      // and uploaded nothing, so its frames and profiles had no pictures on the client's other devices. When the code behind a
      // folder name is not the one the list was made with, the server says which of them the code has.
      function licenceCodeEnd() {
        try {
          var a = getAppAuth(), p = a && String(a.licence).split('.')[1];
          var m = p && /"code":"[^"]*([A-Z0-9]{4})"/.exec(atob(p.replace(/-/g, '+').replace(/_/g, '/')));
          return m ? m[1] : '';
        } catch (e) { return ''; }
      }
      var _codePicsCheck = null;
      function checkCodePictures() {
        if (!keepTemplatesOn()) return Promise.resolve(true);
        if (!_codePicsCheck) {
          _codePicsCheck = codePicturesRun().catch(function () { return false; }).then(function (ok) { if (!ok) _codePicsCheck = null; return ok; });
        }
        return _codePicsCheck;
      }
      async function codePicturesRun() {
        var code = licenceCodeEnd(), key = 'pb_assets_code:' + framesAccountBase();
        if (!code) return true;
        var was = localStorage.getItem(key) || '';
        if (was === code) return true;
        var ids = Object.keys(syncedAssetsMap()), have = [];
        if (ids.length) {
          var opts = { method: 'POST', headers: { 'content-type': 'application/json' }, body: setupBody({ action: 'asset-have', ids: ids }) };
          if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') opts.signal = AbortSignal.timeout(15000);
          var r = await fetch('/api/setup', opts), j = await r.json().catch(function () { return {}; });
          if (r.ok && Array.isArray(j.have)) have = j.have;
          else if (r.status !== 400) return false;          // offline: ask again at the next upload
          else if (!was) have = ids;                         // a server without this question: keep the list unless the code did change
        }
        var m = {}; have.forEach(function (id) { m[id] = 1; });
        _syncedAssetsMap = m; _syncedAssetsMapKey = syncedAssetsKey();
        localStorage.setItem(syncedAssetsKey(), JSON.stringify(m));
        localStorage.setItem(key, code);
        return true;
      }
      // Once per start, when online: pictures of the saved profiles and templates that never reached the code (the internet dropped
      // half-way, or the code changed) are sent. Without this the profile was in the code, but not all of its pictures.
      var _codePicsSent = false, _codePicsBusy = false;
      async function sendMissingPictures() {
        if (!keepTemplatesOn() || _codePicsSent || _codePicsBusy || !canSyncServer()) return;
        _codePicsBusy = true;
        try {
          var res = await syncPendingAssets(collectAllAssetIds(setupProfiles).concat(frameAssetIds(myFrames)));
          _codePicsSent = !res.offline;
        } catch (e) { }
        _codePicsBusy = false;
      }
