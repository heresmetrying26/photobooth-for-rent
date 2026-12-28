// "How each photo is taken" (Setup > Session > Countdown): no countdown, with a tap / clicker or the camera's own shutter button.
// Runs the REAL protected/src/session/shot-trigger.js with a pretend camera and clock, and checks the hooks in the booth page.
//
//   node scripts/test-no-countdown.mjs      exit 1 on a problem
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const code = read('protected/src/session/shot-trigger.js'), page = read('protected/booth.html');
const pass = (t) => console.log('PASS: ' + t);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function booth(o = {}) {
  const el = () => ({ hidden: true, textContent: '', style: {}, dataset: {}, classList: { s: new Set(), add(c) { this.s.add(c); }, remove(c) { this.s.delete(c); }, toggle(c, on) { on ? this.s.add(c) : this.s.delete(c); }, contains(c) { return this.s.has(c); } }, addEventListener(t, f) { this['on' + t] = f; } });
  const els = { tabSession: el() };
  const cam = { presses: [], started: 0, stopped: 0, iso: [], async buttonStart() { this.started++; this.presses = []; return o.supported !== false; }, async buttonStop() { this.stopped++; }, async buttonPhoto() { return this.presses.shift() || null; }, async liveAssist(a) { this.iso.push(a.iso); } };
  const c = {
    console, setTimeout, clearTimeout, setInterval, clearInterval, Date, Promise, Math, HelperGone: class extends Error { },
    wait: sleep, toasts: [], showToast(m) { c.toasts.push(m); }, usbLog() { }, usbErrInfo: () => ({}), said: [], guestCall(w, a, b, p, t) { if (w === 'tick') c.said.push(t); }, guestRender() { }, localGuestOpen: () => false, popNum() { }, mallTimeUp: () => !!c.timeUp,
    usbIsHelper: () => true, camIsCanon: () => !o.sony, camIsNikon: () => false, liveAssistIso: () => o.iso || 0, USB_CAM_ID: 'usb', currentDeviceId: o.webcam ? 'web' : 'usb', streamActive: true, usbCam: { active: !o.webcam, camera: o.webcam ? null : cam, name: 'Canon EOS R50', shooting: false, graceUntil: 0 },
    state: 'capturing', sess: { cancelled: false }, advanceMode: 'auto', updateReadySub() { }, countdownOverlay: el(), cdShot: el(), doneBtn: el(), G: null,
    document: { body: el(), getElementById: (id) => els[id] || null, querySelector: () => null, querySelectorAll: () => [] }
  };
  c.els = els; c.cam = cam; vm.createContext(c); vm.runInContext(code, c); return c;
}
const settled = async (p, ms) => { let v = 'waiting'; p.then((x) => { v = x; }); await sleep(ms); return v; };

{ // the countdown stays the default, and only the other choices are saved
  const c = booth(); assert.equal(c.shotNoCountdown(), false);
  for (const v of ['tap', 'camera']) { c.setShotTrigger(v); assert.equal(c.shotTrigger, v); assert.equal(c.shotNoCountdown(), true); }
  for (const v of [undefined, 'timer', 'x', null]) { c.setShotTrigger(v); assert.equal(c.shotTrigger, 'timer'); }
  assert.match(page, /shotTrigger: shotNoCountdown\(\) \? shotTrigger : undefined/); assert.match(page, /if \(typeof s\.timerSec === 'number' \|\| s\.shotTrigger\) setShotTrigger\(s\.shotTrigger\);/);
  pass('countdown is the default; a setup saved before this keeps its countdown');
}
{ // tap: waits, ignores the double tap on Start, takes one photo per tap
  const c = booth({ webcam: true }); c.setShotTrigger('tap'); const p = c.shotWaitForGo(0, 3); await sleep(20);
  assert.equal(c.sess.shotWait, 'tap'); assert.equal(c.cdShot.textContent, 'Tap for photo 1 of 3'); assert.equal(c.doneBtn.hidden, false); assert.equal(c.cam.started, 0, 'the camera is not asked in tap mode');
  c.sess.pauseEnd(true); assert.equal(await settled(p, 50), 'waiting', 'a double tap on Start is not a photo');
  await sleep(450); c.sess.pauseEnd(true); const r = await settled(p, 20); assert.equal(r.file, null);
  assert.equal(c.sess.pauseEnd, null); assert.equal(c.sess.shotWait, null); assert.equal(c.doneBtn.hidden, true); assert.equal(c.cdShot.textContent, '');
  const p2 = c.shotWaitForGo(1, 3); await sleep(480); const btn = { closest: () => ({}) }, picture = { closest: () => null };
  c.els.tabSession.onclick({ target: btn }); assert.equal(await settled(p2, 20), 'waiting', 'a tap on a button is that button only'); c.els.tabSession.onclick({ target: picture }); assert.equal((await settled(p2, 20)).file, null, 'a tap on the picture');
  c.els.tabSession.onclick({ target: picture });
  assert.equal(c.shotWaitCue(0, 1, false), 'Tap to take the photo'); pass('tap or clicker');
}
{ // the camera's button: each press is the next photo, also one made during the pause; a guest touching the screen takes nothing
  const c = booth({ iso: 1600 }); c.setShotTrigger('camera'); c.cam.presses.push('old');
  let p = c.shotWaitForGo(0, 3); await sleep(60); assert.equal(c.sess.shotWait, 'camera'); assert.deepEqual(c.cam.iso, [0], 'the raised live view ISO is off while the photographer can press');
  assert.equal(await settled(p, 300), 'waiting', 'nothing from before the session');
  await sleep(200); c.sess.pauseEnd(true); assert.equal(await settled(p, 30), 'waiting', 'a guest touch is ignored');
  c.cam.presses.push({ size: 1, n: 1 }); assert.equal((await settled(p, 350)).file.n, 1);
  let ended = 0; c.sess.pauseEnd = () => { ended++; c.sess.pauseEnd = null; }; c.cam.presses.push({ size: 1, n: 2 }, { size: 1, n: 3 }); await sleep(350); assert.equal(ended, 1, 'a press ends the pause after the last photo');
  assert.equal((await settled(c.shotWaitForGo(1, 3), 60)).file.n, 2); assert.equal((await settled(c.shotWaitForGo(2, 3), 60)).file.n, 3, 'quick presses keep their order');
  p = c.shotWaitForGo(0, 1); await sleep(500); c.sess.pauseEnd(false); assert.equal((await settled(p, 20)).file, null, 'the clicker still works');
  c.shotWaitOver(); await sleep(20); assert.equal(c.cam.stopped, 1); assert.deepEqual(c.cam.iso, [0, 1600], 'and the live view brightness comes back after the photos'); assert.equal(c.countdownOverlay.style.display, 'none');
  pass('the camera\'s own button');
}
{ // a camera that can't: a tap instead, and the operator is told once
  for (const o of [{ webcam: true }, { supported: false }, { supported: false, sony: true }]) {
    const c = booth(o); c.setShotTrigger('camera'); const p = c.shotWaitForGo(0, 2); await sleep(500); assert.equal(c.sess.shotWait, 'tap'); c.sess.pauseEnd(true); assert.equal((await settled(p, 20)).file, null);
    const p2 = c.shotWaitForGo(1, 2); await sleep(500); c.sess.pauseEnd(); await p2; assert.equal(c.toasts.length, 1); assert.match(c.toasts[0], o.webcam ? /needs a Canon or Nikon/ : o.sony ? /This camera can/ : /Update the booth app/);
  }
  const c = booth(); c.setShotTrigger('camera'); const p = c.shotWaitForGo(0, 1); await sleep(100); c.currentDeviceId = 'web'; c.usbCam.active = false; await sleep(400);
  assert.equal(c.sess.shotWait, 'tap', 'the cable was pulled and a webcam took over'); c.sess.pauseEnd(true); assert.equal((await settled(p, 20)).file, null);
  pass('webcam, Sony, older app, or a pulled cable: a tap takes the photo');
}
{ // Cancel, and Mall mode's time limit
  const c = booth(); c.setShotTrigger('camera'); let p = c.shotWaitForGo(0, 2); await sleep(60); c.sess.cancelled = true; c.sess.pauseEnd(); assert.equal(await settled(p, 20), null); await sleep(300); assert.equal(c.camBtn.on, false, 'stops asking the camera');
  const m = booth({ webcam: true }); m.setShotTrigger('tap'); p = m.shotWaitForGo(0, 2); await sleep(100); m.timeUp = true; await sleep(400); assert.match(m.cdShot.textContent, /Time.s up/); assert.equal(await settled(p, 200), 'waiting'); assert.equal((await settled(p, 3000)).file, null);
  pass('cancel and time limit');
}
{ // the hooks in the page
  const has = (re, t) => assert.match(page, re, t);
  has(/const onDemand = shotNoCountdown\(\) && !mallTimeUp\(\);/, 'countdownThenCapture asks how the photo is taken');
  has(/async function captureShot\(index, camFile\)/, 'a photo that is already here goes through the same steps as every other photo');
  has(/if \(shotNoCountdown\(\)\) return false;   \/\/ every photo waits/, 'no second tap between photos');
  has(/if \(e\.repeat && sess && sess\.shotWait\) return;/, 'a key held down is one photo');
  has(/sess\.pauseEnd\(!!fromGuest\)/, 'the booth knows whether a guest or the operator tapped');
  for (const f of ['tools/print-helper/print-helper.js', 'desktop/lib/helper.mjs', 'android/app/src/main/java/com/photobooth4u/booth/UsbCameraHelper.kt', 'ios/photobooth4u/IccCameraHelper.swift']) assert.ok(read(f).includes('/camera/pressed'), f + ' answers /camera/pressed');
  for (const f of ['tools/print-helper/camera-worker.ps1', 'desktop/lib/camera-mac.mjs']) assert.ok(/["']pressed["']/.test(read(f)), f + ' knows "pressed"');
  pass('page hooks and all four camera parts');
}
process.exit(0);
