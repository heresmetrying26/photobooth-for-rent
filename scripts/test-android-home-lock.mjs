// Source-level checks for the Android "locked booth blocks the Home button" behaviour (screen pinning).
// Run: node scripts/test-android-home-lock.mjs
// The Android build is not compiled here (CI does that), so this only guards the wiring: the booth page tells the app when the
// lock changes, and the app pins / unpins only on that change.
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const kt = readFileSync(join(ROOT, 'android', 'app', 'src', 'main', 'java', 'com', 'photobooth4u', 'booth', 'MainActivity.kt'), 'utf8');
const page = readFileSync(join(ROOT, 'protected', 'booth.html'), 'utf8');
let failed = 0;
const test = (name, fn) => { try { fn(); console.log('PASS: ' + name); } catch (e) { failed++; console.error('FAIL: ' + name + '\n  ' + (e && e.message || e)); } };

test('booth page tells the Android app when the lock changes', () => {
  assert(page.includes("window.__PBLock.setLocked(!!on)"), 'applyLock reports the lock state to __PBLock.setLocked');
});

test('app pins only when the lock changes, on the UI thread', () => {
  const m = /fun setLocked\(locked: Boolean\) \{([\s\S]*?)\n        \}/.exec(kt);
  assert(m, 'LockBridge.setLocked found');
  assert(/val changed = boothLocked != locked/.test(m[1]), 'compares with the previous state');
  assert(/if \(changed\) runOnUiThread \{ applyHomeLock\(locked\) \}/.test(m[1]), 'calls applyHomeLock on the UI thread, only on a change');
});

test('applyHomeLock starts and stops pinning only when needed and never throws', () => {
  const m = /private fun applyHomeLock\(locked: Boolean\) \{([\s\S]*?)\n    \}/.exec(kt);
  assert(m, 'applyHomeLock found');
  assert(/lockTaskModeState != android\.app\.ActivityManager\.LOCK_TASK_MODE_NONE/.test(m[1]), 'checks whether the app is already pinned');
  assert(/if \(locked && !pinned\) startLockTask\(\)/.test(m[1]), 'locks -> pin');
  assert(/else if \(!locked && pinned\) stopLockTask\(\)/.test(m[1]), 'unlocks -> unpin');
  assert(/catch \(e: Throwable\)/.test(m[1]), 'a refused pin never crashes the booth');
});

test('nothing else pins the app', () => {
  assert.equal((kt.match(/startLockTask\(\)/g) || []).length, 1, 'startLockTask is called in one place only');
  assert.equal((kt.match(/stopLockTask\(\)/g) || []).length, 1, 'stopLockTask is called in one place only');
});

console.log(failed ? '\n' + failed + ' failed' : '\nall checks passed');
process.exitCode = failed ? 1 : 0;
