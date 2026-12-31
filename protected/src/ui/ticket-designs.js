      // =====================================================================
      // "Tickets & Retro" ready designs: movie ticket, airmail, barcode ticket, event stub, big type, music player,
      // newspaper strips, candy stripe Christmas and the New Year set.
      // A design is one entry of TK_STYLES; the ready design (ui/occasion-designs.js) carries its id in `art` (tk-...), so it is
      // saved, synced and restored like any other design, and works on every strip, 4R sheet and landscape layout.
      // Drawn in code, no pictures: nothing extra to download, sharp at any print size. All original drawings and words.
      // Sizes are in "u": 600 u is the width of a strip. m = side margin, t = room above the photos, b = room below, g = gap.
      // The renter's event name, small line, colours, fonts and date are used; every other word can be changed (Edit text).
      // This file is pasted into the booth script (scripts/assemble-booth.mjs): top-level names are var / function only.
      // =====================================================================
      var TK_THIN = /Great Vibes|Alex Brush|Parisienne|Sacramento|Allura|Italianno|Petit Formal|Marck Script|Pacifico|Satisfy|Lobster|Cookie|Bebas|Abril/;
      var TK_SANS = "'Montserrat', 'Inter', sans-serif", TK_SERIF = "'Playfair Display', Georgia, serif", TK_CAPS = "'Cinzel', 'Playfair Display', serif",
        TK_MONO = "'Courier New', monospace", TK_COND = "'Bebas Neue', Impact, sans-serif", TK_SCRIPT = "'Great Vibes', cursive", TK_YEAR = "'Abril Fatface', 'Playfair Display', serif", TK_LOB = "'Lobster', 'Pacifico', cursive";
      function tkWeight(f) { return TK_THIN.test(f) ? '400' : '700'; }
      function tkStyleId() {
        for (var i = 0; i < themeArt.length; i++) if (/^tk-/.test(themeArt[i]) && TK_STYLES[themeArt[i]]) return themeArt[i];
        return '';
      }
      // The lettering these designs add to the event name's own font. Asked for only when one of them is drawn (never at start-up).
      var tkFontsP = null;
      function tkFonts() {
        if (tkFontsP) return tkFontsP;
        if (typeof document === 'undefined' || !document.fonts || !document.fonts.load) return (tkFontsP = Promise.resolve());
        var list = ['700 40px ' + TK_SANS, '700 40px ' + TK_SERIF, 'italic 600 40px ' + TK_SERIF, '700 40px ' + TK_CAPS, '40px ' + TK_COND, '40px ' + TK_YEAR, '40px ' + TK_SCRIPT, '40px ' + TK_LOB];
        var had = true;
        try { had = list.every(function (f) { return document.fonts.check(f); }); } catch (e) { }
        tkFontsP = Promise.all(list.map(function (f) { try { return document.fonts.load(f).catch(function () { }); } catch (e) { return null; } }));
        if (!had) tkFontsP.then(function () { if (tkStyleId() && typeof scheduleTextPreviewRedraw === 'function') scheduleTextPreviewRedraw(); });
        return tkFontsP;
      }
      // The year on a New Year print: from October on it is the year being welcomed.
      function tkYear() {
        var d = null;
        if (typeof dateInput !== 'undefined' && dateInput && dateInput.value && currentDateLabel()) d = new Date(dateInput.value + 'T12:00:00');
        if (!d || isNaN(d.getTime())) d = new Date();
        return String(d.getFullYear() + (d.getMonth() >= 9 ? 1 : 0));
      }

      // ---- Shapes ----
      // A ticket: o.notch = round bites at the corners, o.side / o.top = [bite size, how many] along the sides / top and bottom, o.r = rounded corners.
      function tkTicket(x, X, Y, w, h, o) {
        var N = o.notch || 0, R = o.r || 0, P = Math.PI, k = N || R;
        // One edge, from (ax, ay) going (dx, dy) for len, with n bites of radius s.
        var edge = function (ax, ay, dx, dy, len, bite, ang) {
          if (bite) {
            var n = bite[1], s = bite[0], step = len / n;
            for (var i = 0; i < n; i++) { var c = step * (i + 0.5); x.arc(ax + dx * c, ay + dy * c, s, ang + P, ang, true); }
          }
          x.lineTo(ax + dx * len, ay + dy * len);
        };
        x.beginPath(); x.moveTo(X + k, Y);
        edge(X + k, Y, 1, 0, w - 2 * k, o.top, 0);
        if (N) x.arc(X + w, Y, N, P, P / 2, true); else if (R) x.arc(X + w - R, Y + R, R, -P / 2, 0);
        edge(X + w, Y + k, 0, 1, h - 2 * k, o.side, P / 2);
        if (N) x.arc(X + w, Y + h, N, -P / 2, P, true); else if (R) x.arc(X + w - R, Y + h - R, R, 0, P / 2);
        edge(X + w - k, Y + h, -1, 0, w - 2 * k, o.top, P);
        if (N) x.arc(X, Y + h, N, 0, -P / 2, true); else if (R) x.arc(X + R, Y + h - R, R, P / 2, P);
        edge(X, Y + h - k, 0, -1, h - 2 * k, o.side, -P / 2);
        if (N) x.arc(X, Y, N, P / 2, 0, true); else if (R) x.arc(X + R, Y + R, R, P, P * 1.5);
        x.closePath();
      }
      function tkBites(len, step) { return Math.max(3, Math.round(len / step)); }
      // A border of slanted stripes, bw wide, just inside the box.
      function tkStripes(x, X, Y, w, h, bw, cols, step) {
        x.save();
        x.beginPath(); x.rect(X, Y, w, h); x.rect(X + bw, Y + bw, w - 2 * bw, h - 2 * bw); x.clip('evenodd');
        for (var i = 0, p = -h; p < w; p += step, i++) {
          var c = cols[i % cols.length]; if (!c) continue;
          x.fillStyle = c; x.beginPath();
          x.moveTo(X + p, Y + h); x.lineTo(X + p + step * 1.02, Y + h); x.lineTo(X + p + step * 1.02 + h, Y); x.lineTo(X + p + h, Y); x.closePath(); x.fill();
        }
        x.restore();
      }
      // Dots, stars or bits scattered in a box, always in the same places. one(rnd, px, py, i)
      function tkScatter(seed, n, X, Y, w, h, one) { var r = seededRand(seed); for (var i = 0; i < n; i++) one(r, X + r() * w, Y + r() * h, i); }
      function tkGlint(x, px, py, r, col) { npStar(x, px, py, r, 4, 0.12, col); }
      function tkGold(x, X, Y, X2, Y2) {
        var g = x.createLinearGradient(X, Y, X2, Y2);
        [[0, '#a8761f'], [0.25, '#f6e3a0'], [0.5, '#c9962f'], [0.75, '#fbeeb8'], [1, '#a06e1b']].forEach(function (s) { g.addColorStop(s[0], s[1]); });
        return g;
      }
      function tkDash(x, x0, x1, y, col, u) { x.save(); x.strokeStyle = col; x.lineWidth = 4 * u; x.setLineDash([15 * u, 9 * u]); x.beginPath(); x.moveTo(x0, y); x.lineTo(x1, y); x.stroke(); x.restore(); }
      function tkFlute(x, px, py, s, rot) {
        x.save(); x.translate(px, py); x.rotate(rot); x.lineJoin = x.lineCap = 'round';
        var glass = function (k, top) { x.beginPath(); x.moveTo(-s * 0.2 * k, top); x.quadraticCurveTo(-s * 0.22 * k, s * 0.02, 0, s * 0.14 * k); x.quadraticCurveTo(s * 0.22 * k, s * 0.02, s * 0.2 * k, top); x.closePath(); };
        var g = x.createLinearGradient(0, -s * 0.5, 0, s * 0.14); g.addColorStop(0, '#fff3c4'); g.addColorStop(1, '#dba83a');
        glass(0.86, -s * 0.46); x.fillStyle = g; x.fill();
        glass(1, -s * 0.68); x.fillStyle = 'rgba(255,255,255,0.16)'; x.fill(); x.strokeStyle = 'rgba(255,255,255,0.9)'; x.lineWidth = s * 0.03; x.stroke();
        x.beginPath(); x.moveTo(0, s * 0.14); x.lineTo(0, s * 0.62); x.moveTo(-s * 0.2, s * 0.64); x.lineTo(s * 0.2, s * 0.64); x.stroke();
        x.fillStyle = 'rgba(255,255,255,0.85)';
        [[-0.06, -0.3, 0.025], [0.07, -0.16, 0.02], [0, -0.05, 0.022], [0.04, -0.38, 0.018], [-0.1, -0.8, 0.03], [0.08, -0.92, 0.022]].forEach(function (b) { x.beginPath(); x.arc(b[0] * s, b[1] * s, b[2] * s, 0, 6.3); x.fill(); });
        x.restore();
      }

      // ---- Photos ----
      function tkPhoto(C, img, r, rad) {
        var x = C.ctx;
        x.save(); x.beginPath();
        if (rad) { roundRect(x, r[0], r[1], r[2], r[3], rad); } else x.rect(r[0], r[1], r[2], r[3]);
        x.clip();
        if (img) drawImageCover(x, img, r[0], r[1], r[2], r[3]); else { x.fillStyle = 'rgba(128,128,128,0.3)'; x.fillRect(r[0], r[1], r[2], r[3]); }
        x.restore();
      }
      // A photo with a plain edge of width e in one colour.
      function tkFramed(C, img, r, e, col, rad) {
        var x = C.ctx;
        x.fillStyle = col;
        if (rad) { roundRect(x, r[0] - e, r[1] - e, r[2] + 2 * e, r[3] + 2 * e, rad + e); x.fill(); } else x.fillRect(r[0] - e, r[1] - e, r[2] + 2 * e, r[3] + 2 * e);
        tkPhoto(C, img, r, rad);
      }
      function tkCells(C, X, Y, w, h, g) {
        var out = [], rows = C.rows, tot = rows.reduce(function (a, r) { return a + r[0]; }, 0), y = Y;
        var mid = C.st.mid && C.strip && rows.length > 1 ? C.st.mid * C.u : 0;
        var rh = h - g * (rows.length - 1) - mid;
        rows.forEach(function (r, ri) {
          if (mid && ri === rows.length - 1) { C.midBox = [X, y - g * 0.5, w, mid + g * 0.5]; y += mid; }
          var ch = rh * r[0] / tot, cw = (w - g * (r[1] - 1)) / r[1];
          for (var c = 0; c < r[1]; c++) out.push([X + c * (cw + g), y, cw, ch]);
          y += ch + g;
        });
        return out;
      }

      // ---- Words ----
      function tkLine(C, t, px, py, fam, max, w, col, align, italic) { return t ? npFitLine(C.ctx, t, px, py, fam, italic ? '600' : tkWeight(fam), max * C.u, w, col, align, italic) : 0; }
      function tkName(C, px, py, max, w, col, align) { return tkLine(C, C.name, px, py, C.nameFont, max * C.k, w, col, align); }
      function tkSpaced(C, t, cx, py, size, col, sp, fam) {
        if (!t) return;
        var f = fam || TK_SANS, s = size * C.u, room = 2 * Math.min(cx, C.W - cx) - 80 * C.u;
        C.ctx.font = npFont(s, f, tkWeight(f));
        var w = spacedWidth(C.ctx, npOwn[t] ? t : rtFill(rtTemplate(t)), sp * C.u);
        if (w > room) { sp *= room / w; s *= room / w; }
        npSpaced(C.ctx, t, cx, py, npFont(s, f, tkWeight(f)), col, sp * C.u);
      }
      // One line stretched to exactly w (poster lettering).
      function tkWide(C, t, cx, base, w, h, fam, col) {
        t = npSay(t); if (!t) return;
        var x = C.ctx; x.font = npFont(h, fam, tkWeight(fam));
        var m = x.measureText(t).width || 1, sx = Math.max(0.5, Math.min(1.75, w / m)), sy = Math.min(1, w / (m * sx));
        x.save(); x.translate(cx, base); x.scale(sx * sy, sy); x.fillStyle = col; x.textAlign = 'center'; x.fillText(t, 0, 0); x.restore();
        rtMark(t, base / npH, cx / npW);
      }
      // Lettering with a clean edge around it, so it can sit over a photo or a pattern.
      function tkEdged(C, t, px, py, fam, max, w, col, edge, ew, align) {
        t = npSay(t); if (!t) return 0;
        var x = C.ctx, s = max * C.u;
        for (; s > 12; s -= 2) { x.font = npFont(s, fam, tkWeight(fam)); if (x.measureText(t).width <= w) break; }
        x.save(); x.textAlign = align || 'center'; x.lineJoin = 'round';
        [].concat(edge).forEach(function (e, i) { x.strokeStyle = e; x.lineWidth = [].concat(ew)[i] * C.u; x.strokeText(t, px, py); });
        x.fillStyle = col; x.fillText(t, px, py); x.restore();
        rtMark(t, py / npH, px / npW);
        return s;
      }
      // The name panel of a landscape layout. big = lettering that goes above the name (the year, on New Year designs).
      function tkPanel(C, b, big) {
        var x = C.ctx, cx = b[0] + b[2] / 2, h = b[3], wide = b[2] > h * 4, u = wide ? h / 215 : Math.min(h / 300, b[2] / 420), ink = C.ink, mid = b[1] + h / 2;
        C.u = u;
        if (C.card) { tkTicket(x, b[0], b[1], b[2], h, { notch: 22 * u, side: [7 * u, tkBites(h, 26 * u)] }); x.fillStyle = C.card; x.fill(); }
        var w = b[2] - 80 * u, name = C.name || C.kick, kick = C.name ? C.kick.toUpperCase() : '';
        if (wide) {        // a long bar: small line, name, date side by side
          var side = b[2] * 0.25, mw = b[2] * 0.42;
          if (big) { tkEdged(C, C.year, cx, mid + 48 * u, TK_YEAR, 138, mw, big, C.bg, 12); tkLine(C, C.kick, b[0] + side * 0.62, mid + 16 * u, TK_SCRIPT, 60, side, ink); name = C.name; }
          else { tkLine(C, name, cx, mid + 30 * u, C.nameFont, 92 * C.k, mw, ink); tkLine(C, kick, b[0] + side * 0.62, mid + 11 * u, TK_SANS, 31, side, ink); }
          if (big && name) { tkLine(C, name, b[0] + b[2] - side * 0.62, mid - 2 * u, C.nameFont, 46 * C.k, side, ink); tkLine(C, C.dateShort, b[0] + b[2] - side * 0.62, mid + 38 * u, C.dateFont, 26, side, ink); }
          else tkLine(C, C.dateShort, b[0] + b[2] - side * 0.62, mid + 11 * u, C.dateFont, 34, side, ink);
          return;
        }
        if (kick) tkLine(C, kick, cx, b[1] + h * 0.27, TK_SANS, 24, w, ink);
        tkLine(C, name, cx, b[1] + h * 0.57, C.nameFont, 82 * C.k, w, ink);
        npRule(x, cx - 60 * u, b[1] + h * 0.68, 120 * u, 2 * u, ink);
        tkLine(C, C.date, cx, b[1] + h * 0.82, C.dateFont, 26, w, ink);
      }

      // ---- The designs ----
      var TK_STYLES = {
        // Movie ticket: bitten sides, a row and seat table, a strip of words under the photos.
        'tk-movie': {
          m: 66, t: 284, b: 262, g: 13,
          body: function (C) {
            var x = C.ctx, u = C.u, W = C.W, H = C.H, cx = W / 2, L = 30 * u, T = 38 * u, w = W - 2 * L, h = H - 2 * T, ink = C.ink;
            tkTicket(x, L, T, w, h, { notch: 30 * u, side: [8.5 * u, tkBites(h, 27 * u)] }); x.fillStyle = C.card; x.fill();
            var i = 17 * u, l = L + i, r = W - L - i;
            tkTicket(x, l, T + i, w - 2 * i, h - 2 * i, { notch: 30 * u }); x.strokeStyle = ink; x.lineWidth = 3 * u; x.stroke();
            tkLine(C, C.name || 'Movie Night', cx, T + 98 * u, C.nameFont, 76 * C.k, w - 120 * u, ink);
            for (var s = -1.5; s <= 1.5; s++) npStar(x, cx + s * 32 * u, T + 128 * u, 11 * u, 5, 0.42, C.acc);
            var y0 = T + 152 * u, y1 = T + 232 * u, a = l + (r - l) * 0.46, b = l + (r - l) * 0.7;
            [[l, y0, r - l, 2], [l, y1, r - l, 2], [l, (y0 + y1) / 2, a - l, 2]].forEach(function (q) { npRule(x, q[0], q[1], q[2], q[3] * u, ink); });
            npRule(x, a, y0, 2 * u, y1 - y0, ink); npRule(x, b, y0, 2 * u, y1 - y0, ink);
            tkLine(C, C.dateShort, (l + a) / 2, y0 + 28 * u, TK_SERIF, 24, a - l - 18 * u, ink);
            tkLine(C, C.time, (l + a) / 2, y1 - 11 * u, TK_SERIF, 24, a - l - 18 * u, ink);
            tkLine(C, 'ROW', (a + b) / 2, y0 + 26 * u, TK_SERIF, 20, b - a - 14 * u, ink); tkLine(C, 'A', (a + b) / 2, y1 - 11 * u, TK_SERIF, 46, b - a - 14 * u, ink);
            tkLine(C, 'SEAT', (b + r) / 2, y0 + 26 * u, TK_SERIF, 20, r - b - 14 * u, ink); tkLine(C, C.no.slice(1), (b + r) / 2, y1 - 13 * u, TK_SERIF, 40, r - b - 20 * u, ink);
            var f = H - C.fb + 14 * u;
            npRule(x, l, f, r - l, 2 * u, ink); npRule(x, l, f + 40 * u, r - l, 2 * u, ink);
            tkLine(C, 'BEST SEATS IN THE HOUSE  ★  ADMIT ALL', cx, f + 27 * u, TK_SERIF, 19, r - l - 24 * u, ink);
            tkEdged(C, C.kick, cx + 34 * u, f + 126 * u, TK_LOB, 68, r - l - 170 * u, ink, [], []);
            tkSpaced(C, 'KEEP THIS TICKET', cx + 34 * u, f + 160 * u, 13, ink, 4);
            this.corn(x, l + 62 * u, f + 116 * u, 42 * u, ink, C.card);
          },
          corn: function (x, px, py, s, a, b) {
            x.fillStyle = '#f3cf72';
            [[-0.55, -0.62], [0, -0.78], [0.55, -0.62], [-0.28, -0.98], [0.3, -1]].forEach(function (p) { x.beginPath(); x.arc(px + p[0] * s, py + p[1] * s, s * 0.32, 0, 6.3); x.fill(); });
            for (var i = 0; i < 5; i++) {
              var q = [-0.8, -0.48, -0.16, 0.16, 0.48, 0.8], k = 0.76;
              x.fillStyle = i % 2 ? b : a; x.beginPath(); x.moveTo(px + q[i] * s, py - 0.5 * s); x.lineTo(px + q[i + 1] * s, py - 0.5 * s); x.lineTo(px + q[i + 1] * s * k, py + s); x.lineTo(px + q[i] * s * k, py + s); x.closePath(); x.fill();
            }
            x.strokeStyle = a; x.lineWidth = s * 0.05; x.beginPath(); x.moveTo(px - 0.8 * s, py - 0.5 * s); x.lineTo(px + 0.8 * s, py - 0.5 * s); x.lineTo(px + 0.61 * s, py + s); x.lineTo(px - 0.61 * s, py + s); x.closePath(); x.stroke();
          },
          shot: function (C, img, r) { tkFramed(C, img, r, 3 * C.u, C.ink); }
        },

        // Airmail: striped envelope edge, every photo a postage stamp, a postmark, a parcel and a wax seal.
        'tk-airmail': {
          m: 62, t: 58, b: 338, g: 34,
          bg: function (C) {
            var x = C.ctx;
            x.fillStyle = C.bg; x.fillRect(0, 0, C.W, C.H);
            tkStripes(x, 0, 0, C.W, C.H, 24 * C.u, [C.acc, '', C.acc2, ''], 26 * C.u);
          },
          body: function (C) {
            var x = C.ctx, u = C.u, W = C.W, H = C.H, l = 56 * u, r = W - 56 * u, f = H - C.fb, ink = C.ink;
            tkLine(C, 'SEND TO:', l, f + 58 * u, TK_MONO, 34, (r - l) * 0.5, ink, 'left');
            tkLine(C, C.kick, l, f + 102 * u, TK_SCRIPT, 34, (r - l) * 0.5, C.acc, 'left');
            npRule(x, l, f + 118 * u, (r - l) * 0.52, 2 * u, ink);
            tkLine(C, C.dateShort, l, f + 150 * u, C.dateFont, 22, (r - l) * 0.5, ink, 'left');
            npRule(x, l, f + 164 * u, (r - l) * 0.52, 2 * u, ink);
            tkLine(C, C.name, l + 72 * u, f + 250 * u, C.nameFont, 76 * C.k, r - l - 76 * u, ink, 'left');
            npRule(x, l + 66 * u, f + 268 * u, r - l - 66 * u, 2 * u, ink);
            // The stamp with a flower
            var sw = 118 * u, sh = 142 * u, sx = r - sw, sy = f + 26 * u;
            this.stamp(C, [sx, sy, sw, sh], 0);
            x.fillStyle = mixHex(C.acc, '#ffffff', 0.72); x.fillRect(sx + 10 * u, sy + 10 * u, sw - 20 * u, sh - 20 * u);
            x.strokeStyle = '#5f7f58'; x.lineWidth = 3.5 * u; x.beginPath(); x.moveTo(sx + sw / 2, sy + 62 * u); x.quadraticCurveTo(sx + sw * 0.55, sy + 96 * u, sx + sw * 0.46, sy + 120 * u); x.stroke();
            x.fillStyle = '#5f7f58'; x.beginPath(); x.ellipse(sx + sw * 0.66, sy + 92 * u, 16 * u, 7 * u, -0.6, 0, 6.3); x.ellipse(sx + sw * 0.36, sy + 104 * u, 15 * u, 6.5 * u, 0.6, 0, 6.3); x.fill();
            for (var i = 0; i < 6; i++) { var a = i * Math.PI / 3; x.fillStyle = i % 2 ? C.acc : mixHex(C.acc, '#ffffff', 0.25); x.beginPath(); x.ellipse(sx + sw / 2 + Math.cos(a) * 14 * u, sy + 50 * u + Math.sin(a) * 14 * u, 15 * u, 9.5 * u, a, 0, 6.3); x.fill(); }
            x.fillStyle = '#f0c14b'; x.beginPath(); x.arc(sx + sw / 2, sy + 50 * u, 8 * u, 0, 6.3); x.fill();
            // The postmark over it
            var px = sx - 6 * u, py = sy + 74 * u;
            x.save(); x.globalAlpha = 0.8; x.translate(px, py); x.rotate(-0.2); x.strokeStyle = C.acc2; x.lineWidth = 3 * u;
            [56, 38].forEach(function (q) { x.beginPath(); x.arc(0, 0, q * u, 0, 6.3); x.stroke(); });
            for (var k = -2; k <= 2; k++) { x.beginPath(); for (var q = 0; q <= 4; q++) { var wx = (60 + q * 17) * u, wy = k * 13 * u; if (q) x.quadraticCurveTo(wx - 8.5 * u, wy + (q % 2 ? -7 : 7) * u, wx, wy); else x.moveTo(wx, wy); } x.stroke(); }
            x.restore();
            x.save(); x.globalAlpha = 0.9; x.translate(px, py); x.rotate(-0.2); x.translate(-px, -py);
            npFitLine(x, 'WITH LOVE', px, py - 2 * u, TK_COND, '400', 23 * u, 62 * u, C.acc2); tkLine(C, C.no, px, py + 20 * u, TK_COND, 20, 58 * u, C.acc2);
            x.restore();
            // Wax seal
            var wx0 = l + 26 * u, wy0 = f + 234 * u; x.fillStyle = mixHex(C.acc, '#3a0a10', 0.35); x.beginPath();
            for (var n = 0; n <= 40; n++) { var an = n / 40 * Math.PI * 2, rr = (33 + Math.sin(an * 5) * 2.4 + Math.cos(an * 3) * 1.8) * u; x.lineTo(wx0 + Math.cos(an) * rr, wy0 + Math.sin(an) * rr); }
            x.fill(); x.strokeStyle = mixHex(C.acc, '#ffffff', 0.18); x.lineWidth = 2.5 * u; x.beginPath(); x.arc(wx0, wy0, 23 * u, 0, 6.3); x.stroke();
            npHeart(x, wx0, wy0 + 2 * u, 11 * u, mixHex(C.acc, '#ffffff', 0.3));
          },
          // White paper with a perforated edge.
          stamp: function (C, r) {
            var x = C.ctx, u = C.u, s = 5 * u, bite = { side: [s, tkBites(r[3], 16 * u)], top: [s, tkBites(r[2], 16 * u)] };
            x.save(); x.translate(3 * u, 4 * u); tkTicket(x, r[0], r[1], r[2], r[3], bite); x.fillStyle = 'rgba(50,40,30,0.22)'; x.fill(); x.restore();
            tkTicket(x, r[0], r[1], r[2], r[3], bite); x.fillStyle = C.frame; x.fill();
          },
          shot: function (C, img, r) { var e = 14 * C.u; this.stamp(C, [r[0] - e, r[1] - e, r[2] + 2 * e, r[3] + 2 * e]); tkPhoto(C, img, r); },
          over: function (C, R) {
            var x = C.ctx, u = C.u, a = R[0], b = R[R.length - 1];
            occSide(x, 'envelopes', a[0] + 26 * u, a[1] + a[3] + 8 * u, 44 * u, false);
            // A small parcel tied with string
            x.save(); x.translate(b[0] + b[2] - 34 * u, b[1] - 6 * u); x.rotate(0.12);
            var s = 40 * u; x.fillStyle = '#c99a63'; x.fillRect(-s, -s * 0.62, 2 * s, s * 1.3); x.fillStyle = '#b07f49'; x.fillRect(-s, s * 0.42, 2 * s, s * 0.26); x.fillStyle = '#dcb27d'; x.fillRect(-s, -s * 0.62, 2 * s, s * 0.22);
            x.strokeStyle = '#6d4a26'; x.lineWidth = 3 * u; x.beginPath(); x.moveTo(-s * 0.25, -s * 0.62); x.lineTo(-s * 0.25, s * 0.68); x.moveTo(-s, 0); x.lineTo(s, 0);
            x.moveTo(-s * 0.25, -s * 0.62); x.quadraticCurveTo(-s * 0.95, -s * 1.2, -s * 0.25, -s * 0.62); x.quadraticCurveTo(s * 0.45, -s * 1.2, -s * 0.25, -s * 0.62); x.stroke();
            x.restore();
          }
        },

        // Kraft ticket with a bitten top and bottom, a wavy line and a barcode.
        'tk-velvet': {
          m: 40, t: 178, b: 268, g: 14,
          body: function (C) {
            var x = C.ctx, u = C.u, W = C.W, H = C.H, cx = W / 2, L = 24 * u, T = 34 * u, w = W - 2 * L, ink = C.ink, f = H - C.fb;
            tkTicket(x, L, T, w, H - 2 * T, { top: [11 * u, tkBites(w, 42 * u)] }); x.fillStyle = C.card; x.fill();
            tkSpaced(C, C.kick.toUpperCase(), cx, T + 42 * u, 16, ink, 5);
            tkLine(C, C.name || 'Celebrate With Us', cx, T + 96 * u, C.nameFont, 54 * C.k, w - 60 * u, ink);
            for (var s = -1; s <= 1; s++) npStar(x, cx + s * 40 * u, T + 120 * u, 15 * u, 5, 0.42, C.acc);
            x.strokeStyle = C.acc; x.lineWidth = 6 * u; x.beginPath();
            var n = Math.round(w / (17 * u)), sw = w / n, y = f + 28 * u; x.moveTo(L, y);
            for (var i = 0; i < n; i++) x.quadraticCurveTo(L + (i + 0.5) * sw, y + (i % 2 ? 13 : -13) * u, L + (i + 1) * sw, y);
            x.stroke();
            npBarcode(x, W * 0.13, f + 54 * u, W * 0.74, 118 * u, ink, C.seed);
            tkSpaced(C, C.no + '   ' + C.dateShort, cx, f + 202 * u, 22, ink, 6, TK_MONO);
          },
          shot: function (C, img, r) { tkPhoto(C, img, r, 24 * C.u); }
        },

        // White event stub: barcode, tear lines with side bites, a brush signature and a camera.
        'tk-stub': {
          m: 66, t: 236, b: 340, g: 22,
          body: function (C) {
            var x = C.ctx, u = C.u, W = C.W, H = C.H, cx = W / 2, L = 28 * u, T = 62 * u, w = W - 2 * L, h = H - T - 40 * u, f = H - C.fb, ink = C.ink, P = Math.PI;
            var y1 = T + 144 * u, y2 = f + 26 * u, q = 24 * u, R = 26 * u;
            tkSpaced(C, C.kick.toUpperCase(), cx, 44 * u, 19, C.card, 4);
            x.beginPath(); x.moveTo(L + R, T); x.lineTo(W - L - R, T); x.arc(W - L - R, T + R, R, -P / 2, 0);
            x.arc(W - L, y1, q, -P / 2, P / 2, true); x.arc(W - L, y2, q, -P / 2, P / 2, true); x.arc(W - L - R, T + h - R, R, 0, P / 2);
            x.arc(cx, T + h, q, 0, P, true); x.arc(L + R, T + h - R, R, P / 2, P);
            x.arc(L, y2, q, P / 2, -P / 2, true); x.arc(L, y1, q, P / 2, -P / 2, true); x.arc(L + R, T + R, R, P, P * 1.5); x.closePath();
            x.fillStyle = C.card; x.fill();
            npBarcode(x, L + 28 * u, T + 24 * u, w - 56 * u, 88 * u, '#17120f', C.seed);
            tkDash(x, L + 34 * u, W - L - 34 * u, y1, ink, u); tkDash(x, L + 34 * u, W - L - 34 * u, y2, ink, u);
            var words = C.name.split(/\s+/), k = Math.ceil(words.length / 2), two = words.length > 1 ? [words.slice(0, k).join(' '), words.slice(k).join(' ')] : [C.name || 'Special Day'];
            two.forEach(npMine);
            x.save(); x.translate(W * 0.66, f + 126 * u); x.rotate(-0.09); x.translate(-W * 0.66, -(f + 126 * u));
            two.forEach(function (t, i) { tkLine(C, t, W * 0.62 + i * 26 * u, f + (two.length > 1 ? 106 + i * 74 : 140) * u, C.nameFont, 84 * C.k, W * 0.56, ink); });
            x.restore();
            tkLine(C, C.dateShort, W - L - 34 * u, T + h - 28 * u, TK_SANS, 18, 200 * u, ink, 'right');
            this.cam(x, L + 98 * u, f + 218 * u, 62 * u, ink, C.card, C.acc);
          },
          cam: function (x, px, py, s, a, b, hc) {
            x.save(); x.translate(px, py); x.rotate(-0.16);
            x.fillStyle = a; roundRect(x, -s, -s * 0.5, 2 * s, s * 1.2, s * 0.14); x.fill(); roundRect(x, -s * 0.5, -s * 0.78, s * 0.86, s * 0.4, s * 0.1); x.fill(); x.fillRect(s * 0.52, -s * 0.62, s * 0.3, s * 0.2);
            x.fillStyle = b; x.fillRect(-s, -s * 0.2, 2 * s, s * 0.05); x.beginPath(); x.arc(-s * 0.05, s * 0.14, s * 0.46, 0, 6.3); x.fill();
            x.fillStyle = a; x.beginPath(); x.arc(-s * 0.05, s * 0.14, s * 0.38, 0, 6.3); x.fill();
            x.strokeStyle = b; x.lineWidth = s * 0.045; x.beginPath(); x.arc(-s * 0.05, s * 0.14, s * 0.24, 0, 6.3); x.stroke();
            x.fillStyle = b; x.beginPath(); x.arc(-s * 0.14, s * 0.04, s * 0.07, 0, 6.3); x.arc(s * 0.72, -s * 0.33, s * 0.08, 0, 6.3); x.fill();
            npHeart(x, -s * 0.36, -s * 1.12, s * 0.17, hc); npHeart(x, s * 0.12, -s * 1.3, s * 0.12, hc); npHeart(x, s * 0.52, -s * 1.02, s * 0.14, hc);
            x.restore();
          },
          shot: function (C, img, r) { tkFramed(C, img, r, 4 * C.u, '#ded8d4'); }
        },

        // Big poster lettering on a grainy colour fade.
        'tk-bluehour': {
          m: 48, t: 446, b: 62, g: 22,
          bg: function (C) {
            var x = C.ctx, g = x.createLinearGradient(0, 0, 0, C.H);
            g.addColorStop(0, mixHex(C.bg, '#ffffff', 0.93)); g.addColorStop(0.3, mixHex(C.bg, '#ffffff', 0.72)); g.addColorStop(0.78, C.bg); g.addColorStop(1, mixHex(C.bg, '#000000', 0.12));
            x.fillStyle = g; x.fillRect(0, 0, C.W, C.H);
            x.fillStyle = 'rgba(255,255,255,0.32)'; tkScatter(41, 420, 0, 0, C.W, C.H, function (r, a, b) { x.fillRect(a, b, 1.6 * C.u, 1.6 * C.u); });
            x.fillStyle = 'rgba(10,30,80,0.14)'; tkScatter(42, 420, 0, 0, C.W, C.H, function (r, a, b) { x.fillRect(a, b, 1.6 * C.u, 1.6 * C.u); });
          },
          body: function (C) {
            var x = C.ctx, u = C.u, W = C.W, cx = W / 2, l = 48 * u, r = W - 48 * u, ink = C.ink;
            if (C.name) {
              x.font = npFont(34 * u, C.nameFont, tkWeight(C.nameFont));
              var pw = Math.min(r - l, x.measureText(C.name).width + 60 * u);
              x.fillStyle = '#ffffff'; roundRect(x, cx - pw / 2, 34 * u, pw, 56 * u, 28 * u); x.fill();
              tkName(C, cx, 73 * u, 34, pw - 44 * u, ink);
            }
            x.strokeStyle = ink; x.lineWidth = 7 * u; x.lineCap = 'round';
            for (var i = 0; i < 4; i++) { var a = i * Math.PI / 4; x.beginPath(); x.moveTo(l + 18 * u - Math.cos(a) * 16 * u, 130 * u - Math.sin(a) * 16 * u); x.lineTo(l + 18 * u + Math.cos(a) * 16 * u, 130 * u + Math.sin(a) * 16 * u); x.stroke(); }
            npRule(x, l + 60 * u, 129 * u, r - l - 180 * u, 3 * u, ink);
            tkLine(C, C.no, r, 139 * u, TK_SANS, 26, 104 * u, ink, 'right');
            tkWide(C, 'GOOD', cx, 238 * u, r - l - 40 * u, 100 * u, TK_SANS, ink);
            tkWide(C, 'TIMES', cx, 332 * u, r - l, 100 * u, TK_SANS, ink);
            tkEdged(C, C.kick, cx + 14 * u, 272 * u, TK_SCRIPT, 96, 380 * u, '#ffffff', ink, 7);
            x.fillStyle = ink; x.fillRect(cx - 150 * u, 356 * u, 300 * u, 62 * u);
            npBarcode(x, cx - 134 * u, 368 * u, 268 * u, 38 * u, '#ffffff', C.seed);
          },
          panel: function (C, b) { var x = C.ctx; x.fillStyle = 'rgba(255,255,255,0.86)'; roundRect(x, b[0], b[1], b[2], b[3], b[3] * 0.1); x.fill(); C.card = ''; tkPanel(C, b); },
          shot: function (C, img, r) { tkPhoto(C, img, r, 40 * C.u); }
        },

        // A music player: the event is the song, the small line is the artist.
        'tk-player': {
          m: 54, t: 60, b: 474, g: 20,
          bg: function (C) {
            var x = C.ctx, g = x.createLinearGradient(0, 0, C.W * 0.4, C.H);
            g.addColorStop(0, mixHex(C.bg, '#000000', 0.55)); g.addColorStop(0.35, C.bg); g.addColorStop(0.7, mixHex(C.bg, '#000000', 0.7)); g.addColorStop(1, C.bg);
            x.fillStyle = g; x.fillRect(0, 0, C.W, C.H);
          },
          body: function (C) {
            var x = C.ctx, u = C.u, W = C.W, H = C.H, f = H - C.fb, l = 60 * u, r = W - 60 * u, cx = W / 2, ink = C.ink, dim = mixHex(C.bg, C.ink, 0.62), y;
            x.fillStyle = 'rgba(14,8,10,0.72)'; roundRect(x, 26 * u, 32 * u, W - 52 * u, H - 122 * u, 36 * u); x.fill();
            tkLine(C, C.dateShort, l, f + 46 * u, TK_SANS, 19, 300 * u, dim, 'left');
            tkLine(C, C.name || 'Our Song', l, f + 94 * u, C.nameFont, 44 * C.k, r - l - 70 * u, ink, 'left');
            tkLine(C, C.kick, l, f + 130 * u, TK_SANS, 25, r - l - 70 * u, dim, 'left');
            npHeart(x, r - 22 * u, f + 82 * u, 19 * u, ink);
            y = f + 168 * u;
            x.fillStyle = 'rgba(255,255,255,0.26)'; roundRect(x, l, y, r - l, 9 * u, 4.5 * u); x.fill();
            x.fillStyle = ink; roundRect(x, l, y, (r - l) * 0.62, 9 * u, 4.5 * u); x.fill(); x.beginPath(); x.arc(l + (r - l) * 0.62, y + 4.5 * u, 11 * u, 0, 6.3); x.fill();
            tkLine(C, '2:14', l, y + 40 * u, TK_SANS, 18, 90 * u, dim, 'left'); tkLine(C, '3:36', r, y + 40 * u, TK_SANS, 18, 90 * u, dim, 'right');
            y = f + 262 * u; x.fillStyle = ink;
            var tri = function (px, s, d) { x.beginPath(); x.moveTo(px - d * s, y - s); x.lineTo(px + d * s * 0.8, y); x.lineTo(px - d * s, y + s); x.closePath(); x.fill(); };
            [-1, 1].forEach(function (d) { tri(cx + d * 122 * u, 21 * u, d); npRule(x, cx + d * 142 * u - 3 * u, y - 21 * u, 6 * u, 42 * u, ink); });
            x.fillStyle = ink; x.beginPath(); x.arc(cx, y, 47 * u, 0, 6.3); x.fill();
            npRule(x, cx - 16 * u, y - 19 * u, 11 * u, 38 * u, '#1a0c0e'); npRule(x, cx + 5 * u, y - 19 * u, 11 * u, 38 * u, '#1a0c0e');
            // Shuffle and repeat
            x.strokeStyle = dim; x.lineWidth = 4.5 * u; x.lineCap = x.lineJoin = 'round'; x.beginPath();
            x.moveTo(l, y - 12 * u); x.lineTo(l + 9 * u, y - 12 * u); x.lineTo(l + 27 * u, y + 12 * u); x.lineTo(l + 38 * u, y + 12 * u); x.moveTo(l, y + 12 * u); x.lineTo(l + 9 * u, y + 12 * u); x.lineTo(l + 27 * u, y - 12 * u); x.lineTo(l + 38 * u, y - 12 * u);
            x.moveTo(r - 38 * u, y + 2 * u); x.lineTo(r - 38 * u, y - 2 * u); x.quadraticCurveTo(r - 38 * u, y - 12 * u, r - 28 * u, y - 12 * u); x.lineTo(r - 4 * u, y - 12 * u); x.moveTo(r - 12 * u, y - 20 * u); x.lineTo(r - 4 * u, y - 12 * u); x.lineTo(r - 12 * u, y - 4 * u);
            x.moveTo(r - 2 * u, y - 2 * u); x.lineTo(r - 2 * u, y + 2 * u); x.quadraticCurveTo(r - 2 * u, y + 12 * u, r - 12 * u, y + 12 * u); x.lineTo(r - 36 * u, y + 12 * u); x.moveTo(r - 28 * u, y + 4 * u); x.lineTo(r - 36 * u, y + 12 * u); x.lineTo(r - 28 * u, y + 20 * u); x.stroke();
            // Volume
            y = f + 338 * u;
            npRule(x, l, y - 5 * u, 8 * u, 10 * u, dim); x.fillStyle = dim; x.beginPath(); x.moveTo(l + 6 * u, y - 4 * u); x.lineTo(l + 18 * u, y - 14 * u); x.lineTo(l + 18 * u, y + 14 * u); x.lineTo(l + 6 * u, y + 4 * u); x.fill();
            x.fillStyle = 'rgba(255,255,255,0.26)'; roundRect(x, l + 40 * u, y - 4 * u, r - l - 80 * u, 8 * u, 4 * u); x.fill(); x.fillStyle = ink; roundRect(x, l + 40 * u, y - 4 * u, (r - l - 80 * u) * 0.45, 8 * u, 4 * u); x.fill();
            [0, 1, 2].forEach(function (i) { x.strokeStyle = dim; x.lineWidth = 3.5 * u; x.beginPath(); x.arc(r - 24 * u, y, (6 + i * 8) * u, -0.75, 0.75); x.stroke(); });
            tkSpaced(C, 'NOW PLAYING  ' + C.no, cx, H - 36 * u, 21, ink, 5);
          },
          shot: function (C, img, r) { tkPhoto(C, img, r, 28 * C.u); }
        },

        // Newspaper strip: the event name is the masthead, the small line is the headline.
        'tk-frontpage': {
          m: 36, t: 262, b: 276, g: 16, mid: 78, o: 'party',
          bg: function (C) { tkPaper(C); },
          body: function (C) {
            var x = C.ctx, u = C.u, W = C.W, H = C.H, cx = W / 2, l = 36 * u, r = W - 36 * u, ink = C.ink, f = H - C.fb, st0 = this;
            [[l, 'EXTRA'], [r - 92 * u, 'KEEPSAKE']].forEach(function (b) {
              x.strokeStyle = ink; x.lineWidth = 1.5 * u; x.strokeRect(b[0], 32 * u, 92 * u, 50 * u); x.fillStyle = ink; x.fillRect(b[0] + 5 * u, 37 * u, 82 * u, 40 * u);
              tkLine(C, b[1], b[0] + 46 * u, 54 * u, TK_SERIF, 14, 74 * u, C.bg); tkLine(C, 'EDITION', b[0] + 46 * u, 70 * u, TK_SERIF, 13, 74 * u, C.bg);
            });
            tkLine(C, C.name || 'The Good Times', cx, 74 * u, C.nameFont, 52 * C.k, r - l - 204 * u, ink);
            npRule(x, l, 94 * u, r - l, 26 * u, ink);
            tkLine(C, 'VOL. 1 · ' + C.no, l + 12 * u, 112 * u, TK_SERIF, 14, 150 * u, C.bg, 'left'); tkLine(C, 'SPECIAL EDITION', cx, 112 * u, TK_SERIF, 14, 170 * u, C.bg, 'center', true); tkLine(C, C.dateShort, r - 12 * u, 112 * u, TK_SERIF, 14, 150 * u, C.bg, 'right');
            tkLine(C, 'Caught having', cx, 160 * u, TK_SERIF, 36, r - l, ink, 'center', true);
            tkLine(C, C.kick.toUpperCase(), cx, 220 * u, TK_SERIF, 66, r - l, ink);
            npRule(x, l, 238 * u, r - l, 5 * u, ink); npRule(x, l, 247 * u, r - l, 1.5 * u, ink);
            // As many whole sentences as there is room for (a strip has no page 2).
            var fs = Math.round(21 * u), ch = C.fb - 100 * u, pool = NP_COPY[st0.o], auto = '';
            x.font = npFont(fs, NP_BODY);
            for (var i = 0; i < 8; i++) { var more = (auto ? auto + ' ' : '') + pool[(C.seed + i) % pool.length]; if (npWrap(x, more, r - l).length > Math.floor(ch / (fs * 1.36))) break; auto = more; }
            npColumn(x, l, f + 14 * u, r - l, ch, '', npMine(rtStory(0, auto)), C, fs);
            npRule(x, l, H - 72 * u, r - l, 34 * u, ink);
            tkLine(C, 'PHOTO BOOTH  ✶  FRONT PAGE FACES  ✶  ONE OF ONE', cx, H - 49 * u, TK_SERIF, 18, r - l - 26 * u, C.bg, 'center', true);
          },
          over: function (C) {
            var b = C.midBox, x = C.ctx, u = C.u; if (!b) return;
            npRule(x, b[0], b[1] + 6 * u, b[2], 2 * u, C.ink); npRule(x, b[0], b[1] + b[3] - 8 * u, b[2], 2 * u, C.ink);
            npHead(x, 'A PAGE WORTH KEEPING, WITH PEOPLE WORTH KEEPING CLOSE.', b[0] + b[2] / 2, b[1] + 10 * u, b[2] - 8 * u, TK_SERIF, '700', 26 * u, 14 * u, 2, C.ink);
          },
          shot: function (C, img, r) { tkFramed(C, img, r, 1.5 * C.u, C.ink); }
        },

        // Breaking news: worn poster lettering for the event name.
        'tk-breaking': {
          m: 34, t: 408, b: 150, g: 24,
          bg: function (C) { tkPaper(C); },
          body: function (C) {
            var x = C.ctx, u = C.u, W = C.W, H = C.H, cx = W / 2, l = 34 * u, r = W - 34 * u, ink = C.ink, f = H - C.fb;
            npRule(x, l, 34 * u, r - l, 5 * u, ink); npRule(x, l, 43 * u, r - l, 1.5 * u, ink);
            tkWide(C, 'BREAKING NEWS', cx, 104 * u, r - l, 60 * u, TK_SERIF, ink);
            npRule(x, l, 118 * u, r - l, 2.5 * u, ink); npRule(x, l, 156 * u, r - l, 2.5 * u, ink);
            tkLine(C, 'VOL. 1, ' + C.no, l, 144 * u, TK_COND, 22, 170 * u, ink, 'left'); tkLine(C, 'ON THE SCENE', cx, 144 * u, TK_COND, 22, 170 * u, ink); tkLine(C, C.dateShort, r, 144 * u, TK_COND, 22, 170 * u, ink, 'right');
            var words = (C.name || 'The Party').toUpperCase().split(/\s+/), k = Math.ceil(words.length / 2), y0 = 166 * u, y1 = 382 * u, fam = C.nameFont;
            var rows = words.length > 1 ? [words.slice(0, k).join(' '), words.slice(k).join(' ')] : [words.join(' ')];
            rows.forEach(npMine);
            // Each line is stretched to the full width; the shorter one is taller.
            x.font = npFont(100, fam, tkWeight(fam));
            var hs = rows.map(function (t) { return Math.min(1.5, (r - l) / Math.max(1, x.measureText(t).width)); }), sum = hs.reduce(function (a, b) { return a + b; }, 0), y = y0;
            rows.forEach(function (t, i) {
              var room = (y1 - y0) * hs[i] / sum, h = room / 0.76;
              if (rows.length === 1) h = Math.min(h, 230 * u);
              y += room; tkWide(C, t, cx, y - 6 * u, r - l, h * 0.98, fam, ink);
            });
            // Worn ink
            x.fillStyle = C.bg; tkScatter(97, 190, l, y0, r - l, y1 - y0, function (rn, a, b) { var s = (0.8 + rn() * rn() * 5) * u; x.globalAlpha = 0.35 + rn() * 0.6; x.fillRect(a, b, s, s * (0.4 + rn())); });
            x.globalAlpha = 1;
            npRule(x, l, 388 * u, r - l, 5 * u, ink);
            npRule(x, l + 20 * u, f + 34 * u, r - l - 40 * u, 2.5 * u, ink);
            if (C.kick) tkLine(C, npMine('✶  ' + C.kick.toUpperCase() + '  ✶'), cx, f + 78 * u, TK_COND, 34, r - l - 30 * u, ink);
            npRule(x, 0, H - 44 * u, W, 6 * u, ink); npRule(x, 0, H - 34 * u, W, 2 * u, ink);
          },
          shot: function (C, img, r) { tkPhoto(C, img, r); }
        },

        // Candy striped Christmas with a gingerbread friend, a candy cane, holly and a snowman.
        'tk-candy': {
          m: 48, t: 74, b: 250, g: 34,
          body: function (C) {
            var x = C.ctx, u = C.u, W = C.W, H = C.H, f = H - C.fb, words = C.kick.split(/\s+/), last = words.pop() || '', first = words.join(' ');
            tkName(C, W * 0.42, 38 * u, 32, W * 0.6, C.ink);
            [first, last].forEach(npMine);
            var white = '#ffffff', edge = C.acc2;
            if (first) tkEdged(C, first, W * 0.34, f + 92 * u, TK_LOB, 104, W * 0.6, C.ink, [edge, white], [20, 13]);
            tkEdged(C, last, W * 0.47, f + 184 * u, TK_LOB, 104, W * 0.8, C.acc, [edge, white], [20, 13]);
            occSide(x, 'snowman', W * 0.8, f + 62 * u, 62 * u, false);
            tkLine(C, C.dateShort, W - 34 * u, H - 22 * u, TK_SANS, 18, 220 * u, C.ink, 'right');
          },
          shot: function (C, img, r) {
            var e = 13 * C.u;
            tkStripes(C.ctx, r[0] - e, r[1] - e, r[2] + 2 * e, r[3] + 2 * e, e, [C.acc, '', '#d9b98a', '', C.acc2, ''], 15 * C.u);
            tkPhoto(C, img, r);
          },
          over: function (C, R) {
            var x = C.ctx, u = C.u, W = C.W, n = R.length, a = R[0], right = R.filter(function (r) { return r[0] + r[2] > W * 0.6; });
            drawHangingOrnament(x, W - 178 * u, 0, 74 * u, 20 * u, C.acc); drawHangingOrnament(x, W - 112 * u, 0, 118 * u, 24 * u, '#d9a93a'); drawHangingOrnament(x, W - 50 * u, 0, 60 * u, 18 * u, C.acc2);
            drawGingerbread(x, a[0] + 6 * u, a[1] + a[3] + 62 * u, 104 * u);
            if (n < 2) return;
            var b = right[right.length > 2 ? 1 : right.length - 1], h = R[n - 1];
            // Candy cane with a bow
            x.save(); x.translate(b[0] + b[2] - 10 * u, b[1] + b[3] + 8 * u); x.rotate(0.24); x.lineCap = 'round';
            var hook = function () { x.beginPath(); x.moveTo(0, 62 * u); x.lineTo(0, -28 * u); x.arc(-19 * u, -28 * u, 19 * u, 0, -Math.PI, true); };
            x.strokeStyle = '#ffffff'; x.lineWidth = 17 * u; hook(); x.stroke(); x.lineCap = 'butt'; x.strokeStyle = C.acc; x.lineWidth = 15 * u; x.setLineDash([9 * u, 10 * u]); hook(); x.stroke(); x.setLineDash([]);
            x.fillStyle = C.acc2; [-1, 1].forEach(function (d) { x.beginPath(); x.moveTo(0, 14 * u); x.lineTo(d * 27 * u, 0); x.lineTo(d * 27 * u, 28 * u); x.closePath(); x.fill(); }); x.beginPath(); x.arc(0, 14 * u, 7 * u, 0, 6.3); x.fill();
            x.restore();
            drawHollyCluster(x, h[0] + 4 * u, h[1] - 6 * u, 48 * u, false);
          }
        },

        // Gold pennants with the year, party poppers and a row of fireworks.
        'tk-pennant': {
          m: 44, t: 304, b: 262, g: 24,
          bg: function (C) {
            var x = C.ctx, u = C.u; x.fillStyle = C.bg; x.fillRect(0, 0, C.W, C.H);
            tkScatter(12, 200, 0, 0, C.W, C.H, function (r, a, b, i) { var q = r() * 6; if (a > C.W * 0.12 && a < C.W * 0.88 && (b < C.st.t * u || b > C.H - C.fb)) return; x.save(); x.translate(a, b); x.rotate(q); x.fillStyle = ['#d9b254', '#f3eee0', '#b98d2f'][i % 3]; x.fillRect(0, 0, (4 + r() * 8) * u, 3 * u); x.restore(); });
          },
          body: function (C) {
            var x = C.ctx, u = C.u, W = C.W, H = C.H, cx = W / 2, f = H - C.fb;
            tkSpaced(C, C.kick.toUpperCase(), cx, 78 * u, 36, tkGold(x, cx - 220 * u, 0, cx + 220 * u, 0), 7);
            var d = npSay(C.year).split(''), n = Math.max(1, d.length), pw = Math.min(112, 460 / n) * u, X = cx - n * pw / 2;
            d.forEach(function (c, i) {
              var a = X + i * pw + 3 * u, w = pw - 6 * u;
              x.fillStyle = tkGold(x, a, 100 * u, a + w, 262 * u); x.beginPath(); x.moveTo(a, 100 * u); x.lineTo(a + w, 100 * u); x.lineTo(a + w, 234 * u); x.lineTo(a + w / 2, 266 * u); x.lineTo(a, 234 * u); x.closePath(); x.fill();
              x.fillStyle = mixHex(C.bg, '#000000', 0.3); x.font = npFont(104 * u, TK_SANS, '700'); x.textAlign = 'center'; x.fillText(c, a + w / 2, 212 * u);
            });
            rtMark(C.year, 180 * u / H);
            tkName(C, cx, f + 88 * u, 62, W - 110 * u, C.ink);
            tkLine(C, C.date, cx, f + 124 * u, C.dateFont, 20, W - 120 * u, C.ink);
            [[0.16, 34, '#d9b254'], [0.39, 27, '#e8e2d2'], [0.61, 34, '#c98a5a'], [0.84, 27, '#d9b254']].forEach(function (b) { occBurst(x, W * b[0], H - 72 * u, b[1] * u, b[2]); });
            [0.275, 0.5, 0.725].forEach(function (p) { [-1, 0, 1].forEach(function (k) { npStar(x, W * p + k * 13 * u, H - 72 * u, 5 * u, 5, 0.45, '#e8e2d2'); }); });
          },
          panel: function (C, b) { TK_STYLES['tk-countdown'].panel(C, b); },
          shot: function (C, img, r) { tkFramed(C, img, r, 3 * C.u, '#c79b3e'); },
          over: function (C, R) {
            var self = this;
            R.forEach(function (r, i) { if (i > 2) return; var d = i % 2 ? 1 : -1; self.pop(C, d < 0 ? r[0] + 16 * C.u : r[0] + r[2] - 16 * C.u, r[1] + r[3] - 6 * C.u, 46 * C.u, d); });
          },
          pop: function (C, px, py, s, d) {
            var x = C.ctx; x.save(); x.translate(px, py); x.scale(-d, 1); x.rotate(-0.12);
            x.fillStyle = tkGold(x, -s, s, s * 0.5, -s * 0.5); x.beginPath(); x.moveTo(-s * 0.7, s * 0.6); x.lineTo(-s * 0.22, -s * 0.52); x.lineTo(s * 0.5, s * 0.16); x.closePath(); x.fill();
            x.strokeStyle = C.bg; x.lineWidth = s * 0.05; [0.35, 0.65].forEach(function (k) { x.beginPath(); x.moveTo(-s * (0.7 - 0.48 * k), s * (0.6 - 1.12 * k)); x.lineTo(-s * (0.7 - 1.2 * k), s * (0.6 - 0.44 * k)); x.stroke(); });
            x.strokeStyle = '#e4bd5c'; x.lineWidth = s * 0.055; x.lineCap = 'round';
            for (var i = 0; i < 6; i++) { var a = -1.5 + i * 0.3, q = s * (0.95 + (i % 2) * 0.32); x.beginPath(); x.moveTo(s * 0.12 + Math.cos(a) * s * 0.42, -s * 0.2 + Math.sin(a) * s * 0.42); x.quadraticCurveTo(s * 0.12 + Math.cos(a + 0.25) * q * 0.75, -s * 0.2 + Math.sin(a + 0.25) * q * 0.75, s * 0.12 + Math.cos(a) * q, -s * 0.2 + Math.sin(a) * q); x.stroke(); npStar(x, s * 0.12 + Math.cos(a) * q * 1.16, -s * 0.2 + Math.sin(a) * q * 1.16, s * 0.07, 5, 0.45, i % 2 ? '#f3eee0' : '#e4bd5c'); }
            x.restore();
          }
        },

        // Black and gold glitter, the year laid over the last photo.
        'tk-countdown': {
          m: 46, t: 46, b: 340, g: 16,
          bg: function (C) {
            var x = C.ctx, u = C.u; x.fillStyle = C.bg; x.fillRect(0, 0, C.W, C.H);
            tkScatter(5, 170, 0, 0, C.W, C.H, function (r, a, b) { x.globalAlpha = 0.25 + r() * 0.6; x.fillStyle = r() > 0.5 ? '#d9b254' : '#8c6a26'; x.beginPath(); x.arc(a, b, (0.8 + r() * 2.4) * u, 0, 6.3); x.fill(); }); x.globalAlpha = 1;
          },
          body: function (C) {
            var x = C.ctx, u = C.u, W = C.W, H = C.H;
            [[36, H - 70 * u, 74], [W - 36 * u, H - 60 * u, 80], [W - 44 * u, H - 236 * u, 48], [44 * u, H - 240 * u, 44]].forEach(function (b, i) {
              x.save(); x.strokeStyle = '#a5802f'; x.globalAlpha = 0.75; x.lineWidth = 2 * u; x.beginPath();
              for (var k = 0; k < 20; k++) { var a = k / 20 * 6.283, p = b[2] * u; x.moveTo(b[0] + Math.cos(a) * p * 0.25, b[1] + Math.sin(a) * p * 0.25); x.lineTo(b[0] + Math.cos(a) * p * (k % 2 ? 0.72 : 1), b[1] + Math.sin(a) * p * (k % 2 ? 0.72 : 1)); }
              x.stroke(); x.restore();
            });
          },
          shot: function (C, img, r, i) {
            var x = C.ctx, e = 6 * C.u;
            tkFramed(C, img, r, e, tkGold(x, r[0], r[1], r[0] + r[2], r[1] + r[3]));
            // Glitter on the rim
            var per = r[2] + r[3];
            tkScatter(31 + i, 90, 0, 0, 1, 1, function (rn, a, b, k) {
              var along = rn() * per * 2, off = (rn() - 0.5) * e * 1.5, s = (1.2 + rn() * 2.6) * C.u, px, py;
              if (along < r[2]) { px = r[0] + along; py = r[1] - e / 2 + off; } else if (along < per) { px = r[0] + r[2] + e / 2 + off; py = r[1] + along - r[2]; } else if (along < per + r[2]) { px = r[0] + along - per; py = r[1] + r[3] + e / 2 + off; } else { px = r[0] - e / 2 + off; py = r[1] + along - per - r[2]; }
              x.fillStyle = k % 3 ? '#ffe9a6' : '#8a6420'; x.fillRect(px, py, s, s);
            });
          },
          over: function (C) {
            var u = C.u, cx = C.W / 2, f = C.H - C.fb, g = tkGold(C.ctx, cx - 160 * u, f, cx + 160 * u, f + 60 * u);
            tkEdged(C, C.year, cx, f + 58 * u, TK_YEAR, 150, C.W - 200 * u, g, C.bg, 26);
            tkEdged(C, "NEW YEAR'S EVE", cx, f + 124 * u, TK_CAPS, 48, C.W - 96 * u, g, C.bg, 12);
            tkEdged(C, C.kick, cx, f + 192 * u, TK_SCRIPT, 76, C.W - 110 * u, '#f7ecd2', C.bg, 10);
            tkEdged(C, C.name, cx, f + 246 * u, C.nameFont, 34 * C.k, C.W - 110 * u, C.ink, C.bg, 10);
            tkLine(C, C.date, cx, f + 284 * u, C.dateFont, 20, C.W - 150 * u, C.ink);
          },
          panel: function (C, b) {
            if (b[2] > b[3] * 4) return tkPanel(C, b, tkGold(C.ctx, b[0] + b[2] * 0.35, b[1], b[0] + b[2] * 0.65, b[1] + b[3]));
            var u = C.u = Math.min(b[3] / 300, b[2] / 480), cx = b[0] + b[2] / 2, y = b[1] + b[3] / 2, g = tkGold(C.ctx, cx - 160 * u, y - 80 * u, cx + 160 * u, y);
            tkEdged(C, C.year, cx, y - 36 * u, TK_YEAR, 128, b[2] - 60 * u, g, C.bg, 14); tkEdged(C, C.kick, cx, y + 34 * u, TK_SCRIPT, 64, b[2] - 60 * u, '#f7ecd2', C.bg, 8);
            tkName(C, cx, y + 86 * u, 34, b[2] - 60 * u, C.ink); tkLine(C, C.date, cx, y + 118 * u, C.dateFont, 20, b[2] - 60 * u, C.ink);
          }
        },

        // One ink on plain paper: big high-contrast year with loops and stars.
        'tk-ink': {
          m: 40, t: 122, b: 372, g: 20,
          body: function (C) {
            var x = C.ctx, u = C.u, W = C.W, H = C.H, cx = W / 2, ink = C.ink, f = H - C.fb;
            var burst = function (bx, by, R, n) { x.strokeStyle = ink; x.lineCap = 'round'; for (var k = 0; k < n; k++) { var a = k / n * 6.283, q = k % 2 ? 0.62 : 1; x.lineWidth = (k % 2 ? 1.6 : 2.6) * u; x.beginPath(); x.moveTo(bx + Math.cos(a) * R * 0.2, by + Math.sin(a) * R * 0.2); x.lineTo(bx + Math.cos(a) * R * q, by + Math.sin(a) * R * q); x.stroke(); if (k % 2) { x.fillStyle = ink; x.beginPath(); x.arc(bx + Math.cos(a) * R * 0.76, by + Math.sin(a) * R * 0.76, 2.6 * u, 0, 6.3); x.fill(); } } };
            burst(76 * u, 60 * u, 56 * u, 24); burst(W - 30 * u, f + 42 * u, 40 * u, 18);
            tkLine(C, C.kick.toUpperCase(), W - 42 * u, 84 * u, TK_SANS, 36, W - 200 * u, ink, 'right');
            var y = f + 146 * u;
            tkEdged(C, C.year, cx, y + 40 * u, TK_YEAR, 206, W - 128 * u, ink, C.bg, 9);
            // A pen flourish under the year, the same on both sides
            [-1, 1].forEach(function (d) {
              x.strokeStyle = ink; x.lineWidth = 2.8 * u; x.lineCap = 'round'; x.beginPath(); x.moveTo(cx + d * 16 * u, y + 82 * u);
              x.bezierCurveTo(cx + d * 60 * u, y + 118 * u, cx + d * 150 * u, y + 112 * u, cx + d * 200 * u, y + 84 * u);
              x.bezierCurveTo(cx + d * 236 * u, y + 62 * u, cx + d * 226 * u, y + 44 * u, cx + d * 208 * u, y + 50 * u);
              x.bezierCurveTo(cx + d * 192 * u, y + 58 * u, cx + d * 202 * u, y + 78 * u, cx + d * 222 * u, y + 74 * u); x.stroke();
              x.lineWidth = 1.6 * u; x.beginPath(); x.moveTo(cx + d * 30 * u, y + 76 * u); x.bezierCurveTo(cx + d * 70 * u, y + 92 * u, cx + d * 120 * u, y + 94 * u, cx + d * 160 * u, y + 78 * u); x.stroke();
            });
            [[0.5, 80, 17], [0.1, -84, 15], [0.06, 116, 11], [0.93, 120, 14], [0.9, -20, 9]].forEach(function (s) { tkGlint(x, W * s[0], y + s[1] * u, s[2] * u, ink); });
            tkName(C, cx, f + 306 * u, 40, W - 100 * u, ink);
            tkLine(C, C.date, cx, f + 338 * u, C.dateFont, 19, W - 120 * u, ink);
          },
          panel: function (C, b) {
            if (b[2] > b[3] * 4) return tkPanel(C, b, C.ink);
            var u = C.u = Math.min(b[3] / 300, b[2] / 480), cx = b[0] + b[2] / 2, y = b[1] + b[3] / 2;
            tkLine(C, C.kick.toUpperCase(), cx, y - 104 * u, TK_SANS, 27, b[2] - 60 * u, C.ink); tkLine(C, C.year, cx, y + 26 * u, TK_YEAR, 146, b[2] - 60 * u, C.ink);
            tkName(C, cx, y + 88 * u, 44, b[2] - 60 * u, C.ink); tkLine(C, C.date, cx, y + 122 * u, C.dateFont, 20, b[2] - 60 * u, C.ink);
          },
          shot: function (C, img, r) { tkFramed(C, img, r, 3.5 * C.u, C.ink); }
        },

        // Midnight blue lights with silver frames and a toast.
        'tk-bluesparkle': {
          m: 54, t: 60, b: 400, g: 30,
          bg: function (C) {
            var x = C.ctx, W = C.W, H = C.H, q = Math.min(W, H) / 600, g = x.createRadialGradient(W / 2, H * 0.45, 0, W / 2, H * 0.45, Math.max(W, H) * 0.7);
            g.addColorStop(0, mixHex(C.bg, '#2f7fe0', 0.28)); g.addColorStop(1, mixHex(C.bg, '#000014', 0.35)); x.fillStyle = g; x.fillRect(0, 0, W, H);
            // Soft lights gather at the edges
            tkScatter(8, 90, 0, 0, W, H, function (r, a, b, i) {
              if (i % 2) { if (r() > 0.5) a = a < W / 2 ? a * 0.25 : W - (W - a) * 0.25; else b = b < H / 2 ? b * 0.2 : H - (H - b) * 0.2; }
              x.globalAlpha = 0.1 + r() * 0.32; x.fillStyle = ['#5cc3ff', '#9fdcff', '#3d86f0', '#ffffff'][i % 4]; x.beginPath(); x.arc(a, b, (4 + r() * r() * 26) * q, 0, 6.3); x.fill();
            });
            x.globalAlpha = 1; x.fillStyle = 'rgba(255,255,255,0.85)'; tkScatter(9, 130, 0, 0, W, H, function (r, a, b) { var s = (0.8 + r() * 1.8) * q; x.fillRect(a, b, s, s); });
            [[0.05, 0.09, 50], [0.95, 0.05, 40], [0.04, 0.93, 54], [0.5, 0.03, 26], [0.96, 0.6, 36], [0.52, 0.97, 24]].forEach(function (s) { x.globalAlpha = 0.9; tkGlint(x, W * s[0], H * s[1], s[2] * q, '#e9f7ff'); }); x.globalAlpha = 1;
          },
          body: function (C) { this.panel(C, [C.W * 0.06, C.H - C.fb + 10 * C.u, C.W * 0.88, C.fb - 40 * C.u]); },
          panel: function (C, b) {
            if (b[2] > b[3] * 4) return tkPanel(C, b, '#ffffff');
            var x = C.ctx, u = Math.min(b[3] / 350, b[2] / 520), k = C.u, X = b[0], cx = X + b[2] * 0.4, w = b[2] * 0.78, y = b[1] + b[3] / 2;
            C.u = u;
            var sil = x.createLinearGradient(cx - w / 2, y, cx + w / 2, y + 60 * u); sil.addColorStop(0, '#ffffff'); sil.addColorStop(0.35, '#b9cbe0'); sil.addColorStop(0.6, '#ffffff'); sil.addColorStop(1, '#a9bdd6');
            var hw = tkLine(C, 'HAPPY', cx, y - 122 * u, TK_CAPS, 32, w * 0.4, '#ffffff') * 2;
            [-1, 1].forEach(function (d) { npRule(x, d < 0 ? cx - hw - 78 * u : cx + hw + 8 * u, y - 134 * u, 70 * u, 2 * u, '#cfe3ff'); });
            tkLine(C, C.kick, cx, y - 34 * u, TK_SCRIPT, 82, w * 0.92, '#ffffff');
            tkLine(C, C.year, cx, y + 66 * u, TK_YEAR, 96, w * 0.75, sil);
            tkLine(C, C.name, cx, y + 112 * u, C.nameFont, 36 * C.k, w, C.ink); tkLine(C, C.dateShort, cx, y + 142 * u, C.dateFont, 20, w * 0.8, C.ink);
            tkFlute(x, X + b[2] * 0.85, y + 44 * u, 122 * u, -0.16); tkFlute(x, X + b[2] * 0.96, y + 54 * u, 118 * u, 0.2);
            C.u = k;
          },
          shot: function (C, img, r) {
            var x = C.ctx, g = x.createLinearGradient(r[0], r[1], r[0] + r[2], r[1] + r[3]);
            g.addColorStop(0, '#f4f7fb'); g.addColorStop(0.45, '#a9b6c6'); g.addColorStop(0.6, '#ffffff'); g.addColorStop(1, '#93a3b6');
            tkFramed(C, img, r, 6 * C.u, g);
          }
        }
      };
      TK_STYLES['tk-paper'] = TK_STYLES['tk-ink'];     // the same drawing, dark on light

      // Aged paper for the newspaper strips.
      function tkPaper(C) {
        var x = C.ctx, W = C.W, H = C.H, m = Math.max(W, H), g = x.createRadialGradient(W / 2, H / 2, m * 0.2, W / 2, H / 2, m * 0.62);
        x.fillStyle = C.bg; x.fillRect(0, 0, W, H);
        g.addColorStop(0, 'rgba(110,90,60,0)'); g.addColorStop(1, 'rgba(110,90,60,0.14)'); x.fillStyle = g; x.fillRect(0, 0, W, H);
        x.fillStyle = 'rgba(80,65,45,0.10)'; tkScatter(63, 260, 0, 0, W, H, function (r, a, b) { x.fillRect(a, b, (1 + r() * 2.4) * C.u, (1 + r() * 1.6) * C.u); });
      }

      // Which layouts these designs draw themselves. (A GIF in Solo follows the guest's shot, see gifShapeAspect: handled below.)
      function tkDraws(ld) {
        return !!(ld && (ld.kind === 'strip' || ld.kind === 'sheet' || ld.kind === 'polaroid' || ld.kind === 'landscape')) && !!tkStyleId() &&
          !(backdropPreset === 'custom' && typeof backgroundImg !== 'undefined' && backgroundImg);
      }
      function composeTicket(layoutKey, targetCanvas, shots) {
        var ld = layoutDef(layoutKey), id = tkStyleId(), st = TK_STYLES[id], land = ld.kind === 'landscape', strip = ld.kind === 'strip';
        var W = land ? 1800 : strip ? 600 : 1200, H = land ? 1200 : layoutKey === 'stripxl' ? 2400 : 1800, u = strip ? 1 : land ? 1.3 : 1.25;
        var rows = strip ? Array.from({ length: shotsNeeded(layoutKey) }, function () { return [1, 1]; }) : SHEET_ROWS[layoutKey] || SHEET_ROWS.grid4;
        var X = st.m * u, w = W - 2 * X, top = st.t * u, foot = st.b * u;
        if (layoutKey === 'solo' && gifShapeAspect > 0) H = Math.round(top + foot + w / gifShapeAspect);
        var sc = offlineOutputScale(targetCanvas, ld.kind === 'polaroid' ? 'sheet' : ld.kind);
        targetCanvas.width = rtLog ? 1 : Math.round(W * sc); targetCanvas.height = rtLog ? 1 : Math.round(H * sc);
        var x = targetCanvas.getContext('2d');
        x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
        currentFrameColor = frameColorFor();
        tkFonts();
        var dates = npDates(), num = sessionNumber || 1, name = (labelInput.value || '').trim(), kick = (kickerText || '').trim();
        var no = '#' + String(rtLog || (typeof setupPreviewCanvas !== 'undefined' && targetCanvas === setupPreviewCanvas) ? rtNextNo() : printedNo(num)).padStart(4, '0');
        if (titleUpper) name = name.toUpperCase();
        var C = {
          ctx: x, W: W, H: H, u: u, k: titleSizeMultiplier || 1, st: st, strip: strip, rows: rows, fb: foot, shots: shots || [],
          bg: backdropBaseColor(), ink: textColor, frame: currentFrameColor, card: apal('card', ''), acc: apal('acc', textColor), acc2: apal('acc2', textColor),
          name: name, kick: kick, nameFont: currentFont, dateFont: currentDateFont, date: dates.long, dateShort: dates.short,
          time: receiptTime(sessionNumber || 0).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }).toUpperCase(), no: no, year: tkYear(), seed: num
        };
        npOwn = Object.create(null); npW = W; npH = H;
        [name, kick].forEach(npMine);
        rtStart(id, { no: no, num: no.slice(1), date: dates.long, dateshort: dates.short, time: C.time, line: kick, name: name });
        x.save();
        if (sc !== 1) x.scale(sc, sc);
        x.textBaseline = 'alphabetic'; x.textAlign = 'center';
        // The background: the design's own, unless the renter picked another backdrop. Picked elements (snow, confetti...) go on top of it.
        if (backdropPreset !== 'none' && backdropPreset !== 'custom') drawBackdrop(x, W, H);
        else {
          if (st.bg) st.bg(C); else { x.fillStyle = C.bg; x.fillRect(0, 0, W, H); }
          var el = elementsChoice !== 'auto' && ELEMENT_SETS[elementsChoice];
          if (el) { x.save(); el(x, W, H, buildPalette(C.bg)); x.restore(); }
        }
        if (land) {
          var L = landscapeCells(layoutKey, W, H), e = 14;
          L.shots.forEach(function (c, i) { st.shot(C, C.shots[i], [c.x + e, c.y + e, c.w - 2 * e, c.h - 2 * e], i); });
          var t = L.title; (st.panel || tkPanel).call(st, C, [t.x + e, t.y + e, t.w - 2 * e, t.h - 2 * e]);
        } else {
          st.body(C);
          var R = tkCells(C, X, top, w, H - top - foot, st.g * u);
          R.forEach(function (r, i) { st.shot(C, C.shots[i], r, i); });
          if (st.over) st.over(C, R);
        }
        x.restore();
        if (rtLog) return targetCanvas;
        if (!targetCanvas._skipDecor) {
          if (typeof pbCaptureDecorBase === 'function') pbCaptureDecorBase(targetCanvas, layoutKey, shots, '', false);
          if (typeof drawDecorLayer === 'function') drawDecorLayer(x, targetCanvas.width, targetCanvas.height);
        }
        return targetCanvas;
      }
      Object.keys(TK_STYLES).forEach(function (k) { if (ART_KEYS.indexOf(k) < 0) ART_KEYS.push(k); });
