      // ---- Sharpen before printing (Print settings, per printer): Off / Low / Medium / High ----
      // Asked for 2026-12-31: a sharpening that always shows on paper, like the one in DSLRBooth. The older "Print sharpness" (Soft / Normal /
      // Extra) only scales what each printer gets by itself: nothing at all on most inkjets at Normal, and its one-pixel filter hardly shows
      // on a 600 or 720 dpi page. This one is separate and Off by default, so no client's prints change until they turn it on. When it is
      // on it REPLACES the automatic sharpening of the page (never both), on every photo printer, live prints, reprints and the desk alike.
      //   - Same look on paper at every page resolution: the filter is about 0.25 mm wide (r), and the amount is worked out so that fine
      //     detail (PB_SHARP_LPMM line pairs per mm: eyelashes, hair, small lettering) gains the same `gain` at 300, 360, 600 or 720 dpi.
      //   - Brightness only, so no coloured edges. Grain fainter than `core` is left alone. `max` keeps lettering from getting an outline.
      //   - The page is done in bands, so a big sheet (A3, 8x32) or a tablet needs no second full-size copy in memory.
      // `var` and functions only: called from code that runs earlier in the page.
      var PB_SHARP_LPMM = 2.5;
      var PB_SHARP_LEVELS = { low: { gain: 0.25, core: 1.5, max: 20 }, medium: { gain: 0.45, core: 2, max: 28 }, high: { gain: 0.75, core: 2.5, max: 38 } };
      function cleanSharpLevel(v) { return v === 'low' || v === 'medium' || v === 'high' ? v : 'off'; }
      // The numbers for one page: { r: pixels looked at on each side, amt, core, max }, or null when it is off.
      function pbSharpSpec(level, dpi) {
        var L = PB_SHARP_LEVELS[cleanSharpLevel(level)]; if (!L) return null;
        dpi = Math.max(150, Math.min(1200, Number(dpi) || 300));
        var r = Math.max(1, Math.min(7, Math.round((0.25 / 25.4 * dpi - 1) / 2))), n = 2 * r + 1;
        var a = Math.PI * PB_SHARP_LPMM * 25.4 / dpi, kept = Math.sin(n * a) / (n * Math.sin(a));      // how much of that detail the blur keeps
        return { r: r, amt: L.gain / (1 - kept), core: L.core, max: L.max };
      }
      // RGBA bytes in place. The outermost s.r pixels are left as they are (their neighbours are missing).
      function pbSharpenRows(d, w, h, s) {
        var r = s.r, n = 2 * r + 1, area = n * n, core = s.core, max = s.max, amt = s.amt;
        if (w < n || h < n) return;
        var N = w * h, Y = new Uint8Array(N), H = new Uint16Array(N), col = new Uint16Array(w), i, o, x, y, k, t, a, b;
        for (i = 0, o = 0; i < N; i++, o += 4) Y[i] = (77 * d[o] + 150 * d[o + 1] + 29 * d[o + 2] + 128) >> 8;
        for (y = 0; y < h; y++) {                                  // sums across
          t = y * w; k = 0;
          for (x = 0; x < n; x++) k += Y[t + x];
          H[t + r] = k;
          for (x = r + 1; x < w - r; x++) { k += Y[t + x + r] - Y[t + x - r - 1]; H[t + x] = k; }
        }
        for (y = 0; y < n; y++) for (x = 0, t = y * w; x < w; x++) col[x] += H[t + x];
        for (y = r; y < h - r; y++) {                              // sums down, one running sum per column
          t = y * w;
          for (x = r; x < w - r; x++) {
            k = Y[t + x] - col[x] / area;
            if (k > core) k -= core; else if (k < -core) k += core; else continue;
            k *= amt;
            if (k > max) k = max; else if (k < -max) k = -max;
            o = (t + x) * 4;
            d[o] += k; d[o + 1] += k; d[o + 2] += k;               // Uint8ClampedArray clamps + rounds
          }
          if (y + r + 1 < h) for (x = r, a = (y + r + 1) * w, b = (y - r) * w; x < w - r; x++) col[x] += H[a + x] - H[b + x];
        }
      }
      // A whole canvas, band by band: the same pixels as pbSharpenRows on the full page.
      function pbSharpenCanvas(c, s, band) {
        var w = c.width, h = c.height, r = s.r, ctx = c.getContext('2d', { willReadFrequently: true }), kept = null;
        band = Math.max(4 * r + 2, band || 480);
        for (var y0 = 0; y0 < h; y0 += band) {
          var y1 = Math.min(h, y0 + band), top = Math.max(0, y0 - r), bot = Math.min(h, y1 + r);
          var id = ctx.getImageData(0, top, w, bot - top), d = id.data;
          if (kept) d.set(kept, 0);                                // the rows above, as they were before the last band was sharpened
          kept = y1 < h ? d.slice((y1 - r - top) * w * 4, (y1 - top) * w * 4) : null;
          pbSharpenRows(d, w, bot - top, s);
          ctx.putImageData(id, 0, top, 0, y0 - top, w, y1 - y0);
        }
      }
      // Dots per inch of a page: noted when it was built, else from its size and the paper in use.
      function pbPageDpiOf(c) {
        if (c && c._pbDpi > 0) return c._pbDpi;
        try {
          var p = paperFor(printSize), v = Math.max(c.width, c.height) / Math.max(p.w, p.h) * 25.4;
          if (v > 0) return v;
        } catch (e) { }
        return 300;
      }
      function pbSharpLevelNow() {
        try {
          if (!printPrefs || !printSize || isReceiptPaper(printSize) || isInstaxPrinter(activePrintTargetName(printSize))) return 'off';
          return cleanSharpLevel(printPrefs.sharpLevel);
        } catch (e) { return 'off'; }
      }
      // Called by printAdjust before the automatic sharpening. Marks the page as sharpened, so the automatic one then leaves it alone.
      function pbSharpenBeforePrint(c) {
        if (!c || !c.width || !c.height || c._pbSharp || c._pbToneDone) return false;
        var s = pbSharpSpec(pbSharpLevelNow(), pbPageDpiOf(c)); if (!s) return false;
        pbSharpenCanvas(c, s);
        c._pbSharp = true;
        return true;
      }
      function sharpLevelHint(v) { return {
        off: 'Off: photos print as they do now. Prints look softer than the screen? Try Medium.',
        low: 'A little crisper. Good for close-up faces.',
        medium: 'Clearly crisper hair, eyes and lettering. A good start for Epson and Canon ink printers.',
        high: 'Strongest. For soft prints or a soft webcam. Skin and grain in dark photos can look rough, so print a test first.'
      }[cleanSharpLevel(v)] + (cleanSharpLevel(v) === 'off' ? '' : ' Used instead of Print sharpness. Guests\u2019 digital photos do not change.'); }
      // "Print all 4 on one sheet": the same photo Off (as this printer prints now), Low, Medium and High, on a page of the same resolution
      // as a real print, because the sharpening depends on it.
      var SHARP_TEST = [['off', 'Off'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High']];
      function sharpTestSheet(paper, src, pname) {
        var win = pname && typeof winL8050DpiFor === 'function' ? winL8050DpiFor(paper, pname) : 0;
        var dpi = win || canonDpiFor(paper) || l8050DpiFor(paper) || l3210DpiFor(paper) || PRINT_DPI;
        var c = document.createElement('canvas');
        c.width = Math.round(paper.w / 25.4 * dpi); c.height = Math.round(paper.h / 25.4 * dpi);
        // DNP, HiTi, Citizen... on the laptop: the driver's own sheet pixels, as a real print, so Windows does not resize (soften) it.
        var px = pname && dpi === PRINT_DPI ? dyeSubSheetPx(pname, printSize, paper, false, c.width, c.height) : null;
        if (px) { c.width = px.w; c.height = px.h; }
        c._pbDpi = dpi; c._pbWinL8050 = !!win; c._pbEdgeDone = true;
        var g = c.getContext('2d', { willReadFrequently: true });
        g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
        g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
        var ratio = c.width / c.height, cols = ratio < 0.5 ? 1 : ratio > 2 ? 4 : 2, rows = 4 / cols;
        var pad = Math.round(Math.min(c.width, c.height) * 0.03), lab = Math.round(Math.min(c.width, c.height) * 0.05);
        var w = Math.floor((c.width - pad * (cols + 1)) / cols), h = Math.floor((c.height - pad * (rows + 1)) / rows - lab);
        var sw = src.width, sh = src.height, sc = Math.max(w / sw, h / sh), dw = w / sc, dh = h / sc;      // fills the patch, centred
        // Shrunk in halves like a real photo box: one big step skips pixels and would look sharper, and rougher, than a real print.
        var cur = src, cx = (sw - dw) / 2, cy = (sh - dh) / 2, cw = dw, ch = dh, tmp = [];
        while (cw > w * 2 && ch > h * 2) {
          var t = document.createElement('canvas'); t.width = Math.ceil(cw / 2); t.height = Math.ceil(ch / 2);
          var tg = t.getContext('2d'); tg.imageSmoothingEnabled = true; tg.imageSmoothingQuality = 'high';
          tg.drawImage(cur, cx, cy, cw, ch, 0, 0, t.width, t.height);
          tmp.push(t); cur = t; cx = 0; cy = 0; cw = t.width; ch = t.height;
        }
        var at = SHARP_TEST.map(function (s, i) { return { x: pad + (i % cols) * (w + pad), y: pad + Math.floor(i / cols) * (h + lab + pad) }; });
        at.forEach(function (p) { g.drawImage(cur, cx, cy, cw, ch, p.x, p.y, w, h); });
        tmp.forEach(function (t) { t.width = t.height = 0; });
        var plain = g.getImageData(at[0].x, at[0].y, w, h);
        // Off first, on the whole page: what this printer gets by itself. Then the other three over it, from the untouched photo.
        try { camQPrintSharpen(c); } catch (e) { }
        try { pbPrintOutputSharpen(c); } catch (e) { }
        SHARP_TEST.forEach(function (s, i) {
          if (!i) return;
          var id = new ImageData(new Uint8ClampedArray(plain.data), w, h);
          pbSharpenRows(id.data, w, h, pbSharpSpec(s[0], dpi));
          g.putImageData(id, at[i].x, at[i].y);
        });
        c._pbSharp = true;
        printAdjust(c);                                            // the printer's colours, as on a real print
        g.fillStyle = '#111'; g.textBaseline = 'middle'; g.textAlign = 'left';
        g.font = '700 ' + Math.round(lab * 0.7) + 'px sans-serif';
        SHARP_TEST.forEach(function (s, i) { g.fillText(s[1] + (i ? '' : ' (as now)'), at[i].x, at[i].y + h + lab * 0.55, w); });
        return c;
      }
      var sharpTesting = false;
      async function runSharpTest() {
        var note = document.getElementById('sharpLevelHint'), btn = document.getElementById('btnSharpTest'), cv = null;
        var say = function (t) { if (note) note.textContent = t; };
        if (sharpTesting) return;
        if (!printSize) { say('Choose a paper size first.'); return; }
        var paper = paperFor(printSize);
        if (!paper || isReceiptPaper(printSize)) { say('This test is for photo paper.'); return; }
        var src = colorTestPhoto();
        if (!src) { say('Take one photo first, with a face in it. Then tap this again.'); return; }
        sharpTesting = true; if (btn) btn.disabled = true;
        try {
          var pname = p1OtherKey() || printerFor(printSize), wp = null, ok = false, viaHelper = !!(helperOn && pname);
          if (!viaHelper) {
            wp = wifiForSize(printSize);
            if (!wp || wp.dialog || !wifiNetAvailable()) { say('Connect the photo printer first (Printer settings).'); return; }
          }
          cv = viaHelper ? withPrinterContext(pname, printSize, function () { return sharpTestSheet(paper, src, pname); }) : sharpTestSheet(paper, src, '');
          say('Sending the test sheet\u2026');
          if (viaHelper) ok = await printViaHelper([cv], paper, pname, { sizeKey: printSize, twoUp: false });
          else { await printViaWifi([cv], paper, wp, wifiOpts(wp)); ok = true; }
          say(ok ? 'Sent. Look at the eyes and hair on paper, then tap the one you like best above.' : 'The printer did not take the test sheet. Check the printer and try again.');
        } catch (e) { say('The test sheet failed: ' + ((e && e.message) || e)); }
        finally {
          try { pbReleaseCanvas(cv); } catch (e) { }
          sharpTesting = false; if (btn) btn.disabled = false;
        }
      }
