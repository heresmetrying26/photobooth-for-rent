      // ---- Size of the layout choices (the cards on "Choose your layout" / "Choose your design") ----
      // Setup > Session > Display: "Layout choices size", and the "Layout choices" view of the live Resize tool.
      // Kept on this device like the other monitor sizes. It works on top of "Session screens size", which grows the whole screen
      // (title and Cancel too). A size that is too big for a screen is drawn as big as still shows one whole card.
      // Top-level names are `var` / function only: initUiScale() below reads them while the page is still starting.
      var UI_PICK_SCALE_KEY = 'pb_ui_pick_scale';
      var UI_PICK_MIN = 0.7, UI_PICK_MAX = 3;
      var pickFitK = 1;             // what this screen really draws
      var guestPickFitK = 1;        // the same for the guest monitor (second window)
      var pickPreviewOn = false;    // the choice screen is open as a preview for the operator, not for a guest
      var pickPreviewSample = false;
      var lebChoices = false;       // the live Resize tool shows its "Layout choices" view

      function getUiPickScale() {
        var v = 1;
        try { v = parseFloat(localStorage.getItem(UI_PICK_SCALE_KEY)) || 1; } catch (e) { }
        return Math.min(UI_PICK_MAX, Math.max(UI_PICK_MIN, v));
      }
      function applyUiPickScale(value) {
        var k = Math.min(UI_PICK_MAX, Math.max(UI_PICK_MIN, Math.round((+value || 1) * 100) / 100));
        try { if (localStorage.getItem(UI_PICK_SCALE_KEY) !== String(k)) localStorage.setItem(UI_PICK_SCALE_KEY, String(k)); } catch (e) { }
        fitPickCards();
        fitGuestPickCards();
        syncPickSizeUi();
        try { if (typeof tabletBridgeSync === 'function') tabletBridgeSync(); } catch (e) { }
      }
      // Bigger cards get sharper sample pictures. At the normal size they stay as light as before (slow laptops).
      function pickThumbH() {
        var k = getUiPickScale();
        return (pickPreviewOn || k > 1.7) ? 840 : (k > 1.2 ? 640 : 420);
      }
      function pickThumbSigH() { var h = pickThumbH(); return h === 420 ? '' : '|h' + h; }

      // The tallest and widest card, measured at normal size. A picture that is still loading counts at its full height.
      function choiceCardBox(cards, win) {
        var h = 0, w = 0;
        [].forEach.call(cards, function (c) {
          var im = c.querySelector('img'), ih = im ? im.offsetHeight : 0, full = ih;
          if (im && !(im.complete && im.naturalHeight)) full = Math.max(ih, parseFloat(win.getComputedStyle(im).maxHeight) || 0);
          h = Math.max(h, c.offsetHeight - ih + full);
          w = Math.max(w, c.offsetWidth);
        });
        return { h: h, w: w };
      }
      function pxSum(cs, a, b) { return (parseFloat(cs[a]) || 0) + (parseFloat(cs[b]) || 0); }
      function fitPickCards() {
        var ov = document.getElementById('pickOverlay'), grid = document.getElementById('pickGrid'), row = grid && grid.parentElement;
        if (!ov || !grid || !row || !ov.classList.contains('on')) return;
        var want = getUiPickScale();
        // "Session screens size" already zooms the whole screen by this much.
        var z = document.body.classList.contains('stage-full') ? (parseFloat(document.body.style.getPropertyValue('--live-ui-k')) || 1) : 1;
        if (want === 1 && z <= 1.001) {
          pickFitK = 1;
          ov.style.removeProperty('--pick-k');
          return;
        }
        var left = grid.scrollLeft, top = grid.scrollTop, k = want;
        ov.style.removeProperty('--pick-k');
        var vert = ov.classList.contains('pick-vert'), wrap = ov.classList.contains('pick-wrap');
        if (!vert || wrap) grid.style.alignItems = 'flex-start';   // side by side the cards share one height: measure their own
        var card = choiceCardBox(grid.children, window);
        grid.style.alignItems = '';
        var ocs = getComputedStyle(ov), gcs = getComputedStyle(grid), rcs = getComputedStyle(row);
        var roomH, roomW = ov.clientWidth - pxSum(ocs, 'paddingLeft', 'paddingRight');
        if (vert) roomH = row.clientHeight - pxSum(rcs, 'paddingTop', 'paddingBottom');
        else {
          var gap = parseFloat(ocs.rowGap) || 0;
          roomH = ov.clientHeight - pxSum(ocs, 'paddingTop', 'paddingBottom');
          [].forEach.call(ov.children, function (el) {
            if (el === row || !el.offsetHeight) return;
            var ecs = getComputedStyle(el);
            roomH -= el.offsetHeight + pxSum(ecs, 'marginTop', 'marginBottom') + gap;
          });
        }
        if (card.h > 0 && card.w > 0 && roomH > 0 && roomW > 0) {
          var max = 0.995 * Math.min(roomH / (card.h + pxSum(gcs, 'paddingTop', 'paddingBottom')), roomW / (card.w + pxSum(gcs, 'paddingLeft', 'paddingRight')));
          k = Math.max(Math.min(want, 1 / Math.max(1, z)), Math.min(want, max));   // never smaller than the normal cards
        }
        pickFitK = Math.round(k * 1000) / 1000;
        ov.style.setProperty('--pick-k', String(pickFitK));
        grid.scrollLeft = left; grid.scrollTop = top;
        if (typeof pickArrowsSync === 'function') pickArrowsSync();
      }
      // The guest monitor (second window) has its own, already bigger cards.
      function fitGuestPickCards() {
        guestPickFitK = 1;
        try {
          if (typeof localGuestOpen !== 'function' || !localGuestOpen() || !pickOpen || !G.pkg || !G.pkg.children.length) return;
          var g = G.pkg, want = getUiPickScale(), top = g.scrollTop;
          g.style.zoom = '';
          if (want === 1) return;
          var win = G.d.defaultView, card = choiceCardBox(g.children, win), cs = win.getComputedStyle(g), k = want;
          if (card.h > 0 && g.clientHeight > 0) {
            var max = 0.995 * Math.min(g.clientHeight / (card.h + pxSum(cs, 'paddingTop', 'paddingBottom')), g.clientWidth / (card.w + pxSum(cs, 'paddingLeft', 'paddingRight')));
            k = Math.max(Math.min(want, 1), Math.min(want, max));
          }
          guestPickFitK = Math.round(k * 1000) / 1000;
          g.style.zoom = String(guestPickFitK);
          g.scrollTop = top;
        } catch (e) { }
      }
      var _pickFitRaf = 0;
      function fitPickCardsSoon() {
        if (_pickFitRaf || (getUiPickScale() === 1 && pickFitK === 1)) return;
        _pickFitRaf = requestAnimationFrame(function () { _pickFitRaf = 0; fitPickCards(); syncPickSizeUi(); });
      }

      // The size guests really see now: the guest monitor's when one is open, else this screen's. 0 = nothing to measure here
      // (the choices are not on show, or they are on a guest tablet, which fits them itself).
      function pickSeenScale() {
        if (typeof pickOpen === 'undefined' || !pickOpen) return 0;
        if (typeof localGuestOpen === 'function' && localGuestOpen()) return guestPickFitK;
        if (typeof tabletGuestOpen === 'function' && tabletGuestOpen()) return 0;
        return pickFitK;
      }
      function pickSizeCapped() {
        var seen = pickSeenScale();
        return seen > 0 && seen < getUiPickScale() - 0.006;
      }
      function stepUiPickScale(dir) {
        var capped = pickSizeCapped();
        if (dir > 0 && capped) return;
        var from = capped ? pickSeenScale() : getUiPickScale();
        applyUiPickScale(dir > 0 ? Math.floor(from * 10 + 1.001) / 10 : Math.ceil(from * 10 - 1.001) / 10);
      }
      function syncPickSizeUi() {
        var want = getUiPickScale(), capped = pickSizeCapped();
        var text = Math.round((capped ? pickSeenScale() : want) * 100) + '%';
        ['pickSizeVal', 'lebPickVal', 'pickSizeLayoutVal'].forEach(function (id) {
          var el = document.getElementById(id);
          if (el) el.textContent = text;
        });
        document.querySelectorAll('[data-pick-scale]').forEach(function (b) {
          var on = Math.abs(parseFloat(b.dataset.pickScale) - want) < 0.006;
          b.classList.toggle('active', on);
          if (typeof b.setAttribute === 'function') b.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
        document.querySelectorAll('[data-pick-step]').forEach(function (b) {
          b.disabled = b.dataset.pickStep === '-1' ? want <= UI_PICK_MIN + 0.001 : (capped || want >= UI_PICK_MAX - 0.001);
        });
        var range = document.getElementById('lebPickRange');
        if (range) {
          range.value = String(Math.round(want * 100));
          if (typeof range.setAttribute === 'function') range.setAttribute('aria-valuetext', text);
        }
        var hint = document.getElementById('lebPickHint');
        if (hint) {
          hint.textContent = capped ? 'This is the biggest that fits this screen.'
            : (pickPreviewSample ? 'These are samples, because guests have only one layout now. Tick more in Setup, Layout.'
              : 'These are the cards your guests tap. Swipe to see them all.');
        }
      }

      // The first choice screen a guest would get with this setup, opened for the operator to look at. Nothing can be picked on it
      // (see finishPick) and the cash box is not told about it.
      function openPickPreview() {
        if (pickOpen) return;
        pickPreviewOn = true;
        pickPreviewSample = false;
        try {
          if (boothType === 'photo') {
            syncActiveDesignSlot();
            if (typeof lfPreview === 'function' && lfPreview()) return;      // Put layouts in folders
            var tiers = tierSplitSummary();
            if (tiers) { pickTierChoice(tiers); return; }
            var tops = guestTopDesignOptions();
            if (tops.length >= 2) { pickTopOptions(tops); return; }
            var keys = guestChoiceKeys();
            if (keys.length > 1) {
              var title = guestDesigns[activeDesignIdx] ? pickTitleForDesign(guestDesigns[activeDesignIdx], keys) : '';
              pickLayout(keys, title ? { title: title } : undefined);
              return;
            }
          }
          pickPreviewSample = true;
          pickLayout(['strip', 'strip4', 'grid4', 'solo'].filter(function (k) { return LAYOUT_DEFS[k]; }));
        } catch (e) {
          console.warn('Layout choices preview failed:', e);
          closePickPreview();
        }
      }
      function closePickPreview() {
        if (!pickPreviewOn) return;
        pickPreviewOn = false;
        pickPreviewSample = false;
        pickResolve = null;          // no guest is waiting for an answer, so nothing starts and nothing is cancelled
        finishPick(null);
        // Back to how the booth waits for a guest. The Resize tool's sample "Tap to start" must not count as a guest getting ready.
        var sample = readyOverlay.classList.contains('edit-preview') && readyOverlay.classList.contains('ready-active');
        if (sample) readyOverlay.classList.remove('ready-active');
        try { refreshWelcome(); } catch (e) { }
        if (sample) readyOverlay.classList.add('ready-active');
      }
      // The two views of the live Resize tool.
      function lebSetView(view) {
        var choices = view === 'choices';
        if (choices && !pickOpen && (state !== 'idle' || flowBusy)) {
          showToast('Finish this guest first, then resize the layout choices.', 3200);
          choices = false;
        }
        lebChoices = choices;
        document.body.classList.toggle('leb-choices', choices);
        document.querySelectorAll('#lebViewTabs [data-leb-view]').forEach(function (b) {
          var on = b.dataset.lebView === (choices ? 'choices' : 'session');
          b.classList.toggle('active', on);
          b.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
        if (choices) openPickPreview(); else closePickPreview();
        syncGuestEditorPreview(!choices);
        if (choices) { fitPickCards(); fitGuestPickCards(); }
        else {
          if (typeof applyStageAspect === 'function') applyStageAspect();
          requestAnimationFrame(positionLayoutEditOverlays);
        }
        syncPickSizeUi();
      }
      function initPickSizeUi() {
        document.querySelectorAll('[data-pick-scale]').forEach(function (b) {
          b.addEventListener('click', function () { applyUiPickScale(parseFloat(b.dataset.pickScale)); });
        });
        document.querySelectorAll('[data-pick-step]').forEach(function (b) {
          b.addEventListener('click', function () { stepUiPickScale(b.dataset.pickStep === '-1' ? -1 : 1); });
        });
        var range = document.getElementById('lebPickRange');
        if (range) range.addEventListener('input', function () { applyUiPickScale((parseFloat(range.value) || 100) / 100); });
        document.querySelectorAll('#lebViewTabs [data-leb-view]').forEach(function (b) {
          b.addEventListener('click', function () { if ((b.dataset.lebView === 'choices') !== lebChoices) lebSetView(b.dataset.lebView); });
        });
        ['pickSizeLiveBtn', 'pickSizeLayoutBtn'].forEach(function (id) {
          var b = document.getElementById(id);
          if (b) b.addEventListener('click', function () { openLayoutEditor('choices'); });
        });
        var grid = document.getElementById('pickGrid');
        if (grid) grid.addEventListener('load', fitPickCardsSoon, true);   // a sample picture arrived: its card may have another height
        syncPickSizeUi();
      }
