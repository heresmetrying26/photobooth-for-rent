// "Also send to my email" (Setup > Share, online mode): the event folder is shared with the client's Google account AND the client
// is emailed the online gallery link.
//  A. the REAL apps-script/upload.gs against a fake Google Drive and a fake mailbox: the event folder is shared with the client's
//     address as a viewer once, at set-up only (never during a guest's upload), with limits, and a Google error never stops the
//     set-up; the gallery link email goes out once per event folder and address, also to an address Google cannot share with;
//  B. the REAL netlify/functions/ticket.mjs: the address (and the site address for the link) goes into the signed ticket for paid
//     codes only (never trial / admin preview);
//  C. the booth page has the field and saves it with the setup;
//  D. the booth script, run in a fake page: what it sends and what it tells the operator.
// Run: node scripts/test-share-email.mjs
import { strict as assert } from 'node:assert';
import { readFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createHmac, createHash, generateKeyPairSync } from 'node:crypto';
import vm from 'node:vm';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const UPLOAD = readFileSync(join(ROOT, 'apps-script', 'upload.gs'), 'utf8');
const SECRET = 'z'.repeat(40);
const ROOT_ID = '1gwMiPTDJzqYKevAZmscPvCzpM5937a8y';

// ---------------- A. the relay ----------------
let idSeq = 0;
const nodes = new Map();
const calls = { addViewer: [] };
class Node {
  constructor(name, parent, kind, extra = {}) {
    this.id = 'ID' + String(++idSeq).padStart(12, '0') + 'xxxxxxxx';
    this.name = name; this.parent = parent; this.kind = kind; this.trashed = false; this.children = []; this.created = Date.now(); this.access = null;
    this.viewers = []; this.editors = []; this.owner = 'owner@photobooth.test'; this.description = '';
    Object.assign(this, extra);
    nodes.set(this.id, this);
    if (parent) parent.children.push(this);
  }
}
const iter = (arr) => { let i = 0; return { hasNext: () => i < arr.length, next: () => arr[i++] }; };
const user = (email) => ({ getEmail: () => email });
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
  createFile: (blob) => wrapFile(new Node(blob.name, n, 'file', { mime: blob.mime, size: blob.bytes.length, bytes: blob.bytes })),
  // sharing with people (a link share is NOT in these lists, like in Drive)
  getViewers: () => n.viewers.map(user), getEditors: () => n.editors.map(user), getOwner: () => user(n.owner),
  getDescription: () => n.description, setDescription: (d) => { n.description = d; },
  addViewer: (email) => {
    calls.addViewer.push({ folder: n.name, email });
    if (/^fail@/.test(email)) throw new Error('Exception: Invalid argument: ' + email);
    if (!n.viewers.includes(email)) n.viewers.push(email);
  }
});
const driveRoot = new Node('photobooth4u', null, 'folder'); driveRoot.id = ROOT_ID; nodes.set(ROOT_ID, driveRoot);

let cacheMap = new Map();
const mailState = { sent: [], quota: 100, fail: false };   // the fake mailbox of the script's Google account
const b64url = (s) => Buffer.from(s).toString('base64url');
const sandbox = {
  console, JSON, Date, Math, parseInt, String, Error, RegExp, Array, Object, Number,
  DriveApp: {
    getFolderById: (id) => { const n = nodes.get(id); if (!n || n.kind !== 'folder') throw new Error('No item with the given ID could be found'); return wrapFolder(n); },
    Access: { ANYONE_WITH_LINK: 'ANYONE_WITH_LINK' }, Permission: { VIEW: 'VIEW' }
  },
  PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => (k === 'UPLOAD_SECRET' ? SECRET : null) }) },
  CacheService: { getScriptCache: () => ({ get: (k) => cacheMap.get(k) || null, put: (k, v) => { cacheMap.set(k, v); } }) },
  LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
  MailApp: {
    getRemainingDailyQuota: () => mailState.quota,
    sendEmail: (o) => { if (mailState.fail) throw new Error('Exception: Service invoked too many times for one day: email.'); mailState.sent.push(o); }
  },
  ContentService: { createTextOutput: (t) => ({ text: t, setMimeType() { return this; } }), MimeType: { JSON: 'json' } },
  Utilities: {
    Charset: { UTF_8: 'utf8' }, DigestAlgorithm: { SHA_256: 'sha256' },
    computeHmacSha256Signature: (data, key) => [...createHmac('sha256', key).update(data).digest()],
    computeDigest: (alg, text) => [...createHash('sha256').update(String(text)).digest()],
    base64EncodeWebSafe: (bytes) => Buffer.from(bytes).toString('base64url'),
    base64DecodeWebSafe: (s) => [...Buffer.from(s, 'base64url')],
    base64Decode: (s) => [...Buffer.from(s, 'base64')],
    newBlob: (bytes, mime, name) => ({ bytes, mime, name, getDataAsString: () => Buffer.from(bytes).toString('utf8') })
  }
};
vm.createContext(sandbox);
vm.runInContext(UPLOAD, sandbox, { filename: 'upload.gs' });

const ticket = (p) => { const body = b64url(JSON.stringify({ exp: Date.now() + 3600000, ...p })); return body + '.' + createHmac('sha256', SECRET).update(body).digest('base64url'); };
const post = (obj) => JSON.parse(sandbox.doPost({ postData: { contents: JSON.stringify(obj) } }).text);
const eventNode = (name) => [...nodes.values()].find((n) => n.name === name && n.kind === 'folder');

// A1. no address in the ticket: nothing is shared and the answer has no "share"
{
  const r = post({ ticket: ticket({ f: 'Plain Event' }), resolveOnly: true });
  assert.ok(r.ok && r.share === undefined, 'no email = no share key: ' + JSON.stringify(r));
  assert.equal(calls.addViewer.length, 0, 'nobody was added');
}
console.log('  OK no email in the ticket: nothing is shared');

// A2. the address is shared once, as a viewer, at set-up (lower-cased); the link share stays
const T = ticket({ f: 'Smith Wedding', e: 'Client@Gmail.com' });
{
  const r = post({ ticket: T, resolveOnly: true });
  assert.ok(r.ok && r.share && r.share.ok && r.share.shared === true, 'shared: ' + JSON.stringify(r));
  const ev = eventNode('Smith Wedding');
  assert.deepEqual(ev.viewers, ['client@gmail.com'], 'viewer, lower-cased');
  assert.deepEqual(ev.editors, [], 'never an editor');
  assert.equal(ev.access, 'ANYONE_WITH_LINK', 'the link share is untouched');
  assert.equal(r.nextSessionNumber, 1, 'set-up still returns the session number');
  assert.ok(r.folderUrl.includes(ev.id), 'set-up still returns the folder link');
}
console.log('  OK event folder shared once, as a viewer, at set-up');

// A3. again: nothing new (answer cache), and after the cache is gone the viewer list is checked instead
{
  const r = post({ ticket: T, resolveOnly: true });
  assert.ok(r.share.ok && r.share.already === true && !r.share.shared, 'second set-up = already shared');
  assert.equal(calls.addViewer.length, 1, 'added only once');
  cacheMap = new Map();
  const r2 = post({ ticket: T, resolveOnly: true });
  assert.ok(r2.share.ok && r2.share.already === true, 'already shared, found from the viewer list');
  assert.equal(calls.addViewer.length, 1, 'still added only once after the cache was cleared');
}
console.log('  OK sharing again does nothing');

// A4. a guest's upload never shares (it would slow the QR), even with the address in the ticket
{
  const T2 = ticket({ f: 'Quick Event', e: 'client@gmail.com' });
  const before = calls.addViewer.length;
  const u = post({ ticket: T2, filename: '1_strip.jpg', mimeType: 'image/jpeg', imageBase64: Buffer.from('DATA').toString('base64') });
  assert.ok(u.ok, 'upload works: ' + JSON.stringify(u));
  assert.equal(calls.addViewer.length, before, 'the upload shared nothing');
  assert.deepEqual(eventNode('Quick Event').viewers, [], 'folder not shared by an upload');
  const r = post({ ticket: T2, resolveOnly: true });
  assert.ok(r.share.shared === true, 'set-up shares it');
  assert.deepEqual(eventNode('Quick Event').viewers, ['client@gmail.com']);
}
console.log('  OK uploads never share; set-up does');

// A5. a bad address, an owner address, and a Google error: set-up still works, the answer says why
{
  const bad = post({ ticket: ticket({ f: 'Bad Mail Event', e: 'not an email' }), resolveOnly: true });
  assert.ok(bad.ok && bad.share && bad.share.ok === false && /look right/.test(bad.share.error), 'bad address: ' + JSON.stringify(bad));
  const own = post({ ticket: ticket({ f: 'Owner Mail Event', e: 'OWNER@photobooth.test' }), resolveOnly: true });
  assert.ok(own.ok && own.share.ok && own.share.already === true, 'the owner already has access: ' + JSON.stringify(own));
  const fail = post({ ticket: ticket({ f: 'Google Says No', e: 'fail@example.com' }), resolveOnly: true });
  assert.ok(fail.ok && fail.nextSessionNumber === 1 && fail.share.ok === false && /Google would not share/.test(fail.share.error), 'Google error is reported, set-up still ok: ' + JSON.stringify(fail));
  const up = post({ ticket: ticket({ f: 'Google Says No', e: 'fail@example.com' }), filename: '1_strip.jpg', mimeType: 'image/jpeg', imageBase64: Buffer.from('X').toString('base64') });
  assert.ok(up.ok, 'uploads still work');
}
console.log('  OK bad address / owner address / Google error never stop the set-up');

// A6. limits: per address and in total, per 6 hours
{
  cacheMap = new Map();
  const results = [];
  for (let i = 1; i <= 8; i++) results.push(post({ ticket: ticket({ f: 'Lifetime Event ' + i, e: 'busy@example.com' }), resolveOnly: true }).share);
  assert.equal(results.filter((s) => s.shared).length, sandbox.SHARE_MAX_PER_EMAIL, 'only ' + sandbox.SHARE_MAX_PER_EMAIL + ' new shares per address');
  assert.ok(results.slice(sandbox.SHARE_MAX_PER_EMAIL).every((s) => !s.ok && /Too many/.test(s.error)), 'the rest are refused in plain words');
  assert.ok(post({ ticket: ticket({ f: 'Lifetime Event 1', e: 'busy@example.com' }), resolveOnly: true }).share.already, 'a folder already shared still answers "already"');
  cacheMap = new Map();
  sandbox.SHARE_MAX_TOTAL = 3;
  const total = [];
  for (let i = 1; i <= 5; i++) total.push(post({ ticket: ticket({ f: 'Total Event ' + i, e: 'p' + i + '@example.com' }), resolveOnly: true }).share);
  assert.equal(total.filter((s) => s.shared).length, 3, 'only 3 new shares in all');
  assert.ok(total.slice(3).every((s) => !s.ok && /Too many/.test(s.error)));
}
console.log('  OK limits per address and in total');

// A7. the gallery link email: once per event folder and address, at set-up only, link from the signed site address
{
  cacheMap = new Map(); sandbox.SHARE_MAX_TOTAL = 40;   // A6 left both limits used up
  const SITE = 'https://photobooth4u.netlify.app';
  const mails = () => mailState.sent;
  const setUp = (f, e, u) => post({ ticket: ticket({ f, e, u }), resolveOnly: true });

  // a. the email: to the lower-cased address, the gallery link of the event folder, the event name escaped in the HTML
  const before = mails().length;
  const r = setUp('Mail & Co <Party>', 'Client@Gmail.com', SITE);
  const ev = eventNode('Mail & Co <Party>');
  assert.ok(r.ok && r.share.ok && r.mail && r.mail.ok && r.mail.sent === true, 'gallery link emailed: ' + JSON.stringify(r));
  assert.equal(mails().length, before + 1, 'one email');
  const m = mails()[mails().length - 1];
  assert.equal(m.to, 'client@gmail.com');
  assert.equal(m.name, 'photobooth4u');
  assert.equal(m.subject, 'Your photo gallery: Mail & Co <Party>');
  const link = SITE + '/g/' + ev.id;
  assert.ok(m.body.includes(link) && m.htmlBody.includes(link), 'both versions carry the gallery link of the event folder');
  assert.ok(m.htmlBody.includes('Mail &amp; Co &lt;Party&gt;') && !m.htmlBody.includes('<Party>'), 'the event name is escaped in the HTML');
  assert.ok(/Shared with me/.test(m.body) && /Shared with me/.test(m.htmlBody), 'tells them the Drive folder was shared');
  assert.ok(/7 days/.test(m.body) && /7 days/.test(m.htmlBody), 'tells them the photos are removed after 7 days');
  assert.ok(ev.description.includes('Gallery link emailed to ') && !/gmail|client/i.test(ev.description), 'a marker is kept in the folder description, without the address');

  // b. once per folder and address: again = nothing, even after the answer cache is gone (the marker is in the folder)
  const again = setUp('Mail & Co <Party>', 'client@gmail.com', SITE);
  assert.ok(again.mail.ok && again.mail.already === true && mails().length === before + 1, 'second set-up: no second email');
  cacheMap = new Map();
  assert.ok(setUp('Mail & Co <Party>', 'client@gmail.com', SITE).mail.already && mails().length === before + 1, 'still none after the cache is gone');
  // c. another address on the same folder gets its own email
  const other = setUp('Mail & Co <Party>', 'friend@example.com', SITE);
  assert.ok(other.mail.sent && mails().length === before + 2 && mails()[mails().length - 1].to === 'friend@example.com', 'a new address gets its own email');
  assert.equal(ev.description.split('\n').length, 2, 'one marker per address');

  // d. the site address comes from the ticket, but only a photobooth4u address is used
  const cases = [
    [SITE, SITE], ['https://photobooth4u.com', 'https://photobooth4u.com'], ['https://x.photobooth4u.com/', 'https://x.photobooth4u.com'],
    ['https://evil.example/phish', SITE], ['http://photobooth4u.netlify.app', SITE], ['https://photobooth4u.netlify.app.evil.example', SITE],
    ['javascript:alert(1)', SITE], [undefined, SITE]
  ];
  cases.forEach(([u, base], i) => {
    const f = 'Site Event ' + i, x = setUp(f, 'site' + i + '@example.com', u);
    assert.ok(x.mail && x.mail.sent, 'emailed for ' + u);
    const got = mails()[mails().length - 1];
    assert.ok(got.body.includes('\n' + base + '/g/' + eventNode(f).id + '\n'), 'link for ' + u + ' is ' + base + ': ' + got.body.split('\n')[4]);
    assert.ok(!/evil|javascript/.test(got.body + got.htmlBody), 'nothing from a foreign address ends up in the email');
  });

  // e. an address Google cannot share with still gets the email (without the Drive sentence), and only once
  const ng = setUp('Not Google Event', 'fail@example.com', SITE);
  assert.ok(ng.ok && ng.share.ok === false && ng.share.reason === 'google' && ng.mail && ng.mail.sent === true, 'emailed although Google refused: ' + JSON.stringify(ng));
  const nm = mails()[mails().length - 1];
  assert.ok(nm.to === 'fail@example.com' && !/Shared with me/.test(nm.body) && !/Shared with me/.test(nm.htmlBody), 'no Drive sentence when the folder was not shared');
  const n1 = mails().length;
  setUp('Not Google Event', 'fail@example.com', SITE);
  assert.equal(mails().length, n1, 'still one email, although the share keeps failing');

  // f. a bad address gets no email, and neither does an address the limits stopped
  const nb = mails().length;
  const bad = setUp('Bad Address Event', 'not an email', SITE);
  assert.ok(bad.ok && bad.share.ok === false && bad.mail === undefined && mails().length === nb, 'bad address: no email');
  cacheMap = new Map();
  const cap = [];
  for (let i = 1; i <= 8; i++) cap.push(setUp('Cap Event ' + i, 'cap@example.com', SITE));
  assert.equal(mails().filter((x) => x.to === 'cap@example.com').length, sandbox.SHARE_MAX_PER_EMAIL, 'the limit stops the emails too');
  assert.ok(cap.slice(sandbox.SHARE_MAX_PER_EMAIL).every((x) => x.share.reason === 'limit' && x.mail === undefined), 'limited = no email, answered in plain words');

  // g. the daily email quota: the last MAIL_RESERVE emails are kept for "Forgot your code?"; nothing is marked, so it is sent later
  mailState.quota = sandbox.MAIL_RESERVE;
  const nq = mails().length;
  const q1 = setUp('Quota Event', 'quota@example.com', SITE);
  assert.ok(q1.ok && q1.share.shared === true && q1.mail.ok === false && /almost used up/.test(q1.mail.error) && mails().length === nq, 'quota: not sent, says why: ' + JSON.stringify(q1));
  assert.equal(eventNode('Quota Event').description, '', 'nothing is marked when nothing was sent');
  mailState.quota = 100;
  const q2 = setUp('Quota Event', 'quota@example.com', SITE);
  assert.ok(q2.share.already === true && q2.mail.sent === true && mails().length === nq + 1, 'sent at the next set-up once the quota is back');

  // h. a failing send never stops the set-up, and the marker is taken back so the next set-up sends it
  mailState.fail = true;
  const f1 = setUp('Mail Fails Event', 'fails@example.com', SITE);
  assert.ok(f1.ok && f1.share.ok && f1.mail.ok === false && /could not be sent/.test(f1.mail.error) && f1.nextSessionNumber === 1, 'send failure reported, set-up fine: ' + JSON.stringify(f1));
  assert.equal(eventNode('Mail Fails Event').description, '', 'the marker is taken back when the email fails');
  mailState.fail = false;
  assert.ok(setUp('Mail Fails Event', 'fails@example.com', SITE).mail.sent === true, 'sent at the next set-up');

  // i. never during a guest's upload, never without an address
  const nu = mails().length;
  const up = post({ ticket: ticket({ f: 'Upload Mail Event', e: 'up@example.com', u: SITE }), filename: '1_strip.jpg', mimeType: 'image/jpeg', imageBase64: Buffer.from('D').toString('base64') });
  assert.ok(up.ok && mails().length === nu, 'a guest upload sends no email');
  const plain = post({ ticket: ticket({ f: 'Plain Mail Event' }), resolveOnly: true });
  assert.ok(plain.ok && plain.mail === undefined && plain.share === undefined && mails().length === nu, 'no address = no email');
}
console.log('  OK gallery link email: once per event and address, from our own site address, quota reserve, never on uploads');

// ---------------- B. the ticket server ----------------
const url = (p) => pathToFileURL(join(ROOT, p)).href;
const { BlobsServer } = await import(url('node_modules/@netlify/blobs/dist/server.js'));
const dir = mkdtempSync(join(tmpdir(), 'pb-blobs-share-email-'));
const server = new BlobsServer({ directory: dir, token: 'test-token', port: 0, logger: () => {} });
const { port } = await server.start();
const { privateKey } = generateKeyPairSync('ed25519');
process.env.PB_LICENSE_KEY = privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64');
process.env.NETLIFY_BLOBS_CONTEXT = Buffer.from(JSON.stringify({ edgeURL: 'http://localhost:' + port, uncachedEdgeURL: 'http://localhost:' + port, token: 'test-token', siteID: 'test-site' })).toString('base64');
process.env.ADMIN_PASSWORD = 'test-admin-pw';
process.env.TOKEN_SECRET = 'x'.repeat(40);
process.env.UPLOAD_SECRET = SECRET;
process.env.URL = 'https://photobooth4u.netlify.app';
const core = await import(url('netlify/lib/core.mjs'));
const admin = (await import(url('netlify/functions/admin.mjs'))).default;
const redeem = (await import(url('netlify/functions/redeem.mjs'))).default;
const ticketFn = (await import(url('netlify/functions/ticket.mjs'))).default;
const ctx = { ip: '9.9.9.9' };
const call = async (fn, body, token) => {
  const r = await fn(new Request('http://x/api', { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify(body) }), ctx);
  return { status: r.status, ...(await r.json()) };
};
const payloadOf = (t) => JSON.parse(Buffer.from(t.split('.')[0], 'base64url').toString('utf8'));

const login = await call(admin, { action: 'login', password: 'test-admin-pw' });
const AT = login.token;
assert.ok(AT, 'admin login');
const made = (await call(admin, { action: 'create', days: 3, label: 'Sofia Wedding', folderName: 'Sofia Wedding', maxDevices: 1 }, AT)).created[0];
const red = await call(redeem, { code: made.code, deviceId: 'web-share-1' });
assert.ok(red.token, 'redeemed: ' + JSON.stringify(red));
const rental = { token: red.token, deviceId: 'web-share-1', folderKey: 'Sofia Wedding' };

{
  const t = await call(ticketFn, { ...rental, shareEmail: ' Client@Gmail.com ' });
  assert.ok(t.status === 200 && t.ticket, 'ticket ok: ' + JSON.stringify(t));
  assert.equal(t.shareEmail, 'client@gmail.com', 'the booth is told the address that went in');
  assert.equal(payloadOf(t.ticket).e, 'client@gmail.com', 'the address is inside the signed ticket');
  assert.equal(payloadOf(t.ticket).f, 'Sofia Wedding');
  assert.equal(payloadOf(t.ticket).u, 'https://photobooth4u.netlify.app', 'the site address for the gallery link is signed into the ticket');
  const none = await call(ticketFn, rental);
  assert.ok(none.ok && none.shareEmail === '' && !('e' in payloadOf(none.ticket)), 'no address asked = none in the ticket');
  assert.ok(!('u' in payloadOf(none.ticket)), 'no address = no site address either');
  delete process.env.URL;
  const viaHost = await call(ticketFn, { ...rental, shareEmail: 'client@gmail.com' });
  assert.equal(payloadOf(viaHost.ticket).u, 'http://x', 'without the site setting, the address the booth called is used');
  process.env.URL = 'https://photobooth4u.netlify.app';
  for (const bad of ['nope', 'a@b', 'x y@gmail.com', '<a@b.com>', 'a'.repeat(300) + '@gmail.com', 42, {}]) {
    const r = await call(ticketFn, { ...rental, shareEmail: bad });
    assert.ok(r.ok && r.shareEmail === '' && !('e' in payloadOf(r.ticket)), 'bad address ignored: ' + JSON.stringify(bad));
  }
}
console.log('  OK paid code: address goes into the signed ticket, bad ones are dropped');

{
  const trial = core.sign({ t: 'trial', exp: Date.now() + 3600000, f: 'Trial test shots ABC123' });
  const t = await call(ticketFn, { token: trial, deviceId: 'd', folderKey: 'Trial test shots ABC123', shareEmail: 'victim@gmail.com' });
  assert.ok(t.status === 200 && t.ticket, 'trial ticket still works: ' + JSON.stringify(t));
  assert.equal(t.shareEmail, '', 'trial code: address dropped');
  assert.ok(!('e' in payloadOf(t.ticket)) && !('u' in payloadOf(t.ticket)), 'trial ticket carries no address');
  const pv = await call(admin, { action: 'preview-token', code: made.code }, AT);   // the owner opening a client's booth from Admin
  assert.ok(pv.token, 'preview token: ' + JSON.stringify(pv));
  const p = await call(ticketFn, { token: pv.token, deviceId: 'd', folderKey: 'Sofia Wedding · Preview', shareEmail: 'victim@gmail.com' });   // Admin preview uses "<folder> · <event>"
  assert.ok(p.status === 200 && p.ticket, 'admin-preview ticket still works: ' + JSON.stringify(p));
  assert.equal(p.shareEmail, '', 'admin preview: address dropped');
  assert.ok(!('e' in payloadOf(p.ticket)), 'admin-preview ticket carries no address');
}
console.log('  OK trial and admin-preview codes never carry an address');

// ---------------- C. the booth page ----------------
for (const rel of ['protected/src/booth.src.html', 'protected/booth.html']) {
  const html = readFileSync(join(ROOT, rel), 'utf8');
  assert.ok(/id="shareEmailBox"[^>]*class="[^"]*"|class="sub-group web-only" id="shareEmailBox"/.test(html), rel + ': share box is there');
  assert.ok(/class="sub-group web-only" id="shareEmailBox"/.test(html), rel + ': box is online-only (hidden on the offline laptop / tablet)');
  assert.ok(html.includes('id="shareEmailInput"'), rel + ': email field');
  assert.ok(html.includes('Also send to my email (optional)'), rel + ': the box says the gallery link is emailed');
  assert.ok(/body: JSON\.stringify\(\{ token, deviceId, folderKey: key, shareEmail: em \|\| undefined \}\)/.test(html), rel + ': ticket request carries the address');
  assert.ok(/shareEmail: shareEmail,/.test(html), rel + ': address is saved with the setup');
  assert.ok(/s\.shareEmail !== undefined/.test(html), rel + ': address is restored from the saved setup');
}
console.log('  OK booth page has the field and saves it with the setup');

// ---------------- D. the booth script itself, run in a fake page (website booth, online) ----------------
// Boots the real built booth script like test-booth-startup.mjs does, then types an address in the field and checks what the
// booth sends and what it tells the operator. The Drive relay and /api/ticket are stubs here.
{
  const built = readFileSync(join(ROOT, 'protected', 'booth.html'), 'utf8');
  const scripts = [];
  const sre = /<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi;
  let sm;
  while ((sm = sre.exec(built))) if (!/src\s*=/.test(sm[0].slice(0, sm[0].indexOf('>')))) scripts.push(sm[1]);

  const makeEl = (tag = 'div', id = '', parent = null) => {
    const attrs = {}, styleProps = {};
    const style = new Proxy({ setProperty(k, v) { styleProps[k] = String(v); }, getPropertyValue(k) { return styleProps[k] || ''; }, removeProperty(k) { delete styleProps[k]; } },
      { get: (t, p) => (p in t ? t[p] : (styleProps[p] || '')), set: (t, p, v) => { styleProps[p] = v; return true; } });
    const classList = { _set: new Set(), add(...a) { a.forEach((x) => this._set.add(x)); }, remove(...a) { a.forEach((x) => this._set.delete(x)); },
      toggle(x, f) { if (f === undefined) { if (this._set.has(x)) { this._set.delete(x); return false; } this._set.add(x); return true; } if (f) this._set.add(x); else this._set.delete(x); return !!f; }, contains(x) { return this._set.has(x); } };
    const ctx2d = new Proxy({}, { get: (t, p) => p === 'canvas' ? el : p === 'measureText' ? () => ({ width: 10 })
      : (p === 'getImageData' || p === 'createImageData') ? (a, b, c, d) => { const w = c || a || 1, h = d || b || 1; return { data: new Uint8ClampedArray(Math.max(4, w * h * 4)), width: w, height: h }; }
      : (p === 'createLinearGradient' || p === 'createRadialGradient') ? () => ({ addColorStop() {} }) : () => {} });
    const el = {
      tagName: tag.toUpperCase(), id, value: '', textContent: '', innerHTML: '', hidden: false, checked: false, disabled: false,
      width: 300, height: 150, clientWidth: 810, clientHeight: 1080, offsetWidth: 810, offsetHeight: 1080, offsetParent: parent,
      scrollWidth: 810, scrollHeight: 1080, style, classList, dataset: {}, children: [], childNodes: [], options: [], files: [],
      parentNode: parent, parentElement: parent, nextSibling: null, nextElementSibling: null, previousSibling: null, previousElementSibling: null,
      firstChild: null, firstElementChild: null, lastChild: null,
      addEventListener(ev, fn) { (this._listeners = this._listeners || {})[ev] = (this._listeners[ev] || []).concat(fn); },
      removeEventListener(ev, fn) { if (this._listeners && this._listeners[ev]) this._listeners[ev] = this._listeners[ev].filter((f) => f !== fn); },
      dispatchEvent(e) { const list = (this._listeners && this._listeners[e && e.type]) || []; list.forEach((f) => f.call(this, e)); return true; },
      setAttribute(k, v) { attrs[k] = String(v); }, getAttribute(k) { return attrs[k] ?? null; }, removeAttribute(k) { delete attrs[k]; }, hasAttribute(k) { return k in attrs; },
      appendChild(c) { if (c && typeof c === 'object') { c.parentNode = el; c.parentElement = el; this.children.push(c); } return c; },
      append(...a) { a.forEach((c) => this.appendChild(c)); }, prepend(...a) { a.forEach((c) => this.appendChild(c)); },
      before() {}, after() {}, insertBefore(c) { return this.appendChild(c); }, insertAdjacentHTML() {}, insertAdjacentElement() {},
      removeChild(c) { return c; }, remove() {}, replaceWith() {}, replaceChildren() { this.children = []; },
      cloneNode() { return makeEl(tag, '', parent); }, focus() {}, blur() {}, click() {}, select() {}, scrollIntoView() {},
      closest() { return makeEl('div', '', parent); }, matches() { return false; }, contains() { return false; },
      getBoundingClientRect() { return { left: 0, top: 0, right: 810, bottom: 1080, width: 810, height: 1080 }; },
      getContext() { return ctx2d; }, toDataURL() { return 'data:image/png;base64,AA=='; }, toBlob(cb) { cb && cb(new Blob()); },
      play() { return Promise.resolve(); }, pause() {}, querySelector() { return makeEl('div', '', parent); }, querySelectorAll() { return []; }
    };
    return el;
  };
  const boot = (relay) => {
    const ls = { pb_token: 'TOKEN', pb_device: 'DEV1' };
    const body = makeEl('body'); body.parentNode = body; body.parentElement = body;
    const byId = new Map();
    const getById = (id) => { if (!byId.has(id)) byId.set(id, makeEl('div', id, body)); return byId.get(id); };
    const doc = {
      documentElement: makeEl('html', '', body), body, head: makeEl('head', '', body), hidden: false, visibilityState: 'visible', readyState: 'complete', activeElement: body, cookie: '',
      fonts: { ready: Promise.resolve(), load: () => Promise.resolve([]), add() {} }, write() {},
      getElementById: getById, querySelector: () => makeEl('div', '', body), querySelectorAll: () => [], getElementsByTagName: () => [], getElementsByClassName: () => [],
      createElement: (t) => makeEl(t, '', body), createElementNS: (_n, t) => makeEl(t, '', body), createDocumentFragment: () => makeEl('fragment', '', body),
      createTextNode: (t) => ({ textContent: t }), createComment: (t) => ({ textContent: t, parentNode: body }),
      addEventListener(ev, fn) { (this._listeners = this._listeners || {})[ev] = (this._listeners[ev] || []).concat(fn); }, removeEventListener() {},
      dispatchEvent(e) { const list = (this._listeners && this._listeners[e && e.type]) || []; list.forEach((f) => f.call(this, e)); return true; }, execCommand() { return false; }
    };
    const sent = { ticket: [], relay: [] };
    const reply = (obj) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(obj), text: () => Promise.resolve(JSON.stringify(obj)) });
    const fetchStub = (u, init) => {
      const b = init && init.body ? (() => { try { return JSON.parse(init.body); } catch { return {}; } })() : {};
      if (String(u).startsWith('/api/ticket')) { sent.ticket.push(b); return reply(relay.ticket(b)); }
      if (/script\.google\.com/.test(String(u))) { sent.relay.push(b); return reply(relay.drive(b)); }
      return Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve({}), text: () => Promise.resolve('') });
    };
    const win = {
      document: doc,
      location: { protocol: 'https:', hostname: 'photobooth4u.netlify.app', host: 'photobooth4u.netlify.app', port: '', origin: 'https://photobooth4u.netlify.app', pathname: '/', search: '', hash: '', href: 'https://photobooth4u.netlify.app/' },
      navigator: { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0.0.0', platform: 'Win32', maxTouchPoints: 0, hardwareConcurrency: 4, onLine: true, mediaDevices: { enumerateDevices: () => Promise.resolve([]), getUserMedia: () => Promise.reject(new Error('no')), addEventListener() {} }, sendBeacon: () => true, clipboard: { writeText: () => Promise.resolve() } },
      screen: { width: 1920, height: 1080 }, innerWidth: 1920, innerHeight: 1080, devicePixelRatio: 1,
      localStorage: { getItem: (k) => (k in ls ? ls[k] : null), setItem: (k, v) => { ls[k] = String(v); }, removeItem: (k) => { delete ls[k]; }, key: (i) => Object.keys(ls)[i] || null, get length() { return Object.keys(ls).length; } },
      sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
      performance: { now: () => Date.now() }, matchMedia: () => ({ matches: false, addEventListener() {}, addListener() {} }),
      getComputedStyle: () => new Proxy({}, { get: () => '' }),
      requestAnimationFrame: () => 1, cancelAnimationFrame() {}, setTimeout: () => 1, clearTimeout() {}, setInterval: () => 1, clearInterval() {},
      addEventListener(ev, fn) { (this._listeners = this._listeners || {})[ev] = (this._listeners[ev] || []).concat(fn); }, removeEventListener() {},
      dispatchEvent(e) { const list = (this._listeners && this._listeners[e && e.type]) || []; list.forEach((f) => f.call(this, e)); return true; },
      fetch: fetchStub, AbortController, URL, URLSearchParams, Blob, FileReader: class { readAsDataURL() {} },
      Event: class Event { constructor(t) { this.type = t; } }, CustomEvent: class CustomEvent { constructor(t, o) { this.type = t; this.detail = o && o.detail; } },
      Image: class Image { set src(_) {} }, Audio: class Audio { play() { return Promise.resolve(); } },
      MutationObserver: class { observe() {} disconnect() {} }, ResizeObserver: class { observe() {} disconnect() {} }, IntersectionObserver: class { observe() {} disconnect() {} },
      crypto: globalThis.crypto, console: { log() {}, warn() {}, error() {}, info() {}, debug() {} },
      __PB: { type: 'rental', traditional: true, orientation: 'either', print: { enabled: false, sizes: [] }, extras: {} }
    };
    win.window = win; win.self = win; win.top = win; win.globalThis = win; doc.defaultView = win;
    const ctx = vm.createContext(win);
    for (let i = 0; i < scripts.length; i++) vm.runInContext(scripts[i], ctx, { filename: 'booth_script_' + i + '.js' });
    return { win, byId: getById, sent, ls };
  };
  const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };
  const FOLDER = 'https://drive.google.com/drive/folders/ABCDEFGHIJKLMNOP1234';
  const okTicket = (b) => ({ ok: true, ticket: 'TICKET-' + (b.shareEmail || 'none'), exp: Date.now() + 3600000, shareEmail: b.shareEmail || '' });
  const say = (page) => page.byId('shareEmailStatus');
  const type = async (page, text) => { const inp = page.byId('shareEmailInput'); inp.value = text; inp.dispatchEvent({ type: 'change' }); await settle(); };

  // D1. new relay: shared
  {
    const page = boot({ ticket: okTicket, drive: () => ({ ok: true, folderUrl: FOLDER, folderName: 'Sofia Wedding', nextSessionNumber: 1, share: { ok: true, shared: true } }) });
    assert.equal(page.win.__pbMainBooted, true, 'the booth script booted as a website booth');
    page.byId('driveFolderKeyInput').value = 'Sofia Wedding';
    await type(page, ' Client@Gmail.com ');
    assert.equal(page.byId('shareEmailInput').value, 'client@gmail.com', 'field shows the clean address');
    assert.ok(page.sent.ticket.length === 1 && page.sent.ticket[0].shareEmail === 'client@gmail.com' && page.sent.ticket[0].folderKey === 'Sofia Wedding', 'the ticket request carries the address: ' + JSON.stringify(page.sent.ticket));
    assert.ok(page.sent.relay.length === 1 && page.sent.relay[0].resolveOnly === true && page.sent.relay[0].ticket === 'TICKET-client@gmail.com', 'a set-up request with that ticket went to the relay: ' + JSON.stringify(page.sent.relay));
    assert.ok(/^Shared with client@gmail\.com/.test(say(page).textContent) && say(page).style.display === '', 'plain "Shared with" line: ' + say(page).textContent);
    // a later ticket (an upload) keeps the address; the cache is not reused for a different address
    await type(page, 'other@gmail.com');
    assert.equal(page.sent.ticket.length, 2, 'a new address needs a new ticket');
    assert.ok(/other@gmail\.com/.test(say(page).textContent));
    // clearing it stops sharing and hides the line
    await type(page, '');
    assert.equal(say(page).style.display, 'none', 'line hidden when the field is empty');
    const sentBefore = page.sent.relay.length;
    await type(page, 'nope');
    assert.ok(/does not look right/.test(say(page).textContent) && page.sent.relay.length === sentBefore, 'a bad address is refused on the spot, nothing sent');
  }
  console.log('  OK booth: address goes in the ticket request, set-up request, plain result line');

  // D2. the other answers: already shared, relay refuses, older relay, trial code, nothing typed yet, relay error
  {
    const modes = {
      already: { drive: () => ({ ok: true, folderUrl: FOLDER, share: { ok: true, already: true } }), ticket: okTicket, rx: /^Already shared with a@b\.co/, color: '#1e8449' },
      refused: { drive: () => ({ ok: true, folderUrl: FOLDER, share: { ok: false, error: 'Too many folders were shared with this address just now. Try again in a few hours.' } }), ticket: okTicket, rx: /^Too many folders/, color: '#c0392b' },
      oldRelay: { drive: () => ({ ok: true, folderUrl: FOLDER, nextSessionNumber: 1 }), ticket: okTicket, rx: /out of date/, color: '#c0392b' },
      trial: { drive: () => ({ ok: true, folderUrl: FOLDER, nextSessionNumber: 1 }), ticket: (b) => ({ ...okTicket(b), shareEmail: '' }), rx: /not available with this code/, color: '#c0392b' },
      mailed: { drive: () => ({ ok: true, folderUrl: FOLDER, share: { ok: true, shared: true }, mail: { ok: true, sent: true } }), ticket: okTicket, rx: /^Shared with a@b\.co \S In Google Drive, open Shared with me\. We also emailed the gallery link\.$/, color: '#1e8449' },
      mailAlready: { drive: () => ({ ok: true, folderUrl: FOLDER, share: { ok: true, already: true }, mail: { ok: true, already: true } }), ticket: okTicket, rx: /^Already shared with a@b\.co \S In Google Drive, open Shared with me\.$/, color: '#1e8449' },
      mailedNoGoogle: { drive: () => ({ ok: true, folderUrl: FOLDER, share: { ok: false, reason: 'google', error: 'Google would not share the folder: Exception: Invalid argument' }, mail: { ok: true, sent: true } }), ticket: okTicket, rx: /^We emailed the gallery link to a@b\.co \S Google Drive could not share the folder with this address/, color: '#1e8449' },
      mailFailed: { drive: () => ({ ok: true, folderUrl: FOLDER, share: { ok: true, shared: true }, mail: { ok: false, error: 'The email limit for today is almost used up, so the gallery link was not emailed.' } }), ticket: okTicket, rx: /^Shared with a@b\.co \S In Google Drive, open Shared with me\. The email limit for today is almost used up/, color: '#c0392b' },
      relayError: { drive: () => ({ ok: false, error: 'Upload not allowed (missing or expired ticket). Reload the booth and try again.' }), ticket: okTicket, rx: /^Could not share\./, color: '#c0392b' }
    };
    for (const [name, m] of Object.entries(modes)) {
      const page = boot(m);
      page.byId('driveFolderKeyInput').value = 'Sofia Wedding';
      await type(page, 'A@B.co');
      assert.ok(m.rx.test(say(page).textContent), name + ': "' + say(page).textContent + '"');
      assert.equal(say(page).style.color, m.color, name + ': colour');
    }
    const empty = boot(modes.already);
    await type(empty, 'a@b.co');   // no folder / event name typed yet
    assert.ok(/Type the folder \/ event name above first/.test(say(empty).textContent) && empty.sent.relay.length === 0, 'no folder yet: tells the operator, sends nothing');
  }
  console.log('  OK booth: already shared / refused / older script / trial / relay error / no folder yet');

  // The booth keeps its setup variables private (snapshotSetup / applySetup are not reachable from outside), so the address being saved
  // with the setup and restored from it is checked in the source checks in C above.
}
console.log('OK share-with-my-Google-account');
process.exit(0);
