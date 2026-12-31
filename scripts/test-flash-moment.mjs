// The saved photo is the moment of the flash on iPad and Android tablets (camera/flash-moment.js): a guest who moves while the camera is still
// taking its full-size photo stays where the flash caught them, and a guest who holds still gets the full-size photo.
// Opens the real protected/booth.html with a stand-in camera.  node scripts/test-flash-moment.mjs   (exit 1 on a problem; CHROME=<path> to use an installed Chrome)
// BOOTH=<file> runs it on another build of the page.
import http from 'node:http';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OTHER = process.env.BOOTH || '';
const built = readFileSync(OTHER || join(ROOT, 'protected', 'booth.html'), 'utf8');
let bad = 0, n = 0;
const ok = (c, m) => { n++; if (!c) { bad++; console.error('FAIL: ' + m); } };

if (!OTHER) { // ---- 1. The comparison itself, on drawn pictures: what must count as "nobody moved" and what must not ----
  const src = readFileSync(join(ROOT, 'protected', 'src', 'camera', 'flash-moment.js'), 'utf8');
  const G = vm.runInThisContext('(function () { var IS_ANDROID_APP = true, IS_IOS_APP = false;' + src + '\nreturn { cmp: fmCompare, soft: fmSoft }; })')();
  let seed = 5; const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648) - 0.5;
  // A guest: face, hair, eyes, shirt. x, y, size as shares of the picture; drawn 4 x 4 finer than the compared picture.
  const guest = (x, y, r, tone) => (u, v) => {
    const a = (u - x) / r, b = (v - y) / r;
    if (a * a + (b * 0.8) ** 2 < 1) return b < -0.75 ? 35 : (Math.abs(Math.abs(a) - 0.38) < 0.14 && Math.abs(b + 0.1) < 0.1) || (Math.abs(a) < 0.35 && Math.abs(b - 0.55) < 0.09) ? 60 : 185 + 20 * a;
    return b > 1.1 && Math.abs(a) < 1.9 - 0.5 / b ? tone + 12 * Math.sin(b * 6) : -1;
  };
  const backs = { curtain: (u) => 95 + 40 * Math.sin(u * 60), wall: (u, v) => 220 - 30 * v, lights: (u, v) => 40 + ((Math.sin(u * 41) * Math.sin(v * 37)) > 0.8 ? 170 : 0) };
  const pic = (back, people, o = {}) => {
    const W = 160, H = 90, g = new Float32Array(W * H), z = o.zoom || 1;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      let t = 0;
      for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) {
        const u = 0.5 + ((x + (i + 0.5) / 4) / W - 0.5) * z, v = (0.5 + ((y + (j + 0.5) / 4) / H - 0.5) * z) * (H / W);
        let q = -1; for (const p of people) { const k = p(u, v); if (k >= 0) q = k * (o.faces || 1); }
        t += q >= 0 ? q : backs[back](u, v);
      }
      const e = ((x / W - 0.5) ** 2 + (y / H - 0.5) ** 2) * 2;
      g[y * W + x] = Math.max(0, Math.min(255, (t / 16) * (o.gain || 1) * (1 - (o.corners || 0) * e) + (o.add || 0) + rnd() * (o.noise || 0)));
    }
    return G.soft({ w: W, h: H, g });
  };
  for (const back of Object.keys(backs)) {
    for (const [who, P] of Object.entries({ 'one guest': [[0.5, 0.25, 0.09, 120]], 'four guests': [[0.2, 0.27, 0.045, 60], [0.4, 0.24, 0.045, 150], [0.6, 0.26, 0.045, 90], [0.8, 0.25, 0.045, 200]] })) {
      const at = (d, i = 0) => P.map((p, k) => guest(p[0] + (k === i ? d : 0), p[1], p[2], p[3])), flash = pic(back, at(0), { noise: 10 }), name = back + ', ' + who + ': ';
      const same = (o, m) => { const r = G.cmp(flash, pic(back, at(0), { noise: 10, ...o })); ok(!r.moved, name + m + ' is still the same moment (' + r.parts + ')'); };
      same({}, 'the same picture with other noise'); same({ gain: 1.25, add: 8 }, 'a brighter photo'); same({ gain: 0.75 }, 'a darker photo');
      same({ zoom: 1.12 }, 'a photo that shows more'); same({ zoom: 0.9 }, 'a photo that shows less'); same({ corners: 0.2 }, 'darker corners');
      ok(!G.cmp(flash, pic(back, at(0.004), { noise: 10, zoom: 1.05 })).moved, name + 'breathing is not moving');
      for (const d of [0.04, 0.08, -0.06]) ok(G.cmp(flash, pic(back, at(d), { noise: 10, zoom: 1.05, gain: 1.1 })).moved, name + 'one guest moves ' + d * 100 + ' % of the picture');
      ok(G.cmp(flash, pic(back, at(5), { noise: 10 })).moved, name + 'one guest leaves');
    }
  }
  const f = { w: 160, h: 90, g: new Float32Array(160 * 90).fill(120) };
  ok(!G.cmp(f, f).moved && !G.cmp(null, f).moved && !G.cmp(f, { w: 90, h: 160, g: f.g }).moved, 'nothing to compare: the camera photo is used, as before');
}

// ---- 2. The real page, a whole guest session with a stand-in camera ----
let chromium;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { console.log('SKIP: page checks need Playwright'); process.exit(bad ? 1 : 0); }
const HOOK = 'setTimeout(wireGuestDecorInteractions, 0);';
ok(built.split(HOOK).length === 2, 'test hook not found in the page');

// Runs in the page before the booth: a room with one guest in a red shirt. `cam` says what the guest and the camera do after the shutter.
function standIn(cam) {
  const c = document.createElement('canvas'); c.width = 1280; c.height = 960;      // the whole 4:3 sensor; the live view is its 16:9 middle
  const live = document.createElement('canvas'); live.width = 1280; live.height = cam.pad ? 960 : 720;
  const T = window.__cam = Object.assign({ shutterAt: 0, exposures: [], lit: [], x: 0.36, movedX: 0.44 }, cam);
  const lit = () => { const s = document.getElementById('screenFlash'); return !!(s && s.classList.contains('on')); };
  const guestX = () => (T.moveAfter && T.shutterAt && performance.now() - T.shutterAt > T.moveAfter ? T.movedX : T.x);
  const draw = () => {
    const g = c.getContext('2d'), k = lit() ? 1 : 0.8, col = (r, a, b) => `rgb(${r * k | 0},${a * k | 0},${b * k | 0})`, x = guestX() * 1280, y = 430;
    for (let i = 0; i < 1280; i += 40) { g.fillStyle = i % 80 ? col(120, 130, 150) : col(150, 160, 185); g.fillRect(i, 0, 40, 960); }
    g.fillStyle = col(225, 20, 30); g.fillRect(x - 170, y + 130, 340, 400);
    g.fillStyle = col(232, 190, 160); g.beginPath(); g.ellipse(x, y, 100, 130, 0, 0, 7); g.fill();
    g.fillStyle = col(50, 35, 30); g.fillRect(x - 105, y - 140, 210, 60); g.fillRect(x - 50, y - 30, 22, 16); g.fillRect(x + 28, y - 30, 22, 16); g.fillRect(x - 35, y + 55, 70, 10);
    live.getContext('2d').drawImage(c, 0, (960 - live.height) / 2, 1280, live.height, 0, 0, 1280, live.height);
  };
  draw(); setInterval(draw, 25);
  // The camera's own photo: exposed `exposeMs` after it is asked for, handed over `giveMs` after that.
  T.photo = async (w, h) => {
    if (!T.shutterAt) T.shutterAt = performance.now();
    await new Promise((r) => setTimeout(r, T.exposeMs));
    draw(); T.exposures.push(Math.round(performance.now() - T.shutterAt)); T.lit.push(lit());
    const o = document.createElement('canvas'); o.width = w; o.height = h; o.getContext('2d').drawImage(c, 0, 0, w, h);
    o.getContext('2d').fillStyle = 'rgb(90,' + T.exposures.length * 30 + ',90)'; o.getContext('2d').fillRect(4, h / 2, 30, 30);      // no two photos are the same, as with a real camera
    const b = await new Promise((r) => o.toBlob(r, 'image/jpeg', 0.92));
    await new Promise((r) => setTimeout(r, T.giveMs)); return b;
  };
  if (!cam.pad) {
    const md = navigator.mediaDevices;
    md.getUserMedia = async () => { const s = live.captureStream(30), t = s.getVideoTracks()[0], get = t.getSettings.bind(t); t.getSettings = () => Object.assign({}, get(), { width: 1280, height: 720, facingMode: 'user', deviceId: 'front' }); return s; };
    md.enumerateDevices = async () => [{ kind: 'videoinput', deviceId: 'front', label: 'camera2 1, facing front', groupId: 'g' }];
    window.ImageCapture = class { async getPhotoCapabilities() { T.capsAt = T.capsAt || performance.now(); return { imageWidth: { max: 2560 }, imageHeight: { max: 1920 }, fillLightMode: ['off'] }; } takePhoto() { return T.photo(2560, 1920); } };
  } else {
    const shots = {}; let no = 0;
    const res = { ok: true, id: 'front', label: 'Front Camera', isFront: true, isExternal: !!cam.external, width: 1280, height: 960 };
    window.__PBCam = new Proxy({ open: async () => res, list: async () => ({ ok: true, devices: [{ id: 'front', deviceId: 'front', label: 'Front Camera', position: 'front', isFront: true }] }), layout() { },
      capture: async () => { if (T.noPhoto) { T.shutterAt = performance.now(); await new Promise((r) => setTimeout(r, 900)); return { ok: false, error: 'no' }; } const b = await T.photo(2560, 1920); shots[++no] = b; return { ok: true, url: '/avcam/shot/' + no, width: 2560, height: 1920 }; } },
      { get: (o, k) => (k in o ? o[k] : typeof k === 'string' && k !== 'then' ? async () => ({ ok: true }) : undefined) });
    const real = window.fetch.bind(window);
    window.fetch = async (u, o) => {
      const s = String(u && u.url || u), m = /\/avcam\/shot\/(\d+)/.exec(s);
      if (m) return new Response(shots[m[1]], { status: 200, headers: { 'content-type': 'image/jpeg' } });
      if (/\/avcam\/frame/.test(s)) {
        T.frames = (T.frames || 0) + 1; if (T.noFrame) return new Response(null, { status: 204 });
        const max = Math.min(T.frameMax || 1280, +(/max=(\d+)/.exec(s) || [])[1] || 640), k = Math.min(1, max / 1280), f = document.createElement('canvas'); f.width = 1280 * k; f.height = 960 * k; f.getContext('2d').drawImage(live, 0, 0, f.width, f.height);
        return new Response(await new Promise((r) => f.toBlob(r, 'image/jpeg', 0.95)), { status: 200, headers: { 'content-type': 'image/jpeg' } });
      }
      return real(u, o);
    };
  }
}
const srv = http.createServer((q, r) => { r.setHeader('content-type', 'text/html; charset=utf-8'); if (q.url === '/') r.end(html); else { r.statusCode = 404; r.end('{}'); } });
let html = '';
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const browser = await chromium.launch({ args: ['--no-sandbox'], ...(process.env.CHROME ? { executablePath: process.env.CHROME } : {}) });
const errs = [];
// One guest session, first photo only. Returns where the guest is in the saved photo, its size, and what the screen flash did.
async function shoot(cam) {
  const PB = { type: 'rental', exp: Date.now() + 9e9, folderKey: 'test', lockFolder: true, traditional: true, print: { enabled: true, sizes: ['4x6', '2x6'] }, [cam.laptop ? 'x' : cam.pad ? 'ios' : 'android']: true };
  html = built.replace('</head>', () => '<script>(' + standIn + ')(' + JSON.stringify(cam) + ');window.__PB=' + JSON.stringify(PB) + ';</script></head>').replace(HOOK, () => HOOK + '\nwindow.__ev = function (s) { return eval(s); };');
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, permissions: ['camera', 'microphone'] }), p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push(String(e).slice(0, 200)));
  await p.route((u) => /^https?:$/.test(u.protocol) && u.hostname !== '127.0.0.1', (r) => r.abort());
  await p.goto('http://127.0.0.1:' + srv.address().port + '/');
  await p.waitForFunction(() => window.__ev); await p.waitForTimeout(700);
  const ev = (s) => p.evaluate((x) => window.__ev(x), s);
  const until = async (s, ms = 9000) => { for (let t = 0; t < ms; t += 60) { if (await ev(s)) return true; await p.waitForTimeout(60); } return false; };
  await ev(`leaveStartScreen(); fx.flash = ${cam.flash !== false}; firstTimerSec = 2; timerSec = 2; betweenSec = ${cam.between === undefined ? 4 : cam.between}; 0`);
  await ev(`void initCamera('front'); 0`); await until(cam.pad ? 'nativeCam.active' : 'streamActive && video.videoWidth > 0');
  await ev(`switchTab('session', { keepCam: true }); 0`); await p.waitForTimeout(500);
  await ev(`cameraRotation = 0; 0`).catch(() => { });
  await p.evaluate(() => {      // when the white screen goes on and off, and the shutter, on one clock
    const s = document.getElementById('screenFlash'), F = window.__flash = { on: 0, off: 0, hold: false }, sh = document.getElementById('flashOverlay');
    new MutationObserver(() => { const on = s.classList.contains('on'), t = performance.now(); if (on && !F.on) F.on = t; if (!on && F.on && !F.off) F.off = t; if (s.classList.contains('hold')) F.hold = getComputedStyle(s, '::after').content; }).observe(s, { attributes: true });
    new MutationObserver(() => { if (sh.classList.contains('flash-active') && !F.shutter) { F.shutter = performance.now(); if (!window.__cam.shutterAt) window.__cam.shutterAt = F.shutter; } }).observe(sh, { attributes: true });
  });
  await ev('void beginGuestFlow(); 0');
  if (await until(`readyOverlay.classList.contains('ready-active')`)) { await p.waitForTimeout(400); await ev('readyStartBtn.click(); 0'); }
  const got = await until('!!(shotCanvases && shotCanvases[0])', 15000);
  await until('window.__cam.exposures.length > 0 || window.__cam.noPhoto', 4000); await p.waitForTimeout((cam.giveMs || 0) + 700);
  if (cam.then) { const r = await cam.then({ ev, until, p }); await ctx.close(); return r; }
  if (process.env.SHOTS) await p.screenshot({ path: process.env.SHOTS + '/' + cam.name + '.png' });
  const r = await ev(`(() => { const c = shotCanvases[0]; if (!c) return null; const s = document.createElement('canvas'); s.width = 128; s.height = 96; s.getContext('2d').drawImage(c, 0, 0, 128, 96);
    const d = s.getContext('2d').getImageData(0, 0, 128, 96).data; let t = 0, m = 0; for (let i = 0; i < d.length; i += 4) if (d[i] > 110 && d[i + 1] < 60 && d[i + 2] < 70) { t += (i / 4) % 128; m++; }
    const F = window.__flash; return { w: c.width, h: c.height, x: m ? t / m / 128 : -1, off: F.off ? Math.round(F.off - F.shutter) : 0, on: F.on ? Math.round(F.on - F.shutter) : 0, hold: F.hold, exposed: window.__cam.exposures[0], lit: window.__cam.lit[0], frames: window.__cam.frames || 0, off2: tabletStill.off, kept: tabletStill.kept || 0, fails: tabletStill.fails }; })()`);
  await ctx.close();
  if (process.env.VERBOSE || !r) console.log(cam.name, got, JSON.stringify(r));
  return r || {};
}
const at = (r, x) => Math.abs(r.x - x) < 0.03, FLASH = 0.36;
const quick = () => shoot({ name: 'android-quick', exposeMs: 700, giveMs: 250, between: 0, then: async ({ ev, until, p }) => {
      const covered = await p.evaluate(async () => { const s = document.getElementById('screenFlash'), c = document.getElementById('countdownOverlay'); let bad = 0; const t0 = performance.now();
        while (performance.now() - t0 < 5000) { if (s.classList.contains('on') && /^[1-9]$/.test((c.innerText || '').trim())) bad++; await new Promise((r) => setTimeout(r, 25)); } return bad; });
      return { covered, all: await until('shotCanvases.length === 3 && shotCanvases.every((c) => c && c.width > 2000)', 20000), flash: await until(`!screenFlash.classList.contains('on') `), w: await ev('shotCanvases.map((c) => c && c.width)') };
    } });
try {
  const A = { exposeMs: 700, giveMs: 250 };
  let r = await shoot({ name: 'android-moves', ...A, moveAfter: 350 });
  if (OTHER) { console.log('Android, guest moves 0.35 s after the flash: guest at', r.x, at(r, FLASH) ? '(the flash)' : '(LATER)', r.w + 'x' + r.h, 'flash off after', r.off, 'ms, photo exposed after', r.exposed, 'ms, lit', r.lit); console.log('No pause between photos:', JSON.stringify(await quick())); }
  else {
    ok(at(r, FLASH), 'Android, guest moves after the flash: the saved photo is the flash (guest at ' + r.x + ')'); ok(r.w === 1280, 'it is the live picture of that moment: ' + r.w);
    ok(r.lit === true && r.off >= r.exposed && r.off < 1500, 'the white screen stays on until the camera has its photo (' + r.off + ' ms, exposed at ' + r.exposed + ')'); ok(/Hold still/.test(String(r.hold)), 'with Hold still on it');
    ok(r.kept === 1 && !r.fails && !r.off2, 'a guest who moved is not counted as a camera fault');
    r = await shoot({ name: 'android-walks', ...A, moveAfter: 350, movedX: 0.9 });
    ok(at(r, FLASH) && r.kept === 1 && !r.fails && !r.off2, 'nor is one who walked off');
    r = await shoot({ name: 'android-still', ...A });
    ok(at(r, FLASH) && r.w > 2000, 'Android, guest holds still: the full-size photo is used (' + r.w + ' px)'); ok(r.off < 1500, 'the white screen goes off when it is here');
    r = await shoot({ name: 'android-slow', exposeMs: 1900, giveMs: 100, moveAfter: 1000 });
    ok(at(r, FLASH), 'a slow tablet: still the flash'); ok(r.off >= 1400 && r.off < 1900, 'the white screen does not stay for as long as it takes (' + r.off + ')');
    // A whole session, no pause between the photos: the white screen may not cover the next countdown, and every photo is there.
    r = await quick();
    ok(r.covered <= 8 && r.flash, 'the white screen covers no more of the next countdown than before, about 0.1 s (' + r.covered * 25 + ' ms)'); ok(r.all, 'all three photos are full size: ' + r.w);
    r = await shoot({ name: 'android-dslr', ...A, then: async ({ ev, p }) => { await ev(`currentDeviceId = USB_CAM_ID; screenFlashOn(); fmFlashOff(new Promise(() => { }), 550, 1500); 0`); await p.waitForTimeout(800); return { on: await ev(`screenFlash.classList.contains('on')`) }; } });
    ok(r.on === false, 'a DSLR on a tablet: the white screen goes off as before');
    r = await shoot({ name: 'android-noflash', ...A, moveAfter: 350, flash: false });
    ok(at(r, FLASH) && !r.on, 'screen flash off: still the shutter moment, and no white screen');
  }
  const P = { pad: true, exposeMs: 450, giveMs: 150 };
  r = await shoot({ name: 'ipad-moves', ...P, moveAfter: 250 });
  if (OTHER) console.log('iPad, guest moves 0.25 s after the flash: guest at', r.x, at(r, FLASH) ? '(the flash)' : '(LATER)', r.w + 'x' + r.h, 'flash off after', r.off, 'ms, photo exposed after', r.exposed, 'ms, lit', r.lit);
  else {
    ok(at(r, FLASH), 'iPad, guest moves after the flash: the saved photo is the flash (guest at ' + r.x + ')'); ok(r.w === 1280 && r.lit === true, 'from the live picture; the white screen was still on when the photo was taken');
    r = await shoot({ name: 'ipad-still', ...P }); ok(at(r, FLASH) && r.w > 2000, 'iPad, guest holds still: the full-size photo (' + r.w + ' px)');
    r = await shoot({ name: 'ipad-nophoto', ...P, noPhoto: true, moveAfter: 250 }); ok(at(r, FLASH), 'iPad, the camera gives no photo: the flash, not a later picture (' + r.x + ')');
    r = await shoot({ name: 'ipad-noframe', ...P, noFrame: true }); ok(at(r, FLASH) && r.w > 2000, 'iPad, no live picture to compare with: the camera photo, as before');
    r = await shoot({ name: 'ipad-webcam', ...P, external: true, exposeMs: 0 }); ok(at(r, FLASH) && r.w > 2000, 'a webcam on the iPad: unchanged');
    r = await shoot({ name: 'laptop', laptop: true, ...A, moveAfter: 350 }); ok(at(r, FLASH) && r.off < 450 && !r.hold, 'a laptop is unchanged: the white screen goes off as before (' + r.off + ' ms)');
  }
  ok(!errs.length, 'page errors: ' + errs.join(' | '));
} finally { await browser.close(); srv.close(); }
if (OTHER) process.exit(0);
if (bad) { console.error(bad + ' of ' + n + ' checks failed'); process.exit(1); }
console.log('OK the saved photo is the moment of the flash (' + n + ' checks)');
