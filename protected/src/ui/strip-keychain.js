      // ---- Strips and keychains on one sheet (2026-12-28) ----
      // A strip template (one of our ready designs or an uploaded frame) can be made to follow the real keychain size:
      //  - on a Frame collage: each strip on the sheet has its own switch (item.k: 1 = keychain size, 0 = not, unset = as its template says);
      //  - an uploaded strip frame used on its own: Print size: Keychain on its card (frame.size 'key').
      // A 4x6 sheet whose pieces all sit left or right of the middle can be cut into two strips (sheet.cut): it then goes to the strip printer,
      // like an uploaded 4x6 design of two strips. sheet.sep = the two sides show different photos (the right side starts after the left side's last).
      // The keychain size can be changed (acrylic windows differ): keySizeMm, null = the standard 2.5 x 7.5 cm. No initial value here on purpose:
      // a saved setup may be put back before this line runs.
      var keySizeMm;
      var KEY_SIZE_CHOICES = [{ id: 'std', w: 25, h: 75, t: '2.5 \u00d7 7.5 cm (standard)' }, { id: 'mini', w: 23.5, h: 74.3, t: '2.35 \u00d7 7.43 cm (mini)' }];
      function keySize() { return keySizeMm || { w: 25, h: 75 }; }
      function cleanKeySize(v) {
        var w = Math.round(Number(v && v.w) * 10) / 10, h = Math.round(Number(v && v.h) * 10) / 10;
        if (!(w >= 12 && w <= 45 && h >= 35 && h <= 140 && w < h) || (w === 25 && h === 75)) return null;
        return { w: w, h: h };
      }
      function keySizeText() { var k = keySize(), cm = function (v) { return String(Math.round(v * 10) / 100); }; return cm(k.w) + '\u00d7' + cm(k.h) + ' cm'; }
      // A template a little off the keychain's shape is trimmed at its edges, not shrunk with white beside it. The standard size keeps its old rule.
      function keyFitMode(w, h, size) { var k = size || keySize(), br = k.w / k.h; return !(k.w === 25 && k.h === 75) && Math.abs(w / h - br) / br <= 0.08 ? 'cover' : undefined; }

      function keyFrame(f) { return !!(f && f.size === 'key' && isStripFrame(f)); }
      function keyFrameOn() { return currentLayout === 'myframe' && keyFrame(activeFrame()); }
      function itemIsKey(it) {
        var f = it && sheetPieceById(it.f);
        return !!(f && isStripPiece(f) && (it.k === 1 || (it.k !== 0 && !f.isReady && f.size === 'key')));
      }
      function sheetKeyItems() { return liveSheetItems().filter(itemIsKey); }

      // Which side of the middle each piece is on (0 = left, 1 = right), or null when the sheet is not two halves.
      function sheetHalvesOf(sh, size) {
        if (!sh || size !== '4x6' || sh.orient === 'landscape') return null;
        var paper = paperFor('4x6'), out = [], has = [0, 0];
        var items = (sh.items || []).filter(function (it) { return !!sheetPieceById(it.f); });
        for (var i = 0; i < items.length; i++) {
          var it = items[i], f = sheetPieceById(it.f), turned = Math.round((it.r || 0) / 90) % 2 !== 0, k = keySize();
          var w = itemIsKey(it) ? (turned ? k.h : k.w) / paper.w : (turned ? it.s * f.h / f.w : it.s);
          var side = it.cx + w / 2 <= 0.512 ? 0 : it.cx - w / 2 >= 0.488 ? 1 : -1;
          if (side < 0) return null;
          has[side]++; out.push(side);
        }
        return has[0] && has[1] ? out : null;
      }
      function sheetIsCut(sh, size) { return !!(sh && sh.cut && !sh.keychain && sheetHalvesOf(sh, size)); }
      function sheetCutsInTwo() { return typeof sheet !== 'undefined' && sheetIsCut(sheet, sheetSize); }
      // Where each piece starts in the photos taken: 0, or after the left side's photos when the sides are different.
      function sheetPhotoStarts(sh, size) {
        var items = (sh && sh.items || []).filter(function (it) { return !!sheetPieceById(it.f); });
        var sides = sh && sh.sep ? sheetHalvesOf(sh, size) : null, left = 0;
        if (sides) items.forEach(function (it, i) { if (!sides[i]) left = Math.max(left, pieceShotCount(sheetPieceById(it.f))); });
        return items.map(function (it, i) { return sides && sides[i] ? left : 0; });
      }
      function sheetShotCountOf(sh, size) {
        var items = (sh && sh.items || []).filter(function (it) { return !!sheetPieceById(it.f); }), at = sheetPhotoStarts(sh, size), n = 1;
        items.forEach(function (it, i) { n = Math.max(n, at[i] + pieceShotCount(sheetPieceById(it.f))); });
        return n;
      }
      function sheetItemStart(it) { var i = liveSheetItems().indexOf(it); return i < 0 ? 0 : sheetPhotoStarts(sheet, sheetSize)[i] || 0; }
      function sheetItemShots(it, shots) {
        var at = it ? sheetItemStart(it) : 0;
        return at && shots && shots.length > at ? shots.slice(at) : shots;
      }

      // Saved with the sheet and its presets. Only what is switched on is written, so setups from before do not show as changed.
      function sheetItemCopy(it, round) {
        var r = round || function (v) { return v; }, o = { f: it.f, cx: r(it.cx), cy: r(it.cy), s: r(it.s), r: it.r || 0 };
        if (it.k === 1 || it.k === 0) o.k = it.k;
        return o;
      }
      function sheetOptsTo(dst, src) {
        ['cut', 'sep'].forEach(function (k) { if (src && src[k]) dst[k] = true; else delete dst[k]; });
        return dst;
      }

      // ---- Drawing a piece at keychain size ----
      // Under it: its own edge colour a little past the size (a cut that is slightly off shows no white), and small marks at the corners to cut by.
      function keyEdgeColour(src) {
        try {
          var c = document.createElement('canvas'); c.width = 10; c.height = 30;
          var x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(src, 0, 0, 10, 30);
          var d = x.getImageData(0, 0, 10, 30).data, s = [0, 0, 0], n = 0;
          for (var yy = 0; yy < 30; yy++) for (var xx = 0; xx < 10; xx++) {
            if (xx > 0 && xx < 9 && yy > 0 && yy < 29) continue;
            var i = (yy * 10 + xx) * 4; if (d[i + 3] < 200) continue;
            s[0] += d[i]; s[1] += d[i + 1]; s[2] += d[i + 2]; n++;
          }
          return n >= 20 ? 'rgb(' + s.map(function (v) { return Math.round(v / n); }).join(',') + ')' : '';
        } catch (e) { return ''; }
      }
      function drawKeySurround(ctx, w, h, mm, colour) {
        var b = 1.5 * mm, l = 3 * mm;
        if (colour) { ctx.fillStyle = colour; ctx.fillRect(-w / 2 - b, -h / 2 - b, w + 2 * b, h + 2 * b); }
        ctx.strokeStyle = '#7d7d7d'; ctx.lineWidth = Math.max(1, 0.2 * mm); ctx.beginPath();
        [-1, 1].forEach(function (sx) {
          [-1, 1].forEach(function (sy) {
            var x = sx * w / 2, y = sy * h / 2;
            ctx.moveTo(x, y); ctx.lineTo(x + sx * l, y); ctx.moveTo(x, y); ctx.lineTo(x, y + sy * l);
          });
        });
        ctx.stroke();
      }
      // The template in the keychain's box, cut to it. draw(w, h) draws the template centred on 0,0.
      function drawKeyPiece(ctx, f, w, h, draw) {
        var cover = keyFitMode(f.w, f.h) === 'cover' || Math.abs(f.w / f.h - w / h) / (w / h) <= 0.02, k = Math[cover ? 'max' : 'min'](w / f.w, h / f.h);
        ctx.save(); ctx.beginPath(); ctx.rect(-w / 2, -h / 2, w, h); ctx.clip();
        draw(f.w * k, f.h * k); ctx.restore();
      }

      // A keychain that is printed on a 2x6 of its own: a white 2x6 with the keychain at its real size in the middle.
      function keyOnStrip(src) {
        var c = document.createElement('canvas'), k = keySize(), px = src.height / 152.4 * 2; c.width = Math.round(50.8 * px); c.height = Math.round(152.4 * px);
        var x = c.getContext('2d'), w = k.w * px, h = k.h * px; x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.imageSmoothingQuality = 'high';
        x.translate(c.width / 2, c.height / 2); drawKeySurround(x, w, h, px, keyEdgeColour(src));
        drawKeyPiece(x, { w: src.width, h: src.height }, w, h, function (dw, dh) { x.drawImage(src, -dw / 2, -dh / 2, dw, dh); });
        pbReleaseCanvas(src); return c;
      }

      // ---- Setup: the "Strips on this sheet" box, and the keychain size ----
      function keySizeChanged() {
        document.querySelectorAll('[data-key-size]').forEach(renderKeySize);
        framesChanged({ layout: currentLayout, keepGrid: true, skipTouch: true });
        if (typeof refreshKeychainCountUI === 'function') refreshKeychainCountUI();
        if (typeof refreshPrintUI === 'function') refreshPrintUI();
        if (typeof schedulePrintThumb === 'function') schedulePrintThumb();
        scheduleSetupSave();
      }
      function renderKeySize(box) {
        var k = keySize(), known = KEY_SIZE_CHOICES.filter(function (c) { return c.w === k.w && c.h === k.h; })[0], own = !known || box.dataset.own === '1';
        box.innerHTML = '<label class="key-size-lbl">Keychain size <select class="mini-select" data-ks-pick aria-label="Keychain size">'
          + KEY_SIZE_CHOICES.map(function (c) { return '<option value="' + c.id + '"' + (!own && known === c ? ' selected' : '') + '>' + c.t + '</option>'; }).join('')
          + '<option value="own"' + (own ? ' selected' : '') + '>Your own size\u2026</option></select></label>'
          + (own ? '<span class="key-size-own"><input type="number" data-ks="w" min="1.2" max="4.5" step="0.05" value="' + Math.round(k.w * 10) / 100 + '" aria-label="Keychain width in cm"> \u00d7 '
            + '<input type="number" data-ks="h" min="3.5" max="14" step="0.05" value="' + Math.round(k.h * 10) / 100 + '" aria-label="Keychain height in cm"> cm</span>' : '')
          + '<p class="panel-hint">Measure the <b>inside</b> of the acrylic, where the picture goes. Print one and try it before the event.</p>';
        box.querySelector('[data-ks-pick]').addEventListener('change', function () {
          var c = KEY_SIZE_CHOICES.filter(function (o) { return o.id === this.value; }, this)[0];
          if (!c) { box.dataset.own = '1'; renderKeySize(box); return; }
          delete box.dataset.own; keySizeMm = cleanKeySize(c); keySizeChanged();
        });
        box.querySelectorAll('[data-ks]').forEach(function (inp) {
          inp.addEventListener('change', function () {
            var w = Number(box.querySelector('[data-ks="w"]').value) * 10, h = Number(box.querySelector('[data-ks="h"]').value) * 10, next = cleanKeySize({ w: w, h: h });
            if (!next && !(Math.round(w) === 25 && Math.round(h) === 75)) { showToast('Keychain size: 1.2 to 4.5 cm wide, 3.5 to 14 cm high.', 4000); renderKeySize(box); return; }
            keySizeMm = next; keySizeChanged();
          });
        });
      }
      function sheetItemPlace(it, all) {
        var side = it.cx < 0.42 ? 'left' : it.cx > 0.58 ? 'right' : 'middle';
        var mates = all.filter(function (o) { return o !== it && Math.abs(o.cx - it.cx) < 0.12; });
        return side + (mates.length ? (mates.every(function (o) { return o.cy > it.cy; }) ? ', top' : mates.every(function (o) { return o.cy < it.cy; }) ? ', bottom' : ', centre') : '');
      }
      function refreshStripBox() {
        var box = document.getElementById('sheetStripBox'); if (!box) return;
        var on = currentLayout === 'framesheet', live = on ? liveSheetItems() : [], strips = on ? sheetStripItems() : [];
        var halves = on ? sheetHalvesOf(sheet, sheetSize) : null;
        box.style.display = strips.length ? '' : 'none';
        if (!strips.length) return;
        var cutRow = document.getElementById('sheetCutRow'), cutChk = document.getElementById('sheetCutChk'), sep = document.getElementById('sheetSepRow');
        cutRow.style.display = halves ? '' : 'none'; cutChk.checked = !!sheet.cut;
        sep.style.display = halves ? '' : 'none';
        sep.querySelectorAll('[data-sep]').forEach(function (b) { var a = (b.dataset.sep === '1') === !!sheet.sep; b.classList.toggle('active', a); b.setAttribute('aria-pressed', a ? 'true' : 'false'); });
        var list = document.getElementById('sheetKeyList'); list.innerHTML = '';
        strips.forEach(function (it) {
          var f = sheetPieceById(it.f), l = document.createElement('label'), c = document.createElement('input'); l.className = 'toggle-row';
          c.type = 'checkbox'; c.checked = itemIsKey(it);
          c.addEventListener('change', function () { setItemKey(it, c.checked); });
          l.append(c, document.createTextNode(' ' + (f.name || 'Frame') + (strips.length > 1 ? ' (' + sheetItemPlace(it, live) + ')' : '')));
          list.appendChild(l);
        });
        var keys = sheetKeyItems().length, ks = document.getElementById('sheetKeySize');
        ks.style.display = keys ? '' : 'none';
        var hint = document.getElementById('sheetStripHint'), n = sheetShots(), msg = '';
        if (halves && sheet.cut && sheet.keychain) msg = 'Not cut in two while \u201cKeychains only\u201d is on.';
        else if (halves && sheet.cut) msg = 'Prints as one 4\u00d76 on your strip printer, which cuts it down the middle. A printer that does not cut gets a dotted line to cut by hand.';
        else if (sheet.cut) msg = 'To cut in two, use a portrait 4\u00d76 sheet with every piece left or right of the middle.';
        if (halves) msg += (msg ? ' ' : '') + 'Guests take ' + n + ' photo' + (n === 1 ? '' : 's') + '.';
        if (keys) msg += ' Cut the keychain' + (keys === 1 ? '' : 's') + ' by hand along the corner marks.';
        hint.textContent = msg.trim(); hint.style.display = msg ? '' : 'none';
      }
      // Strips that stand in their half of the sheet fill it when it is cut in two, and get their small white edge back when it is not.
      function fillStripHalves() {
        liveSheetItems().forEach(function (it) {
          var f = sheetPieceById(it.f), side = Math.abs(it.cx - 0.25) < 0.03 ? 0 : Math.abs(it.cx - 0.75) < 0.03 ? 0.5 : -1;
          if (side < 0 || it.r || it.s < 0.44 || itemIsKey(it) || !isStripPiece(f)) return;
          var b = fitItem(f, 0, [side, 0, 0.5, 1]); it.cx = b.cx; it.cy = b.cy; it.s = b.s;
        });
      }
      function setItemKey(it, on) {
        var f = sheetPieceById(it.f), byTemplate = !!(f && !f.isReady && f.size === 'key');
        if (on === byTemplate) delete it.k; else it.k = on ? 1 : 0;
        if (!on && it.s * sheetPaper().w < keySize().w * 1.3) it.s = Math.min(0.5, 50.8 / sheetPaper().w);      // back to a normal strip, not a tiny one
        if (!on) fillStripHalves();
        framesChanged({ layout: 'framesheet' });
        if (typeof refreshPrintUI === 'function') refreshPrintUI();
      }
      (function () {
        document.querySelectorAll('[data-key-size]').forEach(renderKeySize);
        var cut = document.getElementById('sheetCutChk'), sep = document.getElementById('sheetSepRow'), key = document.getElementById('sheetItemKey');
        if (cut) cut.addEventListener('change', function () { if (cut.checked) sheet.cut = true; else delete sheet.cut; fillStripHalves(); framesChanged({ layout: 'framesheet' }); if (typeof refreshPrintUI === 'function') refreshPrintUI(); });
        if (sep) sep.addEventListener('click', function (e) {
          var b = e.target.closest('[data-sep]'); if (!b) return;
          if (b.dataset.sep === '1') sheet.sep = true; else delete sheet.sep;
          framesChanged({ layout: 'framesheet' });
        });
        if (key) key.addEventListener('click', function () { var it = sheet.items[selItem]; if (it) setItemKey(it, !itemIsKey(it)); });
      })();
