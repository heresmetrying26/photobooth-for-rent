// Client report (2026-12-04, website photo session): the first photo of the next guest was the last photo of the previous guest,
// also when another photo was retaken, and only a page refresh cleared it.
//
// Cause: Camera power "Balanced" (Desktop 1.1.147 / website 2026-12-03) keeps a USB camera awake for 3 minutes after a guest, so it is no
// longer put to sleep and woken (which turned live view on and waited for a new picture). After a guest's last photo the live pictures stay
// paused (usbCam.shotsDone) and a Canon has left live view, so the screen still holds the previous guest's last frame. That frame was
// grabbed as the stand-in for the next guest's first photo and became the photo whenever the camera's own photo was late or failed.
//
// Runs the real camEnsureLive / usbFramesPaused / usbFreshLive / usbLiveFrameFresh from protected/src/booth.src.html against a stand-in camera
// and checks the shot path and both retake loops use them.
// Run: node scripts/test-stale-first-photo.mjs   (exit 1 on a problem)
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = readFileSync(join(ROOT, 'protected', 'src', 'booth.src.html'), 'utf8');
const built = readFileSync(join(ROOT, 'protected', 'booth.html'), 'utf8');

function grab(text, header) {
  const at = text.indexOf(header);
  if (at < 0) throw new Error('not found in booth.src.html: ' + header);
  let i = text.indexOf('{', at), depth = 0;
  for (; i < text.length; i++) {
    if (text[i] === '{') depth++;
    else if (text[i] === '}' && --depth === 0) return text.slice(at, i + 1);
  }
  throw new Error('unbalanced: ' + header);
}
const code = [
  'var usbFreshLivePromise = null;',
  'var USB_STANDIN_MAX_AGE_MS = 2500;',
  grab(src, 'function usbFramesPaused()'),
  grab(src, 'function usbFreshLive()'),
  grab(src, 'function usbLiveFrameFresh()'),
  grab(src, 'async function camEnsureLive()'),
  'this.ensure = camEnsureLive; this.paused = usbFramesPaused; this.fresh = usbLiveFrameFresh; this.freshLive = usbFreshLive;',
].join('\n');

// A stand-in camera: live view comes back `frameDelayMs` after the viewfinder is switched on (never, when null).
function mk(over = {}) {
  const t = { now: 1_000_000, vfAt: null }, calls = [], logs = [];
  const o = Object.assign({ shotsDone: true, device: 'usb', helper: true, sleeping: false, frameDelayMs: 700, frameAt: 999_000 }, over);
  const ctx = {
    usbCam: { shotsDone: o.shotsDone, frameAt: o.frameAt, active: true, camera: {}, name: 'Canon EOS 2000D', kicked: true, graceUntil: 0, lastFrameAt: 0 },
    currentDeviceId: o.device, USB_CAM_ID: 'usb', usbIsHelper: () => o.helper,
    camSleeping: o.sleeping, camSleepPromise: null, streamActive: true, usbWantAt: 0,
    usbIsCritical: () => false, usbLog: (n, d) => logs.push([n, d]),
    usbViewfinderOn: async () => { calls.push('viewfinderOn'); t.vfAt = t.now; },
    camLiveWake: async () => { calls.push('wake'); return true; },
    Date: { now: () => t.now },
    setTimeout: (fn, ms) => {
      t.now += ms;
      if (t.vfAt != null && o.frameDelayMs != null && t.now - t.vfAt >= o.frameDelayMs && !ctx.usbCam.frameAt) ctx.usbCam.frameAt = t.now;
      Promise.resolve().then(fn); return 1;
    },
  };
  // The page compares currentDeviceId with the constant USB_CAM_ID.
  vm.createContext(ctx); vm.runInContext(code, ctx);
  return { ctx, t, calls, logs };
}
let bad = 0;
async function test(name, fn) { try { await fn(); console.log('ok   ' + name); } catch (e) { bad++; console.error('FAIL ' + name + '\n     ' + (e && e.message || e)); } }

await test('kept awake with live pictures paused: live view is switched on and a NEW picture is awaited', async () => {
  const { ctx, calls, logs } = mk();
  assert.equal(ctx.paused(), true);
  await ctx.ensure();
  assert.deepEqual(calls, ['viewfinderOn'], 'live view must be asked for, and the camera not "woken"');
  assert.ok(ctx.usbCam.frameAt > 1_000_000, 'frameAt must be a picture taken after this moment, not the old one (got ' + ctx.usbCam.frameAt + ')');
  assert.equal(ctx.usbCam.shotsDone, false);
  assert.ok(ctx.fresh(), 'the new picture counts as recent');
  assert.equal(logs.find((l) => l[0] === 'live-fresh')[1].gotFrame, true);
});

await test('the previous guest\'s last frame is not recent once that guest is gone', async () => {
  const { ctx, t } = mk({ frameAt: 0 });
  assert.equal(ctx.fresh(), false, 'frameAt 0 (right after a photo): no stand-in');
  ctx.usbCam.frameAt = t.now - 2000; assert.equal(ctx.fresh(), true, '2 s old: still live view');
  ctx.usbCam.frameAt = t.now - 3000; assert.equal(ctx.fresh(), false, '3 s old: stale');
  ctx.usbCam.frameAt = t.now - 60_000; assert.equal(ctx.fresh(), false, 'a minute old: stale');
});

await test('no pause (mid-session shots): nothing extra is done', async () => {
  const { ctx, calls } = mk({ shotsDone: false });
  assert.equal(ctx.paused(), false);
  await ctx.ensure();
  assert.deepEqual(calls, []);
});

await test('a webcam is untouched (its picture is the live video itself)', async () => {
  const { ctx, calls } = mk({ device: 'webcam-1' });
  assert.equal(ctx.paused(), false);
  await ctx.ensure();
  assert.deepEqual(calls, []);
  assert.equal(ctx.usbCam.shotsDone, false, 'the flag is still cleared as before');
});

await test('browser-only USB camera (no helper) with live pictures still coming: nothing extra is done', async () => {
  const { ctx, calls } = mk({ helper: false });   // last picture 1 s ago
  assert.equal(ctx.paused(), false);
  await ctx.ensure();
  assert.deepEqual(calls, []);
});

await test('browser-only USB camera whose last picture is 20 s old (a Canon that left live view): live view is switched on again', async () => {
  const { ctx, calls } = mk({ helper: false, frameAt: 980_000 });
  assert.equal(ctx.paused(), true);
  await ctx.ensure();
  assert.deepEqual(calls, ['viewfinderOn']);
  assert.ok(ctx.fresh(), 'a new picture arrived');
});

await test('a camera that really slept is woken the old way', async () => {
  const { ctx, calls } = mk({ sleeping: true });
  assert.equal(ctx.paused(), false);
  await ctx.ensure();
  assert.deepEqual(calls, ['wake']);
});

await test('two callers at once share one live-view request', async () => {
  const { ctx, calls } = mk();
  await Promise.all([ctx.ensure(), ctx.ensure()]);
  assert.deepEqual(calls, ['viewfinderOn']);
});

await test('a camera that never answers does not hold the guest for more than about 6 s', async () => {
  const { ctx, t } = mk({ frameDelayMs: null });
  const t0 = t.now;
  await ctx.ensure();
  assert.ok(t.now - t0 <= 6200, 'waited ' + (t.now - t0) + ' ms');
  assert.equal(ctx.fresh(), false, 'and there is still no stand-in picture to use');
});

// ---- the shot path and both retake loops use them ----
await test('captureShot only takes a recent live picture as the stand-in photo', async () => {
  const cap = grab(src, 'async function captureShot(index, camFile)');
  assert.match(cap, /if \(usbLiveFrameFresh\(\)\) standIn = grabFrameCanvas\(\);/);
  assert.ok(!/try \{ standIn = grabFrameCanvas\(\); \} catch/.test(cap), 'no unconditional grab left');
});
await test('startSession brings live pictures back while Get ready shows, and retakes a photo that did not come through', async () => {
  const ss = grab(src, 'async function startSession(skipReady, opts)');
  assert.match(ss, /if \(usbFramesPaused\(\)\) \{ try \{ usbFreshLive\(\)\.catch/);
  assert.match(ss, /if \(!shotCanvases\[i\] && \(sess\.missed = \(sess\.missed \|\| 0\) \+ 1\) <= 2\) \{/);
});
await test('the review retake loop takes a photo again when it did not come through', async () => {
  assert.match(grab(src, 'async function reviewPhase()'), /await retakeShot\(pick\);/);
  const rp = grab(src, 'async function retakeShot(pick)');
  assert.match(rp, /for \(let again = 0; again < 2 && !sess\.cancelled && !shotCanvases\[pick\]; again\+\+\)/);
});
await test('the built booth page has the fix', async () => {
  for (const s of ['function usbFreshLive()', 'function usbLiveFrameFresh()', 'if (usbLiveFrameFresh()) standIn = grabFrameCanvas();']) {
    assert.ok(built.includes(s), 'protected/booth.html is missing: ' + s + ' (run npm run build)');
  }
});

if (bad) { console.error('\n' + bad + ' check(s) failed'); process.exit(1); }
console.log('\nOK');
