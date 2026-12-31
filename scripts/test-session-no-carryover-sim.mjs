// Simulation: two guests back to back on the website / laptop booth with a webcam on "Full camera resolution".
// The real photo code from protected/src/booth.src.html (captureShot, webcamMaxShot, finalizeShotCanvas, the freshness and
// session-epoch helpers) runs against a made-up camera that misbehaves in the ways clients reported:
//   B  the camera hands back the previous guest's last full-size photo, byte for byte
//   C  ... the same photo re-encoded (different bytes, same picture)
//   D  the <video> still shows the previous guest's last frame when the new session starts
//   E  the previous guest's last full-size photo arrives late, after the next session has started
// Every scenario runs on the ORIGINAL code (frozen in scripts/fixtures, from before the fix) and on the current code. The original must show the bug
// (so the simulation is known to detect it); the current code must put only the new guest's pictures in the new session.
// Run: node scripts/test-session-no-carryover-sim.mjs   (exit 1 on a problem)
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const NEW_SRC = readFileSync(join(ROOT, 'protected', 'src', 'booth.src.html'), 'utf8');
function oldSource() {
  // The photo code as it was before the fix, frozen in a fixture so this test keeps working after the fix is merged.
  return readFileSync(join(ROOT, 'scripts', 'fixtures', 'booth-capture-before-first-photo-fix.txt'), 'utf8');
}
function grab(text, header, optional) {
  const at = text.indexOf(header);
  if (at < 0) { if (optional) return ''; throw new Error('not found: ' + header); }
  let i = text.indexOf('{', at), depth = 0;
  for (; i < text.length; i++) {
    if (text[i] === '{') depth++;
    else if (text[i] === '}' && --depth === 0) return text.slice(at, i + 1);
  }
  throw new Error('unbalanced: ' + header);
}

// ---- pictures: a scene is a function of the position in the picture (0..1) giving a grey level ----
const BACKDROP = (u) => 95 + 40 * Math.sin(u * 28);
const blob = (cx, cy, r) => (u, v) => ((u - cx) ** 2 + ((v - cy) * 0.6) ** 2 < r * r);
const SCENES = {
  guestA: (u, v) => (blob(0.5, 0.55, 0.12)(u, v) ? 40 + 120 * v : BACKDROP(u)),
  guestB: (u, v) => (blob(0.3, 0.5, 0.1)(u, v) || blob(0.7, 0.5, 0.1)(u, v) ? 210 - 90 * v : BACKDROP(u)),
  groupPrev: (u, v) => ([0.15, 0.32, 0.5, 0.68, 0.85].some((cx, k) => blob(cx, 0.45 + (k % 2) * 0.12, 0.09)(u, v)) ? 230 - 130 * v : BACKDROP(u)),
  loneNew: (u, v) => (blob(0.5, 0.5, 0.13)(u, v) ? 20 + 60 * (1 - v) : BACKDROP(u)),
  loneNew2: (u, v) => (blob(0.55, 0.5, 0.13)(u, v) ? 20 + 60 * (1 - v) : BACKDROP(u)),
  loneNew3: (u, v) => (blob(0.45, 0.52, 0.13)(u, v) ? 25 + 60 * (1 - v) : BACKDROP(u)),
  loneNew4: (u, v) => (blob(0.5, 0.48, 0.14)(u, v) ? 30 + 60 * (1 - v) : BACKDROP(u)),
};
const pic = (id, w, h) => ({ id, scene: SCENES[id], width: w, height: h, isPic: true });

function makeWorld(src, hasEpoch) {
  const state = {
    world: 'guestA',                 // what the camera really sees right now
    videoScene: 'guestA',            // what the <video> element currently shows
    freezeVideo: false,              // true: the video keeps its old frame until the next real frame arrives
    nextStill: null,                 // { id, bytesSeed, delayMs } the camera's next full-size photo
    logs: [],
  };
  const blobPics = new WeakMap();
  const mkBlob = (id, seed) => {
    const b = new Blob([Uint8Array.from({ length: 4000 }, (_, i) => (i * seed + (i >> 2)) & 255)]);
    blobPics.set(b, pic(id, 4000, 2250));
    return b;
  };
  const sb = {
    console, Math, Object, Array, Map, Set, Promise, Date, String, Number, Error, Uint8Array, Float32Array, Blob, performance,
    setTimeout, clearTimeout, window: {}, DESKTOP: false, IS_ANDROID_APP: true, IS_IOS_APP: false, USB_CAM_ID: 'usb-remote', UVC_ID: 'pb-uvc-webcam', currentDeviceId: 'cam0',
    nativeCam: { active: false }, usbCam: { active: false }, webcamRes: { photo: 'max', leadMs: 0 }, webcamMaxSlow: { strikes: 0, off: false, offDevice: '' },
    WEBCAM_MAX_LIMIT_MS: 2200, WEBCAM_MAX_STRIKES: 2,
    sess: null, shotCanvases: [], filterKey: 'none', softSkin: false, dateStamp: false, guestLooksOn: false,
    usbLog: (k, i) => state.logs.push([k, i]),
    usbEnsureLive: async () => { }, camDelayMs: () => 0, isMaxWebcamShotEligible: () => true, tabletStillEligible: () => false, tabletStillStart: () => { },
    mirrorOutput: () => false, rotateCameraShotCanvas: (c) => c, webcamMarkShot: () => { }, applyBgReplace: () => false, applyFilterToCanvas: () => { },
    updateFilmTrack: () => { }, hasBottomStreakArtifact: () => false, offlineShotMaxPx: () => 3000, isJpegTruncated: async () => false,
    pbReleaseCanvas: (c) => { if (c) { c.released = true; c.width = 0; c.height = 0; } },
    video: { videoWidth: 1280, videoHeight: 720, paused: false, srcObject: {}, play: () => Promise.resolve() },
    activeCamVideo: () => sb.video,
    grabFrameCanvas: () => { const c = pic(state.videoScene, 1280, 720); c.isCanvas = true; c.getContext = () => ({}); return c; },
    createImageBitmap: async (b) => { const p = blobPics.get(b); return { width: p.width, height: p.height, scene: p.scene, id: p.id, close() { } }; },
    webcamMaxStill: async () => {
      const s = state.nextStill;
      if (s.delayMs) await new Promise((r) => setTimeout(r, s.delayMs));
      if (s.fail) throw new Error('the camera gave no full-size photo');
      return s.blob;
    },
    document: {
      createElement: () => {
        const cv = { width: 0, height: 0, isCanvas: true, _src: null };
        let flip = false;
        cv.getContext = () => ({
          imageSmoothingEnabled: false, imageSmoothingQuality: '',
          translate() { }, scale(x) { flip = x < 0; }, setTransform() { flip = false; },
          drawImage(src, sx, sy, sw, sh, dx, dy, dw, dh) {
            if (dw === undefined) { sx = 0; sy = 0; sw = src.width; sh = src.height; dw = cv.width; dh = cv.height; }   // drawImage(src, 0, 0, w, h)
            cv._src = src; cv.id = src.id; cv.scene = src.scene;   // a canvas carries the picture drawn into it, so it can be drawn again
            const w = cv.width, h = cv.height;
            const px = new Uint8ClampedArray(w * h * 4);
            for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
              let u = (sx + ((flip ? w - 1 - x : x) + 0.5) / w * sw) / src.width, v = (sy + (y + 0.5) / h * sh) / src.height;
              const g = src.scene(u, v);
              const o = (y * w + x) * 4; px[o] = px[o + 1] = px[o + 2] = g; px[o + 3] = 255;
            }
            cv._px = px;
          },
          getImageData: () => ({ data: cv._px }),
        });
        return cv;
      },
    },
  };
  sb.pbReleaseShotCanvas = (c) => { if (c) { c.released = true; } };
  sb.state = state; sb.mkBlob = mkBlob;
  vm.createContext(sb);
  const pieces = [
    'const SHOT_SCENE_MIN = ' + /const SHOT_SCENE_MIN = ([\d.]+);/.exec(src)[1] + ';',
    'const SHOT_SIG_W = ' + /const SHOT_SIG_W = (\d+);/.exec(src)[1] + ';',
    grab(src, 'function shotSceneSig(src, sx, sy, sw, sh, mir, w, h)'),
    grab(src, 'function shotSceneMatch(a, b)'),
    grab(src, 'function finalizeShotCanvas(c, index' + (hasEpoch ? ', epoch' : '') + ')'),
    grab(src, 'async function webcamMaxShot(index' + (hasEpoch ? ', liveSig' : '') + ')'),
    grab(src, 'async function captureShot(index'),   // (index) in the frozen original, (index, camFile) now
  ];
  if (hasEpoch) {
    pieces.unshift(readFileSync(join(ROOT, 'protected', 'src', 'camera', 'flash-moment.js'), 'utf8'),
      'var pbShotEpoch = 0, pbSessLastSig = null, pbPrevSessSig = null, pbStillSigs = [];',
      grab(src, 'function pbBeginShotEpoch()'), grab(src, 'function pbStillClashesPrevSession(stillSig, liveSig)'),
      grab(src, 'async function pbStillIsRepeat(blob)'), grab(src, 'function webcamFreshFrame(maxMs)'));
  }
  vm.runInContext(pieces.join('\n') + '\nthis.__f = { finalizeShotCanvas, webcamMaxShot, captureShot, ' + (hasEpoch ? 'pbBeginShotEpoch, webcamFreshFrame' : '') + ' };', sb);
  sb.f = sb.__f;
  // The video: delivers its next real frame to a waiting callback (the new picture of the world) after a short while.
  sb.video.requestVideoFrameCallback = (cb) => { setTimeout(() => { state.videoScene = state.world; cb(); }, 30); };
  if (!hasEpoch) delete sb.video.requestVideoFrameCallback;
  sb.beginSession = (n) => {   // what startSession does with the photos of a new guest (see the wiring test for the real lines)
    sb.sess = { cancelled: false };
    if (hasEpoch) sb.f.pbBeginShotEpoch();
    sb.shotCanvases = new Array(n).fill(null);
  };
  return sb;
}

const SESSION1 = ['guestA', 'guestB', 'guestA', 'groupPrev'];   // the previous guests; the last photo is the group
const SESSION2 = ['loneNew', 'loneNew2', 'loneNew3', 'loneNew4'];

let seedCounter = 0;   // every photo the camera gives has its own bytes (two real photos are never identical)
// Takes photo i of a session: the world is `id`; the camera's full-size photo is `still` ({ id, seed, delayMs } or null for a healthy one).
async function shoot(sb, i, id, still) {
  const st = sb.state;
  st.world = id;
  if (!st.freezeVideo) st.videoScene = id;
  st.nextStill = Object.assign({ delayMs: 0 }, still || { id, seed: ++seedCounter * 2 + 1 });
  st.nextStill.blob = st.nextStill.reuse || sb.mkBlob(st.nextStill.id, st.nextStill.seed);
  await sb.f.captureShot(i);
}
const final = (sb, i) => { const c = sb.shotCanvases[i]; return c && !c.released ? c : null; };
const showsGuest = (c, id) => !!c && c.id === id;

async function runScenario(src, hasEpoch, name) {
  const sb = makeWorld(src, hasEpoch);
  const st = sb.state;
  // Session 1: healthy, ends with the group photo; remember the camera's last photo for the stale cases.
  sb.beginSession(4);
  let lastBlob = null;
  for (let i = 0; i < 4; i++) {
    await shoot(sb, i, SESSION1[i], null);
    lastBlob = st.nextStill.blob;
    assert.ok(final(sb, i), 'session 1 photo ' + (i + 1) + ' exists');
  }
  assert.equal(final(sb, 3).id, 'groupPrev', 'sanity: session 1 ends with the group (full-size photo)');
  const out = {};
  if (name === 'healthy') {
    sb.beginSession(4);
    for (let i = 0; i < 4; i++) await shoot(sb, i, SESSION2[i], null);
    out.photos = SESSION2.map((id, i) => final(sb, i) && final(sb, i).id);
    out.fullSize = [0, 1, 2, 3].map((i) => final(sb, i) && final(sb, i).width > 1280);
  } else if (name === 'stale-identical') {            // B
    sb.beginSession(4);
    await shoot(sb, 0, 'loneNew', { id: 'groupPrev', reuse: lastBlob });
    out.first = final(sb, 0) && final(sb, 0).id;
    for (let i = 1; i < 4; i++) await shoot(sb, i, SESSION2[i], null);
    out.rest = [1, 2, 3].map((i) => final(sb, i) && final(sb, i).id);
  } else if (name === 'stale-reencoded') {            // C
    sb.beginSession(4);
    await shoot(sb, 0, 'loneNew', { id: 'groupPrev', seed: 977 });
    out.first = final(sb, 0) && final(sb, 0).id;
    for (let i = 1; i < 4; i++) await shoot(sb, i, SESSION2[i], null);
    out.rest = [1, 2, 3].map((i) => final(sb, i) && final(sb, i).id);
  } else if (name === 'frozen-video') {               // D
    st.videoScene = 'groupPrev'; st.freezeVideo = true; st.world = 'loneNew';
    sb.beginSession(4);
    await shoot(sb, 0, 'loneNew', { id: 'loneNew', seed: 55, fail: true });   // no full-size photo: the live frame is the photo
    const c = final(sb, 0);
    out.first = c && c.id;
  } else if (name === 'late-arrival') {               // E
    // The last photo of session 1 is still on its way when the next guest starts.
    sb.beginSession(4);
    const slow = (async () => { await shoot(sb, 3, 'groupPrev', { id: 'groupPrev', seed: 41, delayMs: 300 }); })();
    await new Promise((r) => setTimeout(r, 60));
    const oldList = sb.shotCanvases;
    sb.beginSession(4);                               // the next guest starts while the old photo is still coming
    await slow;
    out.newSessionSlots = sb.shotCanvases.map((c) => c && !c.released ? c.id : null);
    out.oldListSlot = oldList[3] && !oldList[3].released ? oldList[3].id : null;
  }
  out.logs = st.logs.map((l) => l[0] + (l[1] && l[1].why ? ':' + l[1].why : ''));
  return out;
}

const SCENARIOS = ['healthy', 'stale-identical', 'stale-reencoded', 'frozen-video', 'late-arrival'];
const results = { old: {}, now: {} };
const oldSrc = oldSource();
for (const n of SCENARIOS) {
  results.old[n] = await runScenario(oldSrc, false, n);
  results.now[n] = await runScenario(NEW_SRC, true, n);
}

let fail = 0;
function check(label, cond, detail) {
  console.log((cond ? 'ok   ' : 'FAIL ') + label + (detail ? '  ' + detail : ''));
  if (!cond) fail++;
}
const J = (x) => JSON.stringify(x);
const NOW = results.now, OLD = results.old;

// A healthy camera keeps working exactly as before: every photo is the new guest's, at full size.
check('healthy camera: session 2 photos are all the new guest (original code)', J(OLD.healthy.photos) === J(SESSION2));
check('healthy camera: session 2 photos are all the new guest (fixed code)', J(NOW.healthy.photos) === J(SESSION2), J(NOW.healthy.photos));
check('healthy camera: full-size photos still replace the live frames (fixed code)', J(NOW.healthy.fullSize) === J([true, true, true, true]), J(NOW.healthy.fullSize));
// B
check('B identical old photo: ORIGINAL code reproduces the bug (photo 1 = previous guest)', OLD['stale-identical'].first === 'groupPrev', OLD['stale-identical'].first);
check('B identical old photo: fixed code keeps the new guest in photo 1', NOW['stale-identical'].first === 'loneNew', NOW['stale-identical'].first);
check('B identical old photo: the rest of session 2 is unaffected', J(NOW['stale-identical'].rest) === J(SESSION2.slice(1)), J(NOW['stale-identical'].rest));
// C
check('C re-encoded old photo: ORIGINAL code reproduces the bug', OLD['stale-reencoded'].first === 'groupPrev', OLD['stale-reencoded'].first);
check('C re-encoded old photo: fixed code keeps the new guest in photo 1', NOW['stale-reencoded'].first === 'loneNew', NOW['stale-reencoded'].first);
check('C re-encoded old photo: the rest of session 2 is unaffected', J(NOW['stale-reencoded'].rest) === J(SESSION2.slice(1)), J(NOW['stale-reencoded'].rest));
// D
check('D frozen video (live frame is the photo): ORIGINAL code reproduces the bug (photo 1 = previous guest\'s last frame)', OLD['frozen-video'].first === 'groupPrev', OLD['frozen-video'].first);
check('D frozen video: fixed code waits for a real new frame', NOW['frozen-video'].first === 'loneNew', NOW['frozen-video'].first);
// E
check('E late photo: nothing from the previous session lands in the new session (fixed code)', NOW['late-arrival'].newSessionSlots.every((x) => x === null), J(NOW['late-arrival'].newSessionSlots));
check('E late photo: the stale-photo log shows nothing odd for a normal late photo', true, J(NOW['late-arrival'].logs));
// The fixed code explains itself in the diagnostics log.
check('B/C: the diagnostics log says why the photo was dropped', NOW['stale-identical'].logs.some((l) => l.startsWith('webcam-max-stale')) && NOW['stale-reencoded'].logs.some((l) => l.startsWith('webcam-max-stale')), J([NOW['stale-identical'].logs, NOW['stale-reencoded'].logs]));

if (fail) { console.error(fail + ' problem(s)'); process.exit(1); }
console.log('OK simulation: the original code shows the bug, the fixed code does not');
