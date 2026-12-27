// Laptop app, photos saved on the laptop (offline mode): save-before-print is OFF again (2026-12-17) so prints go out
// first, local saves retry 5 times with diagnostic logging before queuing, and driveRequest reuses an existing file with
// identical bytes instead of writing "name (2)" on retry. Run: node scripts/test-save-before-print.mjs
import { existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { initPhotos, driveRequest } from '../desktop/lib/photos.mjs';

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
  ok(/function pbSaveBeforePrintOn\(\) \{ return false; \}/.test(html), label + ': save-before-print is OFF (2026-12-17): the print goes out first, then the files are saved');
  ok(/var PB_SAVE_RETRIES = 5;/.test(html) && /LOCALSHARE \? PB_SAVE_RETRIES : 3/.test(html) && /saveLocalOrKeep\(blob, soloFilename, dest, PB_SAVE_RETRIES\)/.test(html) && /saveLocalOrKeep\(blob, gifFilename, dest, PB_SAVE_RETRIES\)/.test(html), label + ': saving on the device retries 5 times before the waiting list (online stays 3)');
  const uploadQr = fnBody(html, 'async function uploadLayoutForQR(layoutKey, onRetry, opts)');
  const localKeep = fnBody(html, 'async function saveLocalOrKeep(blob, filename, dest, tries)');
  ok(/save retry ' \+ attempt/.test(uploadQr) && /save retry ' \+ a/.test(localKeep), label + ': every save retry is written to the diagnostics (print, solo, and GIF)');
  ok(/var PB_SAVE_BEFORE_PRINT_MAX_MS = 10000;/.test(html), label + ': a print is never held more than 10 s');

  const qr = fnBody(html, 'async function showQRForCurrentPhoto()');
  const open = qr.indexOf('pbOpenGuestFilesGate(myGeneration)');
  ok(open > 0 && open < qr.indexOf('await '), label + ': the gate opens before the first await (before the 500 ms auto-print timer can run)');
  ok(/Promise\.all\(\[saveP\.catch\(function \(\) \{ \}\), Promise\.resolve\(soloP\)\.catch\(function \(\) \{ \}\)\]\)\.then\(filesGate\.open, filesGate\.open\)/.test(qr), label + ': the gate opens once the finished photo and the single photos are written (or failed)');
  ok(/soloP = saveSoloPhotosAsync\(soloSessionNum/.test(qr), label + ': the single-photo save is part of the gate');
  ok(/if \(myGeneration !== qrGeneration \|\| state !== 'result' \|\| shotCanvases !== soloSourceShots\) \{[^}]*clearTimeout\(slowTimer\); if \(filesGate\) filesGate\.open\(\); return null;/.test(qr), label + ': an early return never leaves the gate shut');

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

// Runtime simulation: saveLocalOrKeep retries 5 times, logs retries, queues once after exhausting retries, skips permanent errors.
{
  const body = fnBody(built, 'async function saveLocalOrKeep(blob, filename, dest, tries)');
  const run = async (failTimes, permanent) => {
    let calls = 0, queued = 0, retryLogs = 0;
    const fn = new Function('wait', 'uploadToDrive', 'isPermanentUploadError', 'queueUpload', 'window', 'console', body + '; return saveLocalOrKeep;')(
      async () => { },
      async () => { calls++; if (calls <= failTimes) throw new Error('disk busy'); return { ok: true }; },
      () => !!permanent,
      async () => { queued++; return true; },
      { pbDiag(tag, msg) { if (tag === 'SAVE' && String(msg).startsWith('save retry ')) retryLogs++; } },
      console
    );
    try { return { ok: true, ...(await fn({ size: 10 }, '1_solo_1.jpg', {}, 5)), calls, queued, retryLogs }; }
    catch (e) { return { ok: false, queuedErr: !!e.queued, calls, queued, retryLogs }; }
  };
  const r0 = await run(0, false);
  ok(r0.ok && r0.calls === 1 && r0.queued === 0 && r0.retryLogs === 0, 'saveLocalOrKeep: succeeds on first try with no retry logs');
  const r4 = await run(4, false);
  ok(r4.ok && r4.calls === 5 && r4.queued === 0 && r4.retryLogs === 4, 'saveLocalOrKeep: succeeds on 5th try after 4 transient failures and logs each retry');
  const r5 = await run(5, false);
  ok(!r5.ok && r5.queuedErr && r5.calls === 5 && r5.queued === 1 && r5.retryLogs === 4, 'saveLocalOrKeep: queues once after 5 failed tries');
  const rp = await run(9, true);
  ok(!rp.ok && rp.queuedErr && rp.calls === 1 && rp.queued === 1 && rp.retryLogs === 0, 'saveLocalOrKeep: stops immediately on permanent error');
}

// Runtime deduplication: desktop driveRequest must not write duplicate copies on retry (binary, base64, collision, concurrent, Photoman, Masters).
const base = mkdtempSync(join(tmpdir(), 'pb4u-dedupe-'));
try {
  const root = join(base, 'photos');
  const dataDir = join(base, 'data');
  mkdirSync(dataDir, { recursive: true });
  initPhotos({ root, dataDir });

  const photoA = Buffer.from('photo-A-bytes-0001');
  const photoB = Buffer.from('photo-B-bytes-0002');   // same length as photoA, different bytes
  const guestCode = 'guestcode12345678901';

  const a1 = await driveRequest({ folderKey: 'Party', filename: '1_strip.jpg', buffer: photoA, guestCode });
  ok(a1.ok && !a1.reused && a1.fileId.endsWith('/1_strip.jpg'), 'driveRequest: first save writes 1_strip.jpg');
  const printsDir = join(a1.folderPath, 'Prints');
  const aPath = join(printsDir, '1_strip.jpg');
  const oldTime = new Date(Date.now() - 60000);
  utimesSync(aPath, oldTime, oldTime);
  const mtimeBefore = statSync(aPath).mtimeMs;

  const a2 = await driveRequest({ folderKey: 'Party', filename: '1_strip.jpg', buffer: Buffer.from(photoA), guestCode });
  ok(a2.ok && a2.reused === true && a2.fileId === a1.fileId, 'driveRequest: identical binary retry reuses 1_strip.jpg');
  const a3 = await driveRequest({ folderKey: 'Party', filename: '1_strip.jpg', imageBase64: photoA.toString('base64'), guestCode });
  ok(a3.ok && a3.reused === true && a3.fileId === a1.fileId, 'driveRequest: identical base64 retry reuses 1_strip.jpg');
  assert.deepEqual(readdirSync(printsDir), ['1_strip.jpg']);
  assert.equal(statSync(aPath).mtimeMs, mtimeBefore);
  const codesPath = join(dataDir, 'guestcodes.json');
  // saveCodes() debounces disk writes by 300 ms.
  for (let i = 0; i < 30 && !existsSync(codesPath); i++) await new Promise((r) => setTimeout(r, 50));
  const codes = JSON.parse(readFileSync(codesPath, 'utf8'));
  ok(codes[guestCode] && codes[guestCode].files.length === 1 && codes[guestCode].files[0] === '1_strip.jpg', 'driveRequest: retry leaves 1 file, untouched mtime, and 1 guest-page entry');

  const b1 = await driveRequest({ folderKey: 'Party', filename: '1_strip.jpg', buffer: photoB });
  ok(b1.ok && !b1.reused && b1.fileId.endsWith('/1_strip (2).jpg'), 'driveRequest: different bytes with same name (even same length) saves as 1_strip (2).jpg');
  const b2 = await driveRequest({ folderKey: 'Party', filename: '1_strip.jpg', buffer: Buffer.from(photoB) });
  ok(b2.ok && b2.reused === true && b2.fileId === b1.fileId, 'driveRequest: retrying collided second photo reuses 1_strip (2).jpg instead of creating (3)');
  assert.deepEqual(readdirSync(printsDir).sort(), ['1_strip (2).jpg', '1_strip.jpg']);

  // Photoman stays in Photoman folder (no cross-folder merge), and retrying it reuses its own (3) file.
  const pm1 = await driveRequest({ folderKey: 'Party', filename: '1_strip.jpg', buffer: Buffer.from(photoA), photoman: true });
  ok(pm1.ok && !pm1.reused && pm1.fileId.endsWith('/1_strip (3).jpg'), 'driveRequest: Photoman copy stays separate from booth Prints folder');
  const pm2 = await driveRequest({ folderKey: 'Party', filename: '1_strip.jpg', buffer: Buffer.from(photoA), photoman: true });
  ok(pm2.ok && pm2.reused === true && pm2.fileId === pm1.fileId, 'driveRequest: Photoman retry reuses its own saved file');
  assert.deepEqual(readdirSync(join(pm1.photomanPath, 'Prints')), ['1_strip (3).jpg']);

  // Masters PNG retry also deduplicates.
  const mBuf = Buffer.from('png-master-bytes');
  const m1 = await driveRequest({ folderKey: 'Party', filename: '1_strip_master.png', buffer: mBuf });
  const m2 = await driveRequest({ folderKey: 'Party', filename: '1_strip_master.png', buffer: Buffer.from(mBuf) });
  ok(m1.ok && !m1.reused && m2.ok && m2.reused === true && m1.fileId === m2.fileId && readdirSync(join(a1.folderPath, 'Masters')).length === 1, 'driveRequest: Masters retry reuses existing master PNG');

  // Concurrent identical saves produce one file.
  const cBuf = Buffer.from('concurrent-photo-bytes');
  const [c1, c2] = await Promise.all([
    driveRequest({ folderKey: 'Party', filename: '2_strip.jpg', buffer: cBuf }),
    driveRequest({ folderKey: 'Party', filename: '2_strip.jpg', buffer: Buffer.from(cBuf) }),
  ]);
  const reusedCount = [c1, c2].filter((r) => r.reused === true).length;
  ok(c1.ok && c2.ok && c1.fileId === c2.fileId && reusedCount === 1, 'driveRequest: concurrent identical saves write once and reuse on the second');
} finally {
  rmSync(base, { recursive: true, force: true });
}

console.log(n + ' checks passed');
