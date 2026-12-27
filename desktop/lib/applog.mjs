// The end of the app's own log (camera.log in the app's data folder), for the booth page's "Copy log" and
// "Send diagnostics log" buttons. That file holds why the app closed (crash, Task Manager, low memory), the laptop's
// memory and graphics chip, and the camera and printer messages: the page itself has none of it.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

export const APP_LOG_DEFAULT = 6000, APP_LOG_MIN = 500, APP_LOG_MAX = 30000;

export function clampLogChars(n) {
  const v = Math.floor(Number(n));
  if (!Number.isFinite(v) || v <= 0) return APP_LOG_DEFAULT;
  return Math.min(APP_LOG_MAX, Math.max(APP_LOG_MIN, v));
}

// The last maxChars characters of the text, starting on a whole line: a line cut in half at the start is dropped.
export function tailLines(text, maxChars) {
  const t = String(text == null ? '' : text).replace(/\r\n/g, '\n').replace(/^﻿/, '');
  if (t.length <= maxChars) return t.trim();
  const cut = t.slice(t.length - maxChars);
  if (t[t.length - maxChars - 1] === '\n') return cut.trim();          // the cut fell on a line start
  const nl = cut.indexOf('\n');
  return (nl >= 0 ? cut.slice(nl + 1) : cut).trim();
}

// The booth Wi-Fi lines ([hotspot]: phones connected, full, went off, guests' pages that failed; see wifi-log.mjs) of an event are
// soon pushed out of the tail by camera, printer and memory lines, and the emailed report keeps only its newest end. So the newest
// of them that the tail no longer has, and the totals as they are now, go after it. Within maxChars, and nothing is added
// when there is nothing to add.
export const WIFI_HEAD = '--- booth Wi-Fi and guest phones, lines from before the ones above ---';
export const WIFI_NOW_HEAD = '--- booth Wi-Fi and guest phones, totals ---';
const WIFI_LINE = /^\S+ \[hotspot\] /;
export function tailWithWifi(text, maxChars, nowLines = []) {
  const all = tailLines(text, Infinity), whole = tailLines(all, maxChars);
  const totals = (nowLines || []).filter(Boolean);
  const cutOff = (tail) => all.slice(0, all.length - tail.length).split('\n').filter((l) => WIFI_LINE.test(l));
  if (maxChars < 2000 || (!totals.length && !cutOff(whole).length)) return whole;
  const totalsText = totals.length ? '\n' + WIFI_NOW_HEAD + '\n' + totals.join('\n') : '';
  let room = Math.min(3000, Math.floor(maxChars * 0.15));                // older Wi-Fi lines: 900 characters of a sent log, 1800 of a copied one
  const tail = tailLines(all, Math.max(APP_LOG_MIN, maxChars - totalsText.length - room - WIFI_HEAD.length - 2));
  const older = [];
  for (const l of cutOff(tail).reverse()) { if (l.length + 1 > room) break; older.unshift(l); room -= l.length + 1; }
  return tail + (older.length ? '\n' + WIFI_HEAD + '\n' + older.join('\n') : '') + totalsText;
}

// '' when there is no log yet or it can't be read: the buttons then just leave that part out.
export async function readAppLogTail(dataDir, maxChars, wifiNow) {
  try { return tailWithWifi(await readFile(join(dataDir, 'camera.log'), 'utf8'), clampLogChars(maxChars), wifiNow); }
  catch { return ''; }
}
