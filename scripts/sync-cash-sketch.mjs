// The "Wiring and sketch" page (public/cash-acceptor/index.html) shows the ESP32 sketch for copy and paste.
// This keeps that copy identical to public/cash-acceptor/esp32-cash-acceptor.ino, so a fix made in the sketch
// reaches the page that clients copy from.
//
//   node scripts/sync-cash-sketch.mjs           rewrite the copy on the page
//   node scripts/sync-cash-sketch.mjs --check   exit 1 if the page is not the same as the .ino
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const INO = join(ROOT, 'public', 'cash-acceptor', 'esp32-cash-acceptor.ino');
const PAGE = join(ROOT, 'public', 'cash-acceptor', 'index.html');
const OPEN = '<pre><code id="inoCode">', CLOSE = '</code></pre>';

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const ino = readFileSync(INO, 'utf8').replace(/\r\n/g, '\n').replace(/\n+$/, '');
const html = readFileSync(PAGE, 'utf8');
const a = html.indexOf(OPEN);
const b = a < 0 ? -1 : html.indexOf(CLOSE, a);
if (a < 0 || b < 0) { console.error('Cannot find <pre><code id="inoCode"> in public/cash-acceptor/index.html'); process.exit(2); }
const start = a + OPEN.length;
const same = html.slice(start, b) === esc(ino);

if (process.argv.includes('--check')) {
  if (!same) { console.error('The sketch on public/cash-acceptor/index.html is not the same as esp32-cash-acceptor.ino. Run: node scripts/sync-cash-sketch.mjs'); process.exit(1); }
  console.log('OK: the sketch on the page matches esp32-cash-acceptor.ino');
} else {
  if (same) console.log('Already in sync.');
  else { writeFileSync(PAGE, html.slice(0, start) + esc(ino) + html.slice(b)); console.log('Updated the sketch on public/cash-acceptor/index.html'); }
}
