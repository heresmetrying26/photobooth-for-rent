// ---- How each photo is taken (Setup > Session > Countdown) ----
// shotTrigger:
//   'timer'  (default, how it always worked): 3, 2, 1, Pose, photo.
//   'tap'    no countdown: live view stays on and the photo is taken at once when someone taps the screen, presses a clicker or hits Space.
//   'camera' no countdown: live view stays on and the photographer presses the shutter button on the camera itself. The booth fetches that
//            photo from the camera and puts it in the layout. Canon and Nikon through the camera part of the laptop, Android or iPad app;
//            with any other camera (a webcam, a Sony, an older app) the booth waits for a tap or a clicker instead and says so once.
// Flip books keep their own countdown: they record a clip, not photos.
// Everything here is `var` / function: code earlier in the script asks shotNoCountdown() while the page starts.
var shotTrigger = 'timer';
function shotTriggerClean(v) { return v === 'tap' || v === 'camera' ? v : 'timer'; }
function shotNoCountdown() { return shotTrigger === 'tap' || shotTrigger === 'camera'; }
var SHOT_TAP_GUARD_MS = 450;     // the tap that started the session (or a double tap) must not take the first photo too
var CAM_BTN_POLL_MS = 220;       // how often the camera is asked "did the photographer press?", between live view pictures
var CAM_BTN_GRACE_MS = 12000;    // the camera leaves live view when it takes a photo by itself: not a lost camera, so no "Reconnecting"

// The camera's own button while a session waits for photos. files: photos that came in and are not in the layout yet, in order.
var camBtn = { run: 0, on: false, ok: null, okCam: '', files: [], onPhoto: null, told: '', errAt: 0 };
function camBtnUsable() {
  return shotTrigger === 'camera' && usbIsHelper() && !!usbCam.active && !!usbCam.camera && currentDeviceId === USB_CAM_ID && typeof usbCam.camera.buttonPhoto === 'function';
}
// Is the photographer's button what this session waits for right now? false = a tap or the clicker.
function camBtnLive() { return camBtn.on && camBtn.ok === true; }
function camBtnTell(msg) {
  if (camBtn.told === msg) return;
  camBtn.told = msg;
  try { showToast(msg, 9000); } catch (e) { }
}
function camBtnCantText() {
  if (!(currentDeviceId === USB_CAM_ID && usbCam.active)) return 'The camera\u2019s own button needs a Canon or Nikon connected by USB. For now: tap the screen or press the clicker to take each photo.';
  if (!(camIsCanon() || camIsNikon())) return 'This camera can\u2019t send photos from its own button to the booth. Tap the screen or press the clicker to take each photo.';
  return 'Update the booth app to use the camera\u2019s own button. For now: tap the screen or press the clicker to take each photo.';
}
// Starts listening. Photos taken before this moment are never used. Answers true when the camera's button works here.
async function camBtnStart() {
  if (camBtn.on) return camBtnLive();
  if (!camBtnUsable()) { camBtnTell(camBtnCantText()); return false; }
  var run = ++camBtn.run, mine = sess;
  camBtn.on = true; camBtn.files = []; camBtn.ok = null;
  var ok = false;
  try {
    // "Brighter live view" raises the camera's ISO while guests look at the picture. The booth normally puts the photo's ISO back before
    // its own shot; here the photographer can press at any moment, so it stays off until the photos are done.
    if (liveAssistIso() > 0 && typeof usbCam.camera.liveAssist === 'function') await usbCam.camera.liveAssist({ iso: 0 });
    ok = await usbCam.camera.buttonStart();
  } catch (e) { usbLog('cam-button-start', usbErrInfo(e)); }
  if (run !== camBtn.run) return false;
  camBtn.ok = ok;
  usbLog('cam-button', { camera: usbCam.name, supported: ok });
  if (!ok) { camBtnStop(); camBtnTell(camBtnCantText()); return false; }
  camBtnLoop(run, mine);
  return true;
}
function camBtnStop() {
  if (!camBtn.on) return;
  camBtn.run++; camBtn.on = false; camBtn.ok = null; camBtn.files = []; camBtn.onPhoto = null;
  try {
    var cam = usbCam.camera;
    if (!(usbCam.active && cam && typeof cam.buttonStop === 'function')) return;
    Promise.resolve(cam.buttonStop()).catch(function () { }).then(function () {
      if (!camBtn.on && liveAssistIso() > 0 && typeof cam.liveAssist === 'function') return cam.liveAssist({ iso: liveAssistIso() });
    }).catch(function () { });
  } catch (e) { }
}
async function camBtnLoop(run, mine) {
  while (run === camBtn.run) {
    if (!sess || sess !== mine || sess.cancelled || state !== 'capturing') { camBtnStop(); return; }
    // Not while the booth's own photo is on its way, and not while the camera is being connected again.
    if (!usbCam.shooting && camBtnUsable()) {
      try {
        var file = await usbCam.camera.buttonPhoto();
        if (run !== camBtn.run) return;
        usbCam.graceUntil = Math.max(usbCam.graceUntil || 0, Date.now() + CAM_BTN_GRACE_MS);
        if (file) {
          usbLog('cam-button-photo', { kb: Math.round(file.size / 1024) });
          camBtn.files.push(file);
          if (camBtn.onPhoto) camBtn.onPhoto();                    // a photo spot is waiting for it
          else if (sess && sess.pauseEnd) sess.pauseEnd();         // the last photo is still on the screen: go on, this one is the next
          continue;                                                // a second quick press may be waiting already
        }
      } catch (e) {
        if (run !== camBtn.run) return;
        // A RAW photo, a full card...: the camera part says what to change. A camera that is gone is noticed by the live view loop.
        if (Date.now() - camBtn.errAt > 4000) {
          camBtn.errAt = Date.now();
          usbLog('cam-button-fail', usbErrInfo(e));
          if (e && e.helperMsg && !(e instanceof HelperGone)) { try { showToast(e.helperMsg, 7000); } catch (e2) { } }
        }
        await wait(700);
      }
    }
    await wait(CAM_BTN_POLL_MS);
  }
}

// The words over the live picture while the booth waits.
function shotWaitCue(index, total, byCamera) {
  if (byCamera) return total > 1 ? 'Photo ' + (index + 1) + ' of ' + total + ' \u00b7 look at the camera' : 'Look at the camera';
  return total > 1 ? 'Tap for photo ' + (index + 1) + ' of ' + total : 'Tap to take the photo';
}
// Waits with live view on until photo `index` is asked for. Answers { file } (file = the photo from the camera's own button, null = take
// one now), or null when the session was cancelled. It uses sess.pauseEnd, the same hook the pause between photos has, so the clicker,
// Space, the guest screen, the tablet guest screen and Cancel all reach it.
async function shotWaitForGo(index, total) {
  var byCamera = shotTrigger === 'camera' ? await camBtnStart() : false;
  if (!sess || sess.cancelled) return null;
  var mine = sess, from = Date.now(), cue = shotWaitCue(index, total, byCamera);
  popNum('', true);
  countdownOverlay.classList.add('pausing');        // no countdown ring: only the words
  document.body.classList.add('shot-wait');
  mine.shotWait = byCamera ? 'camera' : 'tap';
  shotWaitSay(cue);
  doneBtn.textContent = '\ud83d\udcf8 Take photo'; doneBtn.hidden = false;
  try { guestRender(); } catch (e) { }
  try { return await new Promise(function (resolve) {
    var over = false;
    function finish(v) { if (over) return; over = true; clearInterval(tick); resolve(v); }
    function fromCamera() { if (camBtn.files.length && !mine.cancelAskOpen) finish({ file: camBtn.files.shift() }); }
    mine.pauseEnd = function (fromGuest) {
      if (mine.cancelled) { finish(null); return; }
      if (mine.cancelAskOpen || Date.now() - from < SHOT_TAP_GUARD_MS) return;
      if (fromGuest === true && mine.shotWait === 'camera') return;      // the photographer decides, not a guest touching the screen
      finish({ file: null });
    };
    camBtn.onPhoto = fromCamera;
    var timeUpAt = 0;
    var tick = setInterval(function () {
      if (mine.cancelled || sess !== mine) { finish(null); return; }
      if (mine.cancelAskOpen) return;
      fromCamera();
      // Mall mode's session time limit: nobody pressed in time, so say it and take this photo (any photo after it gets the usual countdown).
      if (mallTimeUp()) {
        if (!timeUpAt) { timeUpAt = Date.now(); shotWaitSay('Time\u2019s up \u00b7 smile!'); }
        else if (Date.now() - timeUpAt >= 3000) finish({ file: null });
        return;
      }
      // The camera's button stopped being usable (its cable was pulled and the booth went on with the laptop's own webcam): a tap works from
      // here. While the same camera is only being connected again, the wait goes on.
      if (mine.shotWait === 'camera' && camBtn.on && streamActive && currentDeviceId !== USB_CAM_ID) { camBtnStop(); camBtnTell(camBtnCantText()); }
      if (mine.shotWait === 'camera' && !camBtn.on) { mine.shotWait = 'tap'; shotWaitSay(shotWaitCue(index, total, false)); try { guestRender(); } catch (e) { } }
    }, 250);
    fromCamera();                                      // pressed during the pause: already here
  }); } finally {
    shotWaitSay('');
    mine.pauseEnd = null; mine.shotWait = null; camBtn.onPhoto = null;
    document.body.classList.remove('shot-wait');
    doneBtn.hidden = true;
  }
}
// The words on the booth, the guest screen and the tablet guest screen. The guests keep the full live picture: the photos so far stay hidden,
// as they are during a countdown (they show in the pause after each photo).
function shotWaitSay(text) {
  cdShot.textContent = text;
  guestCall('tick', '', true, 1, text || '\u00a0');
  try { if (localGuestOpen() && G.d && G.d.body) G.d.body.classList.remove('in-pause'); } catch (e) { }
}
// All photos of this round are taken: nothing of the waiting state stays behind for the preview or the next session.
function shotWaitOver() {
  camBtnStop();
  if (!shotNoCountdown()) return;
  countdownOverlay.classList.remove('pausing');
  countdownOverlay.style.display = 'none';
}

// ---- Setup > Session > Countdown ----
function refreshShotTriggerUi() {
  var none = shotNoCountdown();
  document.querySelectorAll('#shotTriggerChips .chip').forEach(function (c) {
    var on = c.dataset.trigger === shotTrigger; c.classList.toggle('active', on); c.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
  ['shotTimerBox', 'lookUpCueCard', 'advanceRow'].forEach(function (id) { var el = document.getElementById(id); if (el) el.style.display = none ? 'none' : ''; });
  var ah = document.getElementById('advanceHint'); if (ah) ah.hidden = none || advanceMode !== 'halves';
  var h = document.getElementById('shotTriggerHint'); if (!h) return;
  if (shotTrigger === 'tap') h.innerHTML = '<b>No 3, 2, 1.</b> The live view stays on, and the photo is taken the moment someone taps the screen, presses a Bluetooth clicker or hits Space. Works with every camera.';
  else if (shotTrigger === 'camera') {
    var seen = currentDeviceId === USB_CAM_ID && usbCam.active && usbCam.name ? usbCam.name : '';
    h.innerHTML = '<b>No 3, 2, 1.</b> The live view stays on, and the photographer presses the shutter button on the camera itself. Each press fills the next photo. For a <b>Canon or Nikon on a USB cable</b>, in the laptop, Android or iPad app. Set the camera to JPEG, or RAW + JPEG. The clicker and Space still work.<br><span id="shotTriggerNow"></span>';
    document.getElementById('shotTriggerNow').textContent = !seen ? 'No Canon or Nikon is connected right now. Without one, the booth waits for a tap or the clicker.'
      : (camIsCanon() || camIsNikon()) ? 'Connected now: ' + seen + '. Take one test session before your event.'
        : 'Connected now: ' + seen + '. This camera can\u2019t do it, so the booth waits for a tap or the clicker.';
  } else h.innerHTML = 'The booth counts down and takes each photo by itself. Choose <b>No countdown</b> when a photographer or the guests decide the moment.';
}
function setShotTrigger(v) {
  shotTrigger = shotTriggerClean(v);
  try { refreshShotTriggerUi(); updateReadySub(); } catch (e) { }
  try { if (typeof scheduleSetupNav === 'function') scheduleSetupNav(); } catch (e) { }
}
(function () {
  var box = document.getElementById('shotTriggerChips');
  if (box) box.addEventListener('click', function (e) {
    var c = e.target.closest('.chip'); if (!c) return;
    setShotTrigger(c.dataset.trigger);
    if (typeof scheduleSetupSave === 'function') scheduleSetupSave();
  });
  // The connected camera can change while Setup is open.
  var tab = document.querySelector('#sessionTabs [data-pane="flow"]'); if (tab) tab.addEventListener('click', refreshShotTriggerUi);
  // One screen for everything (a tablet, a kiosk): a tap on the live picture, or on the black around it, takes the photo.
  var stage = document.getElementById('tabSession');
  if (stage) stage.addEventListener('click', function (e) {
    if (!sess || !sess.shotWait || !sess.pauseEnd) return;
    if (e.target && e.target.closest && e.target.closest('button,a,input,select,label')) return;
    sess.pauseEnd(true);
  });
})();
