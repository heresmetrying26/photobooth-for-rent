// Setup > Extras > Decorations > Stickers > "Guests can still retake a photo here": a Retake tab on the Customize screen.
// Client request 2026-12-27: guests on "Decorate your photo" could not go back to take a photo again.
//
// Runs the real gsoRetakeOk() and decoratePhase() from protected/src/booth.src.html in a stub, and checks the switch is off by
// default, saved and restored.
// Run: node scripts/test-customize-retake.mjs   (exit 1 on a problem)
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = readFileSync(join(ROOT, 'protected', 'src', 'booth.src.html'), 'utf8');
const built = readFileSync(join(ROOT, 'protected', 'booth.html'), 'utf8');
let bad = 0;
const ok = (c, m) => { if (!c) { bad++; console.error('FAIL: ' + m); } };
function grab(text, head) {
  const at = text.indexOf(head);
  if (at < 0) { ok(false, head + ' not found'); return ''; }
  let i = text.indexOf('{', at), depth = 0;
  for (; i < text.length; i++) {
    if (text[i] === '{') depth++;
    else if (text[i] === '}' && --depth === 0) return text.slice(at, i + 1);
  }
  return '';
}

// 1. When the tab shows.
const okText = grab(src, 'function gsoRetakeOk()');
const shows = (o) => {
  const c = Object.assign({ guestStickerRetakeOn: true, sess: { decoFromResult: false, cancelled: false }, allowed: true, up: false }, o);
  c.retakesAllowed = () => c.allowed; c.mallTimeUp = () => c.up;
  vm.createContext(c);
  return vm.runInContext(okText + '\ngsoRetakeOk();', c);
};
ok(shows({}) === true, 'on: the tab shows');
ok(shows({ guestStickerRetakeOn: false }) === false, 'switched off: no tab');
ok(shows({ allowed: false }) === false, 'Allow retakes off (or GIF only, or Mall extra photos): no tab');
ok(shows({ up: true }) === false, 'the session time limit has passed: no tab');
ok(shows({ sess: { decoFromResult: true, cancelled: false } }) === false, 'editing from the result screen (already saved, maybe printed): no tab');

// 2. The loop: retake that photo, open the screen again on the Retake tab with the time that was left, stop on Done or Cancel.
async function run(answers, o = {}) {
  const log = [];
  const el = () => ({ style: {} });
  const c = {
    sess: { cancelled: false }, streamActive: true, usbCam: {}, video: el(), previewCanvas: el(), recDot: el(), countdownOverlay: el(),
    guestStickersPhase: async (opts) => { log.push(['open', opts && opts.mode, opts && opts.leftSec]); return answers.shift(); },
    retakeShot: async (i) => { log.push(['shot', i]); if (o.cancel) c.sess.cancelled = true; },
    camEnsureLive: async () => { if (o.lost) c.streamActive = false; }, camOpeningNote: (p) => p,
    usbCamGone: () => false, usbCamGoneStop: () => false, applyStageAspect() {}, guestCall() {}, guestRender() {}, showToast: (m) => log.push(['toast', m]),
  };
  vm.createContext(c);
  await vm.runInContext(grab(src, 'async function decoratePhase()') + '\ndecoratePhase();', c);
  return JSON.stringify(log);
}
ok(await run([undefined]) === '[["open",null,null]]', 'Done without a retake: nothing is taken again');
ok(await run([{ retake: 2, leftSec: 20 }, { retake: 0, leftSec: 15 }, undefined]) === '[["open",null,null],["shot",2],["open","retake",20],["shot",0],["open","retake",15]]', 'two retakes, then Done');
ok(await run([{ retake: 1, leftSec: 20 }], { cancel: true }) === '[["open",null,null],["shot",1]]', 'Cancel during the retake does not open the screen again');
const lost = await run([{ retake: 1, leftSec: 20 }, undefined], { lost: true });
ok(!lost.includes('"shot"') && lost.includes('photo was kept'), 'camera not ready: the old photo is kept and the guest is told');

// 3. The session uses it, the final review shares the same retake, and the switch is off by default, saved and restored.
ok(/if \(guestStickersOn && !sess\.cancelled\) await decoratePhase\(\);/.test(src), 'the session must run decoratePhase()');
ok(/await retakeShot\(pick\);/.test(grab(src, 'async function reviewPhase()')), 'the final review must use retakeShot()');
ok(/var guestStickerRetakeOn = false;/.test(src) && !/id="guestStickerRetakeToggle"[^>]*checked/.test(src), 'off by default');
ok(/guestStickerRetake: guestStickerRetakeOn \|\| undefined/.test(src), 'saved with the setup');
ok(/guestStickerRetakeOn = s\.guestStickerRetake === true;/.test(src), 'restored from the setup; an older one leaves it off');
ok(built.includes('id="gsoRetakeTab"') && built.includes('async function decoratePhase()'), 'protected/booth.html is stale: run npm run build');

if (bad) { console.error(bad + ' problem(s)'); process.exit(1); }
console.log('OK: Retake on the Customize screen.');
