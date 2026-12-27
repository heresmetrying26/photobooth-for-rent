// "Copy log" / "Send diagnostics log" / "Copy camera log" carry the end of the app's own log (camera.log):
//  - lib/applog.mjs: the tail starts on a whole line, is capped, and a missing file gives ''
//  - the bridge: main.mjs answers pb4u:appLogTail, preload.cjs exposes appLogTail, the booth page uses it in all three buttons
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tailLines, tailWithWifi, clampLogChars, readAppLogTail, WIFI_HEAD, WIFI_NOW_HEAD, APP_LOG_DEFAULT, APP_LOG_MIN, APP_LOG_MAX } from '../lib/applog.mjs';
import { buildDiagMail } from '../../netlify/functions/diagmail.mjs';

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

test('booth Wi-Fi lines of an event are still in the report after hours of camera and memory lines', () => {
  const at = (i) => new Date(1.8e12 + i * 20000).toISOString();
  const noise = (from, n) => Array.from({ length: n }, (_, i) => at(from + i) + ' Camera: line ' + (from + i) + ' ' + 'z'.repeat(60));
  const wifi = [
    at(500) + ' [hotspot] FULL: 8 of 8 phones connected (Windows allows 20, the Wi-Fi chip 8). More phones may not be able to join.',
    at(501) + ' [hotspot] not full any more: 6 of 8 phones, it was full for about 12 min',
    at(502) + ' [hotspot] guest iPhone (.23): photo cut off after 12 s, about 30% sent (the phone left, lost the Wi-Fi or closed the page)'
  ];
  const text = [...noise(0, 500), ...wifi, ...noise(503, 600)].join('\n') + '\n';
  const now = [at(1200) + ' [hotspot] since the app opened: 2 phones now, most 8 of 8, full 3 times (about 20 min), went off by itself 0 times, idle phones cleared 1 time',
    at(1200) + ' [hotspot] guests since the app opened: about 14 phones, 31 pages opened, 1 cut off'];
  for (const max of [6000, 12000]) {
    assert(!tailLines(text, max).includes('[hotspot]'), 'before: gone from the log that is sent');
    const t = tailWithWifi(text, max, now);
    assert(t.length <= max, t.length + ' > ' + max);
    for (const l of [...wifi, ...now]) assert(t.includes(l), 'missing: ' + l);
    assert(t.indexOf(WIFI_HEAD) < t.indexOf(wifi[0]) && t.indexOf(wifi[2]) < t.indexOf(WIFI_NOW_HEAD), 'in order');
    assert(t.includes('line 1102 '), 'the newest camera lines stay');
    assert(t.length > max * 0.85, 'the rest of the room is still used for the other lines: ' + t.length);
  }
  // the email from "Send diagnostics log": the totals reach the short plain text too
  const m = buildDiagMail({ crumbs: [], device: {}, appLog: tailWithWifi(text, 6000, now) });
  assert(m.html.includes('FULL: 8 of 8') && m.html.includes('about 14 phones') && m.html.includes('line 1102 '));
  assert(m.text.includes('most 8 of 8, full 3 times') && m.text.includes('about 14 phones'));
  // lines that are still in the tail are not repeated, and nothing is added when there is nothing to add
  const short = [...noise(0, 5), ...wifi].join('\n');
  assert.equal(tailWithWifi(short, 6000, []), short);
  assert.equal(tailWithWifi(short, 6000, now).split('FULL: 8 of 8').length, 2);
  assert(!tailWithWifi(short, 6000, now).includes(WIFI_HEAD));
  const plain = noise(0, 400).join('\n');
  assert.equal(tailWithWifi(plain, 6000, []), tailLines(plain, 6000), 'no Wi-Fi lines: exactly as before');
  // far more Wi-Fi lines than fit: the newest ones, and still within the limit
  const many = [...Array.from({ length: 300 }, (_, i) => at(i) + ' [hotspot] phones connected: ' + i + ' of 8'), ...noise(300, 300)].join('\n');
  const big = tailWithWifi(many, 6000, now);
  assert(big.length <= 6000 && big.includes('connected: 299 of') && !big.includes('connected: 100 of'));
});

test('bridge: main answers pb4u:appLogTail, preload exposes it, the page uses it in all three buttons', () => {
  const main = read('desktop', 'main.mjs');
  assert(/from '\.\/lib\/applog\.mjs'/.test(main), 'main imports lib/applog.mjs');
  assert(/ipcMain\.handle\('pb4u:appLogTail',\s*\(e, maxChars\) => readAppLogTail\(dataDir\(\), maxChars, wifiNowLines\(\)\)\)/.test(main), 'IPC handler reads the data folder and adds the booth Wi-Fi totals');
  const pre = read('desktop', 'preload.cjs');
  assert(/appLogTail:\s*\(maxChars\) => ipcRenderer\.invoke\('pb4u:appLogTail'/.test(pre), 'preload exposes appLogTail');
  const page = read('protected', 'src', 'booth.src.html');
  assert(/window\.pbAppLogTail = function/.test(page), 'page helper');
  assert(/window\.pb4u\.appLogTail\(max\)/.test(page), 'page helper calls the bridge');
  assert(/pbAppLogTail\(12000\)\.then\(\(appLog\)/.test(page), 'Copy camera log adds it');
  assert(/boxAppLog\(12000\)\.then\(function \(appLog\)/.test(page), 'Copy log adds it');
  assert(/boxExtraLog\(6000\)\.then\(function \(appLog\)/.test(page) && /rep\.appLog = appLog/.test(page), 'Send diagnostics log adds it');
  assert(/function boxExtraLog\(max\) \{\s*return boxAppLog\(max\)/.test(page), 'Send diagnostics log: app log plus the USB camera log');
});
