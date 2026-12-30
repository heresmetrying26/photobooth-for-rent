      // ---- Payment packages: Strip, 4R photo, Strip + keychain, Keychain only, Receipt (2026-12-30) ----
      // Setup > Session > Payments: one tap adds an option with its label, kind and print size filled in; the renter types the price.
      // A keychain package also gets its template: a collage preset made from the renter's own strip design (nothing open in Setup changes).
      // The option names that template in option.layouts too, so a device on an older version, which does not know the sizes
      // 'stripkey' and 'key', still offers only that template. The size rules themselves are next to layoutPaySize().
      // Pasted into the booth script: functions only, and start-up code may call them before this point.
      // Runs fn when the renter's own layout is in place. While pictures of the guests' choices are drawn (a moment after every change, longer
      // on a slow tablet) the main layout is another one: a package made then would take the wrong strip, and its changes would be undone.
      function payWhenSettled(fn) {
        if (pbLayoutSwapAt && Date.now() - pbLayoutSwapAt < 8000) { setTimeout(function () { payWhenSettled(fn); }, 60); return; }
        fn();
      }
      function payStripPieces() {
        var own = orderedMyFrames().filter(function (f) { return f && isStripFrame(f) && f.size !== '4r'; });
        return { plain: own.filter(function (f) { return f.size !== 'key'; }), key: own.filter(function (f) { return f.size === 'key'; }) };
      }
      // The strip the renter works with now: the open one, else one that guests may pick, else their first uploaded one, else the ready strip.
      function payStripSource() {
        var own = payStripPieces().plain, af = setupLayout === 'myframe' ? activeFrame() : null;
        if (af && own.indexOf(af) >= 0) return af.id;
        if (setupLayout === 'strip' || setupLayout === 'strip4') return 'ready:' + setupLayout;
        var ticked = guestPickOn ? own.filter(function (f) { return chooseIds.indexOf(f.id) >= 0; })[0] : null;
        if (ticked) return ticked.id;
        if (guestPickOn && guestLayoutSet.indexOf('strip') < 0 && guestLayoutSet.indexOf('strip4') >= 0) return 'ready:strip4';
        if (guestPickOn && guestLayoutSet.indexOf('strip') >= 0) return 'ready:strip';
        return own.length ? own[0].id : 'ready:strip';
      }
      // Layouts guests can reach now (the main one and the ticked ones, of every guest design).
      function payOfferedKeys() {
        var out = [], add = function (k) { if (k && out.indexOf(k) < 0 && payLayoutKeyExists(k)) out.push(k); };
        add(mainLayoutKey());
        if (guestPickOn) { chooseIds.forEach(function (id) { add('frame:' + id); }); guestLayoutSet.forEach(add); }
        if (Array.isArray(guestDesigns) && guestDesigns.length >= 2) guestDesigns.forEach(function (sl) {
          if (!sl) return;
          add(sl.layout === 'myframe' ? (sl.activeFrameId ? 'frame:' + sl.activeFrameId : '') : sl.layout);
          if (sl.guestPick) { (sl.guestLayouts || []).forEach(add); (sl.chooseIds || []).forEach(function (id) { add('frame:' + id); }); }
        });
        return out;
      }
      // Templates of a kind ('stripkey' or 'key') that already exist: the renter's own first, then the built-in keychain layouts.
      function payTemplateKeys(kind) {
        return payLayoutChoiceKeys().filter(function (k) { return !/^design:/.test(k) && layoutKeyKind(k) === kind; });
      }
      // The layout a paid print size falls back to when nothing guests may pick has that size ('' = none).
      function payFallbackLayout(size) {
        try {
          if (!size || sessionTier === 'receipt') return '';
          if (size === 'stripkey' || size === 'key') return payTemplateKeys(size)[0] || '';
          var fit = function (k) { return layoutPaySize(k) === size && layoutTier(k) !== 'receipt'; };
          var got = payOfferedKeys().filter(fit)[0];
          if (got) return got;
          if (size === 'strip') { var s = payStripSource(); return isReadySheetId(s) ? s.slice(6) : 'frame:' + s; }
          return orderedMyFrames().map(function (f) { return 'frame:' + f.id; }).filter(fit)[0] || 'grid';
        } catch (e) { return ''; }
      }

      // ---- The strip + keychain template ----
      // A sheet built apart: what is open in Setup is put back as it was.
      function payBuildSheet(patternId, stripId, keyId, keyOnly) {
        var strip = sheetPieceById(stripId), key = sheetPieceById(keyId) || strip, pat = SHEET_PATTERNS.filter(function (p) { return p.id === patternId; })[0];
        if (!strip || !pat) return null;
        var was = sheet, wasSize = sheetSize, out = null;
        try {
          sheetSize = '4x6';
          sheet = { pattern: pat.id, orient: 'portrait', bleed: false, keychain: !!keyOnly, items: [], overlays: [] };
          if (pat.cut) sheet.cut = true;
          sheet.items = pat.cells.map(function (cell) { return fitItem(cell[4] === 'k' ? key : strip, 0, cell); });
          // A template marked Keychain, used as the full strip: this place is a normal strip.
          sheet.items.forEach(function (it, i) { if (!keyOnly && pat.cells[i][4] !== 'k' && itemIsKey(it)) it.k = 0; });
          out = sheetOptsTo({ paper: '4x6', orient: 'portrait', bleed: false, keychain: !!keyOnly, pattern: pat.id, items: sheet.items.map(function (it) { return sheetItemCopy(it); }), overlays: [] }, sheet);
        } finally { sheet = was; sheetSize = wasSize; }
        return out;
      }
      function payForgetThumb(id) {
        [typeof ltCache !== 'undefined' ? ltCache : null, typeof pickThumbs !== 'undefined' ? pickThumbs : null].forEach(function (c) { if (c && c.urls) delete c.urls['sheet:' + id]; });
      }
      function payCollagesChanged(id) {
        payForgetThumb(id); buildSheetPresetUI(); buildLayoutPicker(); refreshGuestLayoutChoices();
      }
      // With one collage it is called 'framesheet' everywhere; from the second on each has its own key. Whatever was set for the first moves along.
      function payNameFirstCollage(key) {
        var swap = function (a) { return (Array.isArray(a) ? a : []).map(function (k) { return k === 'framesheet' ? key : k; }).filter(function (k, i, l) { return l.indexOf(k) === i; }); };
        guestLayoutSet = swap(guestLayoutSet);
        (guestDesigns || []).forEach(function (sl) { if (sl && Array.isArray(sl.guestLayouts)) sl.guestLayouts = swap(sl.guestLayouts); });
        (payCfg.options || []).forEach(function (o) { if (o && Array.isArray(o.layouts)) o.layouts = swap(o.layouts); });
        if (layoutPaperMap && layoutPaperMap.framesheet && !layoutPaperMap[key]) { layoutPaperMap[key] = layoutPaperMap.framesheet; saveLayoutPaperMap(); }
        var pr = layPrinters(); if (pr.framesheet && !pr[key]) { pr[key] = pr.framesheet; layPrintersSave(); }
      }
      function payAddSheet(name, built) {
        if (!built) return '';
        if (!liveSheetItems().length) applyPattern(sheet.pattern);      // the first collage is never an empty card
        ensureDefaultSheetPreset();
        if (sheetPresets.length === 1) payNameFirstCollage('sheet:' + sheetPresets[0].id);
        var base = name, n = 2, id = 'cp_' + Math.random().toString(36).slice(2, 9);
        while (sheetPresets.some(function (p) { return p.name === name; })) { name = base + ' ' + n; n++; }
        sheetPresets.push(Object.assign({ id: id, name: name }, built));
        payCollagesChanged(id);
        return 'sheet:' + id;
      }
      // The template for a keychain package: the renter's own if there is one, else made from their strip design.
      function payMakeTemplate(kind) {
        var strip = payStripSource(), keyFrames = payStripPieces().key, have = payTemplateKeys(kind);
        if (kind === 'stripkey') return have[0] || payAddSheet('Strip + keychain', payBuildSheet('strip-key', strip, keyFrames.length ? keyFrames[0].id : strip));
        var own = have.filter(function (k) { return !LAYOUT_DEFS[k] || k === 'framesheet'; })[0];
        if (own) return own;
        if (isReadySheetId(strip)) return strip === 'ready:strip4' ? 'keychain4' : 'keychain';
        return payAddSheet('Keychain only', payBuildSheet('two-strips', strip, strip, true));
      }

      // ---- Setup: one tap per package ----
      function payFreeLabel(label) {
        var taken = payCfg.options.map(function (o) { return (o.label || '').toLowerCase(); }), out = label, n = 2;
        while (taken.indexOf(out.toLowerCase()) >= 0) { out = label + ' ' + n; n++; }
        return out;
      }
      function payAddPackage(kind) {
        var names = { strip: 'Strip', '4r': '4R photo', stripkey: 'Strip + keychain', key: 'Keychain only', receipt: 'Receipt' };
        if (!names[kind]) return;
        if (!Array.isArray(payCfg.options)) payCfg.options = [];
        var tier = kind === 'receipt' ? 'receipt' : 'photo', layouts = [];
        if (kind === 'stripkey' || kind === 'key') { var tk = payMakeTemplate(kind); if (tk) layouts = [tk]; }
        else if (kind !== 'receipt') {
          // Guests who pay for this must find something of its size: if nothing ticked fits, the package brings a layout with it.
          var fits = payOfferedKeys().some(function (k) { return layoutPaySizePlain(k) === kind && !layoutKeyKind(k) && layoutTier(k) !== 'receipt'; });
          if (!fits) { var fb = payFallbackLayout(kind); if (fb) layouts = [fb]; }
        }
        var opt = { id: 'opt_' + (payCfg.options.length + 1) + '_' + Date.now().toString(36), label: payFreeLabel(names[kind]), placeholder: payTierText(tier), price: tier === 'receipt' ? 50 : 100,
          tier: tier, prints: null, size: tier === 'receipt' ? '' : kind, layouts: layouts, printer: '', pk: true };
        payCfg.options.push(opt);
        payChanged();
        var inp = document.querySelector('#payOptionsList .pay-opt-price[data-idx="' + (payCfg.options.length - 1) + '"]');
        if (inp) { try { inp.scrollIntoView({ block: 'center' }); inp.focus(); inp.select(); } catch (e) { } }
        showToast('“' + opt.label + '” added. Type its price.', 3500);
      }

      // ---- Setup: the template line on a keychain package ----
      function payOptTemplate(opt) {
        var kind = opt.size, own = payOptionLayoutKeys(opt).filter(function (k) { return layoutKeyKind(k) === kind; });
        return own[0] || payTemplateKeys(kind)[0] || '';
      }
      // The preset behind a template, when it is one of the two strip + keychain arrangements (then its strips can be chosen right here).
      function payArrangedPreset(key) {
        var p = /^sheet:/.test(key) ? presetNow(presetById(key.slice(6))) : null;
        return p && (p.pattern === 'strip-key' || p.pattern === 'strip-2key') && p.items.length >= 2 ? p : null;
      }
      function payTemplateParts(p) {
        var k = p.items.filter(itemIsKey)[0], s = p.items.filter(function (it) { return !itemIsKey(it); })[0];
        return { strip: s && s.f || '', key: k && k.f || '', two: p.items.filter(itemIsKey).length > 1 };
      }
      function payPieceOptions(sel, withKey) {
        var own = payStripPieces(), list = own.plain.concat(withKey ? own.key : []).map(function (f) { return { id: f.id, n: pickName('frame:' + f.id) }; })
          .concat(['strip', 'strip4'].map(function (k) { return { id: 'ready:' + k, n: LAYOUT_DEFS[k].name }; }));
        if (sel && !list.some(function (o) { return o.id === sel; })) { var sp = sheetPieceById(sel); if (sp) list.unshift({ id: sel, n: sp.name || pickName('frame:' + sel) }); }
        return list.map(function (o) { return '<option value="' + payEsc(o.id) + '"' + (o.id === sel ? ' selected' : '') + '>' + payEsc(o.n) + '</option>'; }).join('');
      }
      function payKeyTemplateHtml(opt, idx) {
        if (opt.tier === 'receipt' || (opt.size !== 'stripkey' && opt.size !== 'key')) return '';
        var key = payOptTemplate(opt), at = ' data-idx="' + idx + '"';
        if (!key) return '<div class="pay-tpl"><b style="color:#c0392b;">No strip + keychain template yet.</b><div class="pay-tpl-row"><button type="button" class="action-btn" data-pay-tpl="make"' + at + '>Make it from my strip design</button></div></div>';
        var p = payArrangedPreset(key), h = '<div class="pay-tpl">🔑 Template: <b>' + payEsc(payLayoutKeyName(key)) + '</b>';
        if (p) {
          var parts = payTemplateParts(p);
          h += '<div class="pay-tpl-row"><label>Strip <select class="mini-select" data-pay-tpl="strip"' + at + '>' + payPieceOptions(parts.strip, false) + '</select></label>' +
            '<label>Keychain <select class="mini-select" data-pay-tpl="key"' + at + '>' + payPieceOptions(parts.key, true) + '</select></label>' +
            '<label>Keychains per sheet <select class="mini-select" data-pay-tpl="count"' + at + '><option value="1"' + (parts.two ? '' : ' selected') + '>1</option><option value="2"' + (parts.two ? ' selected' : '') + '>2</option></select></label></div>';
        }
        return h + '<div class="pay-tpl-row"><button type="button" class="action-btn" data-pay-tpl="open"' + at + '>Open in Layout</button></div></div>';
      }
      // Another strip, another keychain design, or 1 / 2 keychains: the same arrangement again. Overlays and "different photos on each side" stay.
      function payChangeTemplate(opt, what, value) {
        var key = payOptTemplate(opt), now = payArrangedPreset(key), stored = now && presetById(now.id);
        if (!stored) return;
        var parts = payTemplateParts(now);
        if (what === 'count') parts.two = value === '2'; else parts[what] = value;
        var b = payBuildSheet(parts.two ? 'strip-2key' : 'strip-key', parts.strip, parts.key);
        if (!b) return;
        if (now.sep) b.sep = true;
        b.overlays = cloneFrameOverlays(now.overlays);
        Object.assign(stored, b); if (!b.sep) delete stored.sep;
        if (stored.id === activeSheetPresetId) {      // open in Setup: the sheet on the screen too
          sheet = sheetOptsTo({ pattern: b.pattern, orient: b.orient, bleed: b.bleed, keychain: b.keychain, items: b.items.map(function (it) { return sheetItemCopy(it); }), overlays: cloneFrameOverlays(b.overlays) }, b);
          sheetSize = b.paper; selItem = -1;
          if (currentLayout === 'framesheet') framesChanged({ layout: 'framesheet', skipTouch: true });
        }
        payCollagesChanged(stored.id);
        payChanged();
      }
      function payOpenTemplate(opt) {
        var key = payOptTemplate(opt); if (!key) return;
        if (guestPickOn && setupLayout === 'framesheet') { var m = mainLayoutKey(); if (/^sheet:/.test(m) && guestLayoutSet.indexOf(m) < 0) guestLayoutSet.push(m); }      // the collage that was open stays ticked
        switchTab('setup'); goStep(3);
        if (/^sheet:/.test(key)) loadSheetPreset(key.slice(6)); else if (key === 'framesheet') framesChanged({ layout: 'framesheet', selectOnly: true });
        var card = [].filter.call(document.querySelectorAll('#layoutGrid .layout-btn'), function (b) { return b.dataset.layout === key; })[0];
        if (card) { try { card.scrollIntoView({ block: 'center' }); } catch (e) { } }
      }
      (function () {
        var quick = document.getElementById('payQuickAdd'), list = document.getElementById('payOptionsList');
        if (quick) quick.addEventListener('click', function (e) { var b = e.target.closest('[data-pay-add]'); if (b) payWhenSettled(function () { payAddPackage(b.dataset.payAdd); }); });
        if (!list) return;
        list.addEventListener('click', function (e) {
          var b = e.target.closest('button[data-pay-tpl]'), opt = b && payCfg.options[Number(b.dataset.idx)]; if (!opt) return;
          payWhenSettled(function () {
            if (b.dataset.payTpl === 'open') { payOpenTemplate(opt); return; }
            var k = payMakeTemplate(opt.size); if (!k) return;
            opt.layouts = [k]; payChanged();
          });
        });
        list.addEventListener('change', function (e) {
          var s = e.target.closest('select[data-pay-tpl]'), opt = s && payCfg.options[Number(s.dataset.idx)];
          if (opt) payWhenSettled(function () { payChangeTemplate(opt, s.dataset.payTpl, s.value); });
        });
      })();
