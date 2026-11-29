// Regression tests for Mac Intel (x64) + Apple Silicon (arm64) ffmpeg bundling,
// spin.mjs macOS fallbacks & diagnostics, and 360 Desk missing-editor UI notice.
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import * as SPIN from '../lib/spin.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..', '..');

// 1. Workflow builds Mac arm64 and x64 separately with native ffmpeg for each arch (no || true swallowing failures)
const wf = readFileSync(join(ROOT, '.github', 'workflows', 'desktop.yml'), 'utf8');
assert.ok(!wf.includes('ffmpeg-static || true'), 'desktop.yml must not swallow ffmpeg-static install failures');
assert.ok(wf.includes('PB4U_REQUIRE_FFMPEG: \'1\''), 'desktop.yml requires ffmpeg to be bundled');
assert.ok(wf.includes('PB4U_TARGET_ARCH=arm64'), 'desktop.yml prepares arm64 build with arm64 target arch');
assert.ok(wf.includes('PB4U_TARGET_ARCH=x64'), 'desktop.yml prepares x64 build with x64 target arch');
assert.ok(wf.includes('npm_config_arch=x64 node node_modules/ffmpeg-static/install.js'), 'desktop.yml fetches native darwin-x64 ffmpeg for Intel Mac DMG');
assert.ok(wf.includes('--mac dmg --arm64'), 'desktop.yml packages arm64 DMG separately');
assert.ok(wf.includes('--mac dmg --x64'), 'desktop.yml packages x64 DMG separately');
console.log('PASS: desktop.yml builds arm64 and x64 Mac DMGs with native ffmpeg per architecture');

// 2. prepare.mjs validates Mach-O architecture, prefers PB4U_FFMPEG, sets +x, and copies ffmpeg.LICENSE/README
const prep = readFileSync(join(ROOT, 'desktop', 'scripts', 'prepare.mjs'), 'utf8');
assert.ok(prep.includes('function machOArches('), 'prepare.mjs includes Mach-O architecture validator');
assert.ok(prep.includes('chmodSync(existingFfmpeg, 0o755)'), 'prepare.mjs ensures executable bit on non-Windows ffmpeg');
assert.ok(prep.includes('PB4U_REQUIRE_FFMPEG'), 'prepare.mjs enforces ffmpeg presence when PB4U_REQUIRE_FFMPEG=1');
assert.ok(prep.includes("ffBase + '.LICENSE'"), 'prepare.mjs copies ffmpeg-static per-binary LICENSE file');
assert.ok(
  prep.indexOf('process.env.PB4U_FFMPEG') < prep.indexOf("import('ffmpeg-static')"),
  'prepare.mjs checks explicit PB4U_FFMPEG override before ffmpeg-static'
);
console.log('PASS: prepare.mjs enforces Mach-O arch validation, chmod +x, and PB4U_FFMPEG precedence');

// 3. spin.mjs includes macOS Homebrew/MacPorts fallbacks and structured diagnostics when ffmpeg fails
const spinSrc = readFileSync(join(ROOT, 'desktop', 'lib', 'spin.mjs'), 'utf8');
assert.ok(spinSrc.includes('/opt/homebrew/bin/ffmpeg'), 'spin.mjs checks Apple Silicon Homebrew ffmpeg path');
assert.ok(spinSrc.includes('/usr/local/bin/ffmpeg'), 'spin.mjs checks Intel Homebrew ffmpeg path');
assert.ok(typeof SPIN.ffmpegDiag === 'function', 'spin.mjs exports ffmpegDiag()');

// Exercise findFfmpeg() failure diagnostic with an invalid binary path (in an isolated temp dir)
const tmp = mkdtempSync(join(tmpdir(), 'pb4u-spin-diag-'));
const origEnv = process.env.PB4U_FFMPEG;
try {
  const fakeBin = join(tmp, 'not-an-ffmpeg');
  writeFileSync(fakeBin, 'not a real binary', 'utf8');
  process.env.PB4U_FFMPEG = fakeBin;
  SPIN.configure({ buildDir: tmp, temp: tmp });
  const diagBefore = SPIN.ffmpegDiag();
  assert.equal(diagBefore.platform, process.platform);
  assert.equal(diagBefore.arch, process.arch);
  // Probe a path that cannot succeed; even if host has system ffmpeg, verify findFfmpeg() returns valid path or records diagnostic
  const found = await SPIN.findFfmpeg();
  const diagAfter = SPIN.ffmpegDiag();
  if (found) {
    assert.equal(diagAfter.ok, true);
    assert.ok(diagAfter.tried.some((t) => t.path === fakeBin), 'failed PB4U_FFMPEG candidate is recorded in diag.tried');
  } else {
    assert.equal(diagAfter.ok, false);
    assert.ok(diagAfter.error.length > 0, 'missing ffmpeg produces a non-empty diagnostic message');
  }
} finally {
  if (origEnv === undefined) delete process.env.PB4U_FFMPEG;
  else process.env.PB4U_FFMPEG = origEnv;
  rmSync(tmp, { recursive: true, force: true });
}
console.log('PASS: spin.mjs macOS fallbacks and ffmpegDiag() work properly');

// 4. main.mjs surfaces ffmpegError in pb4u:spinEnv and booth.html displays #spinNoEditPv when ffmpeg is unavailable
const mainSrc = readFileSync(join(ROOT, 'desktop', 'main.mjs'), 'utf8');
assert.ok(mainSrc.includes('ffmpegError:'), 'main.mjs includes ffmpegError in pb4u:spinEnv');
const booth = readFileSync(join(ROOT, 'protected', 'booth.html'), 'utf8');
assert.ok(booth.includes('id="spinNoEditPv"'), 'built booth.html renders #spinNoEditPv notice in Preview & Share');
assert.ok(booth.includes('if (spinCur) spinModalUpdate();'), 'spinSetupInfo refreshes active clip UI after spinEnv resolves');
console.log('PASS: main.mjs and built booth.html surface missing-editor diagnostics cleanly');
