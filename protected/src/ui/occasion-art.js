      // =====================================================================
      // Decorations for the occasion designs: bunting and string lights across the top (they get their own
      // room above the photos, see themeArtTop), and small pairs for the two ends of the name area.
      // All drawn in code, so they print sharp at any size. Colours come from artPal.a / b / c.
      // =====================================================================
      var OCC_TOP_ART = ['bunting', 'stringlights'];
      var OCC_SIDE_ART = ['heartpairs', 'candles', 'presents', 'fireworks', 'cupcakes', 'snowman', 'santahat', 'envelopes', 'clocks', 'partyhats', 'balloonpair'];

      function occHeart(ctx, x, y, s, color) {
        ctx.save(); ctx.translate(x, y); ctx.fillStyle = color; heartPath(ctx, s); ctx.fill(); ctx.restore();
      }
      function occBurst(ctx, x, y, r, color) {
        ctx.save(); ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineCap = 'round'; ctx.lineWidth = Math.max(1.5, r * 0.07);
        for (var i = 0; i < 14; i++) {
          var a = i / 14 * Math.PI * 2, inner = i % 2 ? 0.5 : 0.3, outer = i % 2 ? 0.82 : 1;
          ctx.beginPath(); ctx.moveTo(x + Math.cos(a) * r * inner, y + Math.sin(a) * r * inner); ctx.lineTo(x + Math.cos(a) * r * outer, y + Math.sin(a) * r * outer); ctx.stroke();
          ctx.beginPath(); ctx.arc(x + Math.cos(a) * r * (outer + 0.13), y + Math.sin(a) * r * (outer + 0.13), r * 0.05, 0, Math.PI * 2); ctx.fill();
        }
        ctx.restore();
      }
      function occBunting(ctx, W, ah) {
        var cols = [apal('a', '#e85d75'), apal('b', '#f6c453'), apal('c', '#4fb3bf')];
        var n = 12, sag = ah * 0.2;
        ctx.save();
        for (var half = 0; half < 2; half++) {
          var x0 = half * W / 2, x1 = x0 + W / 2;
          ctx.strokeStyle = apal('line', '#8a6a4a'); ctx.lineWidth = Math.max(1.5, W * 0.003);
          ctx.beginPath(); ctx.moveTo(x0, ah * 0.12); ctx.quadraticCurveTo((x0 + x1) / 2, ah * 0.12 + sag * 2, x1, ah * 0.12); ctx.stroke();
          for (var i = 0; i < n / 2; i++) {
            var t = (i + 0.5) / (n / 2), px = x0 + (x1 - x0) * t, py = ah * 0.12 + 4 * sag * t * (1 - t), fw = W / n * 0.66;
            ctx.fillStyle = cols[(i + half * (n / 2)) % cols.length];
            ctx.beginPath(); ctx.moveTo(px - fw / 2, py); ctx.lineTo(px + fw / 2, py); ctx.lineTo(px, py + ah * 0.6); ctx.closePath(); ctx.fill();
          }
        }
        ctx.restore();
      }
      function occStringLights(ctx, W, ah) {
        var cols = [apal('a', '#ffd35c'), apal('b', '#ff6b6b'), apal('c', '#6ee7a8')];
        var spans = 3, sw = W / spans, n = 0;
        ctx.save();
        for (var s = 0; s < spans; s++) {
          var x0 = s * sw;
          ctx.strokeStyle = apal('line', '#3c4a44'); ctx.lineWidth = Math.max(1.5, W * 0.003);
          ctx.beginPath(); ctx.moveTo(x0, ah * 0.1); ctx.quadraticCurveTo(x0 + sw / 2, ah * 0.62, x0 + sw, ah * 0.1); ctx.stroke();
          for (var i = 1; i <= 4; i++) {
            var t = i / 5, px = x0 + sw * t, py = ah * 0.1 + 2 * (1 - t) * t * ah * 0.52, r = ah * 0.14, col = cols[n++ % cols.length];
            var g = ctx.createRadialGradient(px, py + r * 1.2, 0, px, py + r * 1.2, r * 2.4);
            g.addColorStop(0, col); g.addColorStop(0.35, col); g.addColorStop(1, 'rgba(255,255,255,0)');
            ctx.globalAlpha = 0.45; ctx.fillStyle = g; ctx.beginPath(); ctx.arc(px, py + r * 1.2, r * 2.4, 0, Math.PI * 2); ctx.fill();
            ctx.globalAlpha = 1; ctx.fillStyle = apal('line', '#3c4a44'); ctx.fillRect(px - r * 0.34, py, r * 0.68, r * 0.55);
            ctx.fillStyle = col; ctx.beginPath(); ctx.ellipse(px, py + r * 1.35, r * 0.62, r * 0.9, 0, 0, Math.PI * 2); ctx.fill();
          }
        }
        ctx.restore();
      }
      // One side decoration, centred on (x, y) with radius r. flip mirrors the right-hand one.
      function occSide(ctx, kind, x, y, r, flip) {
        var a = apal('a', '#e85d75'), b = apal('b', '#f6c453'), c = apal('c', '#4fb3bf');
        ctx.save(); ctx.translate(x, y); if (flip) ctx.scale(-1, 1);
        ctx.lineJoin = 'round'; ctx.lineCap = 'round';
        var box = function (bx, by, bw, bh, col, rib) {
          ctx.fillStyle = col; ctx.fillRect(bx, by, bw, bh);
          ctx.fillStyle = rib; ctx.fillRect(bx + bw * 0.42, by, bw * 0.16, bh); ctx.fillRect(bx - bw * 0.05, by, bw * 1.1, bh * 0.18);
          ctx.strokeStyle = rib; ctx.lineWidth = Math.max(2, r * 0.07);
          ctx.beginPath(); ctx.ellipse(bx + bw * 0.38, by - bh * 0.1, bw * 0.13, bh * 0.1, 0.5, 0, Math.PI * 2); ctx.ellipse(bx + bw * 0.62, by - bh * 0.1, bw * 0.13, bh * 0.1, -0.5, 0, Math.PI * 2); ctx.stroke();
        };
        if (kind === 'heartpairs') {
          ctx.rotate(-0.18); occHeart(ctx, -r * 0.18, -r * 0.05, r * 1.25, a);
          ctx.rotate(0.36); occHeart(ctx, r * 0.52, r * 0.42, r * 0.75, b); occHeart(ctx, r * 0.45, -r * 0.62, r * 0.42, c);
        } else if (kind === 'candles') {
          [[-0.55, a, 0.95], [0, b, 1.15], [0.55, c, 0.85]].forEach(function (d) {
            var cw = r * 0.3, chh = r * d[2], cx = d[0] * r - cw / 2, cy = r * 0.85 - chh;
            ctx.fillStyle = d[1]; ctx.fillRect(cx, cy, cw, chh);
            ctx.strokeStyle = '#ffffff'; ctx.lineWidth = Math.max(1.5, r * 0.06);
            for (var k = 0.2; k < 1; k += 0.27) { ctx.beginPath(); ctx.moveTo(cx, cy + chh * k); ctx.lineTo(cx + cw, cy + chh * k - cw * 0.5); ctx.stroke(); }
            var fx = d[0] * r, fy = cy - r * 0.26;
            ctx.fillStyle = '#ff9d2e'; ctx.beginPath(); ctx.moveTo(fx, fy - r * 0.26); ctx.quadraticCurveTo(fx + r * 0.2, fy + r * 0.08, fx, fy + r * 0.14); ctx.quadraticCurveTo(fx - r * 0.2, fy + r * 0.08, fx, fy - r * 0.26); ctx.fill();
            ctx.fillStyle = '#ffe58a'; ctx.beginPath(); ctx.ellipse(fx, fy + r * 0.03, r * 0.055, r * 0.09, 0, 0, Math.PI * 2); ctx.fill();
          });
        } else if (kind === 'presents') {
          box(-r * 0.95, -r * 0.05, r * 1.05, r * 0.95, a, b);
          box(r * 0.2, r * 0.3, r * 0.72, r * 0.6, c, '#ffffff');
        } else if (kind === 'fireworks') {
          occBurst(ctx, -r * 0.1, -r * 0.05, r * 0.82, a); occBurst(ctx, r * 0.62, r * 0.55, r * 0.42, b); occBurst(ctx, r * 0.5, -r * 0.68, r * 0.34, c);
        } else if (kind === 'cupcakes') {
          ctx.fillStyle = b; ctx.beginPath(); ctx.moveTo(-r * 0.6, r * 0.15); ctx.lineTo(r * 0.6, r * 0.15); ctx.lineTo(r * 0.45, r * 0.9); ctx.lineTo(-r * 0.45, r * 0.9); ctx.closePath(); ctx.fill();
          ctx.strokeStyle = 'rgba(0,0,0,0.18)'; ctx.lineWidth = Math.max(1, r * 0.05);
          [-0.3, 0, 0.3].forEach(function (k) { ctx.beginPath(); ctx.moveTo(k * r * 1.25, r * 0.15); ctx.lineTo(k * r, r * 0.9); ctx.stroke(); });
          ctx.fillStyle = a;
          [[-0.38, 0.05, 0.34], [0.38, 0.05, 0.34], [0, 0.02, 0.4], [-0.18, -0.28, 0.32], [0.18, -0.28, 0.32], [0, -0.5, 0.25]].forEach(function (p) { ctx.beginPath(); ctx.arc(p[0] * r, p[1] * r, p[2] * r, 0, Math.PI * 2); ctx.fill(); });
          ctx.fillStyle = '#d62839'; ctx.beginPath(); ctx.arc(0, -r * 0.8, r * 0.16, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = c; [[-0.2, -0.15], [0.22, -0.05], [-0.05, -0.38], [0.1, -0.2]].forEach(function (p) { ctx.fillRect(p[0] * r, p[1] * r, r * 0.11, r * 0.05); });
        } else if (kind === 'snowman') {
          ctx.fillStyle = '#ffffff'; ctx.strokeStyle = '#8fb3c9'; ctx.lineWidth = Math.max(1.5, r * 0.05);
          [[0, 0.5, 0.45], [0, -0.14, 0.33], [0, -0.62, 0.24]].forEach(function (p) { ctx.beginPath(); ctx.arc(p[0] * r, p[1] * r, p[2] * r, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); });
          ctx.strokeStyle = '#7a5230'; ctx.lineWidth = Math.max(2, r * 0.06);
          ctx.beginPath(); ctx.moveTo(-r * 0.3, -r * 0.18); ctx.lineTo(-r * 0.78, -r * 0.42); ctx.moveTo(r * 0.3, -r * 0.18); ctx.lineTo(r * 0.78, -r * 0.42); ctx.stroke();
          ctx.fillStyle = '#c62828'; ctx.fillRect(-r * 0.27, -r * 0.45, r * 0.54, r * 0.13); ctx.fillRect(r * 0.08, -r * 0.4, r * 0.13, r * 0.38);
          ctx.fillStyle = '#1d1d1f'; ctx.fillRect(-r * 0.2, -r * 0.98, r * 0.4, r * 0.24); ctx.fillRect(-r * 0.3, -r * 0.78, r * 0.6, r * 0.07);
          [[-0.08, -0.66], [0.08, -0.66], [0, -0.2], [0, 0], [0, 0.34]].forEach(function (p) { ctx.beginPath(); ctx.arc(p[0] * r, p[1] * r, r * 0.04, 0, Math.PI * 2); ctx.fill(); });
          ctx.fillStyle = '#f28c28'; ctx.beginPath(); ctx.moveTo(0, -r * 0.6); ctx.lineTo(r * 0.26, -r * 0.55); ctx.lineTo(0, -r * 0.52); ctx.closePath(); ctx.fill();
        } else if (kind === 'santahat') {
          ctx.rotate(-0.12);
          ctx.fillStyle = '#d3222f'; ctx.strokeStyle = '#ffffff'; ctx.lineWidth = Math.max(2, r * 0.08);
          ctx.beginPath(); ctx.moveTo(-r * 0.75, r * 0.42); ctx.quadraticCurveTo(-r * 0.35, -r * 0.95, r * 0.35, -r * 0.7); ctx.quadraticCurveTo(r * 0.85, -r * 0.5, r * 0.82, r * 0.12); ctx.quadraticCurveTo(r * 0.55, -r * 0.3, r * 0.38, -r * 0.2); ctx.lineTo(r * 0.6, r * 0.42); ctx.closePath(); ctx.stroke(); ctx.fill();
          ctx.fillStyle = '#ffffff'; ctx.strokeStyle = '#d8d2c8'; ctx.lineWidth = Math.max(1, r * 0.04);
          roundRect(ctx, -r * 0.9, r * 0.32, r * 1.65, r * 0.34, r * 0.17); ctx.fill(); ctx.stroke();
          ctx.beginPath(); ctx.arc(r * 0.82, r * 0.18, r * 0.2, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        } else if (kind === 'envelopes') {
          ctx.rotate(-0.14);
          ctx.fillStyle = '#fff8f0'; ctx.strokeStyle = a; ctx.lineWidth = Math.max(2, r * 0.07);
          ctx.beginPath(); ctx.rect(-r * 0.9, -r * 0.55, r * 1.8, r * 1.15); ctx.fill(); ctx.stroke();
          ctx.beginPath(); ctx.moveTo(-r * 0.9, -r * 0.55); ctx.lineTo(0, r * 0.14); ctx.lineTo(r * 0.9, -r * 0.55); ctx.stroke();
          occHeart(ctx, 0, r * 0.14, r * 0.55, a); occHeart(ctx, r * 0.7, -r * 0.82, r * 0.36, b);
        } else if (kind === 'clocks') {
          ctx.fillStyle = '#fffaf0'; ctx.beginPath(); ctx.arc(0, 0, r * 0.82, 0, Math.PI * 2); ctx.fill();
          ctx.strokeStyle = b; ctx.lineWidth = Math.max(3, r * 0.11); ctx.stroke();
          ctx.strokeStyle = '#1b1a26'; ctx.lineWidth = Math.max(1.5, r * 0.045);
          for (var h = 0; h < 12; h++) { var an = h / 12 * Math.PI * 2; ctx.beginPath(); ctx.moveTo(Math.cos(an) * r * 0.6, Math.sin(an) * r * 0.6); ctx.lineTo(Math.cos(an) * r * 0.7, Math.sin(an) * r * 0.7); ctx.stroke(); }
          // Five to midnight.
          ctx.lineWidth = Math.max(2, r * 0.09); ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, -r * 0.42); ctx.stroke();
          ctx.lineWidth = Math.max(1.5, r * 0.06); ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(-Math.sin(Math.PI / 6) * r * 0.6, -Math.cos(Math.PI / 6) * r * 0.6); ctx.stroke();
          ctx.fillStyle = a; ctx.beginPath(); ctx.arc(0, 0, r * 0.08, 0, Math.PI * 2); ctx.fill();
        } else if (kind === 'partyhats') {
          ctx.rotate(-0.2);
          ctx.fillStyle = a; ctx.beginPath(); ctx.moveTo(0, -r * 0.85); ctx.lineTo(r * 0.6, r * 0.75); ctx.lineTo(-r * 0.6, r * 0.75); ctx.closePath(); ctx.fill();
          ctx.save(); ctx.clip(); ctx.strokeStyle = b; ctx.lineWidth = r * 0.17;
          [-0.35, 0.1, 0.55].forEach(function (k) { ctx.beginPath(); ctx.moveTo(-r, k * r + r * 0.3); ctx.lineTo(r, k * r - r * 0.3); ctx.stroke(); });
          ctx.restore();
          ctx.fillStyle = c; ctx.beginPath(); ctx.arc(0, -r * 0.88, r * 0.17, 0, Math.PI * 2); ctx.fill();
          for (var p2 = 0; p2 < 7; p2++) { ctx.beginPath(); ctx.arc(-r * 0.55 + p2 * r * 0.183, r * 0.76, r * 0.11, 0, Math.PI * 2); ctx.fill(); }
        } else if (kind === 'balloonpair') {
          [[-0.3, -0.22, a, -0.12], [0.36, -0.36, b, 0.14], [0.08, 0.14, c, 0]].forEach(function (d) {
            ctx.strokeStyle = apal('line', '#8a8a8a'); ctx.lineWidth = Math.max(1, r * 0.035);
            ctx.beginPath(); ctx.moveTo(d[0] * r, d[1] * r + r * 0.4); ctx.quadraticCurveTo(d[0] * r * 0.3 - r * 0.15, r * 0.7, 0, r); ctx.stroke();
            ctx.fillStyle = d[2]; ctx.beginPath(); ctx.ellipse(d[0] * r, d[1] * r, r * 0.32, r * 0.42, d[3], 0, Math.PI * 2); ctx.fill();
            ctx.fillStyle = 'rgba(255,255,255,0.5)'; ctx.beginPath(); ctx.ellipse(d[0] * r - r * 0.12, d[1] * r - r * 0.16, r * 0.07, r * 0.12, 0.5, 0, Math.PI * 2); ctx.fill();
          });
        }
        ctx.restore();
      }
      function hasOccSideArt() { return OCC_SIDE_ART.some(function (k) { return themeArt.indexOf(k) >= 0; }); }
      function drawOccasionArt(ctx, W, H, band) {
        if (themeArt.indexOf('bunting') >= 0) occBunting(ctx, W, themeArtTop(W));
        if (themeArt.indexOf('stringlights') >= 0) occStringLights(ctx, W, themeArtTop(W));
        var kinds = themeArt.filter(function (k) { return OCC_SIDE_ART.indexOf(k) >= 0; });
        if (!kinds.length) return;
        // A tall name area (strips, the corner panel of some landscape layouts) has room under the name, so the
        // pair goes into its bottom corners. A wide one has room at its two ends.
        var tall = band.h > band.w * 0.42;
        var r = Math.min(band.h * 0.3, band.w * (tall ? 0.075 : 0.082));
        var y = tall ? band.y + band.h - r * 1.25 : band.y + band.h * 0.5;
        occSide(ctx, kinds[0], band.x + r * 1.25, y, r, false);
        occSide(ctx, kinds[1] || kinds[0], band.x + band.w - r * 1.25, y, r, true);
      }
      OCC_TOP_ART.concat(OCC_SIDE_ART).forEach(function (k) { if (ART_KEYS.indexOf(k) < 0) ART_KEYS.push(k); });
