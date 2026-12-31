      // ---- Epson L8050 on the Windows laptop app: the 600 dpi page is finished on a second processor core ----
      // Sharpening, colour and PNG for a 2400 x 3600 page took 1.4 s of the screen's own time on a slow laptop (measured in Chrome slowed
      // down 3x, 2026-12-25): the next guest's countdown stood still while a photo was printed or reprinted. A real print now only
      // draws the page here; printViaHelper hands the pixels to this worker and gets the finished PNG back. Same functions, same order,
      // same picture. The preview and every other printer are done on the spot as before, and so is this page if the worker can't run.
      // `var` and functions only: called from code that runs earlier in the page.
      var pbLaterOn = 0;
      // Runs build() with the sharpening and colour of a Windows L8050 page left for the worker. Only for pages that go to printViaHelper.
      function pbPagesForHelper(build) {
        var ok = false;
        try { ok = !!(DESKTOP && LAPTOP_PRINT && helperOn && !useStation() && !lanStationActive() && pbPageWorker()); } catch (e) { }
        if (!ok) return build();
        pbLaterOn++;
        try { return build(); } finally { pbLaterOn--; }
      }
      // Called by printAdjust: true when this page's sharpening and colour are noted for later. The settings are copied now, because the
      // printer's profile is only in force while its page is built (withPrinterContext).
      function pbLeaveForLater(c) {
        if (!pbLaterOn || !c || !c._pbWinL8050 || c._pbToneDone || c._pbSharp) return false;
        if (hasColorAdj() && pbAdjEngine(colorAdj) !== 'natural') return false;      // the old colour formula stays on the spot
        c._pbSharp = true;
        c._pbLater = { sharp: printSharpAmount(PRINT600_AMT), spec: pbSharpSpec(pbSharpLevelNow(), pbPageDpiOf(c)), adj: hasColorAdj() ? Object.assign({}, colorAdj) : null };
        return true;
      }
      // The same work here and now (the worker failed, or the page goes somewhere else after all).
      function pbFinishPageNow(c) {
        var p = c && c._pbLater; if (!p) return c;
        c._pbLater = null;
        var ctx = c.getContext('2d'), id = ctx.getImageData(0, 0, c.width, c.height);
        if (p.spec) pbSharpenRows(id.data, c.width, c.height, p.spec);          // "Sharpen before printing" (print-sharpen.js) instead of the automatic one
        else if (p.sharp > 0) pbSharpenPage600(id.data, c.width, c.height, p.sharp);
        if (p.adj) pbNaturalColour(id.data, p.adj);
        ctx.putImageData(id, 0, 0);
        return c;
      }
      var pbPageW = null, pbPageSeq = 0;
      function pbPageWorker() {
        if (pbPageW !== null) return pbPageW;
        try {
          if (typeof Worker !== 'function' || typeof OffscreenCanvas !== 'function' || !OffscreenCanvas.prototype.convertToBlob) return (pbPageW = false);
          var src = 'var PRINT600_CORE = ' + PRINT600_CORE + ', PRINT600_MAX = ' + PRINT600_MAX + ';\n' + pbSharpenPage600.toString() + '\n' + pbSharpenRows.toString() + '\n' + pbNaturalFactory.toString() + '\npbNaturalFactory(self);\n' +
            'onmessage = function (e) { var m = e.data, bad = function (x) { postMessage({ id: m.id, err: String((x && x.message) || x) }); }; try {' +
            ' var d = new Uint8ClampedArray(m.buf); if (m.spec) pbSharpenRows(d, m.w, m.h, m.spec); else if (m.sharp > 0) pbSharpenPage600(d, m.w, m.h, m.sharp); if (m.adj) self.pbNaturalColour(d, m.adj);' +
            ' var o = new OffscreenCanvas(m.w, m.h); o.getContext("2d").putImageData(new ImageData(d, m.w, m.h), 0, 0);' +
            ' o.convertToBlob({ type: "image/png" }).then(function (b) { o.width = o.height = 0; postMessage({ id: m.id, url: new FileReaderSync().readAsDataURL(b) }); }).catch(bad); } catch (x) { bad(x); } };';
          var url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' })), w = new Worker(url);
          w.jobs = new Map();
          w.onmessage = function (e) { var j = w.jobs.get(e.data.id); if (!j) return; w.jobs.delete(e.data.id); j(e.data.url || ''); };
          w.onerror = function () { pbPageWorkerStop(w); };
          return (pbPageW = w);
        } catch (e) { return (pbPageW = false); }
      }
      // It failed once: every page from now on is finished on the spot, as before the worker existed.
      function pbPageWorkerStop(w) {
        pbPageW = false;
        var waiting = Array.from(w.jobs.values()); w.jobs.clear();
        try { w.terminate(); } catch (e) { }
        waiting.forEach(function (j) { j(''); });
      }
      // The finished PNG of a Windows L8050 page as a data URL, or '' when the caller has to encode the page itself (then it is finished).
      async function pbPageUrl(c) {
        var url = '', w = pbPageWorker(), p = c._pbLater || {};
        if (w && c.width && c.height) {
          try {
            var id = ++pbPageSeq, px = c.getContext('2d').getImageData(0, 0, c.width, c.height).data.buffer, timer = 0;
            url = await new Promise(function (done) {
              w.jobs.set(id, done);
              timer = setTimeout(function () { pbPageWorkerStop(w); }, 20000);
              w.postMessage({ id: id, buf: px, w: c.width, h: c.height, sharp: p.sharp || 0, spec: p.spec || null, adj: p.adj || null }, [px]);
            });
            clearTimeout(timer);
          } catch (e) { url = ''; }
          if (!/^data:image\/png;base64,.{100}/.test(url)) url = '';
        }
        if (!url) pbFinishPageNow(c);
        return url;
      }
