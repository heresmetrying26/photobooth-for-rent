      // ---- Photographer Desk: the Masks panel and drawing masks on the photo (engine in ui/desk-masks.js) ----
      // deskEd.adj.mk holds the masks being edited; deskEd.mSel is the one picked, deskEd.mShow its red overlay.
      var DESK_MASK_ADD = [
        ['fs', '🧑 All skin (Face + Neck)', 'Face, neck and body skin together (AI). Protects eyes, brows, lips and background.'],
        ['p0', '👤 Person', 'Picks the people in the photo (AI). Subject pop, brighten or warm up people.'],
        ['p1', '🏞 Background', 'Everything except the people (AI). Blur background (bokeh), dehaze or calm a busy venue.'],
        ['ff', '🙂 Face skin', 'Only the faces (AI). Eyes, brows and lips are protected automatically.'],
        ['fk', '💪 Neck & body skin', 'Neck, shoulders and arms (AI). Combine with Face using the part toggles.'],
        ['fh', '💇 Hair', 'Only the hair (AI). Add shine or deepen the colour.'],
        ['fc', '👕 Clothes', 'Only the clothes (AI). Make an outfit pop or calm a loud colour.'],
        ['b', '🖌 Brush', 'Paint where the change goes.'],
        ['r', '◯ Radial', 'An oval: spotlight a face, or Invert it for a vignette.'],
        ['l', '▤ Linear', 'A straight fade: a darker sky, ceiling or floor.'],
        ['c', '🎨 Colour', 'Tap a colour in the photo; every similar colour is picked.'],
        ['y', '☀ Brightness', 'Tap a spot; every part just as bright is picked.']
      ];
      var DESK_MASK_HINT = {
        p: 'The people are found by the booth’s AI.',
        f: 'Found by the booth’s AI on every person in the photo.',
        b: 'Paint on the photo. Erase takes paint away. Size and Feather change the next strokes.',
        r: 'Drag inside the oval to move it, drag its edge to resize, or drag outside to draw a new one.',
        l: 'Drag on the photo from where the change is strongest to where it should fade out.',
        c: 'Tap the photo on the colour you want (a dress, a wall). Range picks more or fewer similar colours.',
        y: 'Tap a spot to pick parts just as bright, or set Darkest / Brightest.'
      };
      function deskEdMasks() { if (!Array.isArray(deskEd.adj.mk)) deskEd.adj.mk = []; return deskEd.adj.mk; }
      function deskEdMaskSel() { var l = deskEd.adj && deskEd.adj.mk; return (Array.isArray(l) && deskEd.mSel >= 0 && l[deskEd.mSel]) || null; }
      // The shape being edited on the photo: the picked mask itself, or one of its add / subtract parts.
      function deskEdMaskGeo() {
        var m = deskEdMaskSel(); if (!m) return null;
        return (deskEd.mPart >= 0 && Array.isArray(m.pa) && m.pa[deskEd.mPart]) || m;
      }
      function deskEdMaskNewShape(kind) {
        var t = kind.charAt(0), m = { t: t };
        if (kind === 'p1') m.i = 1;
        if (t === 'f') {
          m.pt = deskMaskPtClean(kind.slice(1) || 'f');
          if (deskMaskIsSkinPt(m.pt)) m.sub = 1;   // default: focus on main foreground subject(s), ignore distant bystanders
        }
        if (t === 'b') m.s = [];
        if (t === 'r') { m.x = 0.5; m.y = 0.42; m.rx = 0.2; m.ry = 0.28; m.f = 50; }
        if (t === 'l') { m.x0 = 0.5; m.y0 = 0; m.x1 = 0.5; m.y1 = 0.45; }
        if (t === 'c') { m.col = null; m.tol = 30; }
        if (t === 'y') { m.lo = 70; m.hi = 100; }
        if (t === 'p') deskMaskWantSeg(true);
        if (t === 'f') deskMaskWantParts(true);
        return m;
      }
      // Add / Subtract: another area joined to the picked mask, or cut out of it (like Lightroom).
      function deskEdMaskAddPart(kind, op) {
        var m = deskEdMaskSel(); if (!m) return;
        m.pa = Array.isArray(m.pa) ? m.pa : [];
        if (m.pa.length >= DESK_MASK_PARTS_MAX) { showToast('Up to ' + DESK_MASK_PARTS_MAX + ' added or subtracted areas on one mask.', 3000); return; }
        var q = deskEdMaskNewShape(kind); q.o = op;
        m.pa.push(q); deskEd.mPart = m.pa.length - 1; deskEd.mShow = true; deskEd.heal = false;
        deskEdMaskUi(true); deskEdSync(); deskEdSchedule();
      }
      function deskEdMaskAdd(kind) {
        var list = deskEdMasks();
        // Same kind already added and still unused: pick it again rather than stacking another empty mask.
        var again = deskMaskReusable(list, kind);
        if (again >= 0) {
          deskEd.mSel = again; deskEd.mPart = -1; deskEd.mShow = true; deskEd.heal = false;
          if (list[again].t === 'p') deskMaskWantSeg(true);
          if (list[again].t === 'f') deskMaskWantParts(true);
          deskEdMaskUi(true); deskEdSchedule(); deskEdMaskReveal();
          showToast(deskMaskName(list[again]) + ' is already added. Tap a quick change or move a slider to use it.', 3200);
          return;
        }
        if (list.length >= DESK_MASK_MAX) { showToast('Up to ' + DESK_MASK_MAX + ' masks on one photo.', 3000); return; }
        var m = deskEdMaskNewShape(kind); m.a = {};
        list.push(m);
        deskEd.mSel = list.length - 1; deskEd.mPart = -1; deskEd.mShow = true; deskEd.heal = false;
        deskEdMaskUi(true); deskEdSync(); deskEdSchedule(); deskEdMaskReveal();
      }
      // Brings the picked mask's quick changes and sliders into view: on a laptop screen they can sit below the fold, so
      // a first-time user saw the red overlay and nothing to move.
      function deskEdMaskReveal() {
        setTimeout(function () {
          var el = document.getElementById('deskEdMaskQuick') || document.getElementById('deskEdMaskStatus');
          if (el && el.scrollIntoView) { try { el.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch (e) { el.scrollIntoView(false); } }
        }, 30);
      }
      // The quick-change buttons of the picked mask (redrawn as sliders move, so the lit one and Reset stay right).
      function deskEdMaskQuickRow(m) {
        var quick = document.getElementById('deskEdMaskQuick'); if (!quick || !m) return;
        quick.innerHTML = '';
        deskMaskQuick(m).forEach(function (qk) {
          var qb = document.createElement('button'); qb.type = 'button'; qb.className = 'desk-btn'; qb.textContent = qk[0];
          var mKeys = Object.keys(m.a || {}).filter(function (k) { return !!Math.round(Number(m.a[k]) || 0); });
          var qKeys = Object.keys(qk[1]);
          var on = mKeys.length === qKeys.length && qKeys.every(function (k) { return Math.round(Number(m.a && m.a[k]) || 0) === qk[1][k]; });
          if (on) qb.classList.add('active');
          qb.setAttribute('aria-pressed', on ? 'true' : 'false');
          qb.title = 'Sets a few sliders below for you. Move them to fine-tune.';
          qb.addEventListener('click', function () { deskEdMaskQuickSet(qk[1]); });
          quick.appendChild(qb);
        });
        if ((m.a && Object.keys(m.a).length) || m.amt != null) {
          var rz = document.createElement('button'); rz.type = 'button'; rz.className = 'desk-btn'; rz.textContent = '\u21BA Reset sliders';
          rz.title = 'Put this mask\u2019s sliders back to zero (the mask stays).';
          rz.addEventListener('click', function () { var s = deskEdMaskSel(); if (!s) return; s.a = {}; delete s.amt; deskEd.mShow = true; deskEdMaskUi(true); deskEdSync(); deskEdSchedule(); });
          quick.appendChild(rz);
        }
      }
      // The editor's small unedited copy that person / colour / brightness masks are found on.
      function deskEdMaskSrcNow() {
        if (!deskEd.base) return null;
        if (!deskEd.mSrc || deskEd.mSrcBase !== deskEd.base) { deskEd.mSrc = deskMaskSrc(deskEd.base); deskEd.mSrcBase = deskEd.base; }
        return deskEd.mSrc;
      }
      // A quick change: applies that look cleanly (replacing previous quick-start sliders), hides the red overlay so the change shows.
      function deskEdMaskQuickSet(vals) {
        var s = deskEdMaskSel(); if (!s) return;
        s.a = Object.assign({}, vals);
        deskEd.mShow = false;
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
      function deskEdMaskFmt(k) { return function (v) { return (k === 'sp' || k === 'n' || k === 'blr' || k === 'sks' || k === 'ske' || k === 'skrd' || k === 'sksh') ? (v > 0 ? v + '%' : 'Off') : k === 'amt' ? v + '%' : ((v > 0 ? '+' : '') + v); }; }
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
          b.textContent = (i + 1) + ' · ' + deskMaskName(m) + (used ? '' : ' (not used yet)');
          if (!used) { b.style.opacity = '0.7'; b.title = 'This mask changes nothing until you tap a quick change or move a slider.'; }
          b.setAttribute('aria-pressed', i === deskEd.mSel ? 'true' : 'false');
          if (Array.isArray(m.pa) && m.pa.length) b.textContent += ' (+' + m.pa.length + ')';
          b.addEventListener('click', function () {
            deskEd.mSel = (deskEd.mSel === i) ? -1 : i; deskEd.mPart = -1;
            // Only auto-show the red overlay if this mask hasn't been edited yet; otherwise let the photographer see the real edit.
            deskEd.mShow = deskEd.mSel >= 0 && !deskMaskClean(list[deskEd.mSel], true);
            if (deskEd.mSel >= 0) deskEd.heal = false;
            deskEdMaskUi(true); deskEdSchedule(); if (deskEd.mSel >= 0) deskEdMaskReveal();
          });
          listEl.appendChild(b);
        });
        var m = deskEdMaskSel(), g = deskEdMaskGeo();
        panel.hidden = !m;
        var drawOn = (g && 'brlcy'.indexOf(g.t) >= 0) || !!deskEd.heal;
        deskEdCv.style.touchAction = drawOn ? 'none' : '';
        deskEdCv.style.cursor = drawOn ? 'crosshair' : '';
        try { deskEdHealUi(); } catch (e) { }
        if (!m) { deskEd.mUiFor = null; return; }
        var key = deskEd.mSel + ':' + m.t + ':' + (m.t === 'f' ? deskMaskPtClean(m.pt) : (m.i ? '1' : '0')) + ':' + (deskEd.mPart >= 0 ? deskEd.mPart + g.t : '');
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
          if (g.t === 'b') {
            var er = document.createElement('button'); er.type = 'button'; er.className = 'desk-btn'; er.id = 'deskEdMaskErase';
            er.addEventListener('click', function () { deskEd.brush.e = !deskEd.brush.e; deskEdMaskUi(false); });
            row.appendChild(er);
            var un = document.createElement('button'); un.type = 'button'; un.className = 'desk-btn'; un.textContent = '↶ Undo stroke';
            un.addEventListener('click', function () { var s = deskEdMaskGeo(); if (s && s.s && s.s.length) { s.s.pop(); deskEdMaskUi(false); deskEdSync(); deskEdSchedule(); } });
            row.appendChild(un);
          }
          var del = document.createElement('button'); del.type = 'button'; del.className = 'desk-btn'; del.textContent = '🗑 Delete mask';
          del.addEventListener('click', function () {
            var l = deskEdMasks(); if (deskEd.mSel < 0) return;
            l.splice(deskEd.mSel, 1); deskEd.mSel = l.length ? Math.min(deskEd.mSel, l.length - 1) : -1; deskEd.mPart = -1;
            if (!l.length) delete deskEd.adj.mk;
            deskEdMaskUi(true); deskEdSync(); deskEdSchedule();
          });
          row.appendChild(del);
          panel.appendChild(row);
          // Add / Subtract areas (Lightroom style): the main area, then each joined or cut-out area; tap one to edit its shape.
          var comb = document.createElement('div'); comb.className = 'de-comb';
          var chips = document.createElement('div'); chips.className = 'de-comb-chips';
          var mainChip = document.createElement('button'); mainChip.type = 'button'; mainChip.className = 'desk-btn' + (deskEd.mPart < 0 ? ' active' : '');
          mainChip.textContent = deskMaskName(m); mainChip.title = 'Edit the main area of this mask';
          mainChip.addEventListener('click', function () { deskEd.mPart = -1; deskEdMaskUi(true); deskEdSchedule(); });
          chips.appendChild(mainChip);
          (Array.isArray(m.pa) ? m.pa : []).forEach(function (q, qi) {
            var c = document.createElement('span'); c.className = 'de-comb-part' + (deskEd.mPart === qi ? ' active' : '') + (q.o === 's' ? ' sub' : '');
            var cb = document.createElement('button'); cb.type = 'button'; cb.textContent = (q.o === 's' ? '\u2212 ' : '+ ') + deskMaskName(q);
            cb.title = q.o === 's' ? 'Cut out of this mask. Tap to edit its shape.' : 'Added to this mask. Tap to edit its shape.';
            cb.addEventListener('click', function () { deskEd.mPart = qi; deskEd.mShow = true; deskEdMaskUi(true); deskEdSchedule(); });
            var cx = document.createElement('button'); cx.type = 'button'; cx.textContent = '\u2715'; cx.setAttribute('aria-label', 'Remove this area');
            cx.addEventListener('click', function () { m.pa.splice(qi, 1); if (!m.pa.length) delete m.pa; deskEd.mPart = -1; deskEdMaskUi(true); deskEdSync(); deskEdSchedule(); });
            c.appendChild(cb); c.appendChild(cx); chips.appendChild(c);
          });
          comb.appendChild(chips);
          var ops = document.createElement('div'); ops.className = 'de-comb-ops';
          [['a', '\u2795 Add area\u2026'], ['s', '\u2796 Subtract area\u2026']].forEach(function (op) {
            var sel = document.createElement('select'); sel.setAttribute('aria-label', op[1]);
            var o0 = document.createElement('option'); o0.value = ''; o0.textContent = op[1]; sel.appendChild(o0);
            DESK_MASK_ADD.forEach(function (k) { var o = document.createElement('option'); o.value = k[0]; o.textContent = k[1]; sel.appendChild(o); });
            sel.addEventListener('change', function () { var v = sel.value; sel.value = ''; if (v) deskEdMaskAddPart(v, op[0]); });
            ops.appendChild(sel);
          });
          comb.appendChild(ops);
          panel.appendChild(comb);
          var hint = document.createElement('div'); hint.className = 'de-note'; hint.id = 'deskEdMaskStatus'; hint.style.margin = '0 0 6px';
          panel.appendChild(hint);
          var tool = document.createElement('div');
          function setM(k) { return function (v) { var s = deskEdMaskGeo(); if (!s) return; s[k] = v; deskEdSync(); deskEdSchedule(); }; }
          var pct = function (v) { return v + '%'; };
          if (g.t === 'b') {
            tool.appendChild(deskEdMaskSlider('deskEdMaskBSize', 'Brush size', 1, 40, Math.round(deskEd.brush.r * 200), pct, function (v) { deskEd.brush.r = Math.max(1, v) / 200; deskEdSchedule(); }));
            tool.appendChild(deskEdMaskSlider('deskEdMaskBFeather', 'Feather (soft edge)', 0, 100, deskEd.brush.f, pct, function (v) { deskEd.brush.f = v; deskEdSchedule(); }));
          } else if (g.t === 'r') {
            tool.appendChild(deskEdMaskSlider('deskEdMaskRF', 'Feather (soft edge)', 0, 100, g.f || 0, pct, setM('f')));
          } else if (g.t === 'c') {
            tool.appendChild(deskEdMaskSlider('deskEdMaskCTol', 'Range (how similar)', 0, 100, g.tol == null ? 30 : g.tol, pct, setM('tol')));
          } else if (g.t === 'y') {
            tool.appendChild(deskEdMaskSlider('deskEdMaskYLo', 'Darkest', 0, 100, g.lo || 0, pct, setM('lo')));
            tool.appendChild(deskEdMaskSlider('deskEdMaskYHi', 'Brightest', 0, 100, g.hi == null ? 100 : g.hi, pct, setM('hi')));
          }
          if (g.t === 'f') {
            // Multi-part toggles (Lightroom Select People style): edit Face + Neck/body + Hair + Clothes in one seamless mask.
            var ptRow = document.createElement('div'); ptRow.style.cssText = 'display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin:2px 0 6px;';
            var ptLbl = document.createElement('span'); ptLbl.className = 'de-note'; ptLbl.style.margin = '0'; ptLbl.textContent = 'Parts:';
            ptRow.appendChild(ptLbl);
            var activePts = deskMaskPtParts(g.pt);
            [['f', 'Face'], ['k', 'Neck & body'], ['h', 'Hair'], ['c', 'Clothes']].forEach(function (pr) {
              var on = activePts.indexOf(pr[0]) >= 0;
              var pb = document.createElement('button'); pb.type = 'button'; pb.className = 'desk-btn' + (on ? ' active' : '');
              pb.textContent = (on ? '✓ ' : '') + pr[1];
              pb.setAttribute('aria-pressed', on ? 'true' : 'false');
              pb.addEventListener('click', function () {
                var s = deskEdMaskGeo(); if (!s || s.t !== 'f') return;
                var cur = deskMaskPtParts(s.pt), idx = cur.indexOf(pr[0]);
                if (idx >= 0) { if (cur.length <= 1) return; cur.splice(idx, 1); } else cur.push(pr[0]);
                s.pt = deskMaskPtClean(cur.join(''));
                deskEdMaskUi(true); deskEdSync(); deskEdSchedule();
              });
              ptRow.appendChild(pb);
            });
            var subChk = document.createElement('label'); subChk.className = 'de-auto-chk'; subChk.style.margin = '0 0 0 4px';
            subChk.innerHTML = '<input type="checkbox" id="deskEdMaskSub"><span>Main subject(s) only</span>';
            subChk.title = 'Focus only on foreground subject(s) and ignore distant background bystanders';
            subChk.querySelector('input').checked = !!g.sub;
            subChk.querySelector('input').addEventListener('change', function (e) {
              var s = deskEdMaskGeo(); if (!s || s.t !== 'f') return;
              if (e.target.checked) s.sub = 1; else delete s.sub;
              deskEdMaskUi(false); deskEdSync(); deskEdSchedule();
            });
            ptRow.appendChild(subChk);
            tool.appendChild(ptRow);
          }
          if (deskEd.mPart >= 0) {
            var pinv = document.createElement('label'); pinv.className = 'de-auto-chk'; pinv.style.margin = '4px 0';
            pinv.innerHTML = '<input type="checkbox"><span>Invert this area</span>';
            pinv.querySelector('input').checked = !!g.i;
            pinv.querySelector('input').addEventListener('change', function (e) { var q = deskEdMaskGeo(); if (!q) return; if (e.target.checked) q.i = 1; else delete q.i; deskEdSync(); deskEdSchedule(); });
            tool.appendChild(pinv);
          }
          panel.appendChild(tool);
          var adjBox = document.createElement('div'); adjBox.style.cssText = 'border-top:1px solid rgba(0,0,0,.08);margin-top:6px;padding-top:4px;';
          var cap = document.createElement('div'); cap.className = 'de-note'; cap.style.margin = '0 0 2px'; cap.textContent = 'Changes inside this mask only. Quick start, or move the sliders:';
          adjBox.appendChild(cap);
          var quick = document.createElement('div'); quick.className = 'de-presets'; quick.id = 'deskEdMaskQuick'; quick.style.margin = '2px 0 6px';
          adjBox.appendChild(quick);
          adjBox.appendChild(deskEdMaskSlider('deskEdMS_amt', 'Mask strength', 0, 100, m.amt == null ? 100 : m.amt, deskEdMaskFmt('amt'), function (v) {
            var s = deskEdMaskSel(); if (!s) return; if (v >= 100) delete s.amt; else s.amt = v;
            deskEd.mShow = false; deskEdMaskUi(false); deskEdSync(); deskEdSchedule();
          }));
          var isSkinMask = (m.t === 'f' && deskMaskIsSkinPt(m.pt));
          var isBgMask = (m.t === 'p' && !!m.i);
          var skinSet = {}; (typeof DESK_MASK_SKIN_KEYS !== 'undefined' ? DESK_MASK_SKIN_KEYS : []).forEach(function (sk) { skinSet[sk] = 1; });
          var primaryBox = adjBox, extraDetails = null;
          var orderedKeys = DESK_MASK_LOCAL_KEYS.slice();
          if (isBgMask) {
            var bgPri = { blr: 1, dhz: 2, b: 3, hi: 4, s: 5, cla: 6, tex: 7 };
            orderedKeys.sort(function (a, b) { return (bgPri[a[0]] || 50) - (bgPri[b[0]] || 50); });
          }
          function addMaskKeySlider(target, k) {
            target.appendChild(deskEdMaskSlider('deskEdMS_' + k[0], k[1], k[2], k[3], Math.round(Number(m.a && m.a[k[0]]) || 0), deskEdMaskFmt(k[0]), function (v) {
              var s = deskEdMaskSel(); if (!s) return; s.a = s.a || {}; if (v) s.a[k[0]] = v; else delete s.a[k[0]];
              deskEd.mShow = false;   // like Lightroom: the red overlay hides while you change the mask, so the change shows
              deskEdMaskUi(false); deskEdSync(); deskEdSchedule();
            }));
          }
          if (isSkinMask) {
            // Skin masks put genuine skin retouching sliders right at the top; general Light/Presence sliders sit below.
            orderedKeys.forEach(function (k) { if (skinSet[k[0]]) addMaskKeySlider(primaryBox, k); });
            extraDetails = document.createElement('details'); extraDetails.className = 'de-panel'; extraDetails.style.marginTop = '6px';
            var hasTone = orderedKeys.some(function (k) { return !skinSet[k[0]] && k[0] !== 'blr' && !!(m.a && m.a[k[0]]); });
            extraDetails.open = hasTone;
            extraDetails.innerHTML = '<summary><span>Light, Colour &amp; Presence</span><span class="de-panel-sub">exposure, dehaze, texture</span></summary>';
            var exBody = document.createElement('div'); extraDetails.appendChild(exBody);
            orderedKeys.forEach(function (k) { if (!skinSet[k[0]] && k[0] !== 'blr') addMaskKeySlider(exBody, k); });
            adjBox.appendChild(extraDetails);
          } else {
            orderedKeys.forEach(function (k) { if (!skinSet[k[0]]) addMaskKeySlider(primaryBox, k); });
            extraDetails = document.createElement('details'); extraDetails.className = 'de-panel'; extraDetails.style.marginTop = '6px';
            var hasSk = orderedKeys.some(function (k) { return skinSet[k[0]] && !!(m.a && m.a[k[0]]); });
            extraDetails.open = hasSk;
            extraDetails.innerHTML = '<summary><span>Skin retouch inside mask</span><span class="de-panel-sub">fairness, smooth, even tone</span></summary>';
            var skBody = document.createElement('div'); extraDetails.appendChild(skBody);
            orderedKeys.forEach(function (k) { if (skinSet[k[0]]) addMaskKeySlider(skBody, k); });
            adjBox.appendChild(extraDetails);
          }
          panel.appendChild(adjBox);
        }
        // Values that change without a rebuild.
        deskEdMaskQuickRow(m);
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
          var txt = DESK_MASK_HINT[g.t] || '';
          if (deskEd.mPart >= 0) txt = (g.o === 's' ? 'This area is cut out of the mask. ' : 'This area is added to the mask. ') + txt;
          if (g.t === 'p') {
            var ss = deskMaskSegState();
            if (ss === 'loading') txt = 'Loading the person finder… (a few seconds, first time only).';
            else if (ss === 'failed') txt = 'The person finder couldn’t load. Check the internet, then add the mask again.';
            else if (ss === 'none') txt = 'The person finder isn’t available here. Use Brush or Radial instead.';
          }
          if (g.t === 'f') {
            var ps = deskMaskPartsState();
            if (ps === 'loading') txt = 'Loading the face, hair and clothes finder… (a few seconds, first time only).';
            else if (ps === 'failed') txt = 'The face, hair and clothes finder couldn’t load. Check the internet, then add the mask again.';
            else if (ps === 'none') txt = 'The face, hair and clothes finder isn’t available here. Use Brush or Radial instead.';
          }
          if (g.t === 'p' || g.t === 'f') {
            var found = deskMaskAiFound(g, deskEdMaskSrcNow());
            var what = g.t === 'p' ? 'person' : deskMaskName(g).toLowerCase();
            if (found === 'finding') txt = 'Finding the ' + what + ' in this photo… (a second or two). The red shows it when ready.';
            else if (found === 'miss') txt = 'Couldn’t look for the ' + what + ' in this photo. Close the editor and open it again, or use Brush or Radial.';
            else if (found === 'empty') txt = g.t === 'p'
              ? ('No person found in this photo, so ' + (g.i ? 'this mask covers the whole photo' : 'this mask is empty') + '. Use Brush or Radial instead.')
              : ('No ' + what + ' found in this photo, so this mask changes nothing. Try Person, Brush or Radial instead.');
          }
          if (g.t === 'c' && !g.col) txt = 'Tap the photo on the colour you want to change.';
          if (deskEd.mPart < 0 && !deskMaskClean(m, true) && (m.t !== 'c' || m.col)) txt += ' Now tap a quick change or move a slider below: the mask changes nothing until you do.';
          if (deskEd.mShow) txt += ' The red only shows where the mask is; it is never printed.';
          st.textContent = txt;
        }
        var amtV = document.getElementById('deskEdMS_amtV'); if (amtV) amtV.textContent = (m.amt == null ? 100 : m.amt) + '%';
        var sw = document.getElementById('deskEdMaskCTolV');
        if (sw && g.t === 'c') { sw.style.cssText = g.col ? ('padding:0 8px;border-radius:6px;color:' + ((g.col[0] * 0.299 + g.col[1] * 0.587 + g.col[2] * 0.114) > 140 ? '#000' : '#fff') + ';background:rgb(' + g.col.join(',') + ')') : ''; }
      }
      // Red overlay of the picked mask (like Lightroom) and its guides, drawn on the editor's canvas after the photo.
      function deskEdMaskOverlay() {
        var m = deskEdMaskSel(); if (!m || !deskEd.base) return;
        var w = deskEdCv.width, h = deskEdCv.height, ctx = deskEdCv.getContext('2d');
        if (!deskEd.mSrc || deskEd.mSrcBase !== deskEd.base) { deskEd.mSrc = deskMaskSrc(deskEd.base); deskEd.mSrcBase = deskEd.base; }
        if (deskEd.mShow || deskEd.mDrag) {
          var cm = deskMaskClean(m, false), tk = cm ? deskMaskAreaKey(cm, w, h, deskEd.mSrc) : '', tc = deskEd.tint;
          if (cm && tc && tc.k === tk && tc.cv && tc.cv.width === w && tc.cv.height === h) { ctx.save(); ctx.globalAlpha = 0.5; ctx.drawImage(tc.cv, 0, 0); ctx.restore(); }   // same area: kept red layer
          else {
            var M = cm ? deskMaskCanvas(cm, w, h, deskEd.mSrc) : null;
            if (M) {
              var t = (tc && tc.cv) || document.createElement('canvas'); t.width = w; t.height = h;
              var tx = t.getContext('2d'); tx.fillStyle = 'rgb(235,40,70)'; tx.fillRect(0, 0, w, h);
              tx.globalCompositeOperation = 'destination-in'; tx.drawImage(M, 0, 0); tx.globalCompositeOperation = 'source-over';
              ctx.save(); ctx.globalAlpha = 0.5; ctx.drawImage(t, 0, 0); ctx.restore();
              deskEd.tint = { k: tk, cv: t }; M.width = 0;
            }
          }
        }
        var lw = Math.max(1.5, Math.max(w, h) / 450);
        m = deskEdMaskGeo() || m;   // guides: the shape being edited
        ctx.save(); ctx.lineWidth = lw; ctx.strokeStyle = m.o === 's' ? '#ffd2d2' : '#fff'; ctx.shadowColor = 'rgba(0,0,0,.8)'; ctx.shadowBlur = lw * 2;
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
      // The app's version in the Desk header, so a renter (or a support chat) can tell which masks this copy has.
      function deskShowAppVersion() {
        var sub = document.getElementById('deskHeadSub'); if (!sub || document.getElementById('deskHeadVer')) return;
        var pb = window.__PB || {}, v = String((pb.desktop && pb.desktop.v) || (/PB4u(?:Android|IOS)\/?([\d.]+)/.exec(navigator.userAgent || '') || [])[1] || '');
        if (!v) return;
        var sp = document.createElement('span'); sp.id = 'deskHeadVer'; sp.textContent = ' \u00B7 App ' + v; sp.title = 'This app\u2019s version';
        sub.appendChild(sp);
      }
      // The AI models' licence (public/bg/NOTICE.txt + the Apache 2.0 text), read from the app's own files when opened.
      function deskMaskLicenceInit() {
        var d = document.getElementById('deskEdMaskLicence'), pre = document.getElementById('deskEdMaskLicenceText');
        if (!d || !pre || d._wired) return; d._wired = true;
        d.addEventListener('toggle', function () {
          if (!d.open || pre.textContent) return;
          pre.textContent = 'Loading\u2026';
          Promise.all(['/bg/NOTICE.txt', '/bg/LICENSE-Apache-2.0.txt'].map(function (u) {
            return fetch(u).then(function (r) { return r.ok ? r.text() : ''; }).catch(function () { return ''; });
          })).then(function (t) {
            pre.textContent = (t[0] || t[1]) ? (t[0] + '\n\n' + t[1]).trim() : 'Apache License 2.0: https://www.apache.org/licenses/LICENSE-2.0';
          });
        });
      }
      function deskEdMaskInit() {
        try { deskShowAppVersion(); } catch (e) { }
        try { deskMaskLicenceInit(); } catch (e) { }
        deskEd.mSel = -1; deskEd.mPart = -1; deskEd.mShow = false; deskEd.brush = { r: 0.04, f: 50, e: false };
        deskEd.heal = false; deskEd.healR = 0.012;
        deskEdHealInit();
        var add = document.getElementById('deskEdMaskAdd');
        if (add) DESK_MASK_ADD.forEach(function (k) {
          var b = document.createElement('button'); b.type = 'button'; b.className = 'desk-btn'; b.textContent = k[1]; b.title = k[2];
          b.addEventListener('click', function () { deskEdMaskAdd(k[0]); });
          add.appendChild(b);
        });
        deskEdCv.addEventListener('pointerdown', function (e) {
          var m = deskEdMaskGeo(); if (!m || deskEd.hold || deskEd.heal || !deskEd.base || 'brlcy'.indexOf(m.t) < 0) return;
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
          var m = deskEdMaskGeo(); if (!m || deskEd.heal) return;
          var p = deskEdPt(e), W = deskEdCv.width, H = deskEdCv.height, dr = deskEd.mDrag;
          if (m.t === 'b') { deskEd.mHover = p; if (!dr) { deskEdHoverPaint(); return; } }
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
        deskEdCv.addEventListener('pointerleave', function () { if (deskEd.mHover && !deskEd.mDrag) { deskEd.mHover = null; deskEdHoverPaint(); } });
      }
      // ---- Blemish remover: tap spots on the photo (engine: deskHealSpots in ui/desk-masks.js) ----
      function deskEdHealUi() {
        var on = document.getElementById('deskEdHealOn'), cnt = document.getElementById('deskEdHealCount'), und = document.getElementById('deskEdHealUndo'), clr = document.getElementById('deskEdHealClear'), opt = document.getElementById('deskEdHealOpts');
        var n = deskEd.adj && Array.isArray(deskEd.adj.hl) ? deskEd.adj.hl.length : 0;
        if (on) { on.textContent = deskEd.heal ? '\u2713 Done removing' : '\uD83E\uDE79 Tap spots to remove'; on.classList.toggle('active', !!deskEd.heal); on.setAttribute('aria-pressed', deskEd.heal ? 'true' : 'false'); }
        if (opt) opt.hidden = !deskEd.heal;
        if (cnt) cnt.textContent = n ? (n === 1 ? '1 spot removed' : n + ' spots removed') : 'No spots removed';
        if (und) und.disabled = !n; if (clr) clr.disabled = !n;
      }
      function deskEdHealInit() {
        var on = document.getElementById('deskEdHealOn'); if (!on || on._wired) return; on._wired = true;
        on.addEventListener('click', function () {
          deskEd.heal = !deskEd.heal;
          if (deskEd.heal) { deskEd.mSel = -1; deskEd.mPart = -1; deskEd.mShow = false; if (deskEd.split && typeof deskEdSetSplit === 'function') deskEdSetSplit(false); }
          deskEdMaskUi(true); deskEdSchedule();
        });
        var und = document.getElementById('deskEdHealUndo'), clr = document.getElementById('deskEdHealClear');
        if (und) und.addEventListener('click', function () { var l = deskEd.adj.hl; if (Array.isArray(l) && l.length) { l.pop(); if (!l.length) delete deskEd.adj.hl; deskEdMaskUi(false); deskEdSync(); deskEdSchedule(); } });
        if (clr) clr.addEventListener('click', function () { delete deskEd.adj.hl; deskEdMaskUi(false); deskEdSync(); deskEdSchedule(); });
        var host = document.getElementById('deskEdHealSizeHost');
        if (host) host.appendChild(deskEdMaskSlider('deskEdHealSize', 'Spot size', 3, 60, Math.round(deskEd.healR * 1000), function (v) { return v; }, function (v) { deskEd.healR = Math.max(3, v) / 1000; deskEdSchedule(); }));
        deskEdCv.addEventListener('pointerdown', function (e) {
          if (!deskEd.heal || !deskEd.base || e.button > 0) return;
          e.preventDefault();
          var p = deskEdPt(e); if (p.x < 0 || p.y < 0 || p.x > 1 || p.y > 1) return;
          var l = Array.isArray(deskEd.adj.hl) ? deskEd.adj.hl : (deskEd.adj.hl = []);
          if (l.length >= DESK_HEAL_MAX) { showToast('Up to ' + DESK_HEAL_MAX + ' spots on one photo.', 2600); return; }
          l.push([+p.x.toFixed(4), +p.y.toFixed(4), +deskEd.healR.toFixed(4)]);
          deskEdMaskUi(false); deskEdSync(); deskEdSchedule();
        });
        deskEdCv.addEventListener('pointermove', function (e) { if (!deskEd.heal) return; deskEd.healHover = deskEdPt(e); deskEdHoverPaint(); });
        deskEdCv.addEventListener('pointerleave', function () { if (deskEd.healHover) { deskEd.healHover = null; deskEdHoverPaint(); } });
      }
      // The ring under the pointer (spot size) while removing blemishes.
      function deskEdHealOverlay() {
        if (!deskEd.heal || !deskEd.healHover || !deskEd.base) return;
        var w = deskEdCv.width, h = deskEdCv.height, ctx = deskEdCv.getContext('2d'), R = deskEd.healR * Math.max(w, h), lw = Math.max(1.5, Math.max(w, h) / 450);
        ctx.save(); ctx.lineWidth = lw; ctx.strokeStyle = '#fff'; ctx.shadowColor = 'rgba(0,0,0,.8)'; ctx.shadowBlur = lw * 2;
        ctx.beginPath(); ctx.arc(deskEd.healHover.x * w, deskEd.healHover.y * h, R, 0, Math.PI * 2); ctx.stroke(); ctx.restore();
      }
