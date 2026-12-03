// "Copy log" / "Send diagnostics log" / "Copy camera log" carry the end of the app's own log (camera.log):
//  - lib/applog.mjs: the tail starts on a whole line, is capped, and a missing file gives ''
//  - the bridge: main.mjs answers pb4u:appLogTail, preload.cjs exposes appLogTail, the booth page uses it in all three buttons
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tailLines, clampLogChars, readAppLogTail, APP_LOG_DEFAULT, APP_LOG_MIN, APP_LOG_MAX } from '../lib/applog.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const read = (...p) => readFileSync(join(HERE, '..', '..', ...p), 'utf8');

test('clampLogChars: a sensible default, never below or above the limits', () => {
  assert.equal(clampLogChars(undefined), APP_LOG_DEFAULT);
  assert.equal(clampLogChars(0), APP_LOG_DEFAULT);
  assert.equal(clampLogChars('abc'), APP_LOG_DEFAULT);
  assert.equal(clampLogChars(-5), APP_LOG_DEFAULT);
  assert.equal(clampLogChars(10), APP_LOG_MIN);
  assert.equal(clampLogChars(9e9), APP_LOG_MAX);
  assert.equal(clampLogChars(12000), 12000);
});

test('tailLines: short text whole, long text cut on a line start (no half line first)', () => {
  assert.equal(tailLines('a\nb\n', 100), 'a\nb');
  assert.equal(tailLines('', 100), '');
  assert.equal(tailLines(null, 100), '');
  const text = ['first line here', 'second line here', 'third line here'].join('\n');
  // cut in the middle of "second": that half line is dropped
  const cutMid = tailLines(text, 'cond line here\nthird line here'.length);
  assert.equal(cutMid, 'third line here');
  // cut exactly at the start of "third": kept whole
  assert.equal(tailLines(text, 'third line here'.length), 'third line here');
  // one line longer than the limit: still returns something rather than nothing
  assert.equal(tailLines('x'.repeat(50), 20), 'x'.repeat(20));
  // Windows line ends and a byte-order mark are tidied
  assert.equal(tailLines('﻿one\r\ntwo\r\n', 100), 'one\ntwo');
});

test('readAppLogTail: reads camera.log in the data folder, "" when missing', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pb4u-applog-'));
  try {
    assert.equal(await readAppLogTail(dir, 6000), '', 'no log yet');
    const lines = Array.from({ length: 400 }, (_, i) => `2026-12-03T10:00:${String(i % 60).padStart(2, '0')}.000Z Camera: line ${i} ${'z'.repeat(60)}`);
    writeFileSync(join(dir, 'camera.log'), lines.join('\n') + '\n');
    const t = await readAppLogTail(dir, 3000);
    assert(t.length <= 3000);
    assert(t.endsWith('line 399 ' + 'z'.repeat(60)), 'the newest line is last');
    assert(/^2026-12-03T10:/.test(t), 'starts on a whole line');
    assert(!t.includes('line 0 '), 'old lines are left out');
    const small = await readAppLogTail(dir, 1);       // below the minimum: raised, not an empty answer
    assert(small.length > 0 && small.length <= APP_LOG_MIN);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('bridge: main answers pb4u:appLogTail, preload exposes it, the page uses it in all three buttons', () => {
  const main = read('desktop', 'main.mjs');
  assert(/from '\.\/lib\/applog\.mjs'/.test(main), 'main imports lib/applog.mjs');
  assert(/ipcMain\.handle\('pb4u:appLogTail',\s*\(e, maxChars\) => readAppLogTail\(dataDir\(\), maxChars\)\)/.test(main), 'IPC handler reads the data folder');
  const pre = read('desktop', 'preload.cjs');
  assert(/appLogTail:\s*\(maxChars\) => ipcRenderer\.invoke\('pb4u:appLogTail'/.test(pre), 'preload exposes appLogTail');
  const page = read('protected', 'src', 'booth.src.html');
  assert(/window\.pbAppLogTail = function/.test(page), 'page helper');
  assert(/window\.pb4u\.appLogTail\(max\)/.test(page), 'page helper calls the bridge');
  assert(/pbAppLogTail\(12000\)\.then\(\(appLog\)/.test(page), 'Copy camera log adds it');
  assert(/boxAppLog\(12000\)\.then\(function \(appLog\)/.test(page), 'Copy log adds it');
  assert(/boxAppLog\(6000\)\.then\(function \(appLog\)/.test(page) && /rep\.appLog = appLog/.test(page), 'Send diagnostics log adds it');
});
