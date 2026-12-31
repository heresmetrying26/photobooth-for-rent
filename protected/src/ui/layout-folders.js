      // ---- Layout folders (Setup > Layout > Put layouts in folders) ----
      // Asked for by a client whose layouts all print on the same 4x6 sheet and are cut by hand: they look alike, so guests tapped the wrong
      // one. Guests see the folders first ("Package A"), then only the layouts inside. The owner makes and names the folders, because the
      // paper size says nothing about the package there. Off by default: lfGroups() is then null and the guest flow is the one from before.
      //   layoutFolders = [{ id, name, keys }]. keys: 'frame:id', 'sheet:id', 'framesheet', a built-in layout, or 'design:id' (with 2 or more
      //   Ready designs a design goes in as a whole). A key that is not on offer right now stays in the list: frames load after the setup.
      // Whatever is on offer but in no folder shows under "Other layouts", so nothing can go missing. Fewer than 2 folders with something
      // in them = no folder screen. A paid package, B&W only and so on are applied first, by the same functions as before.
      // `var` and functions only: pasted into the booth script.
      var LF_MAX = 12, LF_NAME_MAX = 28;
      var lfOn = false, layoutFolders = [];
      var lfOpen = {}, lfSig = '', lfTimer = 0, lfDelArmed = '';

      function lfClean(v) {
        var on = !!(v && v.on), seen = {}, list = [];
        (v && Array.isArray(v.list) ? v.list : []).slice(0, LF_MAX).forEach(function (f, i) {
          if (!f || typeof f !== 'object') return;
          var id = typeof f.id === 'string' && /^[\w-]{1,24}$/.test(f.id) && f.id !== 'other' && !seen[f.id] ? f.id : 'f' + (i + 1) + '-' + i;
          seen[id] = 1;
          var keys = [];
          (Array.isArray(f.keys) ? f.keys : []).forEach(function (k) { if (typeof k === 'string' && k && k.length < 80 && keys.length < 300 && keys.indexOf(k) < 0) keys.push(k); });
          list.push({ id: id, name: typeof f.name === 'string' ? f.name.replace(/[<>]/g, '').slice(0, LF_NAME_MAX) : '', keys: keys });
        });
        return { on: on && list.length > 0, list: list };
      }
      // Only saved once folders were used, so older profiles don't show as changed.
      function lfSnapshot() { return lfOn || layoutFolders.length ? JSON.parse(JSON.stringify({ on: lfOn, list: layoutFolders })) : undefined; }
      function lfApply(v) { var c = lfClean(v); lfOn = c.on; layoutFolders = c.list; lfDelArmed = ''; lfRefreshSoon(); }
      function lfName(f) { return (f && String(f.name || '').trim()) || 'Folder ' + (layoutFolders.indexOf(f) + 1); }

      // ---- What guests can pick now ----
      // Every choice as { k: layout key, idx: guest design number, or -1 for the owner's own frames }: the same lists the normal flow uses.
      function lfLeaves() {
        var out = [], seen = {}, keepFrame = activeFrameId;
        var add = function (k, idx) { var id = k + '|' + idx; if (k && !seen[id]) { seen[id] = 1; out.push({ id: id, k: k, idx: idx }); } };
        try {
          var top = guestTopDesignOptions(), paid = !!(sessionPaySize() || sessionPayLayouts() || sessionPayDesigns());
          if (top.length >= 2 || (top.length === 1 && paid)) {
            top.forEach(function (o) {
              if (o.kind === 'design') (o.tierKeys || designSlotCandidateKeys(o.slot, o.idx)).forEach(function (k) { add(k, o.idx); });
              else (o.keys || [o.key]).forEach(function (k) { add(k, -1); });
            });
          } else guestChoiceKeys().forEach(function (k) { add(k, isCustomFrameKey(k) ? -1 : activeDesignIdx); });
        } finally { activeFrameId = keepFrame; }        // only looking: guestChoiceKeys() opens the frame when it is the only choice
        return out;
      }
      function lfManyDesigns() { return Array.isArray(guestDesigns) && guestDesigns.length >= 2; }
      // What a folder holds for a choice: the whole design when guests pick between Ready designs, else the layout itself.
      function lfItemOf(l) { return lfManyDesigns() && l.idx >= 0 && guestDesigns[l.idx] ? 'design:' + guestDesigns[l.idx].id : l.k; }
      // The folders with something in them now, or null when guests go straight to the layouts.
      function lfGroups() {
        if (!lfOn || boothType !== 'photo' || !layoutFolders.length) return null;
        var leaves = lfLeaves(), used = {}, out = [];
        layoutFolders.forEach(function (f) {
          var mine = leaves.filter(function (l) { return f.keys.indexOf(lfItemOf(l)) >= 0; });
          mine.forEach(function (l) { used[l.id] = 1; });
          if (mine.length) out.push({ id: f.id, name: lfName(f), leaves: mine });
        });
        var rest = leaves.filter(function (l) { return !used[l.id]; });
        if (rest.length && out.length) out.push({ id: 'other', name: 'Other layouts', leaves: rest });
        return out.length >= 2 ? out : null;
      }

      // ---- The guest's side ----
      var LF_UI = { title: 'What would you like?', sub: 'Tap one to see its layouts' };
      function lfCards(groups) {
        return groups.map(function (g) {
          var l = g.leaves[0], own = lfManyDesigns() && l.idx >= 0, n = {}, count;
          g.leaves.forEach(function (x) { n[lfItemOf(x)] = 1; });
          count = Object.keys(n).length;
          return {
            key: 'folder:' + g.id, kind: 'folder', name: g.name, group: g, repKey: l.k, slot: own ? guestDesigns[l.idx] : null, idx: own ? l.idx : 0,
            badge: count + (count === 1 ? ' layout' : ' layouts')
          };
        });
      }
      // "Follow the screen": more folders than fit side by side (or stacked, on an upright screen) go in rows.
      function lfWrap(upright) { return pickOpen && pickDesignMode && pickDesignsList.length > (upright ? 2 : 4) && pickDesignsList[0].kind === 'folder'; }
      // One guest: null = no folders (the normal flow goes on), { cancel: true }, or { key } = the layout. A Ready design is opened here.
      async function lfGuestFlow() {
        var groups = lfGroups(); if (!groups) return null;
        while (true) {
          var card = await pickTopOptions(lfCards(groups), LF_UI);
          if (!card) return { cancel: true };
          var r = await lfInside(card.group);
          if (r !== '__back__') return r ? { key: r } : { cancel: true };
        }
      }
      // Inside a folder: the layout key, '__back__' or null.
      async function lfInside(g) {
        var ui = { canBack: true, title: g.name, sub: 'Tap a layout to start your session' };
        var many = lfManyDesigns(), loose = [], designs = [];
        g.leaves.forEach(function (l) {
          if (many && l.idx >= 0) { if (designs.indexOf(l.idx) < 0) designs.push(l.idx); }
          else if (loose.indexOf(l.k) < 0) loose.push(l.k);
        });
        if (!designs.length) return loose.length > 1 ? await pickLayout(loose, ui) : loose[0];
        var cards = designs.map(function (i) {
          var o = { key: 'gd:' + i, kind: 'design', idx: i, slot: guestDesigns[i], name: guestDesigns[i].name || ('Design ' + (i + 1)) };
          o.tierKeys = g.leaves.filter(function (l) { return l.idx === i; }).map(function (l) { return l.k; });
          return o;
        }).concat(loose.map(function (k) { return { key: k, kind: 'layout', name: pickName(k), badge: pickShotsText([k]) }; }));
        while (true) {
          var c = cards.length > 1 ? await pickTopOptions(cards, ui) : cards[0];
          if (!c || c === '__back__') return c;
          if (c.kind === 'layout') return c.key;
          await applyDesignSlot(c.slot, c.idx, true, { fastGuest: true });
          var keys = guestChoiceKeys();
          if (keys.length < 2) return keys[0] || setupLayout;
          var k = await pickLayout(keys, { canBack: true, title: pickTitleForDesign(c.slot, keys) || g.name, sub: ui.sub });
          if (k !== '__back__' || cards.length < 2) return k;
        }
      }
      // "See what guests see": the folder screen, when it is the first one (see openPickPreview).
      function lfPreview() {
        var groups = lfGroups(); if (!groups) return false;
        pickTopOptions(lfCards(groups), LF_UI);
        return true;
      }

      // ---- Setup > Layout ----
      // A Ready design's picture: the one guests get when it was drawn already, the open design's own card, or a sample drawn from the
      // template it was made from (once, and only a few at a time: a slow laptop would stand still for 24 of them).
      var lfPics = {}, lfDrawLeft = 0;
      function lfDesignThumb(idx) {
        var sl = guestDesigns[idx], lay = designSlotFallbackLayout(sl), id = (sl.settings && sl.settings.themeId) || '', key = sl.id + '|' + id + '|' + lay;
        var now = getCachedDesignThumb(sl, lay, false) || (idx === activeDesignIdx && ltCache.urls[lay]) || '';
        if (now) return (lfPics[key] = now);
        if (lfPics[key] || !id) return lfPics[key] || '';
        var t = THEMES.concat(myThemes).find(function (x) { return x.id === id; });
        if (!t || t.mine) return (t && t.thumb) || '';
        if (lfDrawLeft-- <= 0) { lfRefreshSoon(); return ''; }
        var cv = document.createElement('canvas');
        drawThemeThumb(cv, t);
        lfPics[key] = cv.toDataURL('image/jpeg', 0.8);
        cv.width = cv.height = 0;
        return lfPics[key];
      }
      // The choices on offer, one row each (a design once, with all its layouts).
      function lfItems(pics) {
        var out = [], seen = {}; lfDrawLeft = 3;
        lfLeaves().forEach(function (l) {
          var k = lfItemOf(l); if (seen[k]) return; seen[k] = 1;
          var design = /^design:/.test(k), th = '';
          if (pics) try { th = design ? lfDesignThumb(l.idx) : ltCache.urls[k] || (/^frame:/.test(k) && typeof assetThumbUrl === 'function' ? assetThumbUrl(k.slice(6)) : ''); } catch (e) { }      // the picture on the layout's card below
          out.push({ k: k, name: payLayoutKeyName(k), meta: design ? 'Ready design' : pickShotsText([k]), thumb: th || '' });
        });
        return out;
      }
      function lfSaved(force) {
        try { if (typeof G !== 'undefined' && G) G.pkSig = ''; } catch (e) { }
        if (typeof scheduleSetupSave === 'function') scheduleSetupSave();
        lfRefresh(force);
      }
      function lfNewId() { return 'f' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5); }
      // Switched on for the first time: folders by print size when there is more than one size, else one empty folder to fill.
      function lfStart() {
        var by = {}, order = [], names = { strip: '2×6 strips', '4r': '4×6 photos', receipt: 'Receipt', key: 'Keychain', stripkey: 'Strip + keychain' };
        lfItems().forEach(function (it) {
          if (/^design:/.test(it.k)) return;
          var z = layoutKeyKind(it.k) || layoutPaySizePlain(it.k);
          if (!by[z]) { by[z] = []; order.push(z); }
          by[z].push(it.k);
        });
        layoutFolders = order.length > 1 ? order.map(function (z) { return { id: lfNewId(), name: names[z] || 'Folder', keys: by[z] }; }) : [{ id: lfNewId(), name: '', keys: [] }];
        if (order.length < 2) lfOpen[layoutFolders[0].id] = true;
      }
      function lfRowHtml(f, it) {
        var also = layoutFolders.filter(function (o) { return o !== f && o.keys.indexOf(it.k) >= 0; }).map(lfName);
        return '<label class="lf-row"><input type="checkbox" data-lf-key="' + payEsc(it.k) + '"' + (f.keys.indexOf(it.k) >= 0 ? ' checked' : '') + '>' +
          (it.thumb ? '<img alt="" src="' + payEsc(it.thumb) + '">' : '<i aria-hidden="true">🖼</i>') +
          '<span class="lf-nm">' + payEsc(it.name) + '</span><small>' + payEsc(also.length ? (f.keys.indexOf(it.k) >= 0 ? 'also in ' : 'in ') + also.join(', ') : it.meta) + '</small></label>';
      }
      function lfCardHtml(f, i, items) {
        var n = items.filter(function (it) { return f.keys.indexOf(it.k) >= 0; }).length, armed = lfDelArmed === f.id;
        return '<div class="lf-card" data-lf="' + payEsc(f.id) + '"><div class="lf-top"><span aria-hidden="true">📁</span>' +
          '<input type="text" class="label-input lf-name" maxlength="' + LF_NAME_MAX + '" value="' + payEsc(f.name) + '" placeholder="Folder name, e.g. Package A" aria-label="Name of folder ' + (i + 1) + '" autocomplete="off">' +
          (i ? '<button type="button" class="lf-btn" data-lf-up aria-label="Move this folder up">&uarr;</button>' : '') +
          '<button type="button" class="lf-btn' + (armed ? ' lf-sure' : '') + '" data-lf-del aria-label="Remove this folder">' + (armed ? 'Remove?' : '&times;') + '</button></div>' +
          '<details' + (lfOpen[f.id] ? ' open' : '') + '><summary>Layouts in this folder: <b>' + n + '</b></summary>' + (lfOpen[f.id] ? items.map(function (it) { return lfRowHtml(f, it); }).join('') : '') + '</details></div>';      // a closed list has no rows: 12 folders of 30 pictures is a lot for a tablet
      }
      function lfNoteText() {
        var g = lfGroups();
        if (g) return 'Guests see: ' + g.map(function (x) { return x.name + ' (' + lfCards([x])[0].badge.split(' ')[0] + ')'; }).join(', ') + '.' +
          (g[g.length - 1].id === 'other' ? ' Layouts you have not put in a folder show under Other layouts.' : '');
        return layoutFolders.some(function (f) { return f.keys.length; }) ? 'Guests skip the folders for now, because everything is in one folder. Add another folder.'
          : 'Guests still see all layouts together. Tick the layouts for this folder to start.';
      }
      function lfRefreshSoon() { clearTimeout(lfTimer); lfTimer = setTimeout(function () { try { payWhenSettled(function () { lfRefresh(); }); } catch (e) { } }, 80); }
      // The box in Setup: only offered when guests have two or more layouts to choose from.
      function lfRefresh(force) {
        var box = document.getElementById('lfBox'); if (!box) return;
        if (flowBusy || state !== 'idle') return;          // a guest is busy: leave Setup (and the open frame) alone
        var items = boothType === 'photo' && !nothingTicked() ? lfItems(lfOn && layoutFolders.some(function (f) { return lfOpen[f.id]; })) : [];
        box.hidden = boothType !== 'photo' || (items.length < 2 && !lfOn);
        if (box.hidden) return;
        document.getElementById('lfToggle').checked = lfOn;
        document.getElementById('lfBody').hidden = !lfOn;
        if (!lfOn) { lfSig = ''; return; }
        document.getElementById('lfNote').textContent = lfNoteText();
        document.getElementById('lfAdd').hidden = layoutFolders.length >= LF_MAX;
        document.getElementById('lfSee').hidden = !lfGroups();
        var list = document.getElementById('lfList'), sig = JSON.stringify([layoutFolders, items.map(function (it) { return [it.k, it.name, it.meta, it.thumb.length]; }), lfDelArmed, lfOpen]);
        var typing = document.activeElement && document.activeElement.classList && document.activeElement.classList.contains('lf-name') && list.contains(document.activeElement);
        if (sig === lfSig || (typing && force !== true)) return;                // never redraw under someone who is typing a name
        lfSig = sig;
        var at = document.activeElement, back = '';
        if (at && list.contains(at) && lfOf(at)) back = '[data-lf="' + lfOf(at).id + '"] ' + (at.dataset.lfKey ? '[data-lf-key="' + CSS.escape(at.dataset.lfKey) + '"]' : at.tagName === 'SUMMARY' ? 'summary' : '.lf-name');
        list.innerHTML = layoutFolders.map(function (f, i) { return lfCardHtml(f, i, items); }).join('');
        if (back) { var again = list.querySelector(back); if (again && again.type !== 'text') again.focus({ preventScroll: true }); }      // the keyboard stays where it was
      }
      function lfOf(el) { var c = el && el.closest ? el.closest('[data-lf]') : null, id = c && c.dataset.lf; return layoutFolders.find(function (f) { return f.id === id; }) || null; }
      function lfInit() {
        var box = document.getElementById('lfBox'); if (!box || box._lfBound) return;
        box._lfBound = true;
        document.getElementById('lfToggle').addEventListener('change', function (e) {
          lfOn = e.target.checked;
          if (lfOn && !layoutFolders.length) lfStart();
          lfSaved();
        });
        document.getElementById('lfAdd').addEventListener('click', function () {
          if (layoutFolders.length >= LF_MAX) return;
          var f = { id: lfNewId(), name: '', keys: [] };
          layoutFolders.push(f); lfOpen = {}; lfOpen[f.id] = true; lfSaved(true);      // the other lists fold up, so the new one is in sight
          var el = document.querySelector('[data-lf="' + f.id + '"] .lf-name'); if (el) el.focus();
        });
        document.getElementById('lfSee').addEventListener('click', function () { openLayoutEditor('choices'); });
        var list = document.getElementById('lfList');
        list.addEventListener('input', function (e) {
          var f = lfOf(e.target); if (!f || !e.target.classList.contains('lf-name')) return;
          f.name = e.target.value.replace(/[<>]/g, '').slice(0, LF_NAME_MAX); lfSaved();
        });
        list.addEventListener('focusout', function (e) { if (e.target.classList.contains('lf-name')) setTimeout(lfRefresh, 200); });      // after the tap that ended the typing
        list.addEventListener('change', function (e) {
          var f = lfOf(e.target), k = e.target.dataset ? e.target.dataset.lfKey : ''; if (!f || !k) return;
          f.keys = f.keys.filter(function (x) { return x !== k; }); if (e.target.checked) f.keys.push(k);
          lfSaved(true);
        });
        list.addEventListener('toggle', function (e) { var f = lfOf(e.target); if (f && !!lfOpen[f.id] !== e.target.open) { lfOpen[f.id] = e.target.open; lfRefresh(true); } }, true);
        list.addEventListener('click', function (e) {
          var b = e.target.closest ? e.target.closest('button') : null, f = b && lfOf(b); if (!f) return;
          var i = layoutFolders.indexOf(f);
          if ('lfUp' in b.dataset && i > 0) { layoutFolders.splice(i, 1); layoutFolders.splice(i - 1, 0, f); lfSaved(true); }
          else if ('lfDel' in b.dataset) {
            if (f.keys.length && lfDelArmed !== f.id) {      // a folder with layouts in it asks once more
              lfDelArmed = f.id; lfRefresh(true);
              setTimeout(function () { if (lfDelArmed === f.id) { lfDelArmed = ''; lfRefresh(); } }, 4000);
              return;
            }
            lfDelArmed = ''; layoutFolders.splice(i, 1);
            if (!layoutFolders.length) lfOn = false;
            lfSaved(true);
          }
        });
      }
      try { lfInit(); } catch (e) { }
