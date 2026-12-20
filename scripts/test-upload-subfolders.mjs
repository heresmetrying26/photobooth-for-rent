// Runs the REAL apps-script/upload.gs and apps-script/cleanup.gs against a fake in-memory Google Drive and
// checks that online uploads are filed into Prints / Solo Shots / GIFs / 360 Videos / Masters, that session
// numbering still sees every file, and that cleanup still counts photos inside the sub-folders.
// Run: node scripts/test-upload-subfolders.mjs
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { createHmac } from 'node:crypto';
import vm from 'node:vm';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const UPLOAD = readFileSync(join(ROOT, 'apps-script', 'upload.gs'), 'utf8');
const CLEANUP = readFileSync(join(ROOT, 'apps-script', 'cleanup.gs'), 'utf8');
const SECRET = 'z'.repeat(40);
const ROOT_ID = '1gwMiPTDJzqYKevAZmscPvCzpM5937a8y';   // ROOT_FOLDER_ID / PARENT_FOLDER_ID in the scripts

// ---------------- fake Drive ----------------
let idSeq = 0, clock = Date.parse('2026-12-01T10:00:00Z');
const nodes = new Map();
class Node {
  constructor(name, parent, kind, extra = {}) {
    this.id = 'ID' + String(++idSeq).padStart(12, '0') + 'xxxxxxxx';
    this.name = name; this.parent = parent; this.kind = kind; this.trashed = false; this.children = []; this.created = clock; this.access = null;
    Object.assign(this, extra);
    nodes.set(this.id, this);
    if (parent) parent.children.push(this);
  }
}
const iter = (arr) => { let i = 0; return { hasNext: () => i < arr.length, next: () => arr[i++] }; };
const wrapFile = (n) => ({
  getId: () => n.id, getName: () => n.name, isTrashed: () => n.trashed, getMimeType: () => n.mime, getSize: () => n.size,
  getDateCreated: () => new Date(n.created), setSharing: (a) => { n.access = a; }, setTrashed: (v) => { n.trashed = v; }
});
const wrapFolder = (n) => ({
  getId: () => n.id, getName: () => n.name, isTrashed: () => n.trashed, getUrl: () => 'https://drive.google.com/drive/folders/' + n.id,
  getDateCreated: () => new Date(n.created), setTrashed: (v) => { n.trashed = v; }, setSharing: (a) => { n.access = a; },
  getParents: () => iter(n.parent ? [wrapFolder(n.parent)] : []),
  getFolders: () => iter(n.children.filter((c) => c.kind === 'folder').map(wrapFolder)),
  getFoldersByName: (nm) => iter(n.children.filter((c) => c.kind === 'folder' && c.name === nm).map(wrapFolder)),
  getFiles: () => iter(n.children.filter((c) => c.kind === 'file').map(wrapFile)),
  getFilesByName: (nm) => iter(n.children.filter((c) => c.kind === 'file' && c.name === nm).map(wrapFile)),
  createFolder: (nm) => wrapFolder(new Node(nm, n, 'folder')),
  createFile: (blob) => wrapFile(new Node(blob.name, n, 'file', { mime: blob.mime, size: blob.bytes.length, bytes: blob.bytes }))
});
const driveRoot = new Node('photobooth4u', null, 'folder'); driveRoot.id = ROOT_ID; nodes.set(ROOT_ID, driveRoot);

const b64url = (s) => Buffer.from(s).toString('base64url');
const sandbox = {
  console, JSON, Date, Math, parseInt, String, Error, RegExp, Array, Object, Number,
  DriveApp: {
    getFolderById: (id) => { const n = nodes.get(id); if (!n || n.kind !== 'folder') throw new Error('No item with the given ID could be found'); return wrapFolder(n); },
    Access: { ANYONE_WITH_LINK: 'ANYONE_WITH_LINK' }, Permission: { VIEW: 'VIEW' }
  },
  PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => (k === 'UPLOAD_SECRET' ? SECRET : null) }) },
  CacheService: (() => { const m = new Map(); return { getScriptCache: () => ({ get: (k) => m.get(k) || null, put: (k, v) => { m.set(k, v); } }) }; })(),
  LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
  ContentService: { createTextOutput: (t) => ({ text: t, setMimeType() { return this; } }), MimeType: { JSON: 'json' } },
  Utilities: {
    Charset: { UTF_8: 'utf8' },
    computeHmacSha256Signature: (data, key) => [...createHmac('sha256', key).update(data).digest()],
    base64EncodeWebSafe: (bytes) => Buffer.from(bytes).toString('base64url'),
    base64DecodeWebSafe: (s) => [...Buffer.from(s, 'base64url')],
    base64Decode: (s) => [...Buffer.from(s, 'base64')],
    newBlob: (bytes, mime, name) => ({ bytes, mime, name, getDataAsString: () => Buffer.from(bytes).toString('utf8') })
  },
  ScriptApp: { getProjectTriggers: () => [], newTrigger: () => ({}) },
  Logger: { log() {} }
};
vm.createContext(sandbox);
vm.runInContext(UPLOAD, sandbox, { filename: 'upload.gs' });
vm.runInContext(CLEANUP.replace(/^const /gm, 'var ').replace(/^let /gm, 'var '), sandbox, { filename: 'cleanup.gs' });
// the real script reads ROOT_FOLDER_ID as a plain var
assert.equal(sandbox.ROOT_FOLDER_ID, ROOT_ID);

const ticket = (p) => { const body = b64url(JSON.stringify({ exp: Date.now() + 3600000, ...p })); return body + '.' + createHmac('sha256', SECRET).update(body).digest('base64url'); };
const post = (obj) => JSON.parse(sandbox.doPost({ postData: { contents: JSON.stringify(obj) } }).text);
const upload = (t, filename, mimeType = 'image/jpeg', text = 'DATA') => post({ ticket: t, filename, mimeType, imageBase64: Buffer.from(text).toString('base64') });
const treeOf = (folder) => {
  const out = [];
  const walk = (n, prefix) => n.children.forEach((c) => { if (c.kind === 'folder') walk(c, prefix + c.name + '/'); else out.push(prefix + c.name); });
  walk(folder, '');
  return out.sort();
};

// ---------------- 1. uploads are sorted ----------------
const T = ticket({ f: 'Smith Wedding' });
const r1 = post({ ticket: T, resolveOnly: true });
assert.ok(r1.ok && r1.nextSessionNumber === 1, 'empty event starts at 1: ' + JSON.stringify(r1));
const event = [...nodes.values()].find((n) => n.name === 'Smith Wedding');
assert.ok(event && event.parent === driveRoot, 'event folder made under the root');
assert.deepEqual(event.children.filter((c) => c.kind === 'folder').map((c) => c.name), ['Prints'], 'setting the event up makes only the Prints folder (the one the guest QR waits for)');
const warmPrints = event.children.find((c) => c.name === 'Prints');

const files = [
  ['1_strip.jpg', 'image/jpeg'], ['1_strip_solo_1.jpg', 'image/jpeg'], ['1_strip_solo_2.jpg', 'image/jpeg'], ['1_strip_master.png', 'image/png'],
  ['2_gif.gif', 'image/gif'], ['2_gif.mp4', 'video/mp4'], ['2_strip.jpg', 'image/jpeg'], ['3_360.mp4', 'video/mp4'], ['4_guestbook.webm', 'video/webm'], ['5_strip_cam2.jpg', 'image/jpeg']
];
for (const [n, m] of files) { const r = upload(T, n, m); assert.ok(r.ok, n + ' uploaded: ' + JSON.stringify(r)); assert.ok(r.downloadUrl.includes(r.fileId)); assert.equal(r.folderName, 'Smith Wedding'); }
assert.deepEqual(treeOf(event), [
  '360 Videos/3_360.mp4', '360 Videos/4_guestbook.webm', 'GIFs/2_gif.gif', 'GIFs/2_gif.mp4', 'Masters/1_strip_master.png',
  'Prints/1_strip.jpg', 'Prints/2_strip.jpg', 'Prints/5_strip_cam2.jpg', 'Solo Shots/1_strip_solo_1.jpg', 'Solo Shots/1_strip_solo_2.jpg'
]);
assert.equal(event.children.filter((c) => c.kind === 'file').length, 0, 'nothing left flat in the event folder');
assert.equal(event.children.filter((c) => c.kind === 'folder').length, 5, 'one folder per type, none duplicated');
assert.equal(event.children.find((c) => c.name === 'Prints'), warmPrints, 'the first print reuses the Prints folder made at set-up');
const everyShared = [...nodes.values()].filter((n) => n.kind === 'file').every((n) => n.access === 'ANYONE_WITH_LINK');
assert.ok(everyShared, 'files stay shared with the link');
console.log('  OK uploads filed into Prints / Solo Shots / GIFs / 360 Videos / Masters');

// ---------------- 2. numbering sees files inside sub-folders (and old flat files) ----------------
assert.equal(post({ ticket: T, getNextNumber: true }).nextSessionNumber, 6, 'next number counts files in sub-folders');
const r2 = post({ ticket: T, resolveOnly: true });
assert.equal(r2.nextSessionNumber, 6);
assert.ok(r2.folderUrl.includes(event.id), 'folderUrl is still the event folder');
new Node('9_oldstrip.jpg', event, 'file', { mime: 'image/jpeg', size: 1 });          // an event saved before sorting
assert.equal(post({ ticket: T, getNextNumber: true }).nextSessionNumber, 10, 'old flat files still count');
console.log('  OK session numbering counts sub-folders and older flat files');

// ---------------- 3. folder reuse, Bonus subfolder tickets, trashed folder, switch off ----------------
const before = event.children.filter((c) => c.kind === 'folder').length;
upload(T, '10_strip.jpg');
assert.equal(event.children.filter((c) => c.kind === 'folder').length, before, 'later uploads reuse the folders');
const TB = ticket({ f: 'Smith Wedding', s: 'Bonus' });
upload(TB, '1_strip.jpg'); upload(TB, '1_strip_solo_1.jpg');
const bonus = event.children.find((c) => c.name === 'Bonus');
assert.deepEqual(treeOf(bonus), ['Prints/1_strip.jpg', 'Solo Shots/1_strip_solo_1.jpg'], 'Bonus session is sorted inside Bonus');
assert.equal(post({ ticket: TB, getNextNumber: true }).nextSessionNumber, 2, 'Bonus numbering is separate from the event');
// someone trashes the Prints folder in Drive: a new one is made instead of writing into the trash
event.children.find((c) => c.name === 'Prints').trashed = true;
upload(T, '11_strip.jpg');
assert.ok(event.children.some((c) => c.name === 'Prints' && !c.trashed && c.children.some((f) => f.name === '11_strip.jpg')), 'a trashed type folder is replaced');
sandbox.SORT_INTO_SUBFOLDERS = false;
upload(T, '12_strip.jpg');
assert.ok(event.children.some((c) => c.kind === 'file' && c.name === '12_strip.jpg'), 'switch off = old flat behaviour');
sandbox.SORT_INTO_SUBFOLDERS = true;
assert.ok(!post({ ticket: 'bad.ticket', filename: 'x.jpg', imageBase64: 'QQ==' }).ok, 'bad tickets are still refused');
console.log('  OK folders reused, Bonus sorted separately, trashed folder replaced, switch works');

// ---------------- 3b. a retried upload (reply was lost) does not save the file twice ----------------
{
  const a = upload(T, '20_strip_solo_1.jpg', 'image/jpeg', 'SAMEBYTES'), b = upload(T, '20_strip_solo_1.jpg', 'image/jpeg', 'SAMEBYTES');
  assert.ok(a.ok && b.ok && a.fileId === b.fileId, 'same name + same size = same file returned');
  const solo = event.children.find((c) => c.name === 'Solo Shots');
  assert.equal(solo.children.filter((c) => c.name === '20_strip_solo_1.jpg').length, 1, 'saved once');
  upload(T, '20_strip_solo_1.jpg', 'image/jpeg', 'OTHER-LENGTH-BYTES');
  assert.equal(solo.children.filter((c) => c.name === '20_strip_solo_1.jpg').length, 2, 'a different file with the same name is still kept');
}
console.log('  OK a retried upload is not saved twice');

// ---------------- 3c. set-up warm-up: Prints only, per ticket, switch-aware, never breaks the set-up ----------------
{
  const foldersOf = (n) => n.children.filter((c) => c.kind === 'folder').map((c) => c.name).sort();
  const eventOf = (name) => [...nodes.values()].find((n) => n.name === name && n.parent === driveRoot);

  // a Bonus ticket warms the Prints folder inside Bonus, not at event level
  const TW = ticket({ f: 'Warm Event' }), TWB = ticket({ f: 'Warm Event', s: 'Bonus' });
  assert.ok(post({ ticket: TW, resolveOnly: true }).ok);
  const warm = eventOf('Warm Event');
  assert.deepEqual(foldersOf(warm), ['Prints'], 'event set-up: Prints only');
  assert.ok(post({ ticket: TWB, resolveOnly: true }).ok);
  const warmBonus = warm.children.find((c) => c.name === 'Bonus');
  assert.deepEqual(foldersOf(warmBonus), ['Prints'], 'Bonus set-up: Prints inside Bonus');
  assert.deepEqual(foldersOf(warm), ['Bonus', 'Prints'], 'no extra type folders at event level from the Bonus set-up');

  // setting up again (second device, reload) does not make a second Prints folder
  post({ ticket: TW, resolveOnly: true }); post({ ticket: TW, resolveOnly: true });
  assert.equal(warm.children.filter((c) => c.name === 'Prints').length, 1, 'set-up twice = one Prints folder');

  // the warm-up must not change what set-up answers (number, name, link)
  const rw = post({ ticket: TW, resolveOnly: true });
  assert.ok(rw.ok && rw.nextSessionNumber === 1 && rw.folderName === 'Warm Event' && rw.folderUrl.includes(warm.id), 'set-up answer unchanged');

  // switch off = flat events stay flat: set-up makes no folder at all
  sandbox.SORT_INTO_SUBFOLDERS = false;
  assert.ok(post({ ticket: ticket({ f: 'Flat Event' }), resolveOnly: true }).ok);
  assert.deepEqual(foldersOf(eventOf('Flat Event')), [], 'switch off: set-up makes no sub-folder');
  sandbox.SORT_INTO_SUBFOLDERS = true;

  // a failing warm-up never stops the set-up; the first print then makes the folder as before
  const realCategoryFolder = sandbox.categoryFolder_;
  sandbox.categoryFolder_ = () => { throw new Error('Drive is having a moment'); };
  const rf = post({ ticket: ticket({ f: 'Fragile Event' }), resolveOnly: true });
  assert.ok(rf.ok && rf.nextSessionNumber === 1, 'set-up still answers when the warm-up fails: ' + JSON.stringify(rf));
  sandbox.categoryFolder_ = realCategoryFolder;
  const fragile = eventOf('Fragile Event');
  assert.deepEqual(foldersOf(fragile), [], 'nothing made when the warm-up failed');
  assert.ok(upload(ticket({ f: 'Fragile Event' }), '1_strip.jpg').ok);
  assert.deepEqual(treeOf(fragile), ['Prints/1_strip.jpg'], 'the first print makes the folder itself');
}
console.log('  OK set-up makes the Prints folder ahead of the first guest (and never breaks set-up)');

// ---------------- 3d. guests who said "OK to post on social media" (_OK-TO-POST in the name) get their own folder ----------------
{
  const TC = ticket({ f: 'Consent Event' });
  const names = ['1_strip_OK-TO-POST.jpg', '1_strip_OK-TO-POST_master.png', '1_strip_solo_1_OK-TO-POST.jpg', '1_gif_OK-TO-POST.gif',
    '2_strip_PRIVATE.jpg', '2_strip_solo_1_PRIVATE.jpg', '3_strip.jpg', '4_strip_cam2_OK-TO-POST.jpg'];
  for (const n of names) assert.ok(upload(TC, n, /\.png$/.test(n) ? 'image/png' : /\.gif$/.test(n) ? 'image/gif' : 'image/jpeg').ok, n + ' uploaded');
  const ce = [...nodes.values()].find((n) => n.name === 'Consent Event' && n.parent === driveRoot);
  const tree = treeOf(ce);
  for (const want of ['OK to post/1_strip_OK-TO-POST.jpg', 'OK to post/1_strip_solo_1_OK-TO-POST.jpg', 'OK to post/1_gif_OK-TO-POST.gif', 'OK to post/4_strip_cam2_OK-TO-POST.jpg',
    'Masters/1_strip_OK-TO-POST_master.png', 'Prints/2_strip_PRIVATE.jpg', 'Solo Shots/2_strip_solo_1_PRIVATE.jpg', 'Prints/3_strip.jpg']) {
    assert.ok(tree.includes(want), 'filed as ' + want + ' (got ' + JSON.stringify(tree) + ')');
  }
  assert.ok(!tree.some((t) => t.startsWith('Prints/') && /OK-TO-POST/.test(t)), 'no OK-TO-POST file is left in Prints');
  // numbering must see the OK-to-post folder, otherwise number 4 would be handed out again
  assert.equal(post({ ticket: TC, getNextNumber: true }).nextSessionNumber, 5, 'session numbering counts the OK to post folder');
  // the online gallery still lists them (it reads every sub-folder)
  const gl = sandbox.listGallery_(ce.id);
  assert.ok(gl.ok && gl.files.some((f) => f.name === '4_strip_cam2_OK-TO-POST.jpg'), 'gallery lists OK to post files');
  // switch off = flat
  sandbox.SORT_INTO_SUBFOLDERS = false;
  upload(TC, '5_strip_OK-TO-POST.jpg');
  assert.ok(ce.children.some((c) => c.kind === 'file' && c.name === '5_strip_OK-TO-POST.jpg'), 'switch off: still flat');
  sandbox.SORT_INTO_SUBFOLDERS = true;
}
console.log('  OK _OK-TO-POST files go into the OK to post folder, numbering and gallery still see them');

// ---------------- 4. cleanup still sees photos inside sub-folders ----------------
const DAY = 86400000;
function ageEvent(name, days, opts = {}) {
  const f = new Node(name, driveRoot, 'folder'); f.created = clock - 90 * DAY;
  for (const sub of opts.subs || ['Prints']) {
    const s = new Node(sub, f, 'folder'); s.created = f.created;
    const file = new Node('1_strip.jpg', s, 'file', { mime: 'image/jpeg', size: 1 }); file.created = clock - days * DAY;
  }
  return f;
}
sandbox.Date.now = undefined;                                   // cleanup uses Date.now(): freeze to the fake clock
const RealDate = Date;
sandbox.Date = class extends RealDate { static now() { return clock; } };
const fresh = ageEvent('Fresh Event', 3, { subs: ['Prints', 'Solo Shots'] });
const stale = ageEvent('Stale Event', 9, { subs: ['Prints', 'Masters'] });
const onlyBonus = new Node('Bonus Only Event', driveRoot, 'folder'); onlyBonus.created = clock - 20 * DAY;
{ const b = new Node('Bonus', onlyBonus, 'folder'); b.created = clock - 20 * DAY; const p = new Node('Prints', b, 'folder'); const f = new Node('1_strip.jpg', p, 'file', { mime: 'image/jpeg', size: 1 }); f.created = clock - 20 * DAY; }
const smith = event;  // photos "created" at the fake clock = today
sandbox.deleteExpiredFolders();
assert.equal(fresh.trashed, false, 'a 3-day-old event with photos only in sub-folders is kept');
assert.equal(stale.trashed, true, 'a 9-day-old event with photos only in sub-folders is trashed after 7 days (not kept 60)');
assert.equal(smith.trashed, false, 'today\'s event is kept');
assert.equal(onlyBonus.children.find((c) => c.name === 'Bonus').trashed, true, 'old Bonus folder is trashed');
assert.equal(onlyBonus.trashed, false, 'event with only Bonus photos is not trashed before 60 days');
console.log('  OK cleanup: newest photo is found inside sub-folders, Bonus still ignored');

console.log('upload sub-folders: all checks passed');
