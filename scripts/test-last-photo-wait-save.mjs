// Setup > Session > Countdown & retakes > "After the last photo", three choices:
//   preview (default, how it always worked): the final preview carries on to the QR by itself after the pause
//   now:  no final preview, the QR shows as soon as the last photo is taken
//   save: the final preview stays until the guest taps Save Photo, then the QR shows
//
// Runs the real bumpReviewIdle() and skipFinalReview() from protected/src/booth.src.html in a stub, and checks the setting is
// shown in Setup, saved, restored (also from what Desktop 1.1.147 saved) and wired into the session flow.
// Run: node scripts/test-last-photo-wait-save.mjs   (exit 1 on a problem)
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = readFileSync(join(ROOT, 'protected', 'src', 'booth.src.html'), 'utf8');
const built = readFileSync(join(ROOT, 'protected', 'booth.html'), 'utf8');
let bad = 0;
const fail = (m) => { bad++; console.error('FAIL: ' + m); };
const ok = (c, m) => { if (!c) fail(m); };

// 1. Pull functions out by matching braces, so the test runs the shipped code, not a copy of it.
function grabFunction(text, name) {
  const at = text.indexOf('function ' + name + '(');
  if (at < 0) return '';
  let i = text.indexOf('{', at), depth = 0;
  for (; i < text.length; i++) {
    if (text[i] === '{') depth++;
    else if (text[i] === '}' && --depth === 0) return text.slice(at, i + 1);
  }
  return '';
}
const bumpText = grabFunction(src, 'bumpReviewIdle');
const skipText = grabFunction(src, 'skipFinalReview');
ok(bumpText, 'bumpReviewIdle() not found in booth.src.html');
ok(skipText, 'skipFinalReview() not found in booth.src.html');

function runBump(mode, idleSec) {
  const timers = [], calls = [];
  const ctx = {
    sess: { reviewing: true, reviewEnd: (v) => calls.push(v) },
    reviewIdleTimer: null, reviewIdleSec: idleSec, lastPhotoMode: mode,
    setTimeout: (fn, ms) => { const t = { fn, ms, cleared: false }; timers.push(t); return t; },
    clearTimeout: (t) => { if (t) t.cleared = true; },
  };
  vm.createContext(ctx);
  vm.runInContext(bumpText + '\nthis.bump = bumpReviewIdle;', ctx);
  return { ctx, timers, calls };
}
function skips(mode, framing) {
  const ctx = { lastPhotoMode: mode, reviewFramingOn: framing };
  vm.createContext(ctx);
  vm.runInContext(skipText + '\nthis.r = skipFinalReview();', ctx);
  return ctx.r;
}

if (bumpText) {
  // "Preview, then QR": a timer is set for the pause; it moves on with 'done'; a touch restarts it.
  let r = runBump('preview', 4);
  r.ctx.bump();
  ok(r.timers.length === 1 && r.timers[0].ms === 4000, 'preview: a 4 s timer should be set (got ' + JSON.stringify(r.timers.map((t) => t.ms)) + ')');
  r.ctx.bump();
  ok(r.timers.length === 2 && r.timers[0].cleared, 'preview: a touch must restart the timer');
  r.timers[1].fn();
  ok(r.calls.join() === 'done', 'preview: the timer should end the review with done (got ' + r.calls.join() + ')');

  // "Wait for Save Photo": no timer at all, even after many touches.
  r = runBump('save', 4);
  r.ctx.bump(); r.ctx.bump(); r.ctx.bump();
  ok(r.timers.length === 0, 'save: no timer may be set (got ' + r.timers.length + ')');
  ok(r.calls.length === 0, 'save: the review must not end by itself');

  // "Show the QR right away" still has a timer when the preview is kept for Reposition & resize (it never waits for a tap).
  r = runBump('now', 4);
  r.ctx.bump();
  ok(r.timers.length === 1, 'now: if the preview is shown anyway it must still carry on by itself');

  // Not reviewing: nothing happens either way.
  r = runBump('preview', 4); r.ctx.sess.reviewing = false; r.ctx.bump();
  ok(r.timers.length === 0, 'no timer when the guest is not on the review screen');

  // Switching to save while a timer is already running stops it on the next touch.
  r = runBump('preview', 4); r.ctx.bump();
  r.ctx.lastPhotoMode = 'save'; r.ctx.bump();
  ok(r.timers[0].cleared && r.timers.length === 1, 'switching to wait must cancel the running timer');
}

if (skipText) {
  ok(skips('now', false) === true, 'now: the final preview must be skipped');
  ok(skips('now', true) === false, 'now + Reposition & resize: the preview is kept (framing needs it)');
  ok(skips('preview', false) === false, 'preview: the final preview must show');
  ok(skips('save', false) === false, 'save: the final preview must show (it holds the Save Photo button)');
}

// 2. Setup shows the three choices, and the default keeps today's behaviour.
ok(/id="lastAdvanceSelect"/.test(src), 'Setup has no #lastAdvanceSelect');
ok(/<option value="preview" selected>Preview, then QR<\/option>\s*<option value="now">Show the QR right away<\/option>\s*<option value="save">Wait for Save Photo<\/option>/.test(src), 'the select needs "Preview, then QR" (default), "Show the QR right away" and "Wait for Save Photo"');
ok(/var lastPhotoMode = 'preview';/.test(src), 'lastPhotoMode must be a var that defaults to preview (the old behaviour)');
ok(/getElementById\('lastAdvanceSelect'\)\.addEventListener\('change'[\s\S]{0,260}lastPhotoMode = \(e\.target\.value === 'now' \|\| e\.target\.value === 'save'\)/.test(src), 'the select must set lastPhotoMode');
ok(/scheduleSetupSave/.test((/getElementById\('lastAdvanceSelect'\)\.addEventListener[\s\S]{0,360}/.exec(src) || [''])[0]), 'changing the select must save the setup');

// 3. It is saved with the setup and restored from it, also from a setup saved by Desktop 1.1.147 (reviewWaitSave only).
ok(/lastPhotoMode: lastPhotoMode, reviewWaitSave: lastPhotoMode === 'save'/.test(src), 'the setup snapshot must carry lastPhotoMode and the old reviewWaitSave');
ok(/s\.lastPhotoMode === 'preview' \|\| s\.lastPhotoMode === 'now' \|\| s\.lastPhotoMode === 'save'\) \{ lastPhotoMode = s\.lastPhotoMode;/.test(src), 'applySetup must restore lastPhotoMode');
ok(/else if \(typeof s\.reviewWaitSave === 'boolean'\) \{ lastPhotoMode = s\.reviewWaitSave \? 'save' : 'preview';/.test(src), 'applySetup must still read the old reviewWaitSave (true = save, false = preview)');
ok(/setSelectValue\('lastAdvanceSelect', lastPhotoMode\)/.test(src), 'applySetup must show the restored choice in the select');

// 4. The pause row is only hidden when nothing uses the pause.
ok(/advanceMode === 'tap' && lastPhotoMode !== 'preview'\) \? 'none' : ''/.test(src), 'refreshAdvanceUI must keep the pause row while the final preview still uses it');

// 5. The session flow skips the final preview for "now", and then draws the real picture instead of reusing a stale canvas.
ok(/const finalReviewSkipped = !sess\.cancelled && skipFinalReview\(\);/.test(src), 'the session flow must ask skipFinalReview()');
ok(/if \(!sess\.cancelled && !finalReviewSkipped\) await reviewPhase\(\);/.test(src), 'reviewPhase() must not run when the preview is skipped');
ok(/if \(\(!finalReviewSkipped \|\| guestStickersOn\) && canReusePreviewCanvas\(currentLayout, true\)\)/.test(src), 'with no preview the result must render the composite (a Setup sample may still be on the canvas)');

// 6. The built page (what the laptop app, Android, iPad and the web load) has all of it.
ok(/id="lastAdvanceSelect"/.test(built) && /var lastPhotoMode = 'preview';/.test(built) && /if \(lastPhotoMode === 'save'\) return;/.test(built) && /finalReviewSkipped/.test(built), 'protected/booth.html is stale: run npm run build');

if (bad) { console.error(bad + ' problem(s)'); process.exit(1); }
console.log('OK');
