// Full-screen booth (mirror kiosk, laptop touchscreen, tablet), live view while shooting:
//  1. The countdown is big and at the top. It sits in the free band above the live view when there is one, otherwise it overlays the top
//     of the picture (at most 26% of the height). It never moves or shrinks the live view. Runs the real cdTopPlan().
//  2. The live view fills the whole window edge to edge when the camera's shape is close to the window's (like the welcome screen), and
//     keeps the camera's own shape when it is not. Runs the real fullViewPlan().
//   node scripts/test-countdown-top.mjs      exit 1 on a problem
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let bad = 0;
const ok = (m) => console.log('PASS: ' + m);
const fail = (m) => { bad++; console.error('FAIL: ' + m); };

const srcText = fs.readFileSync(path.join(root, 'protected/src/booth.src.html'), 'utf8');
function grab(startMark, endMark, name) {
  const a = srcText.indexOf(startMark), b = srcText.indexOf(endMark);
  if (a < 0 || b < 0 || b < a) { console.error('FAIL: could not find ' + name + ' in booth.src.html'); process.exit(1); }
  return new Function(srcText.slice(a, b) + '\nreturn ' + name + ';')();
}
const cdTopPlan = grab('function cdTopPlan(', '// ---- end cdTopPlan ----', 'cdTopPlan');
const fullViewPlan = grab('function fullViewPlan(', '// ---- end fullViewPlan ----', 'fullViewPlan');

// Free band above a live view of shape `sa` centred in a vw x vh screen.
const bandAbove = (vw, vh, sa) => Math.max(0, (vh - Math.min(vw, vh * sa) / sa) / 2);

// ---------- 1. countdown ----------
// The mirror booth from the video: a 1080 x 1920 portrait screen, live view in a wide box.
{
  const sq = cdTopPlan(1080, 1920, 1, 1, 0);
  if (sq.d >= 250 && sq.over === 0) ok('portrait 1080x1920, square live view: ring ' + sq.d + ' px (was 84), above the picture');
  else fail('square live view on 1080x1920 should give a big ring above the picture: ' + JSON.stringify(sq));
  const wide = cdTopPlan(1080, 1920, 2.4, 1, 0);
  if (wide.d >= 250 && wide.over === 0) ok('wide strip box: big ring, above the picture');
  else fail('wide box should give a big ring above the picture: ' + JSON.stringify(wide));
}

// When the live view fills the screen there is no band: the countdown overlays the top of the picture, but only a limited amount.
{
  const full = cdTopPlan(1080, 1920, 1080 / 1920, 1, 0);
  if (full.over > 0 && full.bottom <= 1920 * 0.26 + 1) ok('live view fills the screen: countdown overlays the top ' + full.bottom + ' px (max 26% = ' + Math.round(1920 * 0.26) + ')');
  else fail('full-screen live view: countdown should overlay at most 26% of the height: ' + JSON.stringify(full));
  const lap = cdTopPlan(1500, 992, 1500 / 992, 1, 0);
  if (lap.d >= 110 && lap.d <= 260 && lap.over > 0) ok('laptop window 1500x992, live view fills it: ring ' + lap.d + ' px over the top of the picture');
  else fail('laptop full-screen live view should still give a readable ring: ' + JSON.stringify(lap));
}

// The countdown never moves the live view: cdTopPlan has no reserve, and the page has no CSS that shrinks the stage for it.
{
  const p = cdTopPlan(1080, 1920, 0.5625, 1, 0);
  if ('reserve' in p) fail('cdTopPlan still returns a reserve (it must not move the live view)');
  else ok('cdTopPlan does not move or shrink the live view');
  if (/--cd-reserve/.test(srcText)) fail('booth.src.html still mentions --cd-reserve (a rule that shrinks the live view for the countdown)');
  else ok('no CSS shrinks the live view for the countdown');
}

// Sweep: whatever the screen, box shape and Countdown size, the ring is at least 64 px, clear of the notch, and reaches into the picture
// by no more than the limit (26% of the height, unless even the smallest ring needs more on a small screen / large Countdown size).
{
  let n = 0, worstOver = 0;
  const screens = [[1080, 1920], [768, 1024], [820, 1180], [390, 844], [360, 640], [1920, 1080], [1366, 768], [1280, 800], [2160, 3840], [1024, 768], [1500, 992]];
  const boxes = [0.3, 0.45, 0.5625, 0.66, 0.8, 1, 1.2, 1.5, 1.78, 2, 2.4, 3.5];
  const scales = [0.8, 1, 1.2, 1.45];
  for (const [vw, vh] of screens) for (const sa of boxes) for (const sc of scales) {
    const safe = vw < 500 ? 47 : 0;
    const p = cdTopPlan(vw, vh, sa, sc, safe);
    const chrome = 20 * sc + 2;
    const g = bandAbove(vw, vh, sa);
    n++;
    if (p.d < 64) fail('ring below the 64 px minimum: ' + vw + 'x' + vh + ' box ' + sa + ' x' + sc);
    if (p.top < 16 || p.top < safe) fail('countdown too close to the top / notch: ' + vw + 'x' + vh);
    const floorNeed = p.top + 64 + chrome + 12;
    if (p.bottom > Math.max(g, vh * 0.26, floorNeed) + 1) fail('countdown reaches too far down: ' + vw + 'x' + vh + ' box ' + sa + ' x' + sc + ' bottom ' + p.bottom + ' band ' + Math.round(g));
    // When there is a free band big enough for the smallest ring, the countdown stays inside it (does not cover the picture).
    if (g >= floorNeed && p.bottom > g + 1) fail('countdown covers the picture although there is a free band: ' + vw + 'x' + vh + ' box ' + sa + ' x' + sc);
    worstOver = Math.max(worstOver, p.over / vh);
  }
  if (!bad) ok(n + ' screen / box / size combinations: ring >= 64 px, stays in the free band when there is one, otherwise reaches at most 26% down (small screens or a large Countdown size can need up to ' + Math.round(worstOver * 100) + '% for the smallest ring)');
}

// ---------- 2. live view fills the window ----------
// The user's report: the Get ready / shooting live view sat in a small box with black bars; it should fill the window like the welcome card.
{
  const near = (a, b, e = 0.01) => Math.abs(a - b) <= e;
  // 16:9 webcam in a 1.6 window (16:10 laptop full screen), 2:3 portrait photo box: fills the window.
  const a = fullViewPlan(16 / 9, 1.6, 2 / 3);
  if (a.cover && near(a.sa, 1.6)) ok('16:9 webcam on a 16:10 window: live view fills the window (stage shape ' + a.sa.toFixed(3) + ')');
  else fail('16:9 webcam on a 16:10 window should fill the window: ' + JSON.stringify(a));
  // The photo area highlight must be inside the stage and centred.
  if (a.guide.l >= 0 && a.guide.t >= 0 && a.guide.l + a.guide.w <= 100.001 && a.guide.t + a.guide.h <= 100.001 && near(a.guide.l + a.guide.w / 2, 50, 0.05)) ok('photo area highlight sits inside the window, centred');
  else fail('photo area highlight is outside the window: ' + JSON.stringify(a.guide));
  // Same camera, window of exactly the same shape: fills, whole picture, highlight covers the 2:3 centre.
  const b = fullViewPlan(16 / 9, 16 / 9, 2 / 3);
  if (b.cover && near(b.guide.h, 100) && near(b.guide.w, (2 / 3) / (16 / 9) * 100)) ok('same-shape window: highlight is the centred 2:3 part of the picture');
  else fail('same-shape window highlight wrong: ' + JSON.stringify(b));
  // The mirror booth: 3:2 camera on a 1080x1920 portrait screen (ratio 2.7): keeps the camera's own shape (whole picture at full width).
  const c = fullViewPlan(1.5, 1080 / 1920, 1);
  if (!c.cover && near(c.sa, 1.5)) ok('portrait 1080x1920 with a landscape camera: keeps the camera shape (no crop to a thin slice)');
  else fail('portrait kiosk should keep the camera shape: ' + JSON.stringify(c));
  // Stage not the whole window (vpA 0, e.g. review or side film strip): exactly the old behaviour.
  const d = fullViewPlan(1.5, 0, 2 / 3);
  if (!d.cover && near(d.sa, 1.5) && near(d.guide.w, (2 / 3) / 1.5 * 100) && near(d.guide.h, 100) && near(d.guide.l, (100 - d.guide.w) / 2)) ok('vpA 0: camera shape and the same highlight as before');
  else fail('vpA 0 should behave as before: ' + JSON.stringify(d));
  // A 4:3 camera on a 16:10 window with a tall 2:3 box would hide ~17% of the photo area from the guest: keep the camera shape instead.
  const e = fullViewPlan(4 / 3, 1.6, 2 / 3);
  if (!e.cover && near(e.sa, 4 / 3)) ok('crop would hide too much of the photo area: keeps the camera shape');
  else fail('should keep the camera shape when the crop hides the photo area: ' + JSON.stringify(e));
  // Rotated camera (9:16 picture) on a portrait window: fills it.
  const f = fullViewPlan(9 / 16, 0.6, 0.8);
  if (f.cover) ok('rotated 9:16 camera on a portrait window: fills the window');
  else fail('9:16 camera on a 0.6 portrait window should fill it: ' + JSON.stringify(f));
}

// ---------- 2b. Setup > Camera > "Live view size" (mirror booths, like dslrBooth) ----------
{
  const near = (a, b, e = 0.01) => Math.abs(a - b) <= e;
  // The mirror client: 3:2 camera, 1080x1920 portrait screen. Fit keeps the camera shape (small strip in the middle).
  const W = 1080 / 1920;
  const fit = fullViewPlan(1.5, W, 2 / 3, 'fit');
  if (!fit.cover && near(fit.sa, 1.5)) ok('Fit on the mirror: unchanged (camera shape)'); else fail('Fit changed: ' + JSON.stringify(fit));
  // Bigger, tall 2:3 photo box: the stage becomes 2:3 (the box's own shape): much taller, whole photo still in view.
  const pb = fullViewPlan(1.5, W, 2 / 3, 'photo');
  if (!pb.cover && near(pb.sa, 2 / 3) && near(pb.seen, 1) && near(pb.guide.w, 100) && near(pb.guide.h, 100)) ok('Bigger, 2:3 box on the mirror: live view grows to the photo box (' + (1.5 / pb.sa).toFixed(2) + 'x taller)');
  else fail('Bigger with a 2:3 box: ' + JSON.stringify(pb));
  // Bigger, very tall box (thinner than the screen): fills the screen, the photo box still entirely visible.
  const pt = fullViewPlan(1.5, W, 0.45, 'photo');
  if (pt.cover && near(pt.sa, W) && near(pt.seen, 1)) ok('Bigger, box thinner than the screen: fills the screen, whole photo in view'); else fail('Bigger thin box: ' + JSON.stringify(pt));
  // Bigger, wide 3:2 box: cannot grow, same as Fit.
  const pw = fullViewPlan(1.5, W, 1.5, 'photo');
  if (!pw.cover && near(pw.sa, 1.5)) ok('Bigger, wide box as wide as the camera: stays as Fit (would hide the photo)'); else fail('Bigger wide box: ' + JSON.stringify(pw));
  // Fill the screen: always the window shape.
  const fl = fullViewPlan(1.5, W, 1.5, 'fill');
  if (fl.cover && near(fl.sa, W)) ok('Fill the screen: window shape even with a wide box (seen ' + Math.round(fl.seen * 100) + '%)'); else fail('Fill: ' + JSON.stringify(fl));
  // Custom slider: 0 = the camera shape, 100 = the window shape, in between the stage grows steadily (never shrinks), and the
  // photo area seen only drops as the slider goes up.
  {
    const c0 = fullViewPlan(1.5, W, 2 / 3, 'custom', 0), c100 = fullViewPlan(1.5, W, 2 / 3, 'custom', 100);
    if (!c0.cover && near(c0.sa, 1.5) && c100.cover && near(c100.sa, W)) ok('slider ends: 0 = Fit (camera shape), 100 = Fill (screen shape)');
    else fail('slider ends wrong: ' + JSON.stringify([c0, c100]));
    let prevUsed = -1, prevSeen = 2, mono = true;
    for (let a = 0; a <= 100; a += 5) {
      const q = fullViewPlan(1.5, W, 1.5, 'custom', a);
      const used = Math.min(q.sa, W) / Math.max(q.sa, W);
      if (used < prevUsed - 1e-9 || q.seen > prevSeen + 1e-9) mono = false;
      prevUsed = used; prevSeen = q.seen;
    }
    if (mono) ok('slider: screen used only grows and photo seen only shrinks as it moves to Fill'); else fail('slider not monotonic');
    const bad = fullViewPlan(1.5, W, 2 / 3, 'custom', 'x');
    if (near(bad.sa, 1.5)) ok('slider: a bad saved value falls back to Fit'); else fail('bad amt: ' + JSON.stringify(bad));
  }
  // Not the whole window (vpA 0): every size behaves as before.
  for (const m of ['photo', 'fill', 'custom']) { const z = fullViewPlan(1.5, 0, 2 / 3, m, 70); if (z.cover || !near(z.sa, 1.5)) fail(m + ' with vpA 0 should keep the camera shape: ' + JSON.stringify(z)); }
  // Sweep: Bigger never hides any of the photo box and the stage stays between the window's and camera's shapes; Fill is always the window.
  const cams = [4 / 3, 3 / 2, 16 / 9, 3 / 4, 2 / 3, 9 / 16, 1];
  const wins = [1920 / 1080, 1280 / 800, 1080 / 1920, 768 / 1024, 390 / 844, 1.3];
  const boxes = [0.3, 0.45, 0.5625, 0.667, 0.8, 1, 1.2, 1.5, 1.78, 2.4, 3.5];
  let n = 0;
  for (const cam of cams) for (const win of wins) for (const box of boxes) {
    n++;
    const p = fullViewPlan(cam, win, box, 'photo'), f = fullViewPlan(cam, win, box, 'fill'), d = fullViewPlan(cam, win, box, 'fit');
    const lo = Math.min(cam, win) - 1e-9, hi = Math.max(cam, win) + 1e-9;
    if (!(p.sa >= lo && p.sa <= hi)) fail('Bigger stage outside window..camera shapes: ' + JSON.stringify([cam, win, box, p.sa]));
    if (Math.abs(p.seen - 1) > 1e-6) fail('Bigger hides part of the photo: ' + JSON.stringify([cam, win, box, p.seen]));
    if (!f.cover || Math.abs(f.sa - win) > 1e-9) fail('Fill is not the window shape: ' + JSON.stringify([cam, win, box]));
    for (const g of [p.guide, f.guide]) if (g.l < -0.001 || g.t < -0.001 || g.l + g.w > 100.001 || g.t + g.h > 100.001 || g.w <= 0 || g.h <= 0) fail('highlight outside the stage: ' + JSON.stringify([cam, win, box, g]));
  }
  if (!bad) ok(n + ' combinations: Bigger keeps the whole photo, Fill always fills the window');
}

// Sweep: whatever the camera, window and photo box, the plan is sane: a cover plan always keeps >= 85% of the photo area visible, never
// crops more than the window / camera shapes differ by (ratio <= 1.3), the highlight stays inside the stage and never leaves it empty.
{
  let n = 0, covers = 0;
  const cams = [4 / 3, 3 / 2, 16 / 9, 3 / 4, 2 / 3, 9 / 16, 1];
  const wins = [1500 / 992, 1920 / 1080, 1366 / 768, 1280 / 800, 1024 / 768, 1080 / 1920, 768 / 1024, 820 / 1180, 390 / 844, 1.6, 1.3];
  const boxes = [0.3, 0.45, 0.5625, 0.667, 0.8, 1, 1.2, 1.5, 1.78, 2.4, 3.5];
  for (const cam of cams) for (const win of wins) for (const box of boxes) {
    const p = fullViewPlan(cam, win, box);
    n++;
    const g = p.guide;
    if (!(p.sa > 0)) fail('no stage shape: ' + JSON.stringify([cam, win, box]));
    if (g.l < -0.001 || g.t < -0.001 || g.l + g.w > 100.001 || g.t + g.h > 100.001 || g.w <= 0 || g.h <= 0) fail('highlight outside the stage: ' + JSON.stringify([cam, win, box, g]));
    if (p.cover) {
      covers++;
      const ratio = Math.max(cam, win) / Math.min(cam, win);
      if (ratio > 1.3 + 1e-9) fail('cover although the shapes differ a lot: ' + JSON.stringify([cam, win, box]));
      if (p.seen < 0.85 - 1e-9) fail('cover hides more than 15% of the photo area: ' + JSON.stringify([cam, win, box, p.seen]));
      if (Math.abs(p.sa - win) > 1e-9) fail('cover stage is not the window shape: ' + JSON.stringify([cam, win, box]));
    } else if (Math.abs(p.sa - cam) > 1e-9) fail('not cover but stage is not the camera shape: ' + JSON.stringify([cam, win, box]));
  }
  if (!bad) ok(n + ' camera / window / box combinations are sane (' + covers + ' fill the window, the rest keep the camera shape)');
}

// ---------- 3. the page is wired up: the calls, the class and the CSS are in the source and in the built page ----------
for (const f of ['protected/src/booth.src.html', 'protected/booth.html']) {
  let t;
  try { t = fs.readFileSync(path.join(root, f), 'utf8'); } catch (e) { fail(f + ' not readable'); continue; }
  if (!t.includes('layoutCountdownTop(sa)')) fail(f + ': applyStageAspect does not call layoutCountdownTop');
  else if (!t.includes('body.stage-full.stage-shoot.cd-top:not(.layout-editing) .cd-wrap')) fail(f + ': countdown CSS for .cd-top is missing');
  else if (!t.includes("classList.toggle('cd-top'")) fail(f + ': .cd-top is never switched');
  else if (!t.includes('fullViewPlan(camV, fvA, box, liveSizeMode, liveSizeAmt)')) fail(f + ': applyStageAspect does not use fullViewPlan');
  else if (!t.includes('fvp ? fvp.guide : null')) fail(f + ': the photo area highlight does not follow fullViewPlan');
  else if (!t.includes('id="liveSizeSelect"') || !t.includes('liveSizeAmt: liveSizeAmt') || !t.includes('id="liveSizeRange"') || !t.includes('id="liveSizeCanvas"') || !t.includes("typeof s.liveSize === 'string'")) fail(f + ': Live view size select is not wired (UI / save / load)');
  else if (/--cd-reserve/.test(t)) fail(f + ': still has --cd-reserve');
  else ok(f + ' carries the top countdown and the full-window live view');
}

if (bad) { console.error(bad + ' problem(s)'); process.exit(1); }
console.log('OK');
