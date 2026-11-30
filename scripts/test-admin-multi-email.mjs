// Tests multi-email registration in Admin (both 1-code-per-email and shared-code modes),
// tailored credentials + setup guides email generation, partial relay failures + retry,
// lifetime uniqueness across shared emails, portal recovery, replacecode, and admin.html syntax.
import { pathToFileURL } from 'node:url';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { generateKeyPairSync } from 'node:crypto';
import vm from 'node:vm';

const repo = process.argv[2] || process.cwd();
const url = (p) => pathToFileURL(join(repo, p)).href;

// ---- fake Apps Script mail relay ----
const mails = [];
let failForEmail = null;
const relay = createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    res.setHeader('content-type', 'application/json');
    const data = JSON.parse(raw || '{}');
    if (!data.mail) return res.end(JSON.stringify({ ok: false, error: 'Missing ticket' }));
    const t = JSON.parse(Buffer.from(String(data.mail).split('.')[0], 'base64url').toString());
    if (failForEmail && t.to === failForEmail) {
      return res.end(JSON.stringify({ ok: false, error: 'Simulated relay rejection for ' + t.to }));
    }
    mails.push({ to: t.to, subject: t.s, text: t.b, html: t.h });
    res.end(JSON.stringify({ ok: true }));
  });
});
await new Promise((r) => relay.listen(0, r));

const { BlobsServer } = await import(url('node_modules/@netlify/blobs/dist/server.js'));
const server = new BlobsServer({ directory: mkdtempSync(join(tmpdir(), 'pb-blobs-multi-email-')), token: 'test-token', port: 0, logger: () => {} });
const { port } = await server.start();
const { privateKey } = generateKeyPairSync('ed25519');
process.env.NETLIFY_BLOBS_CONTEXT = Buffer.from(JSON.stringify({ edgeURL: 'http://localhost:' + port, uncachedEdgeURL: 'http://localhost:' + port, token: 'test-token', siteID: 'test-site' })).toString('base64');
process.env.ADMIN_PASSWORD = 'test-admin-pw';
process.env.TOKEN_SECRET = 'x'.repeat(40);
process.env.UPLOAD_SECRET = 'y'.repeat(40);
process.env.PB_LICENSE_KEY = privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64');
process.env.DRIVE_SCRIPT_URL = 'http://localhost:' + relay.address().port + '/exec';
process.env.URL = 'https://photobooth4u.netlify.app';

const core = await import(url('netlify/lib/core.mjs'));
const admin = (await import(url('netlify/functions/admin.mjs'))).default;
const portal = (await import(url('netlify/functions/portal.mjs'))).default;

let ipn = 0;
const post = async (fn, body, token) => {
  const r = await fn(new Request('https://photobooth4u.netlify.app/api', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
    body: JSON.stringify(body)
  }), { ip: '10.2.0.' + (++ipn) });
  return { status: r.status, ...(await r.json()) };
};

let fails = 0;
const check = (name, ok, extra) => {
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? '  ' + JSON.stringify(extra) : ''));
  if (!ok) fails++;
};

// 0. Syntax-check inline <script> blocks in public/admin.html and verify UI markers
const adminHtml = readFileSync(join(repo, 'public/admin.html'), 'utf8');
const scripts = [...adminHtml.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)];
let syntaxOk = scripts.length > 0;
let syntaxErr = '';
for (let i = 0; i < scripts.length; i++) {
  try { new vm.Script(scripts[i][1]); }
  catch (e) { syntaxOk = false; syntaxErr = `script[${i}]: ${e.message}`; break; }
}
check('public/admin.html inline JS parses cleanly', syntaxOk, syntaxErr || `${scripts.length} scripts`);
check('admin.html contains multi-email textarea, mode toggle, and auto-send toggle',
  adminHtml.includes('id="newEmails"') && adminHtml.includes('name="newEmailMode"') && adminHtml.includes('id="newSendEmail"') && adminHtml.includes('id="resendFailedBtn"'));

// 1. parseEmailEntries helper checks
const p1 = core.parseEmailEntries('Alice Santos <alice@example.com>\nbob@example.com, carol@example.com; bob@example.com');
check('parseEmailEntries parses multiline/comma/semicolon/Name<email> and deduplicates',
  p1.ok && p1.entries.length === 3 && p1.entries[0].email === 'alice@example.com' && p1.entries[0].name === 'Alice Santos' && p1.entries[1].email === 'bob@example.com');
const pBad = core.parseEmailEntries('good@example.com\nnot-an-email');
check('parseEmailEntries rejects invalid email clearly', !pBad.ok && pBad.invalid === 'not-an-email');

const T = (await post(admin, { action: 'login', password: 'test-admin-pw' })).token;
check('admin login', !!T);

// 2. Mode A: 1 unique code per email + tailored guides (full features)
let mailStart = mails.length;
const batchA = await post(admin, {
  action: 'create',
  label: 'Expo',
  folderName: 'Expo',
  days: 5,
  maxDevices: 2,
  emails: 'Alice Santos <alice@example.com>\nbob@example.com\ncarol@example.com',
  emailMode: 'per_email',
  sendEmail: true,
  traditional: true,
  gifOpt: true,
  retakeOpt: true,
  lockOpt: true,
  payOpt: true,
  typesOpt: true,
  rushOpt: true,
  printStationOpt: true,
  offlineOpt: true,
  offlineOnly: false,
  appMode: 'both',
  printEnabled: true,
  printSizes: ['2x6', '4x6'],
  extras: { vintage: true, roving: true, flipbook: true, video: true, spin360: true }
}, T);

check('per_email mode creates 3 distinct codes and emails all 3',
  batchA.status === 200 && batchA.created.length === 3 && batchA.emailResults.length === 3 && batchA.emailResults.every((r) => r.status === 'sent'));

const codesA = batchA.created.map((r) => r.code);
const foldersA = batchA.created.map((r) => r.folderName);
check('each code has unique code & unique Drive folder',
  new Set(codesA).size === 3 && new Set(foldersA).size === 3, foldersA);
check('labels incorporate parsed names / email prefixes',
  batchA.created[0].label === 'Expo · Alice Santos' && batchA.created[1].label === 'Expo · bob' && batchA.created[2].label === 'Expo · carol');

const sentA = mails.slice(mailStart);
check('each email contains only its own code and tailored guides',
  sentA.length === 3 &&
  sentA[0].to === 'alice@example.com' && sentA[0].text.includes(codesA[0]) && !sentA[0].text.includes(codesA[1]) &&
  sentA[1].to === 'bob@example.com' && sentA[1].text.includes(codesA[1]) && !sentA[1].text.includes(codesA[0]) &&
  sentA[0].html.includes('/lifetime/photobooth4u-setup-guide.pdf') &&
  sentA[0].html.includes('/lifetime/photobooth4u-offline-app-guide.pdf') &&
  sentA[0].html.includes('/lifetime/photobooth4u-hiti-printing-guide.pdf') &&
  sentA[0].html.includes('/how-to-360/') &&
  sentA[0].html.includes('/lifetime/photobooth4u-card-certificate-guide.pdf') &&
  sentA[0].html.includes('/how-to-print-station/') &&
  sentA[0].html.includes('/cameras/'));
check('generated email stays comfortably under Apps Script relay size limits',
  sentA[0].text.length < 5000 && sentA[0].html.length < 20000,
  { text: sentA[0].text.length, html: sentA[0].html.length });

// 3. Tailored guides check: online-only minimal vs offline-only
mailStart = mails.length;
const minOnline = await post(admin, {
  action: 'create',
  label: 'Online Minimal',
  days: 1,
  maxDevices: 1,
  emails: 'onlineonly@example.com',
  emailMode: 'per_email',
  sendEmail: true,
  offlineOpt: false,
  offlineOnly: false,
  printEnabled: false,
  typesOpt: false,
  rushOpt: false,
  printStationOpt: false,
  extras: { vintage: true, roving: false, flipbook: true, video: true, spin360: false }
}, T);
const mOnline = mails[mailStart];
check('online-only minimal excludes offline/printer/360/card/lifetime guides',
  minOnline.status === 200 &&
  mOnline.html.includes('/lifetime/photobooth4u-setup-guide.pdf') &&
  mOnline.html.includes('/lifetime/photobooth4u-tablet-guide.pdf') &&
  !mOnline.html.includes('photobooth4u-offline-app-guide.pdf') &&
  !mOnline.html.includes('photobooth4u-hiti-printing-guide.pdf') &&
  !mOnline.html.includes('/how-to-360/') &&
  !mOnline.html.includes('photobooth4u-card-certificate-guide.pdf') &&
  !mOnline.html.includes('/agreement/'));

mailStart = mails.length;
const minOffline = await post(admin, {
  action: 'create',
  label: 'Offline Only',
  days: 3,
  maxDevices: 1,
  emails: 'offlineonly@example.com',
  emailMode: 'per_email',
  sendEmail: true,
  offlineOpt: true,
  offlineOnly: true,
  printEnabled: true,
  printSizes: ['4x6'],
  extras: { vintage: false, roving: false, flipbook: false, video: false, spin360: false }
}, T);
const mOffline = mails[mailStart];
check('offline-only includes offline app links & guide, excludes online web launch & setup PDF',
  minOffline.status === 200 &&
  mOffline.html.includes('/app/#') &&
  mOffline.html.includes('/downloads/') &&
  mOffline.html.includes('/lifetime/photobooth4u-offline-app-guide.pdf') &&
  mOffline.html.includes('/lifetime/photobooth4u-hiti-printing-guide.pdf') &&
  !mOffline.html.includes('photobooth4u-setup-guide.pdf') &&
  !mOffline.html.includes('Launch Booth'));

// 4. Mode B: Share 1 code across multiple emails (Lifetime)
mailStart = mails.length;
const sharedRes = await post(admin, {
  action: 'create',
  label: 'Studio Team',
  lifetime: true,
  maxDevices: 5,
  emails: 'lead@studio.test, op1@studio.test, op2@studio.test',
  emailMode: 'shared',
  sendEmail: true,
  offlineOpt: true,
  printEnabled: true,
  printSizes: ['2x6', '4x6']
}, T);
const sharedRec = sharedRes.created[0];
const sentShared = mails.slice(mailStart);
check('shared mode creates 1 code with all 3 emails and emails all 3 with the same code + lifetime links',
  sharedRes.status === 200 &&
  sharedRes.created.length === 1 &&
  sharedRec.email === 'lead@studio.test' &&
  Array.isArray(sharedRec.emails) && sharedRec.emails.length === 3 &&
  sentShared.length === 3 &&
  sentShared.every((m) => m.text.includes(sharedRec.code) && m.html.includes('/agreement/') && m.html.includes('/faq/')));

// Search in Admin list finds secondary shared email
const search2 = await post(admin, { action: 'list', q: 'op2@studio.test' }, T);
check('admin list search matches secondary email on shared code',
  search2.rows.length === 1 && search2.rows[0].code === sharedRec.code);

// Portal Forgot your code? recovers code for secondary shared email
mailStart = mails.length;
const recov = await post(portal, { action: 'recover', email: 'op2@studio.test' });
check('portal recover sends code to secondary shared email',
  recov.ok === true && mails.length === mailStart + 1 && mails[mailStart].to === 'op2@studio.test' && mails[mailStart].text.includes(sharedRec.code));

// Lifetime uniqueness protects secondary shared emails too
const dupLife = await post(admin, {
  action: 'create',
  label: 'Duplicate Check',
  lifetime: true,
  maxDevices: 5,
  emails: 'op2@studio.test',
  emailMode: 'per_email'
}, T);
check('lifetime uniqueness blocks email already used as secondary email on another lifetime code',
  dupLife.status === 409);

// Replacecode moves shared emails off the old code
const rep = await post(admin, { action: 'replacecode', code: sharedRec.code, reason: 'leak' }, T);
const oldAfterRep = await core.licenses().get(sharedRec.key, { type: 'json' });
const newAfterRep = await core.licenses().get(rep.key, { type: 'json' });
check('replacecode preserves shared emails on new code and clears them from old code',
  rep.ok && oldAfterRep.email === null && !oldAfterRep.emails && newAfterRep.email === 'lead@studio.test' && newAfterRep.emails.length === 3);

// 5. Partial email failure + batch retry + >20 emails in per_email mode
failForEmail = 'fail2@example.com';
mailStart = mails.length;
const partial = await post(admin, {
  action: 'create',
  label: 'Retry Batch',
  days: 3,
  maxDevices: 1,
  emails: 'ok1@example.com\nfail2@example.com\nok3@example.com',
  emailMode: 'per_email',
  sendEmail: true
}, T);
check('partial relay failure still creates all 3 codes and reports per-email statuses',
  partial.status === 200 &&
  partial.created.length === 3 &&
  partial.emailResults.map((r) => r.status).join(',') === 'sent,failed,sent');

failForEmail = null;
const failedTarget = partial.emailResults.find((r) => r.status === 'failed');
mailStart = mails.length;
const retried = await post(admin, {
  action: 'sendcode',
  targets: [{ code: failedTarget.code, email: failedTarget.email }]
}, T);
check('batch retry via sendcode targets succeeds for failed recipient',
  retried.ok === true && retried.sent.length === 1 && retried.sent[0] === 'fail2@example.com' && mails.length === mailStart + 1 && mails[mailStart].text.includes(failedTarget.code));

// 22 emails in per_email mode (> 20 legacy count cap)
const list22 = Array.from({ length: 22 }, (_, i) => `user${i + 1}@batch.test`).join('\n');
const res22 = await post(admin, {
  action: 'create',
  label: 'Big Batch',
  days: 2,
  count: 22,
  maxDevices: 1,
  emails: list22,
  emailMode: 'per_email',
  sendEmail: true
}, T);
check('per_email mode supports >20 emails (22 codes & 22 emails)',
  res22.status === 200 && res22.created.length === 22 && res22.emailResults.filter((r) => r.status === 'sent').length === 22);

await server.stop();
relay.close();
console.log(fails ? `\n${fails} FAILED` : '\nALL MULTI-EMAIL CHECKS PASSED');
process.exit(fails ? 1 : 0);
