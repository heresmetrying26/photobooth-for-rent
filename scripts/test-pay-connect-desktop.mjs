// The booth's Setup can take the PayMongo secret key itself (my.connect / my.disconnect), also from the laptop app, which
// signs in with its licence + machine ID instead of a code or tablet token. Real @netlify/blobs store (local server) and a
// fake PayMongo. Run from the repo root: node scripts/test-pay-connect-desktop.mjs
import { pathToFileURL } from 'node:url';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { generateKeyPairSync } from 'node:crypto';

const repo = process.argv[2] || process.cwd();
const url = (p) => pathToFileURL(join(repo, p)).href;

// ---- fake PayMongo: accepts keys whose text ends in GOOD / GOOD2, refuses the rest like the real one ----
const pmCalls = [];
const fake = createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    const key = Buffer.from(String(req.headers.authorization || '').replace(/^Basic /, ''), 'base64').toString().replace(/:$/, '');
    pmCalls.push({ method: req.method, path: req.url, key });
    res.setHeader('content-type', 'application/json');
    if (!/GOOD2?$/.test(key)) { res.statusCode = 401; return res.end(JSON.stringify({ errors: [{ code: 'authentication', detail: 'Invalid authentication credentials' }] })); }
    if (req.method === 'GET' && req.url === '/webhooks') return res.end(JSON.stringify({ data: [] }));
    if (req.method === 'POST' && req.url === '/webhooks') return res.end(JSON.stringify({ data: { id: 'hook_' + pmCalls.length, attributes: { secret_key: 'whsk_secret_' + pmCalls.length } } }));
    res.end(JSON.stringify({ data: {} }));
  });
});
await new Promise((r) => fake.listen(0, r));

const { BlobsServer } = await import(url('node_modules/@netlify/blobs/dist/server.js'));
const srv = new BlobsServer({ directory: mkdtempSync(join(tmpdir(), 'pb-blobs-')), token: 'test-token', port: 0, logger: () => {} });
const { port } = await srv.start();
const { privateKey } = generateKeyPairSync('ed25519');
process.env.NETLIFY_BLOBS_CONTEXT = Buffer.from(JSON.stringify({ edgeURL: 'http://localhost:' + port, uncachedEdgeURL: 'http://localhost:' + port, token: 'test-token', siteID: 'test-site' })).toString('base64');
process.env.ADMIN_PASSWORD = 'test-admin-pw';
process.env.TOKEN_SECRET = 'x'.repeat(40);
process.env.PB_LICENSE_KEY = privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64');
process.env.PB_VAULT_KEY = 'v'.repeat(40);
process.env.PAYMONGO_API_BASE = 'http://localhost:' + fake.address().port;
process.env.URL = 'https://booth.example.test';

const core = await import(url('netlify/lib/core.mjs'));
const payLib = await import(url('netlify/lib/pay.mjs'));
const admin = (await import(url('netlify/functions/admin.mjs'))).default;
const license = (await import(url('netlify/functions/license.mjs'))).default;
const payFn = (await import(url('netlify/functions/pay.mjs'))).default;
let ipn = 0;
const call = async (fn, body) => {
  const r = await fn(new Request('http://x/api', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }), { ip: '10.2.0.' + (++ipn) });
  return { status: r.status, ...(await r.json().catch(() => ({}))) };
};
const callAuth = async (fn, body, token) => {
  const r = await fn(new Request('http://x/api', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token }, body: JSON.stringify(body) }), { ip: '10.2.0.' + (++ipn) });
  return { status: r.status, ...(await r.json().catch(() => ({}))) };
};
let fails = 0;
const check = (name, ok, extra) => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); if (!ok) fails++; };

const T = (await call(admin, { action: 'login', password: 'test-admin-pw' })).token;
const mk = async (o) => (await callAuth(admin, { action: 'create', maxDevices: 5, ...o }, T)).created[0];
const MID = 'WIN-ABCD-EFGH-JKLM-NPQR';
const withPay = await mk({ lifetime: true, label: 'Paying renter', offlineOpt: true });
const act = await call(license, { action: 'activate', code: withPay.code, mid: MID, name: 'Booth laptop', os: 'win', ver: '1.0.0' });
check('(setup) the laptop activates on a code that has guest payments', act.ok === true && !!act.licence, act.error);
const L = act.licence;
const desk = { licence: L, mid: MID };

// 1. status through the licence
let r = await call(payFn, { action: 'my.status', ...desk });
check('my.status works with the laptop licence', r.status === 200 && r.ok && r.payOpt === true && r.acct && r.acct.connected === false && r.acct.pinSet === false, JSON.stringify(r));
check('the server has its payments vault key', r.vault === true);

// 2. the wrong licence or machine is refused, never treated as a code
r = await call(payFn, { action: 'my.status', licence: L, mid: 'WIN-0000-1111-2222-3333' });
check('a licence used from another machine ID is refused', r.status === 401, JSON.stringify(r));
r = await call(payFn, { action: 'my.status', licence: L.slice(0, -4) + 'AAAA', mid: MID });
check('a damaged licence is refused', r.status === 401, JSON.stringify(r));
r = await call(payFn, { action: 'my.status', mid: MID });
check('no licence, no code, no token: sign in first', r.status === 401 && r.error === 'signin', JSON.stringify(r));

// 3. connect: needs a real-looking key + a new payments PIN, checks the key with PayMongo
r = await call(payFn, { action: 'my.connect', ...desk, key: 'pk_test_notasecretkey123', newPin: '4321' });
check('a publishable key (pk_) is refused', r.status === 400 && r.field === 'key', JSON.stringify(r));
r = await call(payFn, { action: 'my.connect', ...desk, key: 'sk_test_abcdefghijWRONG' , newPin: '4321' });
check('a key PayMongo refuses is not saved', r.status === 400 && r.field === 'key' && !(await payLib.getAcct(payLib.ownerId(withPay.key)) || {}).enc, JSON.stringify(r));
r = await call(payFn, { action: 'my.connect', ...desk, key: 'sk_test_abcdefghijGOOD', newPin: '12' });
check('a too-short payments PIN is refused', r.status === 400 && r.field === 'newPin', JSON.stringify(r));
r = await call(payFn, { action: 'my.connect', ...desk, key: 'sk_test_abcdefghijGOOD', newPin: '4321' });
check('the key is accepted from the laptop app', r.status === 200 && r.ok && r.acct.connected === true && r.acct.mode === 'test' && r.acct.last4 === 'jGOOD'.slice(-4) && r.acct.pinSet === true, JSON.stringify(r));
check('...and the answer never contains the key', !JSON.stringify(r).includes('abcdefghij'));
check('...and PayMongo got the key from the server (webhook set up)', pmCalls.some((c) => c.method === 'POST' && c.path === '/webhooks' && c.key === 'sk_test_abcdefghijGOOD'));
const stored = await payLib.getAcct(payLib.ownerId(withPay.key));
check('the key is stored encrypted, not as text', !!stored.enc && !JSON.stringify(stored).includes('abcdefghij') && payLib.unseal(stored.enc, payLib.ownerId(withPay.key)) === 'sk_test_abcdefghijGOOD');

// 4. replace / disconnect need the payments PIN
r = await call(payFn, { action: 'my.connect', ...desk, key: 'sk_test_abcdefghijGOOD2', pin: '0000' });
check('replacing the key with a wrong PIN is refused', r.status === 401 && r.field === 'pin', JSON.stringify(r));
r = await call(payFn, { action: 'my.connect', ...desk, key: 'sk_test_abcdefghijGOOD2' });
check('replacing the key with no PIN is refused', r.status === 401 && r.field === 'pin', JSON.stringify(r));
r = await call(payFn, { action: 'my.connect', ...desk, key: 'sk_live_abcdefghijGOOD2', pin: '4321' });
check('replacing the key with the right PIN works (and live mode is noticed)', r.status === 200 && r.acct.mode === 'live' && r.acct.last4 === 'OOD2', JSON.stringify(r));
r = await call(payFn, { action: 'my.disconnect', ...desk, pin: '1111' });
check('disconnect with a wrong PIN is refused', r.status === 401, JSON.stringify(r));
r = await call(payFn, { action: 'my.disconnect', ...desk, pin: '4321' });
check('disconnect with the right PIN removes the key but keeps the PIN', r.status === 200 && r.acct.connected === false && r.acct.pinSet === true, JSON.stringify(r));
check('...nothing of the key is left in storage', !JSON.stringify(await payLib.getAcct(payLib.ownerId(withPay.key))).includes('enc"'));

// 5. the booth's own QR action sees the same account (the laptop's licence is also the booth's sign-in)
r = await call(payFn, { action: 'config', ...desk });
check('the booth config sees the account the laptop saved', r.status === 200 && r.acct && r.acct.connected === false && r.acct.pinSet === true, JSON.stringify(r));

// 6. a code with guest payments switched off cannot connect
const noPay = await mk({ lifetime: true, label: 'No payments add-on', offlineOpt: true });
await callAuth(admin, { action: 'payopt', code: noPay.code, payOpt: false }, T);
const MID2 = 'WIN-QQQQ-WWWW-EEEE-RRRR';
const act2 = await call(license, { action: 'activate', code: noPay.code, mid: MID2, name: 'Other laptop', os: 'win', ver: '1.0.0' });
r = await call(payFn, { action: 'my.connect', licence: act2.licence, mid: MID2, key: 'sk_test_abcdefghijGOOD', newPin: '4321' });
check('a code without the guest payments add-on cannot save a key', r.status === 403, JSON.stringify(r));
check('...and the two renters never share an account', !(await payLib.getAcct(payLib.ownerId(noPay.key)) || {}).enc);

// 7. the existing My Events sign-in (a code) still works
r = await call(payFn, { action: 'my.status', code: withPay.code });
check('My Events with the code still works', r.status === 200 && r.ok && r.acct.pinSet === true, JSON.stringify(r));
r = await call(payFn, { action: 'my.status', code: 'PB-NOPE-NOPE-NOPE' });
check('a wrong code is still refused', r.status === 401, JSON.stringify(r));

await srv.stop(); fake.close();
if (fails) { console.error('\n' + fails + ' check(s) failed.'); process.exit(1); }
console.log('\nOK: PayMongo key can be saved from the laptop app.');
process.exit(0);
