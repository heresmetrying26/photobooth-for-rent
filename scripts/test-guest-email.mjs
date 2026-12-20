// "Email me my photos" on a guest's own page (/p/<code>), through /api/station-mail with { guestCode }.
// Runs the real function against a local blob server and a fake mail relay.
//   node scripts/test-guest-email.mjs
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const url = (p) => pathToFileURL(join(ROOT, p)).href;
const { BlobsServer } = await import(url('node_modules/@netlify/blobs/dist/server.js'));
const dir = mkdtempSync(join(tmpdir(), 'pb-blobs-guest-email-'));
const server = new BlobsServer({ directory: dir, token: 'test-token', port: 0, logger: () => {} });
const { port } = await server.start();
process.env.NETLIFY_BLOBS_CONTEXT = Buffer.from(JSON.stringify({ edgeURL: 'http://localhost:' + port, uncachedEdgeURL: 'http://localhost:' + port, token: 'test-token', siteID: 'test-site' })).toString('base64');
process.env.TOKEN_SECRET = 'x'.repeat(40);
process.env.UPLOAD_SECRET = 'z'.repeat(40);
process.env.URL = 'https://photobooth4u.netlify.app';

// fake mail relay: sendMail() posts { mail: <signed ticket> } to the Drive script
const sent = [];
let relayAnswer = { ok: true };   // what the fake relay says (set to a quota error in check 6)
const realFetch = globalThis.fetch;
globalThis.fetch = async (u, init) => {
  if (String(u).includes('script.google.com')) {
    const body = JSON.parse(init.body);
    if (body.mail) {
      const t = JSON.parse(Buffer.from(body.mail.split('.')[0], 'base64url').toString('utf8'));
      if (relayAnswer.ok) sent.push(t);
      return new Response(JSON.stringify(relayAnswer), { headers: { 'content-type': 'application/json' } });
    }
  }
  return realFetch(u, init);
};

const core = await import(url('netlify/lib/core.mjs'));
const mail = (await import(url('netlify/functions/station-mail.mjs'))).default;
let n = 0;
const call = async (body, ip) => {
  const r = await mail(new Request('https://photobooth4u.netlify.app/api/station-mail', { method: 'POST', headers: { 'content-type': 'application/json', 'x-nf-client-connection-ip': ip || ('10.0.0.' + (++n)) }, body: JSON.stringify(body) }), { ip: ip || ('10.0.0.' + n) });
  return { status: r.status, ...(await r.json()) };
};
const CODE = 'AbCdEfGhIjKlMnOpQrSt';
const store = core.guestViewStore();
await store.setJSON('c:' + CODE, { name: 'Sofia Wedding', folder: 'FOLDERID1234567890', files: [{ id: 'FILEID12345678', name: '1_strip.jpg', mime: 'image/jpeg', t: 1 }], exp: Date.now() + 86400000, first: Date.now() });
await store.setJSON('c:EXPIREDCODE0000000', { name: 'Old', folder: 'FOLDERID1234567890', files: [{ id: 'FILEID12345678', name: '1_strip.jpg', mime: 'image/jpeg', t: 1 }], exp: Date.now() - 1000 });
await store.setJSON('c:PENDINGCODE00000000', { name: 'Empty', folder: 'FOLDERID1234567890', files: [], exp: Date.now() + 86400000 });

// 1. a guest emails their page
let r = await call({ to: 'Guest@Example.com', guestCode: CODE });
assert.ok(r.ok && sent.length === 1, 'sent: ' + JSON.stringify(r));
assert.equal(sent[0].to, 'Guest@Example.com');
assert.ok(sent[0].b.includes('https://photobooth4u.netlify.app/p/' + CODE), 'the link is this guest\'s own page');
assert.ok(/Sofia Wedding/.test(sent[0].s) && /photos are ready/.test(sent[0].s), 'subject names the event and reads right: ' + sent[0].s);
console.log('  OK a guest page code is enough to email the page link');

// 2. the link can never be chosen by the caller
r = await call({ to: 'guest2@example.com', guestCode: CODE, shareUrl: 'https://evil.example.com/phish' });
assert.ok(r.ok && sent[1].b.includes('/p/' + CODE) && !sent[1].b.includes('evil.example.com'), 'a shareUrl in the request is ignored for guest pages');
console.log('  OK the link is built on the server');

// 3. bad input and unknown pages
assert.equal((await call({ to: 'nope', guestCode: CODE })).status, 400, 'bad address refused');
assert.equal((await call({ to: 'a@example.com', guestCode: 'short' })).status, 400, 'malformed code refused');
assert.equal((await call({ to: 'a@example.com', guestCode: 'UnknownCode0000000000' })).status, 404, 'unknown page refused');
assert.equal((await call({ to: 'a@example.com', guestCode: 'EXPIREDCODE0000000' })).status, 404, 'expired page refused');
assert.equal((await call({ to: 'a@example.com', guestCode: 'PENDINGCODE00000000' })).status, 404, 'page with no photos yet refused');
assert.equal(sent.length, 2, 'nothing was sent for those');
console.log('  OK bad address, unknown, expired and empty pages are refused');

// 4. limits: 5 per page per day, 5 per address per day
const C2 = 'ZyXwVuTsRqPoNmLkJiHg';
await store.setJSON('c:' + C2, { name: 'Limits', folder: 'FOLDERID1234567890', files: [{ id: 'FILEID12345678', name: '1_strip.jpg', mime: 'image/jpeg', t: 1 }], exp: Date.now() + 86400000 });
const before = sent.length;
for (let i = 0; i < 5; i++) assert.ok((await call({ to: 'g' + i + '@example.com', guestCode: C2 })).ok, 'send ' + (i + 1));
r = await call({ to: 'g9@example.com', guestCode: C2 });
assert.equal(r.status, 429, 'the 6th email for one page is refused: ' + JSON.stringify(r));
assert.equal(sent.length - before, 5, 'only 5 went out');
const C3 = 'QwErTyUiOpAsDfGhJkLz';
await store.setJSON('c:' + C3, { name: 'Same address', folder: 'FOLDERID1234567890', files: [{ id: 'FILEID12345678', name: '1_strip.jpg', mime: 'image/jpeg', t: 1 }], exp: Date.now() + 86400000 });
const b2 = sent.length;
for (let i = 0; i < 5; i++) { await store.setJSON('c:Page' + String(i).padStart(16, '0'), { name: 'P', folder: 'FOLDERID1234567890', files: [{ id: 'FILEID12345678', name: '1_strip.jpg', mime: 'image/jpeg', t: 1 }], exp: Date.now() + 86400000 }); assert.ok((await call({ to: 'victim@example.com', guestCode: 'Page' + String(i).padStart(16, '0') })).ok); }
assert.equal((await call({ to: 'Victim@example.com', guestCode: C3 })).status, 429, 'the 6th email to one address is refused, whatever the case');
assert.equal(sent.length - b2, 5);
console.log('  OK 5 emails per page and 5 per address per day');

// 5. the old paths still work: no code and no authorisation is still refused
r = await call({ to: 'a@example.com', shareUrl: 'https://photobooth4u.netlify.app/g/FOLDERID1234567890' });
assert.equal(r.status, 403, 'station path without authorisation still refused: ' + JSON.stringify(r));
console.log('  OK the Sharing Station path is unchanged');

// 6. guest emails are low priority: the signed ticket says so, and a used-up quota gives guests a plain message
assert.ok(sent.slice(0, 2).every((t) => t.lo === 1), 'guest email tickets carry lo=1');
const before6 = sent.length;
await core.sendMail({ to: 'owner@example.com', subject: 'Licence', text: 'x' });
assert.equal(sent[before6].lo, undefined, 'licence / account emails are not low priority');
const C6 = 'QuotaPage00000000000';
await store.setJSON('c:' + C6, { name: 'Quota', folder: 'FOLDERID1234567890', files: [{ id: 'FILEID12345678', name: '1_strip.jpg', mime: 'image/jpeg', t: 1 }], exp: Date.now() + 86400000 });
relayAnswer = { ok: false, error: 'Daily email limit reached for guest emails. Try again tomorrow.' };
r = await call({ to: 'late@example.com', guestCode: C6 });
assert.equal(r.status, 503, JSON.stringify(r));
assert.equal(r.quotaReached, true);
assert.equal(r.error, 'Email is busy today. Scan the QR code or save your photos from this page.');
relayAnswer = { ok: false, error: 'Daily email limit reached. Try again tomorrow.' };   // an older relay (not redeployed yet) says this
r = await call({ to: 'late2@example.com', guestCode: C6 });
assert.ok(r.status === 503 && r.quotaReached, 'older relay wording also gives the guest message');
relayAnswer = { ok: true };
console.log('  OK guest emails are low priority; a used-up quota shows "Email is busy today"');

// 7. the relay keeps the last MAIL_RESERVE sends for licence emails (runs the real sendMail_ from apps-script/upload.gs)
{
  const fs = await import('node:fs');
  const vm = await import('node:vm');
  const gs = fs.readFileSync(join(ROOT, 'apps-script/upload.gs'), 'utf8');
  const fn = gs.slice(gs.indexOf('function sendMail_(t) {'), gs.indexOf('function safeEqual_('));
  const reserve = /var MAIL_RESERVE = (\d+);/.exec(gs)[1];
  const mailed = [];
  let left = 0;
  const ctx = { MailApp: { getRemainingDailyQuota: () => left, sendEmail: (o) => mailed.push(o.to) }, String };
  vm.createContext(ctx);
  vm.runInContext('var MAIL_RESERVE = ' + reserve + ';\n' + fn, ctx);
  left = Number(reserve);
  assert.equal(ctx.sendMail_({ to: 'g@example.com', lo: 1 }).ok, false, 'guest email refused at the reserve');
  assert.equal(ctx.sendMail_({ to: 'owner@example.com' }).ok, true, 'licence email still sent at the reserve');
  left = Number(reserve) + 1;
  assert.equal(ctx.sendMail_({ to: 'g@example.com', lo: 1 }).ok, true, 'guest email sent above the reserve');
  left = 0;
  assert.equal(ctx.sendMail_({ to: 'owner@example.com' }).ok, false, 'nothing sent at zero');
  assert.deepEqual(mailed, ['owner@example.com', 'g@example.com']);
  const page = fs.readFileSync(join(ROOT, 'public/gallery/index.html'), 'utf8');
  assert.ok(/else if\(j\.quotaReached\)\{/.test(page) && /\$\('emailBtn'\)\.style\.display = 'none'/.test(page), 'guest page hides the email button when today\'s emails are used up');
  console.log('  OK the relay keeps ' + reserve + ' sends a day for licence emails; the guest page hides Email when they run out');
}

await server.stop();
console.log('guest email: all checks passed');
process.exit(0);
