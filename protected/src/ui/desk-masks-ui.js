      // ---- Photographer Desk: the Masks panel and drawing masks on the photo (engine in ui/desk-masks.js) ----
      // deskEd.adj.mk holds the masks being edited; deskEd.mSel is the one picked, deskEd.mShow its red overlay.
      var DESK_MASK_ADD = [
        ['p0', '👤 Person', 'Picks the people in the photo (AI). Brighten faces, add warmth to skin.'],
        ['p1', '🏞 Background', 'Everything except the people (AI). Darken or calm a busy venue.'],
        ['b', '🖌 Brush', 'Paint where the change goes.'],
        ['r', '◯ Radial', 'An oval: spotlight a face, or Invert it for a vignette.'],
        ['l', '▤ Linear', 'A straight fade: a darker sky, ceiling or floor.'],
        ['c', '🎨 Colour', 'Tap a colour in the photo; every similar colour is picked.'],
        ['y', '☀ Brightness', 'Tap a spot; every part just as bright is picked.']
      ];
      var DESK_MASK_HINT = {
        p: 'The people are found by the booth’s AI. Move the sliders below to change only them.',
        b: 'Paint on the photo. Erase takes paint away. Size and Feather change the next strokes.',
        r: 'Drag inside the oval to move it, drag its edge to resize, or drag outside to draw a new one.',
        l: 'Drag on the photo from where the change is strongest to where it should fade out.',
        c: 'Tap the photo on the colour you want (a dress, a wall). Range picks more or fewer similar colours.',
        y: 'Tap a spot to pick parts just as bright, or set Darkest / Brightest.'
      };
      function deskEdMasks() { if (!Array.isArray(deskEd.adj.mk)) deskEd.adj.mk = []; return deskEd.adj.mk; }
      function deskEdMaskSel() { var l = deskEd.adj && deskEd.adj.mk; return (Array.isArray(l) && deskEd.mSel >= 0 && l[deskEd.mSel]) || null; }
      function deskEdMaskAdd(kind) {
        var list = deskEdMasks();
        if (list.length >= DESK_MASK_MAX) { showToast('Up to ' + DESK_MASK_MAX + ' masks on one photo.', 3000); return; }
        var t = kind.charAt(0), m = { t: t, a: {} };
        if (kind === 'p1') m.i = 1;
        if (t === 'b') m.s = [];
        if (t === 'r') { m.x = 0.5; m.y = 0.42; m.rx = 0.2; m.ry = 0.28; m.f = 50; }
        if (t === 'l') { m.x0 = 0.5; m.y0 = 0; m.x1 = 0.5; m.y1 = 0.45; }
        if (t === 'c') { m.col = null; m.tol = 30; }
        if (t === 'y') { m.lo = 70; m.hi = 100; }
        list.push(m);
        deskEd.mSel = list.length - 1; deskEd.mShow = true;
        if (t === 'p') deskMaskWantSeg(true);
        deskEdMaskUi(true); deskEdSync(); deskEdSchedule();
      }
      function deskEdMaskSlider(id, label, min, max, val, fmt, onInput) {
        var row = document.createElement('div'); row.className = 'de-row';
        row.innerHTML = '<div class="de-lbl"><span></span><b id="' + id + 'V"></b></div><input type="range" id="' + id + '" min="' + min + '" max="' + max + '" step="1">';
        row.querySelector('span').textContent = label;
        var inp = row.querySelector('input'), out = row.querySelector('b');
        var fill = function (v) { if (typeof deskEdTrackFill === 'function') deskEdTrackFill(inp, v, min, max); };
        inp.value = String(val); out.textContent = fmt(val); fill(val);
        inp.addEventListener('input', function () { var v = Number(inp.value) || 0; out.textContent = fmt(v); fill(v); onInput(v); });
        inp.addEventListener('dblclick', function () { inp.value = '0'; out.textContent = fmt(0); fill(0); onInput(0); });
        return row;
      }
      function deskEdMaskFmt(k) { return function (v) { return (k === 'sp' || k === 'n') ? (v > 0 ? v + '%' : 'Off') : ((v > 0 ? '+' : '') + v); }; }
      // Rebuilds the list (always) and the picked mask's controls (when rebuild, or when another mask was picked).
      function deskEdMaskUi(rebuild) {
        var listEl = document.getElementById('deskEdMaskList'), panel = document.getElementById('deskEdMaskPanel');
        if (!listEl || !panel || !deskEd.adj) return;
        var list = Array.isArray(deskEd.adj.mk) ? deskEd.adj.mk : [];
        if (deskEd.mSel >= list.length) deskEd.mSel = list.length - 1;
        listEl.innerHTML = '';
        list.forEach(function (m, i) {
          var b = document.createElement('button'); b.type = 'button'; b.className = 'desk-btn' + (i === deskEd.mSel ? ' active' : '');
          var used = !!deskMaskClean(m, true);
          b.textContent = (i + 1) + ' · ' + deskMaskName(m) + (used ? '' : ' (no change yet)');
          b.setAttribute('aria-pressed', i === deskEd.mSel ? 'true' : 'false');
          b.addEventListener('click', function () { deskEd.mSel = (deskEd.mSel === i) ? -1 : i; deskEd.mShow = deskEd.mSel >= 0; deskEdMaskUi(true); deskEdSchedule(); });
          listEl.appendChild(b);
        });
        var m = deskEdMaskSel();
        panel.hidden = !m;
        deskEdCv.style.touchAction = (m && 'brlcy'.indexOf(m.t) >= 0) ? 'none' : '';
        deskEdCv.style.cursor = (m && 'brlcy'.indexOf(m.t) >= 0) ? 'crosshair' : '';
        if (!m) { deskEd.mUiFor = null; return; }
        var key = deskEd.mSel + ':' + m.t;
        var status = document.getElementById('deskEdMaskStatus');
        if (rebuild || deskEd.mUiFor !== key || !status) {
          deskEd.mUiFor = key;
          panel.innerHTML = '';
          var row = document.createElement('div'); row.style.cssText = 'display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin:4px 0 6px;';
          var inv = document.createElement('label'); inv.className = 'de-auto-chk'; inv.style.margin = '0';
          inv.innerHTML = '<input type="checkbox" id="deskEdMaskInv"><span>Invert</span>';
          inv.title = 'Swap the picked and the not-picked parts';
          inv.querySelector('input').addEventListener('change', function (e) { var s = deskEdMaskSel(); if (!s) return; if (e.target.checked) s.i = 1; else delete s.i; deskEdMaskUi(false); deskEdSync(); deskEdSchedule(); });
          row.appendChild(inv);
          var show = document.createElement('button'); show.type = 'button'; show.className = 'desk-btn'; show.id = 'deskEdMaskShow';
          show.addEventListener('click', function () { deskEd.mShow = !deskEd.mShow; deskEdMaskUi(false); deskEdSchedule(); });
          row.appendChild(show);
          if (m.t === 'b') {
            var er = document.createElement('button'); er.type = 'button'; er.className = 'desk-btn'; er.id = 'deskEdMaskErase';
            er.addEventListener('click', function () { deskEd.brush.e = !deskEd.brush.e; deskEdMaskUi(false); });
            row.appendChild(er);
            var un = document.createElement('button'); un.type = 'button'; un.className = 'desk-btn'; un.textContent = '↶ Undo stroke';
            un.addEventListener('click', function () { var s = deskEdMaskSel(); if (s && s.s && s.s.length) { s.s.pop(); deskEdMaskUi(false); deskEdSync(); deskEdSchedule(); } });
            row.appendChild(un);
          }
          var del = document.createElement('button'); del.type = 'button'; del.className = 'desk-btn'; del.textContent = '🗑 Delete mask';
          del.addEventListener('click', function () {
            var l = deskEdMasks(); if (deskEd.mSel < 0) return;
            l.splice(deskEd.mSel, 1); deskEd.mSel = l.length ? Math.min(deskEd.mSel, l.length - 1) : -1;
            if (!l.length) delete deskEd.adj.mk;
            deskEdMaskUi(true); deskEdSync(); deskEdSchedule();
          });
          row.appendChild(del);
          panel.appendChild(row);
          var hint = document.createElement('div'); hint.className = 'de-note'; hint.id = 'deskEdMaskStatus'; hint.style.margin = '0 0 6px';
          panel.appendChild(hint);
          var tool = document.createElement('div');
          function setM(k) { return function (v) { var s = deskEdMaskSel(); if (!s) return; s[k] = v; deskEdSync(); deskEdSchedule(); }; }
          var pct = function (v) { return v + '%'; };
          if (m.t === 'b') {
            tool.appendChild(deskEdMaskSlider('deskEdMaskBSize', 'Brush size', 1, 40, Math.round(deskEd.brush.r * 200), pct, function (v) { deskEd.brush.r = Math.max(1, v) / 200; deskEdSchedule(); }));
            tool.appendChild(deskEdMaskSlider('deskEdMaskBFeather', 'Feather (soft edge)', 0, 100, deskEd.brush.f, pct, function (v) { deskEd.brush.f = v; deskEdSchedule(); }));
          } else if (m.t === 'r') {
            tool.appendChild(deskEdMaskSlider('deskEdMaskRF', 'Feather (soft edge)', 0, 100, m.f || 0, pct, setM('f')));
          } else if (m.t === 'c') {
            tool.appendChild(deskEdMaskSlider('deskEdMaskCTol', 'Range (how similar)', 0, 100, m.tol == null ? 30 : m.tol, pct, setM('tol')));
          } else if (m.t === 'y') {
            tool.appendChild(deskEdMaskSlider('deskEdMaskYLo', 'Darkest', 0, 100, m.lo || 0, pct, setM('lo')));
            tool.appendChild(deskEdMaskSlider('deskEdMaskYHi', 'Brightest', 0, 100, m.hi == null ? 100 : m.hi, pct, setM('hi')));
          }
          panel.appendChild(tool);
          var adjBox = document.createElement('div'); adjBox.style.cssText = 'border-top:1px solid rgba(0,0,0,.08);margin-top:6px;padding-top:4px;';
          var cap = document.createElement('div'); cap.className = 'de-note'; cap.style.margin = '0 0 2px'; cap.textContent = 'Changes inside this mask only:';
          adjBox.appendChild(cap);
          DESK_MASK_LOCAL_KEYS.forEach(function (k) {
            adjBox.appendChild(deskEdMaskSlider('deskEdMS_' + k[0], k[1], k[2], k[3], Math.round(Number(m.a && m.a[k[0]]) || 0), deskEdMaskFmt(k[0]), function (v) {
              var s = deskEdMaskSel(); if (!s) return; s.a = s.a || {}; if (v) s.a[k[0]] = v; else delete s.a[k[0]];
              deskEd.mShow = false;   // like Lightroom: the red overlay hides while you change the mask, so the change shows
              deskEdMaskUi(false); deskEdSync(); deskEdSchedule();
            }));
          });
          panel.appendChild(adjBox);
        }
        // Values that change without a rebuild.
        var invCb = document.getElementById('deskEdMaskInv'); if (invCb) invCb.checked = !!m.i;
        var sh = document.getElementById('deskEdMaskShow');
        if (sh) { sh.textContent = deskEd.mShow ? '◉ Overlay on' : '○ Show overlay'; sh.classList.toggle('active', !!deskEd.mShow); sh.setAttribute('aria-pressed', deskEd.mShow ? 'true' : 'false'); }
        var er2 = document.getElementById('deskEdMaskErase');
        if (er2) { er2.textContent = deskEd.brush.e ? '⌫ Erasing (tap to paint)' : '⌫ Erase'; er2.classList.toggle('active', !!deskEd.brush.e); er2.setAttribute('aria-pressed', deskEd.brush.e ? 'true' : 'false'); }
        DESK_MASK_LOCAL_KEYS.forEach(function (k) {
          var s = document.getElementById('deskEdMS_' + k[0]), v = document.getElementById('deskEdMS_' + k[0] + 'V'), n = Math.round(Number(m.a && m.a[k[0]]) || 0);
          if (s && document.activeElement !== s) s.value = String(n);
          if (v) v.textContent = deskEdMaskFmt(k[0])(n);
        });
        var st = document.getElementById('deskEdMaskStatus');
        if (st) {
          var txt = DESK_MASK_HINT[m.t] || '';
          if (m.t === 'p') {
            var ss = deskMaskSegState();
            if (ss === 'loading') txt = 'Loading the person finder… (first time only, needs the internet once).';
            else if (ss === 'failed') txt = 'The person finder couldn’t load. Check the internet, then add the mask again.';
            else if (ss === 'none') txt = 'The person finder isn’t available here. Use Brush or Radial instead.';
          }
          if (m.t === 'c' && !m.col) txt = 'Tap the photo on the colour you want to change.';
          if (!deskMaskClean(m, true) && (m.t !== 'c' || m.col)) txt += ' Then move a slider below: the mask changes nothing until you do (the red overlay hides so you can see the change).';
          st.textContent = txt;
        }
        var sw = document.getElementById('deskEdMaskCTolV');
        if (sw && m.t === 'c') { sw.style.cssText = m.col ? ('padding:0 8px;border-radius:6px;color:' + ((m.col[0] * 0.299 + m.col[1] * 0.587 + m.col[2] * 0.114) > 140 ? '#000' : '#fff') + ';background:rgb(' + m.col.join(',') + ')') : ''; }
      }
      // Red overlay of the picked mask (like Lightroom) and its guides, drawn on the editor's canvas after the photo.
      function deskEdMaskOverlay() {
        var m = deskEdMaskSel(); if (!m || !deskEd.base) return;
        var w = deskEdCv.width, h = deskEdCv.height, ctx = deskEdCv.getContext('2d');
        if (!deskEd.mSrc || deskEd.mSrcBase !== deskEd.base) { deskEd.mSrc = deskMaskSrc(deskEd.base); deskEd.mSrcBase = deskEd.base; }
        if (deskEd.mShow || deskEd.mDrag) {
          var cm = deskMaskClean(m, false), M = cm ? deskMaskCanvas(cm, w, h, deskEd.mSrc) : null;
          if (M) {
            var t = document.createElement('canvas'); t.width = w; t.height = h;
            var tx = t.getContext('2d'); tx.fillStyle = 'rgb(235,40,70)'; tx.fillRect(0, 0, w, h);
            tx.globalCompositeOperation = 'destination-in'; tx.drawImage(M, 0, 0);
            ctx.save(); ctx.globalAlpha = 0.5; ctx.drawImage(t, 0, 0); ctx.restore();
            t.width = 0; M.width = 0;
          }
        }
        var lw = Math.max(1.5, Math.max(w, h) / 450);
        ctx.save(); ctx.lineWidth = lw; ctx.strokeStyle = '#fff'; ctx.shadowColor = 'rgba(0,0,0,.8)'; ctx.shadowBlur = lw * 2;
        if (m.t === 'r') {
          ctx.beginPath(); ctx.ellipse(m.x * w, m.y * h, Math.max(1, m.rx * w), Math.max(1, m.ry * h), 0, 0, Math.PI * 2); ctx.stroke();
          var k = Math.max(0.02, 1 - (m.f || 0) / 100);
          ctx.setLineDash([lw * 3, lw * 3]); ctx.beginPath(); ctx.ellipse(m.x * w, m.y * h, Math.max(1, m.rx * w * k), Math.max(1, m.ry * h * k), 0, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
          ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(m.x * w, m.y * h, lw * 3, 0, Math.PI * 2); ctx.fill();
        } else if (m.t === 'l') {
          var ax = m.x0 * w, ay = m.y0 * h, bx = m.x1 * w, by = m.y1 * h, dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy) || 1, px = -dy / len * (w + h), py = dx / len * (w + h);
          [[ax, ay, []], [(ax + bx) / 2, (ay + by) / 2, [lw * 3, lw * 3]], [bx, by, []]].forEach(function (p) {
            ctx.setLineDash(p[2]); ctx.beginPath(); ctx.moveTo(p[0] - px, p[1] - py); ctx.lineTo(p[0] + px, p[1] + py); ctx.stroke();
          });
          ctx.setLineDash([]); ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(ax, ay, lw * 3, 0, Math.PI * 2); ctx.fill();
        } else if (m.t === 'b' && deskEd.mHover) {
          var L = Math.max(w, h), R = deskEd.brush.r * L;
          ctx.beginPath(); ctx.arc(deskEd.mHover.x * w, deskEd.mHover.y * h, R, 0, Math.PI * 2); ctx.stroke();
          ctx.setLineDash([lw * 2, lw * 2]); ctx.beginPath(); ctx.arc(deskEd.mHover.x * w, deskEd.mHover.y * h, Math.max(1, R * (1 - deskEd.brush.f / 100)), 0, Math.PI * 2); ctx.stroke();
        }
        ctx.restore();
      }
      function deskEdPt(e) { var r = deskEdCv.getBoundingClientRect(); return { x: (e.clientX - r.left) / (r.width || 1), y: (e.clientY - r.top) / (r.height || 1) }; }
      // Average colour (5 x 5) of the unedited photo at p.
      function deskEdSample(p) {
        var b = deskEd.base, x = Math.max(0, Math.min(b.width - 5, Math.round(p.x * b.width) - 2)), y = Math.max(0, Math.min(b.height - 5, Math.round(p.y * b.height) - 2));
        var d = b.getContext('2d', { willReadFrequently: true }).getImageData(x, y, 5, 5).data, s = [0, 0, 0];
        for (var i = 0; i < d.length; i += 4) { s[0] += d[i]; s[1] += d[i + 1]; s[2] += d[i + 2]; }
        return s.map(function (v) { return Math.round(v / 25); });
      }
      function deskEdMaskInit() {
        deskEd.mSel = -1; deskEd.mShow = false; deskEd.brush = { r: 0.04, f: 50, e: false };
        var add = document.getElementById('deskEdMaskAdd');
        if (add) DESK_MASK_ADD.forEach(function (k) {
          var b = document.createElement('button'); b.type = 'button'; b.className = 'desk-btn'; b.textContent = k[1]; b.title = k[2];
          b.addEventListener('click', function () { deskEdMaskAdd(k[0]); });
          add.appendChild(b);
        });
        deskEdCv.addEventListener('pointerdown', function (e) {
          var m = deskEdMaskSel(); if (!m || deskEd.hold || !deskEd.base || 'brlcy'.indexOf(m.t) < 0) return;
          e.preventDefault();
          try { deskEdCv.setPointerCapture(e.pointerId); } catch (er) { }
          var p = deskEdPt(e), W = deskEdCv.width, H = deskEdCv.height;
          deskEd.mHover = p;
          if (m.t === 'b') {
            m.s = m.s || []; m.s.push([deskEd.brush.r, deskEd.brush.f, deskEd.brush.e ? 1 : 0, +p.x.toFixed(4), +p.y.toFixed(4)]);
            deskEd.mDrag = { t: 'b' };
          } else if (m.t === 'r') {
            var d = Math.hypot((p.x - m.x) / (m.rx || 0.01), (p.y - m.y) / (m.ry || 0.01));
            if (d < 0.75) deskEd.mDrag = { t: 'move', ox: p.x - m.x, oy: p.y - m.y };
            else if (d < 1.3) deskEd.mDrag = { t: 'size' };
            else { m.x = p.x; m.y = p.y; m.rx = 0.01; m.ry = 0.01 * W / H; deskEd.mDrag = { t: 'size' }; }
          } else if (m.t === 'l') {
            m.x0 = p.x; m.y0 = p.y; m.x1 = p.x; m.y1 = p.y + 0.01; deskEd.mDrag = { t: 'l' };
          } else if (m.t === 'c') {
            m.col = deskEdSample(p); deskEd.mShow = true; deskEdMaskUi(false); deskEdSync();
          } else if (m.t === 'y') {
            var c = deskEdSample(p), Y = Math.round((0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]) / 2.55);
            m.lo = Math.max(0, Y - 15); m.hi = Math.min(100, Y + 15); deskEd.mShow = true; deskEdMaskUi(true); deskEdSync();
          }
          deskEdSchedule();
        });
        deskEdCv.addEventListener('pointermove', function (e) {
          var m = deskEdMaskSel(); if (!m) return;
          var p = deskEdPt(e), W = deskEdCv.width, H = deskEdCv.height, dr = deskEd.mDrag;
          if (m.t === 'b') { deskEd.mHover = p; if (!dr) { deskEdSchedule(); return; } }
          if (!dr) return;
          if (dr.t === 'b') {
            var st = m.s[m.s.length - 1], lx = st[st.length - 2], ly = st[st.length - 1], L = Math.max(W, H);
            if (Math.hypot((p.x - lx) * W, (p.y - ly) * H) < Math.max(1.5, st[0] * L * 0.3)) return;
            st.push(+p.x.toFixed(4), +p.y.toFixed(4));
          } else if (dr.t === 'move') { m.x = p.x - dr.ox; m.y = p.y - dr.oy; }
          else if (dr.t === 'size') { m.rx = Math.max(0.01, Math.abs(p.x - m.x)); m.ry = Math.max(0.01, Math.abs(p.y - m.y)); }
          else if (dr.t === 'l') { m.x1 = p.x; m.y1 = p.y; }
          deskEdSchedule();
        });
        function up() { if (!deskEd.mDrag) return; deskEd.mDrag = null; deskEdMaskUi(false); deskEdSync(); deskEdSchedule(); }
        deskEdCv.addEventListener('pointerup', up); deskEdCv.addEventListener('pointercancel', up);
        deskEdCv.addEventListener('pointerleave', function () { if (deskEd.mHover && !deskEd.mDrag) { deskEd.mHover = null; deskEdSchedule(); } });
      }
