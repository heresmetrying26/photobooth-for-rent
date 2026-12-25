      // ---- Photo quality for cameras over USB: the part every brand shares ----
      // A camera's photo (e.g. 24 MP, noisy at a high ISO) is shrunk into its box in halving steps (the browser's one-step shrink
      // skips pixels: grainy, jagged), then lightly denoised and sharpened at the size it is printed. The printed page gets a final
      // light sharpen (paper softens a picture).
      //
      // Each brand has its OWN profile in camera/brand-<name>.js (its settings keys, how strong the clean-up is, what it warns about).
      // To change how one brand's photos look, edit only that brand's file. Nothing here knows a brand's name.
      // A profile is made with camQMakeProfile({...}) and added to CAM_Q. The shot path (captureShot), the layout drawing and the
      // print step only ever call the camQ* functions below, with the profile of the camera that is connected right now.
      const CAM_Q = {};
      function camQProfile() { for (const id in CAM_Q) { try { if (CAM_Q[id].is()) return CAM_Q[id]; } catch (e) { } } return null; }
      function camQStore(key) { try { return localStorage.getItem(key); } catch (e) { return null; } }
      function camQSave(key, v) { try { localStorage.setItem(key, v); } catch (e) { } }
      // Default numbers: [auto, strong]. A brand overrides any of them in its own file.
      //   denoise: how much a pixel's brightness may differ from its neighbours and still be averaged with them
      //   sharpen: unsharp-mask amount for each box        page: the same, once more on the whole printed page
      const CAM_Q_TUNE = { denoise: [16, 30], sharpen: [0.6, 0.9], page: [0.35, 0.5] };
      function camQMakeProfile(o) {
        // isoClean / isoGrain: from the shot's EXIF ISO. Up to isoClean there is no grain worth removing (shrinking a big photo into its
        // box already averages the grain away), from isoGrain it is removed fully, in between lightly (see camQDenoiseFor).
        const p = Object.assign({ tooSlow: false, defaultClean: 'auto', isoWarn: 1600, isoClean: 1250, isoGrain: 3200, slowShutter: 1 / 60 }, o);
        p.tune = Object.assign({}, CAM_Q_TUNE, o.tune || {});
        p.classic = function () { return camQStore(p.keys.classic) === '1'; };
        p.tips = function () { return !p.classic() && camQStore(p.keys.tips) === '1'; };
        p.cleanMode = function () {
          if (p.tooSlow || p.classic()) return 'off';
          const v = camQStore(p.keys.clean);
          return (v === 'off' || v === 'strong' || v === 'auto') ? v : p.defaultClean;
        };
        return p;
      }

      // ISO / shutter / aperture / flash / exposure mode (and the rotation mark, 1 = upright) from the JPEG's EXIF block. null when not found.
      // flash = the camera's own EXIF Flash value (bit 0 = the flash fired), or -1 when the photo has no such record.
      // program = the EXIF ExposureProgram (1 manual, 2 program, 3 aperture priority, 4 shutter priority, 5-8 scene modes), 0 = not recorded.
      async function pbReadExif(blob) {
        try {
          const b = new Uint8Array(await blob.slice(0, 131072).arrayBuffer());
          if (b[0] !== 0xFF || b[1] !== 0xD8) return null;
          let p = 2;
          while (p + 10 < b.length && b[p] === 0xFF) {
            const mk = b[p + 1], len = (b[p + 2] << 8) | b[p + 3];
            if (len < 2) break;
            if (mk === 0xE1 && b[p + 4] === 0x45 && b[p + 5] === 0x78 && b[p + 6] === 0x69 && b[p + 7] === 0x66) {
              const t = p + 10, le = b[t] === 0x49;
              const u16 = function (o) { return le ? (b[o] | (b[o + 1] << 8)) : ((b[o] << 8) | b[o + 1]); };
              const u32 = function (o) { return le ? ((b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0) : (((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0); };
              const ifd = function (off, want) {
                const out = {}, n = u16(t + off);
                for (let k = 0; k < n; k++) {
                  const e = t + off + 2 + k * 12;
                  if (e + 12 > b.length) break;
                  const tag = u16(e), type = u16(e + 2);
                  if (want.indexOf(tag) < 0) continue;
                  if (type === 3) out[tag] = u16(e + 8);
                  else if (type === 4) out[tag] = u32(e + 8);
                  else if (type === 5) { const o = t + u32(e + 8), d = u32(o + 4); out[tag] = d ? u32(o) / d : 0; }
                }
                return out;
              };
              const top = ifd(u32(t + 4), [0x8769, 0x0112]);
              if (!top[0x8769] && !top[0x0112]) return null;
              const ex = top[0x8769] ? ifd(top[0x8769], [0x829A, 0x829D, 0x8827, 0x9209, 0x8822]) : {};
              return { shutter: ex[0x829A] || 0, f: ex[0x829D] || 0, iso: ex[0x8827] || 0, flash: ex[0x9209] === undefined ? -1 : ex[0x9209], program: ex[0x8822] || 0, orientation: top[0x0112] || 1 };
            }
            p += 2 + len;
          }
        } catch (e) { }
        return null;
      }
      function pbShutterText(s) { return !s ? '' : (s >= 0.5 ? (Math.round(s * 10) / 10) + ' s' : '1/' + Math.round(1 / s) + ' s'); }

      // What the camera itself recorded about its flash for this photo (EXIF Flash, bit 0 = fired). '' when the photo has no record.
      // Lets the operator tell "the flash fired but the room light was already enough" from "the camera never used its flash".
      function pbFlashText(ex) {
        if (!ex || typeof ex.flash !== 'number' || ex.flash < 0) return '';
        return (ex.flash & 1) ? 'Flash fired' : 'Flash did not fire';
      }
      // A flash photo taken faster than the camera can sync with a flash (most cameras: 1/160 to 1/250 s): the flash only lights part of the frame.
      // Manual strobes and wireless triggers do not set the EXIF flash bit, so when "Flash or strobe" is selected also check shutter vs sync.
      function pbFlashWarnings(ex, camName, light, profile) {
        const w = [];
        if (!ex || !(ex.shutter > 0)) return w;
        const fired = typeof ex.flash === 'number' && ex.flash >= 0 && (ex.flash & 1) === 1;
        if (!fired && light !== 'flash') return w;
        const p = profile || (camName && typeof camQProfile === 'function' ? camQProfile() : null);
        const sync = (p && p.guide && typeof p.guide.syncFor === 'function' && p.guide.syncFor(camName || '')) || (1 / 250);
        if (ex.shutter < sync - 1e-9) {
          w.push((fired ? 'The flash fired at ' : 'Flash or strobe mode with shutter ') + pbShutterText(ex.shutter) + ', faster than this camera can sync with a flash (' + pbShutterText(sync) + ' or slower), so the flash lights only part of the photo. Use a shutter of ' + pbShutterText(sync) + ' or slower (mode M or Tv).');
        }
        return w;
      }

      // ---- Camera check: what the camera is set to, against what suits the way the event is lit ----
      // The numbers are a starting point for a photobooth (guests 1 to 2 m away, moving a little, in a dim room), not a rule.
      // A brand changes any of them in its own profile (guide: { ... } in brand-<name>.js): the names of its exposure modes (modeNames),
      // the fastest shutter its flash can sync with (syncFor), where its mode dial is (modeHow) and what to do on that camera when the
      // flash did not fire (flashHow). ex = the numbers from pbReadExif (null before a test shot); light = 'flash' | 'steady' | 'room'.
      // shutter / slowest are exposure times in seconds; fMin / fMax and isoMax are the range that counts as fine.
      const CAM_GUIDE = {
        modeNames: ['', 'M', 'P', 'Av', 'Tv'],
        syncDefault: 1 / 200,
        light: {
          flash: { name: 'Flash or strobe', programs: [1], shutter: 1 / 160, slowest: 1 / 100, f: 5.6, fMin: 4, fMax: 11, iso: 400, isoMax: 800 },
          steady: { name: 'Steady lights', programs: [1], shutter: 1 / 125, slowest: 1 / 60, f: 4, fMin: 2.8, fMax: 8, iso: 800, isoMax: 1600 },
          room: { name: 'Room light only', programs: [3, 2], shutter: 1 / 60, slowest: 1 / 60, f: 4, fMin: 1, fMax: 5.6, iso: 1600, isoMax: 1600 }
        }
      };
      function camGuideModeName(g, program) {
        if (program >= 5 && program <= 8) return 'Scene';
        return (g.modeNames || CAM_GUIDE.modeNames)[program] || '';
      }
      function pbApertureText(f) { return f > 0 ? 'f/' + (Math.round(f * 10) / 10) : ''; }
      // The rows of the table: { key, label, current, suggested, status, how }. status: 'ok' | 'change' | 'info' | 'unknown'.
      // how = what to do about it, only for 'change'. Pure (no page access) so it can be tested.
      function camGuideRows(p, ex, light, camName) {
        const g = Object.assign({}, CAM_GUIDE, (p && p.guide) || {});
        const L = Object.assign({}, CAM_GUIDE.light[light] || CAM_GUIDE.light.flash, (g.light && g.light[light]) || {});
        const sync = (typeof g.syncFor === 'function' && g.syncFor(camName || '')) || g.syncDefault;
        const rows = [];
        const add = function (key, label, current, suggested, status, how) { rows.push({ key: key, label: label, current: current || '—', suggested: suggested, status: status, how: status === 'change' ? (how || '') : '' }); };
        // Mode (the dial on the camera: a program cannot change it)
        const wantMode = camGuideModeName(g, L.programs[0]);
        if (!(ex && ex.program)) add('mode', 'Mode', '', wantMode, 'unknown');
        else add('mode', 'Mode', camGuideModeName(g, ex.program), wantMode, L.programs.indexOf(ex.program) >= 0 ? 'ok' : 'change', (g.modeHow || 'Turn the mode dial on top of the camera to') + ' ' + wantMode + '.');
        // Shutter
        const wantShutter = Math.max(L.shutter, sync);
        if (!(ex && ex.shutter > 0)) add('shutter', 'Shutter', '', pbShutterText(wantShutter), 'unknown');
        else {
          const tooFast = light === 'flash' && ex.shutter < sync - 1e-9, tooSlow = ex.shutter > L.slowest + 1e-9;
          add('shutter', 'Shutter', pbShutterText(ex.shutter), pbShutterText(wantShutter), tooFast || tooSlow ? 'change' : 'ok',
            tooFast ? 'Faster than this camera can sync with a flash, so the flash lights only part of the photo. Use ' + pbShutterText(wantShutter) + ' or slower.'
              : light === 'flash' ? 'Slow for a flash photo: the room light adds blur and ghosting. Use ' + pbShutterText(wantShutter) + '.'
                : 'Slow: moving guests will blur. Use ' + pbShutterText(wantShutter) + ' or faster, and raise the ISO or add light.');
        }
        // Aperture
        if (!(ex && ex.f > 0)) add('aperture', 'Aperture', '', pbApertureText(L.f), 'unknown');
        else {
          const wide = ex.f < L.fMin - 0.05, narrow = ex.f > L.fMax + 0.05;
          add('aperture', 'Aperture', pbApertureText(ex.f), pbApertureText(L.f), wide || narrow ? 'change' : 'ok',
            wide ? 'Wide open: only part of a group will be sharp. Close it to ' + pbApertureText(L.f) + '.' : 'Closed down too far: little light reaches the camera. Open it to ' + pbApertureText(L.f) + '.');
        }
        // ISO
        if (!(ex && ex.iso > 0)) add('iso', 'ISO', '', String(L.iso), 'unknown');
        else add('iso', 'ISO', String(ex.iso), String(L.iso), ex.iso > L.isoMax ? 'change' : 'ok', 'Grain: ISO ' + ex.iso + ' is high. Add light or a flash so the camera can use ISO ' + L.iso + '.');
        // Flash: what the camera itself recorded for this photo
        const known = !!(ex && typeof ex.flash === 'number' && ex.flash >= 0), fired = known && (ex.flash & 1) === 1;
        if (!known) add('flash', 'Flash', '', light === 'flash' ? 'Fires' : 'Off', 'unknown');
        else if (light === 'flash') add('flash', 'Flash', fired ? 'Fired' : 'Did not fire', 'Fires', fired ? 'ok' : 'change', g.flashHow || 'Switch the flash on (raise the built-in flash, or turn on the flash on the hot shoe) and set it to automatic (TTL) flash.');
        else add('flash', 'Flash', fired ? 'Fired' : 'Off', 'Off', fired ? 'info' : 'ok');
        // The suggestion as a number, for the Apply button: shutter in seconds, aperture as the f-number, ISO.
        const wants = { shutter: wantShutter, aperture: L.f, iso: L.iso };
        rows.forEach(function (r) { if (wants[r.key]) r.want = wants[r.key]; });
        return rows;
      }
      // One line above the table, or ''.
      function camGuideNote(light, ex) {
        if (light === 'room') return 'Room light only: at an event a flash or steady lights are highly recommended.';
        if (!ex) return 'Take a test shot to read the camera’s settings.';
        return '';
      }

      // The "Camera check" card in the Camera step (#camGuide): lighting chips, the Current / Suggested table, and what to change.
      // camGuideEx = the numbers of the latest photo the camera took (a test shot or a session shot); null until there is one.
      var camGuideEx = null;
      function camGuideLight() { const v = camQStore('pb_cam_light'); return v === 'steady' || v === 'room' ? v : 'flash'; }
      function camGuideSetExif(ex) { camGuideEx = ex || null; try { camGuideRender(); } catch (e) { } }
      function camGuideRender() {
        const box = document.getElementById('camGuide'), tb = document.getElementById('camGuideRows');
        if (!box || !tb) return;
        camSettingsBind();
        const rb = document.getElementById('camGuideReadBtn'), ab = document.getElementById('camGuideApplyBtn');
        if (rb && !rb._pbBound) { rb._pbBound = true; rb.addEventListener('click', function () { camGuideMsg('Reading the camera…'); camGuideProbe().then(function () { camGuideMsg(camGuideCan ? '' : 'This camera cannot be read from here: take a test shot instead.'); }); }); }
        if (ab && !ab._pbBound) { ab._pbBound = true; ab.addEventListener('click', function () { camGuideApply(); }); }
        const light = camGuideLight(), p = camQProfile();
        box.querySelectorAll('[data-light]').forEach(function (b) {
          b.classList.toggle('active', b.dataset.light === light);
          if (!b._pbBound) { b._pbBound = true; b.addEventListener('click', function () { camQSave('pb_cam_light', b.dataset.light); camGuideRender(); }); }
        });
        const rows = camGuideRows(p, camGuideEx, light, (typeof usbCam !== 'undefined' && usbCam && usbCam.name) || '');
        const colour = { ok: '#1d6f45', change: '#b3261e', info: '#1f5fa8', unknown: 'var(--ink-dim)' };
        const mark = { ok: '✓ ', change: '⚠ ', info: '', unknown: '' };
        tb.textContent = '';
        rows.forEach(function (r) {
          const tr = document.createElement('tr');
          [r.label, mark[r.status] + r.current, r.suggested].forEach(function (t, i) {
            const td = document.createElement('td');
            td.textContent = t;
            td.style.cssText = 'padding:4px 6px; border-top:1px solid var(--line);' + (i === 0 ? 'font-weight:700;' : '') + (i === 1 ? 'font-weight:700; color:' + colour[r.status] + ';' : '');
            tr.appendChild(td);
          });
          tb.appendChild(tr);
        });
        const how = document.getElementById('camGuideHow');
        if (how) {
          how.textContent = '';
          rows.filter(function (r) { return r.how; }).forEach(function (r) { const d = document.createElement('div'); d.textContent = '⚠ ' + r.label + ': ' + r.how; how.appendChild(d); });
          how.style.display = how.firstChild ? 'block' : 'none';
        }
        const note = document.getElementById('camGuideNote'), nt = camGuideNote(light, camGuideEx);
        if (note) { note.textContent = nt; note.style.display = nt ? 'block' : 'none'; }
        try { if (p && typeof p.onGuideRender === 'function') p.onGuideRender(light); } catch (e) { }
      }

      // "Read from camera", manual settings and suggested settings use the native USB camera helper. Controls appear only when the
      // connected camera reports those properties; the mode dial stays on the camera and settings the camera refuses are reported.
      var camGuideCan = false;
      var camGuideProps = null;
      var camGuideProbeState = 'idle';
      function camGuideCamera() { return (typeof usbCam !== 'undefined' && usbCam && usbCam.camera && typeof usbCam.camera.getExposure === 'function') ? usbCam.camera : null; }
      function camGuideMsg(t) { const e = document.getElementById('camGuideApplyMsg'); if (e) { e.textContent = t || ''; e.style.display = t ? 'block' : 'none'; } }
      function camGuideApplyUi() { const r = document.getElementById('camGuideApplyRow'); if (r) r.style.display = camGuideCan ? 'block' : 'none'; }
      const PB_CAM_SETTING_CHOICES = {
        shutter: [1/4, 1/5, 1/6, 1/8, 1/10, 1/13, 1/15, 1/20, 1/25, 1/30, 1/40, 1/50, 1/60, 1/80, 1/100, 1/125, 1/160, 1/200, 1/250, 1/320, 1/400, 1/500, 1/640, 1/800, 1/1000, 1/1250, 1/1600, 1/2000, 1/2500, 1/3200, 1/4000, 1/5000, 1/6400, 1/8000],
        f: [1, 1.1, 1.2, 1.4, 1.6, 1.8, 2, 2.2, 2.5, 2.8, 3.2, 3.5, 4, 4.5, 5, 5.6, 6.3, 7.1, 8, 9, 10, 11, 13, 16, 18, 22, 32],
        iso: [50, 100, 125, 160, 200, 250, 320, 400, 500, 640, 800, 1000, 1250, 1600, 2000, 2500, 3200, 4000, 5000, 6400, 8000, 10000, 12800, 25600, 51200]
      };
      const PB_CAM_SETTING_FIELDS = [
        { key: 'shutter', id: 'camSettingsShutter', value: 'camSettingsShutterValue', row: 'camSettingsShutterRow', hint: 'camSettingsShutterHint' },
        { key: 'f', id: 'camSettingsAperture', value: 'camSettingsApertureValue', row: 'camSettingsApertureRow', hint: 'camSettingsApertureHint' },
        { key: 'iso', id: 'camSettingsIso', value: 'camSettingsIsoValue', row: 'camSettingsIsoRow', hint: 'camSettingsIsoHint' },
        { key: 'wb', id: 'camSettingsWb', row: 'camSettingsWbRow', hint: 'camSettingsWbHint' }
      ];
      function camSettingsFormat(key, value) {
        if (key === 'shutter') {
          if (!(value > 0)) return 'Auto / not reported';
          const dial = pbSnapShutter(value);
          return dial < 1 ? '1/' + Math.round(1 / dial) + ' s' : (Math.round(dial * 100) / 100) + ' s';
        }
        if (key === 'f') return value > 0 ? 'f/' + (Math.round(value * 10) / 10) : 'Not reported';
        if (key === 'iso') return value > 0 ? 'ISO ' + Math.round(value) : 'Auto / not reported';
        return 'WB ' + Math.round(value);
      }
      function camSettingsClosest(values, current, key) {
        if (!(current > 0) || !values.length) return '';
        let best = values[0], distance = Infinity;
        values.forEach(function (value) {
          const d = (key === 'shutter' || key === 'iso') ? Math.abs(Math.log(value / current)) : Math.abs(value - current);
          if (d < distance) { distance = d; best = value; }
        });
        return String(best);
      }
      function camSettingsChanged() {
        return PB_CAM_SETTING_FIELDS.some(function (field) {
          const el = document.getElementById(field.id);
          return el && !el.disabled && el.value && el.value !== el.dataset.initial;
        });
      }
      function camSettingsMsg(text) {
        const el = document.getElementById('camSettingsApplyMsg');
        if (el) { el.textContent = text || ''; el.style.display = text ? 'block' : 'none'; }
      }
      function camSettingsRender() {
        const note = document.getElementById('camSettingsNote'), fields = document.getElementById('camSettingsFields');
        const apply = document.getElementById('camSettingsApplyBtn');
        if (!note || !fields) return;
        const name = (typeof usbCam !== 'undefined' && usbCam && usbCam.name) || 'This camera';
        if (camGuideProbeState === 'reading') {
          note.textContent = 'Reading settings from ' + name + '…';
          fields.style.display = 'none';
        } else if (camGuideProbeState === 'error') {
          note.textContent = 'Could not communicate with ' + name + '. Check the USB connection and close any camera menus, then read again.';
          fields.style.display = 'none';
        } else if (camGuideProbeState === 'unsupported') {
          note.textContent = name + ' can take photos through this connection, but it does not let the app change exposure settings. Adjust them on the camera.';
          fields.style.display = 'none';
        } else if (camGuideProbeState === 'available' && camGuideProps) {
          note.textContent = 'Settings read from ' + name + '. Controls marked as locked cannot be changed in the camera’s current mode.';
          fields.style.display = 'grid';
          let visible = 0;
          PB_CAM_SETTING_FIELDS.forEach(function (field) {
            const row = document.getElementById(field.row), select = document.getElementById(field.id), hint = document.getElementById(field.hint);
            if (!row || !select || !hint) return;
            const settable = !!(camGuideProps.set && camGuideProps.set[field.key]);
            const current = Number(camGuideProps[field.key]);
            const choices = field.key === 'wb'
              ? (Array.isArray(camGuideProps.wbChoices) ? camGuideProps.wbChoices.map(function (x) { return ({ v: Number(x.v), label: String(x.label || ('WB ' + x.v)) }); }).filter(function (x) { return Number.isFinite(x.v); }) : [])
              : PB_CAM_SETTING_CHOICES[field.key].map(function (v) { return ({ v: v, label: camSettingsFormat(field.key, v) }); });
            const present = field.key === 'wb' ? choices.length > 0 : (current > 0 || settable);
            row.style.display = present ? '' : 'none';
            if (!present) return;
            visible++;
            let currentChoice = null;
            if (field.key === 'wb') {
              select.replaceChildren();
              choices.forEach(function (choice) {
                const option = document.createElement('option');
                option.value = String(choice.v);
                option.textContent = choice.label;
                select.appendChild(option);
              });
              currentChoice = choices.find(function (x) { return Number(x.v) === current; });
              if (currentChoice) select.value = String(current);
              else select.selectedIndex = -1;
              select.disabled = !settable || choices.length === 0;
              select.dataset.initial = select.value || '';
            } else {
              const rangeValues = PB_CAM_SETTING_CHOICES[field.key];
              const selected = camSettingsClosest(rangeValues, current, field.key);
              const index = selected ? rangeValues.findIndex(function (x) { return String(x) === selected; }) : Math.round((rangeValues.length - 1) / 2);
              select.min = '0';
              select.max = String(rangeValues.length - 1);
              select.step = '1';
              select.value = String(Math.max(0, index));
              select.disabled = !settable;
              select.dataset.initial = String(Math.max(0, index));
              const value = document.getElementById(field.value);
              if (value) value.textContent = 'Selected: ' + camSettingsFormat(field.key, rangeValues[Math.max(0, index)]);
            }
            hint.textContent = (Number.isFinite(current) && (current > 0 || field.key === 'wb')
              ? 'Current: ' + (field.key === 'wb' ? (currentChoice ? currentChoice.label : camSettingsFormat(field.key, current)) : camSettingsFormat(field.key, current)) + ' · '
              : '') + (settable ? 'Can change' : 'Locked by camera mode');
          });
          fields.style.display = visible ? 'grid' : 'none';
          if (!visible) note.textContent = name + ' answered, but did not provide adjustable exposure settings. Change them on the camera.';
        } else {
          const camera = typeof usbCam !== 'undefined' && usbCam && usbCam.camera;
          note.textContent = camera
            ? name + ' is connected, but this camera connection does not provide in-app exposure controls. Adjust them on the camera.'
            : 'Connect a supported camera by USB, then select “Read from camera”. If no controls appear, adjust exposure on the camera itself.';
          fields.style.display = 'none';
        }
        if (apply) apply.disabled = camGuideProbeState !== 'available' || !camSettingsChanged();
        try { liveAssistRender(); } catch (e) { }
      }
      function camSettingsBind() {
        const read = document.getElementById('camSettingsReadBtn'), apply = document.getElementById('camSettingsApplyBtn');
        if (read && !read._pbBound) {
          read._pbBound = true;
          read.addEventListener('click', function () { camGuideProbe(); });
        }
        if (apply && !apply._pbBound) {
          apply._pbBound = true;
          apply.addEventListener('click', function () { camSettingsApply(); });
        }
        PB_CAM_SETTING_FIELDS.forEach(function (field) {
          const select = document.getElementById(field.id);
          if (select && !select._pbBound) {
            select._pbBound = true;
            const update = function () {
              if (field.key !== 'wb') {
                const values = PB_CAM_SETTING_CHOICES[field.key], value = document.getElementById(field.value);
                if (value && values[Number(select.value)] !== undefined) value.textContent = 'Selected: ' + camSettingsFormat(field.key, values[Number(select.value)]);
              }
              const button = document.getElementById('camSettingsApplyBtn');
              if (button) button.disabled = !camSettingsChanged();
            };
            select.addEventListener(field.key === 'wb' ? 'change' : 'input', update);
          }
        });
      }
      // A camera reports its shutter as a count of 0.0001 s (1/160 s comes as 0.0063): show the speed its dial calls it (1/160, not 1/159).
      const PB_SHUTTERS = [8000, 6400, 5000, 4000, 3200, 2500, 2000, 1600, 1250, 1000, 800, 640, 500, 400, 320, 250, 200, 160, 125, 100, 80, 60, 50, 40, 30, 25, 20, 15, 13, 10, 8, 6, 5, 4];
      function pbSnapShutter(s) {
        if (!(s > 0) || s >= 0.3) return s || 0;   // 1/3 s and slower: the number already is what the dial shows
        let best = s, bd = Infinity;
        PB_SHUTTERS.forEach(function (n) { const d = Math.abs(Math.log(1 / n) - Math.log(s)); if (d < bd) { bd = d; best = 1 / n; } });
        return best;
      }
      // The camera's own numbers become the table's "Current". Whether the flash fired is only known from a photo: kept from the last one.
      function camGuideTake(j) {
        camGuideEx = { program: j.program || 0, shutter: pbSnapShutter(j.shutter || 0), f: j.f || 0, iso: j.iso || 0, flash: camGuideEx && typeof camGuideEx.flash === 'number' ? camGuideEx.flash : -1 };
        camGuideRender();
      }
      // Asked once when the camera connects (and by "Read from camera"): can this camera be read and set from here?
      async function camGuideProbe() {
        const cam = camGuideCamera();
        _liveAssistCheckedCam = null;
        camGuideCan = false;
        camGuideProps = null;
        camGuideProbeState = cam ? 'reading' : 'idle';
        camSettingsRender();
        if (cam) {
          try {
            const j = await cam.getExposure();
            if (j && j.supported) {
              camGuideCan = true;
              camGuideProps = j;
              camGuideProbeState = 'available';
              camGuideTake(j);
            } else if (j && j.supported === false) {
              camGuideProbeState = 'unsupported';
            } else {
              camGuideProbeState = 'error';
            }
          } catch (e) { camGuideProbeState = 'error'; }
        }
        camGuideApplyUi();
        camSettingsRender();
        try { if (typeof liveAssistMaybeAuto === 'function') liveAssistMaybeAuto(); } catch (e) { }
      }
      async function camGuideApply() {
        const cam = camGuideCamera();
        if (!cam) return;
        const rows = camGuideRows(camQProfile(), camGuideEx, camGuideLight(), (usbCam && usbCam.name) || '');
        const want = {};
        rows.forEach(function (r) { if (r.want && r.status === 'change') want[r.key === 'aperture' ? 'f' : r.key] = r.want; });
        if (!Object.keys(want).length) { camGuideMsg(camGuideEx ? 'Nothing to change: the settings already match.' : 'Take a test shot or press Read from camera first.'); return; }
        camGuideMsg('Setting the camera…');
        let j = null;
        try { j = await cam.setExposure(want); } catch (e) { camGuideMsg('The camera did not answer. Change the settings on the camera instead.'); return; }
        if (!j || j.supported === false) { camGuideMsg('This camera cannot be set from here. Change the settings on the camera instead.'); return; }
        const names = { shutter: 'Shutter', f: 'Aperture', iso: 'ISO' }, notDone = [];
        Object.keys(j.results || {}).forEach(function (k) {
          const s = j.results[k];
          if (s === 'locked') notDone.push(names[k] + ' is set by the camera in its current mode (turn the mode dial to the suggested mode first)');
          else if (s === 'refused' || s === 'unsupported') notDone.push(names[k] + ' was not accepted: change it on the camera');
        });
        camGuideProps = j;
        camGuideProbeState = 'available';
        camSettingsRender();
        camGuideTake(j);
        camGuideMsg(notDone.length ? 'Done, except: ' + notDone.join('; ') + '.' : 'Done. The camera now shows the suggested settings.');
      }
      async function camSettingsApply() {
        const cam = camGuideCamera();
        if (!cam || !camGuideProps) { camSettingsMsg('Read from the camera first.'); return; }
        const want = {};
        PB_CAM_SETTING_FIELDS.forEach(function (field) {
          const el = document.getElementById(field.id);
          if (!el || el.disabled || !el.value || el.value === el.dataset.initial) return;
          want[field.key] = field.key === 'wb'
            ? Number(el.value)
            : PB_CAM_SETTING_CHOICES[field.key][Number(el.value)];
        });
        if (!Object.keys(want).length) { camSettingsMsg('Choose at least one setting to change.'); return; }
        const button = document.getElementById('camSettingsApplyBtn');
        if (button) button.disabled = true;
        camSettingsMsg('Applying settings to the camera…');
        let j;
        try { j = await cam.setExposure(want); }
        catch (e) { camSettingsMsg('The camera did not answer. Check the connection and read its settings again.'); camSettingsRender(); return; }
        if (!j || j.supported === false) {
          camGuideProps = null;
          camGuideCan = false;
          camGuideProbeState = 'unsupported';
          camGuideApplyUi();
          camSettingsRender();
          camSettingsMsg('This camera connection does not allow these settings to be changed. Adjust them on the camera.');
          return;
        }
        camGuideProps = j;
        camGuideProbeState = 'available';
        camGuideCan = true;
        camGuideTake(j);
        const names = { shutter: 'Shutter', f: 'Aperture', iso: 'ISO', wb: 'White balance' }, notDone = [];
        Object.keys(j.results || {}).forEach(function (key) {
          const state = j.results[key];
          if (state === 'locked') notDone.push(names[key] + ' is locked by the current camera mode');
          else if (state === 'refused' || state === 'unsupported') notDone.push(names[key] + ' was not accepted by the camera');
        });
        camSettingsRender();
        camSettingsMsg(notDone.length ? 'Camera updated. ' + notDone.join('; ') + '.' : 'Camera settings updated.');
      }

      // ---- Brighter live view from the camera (a camera the Windows camera part can set the ISO of while live view runs) ----
      // The camera's live picture follows the photo's exposure, so with a flash, a strobe or mirror glass it looks dark while the photo
      // is fine. Raising the camera's ISO only while live view runs brightens it. The camera part puts the photo's own ISO back before
      // every shot (usbLiveAssistRelease at "Pose", and again right before the shutter), so photos are never taken at the raised ISO.
      // Auto mode is off by default. When the operator turns it on and a supported camera connects and its raw live picture looks dark (< 42% brightness), the booth
      // automatically finds the lowest ISO that makes it bright and saves it (already bright cameras are untouched with zero ISO writes).
      // The operator can also click Auto setup anytime, pick any ISO by hand, or pick Off (persisted as mode "off").
      // Top-level names here are var / function (never const / let): the camera connects from earlier code and must never meet a TDZ.
      var PB_LIVE_ISO_KEY = 'pb_live_iso', PB_LIVE_ISO_MODE_KEY = 'pb_live_iso_mode';
      var PB_LIVE_ISO_STEPS = [100, 200, 400, 800, 1600, 3200, 6400, 12800];
      var PB_LIVE_AUTO_CAP = 6400;   // Auto setup never goes above this (more is mostly noise); 12800 can be picked by hand
      var PB_LIVE_LOOK_LO = 0.42, PB_LIVE_LOOK_HI = 0.70, PB_LIVE_LOOK_AIM = 0.52;   // brightness of the raw picture (liveAutoMeasure gm, 0..1)
      var liveAssistBusy = false;
      var _liveAssistCheckedCam = null;
      var _liveAssistLastTryAt = 0;
      function liveAssistMode() {
        let m = camQStore(PB_LIVE_ISO_MODE_KEY);
        // Off by default since 2026-12-21. "auto" saved before that was the app's own default, not a choice: switched off once.
        // An ISO set by hand stays, and Auto chosen after this stays on.
        if (camQStore('pb_live_iso_off_once') !== '1') {
          camQSave('pb_live_iso_off_once', '1');
          if (m === 'auto') { camQSave(PB_LIVE_ISO_KEY, '0'); camQSave(PB_LIVE_ISO_MODE_KEY, 'off'); m = 'off'; }
        }
        return m === 'manual' || m === 'auto' ? m : 'off';
      }
      function liveAssistIso() {
        if (liveAssistMode() === 'off') return 0;
        try { const v = Math.round(Number(localStorage.getItem(PB_LIVE_ISO_KEY))); return v > 0 && v <= 12800 ? v : 0; } catch (e) { return 0; }
      }
      function liveAssistSave(iso, mode) {
        camQSave(PB_LIVE_ISO_KEY, String(iso > 0 ? iso : 0));
        camQSave(PB_LIVE_ISO_MODE_KEY, mode || (iso > 0 ? 'auto' : 'off'));
      }
      function liveAssistMsg(t, bad) { const e = document.getElementById('liveAssistMsg'); if (e) { e.textContent = t || ''; e.style.color = bad ? '#b3261e' : ''; } }
      function liveAssistPct(gm) { return Math.round(Math.max(0, Math.min(1, gm)) * 100); }
      function liveAssistShootingNow() {
        try { if (vgIsOpen()) return true; } catch (e) { }          // the guestbook may be using its own ISO
        if (typeof countingDown !== 'undefined' && countingDown) return true;
        if (typeof usbCam !== 'undefined' && usbCam && (usbCam.shooting || usbCam.holdLive || usbCam.sleeping)) return true;
        if (typeof sess !== 'undefined' && sess && sess.reviewing) return true;
        return false;
      }
      // The camera would not take its photo ISO back (rare): the camera part has switched the assist off. Say so, and keep it off.
      function liveAssistFault() {
        _liveAssistCheckedCam = camGuideCamera();
        liveAssistSave(0, 'off');
        try { showToast('The camera would not take its photo ISO back, so “Brighter live view” was switched off. Check the ISO on the camera.', 12000); } catch (e) { }
        liveAssistMsg('The camera would not take its photo ISO back, so this was switched off. Check the ISO on the camera, then try again.', true);
        try { liveAssistRender(); } catch (e) { }
      }
      function liveAssistRender() {
        const box = document.getElementById('liveAssistBox');
        if (!box) return;
        const cam = camGuideCamera();
        const can = !!(cam && typeof cam.liveAssist === 'function' && camGuideProbeState === 'available' && camGuideProps && camGuideProps.liveAssist === true);
        box.style.display = can ? 'block' : 'none';
        if (!can) return;
        const sel = document.getElementById('liveAssistSel'), btn = document.getElementById('liveAssistAutoBtn');
        if (sel && !sel._pbBound) {
          sel._pbBound = true;
          sel.addEventListener('change', function () {
            if (sel.value === 'auto') liveAssistAuto();
            else liveAssistManual(Number(sel.value) || 0);
          });
        }
        if (btn && !btn._pbBound) { btn._pbBound = true; btn.addEventListener('click', function () { liveAssistAuto(); }); }
        const mode = liveAssistMode(), cur = liveAssistIso();
        if (sel) { sel.value = mode === 'auto' ? 'auto' : (mode === 'off' ? '0' : String(cur)); sel.disabled = liveAssistBusy; }
        if (btn) btn.disabled = liveAssistBusy;
        const msg = document.getElementById('liveAssistMsg');
        if (msg && !msg.textContent && !liveAssistBusy) {
          if (mode === 'off') {
            msg.textContent = 'Off: live view shows the camera’s own brightness. Choose Auto or press Auto setup to brighten it.';
          } else if (cur > 0) {
            msg.textContent = (mode === 'auto' ? 'Auto (on)' : 'On, set by you') + ': live view runs at ISO ' + cur + ' while guests watch. Photos use the camera’s own ISO' + (camGuideProps.iso > 0 ? ' (' + camGuideProps.iso + ')' : '') + '.';
          } else {
            msg.textContent = 'Auto (on): checks the live picture automatically and raises ISO only if it looks dark. Photos are never changed.';
          }
        }
      }
      // Wait for n new live pictures (or ms). true = they came.
      function liveAssistWaitFrames(n, ms) {
        return new Promise(function (resolve) {
          const start = (typeof usbCam !== 'undefined' && usbCam && usbCam.frameSeq) || 0, t0 = Date.now();
          (function poll() {
            const got = ((typeof usbCam !== 'undefined' && usbCam && usbCam.frameSeq) || 0) - start;
            if (got >= n) return resolve(true);
            if (Date.now() - t0 > ms) return resolve(false);
            setTimeout(poll, 40);
          })();
        });
      }
      // How bright the camera's raw live picture is right now: the middle of three readings, each on a fresh picture. null = unreadable.
      async function liveAssistLook() {
        if (typeof liveAutoMeasure !== 'function') return null;
        const v = [];
        for (let i = 0; i < 3; i++) {
          await liveAssistWaitFrames(2, 2500);
          let m = null;
          try { m = liveAutoMeasure(); } catch (e) { }
          if (m && m.gm > 0) v.push(m);
        }
        if (!v.length) return null;
        v.sort(function (a, b) { return a.gm - b.gm; });
        return v[Math.floor(v.length / 2)];
      }
      function liveAssistResultText(j, iso, who) {
        if (!(iso > 0)) return 'Off: live view shows the camera’s own brightness.';
        if (!j.supported) return 'Saved, but the camera does not let the app change ISO in its current mode, so nothing is raised. Use the mode dial (M, Av or Tv).';
        if (j.boosted) return 'Live view runs at ISO ' + j.boostIso + ' while guests watch (set by ' + who + '). Photos are taken at ISO ' + j.shotIso + '.';
        return 'Saved ISO ' + iso + ', but nothing is raised right now: the photo ISO (' + j.shotIso + ') is already that high, or the camera is on Auto ISO.';
      }
      async function liveAssistManual(iso) {
        const cam = camGuideCamera();
        if (!cam || typeof cam.liveAssist !== 'function' || liveAssistBusy) return;
        liveAssistBusy = true;
        liveAssistRender();
        try {
          liveAssistMsg(iso > 0 ? 'Setting live view to ISO ' + iso + '…' : 'Switching it off…');
          const j = await cam.liveAssist({ iso: iso });
          if (!j) { liveAssistMsg('This camera connection cannot do that, so nothing was changed.', true); return; }
          if (j.fault) { liveAssistFault(); return; }
          _liveAssistCheckedCam = cam;
          liveAssistSave(iso, iso > 0 ? 'manual' : 'off');
          liveAssistMsg(liveAssistResultText(j, iso, 'you'));
          try { usbLog('live-assist', { by: 'operator', wantedIso: iso, boosted: j.boosted, boostIso: j.boostIso, shotIso: j.shotIso }); } catch (e) { }
        } catch (e) {
          liveAssistMsg('The camera did not answer. Check the connection and try again.', true);
        } finally {
          liveAssistBusy = false;
          liveAssistRender();
        }
      }
      async function liveAssistAuto(opts) {
        const silent = !!(opts && opts.silent);
        const cam = camGuideCamera();
        if (!cam || typeof cam.liveAssist !== 'function' || liveAssistBusy) return;
        const abortedForShot = function () { return silent && liveAssistShootingNow(); };
        if (abortedForShot()) return;
        liveAssistBusy = true;
        liveAssistRender();
        const trail = [];
        let sent = null;   // the last live view ISO given to the camera part: it must end up equal to what is saved
        let markChecked = !silent;
        const send = function (iso) { sent = iso; return cam.liveAssist({ iso: iso }); };
        try {
          if (silent) {
            if (typeof liveAutoMeasure !== 'function') return;
            const curIso = liveAssistIso();
            let curLook = null;
            try { curLook = liveAutoMeasure(); } catch (e) { }
            if (!curLook || !(curLook.gm > 0)) return;   // lens cap / blank frame: leave unchecked so it can run once a real picture arrives
            if (curIso === 0 && curLook.gm >= PB_LIVE_LOOK_LO) {
              markChecked = true;
              liveAssistSave(0, 'auto');
              liveAssistMsg('Auto (on): the live picture already looks bright (brightness ' + liveAssistPct(curLook.gm) + ' of 100), so nothing was raised.');
              trail.push({ iso: Number(camGuideProps && camGuideProps.iso) || 0, gm: Math.round(curLook.gm * 100) / 100, alreadyBright: true });
              return;
            }
            if (curIso > 0 && curLook.gm >= PB_LIVE_LOOK_LO && curLook.gm <= 0.78) {
              markChecked = true;
              liveAssistMsg('Auto (on): live view runs at ISO ' + curIso + ' (brightness ' + liveAssistPct(curLook.gm) + ' of 100). Photos use the camera’s own ISO' + (camGuideProps && camGuideProps.iso > 0 ? ' (' + camGuideProps.iso + ')' : '') + '.');
              trail.push({ iso: curIso, gm: Math.round(curLook.gm * 100) / 100, kept: true });
              return;
            }
            if (abortedForShot()) return;
          } else {
            liveAssistMsg('Waking the live picture…');
            try { if (typeof usbEnsureLive === 'function') await usbEnsureLive(); } catch (e) { }
            if (!(await liveAssistWaitFrames(3, 8000))) { liveAssistMsg('There is no live picture yet. Wait until it shows on this step, then try again.', true); return; }
          }
          // 1. The camera's own look: assist off, read what the photo ISO is.
          if (!silent) liveAssistMsg('Looking at the live picture…');
          const hadBoost = liveAssistIso() > 0;
          let j = await send(0);
          if (abortedForShot()) return;
          if (!j) { if (!silent) liveAssistMsg('This camera connection cannot do that, so nothing was changed.', true); return; }
          if (!j.supported) { markChecked = true; if (!silent) liveAssistMsg('The camera does not let the app change ISO in its current mode (the mode dial locks it). Turn the dial to M, Av or Tv, or raise the ISO on the camera itself.', true); return; }
          const base = Number(j.shotIso) || 0;
          if (!(base > 0)) { markChecked = true; if (!silent) liveAssistMsg('The camera is on Auto ISO. Choose a fixed ISO on the camera first, then run Auto setup again.', true); return; }
          if (hadBoost || !silent) await liveAssistWaitFrames(6, 3000);
          if (abortedForShot()) return;
          let look = await liveAssistLook();
          if (abortedForShot()) return;
          if (!look) { if (!silent) liveAssistMsg('The live picture is black or cannot be read. Check the lens cap and that live view is on, then try again.', true); return; }
          const first = look.gm;
          trail.push({ iso: base, gm: Math.round(look.gm * 100) / 100 });
          if (look.gm >= PB_LIVE_LOOK_LO) {
            markChecked = true;
            liveAssistSave(0, 'auto');
            liveAssistMsg('The live picture already looks bright (brightness ' + liveAssistPct(first) + ' of 100), so nothing was raised. Live view shows the camera’s own brightness.');
            return;
          }
          // 2. Raise the ISO a step at a time. The jump is planned from how dark it is (a stop of ISO is about 1.4x brighter on screen),
          // then checked on the real picture; never above the Auto setup limit.
          let iso = base;
          for (let round = 0; round < 6; round++) {
            if (abortedForShot()) return;
            const stops = Math.max(1, Math.round(2.2 * Math.log2(PB_LIVE_LOOK_AIM / Math.max(look.gm, 0.03))));
            const want = iso * Math.pow(2, stops);
            let next = PB_LIVE_ISO_STEPS.find(function (s) { return s >= want * 0.97; }) || PB_LIVE_AUTO_CAP;
            next = Math.min(next, PB_LIVE_AUTO_CAP);
            if (next <= iso * 1.05) break;   // already at the limit
            if (!silent) liveAssistMsg('Trying ISO ' + next + '…');
            j = await send(next);
            if (abortedForShot()) return;
            if (!j) { if (!silent) liveAssistMsg('The camera did not answer. Nothing was saved.', true); return; }
            if (j.fault) { liveAssistFault(); return; }
            if (!j.boosted) break;           // the camera would not go to that ISO
            iso = Number(j.boostIso) || next;
            await liveAssistWaitFrames(6, 3000);
            if (abortedForShot()) return;
            look = await liveAssistLook();
            if (abortedForShot()) return;
            if (!look) { if (!silent) liveAssistMsg('The live picture could not be read. Nothing was saved.', true); return; }
            trail.push({ iso: iso, gm: Math.round(look.gm * 100) / 100 });
            if (look.gm >= PB_LIVE_LOOK_LO) break;
          }
          // 3. A big jump can overshoot: try the step just below, and keep it if that is still bright enough.
          if (!abortedForShot() && look.gm > PB_LIVE_LOOK_HI && iso > base * 1.05) {
            const lower = PB_LIVE_ISO_STEPS.filter(function (s) { return s < iso * 0.99 && s > base * 1.05; }).pop();
            if (lower) {
              const back = await send(lower);
              if (abortedForShot()) return;
              if (back && back.boosted && !back.fault) {
                await liveAssistWaitFrames(6, 3000);
                if (abortedForShot()) return;
                const lk = await liveAssistLook();
                if (abortedForShot()) return;
                if (lk && lk.gm >= PB_LIVE_LOOK_LO) { look = lk; iso = Number(back.boostIso) || lower; trail.push({ iso: iso, gm: Math.round(lk.gm * 100) / 100 }); }
                else await send(iso);   // not bright enough one step lower: back to where it was
              } else { await send(iso); }
            }
          }
          if (abortedForShot()) return;
          if (!(iso > base * 1.05)) {
            markChecked = true;
            liveAssistSave(0, 'auto');
            if (!silent) liveAssistMsg('Auto setup could not raise the ISO: the camera did not accept a higher one. Live view shows the camera’s own brightness.', true);
            return;
          }
          markChecked = true;
          liveAssistSave(iso, 'auto');
          const ok = look.gm >= PB_LIVE_LOOK_LO;
          liveAssistMsg('The live picture looked dark (brightness ' + liveAssistPct(first) + ' of 100). Live view now runs at ISO ' + iso + ' (brightness ' + liveAssistPct(look.gm) + ' of 100). Photos are still taken at ISO ' + base + '.' +
            (ok ? '' : ' It is still a little dim: add light on the guests, or pick a higher ISO yourself. The app also brightens it on screen.'));
        } catch (e) {
          if (!silent) liveAssistMsg('Auto setup stopped: the camera did not answer. Check the connection and try again. Nothing was saved.', true);
        } finally {
          if (markChecked) _liveAssistCheckedCam = cam;
          // However it ended, the camera part must run what is saved (a stop halfway must not leave a raised ISO that was never saved).
          if (sent !== null && sent !== liveAssistIso()) { try { await cam.liveAssist({ iso: liveAssistIso() }); } catch (e) { } }
          if (trail.length || !silent) try { usbLog('live-assist', { by: silent ? 'auto-default' : 'auto-setup', saved: liveAssistIso(), trail: trail }); } catch (e) { }
          liveAssistBusy = false;
          liveAssistRender();
        }
      }
      function liveAssistMaybeAuto() {
        if (liveAssistBusy || liveAssistMode() !== 'auto' || liveAssistShootingNow()) return;
        const cam = camGuideCamera();
        if (!cam || typeof cam.liveAssist !== 'function' || _liveAssistCheckedCam === cam) return;
        if (camGuideProbeState !== 'available' || !camGuideProps || camGuideProps.liveAssist !== true || camGuideProps.liveFault) return;
        if (!(Number(camGuideProps.iso) > 0)) { _liveAssistCheckedCam = cam; return; }   // Auto ISO: never touch
        const minFrames = liveAssistIso() > 0 ? 6 : 3;
        const hasFrames = typeof usbCam !== 'undefined' && usbCam && usbCam.hasFrame && (usbCam.frameSeq || 0) >= minFrames;
        if (!hasFrames) return;
        const now = Date.now();
        if (now - _liveAssistLastTryAt < 2000) return;
        _liveAssistLastTryAt = now;
        return liveAssistAuto({ silent: true });
      }
      function liveAssistOnFrame() {
        const cam = camGuideCamera();
        if (!cam || _liveAssistCheckedCam === cam || liveAssistBusy || liveAssistMode() !== 'auto') return;
        return liveAssistMaybeAuto();
      }

      // What to tell the operator about a photo: grain, motion blur, no focus lock. A brand can add its own lines (p.extraWarnings).
      function camQWarnings(p, ex, focusMiss) {
        const w = [];
        if (focusMiss) w.push(p.focusMissText || 'The camera could not lock focus on this photo. Check the lens switch is on AF, add light, and point at something with detail.');
        if (ex && ex.iso >= p.isoWarn) w.push('ISO ' + ex.iso + ' adds visible grain. Add light, use the flash, or open the aperture, so the camera can use a lower ISO.');
        if (ex && ex.shutter > p.slowShutter) w.push('Shutter ' + pbShutterText(ex.shutter) + ' is slow: moving guests will blur. Add light or flash, or allow a higher ISO.');
        if (typeof p.extraWarnings === 'function') { try { p.extraWarnings(ex, focusMiss).forEach(function (t) { w.push(t); }); } catch (e) { } }
        return w;
      }

      // Edge-preserving denoise (3x3, weights fall off with the brightness difference) then a fine unsharp mask, in place.
      // d = RGBA bytes. tune = { denoise: [auto, strong], sharpen: [auto, strong] } (see CAM_Q_TUNE).
      function pbCleanPixels(d, w, h, mode, denoise, tune) {
        tune = tune || CAM_Q_TUNE;
        const strong = mode === 'strong', n = w * h, si = strong ? 1 : 0;
        const amt = tune.sharpen[si];
        let src = d;
        if (denoise) {
          const T = Math.max(1, tune.denoise[si]), inv = 1 / (T * T), lum = new Uint8Array(n);
          for (let i = 0, p = 0; i < n; i++, p += 4) lum[i] = (d[p] * 77 + d[p + 1] * 150 + d[p + 2] * 29) >> 8;
          src = new Uint8ClampedArray(d.length); src.set(d);
          for (let y = 1; y < h - 1; y++) {
            for (let x = 1; x < w - 1; x++) {
              const i = y * w + x, l0 = lum[i]; let sr = 0, sg = 0, sb = 0, sw = 0;
              for (let dy = -1; dy <= 1; dy++) {
                for (let dx = -1; dx <= 1; dx++) {
                  const j = i + dy * w + dx, df = lum[j] - l0, wt = 1 / (1 + df * df * inv), q = j * 4;
                  sr += d[q] * wt; sg += d[q + 1] * wt; sb += d[q + 2] * wt; sw += wt;
                }
              }
              const p = i * 4; src[p] = sr / sw; src[p + 1] = sg / sw; src[p + 2] = sb / sw;
            }
          }
        }
        for (let y = 1; y < h - 1; y++) {
          for (let x = 1; x < w - 1; x++) {
            const p = (y * w + x) * 4;
            for (let c = 0; c < 3; c++) {
              const o = p + c, m = (src[o - 4 - w * 4] + src[o - w * 4] + src[o + 4 - w * 4] + src[o - 4] + src[o] + src[o + 4] + src[o - 4 + w * 4] + src[o + w * 4] + src[o + 4 + w * 4]) / 9;
              d[o] = src[o] + amt * (src[o] - m);   // Uint8ClampedArray clamps + rounds
            }
          }
        }
      }
      function pbSharpenPage(d, w, h, amt) {
        const src = new Uint8ClampedArray(d.length); src.set(d);
        for (let y = 1; y < h - 1; y++) {
          for (let x = 1; x < w - 1; x++) {
            const p = (y * w + x) * 4;
            for (let c = 0; c < 3; c++) {
              const o = p + c, m = (src[o - 4 - w * 4] + src[o - w * 4] + src[o + 4 - w * 4] + src[o - 4] + src[o] + src[o + 4] + src[o - 4 + w * 4] + src[o + w * 4] + src[o + 4 + w * 4]) / 9;
              d[o] = src[o] + amt * (src[o] - m);
            }
          }
        }
      }

      // Print sharpening for a 600 dpi page (Epson L8050 through its Windows driver). pbSharpenPage looks one pixel around each pixel: on a
      // 300 dpi page that is detail the eye sees on paper, on a 600 dpi page it is half that size and hardly shows. This one looks two pixels
      // around, so a 600 dpi page gets the same crispness as a 300 dpi page did. Brightness only (no coloured edges), faint grain
      // (under PRINT600_CORE levels) is left alone, and PRINT600_MAX keeps lettering from getting a bright or dark outline.
      const PRINT600_AMT = 0.45, PRINT600_CORE = 1.5, PRINT600_MAX = 28;
      function pbSharpenPage600(d, w, h, amt) {
        if (w < 5 || h < 5) return;
        const n = w * h, Y = new Uint8Array(n), H = new Uint16Array(n), col = new Uint16Array(w);
        for (let i = 0, o = 0; i < n; i++, o += 4) Y[i] = (77 * d[o] + 150 * d[o + 1] + 29 * d[o + 2] + 128) >> 8;
        for (let y = 0; y < h; y++) {                                  // five across
          const r = y * w;
          let s = Y[r] + Y[r + 1] + Y[r + 2] + Y[r + 3] + Y[r + 4];
          H[r + 2] = s;
          for (let x = 3; x < w - 2; x++) { s += Y[r + x + 2] - Y[r + x - 3]; H[r + x] = s; }
        }
        for (let y = 0; y < 5; y++) for (let x = 0; x < w; x++) col[x] += H[y * w + x];
        for (let y = 2; y < h - 2; y++) {                              // five down, kept as a running sum per column
          const r = y * w;
          for (let x = 2; x < w - 2; x++) {
            let k = Y[r + x] - col[x] / 25;
            if (k > PRINT600_CORE) k -= PRINT600_CORE; else if (k < -PRINT600_CORE) k += PRINT600_CORE; else continue;
            k *= amt;
            if (k > PRINT600_MAX) k = PRINT600_MAX; else if (k < -PRINT600_MAX) k = -PRINT600_MAX;
            const o = (r + x) * 4;
            d[o] += k; d[o + 1] += k; d[o + 2] += k;                   // Uint8ClampedArray clamps + rounds
          }
          if (y + 3 < h) for (let x = 2, a = (y + 3) * w, b = (y - 2) * w; x < w - 2; x++) col[x] += H[a + x] - H[b + x];
        }
      }

      // How much grain removal a shot gets: 0 none, 1 full, in between light. The grain average blends a pixel with its neighbours
      // whenever they look alike, and real fine detail of low contrast (skin pores, eyelashes, hair) looks alike too: measured
      // on a +-8 level texture at print size, the average kept 7-48% of the detail, against 65-95% for a plain shrink. That is
      // why a clean photo was sharp on its own but soft inside a frame. A low-ISO photo has no grain worth that, so it is only
      // sharpened; grain removal comes in lightly, then fully, as the ISO climbs. Strong (dim rooms) always removes it fully.
      // A shot with no EXIF ISO (a webcam) is left as before.
      function camQDenoiseFor(p, img, mode) {
        if (mode === 'strong') return 1;
        const iso = img && img._cqIso;
        if (!(iso > 0)) return 1;
        if (iso <= p.isoClean) return 0;
        if (iso < p.isoGrain) return 0.6;
        return 1;
      }

      // The between-photos draw (camQPrewarm) does the clean-up on a second processor core: the same function on the same
      // pixels, so the same photo, without holding the screen. Laptop app only. A photo needed before its turn comes back,
      // or on a computer where this can't start, is cleaned on the spot as before.
      var camQBgOn = false, camQBg = null, camQBgSeq = 0;
      function camQBgWorker() {
        if (camQBg !== null) return camQBg;
        try {
          if (typeof DESKTOP === 'undefined' || !DESKTOP || typeof Worker !== 'function') return (camQBg = false);
          const src = 'var clean = ' + pbCleanPixels.toString() + ';\n' +
            'onmessage = function (e) { var m = e.data; try { clean(new Uint8ClampedArray(m.buf), m.w, m.h, m.mode, m.denoise, m.tune); postMessage({ id: m.id, buf: m.buf }, [m.buf]); } catch (err) { postMessage({ id: m.id }); } };';
          const w = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
          w.jobs = new Map();
          w.onmessage = function (e) { camQBgDone(w, e.data); };
          w.onerror = function () { camQBg = false; w.jobs.clear(); try { w.terminate(); } catch (e2) { } };
          return (camQBg = w);
        } catch (e) { return (camQBg = false); }
      }
      // Hands one box's pixels over. False if it can't, and the caller cleans them itself.
      function camQBgSend(img, cache, key, out, id, mode, denoise, tune) {
        const w = camQBgWorker(); if (!w) return false;
        try {
          const job = { id: ++camQBgSeq, img: img, cache: cache, key: key, out: out };
          w.postMessage({ id: job.id, buf: id.data.buffer, w: id.width, h: id.height, mode: mode, denoise: denoise, tune: tune }, [id.data.buffer]);
          w.jobs.set(job.id, job);
          (img._cqPending || (img._cqPending = new Map())).set(key, job);
          return true;
        } catch (e) { return false; }
      }
      function camQBgDone(w, m) {
        const job = w.jobs.get(m.id); if (!job) return;
        w.jobs.delete(m.id);
        const img = job.img;
        if (img._cqPending && img._cqPending.get(job.key) === job) img._cqPending.delete(job.key);
        try {
          // Thrown away if the photo was changed or released, or was already cleaned on the spot, in the meantime.
          if (m.buf && img._cqCache === job.cache && !job.cache.has(job.key)) {
            job.out.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(m.buf), job.out.width, job.out.height), 0, 0);
            camQCachePut(job.cache, job.key, job.out);
          } else { job.out.width = 0; job.out.height = 0; }
        } catch (e) { }
      }
      function camQCachePut(cache, key, out) {
        if (cache.size >= 8) {
          const oldestKey = cache.keys().next().value;
          const oldestCv = cache.get(oldestKey);
          if (oldestCv) { try { oldestCv.width = 0; oldestCv.height = 0; } catch (e) { } }
          cache.delete(oldestKey);
        }
        cache.set(key, out);
      }

      // The part of a photo that goes in one box, shrunk to the box's own pixel size (halving steps) and cleaned. Cached per shot.
      // Returns null when the photo should be drawn the ordinary way (classic mode, or nothing to gain).
      function camQTile(p, ctx, img, sx, sy, sw, sh, w, h) {
        if (p.classic()) return null;
        const mode = p.cleanMode();
        let k = 1; try { const m = ctx.getTransform(); k = Math.hypot(m.a, m.b) || 1; } catch (e) { }
        const tw = Math.max(1, Math.round(w * k)), th = Math.max(1, Math.round(h * k));
        const ratio = Math.max(sw / tw, sh / th);
        if (ratio < 1.5 && mode === 'off') return null;
        const dk = camQDenoiseFor(p, img, mode);
        const key = [Math.round(sx), Math.round(sy), Math.round(sw), Math.round(sh), tw, th, mode, dk].join(',');
        const cache = img._cqCache || (img._cqCache = new Map());
        if (cache.has(key)) return cache.get(key);
        const waiting = camQBgOn && img._cqPending && img._cqPending.get(key);
        if (waiting && waiting.cache === cache) return waiting.out;   // the same box twice in one layout
        let cur = img, cx = sx, cy = sy, cw = sw, ch = sh;
        const releaseRealCanvas = function (cv) {
          if (cv && cv !== img && typeof HTMLCanvasElement !== 'undefined' && cv instanceof HTMLCanvasElement) {
            try { cv.width = 0; cv.height = 0; } catch (e) { }
          }
        };
        while (cw > tw * 2 || ch > th * 2) {
          const nw = Math.max(tw, Math.ceil(cw / 2)), nh = Math.max(th, Math.ceil(ch / 2));
          const t = document.createElement('canvas'); t.width = nw; t.height = nh;
          const tx = t.getContext('2d'); tx.imageSmoothingEnabled = true; tx.imageSmoothingQuality = 'high';
          tx.drawImage(cur, cx, cy, cw, ch, 0, 0, nw, nh);
          releaseRealCanvas(cur);
          cur = t; cx = 0; cy = 0; cw = nw; ch = nh;
        }
        const out = document.createElement('canvas'); out.width = tw; out.height = th;
        const ox = out.getContext('2d', { willReadFrequently: true }); ox.imageSmoothingEnabled = true; ox.imageSmoothingQuality = 'high';
        ox.drawImage(cur, cx, cy, cw, ch, 0, 0, tw, th);
        releaseRealCanvas(cur);
        // Bigger output (2x) makes boxes bigger, so the cap is higher on a laptop (higher still when it only sharpens, which is
        // about twice as quick as the grain pass); a tablet's CPU keeps the lower one.
        const cqMax = (typeof DESKTOP !== 'undefined' && DESKTOP) ? (dk === 0 ? 10000000 : 6000000) : 4500000;
        if (mode !== 'off' && tw * th <= cqMax && tw > 8 && th > 8) {
          try {
            const c0 = performance.now(), id = ox.getImageData(0, 0, tw, th);
            // Grain is only removed when the photo was shrunk (or is 1:1) and the box is small enough for it to be quick. An
            // enlarged photo has no grain to remove (the average would only soften it) and a huge box makes the clean-up slow.
            // Sharpening runs in every case: it is what makes a photo look crisp on paper.
            const tune = dk === 1 ? p.tune : Object.assign({}, p.tune, { denoise: p.tune.denoise.map(function (v) { return v * dk; }) });
            const denoise = dk > 0 && ratio >= 1 && tw * th <= 2600000;
            // Between photos: handed to the second core, and kept once it comes back. The off-screen draw is thrown away anyway.
            if (camQBgOn && camQBgSend(img, cache, key, out, id, mode, denoise, tune)) return out;
            pbCleanPixels(id.data, tw, th, mode, denoise, tune); ox.putImageData(id, 0, 0);
            const ms = Math.round(performance.now() - c0);
            // A laptop too slow for the clean-up (one box taking over 1.5 s) drops it for the rest of the session, so guests never
            // wait; the stepwise shrink stays. Logged in the camera log; the Camera menu note says so.
            if (ms > 1500 && !p.tooSlow) {
              p.tooSlow = true;
              try { usbLog(p.id + '-clean-slow', { ms: ms, w: tw, h: th }); } catch (e2) { }
              const el = document.getElementById('camQWarnNote');
              if (el) { el.textContent = '⚠ Photo clean-up is too slow on this computer (' + ms + ' ms for one photo), so it is switched off for now. Photos still print sharp.'; el.style.display = ''; }
            }
          } catch (e) { }
        }
        camQCachePut(cache, key, out);
        return out;
      }

      // Printed page: a last light sharpen when the page holds a photo from one of these cameras.
      function camQPrintSharpen(c) {
        if (!c || c._pbSharp || c.width < 900 || c.height < 900 || c.width * c.height > 16000000) return;
        if (!Array.isArray(shotCanvases)) return;
        const shot = shotCanvases.find(function (s) { return s && s._cq && CAM_Q[s._cq]; });
        if (!shot) return;
        const p = CAM_Q[shot._cq], mode = p.cleanMode();
        if (mode === 'off') return;
        c._pbSharp = true;
        const ctx = c.getContext('2d'), id = ctx.getImageData(0, 0, c.width, c.height);
        const base = c._pbWinL8050 ? PRINT600_AMT : p.tune.page[mode === 'strong' ? 1 : 0];
        const amt = typeof printSharpAmount === 'function' ? printSharpAmount(base) : base;      // Print sharpness: Soft / Normal / Extra
        if (c._pbWinL8050) pbSharpenPage600(id.data, c.width, c.height, amt);
        else pbSharpenPage(id.data, c.width, c.height, amt);
        ctx.putImageData(id, 0, 0);
      }

      // During a session the warning goes to the operator only (Camera menu + camera log), never onto the guest's screen.
      async function camQShotNote(p, file, canvas, prefetchedEx) {
        try {
          const ex = prefetchedEx !== undefined ? prefetchedEx : await pbReadExif(file);
          const w = camQWarnings(p, ex, !!(file && file._focusMiss));
          try {
            const camName = (typeof usbCam !== 'undefined' && usbCam && usbCam.name) || '';
            pbFlashWarnings(ex, camName, camGuideLight(), p).forEach(function (t) { w.push(t); });
          } catch (e) { }
          // The ISO decides how much grain removal this photo gets (camQDenoiseFor); a box or preview drawn before it was known is drawn again.
          if (canvas && ex && ex.iso > 0 && canvas._cqIso !== ex.iso) {
            canvas._cqIso = ex.iso;
            if (typeof pbClearShotTileCache === 'function') pbClearShotTileCache(canvas);
            else canvas._cqCache = null;
            try { if (typeof previewCanvas !== 'undefined' && previewCanvas) previewCanvas._renderedForLayout = ''; } catch (e) { }
          }
          usbLog(p.id + '-shot', { iso: ex && ex.iso, shutter: ex && ex.shutter, f: ex && ex.f, focusMiss: !!(file && file._focusMiss) });
          const el = document.getElementById('camQWarnNote');
          if (el && p.tips()) {
            if (w.length) { el.textContent = '⚠ Last photo: ' + w.join(' '); el.style.display = ''; }
            else el.style.display = 'none';
          }
        } catch (e) { }
      }

      // Between photos the layout is run once off-screen, so each photo's clean-up (cached) is done while the guests pose
      // for the next one, not while the result screen waits. The last photo is left: the result screen draws it right away.
      // For your own frame (myframe) nothing is painted (_tilesOnly): only each photo's box is worked out and cleaned, because
      // painting the whole print-size page just to throw it away froze a 2-core laptop for about a second after every photo.
      function camQPrewarm(p, finalShot) {
        if (finalShot || !p || p.cleanMode() === 'off') return;
        setTimeout(function () {
          const cv = document.createElement('canvas');
          try {
            if (!Array.isArray(shotCanvases) || !shotCanvases.some(function (s) { return s && s._cq === p.id; })) return;
            const t0 = performance.now();
            cv._hiRes = true;
            cv._tilesOnly = currentLayout === 'myframe';
            camQBgOn = true;
            composeCanvas(currentLayout, cv, shotCanvases);
            usbLog(p.id + '-prewarm', { ms: Math.round(performance.now() - t0), w: cv.width, h: cv.height });
          } catch (e) { }
          finally {
            camQBgOn = false;
            try { cv.width = 0; cv.height = 0; } catch (e2) { }
          }
        }, 120);
      }

      // The shot path calls this once per photo: marks the canvas so the layout drawing and the print step know whose profile applies.
      function camQOnShot(file, canvas, prefetchedEx) {
        const p = camQProfile();
        if (!p) return null;
        canvas._cq = p.id;
        if (prefetchedEx && prefetchedEx.iso > 0) { canvas._cqIso = prefetchedEx.iso; canvas._cqCache = null; }
        camQShotNote(p, file, canvas, prefetchedEx);   // warned about ISO / shutter / focus (operator only); the ISO is kept on the shot
        return p;
      }

      // Keep camera setup in three clear tasks while preserving the element IDs used by camera and webcam code.
      function camTabsInit() {
        const section = document.getElementById('cameraSection'), nav = document.getElementById('camSetupTabs');
        if (!section || !nav || nav.dataset.ready === '1') return;
        const connectPane = document.getElementById('camConnectPane'), settingsPane = document.getElementById('camSettingsPane'), focusPane = document.getElementById('camFocusPane');
        const connect = document.getElementById('camConnectControls'), settings = document.getElementById('camSettingsControls'), focus = document.getElementById('camFocusControls');
        if (!connectPane || !settingsPane || !focusPane || !connect || !settings || !focus) return;
        const move = function (id, parent) {
          const el = document.getElementById(id);
          if (el && section.contains(el)) parent.appendChild(el);
        };
        const oldLabel = Array.from(section.children).find(function (el) { return el.classList.contains('panel-label') && el.textContent.trim() === 'Camera'; });
        if (oldLabel) oldLabel.remove();
        ['cameraSelect', 'cameraHint', 'usbCamNote', 'usbWhyNote', 'canonGuideNote', 'cameraModelGuides', 'camDiagDrawer', 'androidRoveBridgeBox', 'iosSpinArmBox'].forEach(function (id) { move(id, connect); });
        const ipadCam = document.getElementById('deskIpadBox');   // iPad using laptop's camera belongs under Camera > Connect
        if (ipadCam) connect.appendChild(ipadCam);
        // camGuide (Camera check) stays inside usbCamFocusBox so it sits next to Take Test Shot on the Focus & Test tab.
        ['camSettings', 'camQRow', 'webcamResBox', 'shotTimingBox', 'camQWarnNote',
          'mirrorRow', 'mirrorHint', 'mirrorOutputRow', 'mirrorOutputHint',
          'liveFullRow', 'liveFullHint', 'liveSizeRow', 'liveSizeAdjust', 'liveSizeHint', 'liveSizeWarn', 'liveBrightBox', 'camSaveRow'].forEach(function (id) { move(id, settings); });
        const camOri = document.getElementById('cameraOrientationGroup');   // was under Session > Display & lock
        if (camOri) {
          camOri.style.marginTop = '14px';
          camOri.style.paddingTop = '12px';
          camOri.style.borderTop = '1px solid var(--line)';
          settings.appendChild(camOri);
        }
        move('usbCamFocusBox', focus);
        const cameraHint = document.getElementById('cameraHint');
        if (cameraHint) cameraHint.textContent = 'Choose a camera above. The app connects automatically; switch cameras any time before starting.';

        const tabs = [document.getElementById('camConnectTab'), document.getElementById('camSettingsTab'), document.getElementById('camFocusTab')];
        const panes = [connectPane, settingsPane, focusPane];
        function activate(index, moveFocus) {
          tabs.forEach(function (tab, i) {
            const active = i === index;
            tab.classList.toggle('on', active);
            tab.setAttribute('aria-selected', active ? 'true' : 'false');
            tab.tabIndex = active ? 0 : -1;
            panes[i].hidden = !active;
          });
          if (moveFocus) tabs[index].focus();
        }
        tabs.forEach(function (tab, index) {
          tab.addEventListener('click', function () { activate(index, false); });
          tab.addEventListener('keydown', function (event) {
            let next = index;
            if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
            else if (event.key === 'ArrowLeft') next = (index + tabs.length - 1) % tabs.length;
            else if (event.key === 'Home') next = 0;
            else if (event.key === 'End') next = tabs.length - 1;
            else return;
            event.preventDefault();
            activate(next, true);
          });
        });
        nav.hidden = false;
        nav.dataset.ready = '1';
        activate(0, false);
      }
      try { camTabsInit(); } catch (e) { }

      // The "<Brand> photo options" box in the Camera menu: shown only while that brand is connected.
      function camQUiSync() {
        try { camTabsInit(); } catch (e) { }
        try { camGuideRender(); } catch (e) { }   // the Camera check card follows the connected camera too
        try { camGuideProbe(); } catch (e) { }    // and finds out once whether this camera can be read and set from here
        const row = document.getElementById('camQRow'), sel = document.getElementById('camQCleanSel');
        if (!row || !sel) return;
        const p = camQProfile();
        row.style.display = p ? '' : 'none';
        if (!p) return;
        const set = function (id, text) { const e = document.getElementById(id); if (e) e.textContent = text; };
        set('camQTitle', p.label + ' photo options');
        set('camQCleanHint', 'Reduces grain and sharpens ' + p.label + ' photos at the size they are printed. Auto suits most events; Strong is for dim rooms (it can soften skin).');
        set('camQTipsName', 'Show ' + p.label + ' photo tips');
        set('camQClassicName', 'Classic ' + p.label + ' behaviour');
        set('camQClassicHint', p.classicHint || ('Turns all the ' + p.label + ' photo improvements off (clean-up and sharper shrink) and goes back to how the photos looked before. Use it if shots look different or feel slower.'));
        const tips = document.getElementById('camQTipsChk'), classic = document.getElementById('camQClassicChk');
        const stored = camQStore(p.keys.clean);
        sel.value = (stored === 'off' || stored === 'strong' || stored === 'auto') ? stored : p.defaultClean;
        if (tips) tips.checked = camQStore(p.keys.tips) === '1';
        if (classic) classic.checked = p.classic();
        // The SD card backup select (Auto / On / Off) and its "Now: ..." line are kept up to date by pbSyncSaveCardUi in the booth script.
        try { if (typeof window.pbSyncSaveCardUi === 'function') window.pbSyncSaveCardUi(); } catch (e) { }
        const redraw = function () {
          if (Array.isArray(shotCanvases)) shotCanvases.forEach(function (s) { if (s) s._cqCache = null; });
          try { if (state === 'result') renderComposite(); } catch (e) { }
        };
        if (!sel._pbBound) {
          sel._pbBound = true;
          sel.addEventListener('change', function () { const q = camQProfile(); if (!q) return; camQSave(q.keys.clean, sel.value); redraw(); });
          if (tips) tips.addEventListener('change', function () {
            const q = camQProfile(); if (!q) return;
            camQSave(q.keys.tips, tips.checked ? '1' : '0');
            if (!tips.checked) { const n = document.getElementById('camQWarnNote'); if (n) n.style.display = 'none'; }
          });
          if (classic) classic.addEventListener('change', function () {
            const q = camQProfile(); if (!q) return;
            camQSave(q.keys.classic, classic.checked ? '1' : '0');
            q.tooSlow = false; redraw();
            try { usbLog(q.id + '-classic', { on: classic.checked }); } catch (e) { }
            showToast(classic.checked ? (q.classicOnToast || ('Classic ' + q.label + ' behaviour on: photos look as before.')) : q.label + ' photo improvements on.', 4000);
          });
        }
      }
