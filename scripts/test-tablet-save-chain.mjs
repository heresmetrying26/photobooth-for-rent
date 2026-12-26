// iPad / Android tablet / laptop-offline save chain (2026-12-13, client: "not all photos saved on the iPad after the update").
// Runs the real functions from protected/booth.html with stand-ins around them:
//   - pbCanvasBlob tries once more when the browser gives no picture (low memory), and never throws
//   - saveLocalOrKeep (solo shots, GIF on the apps) tries twice, then keeps the file in the waiting list
//   - queueUpload refuses an empty file (it used to sit at the front of the list for ever)
//   - processQueue on a local save skips a file that fails and goes on with the rest (online still stops)
//   - tabletSaveNotes says each tablet problem once (Photos / Gallery access, copies refused, storage almost full)
//   - saveToDevice on the Android app's live-website mode saves into the Gallery (a blob download is dropped there)
// Also checks the app sources: the iPad's save time limit grows with the file and it never writes the same picture twice;
// Android writes whole files, cleans up failed Gallery copies and removes nothing after a Gallery rebuild.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const html = readFileSync(new URL('../protected/booth.html', import.meta.url), 'utf8');

// The source of one function declaration, found by name (skips strings, template strings, comments and regex literals).
function extract(name) {
  const re = new RegExp('(?:async\\s+)?function\\s+' + name + '\\s*\\(');
  const m = re.exec(html);
  assert.ok(m, 'function ' + name + ' not found in protected/booth.html');
  let i = html.indexOf('{', html.indexOf(')', m.index));
  let depth = 0;
  for (let k = i; k < html.length; k++) {
    const c = html[k], n = html[k + 1];
    if (c === '/' && n === '/') { k = html.indexOf('\n', k); continue; }
    if (c === '/' && n === '*') { k = html.indexOf('*/', k + 2) + 1; continue; }
    if (c === '"' || c === "'" || c === '`') {
      for (k++; k < html.length && html[k] !== c; k++) if (html[k] === '\\') k++;
      continue;
    }
    if (c === '/') {   // a regex literal after ( , = : ! & | ? { } ; or return
      const before = html.slice(Math.max(0, k - 8), k).replace(/\s+$/, '');
      if (/[(,=:!&|?{};]$|return$/.test(before)) {
        for (k++; k < html.length && html[k] !== '/'; k++) { if (html[k] === '\\') k++; else if (html[k] === '[') { while (html[++k] !== ']') if (html[k] === '\\') k++; } }
        continue;
      }
    }
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) return html.slice(m.index, k + 1); }
  }
  throw new Error('unbalanced braces in ' + name);
}

let passed = 0;
const ok = (msg) => { passed++; console.log('PASS: ' + msg); };

function sandbox(extra) {
  const ctx = Object.assign({
    console: { log() { }, warn() { }, error() { } },
    setTimeout: (f) => { f(); return 0; }, clearTimeout() { },
    Promise, Error, String, Number, Math, Date, isFinite, Object, Array, JSON,
    wait: () => Promise.resolve(),
    diag: [], toasts: [],
  }, extra || {});
  ctx.window = { pbDiag: (tag, msg) => ctx.diag.push(msg) };
  ctx.showToast = (m) => ctx.toasts.push(m);
  ctx.tabletNotice = (key, m) => ctx.toasts.push(m);   // the tablet warnings go to a lasting notice, not a toast
  vm.createContext(ctx);
  return ctx;
}
function load(ctx, names) { vm.runInContext(names.map(extract).join('\n'), ctx); }
// The order of online uploads (prints, solo shots, GIFs), which the waiting list uses.
function loadLane(ctx) {
  const a = html.indexOf('var UP_LIVE = 0'), b = html.indexOf('// The file name the next finished print will get.');
  assert.ok(a > 0 && b > a, 'the upload lane is in the page');
  vm.runInContext(html.slice(a, b) + '\nvar queueWait = 5000;', ctx);
}

// ---- pbCanvasBlob ----
{
  const ctx = sandbox({ pbStampDpi: (b) => b, pbNominalDpi: () => 300 });
  load(ctx, ['pbCanvasBlob']);
  let calls = 0;
  const cv = { width: 100, height: 50, toBlob(cb) { calls++; cb(calls === 1 ? null : { size: 10 }); } };
  const b = await ctx.pbCanvasBlob(cv, 'image/jpeg', 0.9);
  assert.equal(calls, 2); assert.equal(b.size, 10);
  ok('pbCanvasBlob tries once more when the first picture comes back empty');

  const bad = { width: 100, height: 50, toBlob() { throw new Error('SecurityError'); } };
  assert.equal(await ctx.pbCanvasBlob(bad, 'image/jpeg', 0.9), null);
  assert.ok(ctx.diag.some((m) => /could not be made/.test(m)));
  ok('pbCanvasBlob gives null (and a log line) instead of throwing when no picture can be made');
}

// ---- queueUpload + saveLocalOrKeep ----
function queueCtx(uploads) {
  const stored = [];
  const ctx = sandbox({
    uploadToDrive: async (blob, name) => { const r = uploads.shift(); if (r instanceof Error) throw r; return r; },
    dbDo: async (store, mode, fn) => { fn({ put: (it) => stored.push(it), delete() { }, getAll() { } }); },
    refreshQueueUI: async () => [], scheduleQueue() { },
  });
  ctx.LOCALSHARE = true;
  loadLane(ctx);
  load(ctx, ['isPermanentUploadError', 'queueUpload', 'saveLocalOrKeep']);
  ctx.stored = stored;
  return ctx;
}
{
  const ctx = queueCtx([new Error('Save timed out.'), new Error('Save timed out.')]);
  const dest = { folderKey: 'Wedding', subfolder: '' };
  let err = null;
  try { await ctx.saveLocalOrKeep({ size: 5000 }, '3_gif.mp4', dest, 2); } catch (e) { err = e; }
  assert.ok(err && err.queued === true, 'error must say the file was kept');
  assert.equal(ctx.stored.length, 1); assert.equal(ctx.stored[0].filename, '3_gif.mp4');
  ok('saveLocalOrKeep: two failed tries keep the file in the waiting list (the GIF used to be lost)');

  const ctx2 = queueCtx([new Error('Save timed out.'), { fileId: 'ab/3_solo_1.jpg' }]);
  const r = await ctx2.saveLocalOrKeep({ size: 5000 }, '3_solo_1.jpg', dest, 2);
  assert.equal(r.fileId, 'ab/3_solo_1.jpg'); assert.equal(ctx2.stored.length, 0);
  ok('saveLocalOrKeep: the second try saves it, nothing is kept');

  let refused = false;
  try { await ctx2.queueUpload(null, '4_strip.jpg', dest); } catch (e) { refused = true; }
  assert.ok(refused); assert.equal(ctx2.stored.length, 0);
  ok('queueUpload refuses a file with no picture');
}

// ---- processQueue ----
async function runQueue(localShare, items, failNames) {
  const deleted = [], saved = [];
  const ctx = sandbox({
    LOCALSHARE: localShare, navigator: { onLine: true }, outboxBusy: {},
    queueBusy: false, queueCount: 0, _driveNetDownAt: 0,
    queuedItems: async () => items.slice(),
    uploadToDrive: async (blob, name) => { if (failNames.includes(name)) throw new Error('Write failed: disk'); saved.push(name); return { fileId: 'x/' + name }; },
    dbDo: async (store, mode, fn) => fn({ delete: (id) => { deleted.push(id); items = items.filter((i) => i.id !== id); }, put() { }, get() { } }),
    rawFolderKey: () => 'Wedding', rememberFolderUrl() { }, refreshQueueUI: async () => [], scheduleQueue() { },
    driveErrorText: (e) => String(e && e.message),
  });
  loadLane(ctx);
  load(ctx, ['isPermanentUploadError', 'queueMine', 'keepSession', 'processQueue']);
  await ctx.processQueue(false);
  return { deleted, saved };
}
{
  const items = [
    { id: 'e', t: 1, filename: '1_strip.jpg', blob: null, folderKey: 'Wedding' },
    { id: 'a', t: 2, filename: '2_strip.jpg', blob: { size: 9 }, folderKey: 'Wedding' },
    { id: 'b', t: 3, filename: '2_solo_1.jpg', blob: { size: 9 }, folderKey: 'Wedding' },
  ];
  const local = await runQueue(true, items, ['2_strip.jpg']);
  assert.deepEqual(local.saved, ['2_solo_1.jpg']);
  assert.ok(local.deleted.includes('e') && local.deleted.includes('b') && !local.deleted.includes('a'));
  ok('processQueue (iPad / laptop offline): an empty entry is dropped, a failing file is skipped, the rest is saved');

  const online = await runQueue(false, items.slice(1), ['2_strip.jpg']);
  assert.deepEqual(online.saved, ['2_solo_1.jpg']);
  ok('processQueue (online): one file that fails does not hold up the files behind it');
  const more = [1, 2, 3, 4].map((n) => ({ id: 'n' + n, t: n, filename: n + '_strip.jpg', blob: { size: 9 }, folderKey: 'Wedding' }));
  const dead = await runQueue(false, more, more.slice(0, 2).map((i) => i.filename));
  assert.deepEqual(dead.saved, []);
  ok('processQueue (online): two failures in a row mean no internet, and it waits');
  const order = await runQueue(false, [
    { id: 'g', t: 1, filename: '1_gif.gif', blob: { size: 9 }, folderKey: 'Wedding' }, { id: 's', t: 2, filename: '1_solo_1.jpg', blob: { size: 9 }, folderKey: 'Wedding' },
    { id: 'p2', t: 4, filename: '2_strip.jpg', blob: { size: 9 }, folderKey: 'Wedding' }, { id: 'p1', t: 3, filename: '1_strip.jpg', blob: { size: 9 }, folderKey: 'Wedding' }], []);
  assert.deepEqual(order.saved, ['1_strip.jpg', '2_strip.jpg', '1_solo_1.jpg', '1_gif.gif']);
  ok('processQueue (online): prints first, then solo shots, then GIFs');
  const other = await runQueue(true, [{ id: 'o', t: 1, route: 'online', filename: '1_strip.jpg', blob: { size: 9 }, folderKey: 'Wedding' }, { id: 'd', t: 2, route: 'device', filename: '2_strip.jpg', blob: { size: 9 }, folderKey: 'Wedding' }], []);
  assert.deepEqual(other.saved, ['2_strip.jpg']); assert.deepEqual(other.deleted, ['d']);
  ok('processQueue (Offline Mode): a photo that waits for the online gallery stays in the list');
}

// ---- tabletSaveNotes ----
{
  const ctx = sandbox({ IOS_LOCAL: true });
  load(ctx, ['tabletSaveNotes']);
  vm.runInContext('var _tabletNote = { access: false, failed: 0, spaceAt: 0 };', ctx);
  ctx.tabletSaveNotes({ ok: true, photosAccess: 'denied', photosFailed: 0, freeMB: 20000 });
  ctx.tabletSaveNotes({ ok: true, photosAccess: 'denied', photosFailed: 0, freeMB: 20000 });
  assert.equal(ctx.toasts.length, 1); assert.match(ctx.toasts[0], /Settings › photobooth4u › Photos/);
  ctx.tabletSaveNotes({ ok: true, photosAccess: 'ok', photosFailed: 2, photosLastError: '5_gif.gif: refused', freeMB: 20000 });
  ctx.tabletSaveNotes({ ok: true, photosAccess: 'ok', photosFailed: 3, freeMB: 20000 });
  assert.equal(ctx.toasts.length, 2); assert.ok(ctx.diag.filter((m) => /Photos app refused/.test(m)).length === 2);
  ctx.tabletSaveNotes({ ok: true, photosFailed: 3, freeMB: 600 });
  ctx.tabletSaveNotes({ ok: true, photosFailed: 3, freeMB: 590 });
  assert.equal(ctx.toasts.length, 3); assert.match(ctx.toasts[2], /iPad is almost full \(600 MB free\)/);
  ctx.tabletSaveNotes({ ok: true });   // older apps send none of it
  assert.equal(ctx.toasts.length, 3);
  ok('tabletSaveNotes: Photos access, refused copies and low storage are each said once (every refused copy is logged)');
}

{
  const ctx = sandbox({ IOS_LOCAL: false });
  load(ctx, ['tabletSaveNotes']);
  vm.runInContext('var _tabletNote = { access: false, failed: 0, spaceAt: 0 };', ctx);
  ctx.tabletSaveNotes({ ok: true, photosAccess: 'denied', photosFailed: 1, photosLastError: 'write failed', freeMB: 500 });
  assert.equal(ctx.toasts.length, 3);
  assert.match(ctx.toasts[0], /not in the Gallery.*Android Settings/);
  assert.match(ctx.toasts[1], /added to the Gallery/);
  assert.match(ctx.toasts[2], /This tablet is almost full/);
  assert.ok(!ctx.toasts.some((t) => /iPad|Photos app/.test(t)));
  ok('tabletSaveNotes on Android: says Gallery and Android Settings, never iPad wording');
}

// ---- saveToDevice (web-style save): Android app vs a browser ----
async function runSave(userAgent, bridge) {
  const clicks = [], sent = [];
  const link = { click: () => clicks.push(link.download), remove() { } };
  const ctx = sandbox({
    navigator: { userAgent }, backupDir: null, backupOk: false, currentLayout: 'strip', previewCanvas: {}, sessionNumber: 1,
    isPhotomanSave: () => false, driveReady: () => false,
    pbCanvasBlob: async () => ({ size: 5 }), blobToBase64: async () => 'QUJD',
    URL: { createObjectURL: () => 'blob:x', revokeObjectURL() { } },
    document: { createElement: () => link, body: { appendChild() { } } },
  });
  ctx.setTimeout = () => 0;
  if (bridge) ctx.window.__PBLocal = { saveImage: (n, b) => { sent.push([n, b]); return bridge; } };
  load(ctx, ['saveToDevice']);
  await ctx.saveToDevice();
  return { clicks, sent, toasts: ctx.toasts };
}
{
  const app = await runSave('Mozilla PB4uAndroid/1.2.98 (Tab)', '{"ok":true,"dir":"Pictures/photobooth4u"}');
  assert.equal(app.sent.length, 1); assert.match(app.sent[0][0], /^photo-booth-strip-\d+\.png$/); assert.equal(app.clicks.length, 0);
  assert.match(app.toasts[0], /Saved to this tablet/);
  const fail = await runSave('PB4uAndroid', '{"ok":false,"error":"old-android"}');
  assert.match(fail.toasts[0], /Not saved on this tablet/);
  const browser = await runSave('Mozilla Chrome', null);
  assert.equal(browser.clicks.length, 1); assert.equal(browser.sent.length, 0);
  ok('saveToDevice: the Android app saves into the Gallery and says so when it cannot; browsers download as before');
}

// ---- Android app (source checks; the Kotlin is compiled by CI) ----
{
  const base = '../android/app/src/main/java/com/photobooth4u/booth/';
  const kt = readFileSync(new URL(base + 'PBLocal.kt', import.meta.url), 'utf8');
  assert.match(kt, /writeWhole\(File\(targetDir, candidate\)\) \{ it\.write\(bytes\) \}/);
  assert.match(kt, /writeWhole\(destFile\)/);
  assert.doesNotMatch(kt, /File\(targetDir, candidate\)\.writeBytes/);
  assert.equal((kt.match(/[rR]esolver\.insert\(/g) || []).length, 1, 'every Gallery copy goes through addToGallery');
  assert.match(kt, /return addSaveStatus\(reply\)\.toString\(\)/);
  const links = readFileSync(new URL(base + 'GalleryLinks.kt', import.meta.url), 'utf8');
  assert.match(links, /MediaStore\.getVersion\(ctx\)/);
  assert.match(links, /if \(!checkGalleryVersion\(\)\) return 0/);
  ok('Android app: whole-file writes, one careful Gallery copy path, status in the reply, nothing removed after a Gallery rebuild');
}

// ---- iPad app (Swift source checks: no Swift compiler on this laptop) ----
{
  const vc = readFileSync(new URL('../ios/photobooth4u/ViewController.swift', import.meta.url), 'utf8');
  assert.match(vc, /var limit = Math\.min\(180000, 30000 \+ Math\.round\(mb \* 2000\) \+ ahead \* 15000\);/);
  assert.match(vc, /\}, limit\);/);
  ok('iPad bridge: the save time limit grows with the file size and the saves ahead of it');

  const pb = readFileSync(new URL('../ios/photobooth4u/PBLocal.swift', import.meta.url), 'utf8');
  assert.match(pb, /if PBLocal\.sameBytes\(targetDir\.appendingPathComponent\(candidate\), imgData\)/);
  assert.match(pb, /if !reused \{\s*saveToPhotosLibrary\(fileUrl: destFile\)/);
  assert.match(pb, /reply\.merge\(saveStatus\(\)\)/);
  assert.match(pb, /notePhotosFailure\(fileUrl\.lastPathComponent, res\.error\)/);
  // PBLocal must close before the helper classes (they once landed inside it).
  const helperAt = pb.indexOf('final class PBBackgroundTask');
  assert.ok(helperAt > pb.indexOf('func getWiFiAddress') && helperAt > pb.indexOf('private func jsonStr'));
  ok('iPad app: a resent identical photo is not written twice, saves report Photos/storage status, failed Photos copies are counted');

  // Files app: Documents is shared (operators reach the photos), so the app's own files live in Application Support.
  const plist = readFileSync(new URL('../ios/photobooth4u/Info.plist', import.meta.url), 'utf8');
  assert.match(plist, /<key>UIFileSharingEnabled<\/key>\s*<true\/>/);
  assert.match(plist, /<key>LSSupportsOpeningDocumentsInPlace<\/key>\s*<true\/>/);
  assert.match(pb, /applicationSupportDirectory[\s\S]{0,80}"pb4u-internal"/);
  assert.match(pb, /internalNames = \["folders\.json", "guestcodes\.json", "booth-ota\.html", "pb360_overlays", "pb360_pending"\]/);
  assert.match(pb, /indexFile = PBLocal\.internalRoot\.appendingPathComponent\("folders\.json"\)/);
  assert.match(pb, /codesFile = PBLocal\.internalRoot\.appendingPathComponent\("guestcodes\.json"\)/);
  assert.match(pb, /PBLocal\.internalRoot\.appendingPathComponent\("pb360_overlays"/);
  assert.match(vc, /otaFileUrl: URL \{\s*PBLocal\.internalRoot\.appendingPathComponent\("booth-ota\.html"\)/);
  const spin = readFileSync(new URL('../ios/photobooth4u/SpinArmViewController.swift', import.meta.url), 'utf8');
  assert.match(spin, /PBLocal\.internalRoot\.appendingPathComponent\("pb360_pending"/);
  // Nothing else may write into Documents: only the photos (rootDir) and the one-time move out of it.
  const iosDir = new URL('../ios/photobooth4u/', import.meta.url);
  const { readdirSync } = await import('node:fs');
  for (const f of readdirSync(iosDir).filter((n) => n.endsWith('.swift'))) {
    const s = readFileSync(new URL(f, iosDir), 'utf8');
    const uses = (s.match(/\.documentDirectory/g) || []).length;
    assert.equal(uses, f === 'PBLocal.swift' ? 2 : 0, f + ' uses Documents ' + uses + ' time(s)');
  }
  assert.match(vc, /photosPath: function\(\) \{ return '\\\(PBLocal\.shared\.photosPath\(\)\)'; \}/);
  // The app's own folder in Files carries the app's name (the standalone 360 app is "360 Arm Cam"), falling back to "photobooth4u"
  assert.match(pb, /object\(forInfoDictionaryKey: "CFBundleDisplayName"\) as\? String\) \?\? "photobooth4u"/);
  assert.match(pb, /"Files › On My \\\(device\) › \\\(appName\) › Pictures › photobooth4u"/);
  ok('Files app: Documents shared, app files moved to Application Support (event list, guest codes, booth update, 360 files), path text right');
}

console.log('\n' + passed + ' checks passed');
