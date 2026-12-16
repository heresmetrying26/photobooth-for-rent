// Laptop app, photos saved on the laptop (offline mode): a guest's files are written BEFORE their print is sent.
// Why: 2026-12-15 an 8 GB laptop's booth page ran out of memory 2 s into printing; the guest's files were still waiting
// for the print and were never saved (only the paper print was left). Run: node scripts/test-save-before-print.mjs
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const src = readFileSync(new URL('../protected/src/booth.src.html', import.meta.url), 'utf8');
const built = readFileSync(new URL('../protected/booth.html', import.meta.url), 'utf8');
let n = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); n++; console.log('PASS: ' + msg); };
const fnBody = (s, head) => {
  const a = s.indexOf(head);
  assert.ok(a >= 0, 'missing ' + head);
  let i = s.indexOf('{', a), depth = 0;
  for (; i < s.length; i++) { if (s[i] === '{') depth++; else if (s[i] === '}' && --depth === 0) break; }
  return s.slice(a, i + 1);
};

for (const [label, html] of [['src', src], ['built', built]]) {
  ok(/function pbSaveBeforePrintOn\(\) \{ return !!\(DESKTOP && LOCALSHARE\); \}/.test(html), label + ': only the laptop app saving on the laptop holds prints (online, tablets and iPads unchanged)');
  ok(/var PB_SAVE_BEFORE_PRINT_MAX_MS = 10000;/.test(html), label + ': a print is never held more than 10 s');

  const qr = fnBody(html, 'async function showQRForCurrentPhoto()');
  const open = qr.indexOf('pbOpenGuestFilesGate(myGeneration)');
  ok(open > 0 && open < qr.indexOf('await '), label + ': the gate opens before the first await (before the 500 ms auto-print timer can run)');
  ok(/Promise\.all\(\[saveP\.catch\(function \(\) \{ \}\), Promise\.resolve\(soloP\)\.catch\(function \(\) \{ \}\)\]\)\.then\(filesGate\.open, filesGate\.open\)/.test(qr), label + ': the gate opens once the finished photo and the single photos are written (or failed)');
  ok(/soloP = saveSoloPhotosAsync\(soloSessionNum/.test(qr), label + ': the single-photo save is part of the gate');
  ok(/if \(myGeneration !== qrGeneration\) \{ clearTimeout\(slowTimer\); if \(filesGate\) filesGate\.open\(\); return null; \}/.test(qr), label + ': an early return never leaves the gate shut');

  const pr = fnBody(html, 'async function printCurrentPhoto(auto, copies)');
  ok(/_pbGuestFilesGate\.gen === qrGeneration && _pbGuestFilesGate\.session === \(sessionNumber \|\| 1\)/.test(pr), label + ': a print only waits for its own guest\'s files');
  const built1 = pr.indexOf("'print pages built (");
  const hold = pr.indexOf('await Promise.race([filesGate.p, wait(PB_SAVE_BEFORE_PRINT_MAX_MS)])');
  const send1 = pr.indexOf('await sendToStation(pages, paper, n)');
  ok(built1 > 0 && hold > built1 && send1 > hold, label + ': pages are built first (Done cannot cancel the print), then held, then sent');

  const solo = fnBody(html, 'async function saveSoloPhotosAsync(sessNum, shots, opts)');
  ok(/if \(typeof printing !== 'undefined' && printing && !pbGuestFilesPending\(\)\)/.test(solo) && /for \(var pw = 0; pw < 80 && printing && !pbGuestFilesPending\(\); pw\+\+\)/.test(solo),
    label + ': single photos never wait for a print that is waiting for them');
}
console.log(n + ' checks passed');
