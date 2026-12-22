// ---- GIF settings (Setup > Extras > GIF): the GIF's own picture, and which camera settings its moving frames use ----
// Picture: brightness, contrast, colour and warmth for the guests' photos inside the GIF. Prints, saved photos and the GIF's frame design are not touched.
// Camera: a moving GIF is recorded from the live view during the countdown. With gifCam = 'video' a USB camera runs on the video exposure
// (camera/guestbook-exposure.js) during the countdown and gets its photo settings back before the shutter. captureShot waits for that, whatever happened.
// This file is pasted into the middle of the booth script: `var` and function declarations on purpose (see protected/src/bridge).
// gifPic and gifCam are declared with the other GIF options: a saved setup may be applied before this part runs.
var GIF_PIC_IDS = { bright: 'gifPicBright', contrast: 'gifPicContrast', color: 'gifPicColor', warm: 'gifPicWarm' };
var _gifPicTab = { sig: '', t: null };
function gifCleanPic(p) { var o = gbCleanPic(p); return { bright: o.bright, contrast: o.contrast, color: o.color, warm: o.warm }; }
// The same maths as gbPicPixel, as three tables plus the colour step: a GIF has up to 60 frames of several photos.
function gifPicTables(p) {
  var sig = [p.bright, p.contrast, p.warm].join();
  if (_gifPicTab.sig === sig) return _gifPicTab.t;
  var t = [new Float32Array(256), new Float32Array(256), new Float32Array(256)], q = { bright: p.bright, contrast: p.contrast, color: 0, warm: p.warm };
  for (var i = 0; i < 256; i++) { var c = gbPicPixel(q, [i / 255, i / 255, i / 255]); for (var k = 0; k < 3; k++) t[k][i] = c[k] * 255; }
  _gifPicTab = { sig: sig, t: t };
  return t;
}
function gifPicApply(ctx, w, h, pic) {
  var p = pic || gifPic;
  if (!gbPicColourOn(p) || !(w > 0) || !(h > 0)) return;
  try {
    var id = ctx.getImageData(0, 0, w, h), d = id.data, t = gifPicTables(p), R = t[0], G = t[1], B = t[2];
    var s = 1 + p.color / 50 * (p.color > 0 ? 0.7 : 1);
    for (var i = 0; i < d.length; i += 4) {
      var r = R[d[i]], g = G[d[i + 1]], b = B[d[i + 2]];
      if (s !== 1) { var y = 0.2126 * r + 0.7152 * g + 0.0722 * b; r = y + (r - y) * s; g = y + (g - y) * s; b = y + (b - y) * s; }
      d[i] = r; d[i + 1] = g; d[i + 2] = b;        // a clamped array: rounds and limits by itself
    }
    ctx.putImageData(id, 0, 0);
  } catch (e) { console.warn('GIF picture:', e); }
}

// ---- The camera during the countdown ----
var gifExp = { ms: 1200, hold: false, p: null, off: '', assist: false };
function gifExpHold() { return !!(gifExp && gifExp.hold); }                       // the camera is between two settings: no GIF frames now
function gifMovingStyle(shots) { return gifMotionStyle !== 'slideshow' || shots <= 1; }
function gifExpPending() { return !!(vgExpBusy || vgExpRead(VG_EXP_BEFORE_KEY)); }
// How long before the shutter command the photo settings go back: as long as it took last time, plus a little.
function gifExpBackMs() { return gifExp.ms + 300; }
function gifExpUsable(shotMs) {
  return gifCam === 'video' && !!vgExpCam() && gifExp.off !== vgExpCamName() && Object.keys(vgExpWant()).length > 0
    && shotMs - gifExpBackMs() >= 1800;                                         // less than that leaves no GIF: stay on the photo settings
}
// Called when a countdown starts; shotMs = time until the shutter command. The countdown never waits for this.
function gifExpStart(shotMs, isGif, shots) {
  gifExp.hold = false; gifExp.assist = false;
  if (!isGif || !gifMovingStyle(shots) || !gifExpUsable(shotMs)) return null;
  gifExp.hold = true;
  var run = {}; gifExp.run = run;
  gifExp.assist = liveAssistIso() > 0;
  vgExpApply().then(function () { return new Promise(function (r) { setTimeout(r, 250); }); }).then(function () { if (gifExp.run === run && !run.back) gifExp.hold = false; });
  run.timer = setTimeout(gifExpBack, Math.max(0, shotMs - gifExpBackMs()));
  return run;
}
// The photo settings back on the camera. Safe to call again: everyone waits for the same answer.
function gifExpBack() {
  if (gifExp.run) { gifExp.run.back = true; clearTimeout(gifExp.run.timer); gifExp.hold = true; }
  if (gifExp.p) return gifExp.p;
  if (!gifExpPending()) return Promise.resolve(true);
  var t0 = Date.now(), cam = vgExpCam();
  gifExp.p = vgExpRestore(true).then(function (ok) { return vgExpRead(VG_EXP_BEFORE_KEY) ? vgExpRestore(true) : ok; }).then(function (ok) {
    var ms = Date.now() - t0;
    gifExp.ms = Math.max(500, Math.min(4000, Math.max(ms, Math.round(gifExp.ms * 0.7 + ms * 0.3))));
    if (!ok && cam) gifExp.off = vgExpCamName();                                // it would not go back: this camera stays on the photo settings from now on
    return ok;
  }).catch(function () { return false; }).then(function (ok) { gifExp.p = null; return ok; });
  return gifExp.p;
}
// The photo is taken (or the guest left): nothing of the video settings may stay behind.
function gifExpEnd(run) {
  if (!run) return;
  clearTimeout(run.timer);
  gifExpBack().then(function () {
    var cam = vgExpCam();
    if (gifExp.run === run) gifExp.run = null;
    if (gifExp.assist && cam && typeof cam.liveAssist === 'function' && liveAssistIso() > 0) { gifExp.assist = false; vgExpRun(function () { return cam.liveAssist({ iso: liveAssistIso() }); }); }
  });
}

// ---- Setup > Extras > GIF ----
var _gifPicDemo = null, _gifPicSrc = null;       // a small copy of a real camera picture, once the operator asked for it
function gifPicPreview() {
  var cv = document.getElementById('gifPicPreview'); if (!cv || !cv.getContext) return;
  if (!_gifPicSrc && !_gifPicDemo && typeof buildPlaceholderShots === 'function') _gifPicDemo = buildPlaceholderShots(480, 1)[0];
  var src = _gifPicSrc || _gifPicDemo; if (!src || !(src.width > 0)) return;
  var k = Math.min(1, 480 / Math.max(src.width, src.height));
  cv.width = Math.max(1, Math.round(src.width * k)); cv.height = Math.max(1, Math.round(src.height * k));
  var x = cv.getContext('2d', { willReadFrequently: true });
  x.drawImage(src, 0, 0, cv.width, cv.height); gifPicApply(x, cv.width, cv.height);
}
async function gifPicFromCamera() {
  var btn = document.getElementById('gifPicCamBtn'), txt = btn.textContent; btn.disabled = true; btn.textContent = 'Opening the camera…';
  try {
    await camEnsureLive();
    var src = null;
    for (var i = 0; i < 20 && !src; i++) { var s = camFrameSource(); if (s && pbDrawableReady(s)) src = s; else await wait(150); }
    if (!src) throw new Error('no picture');
    await wait(600);                                                            // a camera that just woke needs a moment to get its brightness right
    var w = src.videoWidth || src.naturalWidth || src.width, h = src.videoHeight || src.naturalHeight || src.height, k = Math.min(1, 480 / Math.max(w, h));
    var c = document.createElement('canvas'); c.width = Math.round(w * k); c.height = Math.round(h * k); c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
    _gifPicSrc = c; gifPicPreview();
  } catch (e) { showToast('The camera has no picture yet. Check it in Setup, Camera, then try again.', 5000); }
  btn.disabled = false; btn.textContent = txt;
  if (curStep !== 4) { try { camSleepNow(); } catch (e) { } }
}
function gifCamHint() {
  if (gifMotionStyle === 'slideshow') return 'This GIF style uses the finished photos, so it always follows your photo settings.';
  if (gifCam !== 'video') return 'Photo: the GIF is recorded with your photo settings. If you use a flash and moving GIFs look dark, try Video.';
  if (!Object.keys(vgExpWant()).length) return 'Not set up yet: open the video camera settings and turn on “Use its own exposure for video”.';
  return 'Video: a USB camera uses your video settings during the countdown, then goes back to your photo settings just before each photo. Short countdowns stay on Photo. Webcams and tablets do not change.';
}
function gifTuneRefresh() {
  Object.keys(GIF_PIC_IDS).forEach(function (k) { var v = gifPic[k]; gbSlider(GIF_PIC_IDS[k], v, (v > 0 ? '+' : '') + v); });
  var sel = document.getElementById('gifCamSelect'); if (sel.value !== gifCam) sel.value = gifCam;
  document.getElementById('gifCamHint').textContent = gifCamHint();
  document.getElementById('gifCamLink').style.display = gifMotionStyle !== 'slideshow' && gifCam === 'video' ? '' : 'none';
  gifPicPreview();
}
function gifTuneInit() {
  Object.keys(GIF_PIC_IDS).forEach(function (k) {
    document.getElementById(GIF_PIC_IDS[k]).addEventListener('input', function () { gifPic[k] = Number(this.value) || 0; gifPic = gifCleanPic(gifPic); gifTuneRefresh(); scheduleSetupSave(); });
  });
  document.getElementById('gifPicReset').addEventListener('click', function () { gifPic = gifCleanPic(null); gifTuneRefresh(); scheduleSetupSave(); });
  document.getElementById('gifPicCamBtn').addEventListener('click', gifPicFromCamera);
  document.getElementById('gifCamSelect').addEventListener('change', function () { gifCam = this.value === 'video' ? 'video' : 'photo'; gifTuneRefresh(); scheduleSetupSave(); });
  document.getElementById('gifCamLink').addEventListener('click', vgCamOpen);
  try { gifTuneRefresh(); } catch (e) { }
}
