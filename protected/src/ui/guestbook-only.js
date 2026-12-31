// ---- Video guestbook only: the client's own choice in Setup > Extras > Video guestbook, or fixed per code in Admin ----
// The booth is a video guestbook and nothing else, so photos and video messages never mix. Every way to start a photo session (the Welcome screen, Start, the keyboard, a
// clicker, a guest screen) ends in beginGuestFlow, and there it opens the guestbook instead. Setup keeps Camera, Guestbook, Share
// and Session. The client's designs and photo settings are not touched, so they are all back with Photo booth.
//
// Pasted into the middle of the booth script: top-level names are var or function only (see CLAUDE.md, "Editing the booth page").
var gboLic = '', gboLicOn = false, gboDev = null;

function gbOnly() { return gboByCode() || gboByDevice(); }

// The client's choice. Kept on this device only and not in the saved setup or an event profile, so with one code a tablet can be the
// guestbook while the laptop beside it stays the photo booth. Rush ID and the photographer desk windows are never a guestbook.
function gboByDevice() {
  if (gboDev === null) {
    gboDev = false;
    try { gboDev = localStorage.getItem('pb_gb_only') === '1' && !/^\/rush(\/|$)/.test(location.pathname) && !DESK_STANDALONE && !PHOTOMAN_APP; } catch (e) { }
  }
  return gboDev === true && gboAllowed();
}
function gboAllowed() { var x = window.__PB && window.__PB.extras; return !(x && x.video === false); }      // Admin can hide the guestbook of a code

// Fixed in Admin. The website and the laptop app say so in window.__PB. The Android and iPad apps pass on the signed licence, which has it too (so
// an iPad that only gets the new booth page, and not a new app, still follows it).
function gboByCode() {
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
// Also for a normal booth, when a guest taps "Video Message" on the guest screen (guest = true): it goes back to Welcome by itself there too.
async function gbOnlyStart(guest) {
  if (gboOpening || vgIsOpen()) return;          // a clicker or a second tap while it opens, or is open: nothing more to do
  if (!rawFolderKey()) {
    showToast('Type a folder name in Setup → Share first.', 4000);
    switchTab('setup'); goStep(6); showDriveFolderError('Type a folder name first.');
    return;
  }
  gboOpening = true;
  try { await camOpeningNote(vgGuestOpening(openVg())); }
  catch (e) { console.error('Video guestbook only: could not open', e); }
  finally { gboOpening = false; }
  if (!vgIsOpen()) return;                       // openVg has said why (no camera, nowhere to save)
  vg.guest = guest === true;
  gboWatch = { st: '', at: Date.now() };
  clearInterval(gboTimer); gboTimer = setInterval(gboTick, 1000);
}
// Nobody is there to tap Close, so the screen goes back to Welcome by itself. A touch starts the wait again. A recorded message that a
// guest walked away from is saved, never thrown away. "Could not save it" stays on screen: the message is still there to be saved.
function gboTick() {
  if (!vgIsOpen() || !(gbOnly() || vg.guest)) { clearInterval(gboTimer); gboTimer = null; return; }
  if (vg.tune) return;                           // the owner is adjusting the picture
  if (typeof airBusy === 'function' && airBusy()) { gboWatch.at = Date.now(); return; }      // a guest is choosing their phone (it closes by itself, see AIR_MAX_MS)
  if (vg.state !== gboWatch.st) { gboWatch.st = vg.state; gboWatch.at = Date.now(); return; }
  var s = (Date.now() - gboWatch.at) / 1000;
  if (vg.state === 'idle') { if (!vg.busy && s >= GBO_IDLE_S) closeVg(); }
  else if (vg.state === 'done') { if (!gbSay.live && s >= (vgEl('vgQr').hidden ? GBO_THANKS_S : GBO_QR_S)) { vg.qi++; closeVg(); } }      // the next guest gets the next question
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
  gboCardRefresh();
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

// ---- The switch, on the Video guestbook card in Extras (nowhere else: the owner did not want it above the steps) ----
function gboCardRefresh() {
  var on = gbOnly();
  document.getElementById('gboCard').hidden = gboByCode() || !gboAllowed();   // fixed in Admin, or nothing to choose
  document.getElementById('gboToggle').checked = on;
  document.getElementById('gboOffHint').hidden = on;
  document.getElementById('gboOnHint').hidden = !on;
}
function gboSetDevice(on) {
  if (on === gboByDevice()) return;
  if (state === 'capturing' || vgIsOpen()) { showToast('Finish the open session first.', 3500); gboCardRefresh(); return; }
  gboDev = !!on;
  try { if (on) localStorage.setItem('pb_gb_only', '1'); else localStorage.removeItem('pb_gb_only'); } catch (e) { }
  exPane = 'guestbook';                                                      // stay on this card, so the switch does not move away from the finger
  try { sessionStorage.setItem('pb_ex', exPane); } catch (e) { }
  gbOnlyApply();
  goStep(5, { noScroll: true });
  if (!on) { showToast('This device is a photo booth again.', 5000); return; }
  // Most of Setup has just gone, so say how to get it back. Only when somebody ticks it, not at every start.
  pbChoose({
    title: 'Video guestbook only is on',
    body: 'To show the photo booth again, untick “Video guestbook only (no photos)” here in Setup → Guestbook. Your photo designs and settings are kept.',
    buttons: [{ label: 'OK, got it', value: 'ok', kind: 'go' }]
  });
}
document.getElementById('gboToggle').addEventListener('change', function () { gboSetDevice(this.checked); });

window.addEventListener('pb-guestbook-only-change', gbOnlyApply);
window.addEventListener('pb-extras-change', gbOnlyApply);                    // Android and iPad: a new licence arrived
document.body.classList.toggle('gb-only', gbOnly());                         // from the start, so photo settings never flash up
