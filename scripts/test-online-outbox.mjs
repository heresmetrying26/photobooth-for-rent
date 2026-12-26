// Checks the online-mode fixes in protected/src/booth.src.html by running the REAL functions (cut out of the source) with mocks:
//  1. Solo shots and GIFs are kept on the device first (uploadViaOutbox), retried, and never lost when Drive does not answer.
//  2. "Only their own": a guest's link is never the event gallery (it shows "This gallery is private").
// Run: node scripts/test-online-outbox.mjs
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = readFileSync(join(ROOT, 'protected', 'src', 'booth.src.html'), 'utf8');
const cut = (from, to) => { const a = SRC.indexOf(from), b = SRC.indexOf(to, a); assert.ok(a >= 0 && b > a, 'found ' + from); return SRC.slice(a, b); };

// ---------------- 1. outbox ----------------
const code = 'var outboxBusy = {};\n' + cut('var UP_LIVE = 0', '// The file name the next finished print will get.') + cut('async function queueUpload(', 'async function queuedItems(');
function world({ uploads, online = true, dbBroken = false }) {
  const store = new Map(), log = { uploads: 0, timers: [], refresh: 0, busyDuring: [] };
  const sb = {
    console, Error, Promise, Date, setTimeout,
    LOCALSHARE: false,
    navigator: { get onLine() { return online; } },
    wait: async () => {},
    dbDo: async (_s, _m, fn) => {
      if (dbBroken) throw new Error('db broken');
      const api = { put: (it) => { store.set(it.id, it); }, delete: (id) => { store.delete(id); }, getAll: () => [...store.values()] };
      return fn(api);
    },
    refreshQueueUI: async () => { log.refresh++; },
    scheduleQueue: (ms) => { log.timers.push(ms); },
    isPermanentUploadError: (e) => /locked|expired|ticket/i.test(String((e && e.message) || e)),
    uploadToDrive: async (blob, name, dest) => {
      log.uploads++;
      const id = dest.folderKey + '|' + (dest.subfolder || '') + '|' + name;
      log.busyDuring.push(!!sb.outboxBusy[id]);
      log.sawCopy = store.has(id);                                  // the device copy exists while the upload runs
      const step = uploads[Math.min(log.uploads - 1, uploads.length - 1)];
      if (step instanceof Error) throw step;
      return { fileId: 'F' + log.uploads, downloadUrl: 'x', folderUrl: null };
    }
  };
  vm.createContext(sb); vm.runInContext(code, sb);
  return { sb, store, log };
}
const dest = { folderKey: 'Event', subfolder: '' };
const blob = { size: 5 };

{ // success first try: copy kept while uploading, removed after
  const w = world({ uploads: ['ok'] });
  const r = await w.sb.uploadViaOutbox(blob, '1_strip_solo_1.jpg', dest, 2);
  assert.equal(r.fileId, 'F1'); assert.equal(w.log.uploads, 1);
  assert.equal(w.log.sawCopy, true, 'a copy is on the device before/while Drive is tried');
  assert.deepEqual(w.log.busyDuring, [true], 'the background queue is told to leave it alone while it uploads');
  assert.equal(w.store.size, 0, 'copy removed once Drive has the file');
  assert.equal(Object.keys(w.sb.outboxBusy).length, 0, 'busy flag cleared');
  assert.equal(w.log.refresh, 0, 'no waiting-to-upload banner for a normal upload');
}
{ // one failure then success: retried inline
  const w = world({ uploads: [new Error('Drive upload failed (500)'), 'ok'] });
  const r = await w.sb.uploadViaOutbox(blob, '2_gif.gif', dest, 3);
  assert.equal(r.fileId, 'F2'); assert.equal(w.log.uploads, 2); assert.equal(w.store.size, 0);
}
{ // Drive never answers: the file stays on the device and is retried later by the queue (it used to be lost for GIFs)
  const w = world({ uploads: [new Error('Failed to reach Google Drive')] });
  await assert.rejects(() => w.sb.uploadViaOutbox(blob, '3_gif.gif', dest, 3), (e) => e.queued === true);
  assert.equal(w.log.uploads, 3, 'tried three times');
  assert.equal(w.store.size, 1, 'GIF kept on the device');
  assert.ok(w.log.timers.includes(5000), 'the queue is scheduled to retry');
  assert.equal(w.log.refresh, 1, 'the waiting-to-upload note is shown');
}
{ // offline: no pointless attempts, kept
  const w = world({ uploads: ['ok'], online: false });
  await assert.rejects(() => w.sb.uploadViaOutbox(blob, '4_strip_solo_1.jpg', dest, 2), (e) => e.queued === true);
  assert.equal(w.log.uploads, 0); assert.equal(w.store.size, 1);
}
{ // a permanent error (ticket / expired code) stops retrying but still keeps the file
  const w = world({ uploads: [new Error('ticket expired')] });
  await assert.rejects(() => w.sb.uploadViaOutbox(blob, '5_strip_solo_1.jpg', dest, 3), (e) => e.queued === true);
  assert.equal(w.log.uploads, 1); assert.equal(w.store.size, 1);
}
{ // the device store is broken: the upload still happens; on failure it reports that nothing was kept
  const w = world({ uploads: ['ok'], dbBroken: true });
  assert.equal((await w.sb.uploadViaOutbox(blob, '6_gif.gif', dest, 2)).fileId, 'F1');
  const w2 = world({ uploads: [new Error('x')], dbBroken: true });
  await assert.rejects(() => w2.sb.uploadViaOutbox(blob, '7_gif.gif', dest, 2), (e) => e.queued === false);
}
console.log('  OK solo shots / GIFs are kept on the device first, retried, and never dropped');

// The call sites really use it, and the old "log and forget" GIF upload is gone.
const gifBlock = cut("var gifResult = null, gifKept = false;", "if (isBoth) {");
assert.ok(/uploadViaOutbox\(blob, gifFilename, dest, 3\)/.test(gifBlock), 'GIF goes through the outbox');
assert.ok(/gifKept/.test(SRC) && /Your GIF is saved on this booth and uploads by itself/.test(SRC), 'guest sees a calm message, not "failed"');
assert.ok(/uploadViaOutbox\(upBlob \|\| blob, soloFilename, dest, 2, go\)/.test(SRC), 'solo shots go through the outbox');
assert.ok(/if \(outboxBusy\[it\.id\]\) continue;/.test(SRC), 'the background queue skips files being uploaded right now');
// QR must not wait for the solos / GIF: the print's upload is awaited first, the solo job only registers.
assert.ok(/saveSoloPhotosAsync\(soloSessionNum, soloSourceShots, \{ lazySource: true, waitFor: LOCALSHARE \? saveP : Promise\.race\(\[saveP, printKeptP\]\)/.test(SRC), 'solos start once the print is kept on the device; the upload lane sends them after it');
console.log('  OK call sites use the outbox; the QR still comes from the print upload alone');

// ---------------- 2. private galleries ----------------
const fsu = cut('function fileShareUrl(', 'function qrSlot(');
function shareWorld(mode, outputMode = 'photo') {
  const sb = {
    console, encodeURIComponent, String,
    LOCALSHARE: false, outputMode,
    gvActive: () => mode !== 'all', gvPrivate: () => mode === 'only',
    gvSessionUrl: () => 'https://photobooth4u.netlify.app/p/ABCDEFGHIJKLMNOP',
    getCachedFolderUrl: () => 'https://drive.google.com/drive/folders/EVENTFOLDERID123',
    usesGallery: () => true,
    galleryUrlFor: () => 'https://photobooth4u.netlify.app/g/EVENTFOLDERID123'
  };
  vm.createContext(sb); vm.runInContext(fsu, sb);
  return sb;
}
const own = 'https://photobooth4u.netlify.app/p/ABCDEFGHIJKLMNOP';
assert.equal(shareWorld('only').fileShareUrl('FILEID1234567', true), own, 'only + own page');
assert.equal(shareWorld('only').fileShareUrl('FILEID1234567'), own, 'only: even a file saved without "own" never opens the private event gallery');
assert.equal(shareWorld('mine').fileShareUrl('FILEID1234567', true), own, 'mine first + own page');
assert.equal(shareWorld('mine').fileShareUrl('FILEID1234567'), 'https://photobooth4u.netlify.app/g/EVENTFOLDERID123#FILEID1234567', 'mine first: the event gallery is open to guests, so this link is fine');
assert.equal(shareWorld('all').fileShareUrl('FILEID1234567', true), 'https://photobooth4u.netlify.app/g/EVENTFOLDERID123#FILEID1234567', 'everyone: unchanged');
console.log('  OK "Only their own": no guest link points at the private event gallery');

// The mode is re-sent after every upload (even for Everyone's photos) and failures are retried and shown.
assert.ok(/try \{ if \(gvAvailable\(\)\) gvApply\(\); \} catch/.test(SRC), 'gvAfterUpload re-sends the mode');
assert.ok(/gvRetryT = setTimeout\(gvApply, 20000\)/.test(SRC) && /Could not save this choice online yet/.test(SRC), 'a failed send is retried and shown in Setup');
assert.ok(/if \(gvMode === 'all' && !gvWas\) return;/.test(SRC), 'events never used with Mine first / Only their own are not touched');
console.log('  OK the guest-view choice is re-sent, retried, and a failure is shown');

console.log('online outbox: all checks passed');
