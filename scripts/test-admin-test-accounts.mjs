// Verifies test-account creation defaults, code-wide appMode toggling ('codemode'),
// Desktop app activation/checkin/online-gate behavior, My Events portal flags,
// Test category filters ('test', 'test_unused', 'test_active'), and admin.html JS syntax.
import { pathToFileURL } from 'node:url';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import vm from 'node:vm';

const repo = process.argv[2] || process.cwd();
const url = (p) => pathToFileURL(join(repo, p)).href;

const { BlobsServer } = await import(url('node_modules/@netlify/blobs/dist/server.js'));
const dir = mkdtempSync(join(tmpdir(), 'pb-blobs-test-accounts-'));
const server = new BlobsServer({ directory: dir, token: 'test-token', port: 0, logger: () => {} });
const { port } = await server.start();

const { generateKeyPairSync } = await import('node:crypto');
const { privateKey } = generateKeyPairSync('ed25519');
process.env.PB_LICENSE_KEY = privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64');
process.env.NETLIFY_BLOBS_CONTEXT = Buffer.from(JSON.stringify({ edgeURL: 'http://localhost:' + port, uncachedEdgeURL: 'http://localhost:' + port, token: 'test-token', siteID: 'test-site' })).toString('base64');
process.env.ADMIN_PASSWORD = 'test-admin-pw';
process.env.TOKEN_SECRET = 'x'.repeat(40);
process.env.UPLOAD_SECRET = 'y'.repeat(40);

const core = await import(url('netlify/lib/core.mjs'));
const licenseLib = await import(url('netlify/lib/license.mjs'));
const admin = (await import(url('netlify/functions/admin.mjs'))).default;
const licenseFn = (await import(url('netlify/functions/license.mjs'))).default;
const redeem = (await import(url('netlify/functions/redeem.mjs'))).default;
const ticket = (await import(url('netlify/functions/ticket.mjs'))).default;
const portal = (await import(url('netlify/functions/portal.mjs'))).default;

const ctx = { ip: '9.9.9.9' };
const post = async (fn, body, token) => {
  const r = await fn(new Request('http://x/api', { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify(body) }), ctx);
  return { status: r.status, ...(await r.json()) };
};

let fails = 0;
const check = (name, ok, extra) => {
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? '  ' + JSON.stringify(extra) : ''));
  if (!ok) fails++;
};

// 0. Syntax-check inline <script> blocks in public/admin.html and public/lifetime/index.html
for (const rel of ['public/admin.html', 'public/lifetime/index.html']) {
  const html = readFileSync(join(repo, rel), 'utf8');
  const scripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)];
  let syntaxOk = scripts.length > 0;
  let errMsg = '';
  for (let i = 0; i < scripts.length; i++) {
    try { new vm.Script(scripts[i][1]); }
    catch (e) { syntaxOk = false; errMsg = `script[${i}]: ${e.message}`; break; }
  }
  check(`${rel} inline JS parses cleanly`, syntaxOk, errMsg || `${scripts.length} scripts`);
}

// 1. Admin login
const login = await post(admin, { action: 'login', password: 'test-admin-pw' });
const T = login.token;
check('admin login', !!T);

// 2. Create test accounts (5 days, 1 device, offline mode by default, laptop app only) + non-test accounts
const createTest = (name) => post(admin, {
  action: 'create',
  label: 'Test_' + name,
  folderName: 'Test_' + name,
  days: 5,
  count: 1,
  maxDevices: 1,
  traditional: true,
  gifOpt: true,
  retakeOpt: true,
  lockOpt: true,
  payOpt: true,
  printEnabled: true,
  printSizes: ['2x6', '4x6'],
  extras: { vintage: true, roving: true, flipbook: true, video: true, spin360: false },
  offlineOpt: true,
  offlineOnly: true,
  appMode: 'offline',
  orientation: 'either'
}, T);

const t1 = (await createTest('Blessh')).created[0];
const t2 = (await createTest('Mart')).created[0];
const t3 = (await createTest('Noel')).created[0];
const nonTest = (await post(admin, { action: 'create', days: 3, label: 'Sofia Wedding', folderName: 'Sofia Wedding', maxDevices: 1, offlineOpt: true }, T)).created[0];

check('test account created with 5 days, 1 device, offline default',
  t1.label === 'Test_Blessh' && t1.days === 5 && t1.maxDevices === 1 && t1.offlineOpt === true && t1.offlineOnly === true && t1.appMode === 'offline');

// 3. Activate t2 in Desktop App -> starts in Offline Mode only, online endpoints refuse it
const mid2 = 'WIN-TEST-MART-0001';
const act2 = await post(licenseFn, { action: 'activate', code: t2.code, mid: mid2, name: 'Mart Laptop', os: 'win', ver: '1.1.130', onlineCapable: true });
check('desktop activation succeeds in offline mode by default', act2.ok === true && act2.appMode === 'offline' && licenseLib.readLicence(act2.licence).feat.appMode === 'offline');

// Verify web booth refuses offlineOnly test code
const webRedeem = await post(redeem, { code: t2.code, deviceId: 'web-dev-1' });
check('web booth refuses offlineOnly test code', webRedeem.status === 403 && webRedeem.code === 'offline-only');

// Verify Online Mode endpoint refuses while code is in offline mode
const tkOff = await post(ticket, { licence: act2.licence, mid: mid2, folderKey: 'Test_Mart' });
check('cloud ticket refused while appMode is offline', tkOff.status === 403 && tkOff.reason === 'offline-only');

// Verify portal reports offline-only (appOnline: false)
const pOff = await post(portal, { code: t2.code });
check('portal reports appMode=offline and appOnline=false initially', pOff.ok === true && pOff.appMode === 'offline' && pOff.appOnline === false);

// 4. Admin toggles Online + Offline ('both') on the CODE ITSELF (before t1 even activates, AND on already-activated t2!)
const cm1 = await post(admin, { action: 'codemode', code: t1.code, mode: 'both' }, T);
check('codemode sets both on unused code t1 before any device activates', cm1.ok === true && cm1.appMode === 'both' && cm1.effectiveMode === 'both');

const mid1 = 'WIN-TEST-BLESSH-11';
const act1 = await post(licenseFn, { action: 'activate', code: t1.code, mid: mid1, name: 'Blessh Laptop', os: 'win', ver: '1.1.130', onlineCapable: true });
check('t1 activates with appMode=both inherited from code', act1.ok === true && act1.appMode === 'both' && licenseLib.readLicence(act1.licence).feat.appMode === 'both');

const cm2 = await post(admin, { action: 'codemode', code: t2.code, mode: 'both' }, T);
check('codemode sets both on active code t2', cm2.ok === true && cm2.appMode === 'both' && cm2.effectiveMode === 'both');

// Desktop checkin on t2 receives updated appMode='both' without touching per-device mode!
const chk2 = await post(licenseFn, { action: 'checkin', licence: act2.licence, mid: mid2, ver: '1.1.130', onlineCapable: true });
check('t2 checkin picks up code-wide appMode=both', chk2.ok === true && chk2.appMode === 'both' && licenseLib.readLicence(chk2.licence).feat.appMode === 'both');

// Cloud ticket now passes online gate with the refreshed licence!
process.env.UPLOAD_SECRET = 'y'.repeat(40);
const tkOn = await post(ticket, { licence: chk2.licence, mid: mid2, folderKey: 'Test_Mart' });
check('cloud ticket allowed once code-wide mode is both', tkOn.status === 200 && tkOn.ok === true && !!tkOn.ticket, tkOn.error);

// Portal reflects appOnline=true while keeping offlineOnly=true
const pBoth = await post(portal, { code: t2.code });
check('portal reports appMode=both and appOnline=true', pBoth.ok === true && pBoth.appMode === 'both' && pBoth.appOnline === true && pBoth.offlineOnly === true);

// Per-device override still takes precedence over code default if explicitly set
const dm2 = await post(admin, { action: 'devmode', code: t2.code, deviceNo: 1, mode: 'offline' }, T);
check('per-device override to offline overrides code-wide both', dm2.ok === true && dm2.effectiveMode === 'offline');
const dm2Clear = await post(admin, { action: 'devmode', code: t2.code, deviceNo: 1, mode: null }, T);
check('clearing per-device override falls back to code-wide both', dm2Clear.ok === true && dm2Clear.effectiveMode === 'both');

// Admin unticks Online + Offline back to offline on t2
const cm2Off = await post(admin, { action: 'codemode', code: t2.code, mode: 'offline' }, T);
const chk2Off = await post(licenseFn, { action: 'checkin', licence: chk2.licence, mid: mid2, ver: '1.1.130', onlineCapable: true });
check('t2 checkin reverts to offline when code mode unticked', cm2Off.ok === true && chk2Off.ok === true && chk2Off.appMode === 'offline');

// 5. Test category counts & filters (t1 active, t2 active, t3 unused; nonTest active/unused should be excluded)
await post(redeem, { code: nonTest.code, deviceId: 'web-nontest-1' });
const listAll = await post(admin, { action: 'list', filter: 'all', page: 1, size: 50 }, T);
check('counts include test=3, test_unused=1, test_active=2',
  listAll.counts.test === 3 && listAll.counts.test_unused === 1 && listAll.counts.test_active === 2 && listAll.counts.all === 4,
  listAll.counts);

const listTestAll = await post(admin, { action: 'list', filter: 'test', page: 1, size: 50 }, T);
check('filter=test returns all 3 Test_* codes and excludes Sofia Wedding',
  listTestAll.rows.length === 3 && listTestAll.rows.every((r) => /^test/i.test(r.label)));

const listTestUnused = await post(admin, { action: 'list', filter: 'test_unused', page: 1, size: 50 }, T);
check('filter=test_unused returns only Test_Noel',
  listTestUnused.rows.length === 1 && listTestUnused.rows[0].label === 'Test_Noel');

const listTestActive = await post(admin, { action: 'list', filter: 'test_active', page: 1, size: 50 }, T);
check('filter=test_active returns Test_Blessh and Test_Mart',
  listTestActive.rows.length === 2 && listTestActive.rows.map((r) => r.label).sort().join(',') === 'Test_Blessh,Test_Mart');

// Renaming a test account away from Test_* removes it from the Test group
await post(admin, { action: 'rename', code: t3.code, label: 'Noel Studio' }, T);
const afterRename = await post(admin, { action: 'list', filter: 'test_unused', page: 1, size: 50 }, T);
check('renamed non-test account leaves Test group', afterRename.counts.test === 2 && afterRename.counts.test_unused === 0);

// 6. Verify admin.html has the exact copy message format and UI elements
const adminHtml = readFileSync(join(repo, 'public/admin.html'), 'utf8');
check('admin.html has tester message format', adminHtml.includes("Here's your tester access code for "));
check('admin.html has Test_ prefix input and test filter group', adminHtml.includes('id="testCreateCard"') && adminHtml.includes('id="testName"') && adminHtml.includes('test_unused') && adminHtml.includes('test_active') && adminHtml.includes('data-codemode-both-for'));

// 7. Lifetime Online + Offline defaults to appMode='both' (desktop app starts in Offline Mode by default)
const lifeBoth = (await post(admin, {
  action: 'create', label: 'Lifetime Both', days: 1, lifetime: true, maxDevices: 5,
  offlineOpt: true, offlineOnly: false
}, T)).created[0];
const lifeAct = await post(licenseFn, { action: 'activate', code: lifeBoth.code, mid: 'LIFE-BOTH-MID-01', name: 'LT1', os: 'win', ver: '1.1.130', onlineCapable: true });
check('lifetime online+offline activates with appMode=both', lifeAct.ok === true && lifeAct.appMode === 'both' && licenseLib.readLicence(lifeAct.licence).feat.appMode === 'both');

const lifeOff = (await post(admin, {
  action: 'create', label: 'Lifetime OffOnly', days: 1, lifetime: true, maxDevices: 5,
  offlineOpt: true, offlineOnly: true
}, T)).created[0];
const lifeOffAct = await post(licenseFn, { action: 'activate', code: lifeOff.code, mid: 'LIFE-OFF-MID-01', name: 'LT2', os: 'win', ver: '1.1.130', onlineCapable: true });
check('lifetime offline-only activates with appMode=offline', lifeOffAct.ok === true && lifeOffAct.appMode === 'offline');

await server.stop();
console.log(fails ? `\n${fails} FAILED` : '\nALL ADMIN TEST ACCOUNT CHECKS PASSED');
process.exit(fails ? 1 : 0);
