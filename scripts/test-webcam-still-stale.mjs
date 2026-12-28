// Website booth (2026-12-19): a webcam's full-size photo ("Full camera resolution") came back as the previous session's last photo
// and became photo 1 of the next session. Dec 10 fixed this for the Android tablet only; webcamMaxShot had no check.
// Checks the web path now: waits for a fresh frame, signs the live frame, drops a repeated or different-scene still.
// Run: node scripts/test-webcam-still-stale.mjs   (exit 1 on a problem)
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
  if (at < 0) throw new Error('not found: ' + header);
  let i = text.indexOf('{', at), depth = 0;
  for (; i < text.length; i++) {
    if (text[i] === '{') depth++;
    else if (text[i] === '}' && --depth === 0) return text.slice(at, i + 1);
  }
  throw new Error('unbalanced: ' + header);
}

// Repeat detector, run for real on Blobs.
const ctx = { Uint8Array, Math, String, Blob };
vm.runInNewContext('var pbStillSigs = [];\n' + grab(src, 'async function pbStillIsRepeat(blob)') + '\nthis.rep = pbStillIsRepeat;', ctx);
const mk = (seed, n = 5000) => new Blob([Uint8Array.from({ length: n }, (_, i) => (i * seed + (i >> 3)) & 255)]);
const a = mk(7), b = mk(13);
assert.equal(await ctx.rep(a), false, 'first photo is new');
assert.equal(await ctx.rep(b), false, 'a different photo is new');
assert.equal(await ctx.rep(mk(13)), true, 'the same photo again is an old one from the buffer');
assert.equal(await ctx.rep(a), true, 'an earlier photo (not just the last one) given again is also old');
assert.equal(await ctx.rep(mk(29)), false, 'a new photo is new');
console.log('ok   repeated photo is detected');

// Previous-session clash and epoch, run for real.
const ctx2 = {};
const MINv = Number(/const SHOT_SCENE_MIN = ([\d.]+);/.exec(src)[1]);
vm.runInNewContext(
  'var pbShotEpoch = 0, pbSessLastSig = null, pbPrevSessSig = null;\n' +
  grab(src, 'function shotSceneMatch(a, b)') + '\n' + grab(src, 'function pbBeginShotEpoch()') + '\n' + grab(src, 'function pbStillClashesPrevSession(stillSig, liveSig)') +
  '\nthis.begin = pbBeginShotEpoch; this.clash = pbStillClashesPrevSession; this.setLast = (v) => { pbSessLastSig = v; }; this.get = () => ({ e: pbShotEpoch, prev: pbPrevSessSig });', ctx2);
const W = 32, H = 18;
const pic = (fn) => { const g = new Float32Array(W * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) g[y * W + x] = fn(x, y); return { w: W, h: H, g }; };
const prevGroup = pic((x, y) => (((x - 8) ** 2 + (y - 9) ** 2 < 30 || ((x - 22) ** 2 + (y - 8) ** 2 < 30)) ? 220 - 3 * y : 90 + 30 * Math.sin(x * 0.9)));
const loneGuest = pic((x, y) => (((x - 16) ** 2 + (y - 10) ** 2 < 20) ? 40 + 5 * y : 90 + 30 * Math.sin(x * 0.9)));
assert.equal(ctx2.get().e, 0);
ctx2.setLast(prevGroup); ctx2.begin();           // session 1 ends with the group; session 2 starts
assert.equal(ctx2.get().e, 1, 'a new session gets a new epoch');
assert.ok(ctx2.get().prev === prevGroup, 'the previous session\'s last photo is remembered');
assert.equal(ctx2.clash(prevGroup, loneGuest), true, 'a still that is the previous group while the live frame shows a lone guest is refused');
assert.equal(ctx2.clash(loneGuest, loneGuest), false, 'a still of the same lone guest is accepted');
assert.equal(ctx2.clash(null, loneGuest), false);
ctx2.setLast(loneGuest); ctx2.begin();
assert.equal(ctx2.get().e, 2);
assert.ok(ctx2.get().prev === loneGuest, 'only the last session counts');
console.log('ok   previous-session photo is refused, new epoch per session');

// Wiring.
const cap = grab(src, 'async function captureShot(index, camFile)');
assert.match(cap, /await webcamFreshFrame\(\d+\);[\s\S]*const live = grabFrameCanvas\(\);/, 'wait for a fresh frame before grabbing');
assert.ok(cap.includes('tabletStillEligible() || maxViaStill) liveSig = shotSceneSig(live'), 'sign the live frame for the max-photo path');
assert.match(cap, /if \(maxViaStill\) return webcamMaxShot\(index, liveSig\);/, 'pass the signature on');
const max = grab(src, 'async function webcamMaxShot(index, liveSig)');
assert.match(max, /pbStillIsRepeat\(blob\)[\s\S]*shotSceneSig\(bmp[\s\S]*shotSceneMatch\(liveSig, stillSig\)[\s\S]*SHOT_SCENE_MIN[\s\S]*return;/, 'drop a repeated or different-scene photo');
assert.ok(max.indexOf('shotSceneMatch') < max.indexOf('shotCanvases[index] = c'), 'check must run before the photo replaces the frame');
assert.match(grab(src, 'async function tabletStillUpgrade(index, inst, shots, liveSig)'), /pbStillIsRepeat\(blob\)/);
assert.match(grab(src, 'function finalizeShotCanvas(c, index, epoch)'), /epoch !== undefined && epoch !== pbShotEpoch[\s\S]*return false;/, 'a photo from an earlier session is refused');
assert.match(grab(src, 'async function startSession(skipReady, opts)'), /sess = \{ cancelled: false[\s\S]*pbBeginShotEpoch\(\);/, 'each session starts a new epoch');
assert.match(cap, /const epoch = pbShotEpoch;[\s\S]*finalizeShotCanvas\(live, index, epoch\)[\s\S]*pbSessLastSig = liveSig/, 'captureShot uses the epoch and remembers the last photo');
assert.match(max, /epoch !== pbShotEpoch[\s\S]*pbStillClashesPrevSession\(stillSig, liveSig\)/, 'the max photo is refused after a session change or when it is the previous photo');
assert.ok(built.includes('async function pbStillIsRepeat(blob)') && built.includes('function webcamFreshFrame('), 'protected/booth.html not rebuilt (npm run build)');
console.log('OK webcam still stale guard');
