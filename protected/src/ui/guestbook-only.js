// ---- Video guestbook only: a special activation, set per code in Admin ("Make video guestbook only") ----
// The booth is a video guestbook and nothing else. Every way to start a photo session (the Welcome screen, Start, the keyboard, a
// clicker, a guest screen) ends in beginGuestFlow, and there it opens the guestbook instead. Setup keeps Camera, Guestbook, Share
// and Session. The client's designs and photo settings are not touched, so they are all back when Admin turns it off.
//
// Pasted into the middle of the booth script: top-level names are var or function only (see CLAUDE.md, "Editing the booth page").
var gboLic = '', gboLicOn = false;

// The website and the laptop app say so in window.__PB. The Android and iPad apps pass on the signed licence, which has it too (so
// an iPad that only gets the new booth page, and not a new app, still follows it).
function gbOnly() {
  var pb = window.__PB;
  if (!pb) return false;
  if (typeof pb.guestbookOnly === 'boolean') return pb.guestbookOnly;
  var lic = (pb.appAuth && pb.appAuth.licence) || '';
  if (!lic) return false;
  if (lic !== gboLic) { gboLic = lic; gboLicOn = gboInLicence(lic); }
  return gboLicOn === true;
}
function gboInLicence(lic) {
  try {
    var b = String(lic).split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    while (b.length % 4) b += '=';
    var p = JSON.parse(atob(b));
    return !!(p && p.feat && p.feat.guestbookOnly === true);
  } catch (e) { return false; }
}

// ---- Words on the Welcome screen when the client typed none of their own ----
function gbOnlyCta() { return gbOnly() ? 'Tap to leave a video message' : ''; }
function gbOnlySteps() { return ['Tap the screen', 'Record your message', gbPrefs.qr === false ? 'Tap Save when you are happy' : 'Scan the QR to keep it']; }
// "Photobooth" is the booth's own stand-in title, not something the client typed.
function gbOnlyTitle(t) { return gbOnly() && (!t || t === 'Photobooth') ? gbPrefs.event || 'Our Video Guestbook' : t; }
function gbOnlyTileCap(t) { return gbOnly() && t === 'TAP TO TAKE PHOTOS' ? 'TAP TO LEAVE A MESSAGE' : t; }

// ---- Opening it, and putting the screen back for the next guest ----
var gboOpening = false, gboTimer = null, gboWatch = { st: '', at: 0 };
var GBO_IDLE_S = 60, GBO_QR_S = 45, GBO_THANKS_S = 8;
async function gbOnlyStart() {
  if (gboOpening || vgIsOpen()) return;          // a clicker or a second tap while it opens, or is open: nothing more to do
  if (!rawFolderKey()) {
    showToast('Type a folder name in Setup → Share first.', 4000);
    switchTab('setup'); goStep(6); showDriveFolderError('Type a folder name first.');
    return;
  }
  gboOpening = true;
  try { await camOpeningNote(openVg()); }
  catch (e) { console.error('Video guestbook only: could not open', e); }
  finally { gboOpening = false; }
  if (!vgIsOpen()) return;                       // openVg has said why (no camera, nowhere to save)
  gboWatch = { st: '', at: Date.now() };
  clearInterval(gboTimer); gboTimer = setInterval(gboTick, 1000);
}
// Nobody is there to tap Close, so the screen goes back to Welcome by itself. A touch starts the wait again. A recorded message that a
// guest walked away from is saved, never thrown away. "Could not save it" stays on screen: the message is still there to be saved.
function gboTick() {
  if (!vgIsOpen() || !gbOnly()) { clearInterval(gboTimer); gboTimer = null; return; }
  if (vg.tune) return;                           // the owner is adjusting the picture
  if (vg.state !== gboWatch.st) { gboWatch.st = vg.state; gboWatch.at = Date.now(); return; }
  var s = (Date.now() - gboWatch.at) / 1000;
  if (vg.state === 'idle') { if (!vg.busy && s >= GBO_IDLE_S) closeVg(); }
  else if (vg.state === 'done') { if (s >= (vgEl('vgQr').hidden ? GBO_THANKS_S : GBO_QR_S)) { vg.qi++; closeVg(); } }      // the next guest gets the next question
  else if (vg.state === 'review') { if (s >= Math.max(GBO_IDLE_S, vgMaxS() * 2)) vgSave(); }
  else if (vg.state === 'dslr-fallback') { if (s >= GBO_IDLE_S * 2) closeVg(); }
}
vgOverlay.addEventListener('pointerdown', function () { gboWatch.at = Date.now(); }, true);

// ---- Setup: Camera, Guestbook, Share, Session ----
var GBO_STEPS = [4, 5, 6, 7], gboOn = null;
function gbOnlyStep(n) { return gbOnly() && GBO_STEPS.indexOf(n) < 0 ? 5 : n; }
function gboWords(sel, on, html) {
  var el = document.querySelector(sel); if (!el) return;
  if (on) { if (el.dataset.gboWas == null) el.dataset.gboWas = el.innerHTML; el.innerHTML = html; }
  else if (el.dataset.gboWas != null) { el.innerHTML = el.dataset.gboWas; delete el.dataset.gboWas; }
}
function gbOnlyApply() {
  var on = gbOnly();
  if (on === gboOn) return;
  if (state === 'capturing') { setTimeout(gbOnlyApply, 5000); return; }      // switched in Admin during a session: let that guest finish
  var first = gboOn === null;
  gboOn = on;
  document.body.classList.toggle('gb-only', on);
  if (first && !on) return;                                                  // a normal booth: nothing to change
  var n = 0;
  stepTabs.forEach(function (t) {
    var show = !on || GBO_STEPS.indexOf(Number(t.dataset.step)) >= 0, sn = t.querySelector('.sn');
    t.style.display = show ? '' : 'none';
    if (show && sn) sn.textContent = String(++n);
  });
  gboWords('#stepBar .step-tab[data-step="5"] b', on, 'Guestbook');
  gboWords('#step4 > .step-nav .next-btn', on, 'Next: Guestbook →');
  gboWords('#goToSessionBtn', on, 'Start video guestbook →');
  gboWords('#startBarBtn > span', on, 'Start guestbook →');
  gboWords('#tabBtnSession', on, '<span class="tab-num">2</span> Video Guestbook');
  document.querySelector('#step4 > .step-nav .next-btn').dataset.go = on ? '5' : '8';
  document.querySelector('#step5 > .step-nav .back-btn').dataset.go = on ? '4' : '8';
  welcomeOverlay.setAttribute('aria-label', gbOnlyCta() || 'Tap to start');
  [function () { goStep(curStep, { noScroll: true }); }, refreshExtrasTabs, refreshDeskBtn, syncWelcomeShortcutsUI, refreshPayBadge, function () { scheduleWelcomeRender(); }, refreshWelcome]
    .forEach(function (f) { try { f(); } catch (e) { console.error('Video guestbook only:', e); } });
}
window.addEventListener('pb-guestbook-only-change', gbOnlyApply);
window.addEventListener('pb-extras-change', gbOnlyApply);                    // Android and iPad: a new licence arrived
document.body.classList.toggle('gb-only', gbOnly());                         // from the start, so photo settings never flash up
