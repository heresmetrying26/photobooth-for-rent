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

// '' when there is no log yet or it can't be read: the buttons then just leave that part out.
export async function readAppLogTail(dataDir, maxChars) {
  try { return tailLines(await readFile(join(dataDir, 'camera.log'), 'utf8'), clampLogChars(maxChars)); }
  catch { return ''; }
}
