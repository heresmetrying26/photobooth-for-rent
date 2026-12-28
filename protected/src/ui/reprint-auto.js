      // ---- Reprint on the printer the photo was made for (laptop app, 2026-12-27) ----
      // Client report (two HiTi: a whole-4R one and a "Secondary" set to 6x4-Split): reprints from the phone all went to one printer, so a 4R
      // came out cut in half. The phone sent only the photo and the copies, and the booth used the printer of the template that was open on the
      // booth at that moment. Now each session's paper and printer are remembered with its file name, and a reprint uses those. A photo with
      // nothing remembered (made before this version, or on another laptop) is judged by its shape: a narrow strip goes to the strips printer,
      // anything else to the whole-page printer. A 4x6 sheet of two strips looks like a 4R, so for an old one the operator may have to choose.
      // k = 1: two strips on one sheet, which a printer that can cuts in two. Also kept, only to be read on the phone: the template's name (t), the filter (f, '' = none), and how many copies the session printed and
      // when (c, at).
      var RP_INFO_KEY = 'pb_reprint_info', RP_INFO_MAX = 600, RP_INFO_EVENTS = 4;
      var rpSessions = [];       // the last sessions' files: { n: session number, file, ev: event }. Several: on a slow printer the next guest is saved before this print is out
      function rpSessionFile(n, file) { rpSessions = rpSessions.filter(function (x) { return x.n !== n; }).slice(-19); rpSessions.push({ n: n, file: file, ev: rpInfoEvent() }); }
      function rpInfoAll() {
        try { var o = JSON.parse(localStorage.getItem(RP_INFO_KEY) || '{}'); return o && typeof o === 'object' && !Array.isArray(o) ? o : {}; } catch (e) { return {}; }
      }
      function rpInfoEvent() { try { return rawFolderKey() || 'default'; } catch (e) { return 'default'; } }
      function rpInfoPut(file, size, printer, more) {
        if (!DESKTOP || !file || !size) return;
        try {
          var all = rpInfoAll(), ev = rpInfoEvent(), m = all[ev] || {}, was = m[file];
          var rec = Object.assign({}, was || {}, { s: size, p: printer || '' }, more || {});
          if (was && JSON.stringify(was) === JSON.stringify(rec)) return;
          delete all[ev]; delete m[file];      // put back last: the oldest are the first to go
          m[file] = rec;
          var ks = Object.keys(m); if (ks.length > RP_INFO_MAX) ks.slice(0, ks.length - RP_INFO_MAX).forEach(function (k) { delete m[k]; });
          all[ev] = m;
          var es = Object.keys(all); if (es.length > RP_INFO_EVENTS) es.slice(0, es.length - RP_INFO_EVENTS).forEach(function (k) { delete all[k]; });
          localStorage.setItem(RP_INFO_KEY, JSON.stringify(all));
          reprintSyncExternalConfig(false);      // the phone page shows it
        } catch (e) { }
      }
      function rpInfoGet(file) { var m = rpInfoAll()[rpInfoEvent()]; return (m && file && m[file]) || null; }
      function rpInfoRecent(n) {
        var m = rpInfoAll()[rpInfoEvent()] || {}, out = {};
        Object.keys(m).slice(-n).forEach(function (k) { out[k] = m[k]; });
        return out;
      }
      // The paper and printer a session print goes to right now. Asked at the start of a save, before the guest can tap Done.
      function rpLiveTarget() {
        try {
          if (!DESKTOP || !printSize) return null;
          return { s: printSize, p: forcedPrinterName() || printerFor(printSize) || '', k: isDoubleStripDesign() ? 1 : 0, kc: currentLayout !== 'framesheet' && keychainMode(printSize) ? keychainFrames().length : 0 };
        } catch (e) { return null; }
      }
      function rpLiveLook(layoutKey) {
        var o = {};
        try {
          var f = layoutKey === 'myframe' ? activeFrame() : null;
          o.t = String((f && f.name) || (layoutDef(layoutKey) || {}).name || '').slice(0, 40);
        } catch (e) { }
        try {
          var look = (filterKey && filterKey !== 'none') ? String(filterLabel(filterKey) || '') : '';
          o.f = (look + (softSkin ? (look ? ' + soft skin' : 'Soft skin') : '')).slice(0, 40);
        } catch (e) { }
        return o;
      }
      function rpNotePrinted(sess, size, printer, copies) {
        var s = rpSessions.filter(function (x) { return x.n === sess; })[0];
        if (!s || s.ev !== rpInfoEvent()) return;
        var was = rpInfoGet(s.file) || {};
        rpInfoPut(s.file, size, printer, { c: (Number(was.c) || 0) + (Number(copies) || 1), at: Date.now() });
      }
      // The phone asks how the printers are doing: { p: name, w: prints waiting (-1 = not known), e: what is wrong }.
      async function rpPhonePrinters(also) {
        var have = (helper && helper.ok && Array.isArray(helper.printers)) ? helper.printers : null, names = [];
        [String(also || '')].concat(Object.keys(printerMap || {}).map(function (k) { return printerMap[k]; }), lapQueueNames()).forEach(function (n) {
          if (n && names.indexOf(n) < 0 && names.length < 6) names.push(n);
        });
        if (!have) return { ok: true, printers: names.map(function (n) { return { p: n, w: -1, e: '' }; }) };
        try { await lapQueueRefresh(names.filter(function (n) { return have.indexOf(n) >= 0; }), 4000); } catch (e) { }
        return {
          ok: true, printers: names.map(function (n) {
            if (have.indexOf(n) < 0) return { p: n, w: -1, e: 'Not found on the laptop' };
            var q = lapQ[n], fresh = q && Date.now() - q.at < 30000;
            return { p: n, w: fresh ? q.waiting : -1, e: fresh ? String(q.error || (q.state === 'offline' ? 'Offline' : '')) : '' };
          })
        };
      }
      function rpIsStripShape(w, h) { return !!(w > 0 && h > 0 && Math.min(w, h) / Math.max(w, h) < 0.45); }
      // The whole-page or the strips printer for a paper size, whatever template is open on the booth.
      function rpPrinterFor(size, strip) {
        if (!size) return '';
        return (strip && printerMap['strip:' + size]) || wholePrinterFor(size) || '';
      }
      function rpGuess(strip, receipt) {
        var sizes = printSettings() || [], has = function (k) { return sizes.indexOf(k) >= 0; }, size = '';
        if (receipt) size = sizes.filter(function (k) { return isReceiptPaper(k); })[0] || '';
        if (!size && strip) size = (has('4x6') && printerMap['strip:4x6']) ? '4x6' : (has('2x6') && printerMap['2x6']) ? '2x6' : '';
        if (!size) size = has('4x6') ? '4x6' : (sizes.filter(function (k) { var p = paperFor(k); return p && !p.receipt && (strip || p.w / p.h >= 0.45); })[0] || sizes[0] || '');
        return size ? { s: size, p: rpPrinterFor(size, strip) } : null;
      }
      // { size, printer: 'helper:<name>' or '' } for one saved photo, or null when this device does not print through the laptop's own printers.
      function rpResolve(name, w, h, current) {
        if (!DESKTOP || lanStationActive()) return null;
        var info = current ? rpInfoGet(name) : null, sizes = printSettings() || [];
        var t = (info && sizes.indexOf(info.s) >= 0) ? info : ((w > 0 && h > 0) ? rpGuess(rpIsStripShape(w, h), /_receipt/i.test(String(name || ''))) : null);
        if (!t) return null;
        var p = t.p || '';
        if (p && helper && helper.ok && Array.isArray(helper.printers) && helper.printers.indexOf(p) < 0) p = '';      // no longer on this laptop
        return { size: t.s, printer: p ? 'helper:' + p : '', cut: !!t.k, key: t.kc ? { n: t.kc, w: t.kw, h: t.kh } : null };
      }
      // Fills in what a print-now job left open (the phone's "Automatic"). A size or printer the operator chose is kept.
      function rpFillOpts(opts, name, w, h, current) {
        var o = Object.assign({}, opts || {});
        var r = rpResolve(name, w, h, current);
        if (r && r.cut && (!o.size || o.size === r.size)) o.cut = true;      // two strips on one sheet: cut again when the printer can
        if (r && r.key && (!o.size || o.size === r.size)) o.key = r.key;      // printed as keychains: at that size again
        if (o.size && o.printer) return o;
        if (!r) return opts || null;
        if (!o.size) o.size = r.size;
        if (!o.printer) {
          if (o.size === r.size && r.printer) o.printer = r.printer;
          else { var p = rpPrinterFor(o.size, rpIsStripShape(w, h)); if (p) o.printer = 'helper:' + p; }
        }
        return o;
      }
      // The Reprint window on the laptop starts on the same choice (until the operator picks another paper or printer).
      function rpAutoPick() {
        if (!RG.cfg || RG.busy || RG.userPickedPrinter || RG.userPickedSize) return;
        var item = RG.view[RG.cur], im = rgEl('rpImg'); if (!item) return;
        var r = rpResolve(item.name, im.naturalWidth, im.naturalHeight, rgIsCurrentEvent(item)); if (!r) return;
        if ((RG.cfg.sizes || []).some(function (s) { return s.key === r.size; })) rgEl('rpSize').value = r.size;
        if (r.printer && (RG.cfg.printers || []).some(function (p) { return p.id === r.printer; })) rgEl('rpPrinter').value = r.printer;
      }

      // ---- The guest's QR on the owner's phone (Reprint from your phone) ----
      // Answers the phone page: the same link the session's result screen showed. "Only their own" stays private: no link, no gallery.
      async function rpPhoneQrAnswer(name) {
        if (!rpPhoneOn() || !rpPhoneSlug) return { ok: false, error: 'Reprint from phone is turned off on the booth.' };
        var url = null;
        try { url = await rgGuestQrUrl({ kind: 'desktop', slug: rpPhoneSlug, name: name, current: true }); } catch (e) { url = null; }
        if (!url) {
          return { ok: false, error: !DESKTOP_ONLINE && !lanBaseNow() ? 'The laptop is not on a Wi-Fi yet, so there is no QR. Turn on the booth Wi-Fi first.'
            : gvPrivate() ? 'This session\u2019s private link isn\u2019t saved on this laptop.' : 'No link for this photo yet. It may still be uploading. Try again in a moment.' };
        }
        var w = null;
        try { w = (!DESKTOP_ONLINE && LOCALSHARE) ? JSON.parse(localStorage.getItem(WIFI_KEY) || 'null') : null; } catch (e) { w = null; }
        return { ok: true, url: url, session: gvFileNum(name), wifi: w && w.ssid ? String(w.ssid) : '' };
      }
