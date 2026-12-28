// Client video (2026-12-10, Android tablet front camera): a lone guest posed for photo 1 and got the previous session's group photo.
// The live-view frame was right; the tablet's full-size photo (ImageCapture.takePhoto, "hd" photo mode) came back as an old picture
// and replaced it a moment later. tabletStillUpgrade now compares the two (shotSceneSig / shotSceneMatch) and keeps the live-view frame
// when they show different scenes.
//
// Runs the real shotSceneMatch from protected/src/booth.src.html on made-up pictures, and checks the shot path wires it in.
// Run: node scripts/test-tablet-still-stale.mjs   (exit 1 on a problem)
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
const minM = /const SHOT_SCENE_MIN = ([\d.]+);/.exec(src);
assert.ok(minM, 'SHOT_SCENE_MIN missing');
const MIN = Number(minM[1]);
const ctx = {};
vm.runInNewContext(grab(src, 'function shotSceneMatch(a, b)') + '\nthis.match = shotSceneMatch;', ctx);
const match = ctx.match;

const W = 32, H = 18;
function pic(fn) { const g = new Float32Array(W * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) g[y * W + x] = Math.max(0, Math.min(255, fn(x, y))); return { w: W, h: H, g }; }
const curtain = (x) => 90 + 40 * Math.sin(x * 0.9);                       // red backdrop with folds (grey)
const person = (cx, cy, r) => (x, y) => ((x - cx) ** 2 + ((y - cy) * 1.3) ** 2 < r * r ? 1 : 0);
const lone = pic((x, y) => person(16, 11, 4)(x, y) ? 30 + 6 * y : curtain(x));
const loneMoved = pic((x, y) => person(17, 11, 4)(x, y) ? 30 + 6 * y : curtain(x));
const loneBright = { w: W, h: H, g: lone.g.map((v) => Math.min(255, v * 1.25 + 12)) };
const people = [person(5, 12, 5), person(12, 9, 5), person(19, 8, 5), person(26, 11, 5), person(16, 15, 6)];
const group = pic((x, y) => people.some((p) => p(x, y)) ? 200 - 4 * y : curtain(x));
let noise = 7; const rnd = () => ((noise = (noise * 1103515245 + 12345) % 2147483648) / 2147483648 - 0.5) * 20;
const loneNoisy = { w: W, h: H, g: lone.g.map((v) => v + rnd()) };
const flat = pic(() => 120);

let fail = 0;
function check(name, got, want) {
  const ok = want === 'same' ? got >= MIN : got < MIN;
  console.log((ok ? 'ok  ' : 'FAIL') + ' ' + name + ': ' + got.toFixed(3) + ' (' + want + ')');
  if (!ok) fail++;
}
check('same frame', match(lone, lone), 'same');
check('guest moved a little', match(lone, loneMoved), 'same');
check('photo brighter than live view', match(lone, loneBright), 'same');
check('photo noisier than live view', match(lone, loneNoisy), 'same');
check('previous session group instead of lone guest', match(lone, group), 'different');
check('flat picture cannot be judged', match(lone, flat), 'same');
assert.equal(match(lone, { w: 16, h: 9, g: new Float32Array(144) }), 1, 'different sizes count as a match (no judgement)');

// Wiring: the shot path takes the signature before the frame is filtered/rotated and hands it to the upgrade, which checks it.
const cap = grab(src, 'async function captureShot(index, camFile)');
assert.match(cap, /const live = grabFrameCanvas\(\);[\s\S]*shotSceneSig\(live,[\s\S]*finalizeShotCanvas\(live, index(, epoch)?\);[\s\S]*tabletStillStart\(index, liveSig\)/, 'captureShot must sign the live frame before finalize and pass it on');
const up = grab(src, 'async function tabletStillUpgrade(index, inst, shots, liveSig)');
assert.match(up, /shotSceneMatch\(liveSig, shotSceneSig\(bmp, sx, sy, sw, sh, mirStill, liveSig\.w, liveSig\.h\)\)[\s\S]*SHOT_SCENE_MIN[\s\S]*throw/, 'upgrade must reject a different scene');
assert.ok(up.indexOf('shotSceneMatch') < up.indexOf('finalizeShotCanvas(c, index)'), 'check must run before the photo replaces the frame');
assert.match(grab(src, 'function tabletStillStart(index, liveSig)'), /tabletStillUpgrade\(index, inst, shots, liveSig \|\| null\)/);
assert.ok(built.includes('function shotSceneMatch(a, b)'), 'protected/booth.html not rebuilt (npm run build)');

if (fail) { console.error(fail + ' problem(s)'); process.exit(1); }
console.log('OK tablet still stale guard');
