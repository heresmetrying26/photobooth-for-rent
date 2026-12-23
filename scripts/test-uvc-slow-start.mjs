// A USB webcam opened by the Android app (UvcWebcam.kt) may need 10 to 90 s: Android's "Allow access" question, then one picture
// size after another. The booth used to give up after 9 s, show the tablet's own camera instead, and close the webcam at the
// moment it gave its first picture (client: Xiaomi tablet + EMEET SmartCam C60E 4K).
// Runs the real functions from protected/booth.html on a fast clock (1 real ms = 100 ms).
//   node scripts/test-uvc-slow-start.mjs      exit 1 on a problem
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const page = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'protected', 'booth.html'), 'utf8').replace(/\r\n/g, '\n');
const lines = page.split('\n');
let passed = 0;
const test = async (name, fn) => {
  try { await fn(); passed++; console.log('PASS: ' + name); }
  catch (e) { console.error('FAIL: ' + name + '\n  ' + (e && e.stack || e)); process.exitCode = 1; }
};
function block(first, last) {
  const a = lines.findIndex(l => l.startsWith(first));
  assert(a >= 0, first + ' not found in protected/booth.html');
  let b = a; while (b < lines.length && !last.test(lines[b])) b++;
  return lines.slice(a, b + 1).join('\n');
}
const line = start => { const l = lines.find(x => x.startsWith(start)); assert(l, start + ' not found'); return l; };

const SPEED = 100, t0 = Date.now();
const now = () => (Date.now() - t0) * SPEED;
const later = (fn, ms) => setTimeout(fn, (ms || 0) / SPEED);
class FastDate extends Date { static now() { return now(); } }
const wait = ms => new Promise(r => later(r, ms));
const stream = name => ({ name, getTracks: () => [{ stop() { } }] });

function openEnv(getUserMedia) {
  const toasts = [];
  const ctx = vm.createContext({
    console, Promise, Error, String, Array, Object, Date: FastDate, setTimeout: later, clearTimeout, wait,
    IS_ANDROID_APP: true, EMPTY_CAM_PREFIX: 'pb-cam-idx:', USB_CAM_ID: 'usb-remote', camInitInFlight: true, state: 'idle',
    cameraSelect: { options: [{ value: 'pb-uvc-webcam', textContent: 'USB webcam – EMEET SmartCam C60E 4K', dataset: {} }, { value: 'front', textContent: 'Front camera', dataset: {} }] },
    hasNativeCamBridge: () => false, savedCamera: () => null, webcamGumSize: () => ({ width: { ideal: 1280 }, height: { ideal: 720 } }),
    showToast: m => toasts.push(m), navigator: { mediaDevices: { getUserMedia } },
  });
  vm.runInContext(line('      const UVC_ID =') + '\n' + line('      const UVC_OPEN_MS =') + '\n' + block('      async function openCameraStream(', /^      }\s*$/) + '\nthis.open = openCameraStream;', ctx);
  return { open: ctx.open, toasts };
}
const isWebcam = c => !!(c && c.video && c.video.deviceId && c.video.deviceId.exact === 'pb-uvc-webcam');

await test('a webcam that needs 25 s is waited for, asked once, and the tablet camera is never opened', async () => {
  const asked = [];
  const { open, toasts } = openEnv(async c => { asked.push(c); if (!isWebcam(c)) return stream('tablet'); await wait(25000); return stream('webcam'); });
  assert.equal((await open('pb-uvc-webcam')).name, 'webcam');
  assert.equal(asked.length, 1);
  assert(asked.every(isWebcam));
  assert.equal(toasts.length, 1, 'one note while it starts');
});
await test('a quick webcam shows no note', async () => {
  const { open, toasts } = openEnv(async () => { await wait(2000); return stream('webcam'); });
  assert.equal((await open('pb-uvc-webcam')).name, 'webcam');
  await wait(6000);
  assert.equal(toasts.length, 0);
});
await test('a webcam that fails after 30 s shows its own reason, with no second round and no tablet camera', async () => {
  const asked = [];
  const { open } = openEnv(async c => { asked.push(c); if (!isWebcam(c)) return stream('tablet'); await wait(30000); throw Object.assign(new Error('no picture'), { name: 'NotReadableError', uvcMsg: 'Use a powered USB-C hub.' }); });
  await assert.rejects(open('pb-uvc-webcam'), e => e.uvcMsg === 'Use a powered USB-C hub.');
  assert.equal(asked.length, 1);
});
await test('a quick "no" while the webcam comes back on USB is asked again', async () => {
  let n = 0;
  const { open } = openEnv(async () => { await wait(100); if (++n < 3) throw Object.assign(new Error('not found'), { name: 'NotReadableError', uvcMsg: 'No USB webcam found.' }); return stream('webcam'); });
  assert.equal((await open('pb-uvc-webcam')).name, 'webcam');
  assert.equal(n, 3);
});
await test('the tablet camera keeps its short wait', async () => {
  const { open } = openEnv(() => new Promise(() => { }));
  const began = now();
  await assert.rejects(open('front'), e => e.name === 'TimeoutError');
  assert(now() - began < 30000, 'took ' + Math.round(now() - began) + ' ms');
});

await test('only the newest open closes the webcam in the app', async () => {
  const posts = [];
  const track = () => Object.assign(new EventTarget(), { stop() { } });
  const md = { enumerateDevices: async () => [], getUserMedia: async () => { throw new Error('tablet camera asked'); }, dispatchEvent() { } };
  const json = o => ({ ok: true, status: 200, json: async () => o });
  const ctx = vm.createContext({
    console, Promise, Error, String, Array, Object, Number, JSON, Event, encodeURIComponent, AbortSignal, wait: ms => new Promise(r => setTimeout(r, Math.max(5, ms / SPEED))),
    IS_ANDROID_APP: true, UVC_ID: 'pb-uvc-webcam', webcamRes: { preview: 'auto' }, navigator: { mediaDevices: md }, cacheWebcamModes() { }, usbActionCamWhy: () => '', usbLog() { },
    setTimeout: () => 0, setInterval: () => 0,
    document: { hidden: false, getElementById: () => null, createElement: () => { const t = track(); return { getContext: () => ({ fillRect() { }, drawImage() { } }), captureStream: () => ({ getVideoTracks: () => [t], getTracks: () => [t] }) }; } },
    fetch: async (url, o) => { const p = url.split('17321')[1].split('?')[0]; if (o && o.method === 'POST') posts.push(p); return p === '/uvc/frame' ? { status: 204 } : json({ ok: true, size: '1280x720', devices: [{ name: 'EMEET' }] }); },
  });
  ctx.window = { addEventListener() { } };
  vm.runInContext(block('      (function uvcShim() {', /^      }\)\(\);\s*$/), ctx);
  const ask = () => md.getUserMedia({ video: { deviceId: { exact: 'pb-uvc-webcam' } } });
  const first = await ask(), second = await ask();
  first.getTracks()[0].stop();
  assert.deepEqual(posts, ['/uvc/open', '/uvc/open'], 'the older one must leave the webcam open');
  second.getTracks()[0].stop();
  assert.deepEqual(posts, ['/uvc/open', '/uvc/open', '/uvc/close']);
});

await test('the resume watchdog gives the USB webcam its full time (tapping OK on the USB question is a resume)', async () => {
  const src = line('        const STALE_INIT_MS =').trim();
  const val = id => vm.runInNewContext("const UVC_ID='pb-uvc-webcam';" + line('      const UVC_OPEN_MS =') + "\nconst cameraSelect={value:'" + id + "'};" + src + ';STALE_INIT_MS');
  assert(val('pb-uvc-webcam') > 95000);
  assert.equal(val('front'), 12000);
});
console.log(passed + ' passed');
process.exit(process.exitCode || 0);
