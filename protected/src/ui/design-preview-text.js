      // =====================================================================
      // "Edit text" inside the design preview (tap a Ready design, or the pencil on the design in use).
      // tplEd holds what the renter typed until they tap Use / Add / Save; Cancel leaves the booth untouched.
      // The picture shows every change while typing, and scrolls to the text being edited.
      // This file is pasted into the booth script (scripts/assemble-booth.mjs): top-level names are var / function only.
      // =====================================================================
      var tplEd = null;               // { mode: 'pick' | 'edit', label, line, note, dateOn, date, texts, colour, dirty }
      var tplMarks = {}, tplDrawTimer = 0, tplKind = '';

      function tplEdNew(t, mode) {
        var inUse = mode === 'edit' || themeId === t.id;
        return {
          mode: mode, label: labelInput.value, line: inUse ? kickerText : (t.kicker || ''), note: receiptCustomNote,
          dateOn: dateOn, date: dateOn ? dateInput.value : '', texts: receiptTexts, colour: !!printPrefs.colourDigital, dirty: false
        };
      }
      // Runs fn() with the design (a pick) or the booth's own look (an edit) and the typed texts in place, then puts everything back.
      function tplWith(t, fn) {
        var ed = tplEd;
        var run = function () {
          var was = [labelInput.value, kickerText, receiptCustomNote, receiptTexts, dateOn, dateInput.value, receiptDigitalColour];
          labelInput.value = ed.label.trim() ? ed.label : (ed.mode === 'pick' ? (t.sample || 'Your Event') : '');
          kickerText = ed.line; receiptCustomNote = ed.note; receiptTexts = ed.texts;
          dateOn = ed.dateOn; if (ed.dateOn) dateInput.value = ed.date;
          receiptDigitalColour = ed.colour && tplIsBwReceipt();
          try { return fn(); }
          finally { labelInput.value = was[0]; kickerText = was[1]; receiptCustomNote = was[2]; receiptTexts = was[3]; dateOn = was[4]; dateInput.value = was[5]; receiptDigitalColour = was[6]; }
        };
        return ed.mode === 'pick' ? withThemeState(t, run) : run();
      }
      function tplLayout() { return tplLayKey || currentLayout; }
      function tplIsBwReceipt() { var d = LAYOUT_DEFS[tplLayout()]; return !!(d && d.kind === 'receipt' && !d.color); }

      function drawTemplatePreview(t) {
        var lk = tplLayout(), big = document.createElement('canvas'), editing = !document.getElementById('tplForm').hidden;
        tplKind = rtKind(lk);
        try {
          var ys = [];
          rtMarks = {};
          if (tplKind !== 'receipt' && tplKind !== 'news' && !tplWith(t, function () { return rtIsTicket(lk); })) {   // photo designs: note where the title is painted
            var bx = big.getContext('2d');
            bx.fillText = function (s, x, y) {
              if (/[^\d\s]/.test(s)) { var m = bx.getTransform(); ys.push((m.b * x + m.d * y + m.f) / Math.max(1, big.height)); }
              return CanvasRenderingContext2D.prototype.fillText.apply(bx, arguments);
            };
          }
          tplWith(t, function () { composeCanvas(lk, big, buildPlaceholderShots(360, shotsNeeded(lk))); });
          tplMarks = rtMarks;
          if (ys.length) tplMarks.$name = [ys.reduce(function (a, b) { return a + b; }, 0) / ys.length, 0.5];
          var cv = document.getElementById('tplCanvas'), sc = Math.min(1, (editing ? 1754 : 900) / Math.max(big.width, big.height));
          cv.width = Math.round(big.width * sc); cv.height = Math.round(big.height * sc);
          cv.style.width = editing ? (tplKind === 'news' ? '150%' : big.height > big.width * 2.2 ? '72%' : '100%') : '';
          var x = cv.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(big, 0, 0, cv.width, cv.height);
        } finally {
          rtMarks = null;
          if (typeof pbReleaseCanvas === 'function') pbReleaseCanvas(big);
          else { big.width = 0; big.height = 0; }
        }
        document.getElementById('tplCap').hidden = !(tplEd.colour && tplIsBwReceipt());
      }
      function tplRedrawSoon() {
        clearTimeout(tplDrawTimer);
        tplDrawTimer = setTimeout(function () { if (tplPending) { drawTemplatePreview(tplPending); tplShow(document.activeElement && document.activeElement._tpl); } }, 90);
      }
      // Scrolls the picture to a text.
      function tplShow(key) {
        var view = document.getElementById('tplView'), cv = document.getElementById('tplCanvas'), m = tplMarks[key];
        if (!m && /^\$/.test(key || '')) m = tplMarks.$name;
        if (!key || !m) return;
        view.scrollTo({ top: m[0] * cv.offsetHeight - view.clientHeight / 2, left: m[1] * cv.offsetWidth - view.clientWidth / 2, behavior: 'smooth' });
      }

      function tplForm(open) {
        var form = document.getElementById('tplForm'), btn = document.getElementById('tplEditBtn');
        form.hidden = !open; btn.hidden = open;
        tplModal.firstChild.classList.toggle('editing', open);
        if (!open) return;
        var t = tplPending, lk = tplLayout(), info = tplWith(t, function () {
          return { id: rtStyleId(lk), kind: rtKind(lk), tk: rtIsTicket(lk), fields: rtFields(lk), line: titleNeedsLine(rtKind(lk)) };
        });
        var isRc = info.kind === 'receipt', isNews = info.kind === 'news', $ = function (id) { return document.getElementById(id); };
        $('tplFLineRow').hidden = !(tplEd.line || (info.line && !isNews));       // a newspaper's headline is one of its own words below
        $('tplFNoteRow').hidden = !(isRc || isNews);
        $('tplFLineRow').firstChild.textContent = isNews ? 'Headline' : 'Small line';
        $('tplFNoteRow').firstChild.textContent = isNews ? '@handle at the bottom (optional)' : 'Note or @handle (optional)';
        $('tplFDateRow').firstChild.textContent = isRc || isNews || info.tk ? 'Date (blank = today)' : 'Date (blank = no date)';
        $('tplFName').placeholder = 'e.g. ' + (t.sample || 'Sofia’s 7th Birthday');
        $('tplFName').value = tplEd.label; $('tplFLine').value = tplEd.line; $('tplFNote').value = tplEd.note; $('tplFDate').value = tplEd.dateOn ? tplEd.date : '';
        var has = info.fields.length > 0;
        $('tplWordsBox').hidden = !has;
        if (has) {
          $('tplWordsHelp').textContent = rtHint(info.fields);
          var fill = function () {
            rtBuildBoxes($('tplWords'), info.id, info.fields, tplEd.texts[info.id], function (key, def, val) {
              tplEd.texts = rtWith(tplEd.texts, info.id, key, def, val); tplEd.dirty = true;
              $('tplWordsReset').hidden = !tplEd.texts[info.id];
              tplRedrawSoon();
            });
            Array.prototype.forEach.call($('tplWords').children, function (el) { el._tpl = el._rt.k; });
            $('tplWordsReset').hidden = !tplEd.texts[info.id];
          };
          fill();
          $('tplWordsReset').onclick = function () {
            var all = Object.assign({}, tplEd.texts); delete all[info.id];
            tplEd.texts = all; tplEd.dirty = true; fill(); tplRedrawSoon();
          };
        }
        drawTemplatePreview(t);
        tplShow('$name');
      }

      // Puts the typed texts into the booth. The normal fields are used, so everything that follows them (start screen, saving) still does.
      function tplCommit(ed) {
        var put = function (el, val) { if (el && el.value !== val) { el.value = val; el.dispatchEvent(new Event('input', { bubbles: true })); } };
        put(labelInput, ed.label);
        put(kickerInput, ed.line); kickerText = ed.line.slice(0, 40);
        put(receiptNoteInput, ed.note); receiptCustomNote = ed.note.slice(0, 45);
        if (ed.dateOn !== dateOn || (ed.dateOn && ed.date !== dateInput.value)) { if (ed.dateOn) dateInput.value = ed.date; setDateOn(ed.dateOn); }
        receiptTexts = rtClean(ed.texts);
        if (ed.colour !== !!printPrefs.colourDigital) { printPrefs.colourDigital = ed.colour; if (typeof printPrefsChanged === 'function') printPrefsChanged(); }
        refreshTitleUI();
        _decorBaseEpoch++;
        redrawAll();
        scheduleSetupSave();
      }
      function tplBind() {
        var $ = function (id) { return document.getElementById(id); };
        [['tplFName', 'label', '$name'], ['tplFLine', 'line', '$line'], ['tplFNote', 'note', '$note']].forEach(function (p) {
          $(p[0])._tpl = p[2];
          $(p[0]).addEventListener('input', function () { if (!tplEd) return; tplEd[p[1]] = this.value; tplEd.dirty = true; tplRedrawSoon(); });
        });
        $('tplFDate').addEventListener('change', function () { if (!tplEd) return; tplEd.date = this.value; tplEd.dateOn = !!this.value; tplEd.dirty = true; tplRedrawSoon(); });
        $('tplForm').addEventListener('focusin', function (e) { tplShow(e.target._tpl); });
        $('tplEditBtn').addEventListener('click', function () { if (tplPending) tplForm(true); });
        $('tplColour').addEventListener('change', function () { if (!tplEd) return; tplEd.colour = this.checked; tplEd.dirty = true; drawTemplatePreview(tplPending); });
      }
      // The pencil on a design card: opens the design that is in use (or in the guest line-up) with its text boxes open.
      async function openDesignText(t) {
        if (themeId !== t.id && Array.isArray(guestDesigns)) {
          var i = guestDesigns.findIndex(function (sl) { return sl && sl.settings && sl.settings.themeId === t.id; });
          if (i < 0) return;
          syncActiveDesignSlot();
          await applyDesignSlot(guestDesigns[i], i, false);
          markThemeCards();
        }
        openTemplatePreview(t, isFrameLayout(currentLayout) ? 'pick' : 'edit');
        tplForm(true);
      }
