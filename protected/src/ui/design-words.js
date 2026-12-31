      // =====================================================================
      // "Edit text" for the receipt and newspaper designs.
      // Every printed word that is not the event name, the small line or the note passes through rtText(): it is turned into a
      // template ("VOL. 01 · {no}"), and the renter's own version of that template, if there is one, is drawn instead.
      // Nothing is listed by hand: the edit boxes come from a dry run of the design (rtFields), so a new design gets its
      // edit boxes by itself. The words are kept per design, in the saved setup (receiptTexts).
      // Two doors: "Edit text" in the design preview (ui/design-preview-text.js) and Setup > Design > Aa Text.
      // This file is pasted into the booth script (scripts/assemble-booth.mjs): top-level names are var / function only.
      // =====================================================================
      var RT_MAX_LEN = 48;
      var RT_MAX_STORY = 420;
      var RT_MAX_PER_STYLE = 60;
      var receiptTexts = {};          // { design words id: { 'VOL. 01 · {no}': 'my own text' } }, '' = leave it off the print
      var rtLog = null;               // a list while rtFields() does its dry run, else null (nothing is painted then)
      var rtMarks = null, rtPending = []; // while the design preview draws: where each text landed, { key: [y, x] }, 0..1
      var rtStyleNow = 'classic', rtVals = {}, rtCount = Object.create(null), rtEdited = Object.create(null);

      function rtMaxLen(key) { return /^story\d+$/.test(key) ? RT_MAX_STORY : Math.max(RT_MAX_LEN, key.length + 12); }
      // Saved or synced data in, safe data out.
      function rtClean(o) {
        var out = {};
        if (!o || typeof o !== 'object' || Array.isArray(o)) return out;
        Object.keys(o).slice(0, 120).forEach(function (st) {
          if (!/^[a-z0-9-]{1,40}$/.test(st) || !o[st] || typeof o[st] !== 'object') return;
          var mine = {}, any = false;
          Object.keys(o[st]).slice(0, RT_MAX_PER_STYLE).forEach(function (k) {
            var v = o[st][k];
            if (typeof v !== 'string' || !k || k.length > 160) return;
            mine[k] = v.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, rtMaxLen(k)); any = true;
          });
          if (any) out[st] = mine;
        });
        return out;
      }

      // A design calls this before it draws. v = { no: '#0007', num: '0007', date, time, line, note, name ... }
      function rtStart(style, v) { rtStyleNow = style; rtVals = v; rtCount = Object.create(null); rtEdited = Object.create(null); rtPending = []; }

      // {date} = the date as the design writes it, {DATE} = the same in capitals.
      function rtFill(t) {
        return t.replace(/\{(no|num|datenum|dateshort|date|time|line|note|name|story)\}/gi, function (m, k) {
          var v = rtVals[k.toLowerCase()];
          return v === undefined ? m : (k === k.toUpperCase() ? String(v).toUpperCase() : v);
        });
      }
      function rtTemplate(t) {
        var d = rtVals.date || '', D = d.toUpperCase();
        [[d, '{date}'], [D === d ? '' : D, '{DATE}'], [rtVals.dateshort, '{dateshort}'], [rtVals.time, '{time}'], [rtVals.no, '{no}'], [rtVals.num, '{num}']].forEach(function (p) {
          if (p[0]) t = t.split(p[0]).join(p[1]);
        });
        return t;
      }
      function rtMine(key) {
        var mine = receiptTexts[rtStyleNow];
        return mine && Object.prototype.hasOwnProperty.call(mine, key) ? mine[key] : null;
      }
      function rtOut(key, tpl, label) {
        if (rtLog && !rtLog.some(function (f) { return f.k === key; })) rtLog.push({ k: key, d: tpl, l: label || '' });
        if (rtMarks) rtPending.push(key);
        var own = rtMine(key);
        if (own === null) return rtFill(tpl);
        var out = rtFill(own).trim();
        if (out) rtEdited[out] = true;
        return out;
      }
      // The words to print for one text of the design.
      function rtText(t) {
        var tpl = rtTemplate(String(t));
        if (!/[A-Za-z0-9{]/.test(tpl)) return rtFill(tpl);                // stars and other ornaments
        var key = tpl;
        if (!/^\{\w+\}$/.test(tpl)) {                                       // the same word twice (FREE, FREE): each has its own box
          rtCount[tpl] = (rtCount[tpl] || 0) + 1;
          if (rtCount[tpl] > 1) key = tpl + '~' + rtCount[tpl];
        }
        return rtOut(key, tpl);
      }
      // A newspaper column. auto = the ready-made story, which changes with every photo.
      function rtStory(i, auto) { rtVals.story = auto; return rtOut('story' + (i + 1), '{story}', 'Story ' + (i + 1)); }
      // One fixed word in the artwork of a photo design (no template needed).
      function rtWord(style, word) {
        var mine = receiptTexts[style];
        return mine && Object.prototype.hasOwnProperty.call(mine, word) ? mine[word].trim() : word;
      }
      // Called right after a text is painted at y, x (0..1): the texts looked up since the last one landed here.
      function rtMark(t, y, x) {
        if (!rtMarks) return;
        y = [y, x === undefined ? 0.5 : x];
        rtPending.forEach(function (k) { if (!(k in rtMarks)) rtMarks[k] = y; });
        rtPending = [];
        var low = String(t || '').toLowerCase();
        if (low.length > 1) ['name', 'line', 'note'].forEach(function (f) {
          var v = String(rtVals[f] || '').toLowerCase();
          if (v && !(('$' + f) in rtMarks) && (v.indexOf(low) >= 0 || low.indexOf(v) >= 0)) rtMarks['$' + f] = y;
        });
      }
      // An edited text that is too long for its place is drawn smaller, never over its neighbour. The design's own words are not touched.
      function rtFitSize(ctx, t, fontTpl, size, align, x, W, maxW) {
        if (!rtEdited[t]) return size;
        var room = maxW || (align === 'left' ? W - x - 30 : align === 'right' ? x - 30 : 2 * Math.min(x, W - x) - 72);
        ctx.font = fontTpl.replace('{S}', size);
        var w = ctx.measureText(t).width;
        return w > room && w > 0 ? Math.max(1, Math.floor(size * room / w * 10) / 10) : size;
      }

      // ---- The printed number ("#0007"). The photo files keep counting, so nothing is ever overwritten; only the number on the print starts again. ----
      function rtNoKey() { return 'photoBoothDrive:' + currentFolderKey() + ':printNoFrom'; }
      function rtNoFrom() { try { return Math.max(0, parseInt(localStorage.getItem(rtNoKey()) || '0', 10) || 0); } catch (e) { return 0; } }
      function printedNo(n) {
        n = n || 1;
        var from = rtNoFrom();
        return n > from ? n - from : n;
      }
      function rtTaken() { try { return parseInt(localStorage.getItem(sessionNumStorageKey()) || '0', 10) || 0; } catch (e) { return 0; } }
      function rtNextNo() { return printedNo(rtTaken() + 1); }
      function rtNoRestart() {
        try { localStorage.setItem(rtNoKey(), String(rtTaken())); } catch (e) { return false; }
        return true;
      }

      // ---- Which design, and what can be edited in it (both read the current look, or the one withThemeState puts in place) ----
      function rtKind(lk) { var d = typeof layoutDef === 'function' && layoutDef(lk); return (d && d.kind) || ''; }
      // A Tickets & Retro design (ui/ticket-designs.js): a photo layout whose own words can be changed too.
      function rtIsTicket(lk) { return typeof tkDraws === 'function' && tkDraws(layoutDef(lk)); }
      function rtStyleId(lk) {
        var k = rtKind(lk);
        if (k === 'receipt') return receiptStyle;
        if (k === 'news') return npStyleId() || 'np-plain';
        if (rtIsTicket(lk)) return tkStyleId();
        return themeArt.indexOf('crosshair') >= 0 ? 'photo' : '';
      }
      // Every text of the design, top to bottom: [{ k: key, d: the design's own text, l: label }]
      function rtFields(lk) {
        lk = lk || currentLayout;
        var kind = rtKind(lk), keep = rtLog, list = [], tk = rtIsTicket(lk);
        if (kind !== 'receipt' && kind !== 'news' && !tk) return rtStyleId(lk) ? [{ k: 'REC', d: 'REC', l: '' }] : [];
        rtLog = list;
        try { (tk ? composeTicket : kind === 'news' ? composeNewspaper : composeReceipt)(lk, document.createElement('canvas'), []); }
        catch (e) { list = []; console.warn('design words', e); }
        finally { rtLog = keep; }
        list.forEach(function (f, i) { var nx = list[i + 1]; if (nx && nx.head && /^story\d+$/.test(f.k)) { list[i] = nx; list[i + 1] = f; } });
        return list;
      }
      // What the { } parts mean, only for the ones this design uses.
      function rtHint(fields) {
        var all = fields.map(function (f) { return f.d; }).join(' ');
        var parts = [['photo number', ['{no}', '{num}']], ['date', ['{date}', '{DATE}', '{dateshort}', '{datenum}']], ['time', ['{time}']], ['small line', ['{line}']], ['note', ['{note}']], ['name', ['{name}']], ['our ready-made story', ['{story}']]].map(function (p) {
          var used = p[1].filter(function (k) { return all.indexOf(k) >= 0; });
          return used.length ? used.join(' ') + ' = ' + p[0] : '';
        }).filter(Boolean);
        return 'Type your own words, or clear a box to leave that text off the print.' + (parts.length ? ' These fill in by themselves: ' + parts.join(', ') + '.' : '');
      }
      // Builds (or refreshes) one edit box per text in list. onInput(key, the design's own text, new text)
      function rtBuildBoxes(list, id, fields, mine, onInput) {
        var sig = id + '|' + fields.map(function (f) { return f.k; }).join('|');
        if (list.dataset.sig !== sig) {
          list.dataset.sig = sig;
          list.textContent = '';
          fields.forEach(function (f, i) {
            var big = rtMaxLen(f.k) === RT_MAX_STORY, inp = document.createElement(big ? 'textarea' : 'input');
            if (big) inp.rows = 3; else inp.type = 'text';
            inp.className = 'label-input'; inp.maxLength = rtMaxLen(f.k);
            inp.style.cssText = "font-family:'Manrope',sans-serif; font-size:14px; margin:0;" + (big ? ' line-height:1.45; resize:vertical;' : '');
            inp.placeholder = 'Left off the print';
            inp.setAttribute('aria-label', (f.l || 'Text ' + (i + 1)) + ': ' + f.d);
            inp._rt = f;
            list.appendChild(inp);
          });
          list.oninput = function (e) { var x = e.target; if (x && x._rt) onInput(x._rt.k, x._rt.d, x.value); };
        }
        Array.prototype.forEach.call(list.children, function (inp) {
          if (document.activeElement === inp) return;
          var v = mine && Object.prototype.hasOwnProperty.call(mine, inp._rt.k) ? mine[inp._rt.k] : inp._rt.d;
          if (inp.value !== v) inp.value = v;
        });
      }
      // texts with one word changed (a new object: the old one may be shared with a saved design)
      function rtWith(texts, id, key, def, val) {
        val = String(val).slice(0, rtMaxLen(key));
        var all = Object.assign({}, texts), mine = Object.assign({}, all[id] || {});
        if (val === def) delete mine[key]; else mine[key] = val;
        if (Object.keys(mine).length) all[id] = mine; else delete all[id];
        return all;
      }

      // ---- Setup > Design > Aa Text ----
      function rtChanged() {
        rtRefreshHead();
        scheduleTextPreviewRedraw();
        if (typeof scheduleSetupSave === 'function') scheduleSetupSave();
      }
      function rtRefreshHead() {
        var m = receiptTexts[rtStyleId()], n = m ? Object.keys(m).length : 0;
        var c = document.getElementById('rtCount'), rs = document.getElementById('rtReset');
        if (c) c.textContent = n ? ' · ' + n + ' changed' : '';
        if (rs) rs.hidden = !n;
        var no = document.getElementById('rtNextNo');
        if (no) no.textContent = '#' + String(rtNextNo()).padStart(4, '0');
      }
      // Fills the boxes. Skipped while the section is closed, so typing the event name costs nothing extra.
      function rtRefreshUI() {
        var box = document.getElementById('receiptWords'), list = document.getElementById('rtList');
        if (!box || !list) return;
        var id = rtStyleId(), kind = rtKind();
        box.style.display = id ? '' : 'none';
        if (!id) return;
        document.getElementById('rtTitle').textContent = 'Edit the words on this ' + (kind === 'receipt' ? 'receipt' : kind === 'news' ? 'newspaper' : 'design');
        document.getElementById('rtNoBox').style.display = kind === 'receipt' || kind === 'news' || rtIsTicket() ? '' : 'none';
        rtRefreshHead();
        if (!box.open) return;
        var fields = rtFields();
        document.getElementById('rtHelp').textContent = rtHint(fields);
        rtBuildBoxes(list, id, fields, receiptTexts[id], function (key, def, val) { receiptTexts = rtWith(receiptTexts, rtStyleId(), key, def, val); rtChanged(); });
      }
      function rtInit() {
        var box = document.getElementById('receiptWords');
        if (!box || box._rtBound) return;
        box._rtBound = true;
        box.addEventListener('toggle', rtRefreshUI);
        document.getElementById('rtReset').addEventListener('click', function () {
          var all = Object.assign({}, receiptTexts); delete all[rtStyleId()];
          receiptTexts = all; rtRefreshUI(); rtChanged();
          showToast('The original words are back.', 2500);
        });
        document.getElementById('rtNoRestart').addEventListener('click', function () {
          if (!rtNoRestart()) { showToast('Could not save that on this device.', 3000); return; }
          rtRefreshHead(); scheduleTextPreviewRedraw();
          showToast('Done. The next print is #0001.', 3000);
        });
      }
