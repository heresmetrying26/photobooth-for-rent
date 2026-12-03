// Setup > Photos > "After the last photo": "Show the QR right away" (the final preview carries on by itself after the pause) or
// "Wait for Save Photo" (it stays until the guest taps Save Photo, then the QR shows).
//
// Runs the real bumpReviewIdle() from protected/src/booth.src.html in a stub, and checks the setting is saved, restored and
// shown in Setup. Run: node scripts/test-last-photo-wait-save.mjs   (exit 1 on a problem)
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

// 1. Pull out bumpReviewIdle() by matching braces, so the test runs the shipped code, not a copy of it.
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
const fnText = grabFunction(src, 'bumpReviewIdle');
ok(fnText, 'bumpReviewIdle() not found in booth.src.html');

function run(waitSave, idleSec) {
  const timers = [];
  const calls = [];
  const ctx = {
    sess: { reviewing: true, reviewEnd: (v) => calls.push(v) },
    reviewIdleTimer: null, reviewIdleSec: idleSec, reviewWaitSave: waitSave,
    setTimeout: (fn, ms) => { const t = { fn, ms, cleared: false }; timers.push(t); return t; },
    clearTimeout: (t) => { if (t) t.cleared = true; },
  };
  vm.createContext(ctx);
  vm.runInContext(fnText + '\nthis.bump = bumpReviewIdle;', ctx);
  return { ctx, timers, calls };
}

if (fnText) {
  // "Show the QR right away": a timer is set for the pause; it moves on with 'done'; a touch restarts it.
  let r = run(false, 4);
  r.ctx.bump();
  ok(r.timers.length === 1 && r.timers[0].ms === 4000, 'auto: a 4 s timer should be set (got ' + JSON.stringify(r.timers.map((t) => t.ms)) + ')');
  r.ctx.bump();
  ok(r.timers.length === 2 && r.timers[0].cleared, 'auto: a touch must restart the timer');
  r.timers[1].fn();
  ok(r.calls.join() === 'done', 'auto: the timer should end the review with done (got ' + r.calls.join() + ')');

  // "Wait for Save Photo": no timer at all, even after many touches.
  r = run(true, 4);
  r.ctx.bump(); r.ctx.bump(); r.ctx.bump();
  ok(r.timers.length === 0, 'wait: no timer may be set (got ' + r.timers.length + ')');
  ok(r.calls.length === 0, 'wait: the review must not end by itself');

  // Not reviewing: nothing happens either way.
  r = run(false, 4); r.ctx.sess.reviewing = false; r.ctx.bump();
  ok(r.timers.length === 0, 'no timer when the guest is not on the review screen');

  // Turning the setting on while a timer is already running stops it on the next touch.
  r = run(false, 4); r.ctx.bump();
  r.ctx.reviewWaitSave = true; r.ctx.bump();
  ok(r.timers[0].cleared && r.timers.length === 1, 'switching to wait must cancel the running timer');
}

// 2. Setup shows the choice, with the right values, and the default keeps today's behaviour.
ok(/id="lastAdvanceSelect"/.test(src), 'Setup has no #lastAdvanceSelect');
ok(/<option value="auto" selected>Show the QR right away<\/option>\s*<option value="tap">Wait for Save Photo<\/option>/.test(src), 'the select needs "Show the QR right away" (default) and "Wait for Save Photo"');
ok(/var reviewWaitSave = false;/.test(src), 'reviewWaitSave must be a var that defaults to false (the old behaviour)');
ok(/getElementById\('lastAdvanceSelect'\)\.addEventListener\('change'[\s\S]{0,200}reviewWaitSave = e\.target\.value === 'tap'/.test(src), 'the select must set reviewWaitSave');
ok(/scheduleSetupSave/.test((/getElementById\('lastAdvanceSelect'\)\.addEventListener[\s\S]{0,260}/.exec(src) || [''])[0]), 'changing the select must save the setup');

// 3. It is saved with the setup and restored from it.
ok(/reviewWaitSave: !!reviewWaitSave/.test(src), 'the setup snapshot must include reviewWaitSave');
ok(/typeof s\.reviewWaitSave === 'boolean'[\s\S]{0,200}setSelectValue\('lastAdvanceSelect'/.test(src), 'applySetup must restore reviewWaitSave into the select');

// 4. The pause row is only hidden when both "between photos" and "after the last photo" wait for a tap.
ok(/advanceMode === 'tap' && reviewWaitSave\) \? 'none' : ''/.test(src), 'refreshAdvanceUI must keep the pause row while the last photo still uses it');

// 5. The built page (what the laptop app, Android, iPad and the web load) has all of it.
ok(/id="lastAdvanceSelect"/.test(built) && /var reviewWaitSave = false;/.test(built) && /if \(reviewWaitSave\) return;/.test(built), 'protected/booth.html is stale: run npm run build');

if (bad) { console.error(bad + ' problem(s)'); process.exit(1); }
console.log('OK');
