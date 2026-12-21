// ---- Video guestbook: the DSLR's own exposure while the guestbook is open ----
// Photos with a flash use a fast shutter, a small aperture and a low ISO, which makes a video (no flash) dark. The guestbook can use its own
// shutter / aperture / ISO / white balance: they are set when it opens and the camera's photo settings are put back when it closes.
// What the camera had is written down before anything is changed (pb_vg_exp_before), so it is also put back after a crash or a closed app, and
// camEnsureLive waits for that, so no photo is taken with the video settings.
// Kept on this device only: the numbers belong to this camera. A setting the camera reports as Auto is left alone (Auto cannot be set again from here).
// This file is pasted into the middle of the booth script: `var` and function declarations on purpose (see protected/src/bridge).
var VG_EXP_KEY = 'pb_vg_dslr_exp', VG_EXP_BEFORE_KEY = 'pb_vg_exp_before';
var VG_EXP_FIELDS = [['shutter', 'gbExpShutter', 'Shutter'], ['f', 'gbExpF', 'Aperture'], ['iso', 'gbExpIso', 'ISO'], ['wb', 'gbExpWb', 'White balance']];
var vgExpBusy = null, vgExpProps = null, vgExpNote = '';

function vgExpRead(key) { try { var o = JSON.parse(localStorage.getItem(key) || 'null'); return o && typeof o === 'object' ? o : null; } catch (e) { return null; } }
function vgExpWrite(key, o) { try { if (o && Object.keys(o).length) localStorage.setItem(key, JSON.stringify(o)); else localStorage.removeItem(key); } catch (e) { } }
function vgExpNum(k, v) { var n = Number(v); return v !== null && v !== undefined && v !== '' && isFinite(n) && (k === 'wb' ? n >= 0 : n > 0); }
function vgExpWant() {
  var o = vgExpRead(VG_EXP_KEY) || {}, w = {};
  VG_EXP_FIELDS.forEach(function (f) { if (vgExpNum(f[0], o[f[0]])) w[f[0]] = Number(o[f[0]]); });
  return w;
}
function vgExpCam() { return currentDeviceId === USB_CAM_ID && typeof camGuideCamera === 'function' ? camGuideCamera() : null; }
function vgExpCamName() { return String((typeof usbCam !== 'undefined' && usbCam && usbCam.name) || ''); }
// One at a time: the camera answers one question after another.
function vgExpRun(fn) {
  var p = (vgExpBusy || Promise.resolve()).then(fn).catch(function (e) { console.warn('Guestbook camera settings:', e); return false; });
  vgExpBusy = p; p.then(function () { if (vgExpBusy === p) vgExpBusy = null; });
  return p;
}
// Opening (or a changed choice while adjusting): set what the operator chose; what is back on "Same as photos" gets the photo value back.
function vgExpApply() {
  return vgExpRun(async function () {
    var cam = vgExpCam(); vgExpNote = '';
    if (!cam) { vgExpProps = null; return false; }
    var pend = vgExpRead(VG_EXP_BEFORE_KEY), before = pend && pend.cam === vgExpCamName() ? pend.v : {}, want = vgExpWant();
    if (!Object.keys(want).length && !Object.keys(before).length && !vg.tune) return true;
    var now = await cam.getExposure();
    vgExpProps = now && now.supported ? now : null;
    if (!vgExpProps) return false;
    var send = {}, auto = [], locked = [];
    VG_EXP_FIELDS.forEach(function (f) {
      var k = f[0], cur = k === 'shutter' ? pbSnapShutter(Number(now[k]) || 0) : Number(now[k]);
      if (want[k] !== undefined) {
        if (!(now.set && now.set[k])) { locked.push(f[2]); return; }
        if (before[k] === undefined) { if (!vgExpNum(k, cur)) { auto.push(f[2]); return; } before[k] = cur; }
        send[k] = want[k];
      } else if (before[k] !== undefined) send[k] = before[k];
    });
    if (Object.keys(send).length) {
      vgExpWrite(VG_EXP_BEFORE_KEY, { cam: vgExpCamName(), v: before });        // first written down, then changed
      if (send.iso && typeof cam.liveAssist === 'function' && liveAssistIso() > 0) { try { await cam.liveAssist({ iso: 0 }); } catch (e) { } }   // "Brighter live view" would fight over the ISO
      var j = await cam.setExposure(send), res = (j && j.results) || {};
      VG_EXP_FIELDS.forEach(function (f) { if (res[f[0]] === 'locked' || res[f[0]] === 'refused' || res[f[0]] === 'unsupported') locked.push(f[2]); });
      VG_EXP_FIELDS.forEach(function (f) { if (want[f[0]] === undefined && (res[f[0]] === 'set' || res[f[0]] === 'same')) delete before[f[0]]; });
      vgExpWrite(VG_EXP_BEFORE_KEY, Object.keys(before).length ? { cam: vgExpCamName(), v: before } : null);
    }
    if (auto.length) vgExpNote += auto.join(', ') + ' is on Auto on the camera. Set a value on the camera first. ';
    if (locked.length) vgExpNote += 'The camera would not change: ' + locked.join(', ') + '. Turn the mode dial to M.';
    return true;
  });
}
// Closing, or the next time the camera wakes after a crash: the photo settings back on the camera.
function vgExpRestore() {
  if (!vgExpRead(VG_EXP_BEFORE_KEY)) return vgExpBusy || Promise.resolve(true);
  return vgExpRun(async function () {
    var pend = vgExpRead(VG_EXP_BEFORE_KEY), cam = vgExpCam();
    if (!pend || !cam || pend.cam !== vgExpCamName()) return false;           // another camera or none: kept for when this one is back
    var bad = [], j = null;
    try { j = await cam.setExposure(pend.v); } catch (e) { }
    VG_EXP_FIELDS.forEach(function (f) {
      var r = j && j.results && j.results[f[0]];
      if (pend.v[f[0]] !== undefined && r !== 'set' && r !== 'same') bad.push(f[2] + (f[0] === 'wb' ? '' : ' ' + camSettingsFormat(f[0], pend.v[f[0]]).replace(/^ISO /, '')));
    });
    if (typeof cam.liveAssist === 'function' && liveAssistIso() > 0) { try { await cam.liveAssist({ iso: liveAssistIso() }); } catch (e) { } }
    if (bad.length && !(pend.tries > 0)) { pend.tries = 1; vgExpWrite(VG_EXP_BEFORE_KEY, pend); return false; }        // once more before the next photo
    vgExpWrite(VG_EXP_BEFORE_KEY, null);
    if (bad.length) showToast('The camera did not take its photo settings back. Set on the camera: ' + bad.join(', ') + '.', 12000);
    return !bad.length;
  });
}
// Setup: the choices this camera has. Shown while adjusting with the live camera, when the camera can be set from here.
function vgExpUi() {
  var box = document.getElementById('gbExpBox'); if (!box) return;
  var on = !!(vg.tune && vgExpProps); box.style.display = on ? '' : 'none'; if (!on) return;
  var want = vgExpWant(), any = false;
  VG_EXP_FIELDS.forEach(function (f) {
    var k = f[0], sel = document.getElementById(f[1]), row = sel.closest('.fb-row'), list;
    if (k === 'wb') list = (vgExpProps.wbChoices || []).map(function (x) { return [Number(x.v), String(x.label || ('WB ' + x.v))]; });
    else list = PB_CAM_SETTING_CHOICES[k].filter(function (v) { return k !== 'shutter' || (v <= 1 / 25 && v >= 1 / 1000); }).map(function (v) { return [v, camSettingsFormat(k, v)]; });
    var can = !!(vgExpProps.set && vgExpProps.set[k]) && list.length; row.style.display = can ? '' : 'none'; if (!can) return;
    any = true;
    var opts = [['', 'Same as photos']].concat(list), sig = opts.length + '|' + opts[opts.length - 1][1];
    if (sel.dataset.sig !== sig) {
      sel.dataset.sig = sig; sel.replaceChildren();
      opts.forEach(function (o) { var e = document.createElement('option'); e.value = String(o[0]); e.textContent = o[1]; sel.appendChild(e); });
    }
    sel.value = want[k] === undefined ? '' : String(want[k]);
  });
  document.getElementById('gbExpNote').textContent = vgExpNote || (any ? 'Only while the guestbook is open. The photo settings come back when it closes.' : 'This camera is in a mode that sets the exposure itself. Turn the mode dial to M.');
}
