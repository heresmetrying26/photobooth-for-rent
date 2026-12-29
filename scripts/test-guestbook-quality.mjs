// Video guestbook: its own picture, sound, DSLR exposure and quality settings.
//   node scripts/test-guestbook-quality.mjs      exit 1 on a problem   (runs the real code from protected/src; the ffmpeg part needs ffmpeg)
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import vm from 'node:vm';
import os from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = (f) => readFileSync(join(ROOT, 'protected/src', f), 'utf8');
const page = src('booth.src.html').replace(/\r\n/g, '\n');
const cut = (a, b) => { const i = page.indexOf(a); assert(i >= 0, 'missing: ' + a); const j = page.indexOf(b, i); assert(j > i, 'missing: ' + b); return page.slice(i, j); };
const pass = (m) => console.log('PASS: ' + m);
const store = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };

// ---- 1. settings ----
const ctx = { console, setTimeout, window: {}, localStorage: store() };
vm.createContext(ctx);
vm.runInContext(src('camera/lut-engine.js').replace(/typeof window !== 'undefined' \? window : null/, 'globalThis'), ctx);
vm.runInContext(src('camera/guestbook-picture.js') + '\n' + src('camera/guestbook-frame.js') + '\n' + src('sound/guestbook-prompts.js') + '\n' + src('sound/guestbook-audio.js') + '\n' + cut('var GB_LENGTHS = [15, 30, 60];', 'function gbCardRefresh()'), ctx);
const J = (x) => JSON.parse(JSON.stringify(x));
{
  const old = J(ctx.cleanGbPrefs({ questions: ['Hi'], length: 60, look: 'warm' }));
  assert.deepEqual(old.pic, { bright: 0, contrast: 0, color: 0, warm: 0, sharp: 0 });
  assert.deepEqual([old.noise, old.level, old.mic, old.length, old.look], ['std', true, 100, 60, 'warm']);
  const odd = J(ctx.cleanGbPrefs({ pic: { bright: 999, contrast: '-20', sharp: -5, warm: 'x' }, noise: 'loud', mic: 9000, level: false }));
  assert.deepEqual([odd.pic, odd.noise, odd.mic, odd.level], [{ bright: 50, contrast: -20, color: 0, warm: 0, sharp: 0 }, 'std', 250, false]);
  assert.equal(ctx.gbMicConstraints({ noise: 'off', level: true }).noiseSuppression, false);
  assert.equal(ctx.gbMicConstraints({ noise: 'std', level: true }).noiseSuppression, true);
  pass('older setups keep today\'s picture and sound; odd values are cleaned');
}

// ---- 2. picture table ----
{
  const at = (l, r, g, b) => { const o = [0, 0, 0]; ctx.lutSampleCpu(l.data.bytes, l.data.size, r, g, b, 1, o); return o.map(Math.round); };
  const flat = { bright: 0, contrast: 0, color: 0, warm: 0, sharp: 0 };
  for (const c of [[0, 0, 0], [255, 255, 255], [107, 74, 58], [12, 200, 90]]) at(ctx.gbPicLut(flat), ...c).forEach((v, i) => assert(Math.abs(v - c[i]) <= 1, 'neutral must not change colours'));
  const up = ctx.gbPicLut({ ...flat, bright: 30 });
  assert(at(up, 107, 74, 58)[0] > 130, 'brighter mid-tones'); assert.deepEqual(at(up, 255, 255, 255), [255, 255, 255]); assert.deepEqual(at(up, 0, 0, 0), [0, 0, 0]);
  const warm = at(ctx.gbPicLut({ ...flat, warm: 50 }), 128, 128, 128); assert(warm[0] > 140 && warm[2] < 110);
  const grey = at(ctx.gbPicLut({ ...flat, color: -50 }), 200, 60, 60); assert(Math.max(...grey) - Math.min(...grey) <= 2, 'colour at the minimum is black and white');
  // the looks' CSS inside the table (values measured in Chrome 158 with canvas filter on rgb(107,74,58))
  const g = at(ctx.gbPicLut(flat, { css: 'grayscale(1)' }), 107, 74, 58); assert(Math.abs(g[0] - 80) <= 2 && Math.abs(g[2] - 80) <= 2);
  assert(ctx.gbPicLut(flat, { css: 'grayscale(1)' }).data.rgba.length === 33 * 33 * 33 * 4);
  pass('picture table: neutral is exact, white and black stay, brightness / warmth / colour and looks work');
}

// ---- 3. file size: never more than can be saved ----
{
  const c = { console, localStorage: store(), navigator: {}, gbPrefs: { length: 30 }, cap: 25 * 1048576, vgMaxBytes: () => c.cap, vgMaxS: () => c.gbPrefs.length, vgLowPower: () => false };
  vm.createContext(c);
  vm.runInContext(cut("var VG_Q_KEY = 'pb_vg_quality';", 'var vgFx = { on: false,'), c);
  for (const q of ['auto', 'smooth', 'sd', 'hd', 'best']) for (const len of [15, 30, 60]) for (const cap of [25, 80]) {
    c.localStorage.setItem('pb_vg_quality', q); c.gbPrefs.length = len; c.cap = cap * 1048576;
    const mb = (c.vgBitrate() + 128000) * len / 8 / 1048576;
    assert(mb <= cap * 0.93, `${q} ${len}s is ${mb.toFixed(1)} MB of ${cap}`); assert(c.vgBitrate() > 900000);
  }
  c.localStorage.setItem('pb_vg_quality', 'best'); c.gbPrefs.length = 15; c.cap = 80 * 1048576; assert.equal(c.vgBitrate(), 12000000);
  pass('every quality and length fits the largest file that can be saved');
}

// ---- 4. DSLR exposure: set on open, photo settings back on close, after a crash, and before any photo ----
{
  const cam = (now, set = { shutter: true, f: true, iso: true, wb: true }) => ({
    now: { ...now }, log: [], fail: false,
    async getExposure() { return { ok: true, supported: true, ...this.now, set, wbChoices: [] }; },
    async setExposure(w) { this.log.push({ ...w }); const results = {}; for (const k in w) { if (this.fail || !set[k]) results[k] = 'refused'; else { results[k] = this.now[k] === w[k] ? 'same' : 'set'; this.now[k] = w[k]; } } return { supported: true, results }; }
  });
  const mk = (camera, ls = store()) => {
    const c = { console: { warn() { } }, setTimeout, localStorage: ls, currentDeviceId: 'usb', USB_CAM_ID: 'usb', usbCam: { name: 'EOS', camera }, camGuideCamera: () => c.usbCam.camera, vg: {}, toasts: [], showToast: (t) => c.toasts.push(t), liveAssistIso: () => 0, document: { getElementById: () => null } };
    vm.createContext(c);
    const q = src('camera/photo-quality.js').replace(/\r\n/g, '\n'), take = (a, b) => q.slice(q.indexOf(a), q.indexOf(b, q.indexOf(a)));
    vm.runInContext(take('const PB_SHUTTERS', '// The camera\'s own numbers') + take('const PB_CAM_SETTING_CHOICES', 'const PB_CAM_SETTING_FIELDS') + take('function camSettingsFormat', 'function camSettingsClosest') + src('camera/guestbook-exposure.js'), c);
    return c;
  };
  const photo = { shutter: 1 / 160, f: 8, iso: 100, wb: 0 }, near = (a, b) => assert(Math.abs(a - b) < 1e-6, a + ' ' + b);
  const k = cam(photo), a = mk(k);
  await a.vgExpApply(); assert.equal(k.log.length, 0, 'nothing chosen: the camera is not touched');
  a.localStorage.setItem('pb_vg_dslr_exp', JSON.stringify({ shutter: 1 / 60, iso: 1600 }));
  await a.vgExpApply(); assert.equal(k.now.iso, 1600); near(k.now.shutter, 1 / 60); assert.equal(k.now.f, 8);
  a.localStorage.setItem('pb_vg_dslr_exp', JSON.stringify({ iso: 1600 }));
  await a.vgExpApply(); near(k.now.shutter, 1 / 160); assert.equal(k.now.iso, 1600);          // back on "Same as photos" while adjusting
  await a.vgExpRestore(); assert.equal(k.now.iso, 100); assert.equal(a.localStorage.getItem('pb_vg_exp_before'), null);
  const n = k.log.length; await a.vgExpRestore(); assert.equal(k.log.length, n, 'nothing to restore: the camera is not asked again');
  // app closed in the middle: a fresh page restores
  await a.vgExpApply(); const again = mk(k, a.localStorage); assert.equal(k.now.iso, 1600); await again.vgExpRestore(); assert.equal(k.now.iso, 100);
  // another camera is connected meanwhile: left alone, kept for later
  await a.vgExpApply(); const other = cam(photo), b = mk(other, a.localStorage); b.usbCam.name = 'D850'; await b.vgExpRestore(); assert.equal(other.log.length, 0); assert(a.localStorage.getItem('pb_vg_exp_before')); await a.vgExpRestore();
  // ISO on Auto (reported as 0) could not be put back, so it is not changed
  const auto = cam({ ...photo, iso: 0 }), d = mk(auto, store()); d.localStorage.setItem('pb_vg_dslr_exp', JSON.stringify({ iso: 1600 })); await d.vgExpApply(); assert.equal(auto.log.length, 0); assert.match(d.vgExpNote, /Auto/);
  // Camera > Settings > Video guestbook: the switch starts from the photo values, and what is shown as "photo" is never the video value
  const e = mk(cam(photo)); e.vgCamVid = true; await e.vgExpApply(); const from = JSON.parse(JSON.stringify(e.vgExpPhoto())); near(from.shutter, 1 / 160); assert.equal(from.iso, 100); assert.equal(from.f, 8);
  e.localStorage.setItem('pb_vg_dslr_exp', JSON.stringify({ iso: 3200 })); await e.vgExpApply(); assert.equal(e.usbCam.camera.now.iso, 3200); assert.equal(e.vgExpPhoto().iso, 100);
  assert(e.vgExpList('shutter').every(([v]) => v <= 1 / 25), 'a video cannot use a shutter slower than its pictures');
  // the camera refuses: one more try, then the operator is told what to set
  await a.vgExpApply(); k.fail = true; await a.vgExpRestore(); assert.equal(a.toasts.length, 0); await a.vgExpRestore(); assert.match(a.toasts[0], /ISO 100/); assert.equal(a.localStorage.getItem('pb_vg_exp_before'), null);
  assert(/vgCamVidTick\(\);\s+if \(!vgIsOpen\(\) && !vgCamVid\) await vgExpRestore\(\);/.test(cut('async function camEnsureLive()', 'var usbEnsureLive')), 'photos must wait for the photo settings');
  pass('DSLR: video exposure on open, photo exposure back on close, after a crash and before a photo; Auto is never touched');
}

// ---- 5. DSLR movie on the laptop: look, sharpness and sound in the file; a filter that fails never loses the message ----
{
  const spin = await import(pathToFileURL(join(ROOT, 'desktop/lib/spin.mjs')).href);
  spin.configure({ buildDir: join(ROOT, 'desktop', 'build') });
  const base = { inputPath: 'a.mov', outPath: 'b.mp4' };
  assert(!spin.buildGuestbookFfmpegArgs(base).includes('-af'), 'defaults: as before');
  assert(!spin.buildGuestbookFfmpegArgs({ ...base, audioPath: 'm.webm', noise: 'strong' }).includes('-af'), 'the laptop microphone is not cleaned twice');
  assert.match(spin.buildGuestbookFfmpegArgs({ ...base, noise: 'strong', level: true, mic: 150 }).join(' '), /afftdn.*dynaudnorm.*volume=1\.50.*alimiter/);
  let ff = true; try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); } catch { ff = false; }
  if (!ff) console.log('SKIP: no ffmpeg here');
  else {
    const dir = mkdtempSync(join(os.tmpdir(), 'gbq-'));
    try {
      const make = () => { const f = join(dir, 'in' + Math.random() + '.mov'); execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x6b4a3a:s=1280x720:r=25:d=2,format=rgb24', '-f', 'lavfi', '-i', 'anoisesrc=a=0.05:d=2', '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p', '-colorspace', 'bt709', '-c:v', 'libx264', '-crf', '10', '-c:a', 'aac', f]); return f; };
      const px = (bytes) => { const f = join(dir, 'o.mp4'); writeFileSync(f, bytes); const o = execFileSync('ffmpeg', ['-v', 'error', '-i', f, '-vf', 'scale=in_color_matrix=bt709:out_range=pc,format=rgb24,crop=1:1:640:360', '-frames:v', '1', '-f', 'rawvideo', '-']); return [...o.subarray(0, 3)]; };
      const flat = { bright: 0, contrast: 0, color: 0, warm: 0, sharp: 0 }, cube = (p) => ctx.lutToCubeText(ctx.gbPicLut(p).data.bytes, 33, 1, 'guestbook');
      const near = (a, b, m) => a.forEach((v, i) => assert(Math.abs(v - b[i]) <= 4, m + ': ' + a + ' / ' + b));
      let r = await spin.finalizeGuestbookVideo({ moviePath: make(), lutCube: cube(flat), noise: 'strong', level: true, mic: 150, sharp: .45 }); assert(r.ok, r.error); near(px(r.bytes), [107, 74, 58], 'neutral table keeps colours');
      r = await spin.finalizeGuestbookVideo({ moviePath: make(), lutCube: cube({ ...flat, bright: 30, warm: 20 }), noise: 'std' }); assert(r.ok, r.error); near(px(r.bytes), [146, 109, 87], 'same colours as on screen');
      r = await spin.finalizeGuestbookVideo({ moviePath: make(), lutCube: 'LUT_3D_SIZE 33\nbroken\n' }); assert(r.ok, 'a broken table must not lose the message: ' + r.error);
    } finally { rmSync(dir, { recursive: true, force: true }); }
    pass('DSLR movie: same colours as on screen, sound cleaned, and a failing filter still saves the message');
  }
}
console.log('OK: video guestbook quality settings.');
