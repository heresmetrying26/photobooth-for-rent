// The countdown on a full-screen booth (mirror kiosk, laptop touchscreen, tablet) is big and sits in the band above the live view,
// never over the picture. Runs the real cdTopPlan() from protected/src/booth.src.html on many screen / photo-box shapes.
//   node scripts/test-countdown-top.mjs      exit 1 on a problem
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let bad = 0;
const ok = (m) => console.log('PASS: ' + m);
const fail = (m) => { bad++; console.error('FAIL: ' + m); };

const srcText = fs.readFileSync(path.join(root, 'protected/src/booth.src.html'), 'utf8');
const a = srcText.indexOf('function cdTopPlan(');
const b = srcText.indexOf('// ---- end cdTopPlan ----');
if (a < 0 || b < 0 || b < a) { console.error('FAIL: could not find cdTopPlan in booth.src.html'); process.exit(1); }
const cdTopPlan = new Function(srcText.slice(a, b) + '\nreturn cdTopPlan;')();

// Where the live view ends up once `reserve` px are kept free at the top (same rule as the CSS: it is centred in what is left and
// shrinks to fit): the gap between the top of the screen and the picture.
function gapAbove(vw, vh, sa, reserve) {
  const avail = vh - reserve;
  const w = Math.min(vw, avail * sa), h = w / sa;
  return reserve + (avail - h) / 2;
}

// 1. The mirror booth from the video: a 1080 x 1920 portrait screen.
{
  const sq = cdTopPlan(1080, 1920, 1, 1, 0);
  if (sq.d >= 250 && sq.reserve === 0) ok('portrait 1080x1920, square photo box: ring ' + sq.d + ' px (was 84), live view not moved');
  else fail('square box on 1080x1920 should give a big ring and no reserve: ' + JSON.stringify(sq));
  const wide = cdTopPlan(1080, 1920, 2.4, 1, 0);
  if (wide.d >= 250 && wide.reserve === 0) ok('wide strip box: big ring, live view not moved');
  else fail('wide box should give a big ring and no reserve: ' + JSON.stringify(wide));
}

// 2. When the live view fills the screen there is no band: it moves down, but by a limited amount.
{
  const tall = cdTopPlan(1080, 1920, 0.5625, 1, 0);
  if (tall.reserve > 0 && tall.reserve <= 1920 * 0.15 + 1) ok('full-height live view: moved down ' + tall.reserve + ' px (max 15% = ' + Math.round(1920 * 0.15) + ')');
  else fail('full-height live view should reserve a limited band: ' + JSON.stringify(tall));
}

// 3. Never over the picture: for every screen / box shape / countdown size, the countdown (top + ring + pill padding) ends above the live view.
{
  let n = 0, worst = Infinity, bigReserve = 0;
  const screens = [[1080, 1920], [768, 1024], [820, 1180], [390, 844], [360, 640], [1920, 1080], [1366, 768], [1280, 800], [2160, 3840], [1024, 768]];
  const boxes = [0.3, 0.45, 0.5625, 0.66, 0.8, 1, 1.2, 1.5, 2, 2.4, 3.5];
  const scales = [0.8, 1, 1.2, 1.45];
  for (const [vw, vh] of screens) for (const sa of boxes) for (const sc of scales) {
    const safe = vw < 500 ? 47 : 0;
    const p = cdTopPlan(vw, vh, sa, sc, safe);
    const chrome = 20 * sc + 2;
    const gap = gapAbove(vw, vh, sa, p.reserve);
    const used = p.top + p.d + chrome;
    n++;
    if (p.d < 64) fail('ring below the 64 px minimum: ' + vw + 'x' + vh + ' box ' + sa + ' x' + sc);
    if (p.top < 16 || p.top < safe) fail('countdown too close to the top / notch: ' + vw + 'x' + vh);
    if (gap + 0.5 < used) fail('countdown would cover the live view: ' + vw + 'x' + vh + ' box ' + sa + ' x' + sc + ' gap ' + Math.round(gap) + ' needs ' + Math.round(used));
    worst = Math.min(worst, gap - used);
    // The live view is moved down by at most 15% of the height, unless even the smallest ring (64 px) plus its padding needs more
    // (small screens, or the operator chose a larger Countdown size).
    const floorNeed = p.top + 64 + chrome + 12;
    if (p.reserve > Math.max(vh * 0.15, floorNeed) + 1) fail('moved the live view down more than allowed: ' + vw + 'x' + vh + ' box ' + sa + ' x' + sc + ' reserve ' + p.reserve);
    bigReserve = Math.max(bigReserve, p.reserve / vh);
  }
  if (!bad) ok(n + ' screen / box / size combinations: the countdown always ends above the live view (tightest margin ' + Math.round(worst) + ' px, largest move ' + Math.round(bigReserve * 100) + '% of height)');
}

// 4. The page is wired up: the call, the class and the CSS are in the source and in the built page.
for (const f of ['protected/src/booth.src.html', 'protected/booth.html']) {
  let t;
  try { t = fs.readFileSync(path.join(root, f), 'utf8'); } catch (e) { fail(f + ' not readable'); continue; }
  if (!t.includes('layoutCountdownTop(sa)')) fail(f + ': applyStageAspect does not call layoutCountdownTop');
  else if (!t.includes('body.stage-full.stage-shoot.cd-top:not(.layout-editing) .cd-wrap')) fail(f + ': countdown CSS for .cd-top is missing');
  else if (!t.includes("classList.toggle('cd-top'")) fail(f + ': .cd-top is never switched');
  else ok(f + ' carries the top countdown');
}

if (bad) { console.error(bad + ' problem(s)'); process.exit(1); }
console.log('OK');
