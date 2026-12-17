// Verifies Admin's full Discount Season pricing matrix (matching marketing/pricing.html / /about-us/),
// Monthly/Yearly/Lifetime Single vs Multi-Device creation & upgrades, ALL_PLANS fulfillment,
// and plan-matched copied customer / upgrade messages + emails.
// Run from repo root: node scripts/test-admin-plans-pricing.mjs
import { pathToFileURL } from 'node:url';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import vm from 'node:vm';

const repo = process.argv[2] || process.cwd();
const url = (p) => pathToFileURL(join(repo, p)).href;

const { BlobsServer } = await import(url('node_modules/@netlify/blobs/dist/server.js'));
const dir = mkdtempSync(join(tmpdir(), 'pb-blobs-plans-'));
const server = new BlobsServer({ directory: dir, token: 'test-token', port: 0, logger: () => {} });
const { port } = await server.start();

process.env.NETLIFY_BLOBS_CONTEXT = Buffer.from(JSON.stringify({ edgeURL: 'http://localhost:' + port, uncachedEdgeURL: 'http://localhost:' + port, token: 'test-token', siteID: 'test-site' })).toString('base64');
process.env.ADMIN_PASSWORD = 'test-admin-pw';
process.env.TOKEN_SECRET = 'x'.repeat(40);
process.env.UPLOAD_SECRET = 'y'.repeat(40);
process.env.URL = 'https://photobooth4u.netlify.app';

const sent = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (u, opts) => {
  if (String(u).includes('script.google.com')) {
    const ticket = JSON.parse(opts.body).mail;
    sent.push(JSON.parse(Buffer.from(ticket.split('.')[0], 'base64url').toString()));
    return new Response(JSON.stringify({ ok: true }), { headers: { 'content-type': 'application/json' } });
  }
  return realFetch(u, opts);
};

const core = await import(url('netlify/lib/core.mjs'));
const plans = await import(url('netlify/lib/plans.mjs'));
const admin = (await import(url('netlify/functions/admin.mjs'))).default;

const post = async (body, token) => {
  const r = await admin(new Request('https://photobooth4u.netlify.app/api/admin', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
    body: JSON.stringify(body)
  }), { ip: '9.9.9.8' });
  return { status: r.status, ...(await r.json()) };
};

let fails = 0;
const check = (name, ok, extra) => {
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? '  ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)) : ''));
  if (!ok) fails++;
};

const adminHtml = readFileSync(join(repo, 'public/admin.html'), 'utf8');

// 1. Parse all inline scripts in public/admin.html
const scripts = [...adminHtml.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)];
let syntaxOk = scripts.length > 0;
let syntaxErr = '';
for (let i = 0; i < scripts.length; i++) {
  try { new vm.Script(scripts[i][1]); }
  catch (e) { syntaxOk = false; syntaxErr = `script[${i}]: ${e.message}`; break; }
}
check('public/admin.html inline JS parses cleanly', syntaxOk, syntaxErr || `${scripts.length} scripts`);

// 2. Extract PKG and message helpers directly from admin.html
const pkgMatch = adminHtml.match(/var PKG = \{[\s\S]*?\n      \};/);
const msgStart = adminHtml.indexOf('var HANDOUT_PLAN_ALT =');
const msgEnd = adminHtml.indexOf('function copyCustomerMessage(info, silent)');
check('extracted PKG and message helpers from admin.html', !!(pkgMatch && msgStart > 0 && msgEnd > msgStart));

const openHandoutStart = adminHtml.indexOf('function openCustomerHandout(info, win)');
const upgradeMsgStart = adminHtml.indexOf('function upgradeMessageText(info)');
const sandbox = {
  location: { origin: 'https://photobooth4u.netlify.app' },
  DAY: 86400000,
  fmtDate: (ms) => new Date(ms).toLocaleDateString('en-PH', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'Asia/Manila' }),
  toast: () => {},
  copyTextSafe: async () => true
};
vm.createContext(sandbox);
vm.runInContext(
  pkgMatch[0] + '\n' +
  adminHtml.slice(msgStart, openHandoutStart) + '\n' +
  adminHtml.slice(upgradeMsgStart, msgEnd),
  sandbox
);
const { PKG, handoutFacts, customerMessageText, upgradeMessageText } = sandbox;

// 3. Full pricing matrix from marketing/pricing.html & /assets/photobooth4u-pricing.png
const EXPECTED = [
  // Offline Single Device
  { pkg: 'monthoffline_single', plan: 'offline_single', title: 'Monthly Offline — Single Device', price: 699, priceTxt: '699', days: 30, devices: 1, lifetime: false, mode: 'offline' },
  { pkg: 'yearoffline_single', plan: 'year_offline_single', title: 'Yearly Offline — Single Device', price: 1499, priceTxt: '1,499', days: 365, devices: 1, lifetime: false, mode: 'offline' },
  { pkg: 'lifeoffline_single', plan: 'lifeoffline_single', title: 'Lifetime Offline — Single Device', price: 2999, priceTxt: '2,999', days: 1, devices: 1, lifetime: true, mode: 'offline' },
  // Offline Multi-Device
  { pkg: 'monthoffline', plan: 'offline', title: 'Monthly Offline — Multi-Device', price: 999, priceTxt: '999', days: 30, devices: 2, lifetime: false, mode: 'offline' },
  { pkg: 'yearoffline', plan: 'year_offline', title: 'Yearly Offline — Multi-Device', price: 1999, priceTxt: '1,999', days: 365, devices: 3, lifetime: false, mode: 'offline' },
  { pkg: 'lifeoffline', plan: 'lifeoffline', title: 'Lifetime Offline — Multi-Device', price: 3999, priceTxt: '3,999', days: 1, devices: 5, lifetime: true, mode: 'offline' },
  // Online Only
  { pkg: 'monthonline', plan: 'online', title: 'Monthly Online Only', price: 799, priceTxt: '799', days: 30, devices: 2, lifetime: false, mode: 'online' },
  { pkg: 'yearonline', plan: 'year_online', title: 'Yearly Online Only', price: 1699, priceTxt: '1,699', days: 365, devices: 3, lifetime: false, mode: 'online' },
  { pkg: 'lifeonline', plan: 'lifeonline', title: 'Lifetime Online Only', price: 3299, priceTxt: '3,299', days: 1, devices: 5, lifetime: true, mode: 'online' },
  // Combo Single Device
  { pkg: 'monthboth_single', plan: 'both_single', title: 'Monthly Online + Offline Combo — Single Device', price: 999, priceTxt: '999', days: 30, devices: 1, lifetime: false, mode: 'both' },
  { pkg: 'yearboth_single', plan: 'year_both_single', title: 'Yearly Online + Offline Combo — Single Device', price: 1999, priceTxt: '1,999', days: 365, devices: 1, lifetime: false, mode: 'both' },
  { pkg: 'lifetime_single', plan: 'lifetime_single', title: 'Lifetime Online + Offline Combo — Single Device', price: 3999, priceTxt: '3,999', days: 1, devices: 1, lifetime: true, mode: 'both' },
  // Combo Multi-Device
  { pkg: 'monthboth', plan: 'both', title: 'Monthly Online + Offline Combo — Multi-Device', price: 1399, priceTxt: '1,399', days: 30, devices: 2, lifetime: false, mode: 'both' },
  { pkg: 'yearboth', plan: 'year_both', title: 'Yearly Online + Offline Combo — Multi-Device', price: 2499, priceTxt: '2,499', days: 365, devices: 3, lifetime: false, mode: 'both' },
  { pkg: 'lifetime', plan: 'lifetime', title: 'Lifetime Online + Offline Combo — Multi-Device', price: 4999, priceTxt: '4,999', days: 1, devices: 5, lifetime: true, mode: 'both' }
];

const T = (await post({ action: 'login', password: 'test-admin-pw' })).token;
check('admin login', !!T);

for (const e of EXPECTED) {
  const p = PKG[e.pkg];
  const wantOff = e.mode !== 'online';
  const wantOnly = e.mode === 'offline';
  const wantBoth = e.mode === 'both';

  const btnRe = new RegExp(`data-pkg="${e.pkg}"[^>]*>[\\s\\S]*?${e.priceTxt.replace(',', ',?')}[\\s\\S]*?</button>`);
  check(`UI button exists for ${e.pkg} (₱${e.priceTxt})`, btnRe.test(adminHtml));

  check(`PKG.${e.pkg} matches pricing`,
    !!p && p.days === e.days && p.devices === e.devices && p.lifetime === e.lifetime &&
    p.offline === wantOff && p.only === wantOnly && p.both === wantBoth,
    p);

  const ap = plans.ALL_PLANS[e.plan];
  check(`ALL_PLANS.${e.plan} matches pricing`,
    !!ap && ap.title === e.title && ap.price === e.price && ap.days === e.days &&
    ap.devices === e.devices && ap.lifetime === e.lifetime &&
    ap.offlineOpt === wantOff && ap.offlineOnly === wantOnly &&
    ap.appMode === (e.mode === 'online' ? null : e.mode),
    ap && { title: ap.title, price: ap.price, days: ap.days, devices: ap.devices, appMode: ap.appMode });

  check(`simPlanSelect has option ${e.plan}`, adminHtml.includes(`value="${e.plan}"`));

  // Simulate Create form submission using PKG values
  const created = (await post({
    action: 'create',
    label: `Client ${e.pkg}`,
    folderName: `Client ${e.pkg}`,
    days: p.days,
    maxDevices: p.devices,
    lifetime: p.lifetime,
    traditional: p.traditional,
    gifOpt: p.gif,
    offlineOpt: p.offline || p.only || p.both,
    offlineOnly: p.only,
    appMode: p.both ? 'both' : (p.offline ? 'offline' : null),
    printEnabled: true,
    printSizes: ['4x6'],
    extras: { vintage: true, roving: true, flipbook: true, video: true, spin360: false }
  }, T)).created[0];

  check(`create ${e.pkg} stores exact record`,
    created && created.maxDevices === e.devices && created.lifetime === e.lifetime &&
    (e.lifetime || created.days === e.days) && created.offlineOpt === wantOff &&
    created.offlineOnly === wantOnly && created.appMode === (e.mode === 'online' ? null : e.mode) &&
    created.extras.spin360 === false);

  const msg = customerMessageText({ code: created.code, name: created.label, rec: created });
  const devStr = e.devices === 1 ? '📱 *Devices:* 1 device\n' : `📱 *Devices:* up to ${e.devices} devices at once\n`;
  const validStr = e.lifetime ? 'Lifetime · never expires' : (e.days === 365 ? '365 days (1 year) from first use' : '30 days (1 month) from first use');

  check(`message for ${e.pkg} matches title, validity & devices`,
    msg.includes(`📸 *photobooth4u* — ${e.title} — Client ${e.pkg}`) &&
    msg.includes(`📋 *Plan:* ${e.title} (`) &&
    msg.includes(`⏳ *Valid:* ${validStr}`) &&
    msg.includes(devStr) &&
    !msg.includes('up to 1 device'),
    msg.split('\n').slice(0, 7).join(' | '));

  if (e.mode === 'offline') {
    check(`message for ${e.pkg} has offline links only`,
      msg.includes('/downloads/') && msg.includes('/how-to-ipad-offline/') && msg.includes('/how-to-offline-qr/') &&
      !msg.includes('/?code='));
  } else if (e.mode === 'online') {
    check(`message for ${e.pkg} has online web link only`,
      msg.includes('/?code=' + encodeURIComponent(created.code)) &&
      !msg.includes('/downloads/') && !msg.includes('/how-to-ipad-offline/') && !msg.includes('/how-to-offline-qr/') &&
      !msg.includes('/how-to-install-roving-bridge/'));
  } else {
    check(`message for ${e.pkg} has both online & offline links`,
      msg.includes('/?code=' + encodeURIComponent(created.code)) &&
      msg.includes('/downloads/') && msg.includes('/how-to-ipad-offline/') && msg.includes('/how-to-offline-qr/'));
  }
  check(`message for ${e.pkg} lifetime agreement flag`, msg.includes('/agreement/') === e.lifetime);

  // Also test Payment Simulator fulfillment + no duplicate plan title in customer name
  const sim = await post({ action: 'simulatenewpayment', plan: e.plan, name: 'Maria Santos' }, T);
  check(`simulate ${e.plan} ok & strips plan suffix in message`,
    sim.ok && sim.rec && sim.rec.maxDevices === e.devices && sim.rec.lifetime === e.lifetime &&
    handoutFacts({ code: sim.code, name: sim.rec.label, rec: sim.rec }).name === 'Maria Santos' &&
    handoutFacts({ code: sim.code, name: sim.rec.label, rec: sim.rec }).title === e.title,
    sim.rec && { label: sim.rec.label, parsedName: handoutFacts({ code: sim.code, rec: sim.rec }).name, title: handoutFacts({ code: sim.code, rec: sim.rec }).title });
}

// 4. Event Pass & feature flags (roving off, spin360 on, rush on)
const ep = PKG.laptop;
const epRec = (await post({
  action: 'create', label: 'Wedding', folderName: 'Wedding',
  days: ep.days, maxDevices: ep.devices, lifetime: false, traditional: true,
  offlineOpt: true, offlineOnly: false, appMode: 'both',
  rushOpt: true, extras: { vintage: true, roving: false, flipbook: true, video: true, spin360: true }
}, T)).created[0];
const epMsg = customerMessageText({ code: epRec.code, name: epRec.label, rec: epRec });
check('Event Pass message matches title, 24h, 1 device, spin360 & rush, omits roving when off',
  epMsg.includes('Event Pass (Online + Offline)') &&
  epMsg.includes('1 day (24 hours) from first use') &&
  epMsg.includes('📱 *Devices:* 1 device') &&
  epMsg.includes('/how-to-360/') &&
  epMsg.includes('/rush/') &&
  !epMsg.includes('/how-to-install-roving-bridge/'));

// 5. Upgrade Single vs Multi-Device (Monthly, Yearly, Lifetime) + emails + copied upgrade messages
const mkTester = async (label, email, maxDevices = 1, offlineOnly = true) =>
  (await post({
    action: 'create', days: 5, label, folderName: label, maxDevices,
    email, offlineOpt: offlineOnly, offlineOnly, appMode: offlineOnly ? 'offline' : null
  }, T)).created[0];

const tMS = await mkTester('Test_MS', 'ms@example.com');
let before = sent.length;
const rMS = await post({ action: 'upgrade', code: tMS.code, plan: 'monthly', tier: 'single' }, T);
const recMS = (await post({ action: 'get', code: tMS.code }, T)).rec;
const msgMS = upgradeMessageText({ code: recMS.code, name: recMS.label, rec: recMS });
check('upgrade monthly single stays 1 device & email/message match',
  rMS.ok && recMS.maxDevices === 1 && recMS.upgrade.tier === 'single' &&
  sent.length === before + 1 && sent[before].b.includes('covers 1 device') &&
  !sent[before].b.includes('Open the booth') && sent[before].b.includes('/downloads/') &&
  msgMS.includes('*Monthly Offline — Single Device*') && msgMS.includes('📱 *Devices:* 1 device') &&
  !msgMS.includes('up to 1 device') && !msgMS.includes('/?code='),
  { maxD: recMS.maxDevices, mail: sent[before] && sent[before].b.split('\n').slice(0, 6).join(' | ') });

const tMM = await mkTester('Test_MM', 'mm@example.com');
before = sent.length;
const rMM = await post({ action: 'upgrade', code: tMM.code, plan: 'monthly', tier: 'multi' }, T);
const recMM = (await post({ action: 'get', code: tMM.code }, T)).rec;
const msgMM = upgradeMessageText({ code: recMM.code, name: recMM.label, rec: recMM });
check('upgrade monthly multi raises to 2 devices',
  rMM.ok && recMM.maxDevices === 2 && sent[before].b.includes('up to 2 devices at once') &&
  msgMM.includes('*Monthly Offline — Multi-Device*') && msgMM.includes('up to 2 devices at once'));

const tYS = await mkTester('Test_YS', 'ys@example.com');
before = sent.length;
const rYS = await post({ action: 'upgrade', code: tYS.code, plan: 'yearly', tier: 'single' }, T);
const recYS = (await post({ action: 'get', code: tYS.code }, T)).rec;
const msgYS = upgradeMessageText({ code: recYS.code, name: recYS.label, rec: recYS });
check('upgrade yearly single stays 1 device & adds 365 days',
  rYS.ok && recYS.days === 370 && recYS.maxDevices === 1 && recYS.upgrade.tier === 'single' &&
  sent[before].b.includes('Yearly (Single Device)') && sent[before].b.includes('covers 1 device') &&
  msgYS.includes('*Yearly Offline — Single Device*') && msgYS.includes('365 days added') &&
  msgYS.includes('📱 *Devices:* 1 device'));

const tYM = await mkTester('Test_YM', 'ym@example.com');
before = sent.length;
const rYM = await post({ action: 'upgrade', code: tYM.code, plan: 'yearly', tier: 'multi' }, T);
const recYM = (await post({ action: 'get', code: tYM.code }, T)).rec;
const msgYM = upgradeMessageText({ code: recYM.code, name: recYM.label, rec: recYM });
check('upgrade yearly multi raises to 3 devices & adds 365 days',
  rYM.ok && recYM.days === 370 && recYM.maxDevices === 3 &&
  sent[before].b.includes('up to 3 devices at once') &&
  msgYM.includes('*Yearly Offline — Multi-Device*') && msgYM.includes('up to 3 devices at once'));

const tLS = await mkTester('Test_LS', 'ls@example.com');
before = sent.length;
const rLS = await post({ action: 'makelifetime', code: tLS.code, tier: 'single' }, T);
const msgLS = upgradeMessageText({ code: rLS.rec.code, name: rLS.rec.label, rec: rLS.rec });
check('makelifetime single stays 1 device & message/email match',
  rLS.ok && rLS.rec.lifetime === true && rLS.rec.maxDevices === 1 &&
  sent[before].b.includes('Lifetime (Single Device)') && sent[before].b.includes('covers 1 device') &&
  msgLS.includes('*Lifetime Offline — Single Device*') && msgLS.includes('📱 *Devices:* 1 device') &&
  msgLS.includes('/agreement/'));

const tBig = await mkTester('Test_Big', 'big@example.com', 4, true);
await post({ action: 'upgrade', code: tBig.code, plan: 'yearly', tier: 'single' }, T);
const recBig = (await post({ action: 'get', code: tBig.code }, T)).rec;
const msgBig = upgradeMessageText({ code: recBig.code, name: recBig.label, rec: recBig });
check('upgrade single never lowers an existing 4-device code',
  recBig.maxDevices === 4 && msgBig.includes('up to 4 devices at once'));

// 6. Online-only upgrade email & message keep web booth link and skip offline downloads
const tOn = await mkTester('Test_On', 'on@example.com', 1, false);
before = sent.length;
await post({ action: 'upgrade', code: tOn.code, plan: 'yearly', tier: 'multi' }, T);
const recOn = (await post({ action: 'get', code: tOn.code }, T)).rec;
const msgOn = upgradeMessageText({ code: recOn.code, name: recOn.label, rec: recOn });
check('online-only yearly upgrade message/email keep web link & skip offline download',
  sent[before].b.includes('Open the booth') && !sent[before].b.includes('Offline app:') &&
  msgOn.includes('*Yearly Online Only*') && msgOn.includes('/?code=') && !msgOn.includes('/downloads/'));

// 7. fulfillPlanPayment renewal for yearly (single & multi)
const base = (await post({ action: 'simulatenewpayment', plan: 'offline_single', name: 'Rene' }, T));
const renYS = await post({ action: 'simulatenewpayment', plan: 'year_offline_single', renewCode: base.code }, T);
check('fulfillPlanPayment yearly single adds 365 days & stays 1 device',
  renYS.ok && renYS.renewed && renYS.rec.days === 395 && renYS.rec.maxDevices === 1 &&
  renYS.rec.upgrade && renYS.rec.upgrade.plan === 'yearly' && renYS.rec.upgrade.tier === 'single' &&
  renYS.rec.label === 'Rene · Yearly Offline — Single Device');

const renYM = await post({ action: 'simulatenewpayment', plan: 'year_both', renewCode: base.code }, T);
check('fulfillPlanPayment yearly combo multi raises to 3 devices & sets appMode both',
  renYM.ok && renYM.renewed && renYM.rec.maxDevices === 3 && renYM.rec.appMode === 'both' &&
  renYM.rec.offlineOpt === true && renYM.rec.offlineOnly === false &&
  renYM.rec.label === 'Rene · Yearly Online + Offline Combo — Multi-Device');

// 8. Check core.codeEmail strips new plan suffixes & writes "1 device" (not "up to 1 device")
const mailSingle = core.codeEmail([renYS.rec], 'https://photobooth4u.netlify.app');
check('codeEmail writes 1 device and cleans plan suffix',
  mailSingle.text.includes('Hi Rene,') && mailSingle.text.includes('Devices: 1 device') &&
  !mailSingle.text.includes('up to 1 device') && !mailSingle.html.includes('Yearly Offline — Single Device'));

// 9. Verify upgrade buttons & selected-package indicator exist in admin.html
check('admin.html has single/multi upgrade buttons and package summary indicator',
  adminHtml.includes('id="newPkgSelected"') &&
  adminHtml.includes('data-plan="monthly" data-tier="single"') &&
  adminHtml.includes('data-plan="monthly" data-tier="multi"') &&
  adminHtml.includes('data-plan="yearly" data-tier="single"') &&
  adminHtml.includes('data-plan="yearly" data-tier="multi"') &&
  adminHtml.includes('data-a="makelifetime" data-tier="single"') &&
  adminHtml.includes('data-a="makelifetime" data-tier="multi"'));

await server.stop();
console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
process.exit(fails ? 1 : 0);
