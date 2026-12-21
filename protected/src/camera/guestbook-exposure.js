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
    if (!Object.keys(want).length && !Object.keys(before).length && !vg.tune && !vgCamVid) return true;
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
// noAssist: a photo is next, so "Brighter live view" is not switched on again yet.
function vgExpRestore(noAssist) {
  if (!vgExpRead(VG_EXP_BEFORE_KEY)) {
    if (!vgExpBusy) return Promise.resolve(true);
    return vgExpBusy.then(function () { return vgExpRead(VG_EXP_BEFORE_KEY) ? vgExpRestore(noAssist) : true; });      // settings were still on their way to the camera
  }
  return vgExpRun(async function () {
    var pend = vgExpRead(VG_EXP_BEFORE_KEY), cam = vgExpCam();
    if (!pend || !cam || pend.cam !== vgExpCamName()) return false;           // another camera or none: kept for when this one is back
    var bad = [], j = null;
    try { j = await cam.setExposure(pend.v); } catch (e) { }
    VG_EXP_FIELDS.forEach(function (f) {
      var r = j && j.results && j.results[f[0]];
      if (pend.v[f[0]] !== undefined && r !== 'set' && r !== 'same') bad.push(f[2] + (f[0] === 'wb' ? '' : ' ' + camSettingsFormat(f[0], pend.v[f[0]]).replace(/^ISO /, '')));
    });
    if (!noAssist && typeof cam.liveAssist === 'function' && liveAssistIso() > 0) { try { await cam.liveAssist({ iso: liveAssistIso() }); } catch (e) { } }
    if (bad.length && !(pend.tries > 0)) { pend.tries = 1; vgExpWrite(VG_EXP_BEFORE_KEY, pend); return false; }        // once more before the next photo
    vgExpWrite(VG_EXP_BEFORE_KEY, null);
    if (bad.length) showToast('The camera did not take its photo settings back. Set on the camera: ' + bad.join(', ') + '.', 12000);
    return !bad.length;
  });
}
// ---- The sliders: Setup > Camera > Settings > Video guestbook (and beside the picture while recording a test) ----
var vgCamVid = false, vgCamVidCam = null;        // the Video tab is open: the camera itself runs on the video settings, so the live view shows them
function vgExpList(k) {
  if (k === 'wb') return ((vgExpProps && vgExpProps.wbChoices) || []).map(function (x) { return [Number(x.v), String(x.label || ('WB ' + x.v))]; });
  return PB_CAM_SETTING_CHOICES[k].filter(function (v) { return k !== 'shutter' || (v <= 1 / 25 && v >= 1 / 1000); }).map(function (v) { return [v]; });      // slower than 1/25 s cannot be filmed at 25-30 pictures a second
}
function vgExpNear(k, v) {
  var l = vgExpList(k), b = 0, d = Infinity;
  l.forEach(function (o, i) { var x = k === 'wb' ? Math.abs(o[0] - v) : Math.abs(Math.log(o[0] / v)); if (x < d) { d = x; b = i; } });
  return b;
}
// The camera's photo values: what it had before the guestbook changed anything.
function vgExpPhoto() {
  var pend = vgExpRead(VG_EXP_BEFORE_KEY), before = pend && pend.cam === vgExpCamName() ? pend.v : {}, o = {};
  if (!vgExpProps) return o;
  VG_EXP_FIELDS.forEach(function (f) {
    var k = f[0], v = before[k] !== undefined ? before[k] : k === 'shutter' ? pbSnapShutter(Number(vgExpProps[k]) || 0) : Number(vgExpProps[k]);
    if (vgExpProps.set && vgExpProps.set[k] && vgExpNum(k, v) && vgExpList(k).length) o[k] = k === 'wb' ? v : vgExpList(k)[vgExpNear(k, v)][0];
  });
  return o;
}
async function vgExpSave(o, turnedOn) {
  vgExpWrite(VG_EXP_KEY, o);
  document.getElementById('gbExpNote').textContent = 'Setting the camera…';
  await vgExpApply();
  if (turnedOn && !Object.keys(o).length) vgExpNote = 'The camera is setting its exposure by itself (Auto). Turn the mode dial to M and set the ISO on the camera first.';
  vgExpUi();
}
function vgExpUi() {
  var box = document.getElementById('gbExpBox'), note = document.getElementById('gbExpNote'); if (!box || !note) return;
  var cam = vgExpCam(), ok = !!(cam && vgExpProps); box.style.display = ok ? '' : 'none';
  if (!ok) {
    note.textContent = cam ? 'This camera does not let the app change its exposure. Set it on the camera, or use Brightness below.'
      : 'Shutter, aperture, ISO and white balance show here when a supported USB camera is connected. For other cameras, use Brightness below.';
    return;
  }
  var want = vgExpWant(), own = Object.keys(want).length > 0, photo = vgExpPhoto(), any = false;
  document.getElementById('gbExpOwn').checked = own;
  VG_EXP_FIELDS.forEach(function (f) {
    var k = f[0], el = document.getElementById(f[1]), row = el.closest('.fb-row'), list = vgExpList(k), v = own && want[k] !== undefined ? want[k] : photo[k];
    var can = !!(vgExpProps.set && vgExpProps.set[k]) && list.length > 0; row.style.display = can ? '' : 'none'; if (!can) return;
    any = true; el.disabled = !own || photo[k] === undefined;
    if (k === 'wb') {
      var sig = list.map(function (o) { return o.join(':'); }).join('|');
      if (el.dataset.sig !== sig) { el.dataset.sig = sig; el.replaceChildren(); list.forEach(function (o) { var e = document.createElement('option'); e.value = String(o[0]); e.textContent = o[1]; el.appendChild(e); }); }
      if (v !== undefined) el.value = String(v);
    } else {
      el.max = String(list.length - 1);
      if (document.activeElement !== el || !own) el.value = String(v === undefined ? 0 : vgExpNear(k, v));
      el.parentNode.querySelector('output').textContent = v === undefined ? 'Auto' : camSettingsFormat(k, own ? list[Number(el.value)][0] : v);
    }
  });
  note.textContent = vgExpNote || (!any ? 'The camera is in a mode that sets the exposure itself. Turn the mode dial to M.'
    : own ? 'Used for ' + vgCamWhat() + '. Photos keep their own settings.' : 'Off: video uses the same exposure as photos.');
}
// Who uses these settings: video messages, and moving GIFs when Setup > Extras > GIF says so. Without the guestbook extra only the exposure shows.
function vgCamTabOn() { return extraOn('video') || isGifAllowed(); }
function vgCamWhat() { return [extraOn('video') ? 'video messages' : '', isGifAllowed() && gifCam === 'video' ? 'moving GIFs' : ''].filter(Boolean).join(' and ') || 'nothing yet: choose Video settings in Extras, GIF'; }
function vgCamLabels() {
  var v = extraOn('video'), g = isGifAllowed(), set = function (id, t) { var e = document.getElementById(id); if (e && e.textContent !== t) e.textContent = t; };
  document.getElementById('camModeTabs').style.display = v || g ? '' : 'none';
  set('camModeVideo', v && g ? 'Video & GIF' : v ? 'Video guestbook' : 'Moving GIF');
  set('camVideoLead', (v ? 'For video messages' + (g ? '. Moving GIFs can use the camera exposure too (Extras, GIF)' : '') : 'For moving GIFs, when Extras, GIF is set to Video settings') + '. The live view above shows these settings while this tab is open. Your photo settings come back when you leave it.');
  ['gbPicCard', 'gbSoundCard', 'gbTuneBtn'].forEach(function (id) { var e = document.getElementById(id); if (e) e.hidden = !v; });
}
// Photo | Video, on the camera's Settings page.
function vgCamMode(video) {
  var pane = document.getElementById('camVideoPane'); if (!pane) return;
  if (video && !vgCamTabOn()) video = false;
  [['camModePhoto', !video], ['camModeVideo', video]].forEach(function (x) { var b = document.getElementById(x[0]); b.classList.toggle('on', x[1]); b.setAttribute('aria-selected', x[1] ? 'true' : 'false'); });
  pane.hidden = !video; document.getElementById('camSettingsControls').hidden = !!video;
  if (!video) { vgCamVidStop(); return; }
  vgCamVidTick();
}
function vgCamVidStop() {
  if (!vgCamVid) return vgExpBusy || Promise.resolve(true);
  vgCamVid = false; vgCamVidCam = null; gbSetupPreview();
  if (vgIsOpen()) return Promise.resolve(true);
  return vgExpRestore().then(function () { try { camGuideProbe(); } catch (e) { } });      // the Photo tab reads the photo values again
}
// Leaving the tab by any way (another step, closing Setup, a guest starting) must end the video settings, so look instead of hooking every exit.
function vgCamVidTick() {
  var pane = document.getElementById('camVideoPane'), seen = !!pane && !pane.hidden && pane.offsetParent !== null && !document.hidden;
  if (!seen) { vgCamVidStop(); return; }
  if (!vgCamVid) { vgCamVid = true; gbTuneRefresh(); gbMicList(); }
  var cam = vgExpCam();
  if (cam !== vgCamVidCam && !vgExpBusy) { vgCamVidCam = cam; vgExpApply().then(vgExpUi); }
}
function vgCamModeInit() {
  document.getElementById('camModePhoto').addEventListener('click', function () { vgCamMode(false); });
  document.getElementById('camModeVideo').addEventListener('click', function () { vgCamMode(true); });
  function look() {
    vgCamLabels();
    if (!vgCamTabOn() && !document.getElementById('camVideoPane').hidden) vgCamMode(false); else vgCamVidTick();
  }
  setInterval(function () { try { look(); } catch (e) { } }, 700);
}
