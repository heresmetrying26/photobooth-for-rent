// Setup > Extras > GIF: the GIF's own picture settings, and moving GIFs recorded with the camera's video settings.
// The rule that matters most: a photo is never taken before the camera has its photo settings back.
//   node scripts/test-gif-settings.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..'), read = (p) => readFileSync(join(ROOT, 'protected/src', p), 'utf8').replace(/\r\n/g, '\n');
const pass = (m) => console.log('PASS: ' + m), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const page = read('booth.src.html'), parts = read('camera/guestbook-picture.js') + read('camera/guestbook-exposure.js') + read('camera/gif-settings.js');
const q = read('camera/photo-quality.js'), take = (a, b) => q.slice(q.indexOf(a), q.indexOf(b, q.indexOf(a)));

function booth({ delay = 5, refuse = 0, want = { shutter: 1 / 50, iso: 1600 }, gifCam = 'video', style = 'auto', assist = 0 } = {}) {
  const m = new Map([['pb_vg_dslr_exp', JSON.stringify(want)]]);
  const cam = {
    now: { shutter: 1 / 160, f: 8, iso: 100, wb: 0 }, log: [], refuse: 0,
    async getExposure() { await sleep(delay); return { ok: true, supported: true, ...this.now, set: { shutter: true, f: true, iso: true, wb: true }, wbChoices: [] }; },
    async setExposure(w) { await sleep(delay); const results = {}; const no = w.iso === 100 && this.refuse-- > 0; for (const k in w) { if (no) results[k] = 'refused'; else { results[k] = 'set'; this.now[k] = w[k]; } } this.log.push(no ? 'refused' : 'iso' + w.iso); return { supported: true, results }; },
    async liveAssist(a) { this.log.push('assist' + a.iso); return { supported: true }; }
  };
  const c = {
    console: { warn() { } }, setTimeout, clearTimeout, setInterval: () => 0, Date, currentDeviceId: 'usb', USB_CAM_ID: 'usb', usbCam: { name: 'Canon EOS 3000D', camera: cam }, camGuideCamera: () => cam,
    localStorage: { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) },
    vg: {}, vgIsOpen: () => false, liveAssistIso: () => assist, toasts: [], showToast: (t) => c.toasts.push(t), gifPic: {}, gifCam, gifMotionStyle: style
  };
  vm.createContext(c);
  vm.runInContext(take('const PB_SHUTTERS', '// The camera\'s own numbers') + take('const PB_CAM_SETTING_CHOICES', 'const PB_CAM_SETTING_FIELDS') + take('function camSettingsFormat', 'function camSettingsClosest') + parts, c);
  cam.refuse = refuse; c.gifExp.ms = 100;
  // What captureShot does.
  c.shoot = async () => { if (c.gifExpPending()) await c.gifExpBack(); return cam.now.iso; };
  return { c, cam };
}

// ---- 1. picture ----
{
  const { c } = booth();
  assert.deepEqual({ ...c.gifCleanPic({ bright: 99, warm: '-7', sharp: 20, color: 'x' }) }, { bright: 50, contrast: 0, color: 0, warm: -7 });
  const run = (pic, px) => { const id = { data: Uint8ClampedArray.from([...px, 255]) }; let put = 0; c.gifPicApply({ getImageData: () => id, putImageData: () => put++ }, 1, 1, pic); return [[...id.data].slice(0, 3), put]; };
  const zero = { bright: 0, contrast: 0, color: 0, warm: 0 };
  assert.deepEqual(run(zero, [107, 74, 58]), [[107, 74, 58], 0], 'nothing set: the picture is not even read');
  for (const pic of [{ ...zero, bright: 30, warm: 20 }, { ...zero, contrast: -20, color: 40 }, { bright: -25, contrast: 30, color: -50, warm: -40 }]) for (const px of [[107, 74, 58], [240, 200, 180], [10, 20, 90]]) {
    const exact = c.gbPicPixel(pic, px.map((v) => v / 255)).map((v) => v * 255), got = run(pic, px)[0];
    got.forEach((v, i) => assert(Math.abs(v - exact[i]) <= 1.5, JSON.stringify(pic) + ' ' + got + ' / ' + exact));
  }
  // every photo that goes into a GIF passes through it: moving frames (three ways), held photos, slideshow copies
  const fn = (name) => { const a = page.indexOf(name); return page.slice(a, page.indexOf('\n      }\n', a)); };
  assert.equal(fn('async function gifDrawMotionItem').split('gifPicApply(').length - 1, 3); assert(page.includes('gifPicApply(stCtx, stc.width, stc.height)')); assert(page.includes('gifPicApply(dx, tw, th)'));
  pass('GIF picture: limits, neutral leaves the picture alone, same colours as the video sliders, used in every GIF style');
}

// ---- 2. camera: video settings during the countdown, photo settings for the photo ----
{
  const { c, cam } = booth(), run = c.gifExpStart(2700, true, 4);
  assert(run && c.gifExpHold(), 'no GIF frames while the camera changes');
  await sleep(400); assert.equal(cam.now.iso, 1600); assert.equal(c.gifExpHold(), false, 'now the GIF is recorded');
  await sleep(2100); assert.equal(cam.now.iso, 100, 'back before the shutter by itself'); assert.equal(c.gifExpHold(), true, 'no GIF frames on the way back');
  assert.equal(await c.shoot(), 100); c.gifExpEnd(run); await sleep(20); assert.equal(c.gifExpPending(), false);
  pass('video settings during the countdown, photo settings back before the photo');
}
// ---- 3. the shutter comes early, at any moment: it waits for the photo settings ----
for (const at of [0, 3, 8, 14, 30, 300]) {
  const { c, cam } = booth({ delay: 8 }), run = c.gifExpStart(5000, true, 4); await sleep(at);
  assert.equal(await c.shoot(), 100, 'shutter after ' + at + ' ms'); c.gifExpEnd(run); await sleep(40); assert.equal(cam.now.iso, 100, 'and it stays there'); assert.equal(c.gifExpPending(), false);
}
pass('an early shutter never gets the video settings');
// ---- 4. cancelled, refused, unsuitable ----
{
  let b = booth(), run = b.c.gifExpStart(5000, true, 4); await sleep(50); b.c.gifExpEnd(run); await sleep(50); assert.equal(b.cam.now.iso, 100, 'guest cancels');
  b = booth({ refuse: 1 }); run = b.c.gifExpStart(5000, true, 4); await sleep(50); assert.equal(await b.c.shoot(), 100, 'camera busy once: asked again'); assert.equal(b.c.gifExp.off, ''); b.c.gifExpEnd(run);
  b = booth({ refuse: 9 }); run = b.c.gifExpStart(5000, true, 4); await sleep(50); await b.c.shoot(); assert.match(b.c.toasts[0], /ISO 100/); b.c.gifExpEnd(run); await sleep(20);
  assert.equal(b.c.gifExpStart(5000, true, 4), null, 'a camera that would not go back is left alone from then on');
  assert.equal(booth({ gifCam: 'photo' }).c.gifExpStart(5000, true, 4), null); assert.equal(booth({ want: {} }).c.gifExpStart(5000, true, 4), null, 'no video settings');
  assert.equal(booth({ style: 'slideshow' }).c.gifExpStart(5000, true, 4), null, 'finished photos'); assert(booth({ style: 'slideshow' }).c.gifExpStart(5000, true, 1), 'one photo: the slideshow moves');
  assert.equal(booth().c.gifExpStart(5000, false, 4), null, 'photo only'); assert.equal(booth().c.gifExpStart(1500, true, 4), null, 'countdown too short');
  const web = booth(); web.c.currentDeviceId = 'webcam'; assert.equal(web.c.gifExpStart(5000, true, 4), null); for (const x of [web]) assert.equal(x.cam.log.length, 0);
  b = booth({ assist: 800 }); run = b.c.gifExpStart(5000, true, 4); await sleep(50); await b.c.shoot(); assert.deepEqual(b.cam.log, ['assist0', 'iso1600', 'iso100'], 'brighter live view stays off until the photo is taken');
  b.c.gifExpEnd(run); await sleep(50); assert.equal(b.cam.log.at(-1), 'assist800');
  pass('cancel, a busy or refusing camera, short countdowns, webcams and brighter live view');
}
// ---- 5. wired in ----
assert(/gifExpPending\(\) \? gifExpBack\(\)\.then\(/.test(page), 'captureShot must wait for the photo settings');
assert(/finally \{\s+clearTimeout\(preFocusTimer\);\s+gifExpEnd\(gifRun\);/.test(page)); assert(page.includes('gifPic: gifPic, gifCam: gifCam')); assert(page.includes("gifPic = gifCleanPic(s.gifPic)"));
pass('wired into the shot, the clean-up and the saved setup');
console.log('OK: GIF settings.'); process.exit(0);
