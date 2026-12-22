// Self-serve 5-day free trial for downloadable apps (Desktop / Android / iPad):
// Entering TRIAL + name creates a real 5-day Test_<Name> record visible in Admin → Test tabs,
// grants full test-account features with NO watermark, enforces 1× trial per device permanently
// (with Rhoxette / Photobooth4u Facebook prompt on repeat), and keeps Web /api/redeem unchanged.
// Run from the repo root: node scripts/test-offline-trial.mjs
import { pathToFileURL } from 'node:url';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateKeyPairSync } from 'node:crypto';
import vm from 'node:vm';

// Keep the desktop trial marker (~/AppData/Local/.pb4u-trial) inside a temp home, not the real user profile.
const fakeHome = mkdtempSync(join(tmpdir(), 'pb-home-'));
process.env.USERPROFILE = fakeHome; process.env.HOME = fakeHome;
const repo = process.argv[2] || process.cwd();
const url = (p) => pathToFileURL(join(repo, p)).href;

const { BlobsServer } = await import(url('node_modules/@netlify/blobs/dist/server.js'));
const dir = mkdtempSync(join(tmpdir(), 'pb-blobs-'));
const server = new BlobsServer({ directory: dir, token: 'test-token', port: 0, logger: () => {} });
const { port } = await server.start();

process.env.NETLIFY_BLOBS_CONTEXT = Buffer.from(JSON.stringify({ edgeURL: 'http://localhost:' + port, uncachedEdgeURL: 'http://localhost:' + port, token: 'test-token', siteID: 'test-site' })).toString('base64');
process.env.ADMIN_PASSWORD = 'test-admin-pw';
process.env.TOKEN_SECRET = 'x'.repeat(40);
process.env.UPLOAD_SECRET = 'y'.repeat(40);
process.env.TRIAL_PASSWORD = 'CUSTOMTRIAL99';
process.env.PB_LICENSE_KEY = generateKeyPairSync('ed25519').privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64');

const lic = (await import(url('netlify/functions/license.mjs'))).default;
const admin = (await import(url('netlify/functions/admin.mjs'))).default;
const ticket = (await import(url('netlify/functions/ticket.mjs'))).default;
const redeem = (await import(url('netlify/functions/redeem.mjs'))).default;
const { readLicence, FB_PAGE_URL, SELF_TRIAL_DAYS } = await import(url('netlify/lib/license.mjs'));
const core = await import(url('netlify/lib/core.mjs'));

let fails = 0;
const ok = (c, m, extra) => {
  if (!c) { fails++; console.error('FAIL: ' + m + (extra !== undefined ? '  ' + JSON.stringify(extra) : '')); }
  else console.log('ok   ' + m);
};
const post = async (fn, body, token) => {
  const r = await fn(new Request('http://x/api', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
    body: JSON.stringify(body)
  }), { ip: '1.2.3.4' });
  return { status: r.status, j: await r.json() };
};

// 0. Syntax-check inline scripts in desktop/pages/activate.html, public/admin.html, public/downloads/index.html, public/app/index.html
for (const rel of ['desktop/pages/activate.html', 'public/admin.html', 'public/downloads/index.html', 'public/app/index.html']) {
  const html = readFileSync(join(repo, rel), 'utf8');
  const scripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)];
  let synOk = scripts.length > 0;
  let err = '';
  for (let i = 0; i < scripts.length; i++) {
    try { new vm.Script(scripts[i][1]); } catch (e) { synOk = false; err = e.message; break; }
  }
  ok(synOk, rel + ' inline JS parses cleanly', err || undefined);
}

const adminLogin = await post(admin, { action: 'login', password: 'test-admin-pw' });
const T = adminLogin.j.token;
ok(!!T, 'admin login works');

const mid1 = 'WIN-AAAA-BBBB-CCCC-DDDD';
const mid2 = 'AND-1111-2222-3333-4444';
const midIos1 = 'IPD-5555-6666-7777-8888';
const midIosReinstall = 'IPD-9999-AAAA-BBBB-CCCC';

// 1. TRIAL without name is rejected with trial-name-required
let r = await post(lic, { action: 'activate', code: 'TRIAL', mid: mid1, name: 'DESKTOP-PC1', os: 'win', ver: '1.1.164' });
ok(r.status === 400 && r.j.code === 'trial-name-required', 'TRIAL without name returns 400 trial-name-required', r);

r = await post(lic, { action: 'activate', code: 'TRIAL', trialName: 'test', mid: mid1, name: 'DESKTOP-PC1', os: 'win', ver: '1.1.164' });
ok(r.status === 400 && r.j.code === 'trial-name-required', 'TRIAL with placeholder name "test" is rejected', r);

// 2. TRIAL with user name activates 5-day Test_<Name> account with full features and NO watermark
r = await post(lic, { action: 'activate', code: 'trial', trialName: 'Juan Dela Cruz', mid: mid1, name: 'DESKTOP-PC1', os: 'win', ver: '1.1.164', onlineCapable: true });
ok(r.status === 200 && r.j.ok && r.j.trial === true && r.j.selfTrial === true, 'TRIAL + name activates self-serve 5-day trial', r.j);
ok(r.j.days === SELF_TRIAL_DAYS && r.j.label === 'Test_Juan Dela Cruz', 'returns 5 days and Test_<Name> label', { days: r.j.days, label: r.j.label });
const lic1 = r.j.licence;
const p1 = readLicence(lic1);
ok(p1 && p1.typ === 'pb4u-desktop' && p1.mid === mid1, 'signed licence bound to device mid');
ok(p1.exp - p1.iat === 5 * core.DAY, 'licence expires in exactly 5 days', { diffDays: (p1.exp - p1.iat) / core.DAY });
ok(p1.feat.selfTrial === true && p1.feat.trial === true && p1.feat.watermark === false, 'marked selfTrial with NO watermark', p1.feat);
ok(p1.feat.trialContactUrl === FB_PAGE_URL, 'carries Photobooth4u Facebook URL');
ok(p1.feat.print.enabled && p1.feat.print.sizes.length === core.ALL_TEST_PRINT_SIZES.length, 'includes all test-account print sizes');
ok(p1.feat.traditional === true && p1.feat.gifOpt === true && p1.feat.retakeOpt === true && p1.feat.lockOpt === true && p1.feat.vouchers === true, 'includes full test-account options');
ok(p1.feat.extras.vintage && p1.feat.extras.roving && p1.feat.extras.flipbook && p1.feat.extras.video && p1.feat.extras.spin360 === false, 'includes test-account extras (excl. 360)');
ok(p1.feat.appMode === 'offline', 'defaults to Offline Mode');
const juanCode = r.j.code;

// 3. Automatically reflects in Admin → Codes → Test tabs (All test & Running)
const listTest = await post(admin, { action: 'list', filter: 'test', page: 1, size: 50 }, T);
ok(listTest.j.counts.test === 1 && listTest.j.counts.test_active === 1 && listTest.j.counts.test_unused === 0, 'Admin counts include self-trial in Test and Running', listTest.j.counts);
ok(listTest.j.rows.length === 1 && listTest.j.rows[0].label === 'Test_Juan Dela Cruz' && listTest.j.rows[0].selfTrial === true, 'Admin Test list shows Test_Juan Dela Cruz with selfTrial flag');

const listTestActive = await post(admin, { action: 'list', filter: 'test_active', page: 1, size: 50 }, T);
ok(listTestActive.j.rows.length === 1 && listTestActive.j.rows[0].code === juanCode, 'Admin test_active tab includes Test_Juan Dela Cruz');

// 4. Same device CANNOT repeat TRIAL -> returns Rhoxette + Photobooth4u Facebook prompt
const repeat1 = await post(lic, { action: 'activate', code: 'TRIAL', trialName: 'Fake Second Try', mid: mid1, name: 'DESKTOP-PC1', os: 'win', ver: '1.1.164' });
ok(repeat1.status === 403 && repeat1.j.code === 'trial-already-used', 'same device blocked from repeating TRIAL', repeat1);
ok(/Rhoxette/i.test(repeat1.j.error) && repeat1.j.error.includes(FB_PAGE_URL) && repeat1.j.contactUrl === FB_PAGE_URL, 'prompt directs user to developer Rhoxette & Photobooth4u Facebook page', repeat1.j.error);

// 5. Deactivating OR deleting the Test_ record STILL keeps the device blocked from repeating TRIAL
const deact = await post(lic, { action: 'deactivate', licence: lic1, mid: mid1 });
ok(deact.status === 200 && deact.j.ok === true, 'trial device can deactivate');
const repeatAfterDeact = await post(lic, { action: 'activate', code: 'TRIAL', trialName: 'After Deact', mid: mid1, name: 'DESKTOP-PC1', os: 'win', ver: '1.1.164' });
ok(repeatAfterDeact.status === 403 && repeatAfterDeact.j.code === 'trial-already-used', 'device remains blocked after deactivate');

const delRes = await post(admin, { action: 'delete', code: juanCode }, T);
ok(delRes.status === 200 && delRes.j.ok === true, 'Admin deletes Test_Juan Dela Cruz');
const repeatAfterDel = await post(lic, { action: 'activate', code: 'TRIAL', trialName: 'After Delete', mid: mid1, name: 'DESKTOP-PC1', os: 'win', ver: '1.1.164' });
ok(repeatAfterDel.status === 403 && repeatAfterDel.j.code === 'trial-already-used', 'device remains blocked even after Admin deletes the code');

// 6. Admin explicitly resets device trial -> device can trial again
const resetRes = await post(admin, { action: 'resettrialdevice', mid: mid1 }, T);
ok(resetRes.status === 200 && resetRes.j.ok === true, 'Admin resettrialdevice succeeds');
const retryAfterReset = await post(lic, { action: 'activate', code: 'TRIAL', trialName: 'Juan Retry', mid: mid1, name: 'DESKTOP-PC1', os: 'win', ver: '1.1.164' });
ok(retryAfterReset.status === 200 && retryAfterReset.j.ok === true && retryAfterReset.j.label === 'Test_Juan Retry', 'device can trial again after Admin explicitly clears lock');

// 7. A different device (Android tablet) CAN activate its own 5-day trial using CUSTOMTRIAL99 as well
const andAct = await post(lic, { action: 'activate', code: 'CUSTOMTRIAL99', trialName: 'Maria Santos', mid: mid2, name: 'Xiaomi Pad 5', os: 'android', ver: '1.2.78' });
ok(andAct.status === 200 && andAct.j.ok === true && andAct.j.label === 'Test_Maria Santos', 'different device activates its own 5-day trial with CUSTOMTRIAL99');
const mariaCode = andAct.j.code;
const mariaLic = andAct.j.licence;

// Check-in while active succeeds
const andChk = await post(lic, { action: 'checkin', licence: mariaLic, mid: mid2, ver: '1.2.41' });
ok(andChk.status === 200 && andChk.j.ok === true && readLicence(andChk.j.licence).feat.selfTrial === true, 'active 5-day trial check-in succeeds');

// 8. Admin upgrades Maria's trial to Monthly -> next check-in clears selfTrial flag & extends expiry!
const upg = await post(admin, { action: 'upgrade', code: mariaCode, plan: 'monthly' }, T);
ok(upg.status === 200 && upg.j.ok === true, 'Admin upgrades self-trial account to Monthly');
const andChkAfterUpg = await post(lic, { action: 'checkin', licence: mariaLic, mid: mid2, ver: '1.2.41' });
const pAfterUpg = readLicence(andChkAfterUpg.j.licence);
ok(andChkAfterUpg.j.ok === true && !pAfterUpg.feat.selfTrial && !pAfterUpg.feat.trial, 'upgraded self-trial clears selfTrial prompt on next check-in');

// 9. iOS Keychain reinstall guard (priorTrialMid blocks new mid and links it)
const iosAct = await post(lic, { action: 'activate', code: 'TRIAL', trialName: 'Carlo Studio', mid: midIos1, name: 'iPad Pro', os: 'ios', ver: '1.1.78' });
ok(iosAct.status === 200 && iosAct.j.ok === true && iosAct.j.label === 'Test_Carlo Studio', 'iPad activates 5-day trial');
const iosReinstallTry = await post(lic, { action: 'activate', code: 'TRIAL', trialName: 'Carlo Again', mid: midIosReinstall, priorTrialMid: midIos1, name: 'iPad Pro', os: 'ios', ver: '1.1.78' });
ok(iosReinstallTry.status === 403 && iosReinstallTry.j.code === 'trial-already-used', 'iPad reinstall with priorTrialMid is blocked');
const iosReinstallTry2 = await post(lic, { action: 'activate', code: 'TRIAL', trialName: 'Carlo Third', mid: midIosReinstall, name: 'iPad Pro', os: 'ios', ver: '1.1.78' });
ok(iosReinstallTry2.status === 403 && iosReinstallTry2.j.code === 'trial-already-used', 'reinstalled iPad new mid is permanently linked & blocked too');

// 10. Expired 5-day trial check-in returns revoked + expired + Rhoxette/FB message
const carloRec = await core.licenses().get(core.normCode(iosAct.j.code), { type: 'json' });
carloRec.expiresAt = Date.now() - 1000;
await core.putLicense(core.licenses(), carloRec.key, carloRec);
const expChk = await post(lic, { action: 'checkin', licence: iosAct.j.licence, mid: midIos1, ver: '1.1.78' });
ok(expChk.j.revoked === true && expChk.j.reason === 'expired' && expChk.j.code === 'trial-ended' && expChk.j.contactUrl === FB_PAGE_URL && /Rhoxette/i.test(expChk.j.error), 'expired 5-day trial check-in returns Rhoxette + FB message', expChk.j);

// 11. Wrong code is still refused; licence useless on another device
const bad = await post(lic, { action: 'activate', code: 'NOT-A-CODE', mid: mid2, name: 'x', os: 'android', ver: '1' });
ok(bad.status === 401, 'wrong code is still refused');
const otherDev = await post(lic, { action: 'checkin', licence: mariaLic, mid: 'ZZZZ-9999-YYYY-8888', ver: '1' });
ok(otherDev.status === 403, 'licence is useless on another device');

// 12. Web booth /api/redeem is UNCHANGED (still short web trial with CUSTOMTRIAL99, no name required)
const webTrial = await post(redeem, { code: 'CUSTOMTRIAL99', deviceId: 'web-browser-1' });
ok(webTrial.status === 200 && webTrial.j.ok === true && webTrial.j.type === 'trial' && webTrial.j.minutes === 15, 'Web /api/redeem keeps short web trial unchanged', webTrial.j);

// 13. Trial switched off in Admin blocks app TRIAL
const s = await core.getSettings();
await core.meta().setJSON('settings', { ...s, trialEnabled: false });
const offTry = await post(lic, { action: 'activate', code: 'TRIAL', trialName: 'Blocked Person', mid: 'WIN-NEW1-NEW2-NEW3-NEW4', name: 'New PC', os: 'win', ver: '1.1.164' });
ok(offTry.status !== 200, 'with trial switched off in Admin, TRIAL no longer activates');

// 14. Verify booth.src.html contains trial prompt & Facebook link
const boothSrc = readFileSync(join(repo, 'protected/src/booth.src.html'), 'utf8');
ok(boothSrc.includes('Your trial period ends in ') && boothSrc.includes(FB_PAGE_URL) && boothSrc.includes('Rhoxette'), 'booth.src.html has trial countdown prompt and Rhoxette / Photobooth4u Facebook link');

// 15. Desktop licence.mjs end-to-end integration (activate, status, info, repeat block)
await core.meta().setJSON('settings', { ...s, trialEnabled: true });
const { createPublicKey } = await import('node:crypto');
const pubB64 = createPublicKey({ key: Buffer.from(process.env.PB_LICENSE_KEY, 'base64'), format: 'der', type: 'pkcs8' }).export({ format: 'der', type: 'spki' }).toString('base64');
const deskLic = await import(url('desktop/lib/licence.mjs'));
const ddir = mkdtempSync(join(tmpdir(), 'pb-dsk-lic-'));
deskLic.initLicence({ dataDir: ddir, pubKeyB64: pubB64, version: '1.1.164' });
const fakeFetch = async (u, init) => lic(new Request(u, init), { ip: '5.5.5.5' });
const dNoName = await deskLic.activate(fakeFetch, 'TRIAL', '', '');
ok(!dNoName.ok && dNoName.code === 'trial-name-required', 'Desktop L.activate rejects TRIAL without name');
const dOk = await deskLic.activate(fakeFetch, 'TRIAL', '', 'Blessh Studio');
ok(dOk.ok && dOk.trial && dOk.days === 5 && dOk.label === 'Test_Blessh Studio', 'Desktop L.activate starts 5-day trial with name', dOk);
const dInfo = deskLic.info();
ok(dInfo.ok && dInfo.selfTrial === true && dInfo.isTrial === true && dInfo.contactUrl === FB_PAGE_URL, 'Desktop L.info reports selfTrial + FB URL');
const dRepeat = await deskLic.activate(fakeFetch, 'TRIAL', '', 'Blessh Second');
ok(!dRepeat.ok && dRepeat.code === 'trial-already-used' && dRepeat.contactUrl === FB_PAGE_URL, 'Desktop L.activate blocks repeat TRIAL on same machine');

// 15b. Reinstall guard: marker outside the app folder + priorTrialMid sent on activation.
const markFile = join(fakeHome, 'AppData', 'Local', '.pb4u-trial');
const markFile2 = join(fakeHome, '.pb4u-trial');
const markPath = existsSync(markFile) ? markFile : markFile2;
const markMid = existsSync(markPath) ? readFileSync(markPath, 'utf8').trim() : '';
ok(markMid === deskLic.machineId(), 'Desktop trial marker saved outside app data folder with device ID', { markPath, markMid });
let sentPrior = null;
const spyFetch = async (u, init) => { try { sentPrior = JSON.parse(init.body).priorTrialMid || null; } catch { /* ignore */ } return lic(new Request(u, init), { ip: '5.5.5.5' }); };
await deskLic.activate(spyFetch, 'TRIAL', '', 'Blessh Third');
ok(sentPrior === markMid, 'Desktop activation sends priorTrialMid from marker', sentPrior);
// Fresh data dir (app uninstalled) + brand-new device ID (hardware ID unreadable) -> still blocked via marker.
const newMid = 'WIN-ZZZZ-ZZZZ-ZZZZ-ZZZZ';
const reinstall = await post(lic, { action: 'activate', code: 'TRIAL', trialName: 'Blessh Reinstall', mid: newMid, priorTrialMid: markMid, name: 'DESKTOP-PC9', os: 'win', ver: '1.1.164' });
ok(reinstall.status !== 200 && reinstall.j.code === 'trial-already-used', 'Desktop reinstall with new device ID + marker is blocked', reinstall.j);

// 16. Download pages show 5-day TRIAL banner at top + /api/updates accepts TRIAL
const dlHtml = readFileSync(join(repo, 'public/downloads/index.html'), 'utf8');
const appHtml = readFileSync(join(repo, 'public/app/index.html'), 'utf8');
ok(dlHtml.includes('trial-banner') && dlHtml.includes('5 days') && dlHtml.includes('code: TRIAL'), 'public/downloads/index.html shows top 5-day TRIAL banner');
ok(appHtml.includes('trial-top-banner') && appHtml.includes('5 days') && appHtml.includes('code: TRIAL'), 'public/app/index.html shows top 5-day TRIAL banner');
const updatesFn = (await import(url('netlify/functions/updates.mjs'))).default;
const upTrial = await post(updatesFn, { code: 'TRIAL' });
ok(upTrial.status === 200 && upTrial.j.ok === true && upTrial.j.trial === true && upTrial.j.hasApp === true && !!upTrial.j.downloads?.windows, '/api/updates accepts TRIAL and returns app downloads', upTrial.j);

// 17. Android & iPad activation gates are scrollable so bottom buttons never clip
const kt = readFileSync(join(repo, 'android/app/src/main/java/com/photobooth4u/booth/MainActivity.kt'), 'utf8');
const sw = readFileSync(join(repo, 'ios/photobooth4u/ViewController.swift'), 'utf8');
ok(kt.includes('private fun buildGateView(): ScrollView') && kt.includes('isFillViewport = true') && kt.includes('ViewCompat.setOnApplyWindowInsetsListener'), 'Android MainActivity gate uses ScrollView + insets (no bottom cut-off)');
ok(sw.includes('private var gateScrollView: UIScrollView?') && sw.includes('scroll.contentLayoutGuide') && sw.includes('gateKeyboardChanged'), 'iPad ViewController gate uses UIScrollView + keyboard insets (no bottom cut-off)');

// 18. Admin Self-trial grouping: All self-trial + Laptop (Win/Mac) + Android tablet + iPad
const macAct = await post(lic, { action: 'activate', code: 'TRIAL', trialName: 'Mac Tester', mid: 'MAC-1111-2222-3333-4444', name: 'MacBook Air', os: 'mac', ver: '1.1.167' });
ok(macAct.status === 200 && macAct.j.ok === true, 'Mac laptop activates 5-day trial');
const manualTest = await post(admin, { action: 'create', label: 'Test_ManualAdmin', folderName: 'Test_ManualAdmin', days: 5, count: 1, maxDevices: 1, offlineOpt: true, offlineOnly: true }, T);
ok(manualTest.status === 200 && Array.isArray(manualTest.j.created) && manualTest.j.created.length === 1, 'Admin creates manual Test account (non self-trial)', manualTest.j);

// Simulate an older index row saved before trialOs existed (only trialMid prefix present)
const ixBefore = await core.readIndex();
const mariaKey = core.normCode(mariaCode);
if (ixBefore && ixBefore.rows && ixBefore.rows[mariaKey]) {
  delete ixBefore.rows[mariaKey].trialOs;
  await core.meta().setJSON('index-v1', ixBefore);
}

const stAll = await post(admin, { action: 'list', filter: 'selftrial', page: 1, size: 50 }, T);
const stLap = await post(admin, { action: 'list', filter: 'selftrial_laptop', page: 1, size: 50 }, T);
const stAnd = await post(admin, { action: 'list', filter: 'selftrial_android', page: 1, size: 50 }, T);
const stIos = await post(admin, { action: 'list', filter: 'selftrial_ios', page: 1, size: 50 }, T);
ok(stAll.status === 200 && stAll.j.counts.selftrial === 5, 'Admin counts.selftrial tracks all 5 self-trials (excludes manual Test_)', stAll.j.counts);
ok(stAll.j.counts.selftrial_laptop === 3 && stAll.j.counts.selftrial_android === 1 && stAll.j.counts.selftrial_ios === 1, 'Admin self-trial platform counts match (3 laptop win/mac, 1 android, 1 ipad)', stAll.j.counts);
ok(stAll.j.rows.every((r) => r.selfTrial === true) && !stAll.j.rows.some((r) => r.label === 'Test_ManualAdmin'), 'selftrial filter returns only self-trials');
ok(stLap.j.rows.length === 3 && stLap.j.rows.every((r) => r.trialOs === 'win' || r.trialOs === 'mac') && stLap.j.rows.some((r) => r.label === 'Test_Mac Tester'), 'selftrial_laptop filter returns Windows + Mac self-trials', stLap.j.rows.map((r) => [r.label, r.trialOs]));
ok(stAnd.j.rows.length === 1 && stAnd.j.rows[0].label === 'Test_Maria Santos' && stAnd.j.rows[0].trialOs === 'android', 'selftrial_android filter infers & returns Android tablet self-trials (even without stored trialOs)', stAnd.j.rows.map((r) => [r.label, r.trialOs]));
ok(stIos.j.rows.length === 1 && stIos.j.rows[0].label === 'Test_Carlo Studio' && stIos.j.rows[0].trialOs === 'ios', 'selftrial_ios filter returns iPad self-trials', stIos.j.rows.map((r) => [r.label, r.trialOs]));
const adminHtmlSrc = readFileSync(join(repo, 'public/admin.html'), 'utf8');
ok(adminHtmlSrc.includes('SELF_TRIAL_FILTERS') && adminHtmlSrc.includes('Laptop (Win/Mac)') && adminHtmlSrc.includes('Android tablet') && adminHtmlSrc.includes('st-sec-head'), 'public/admin.html renders Self-trial filter group and platform section headers');

// 12. Laptop self-trials get Online + Offline at the next check-in (app restart), once; tablets do only from an app version with the switch (boothModes).
for (const [os, mid, want] of [['win', 'WIN-DUAL-0001-0001-0001', 'both'], ['mac', 'MAC-DUAL-0001-0001-0001', 'both'], ['android', 'AND-DUAL-0001-0001-0001', 'offline'], ['ios', 'IPD-DUAL-0001-0001-0001', 'offline']]) {
  const a = await post(lic, { action: 'activate', code: 'TRIAL', trialName: 'Dual ' + os, mid, name: 'x', os, ver: '1.1.200', onlineCapable: true });
  const checkin = () => post(lic, { action: 'checkin', licence: a.j.licence, mid, ver: '1.1.200', onlineCapable: true });
  const c = await checkin(), p = readLicence(c.j.licence);
  ok(p.feat.appMode === want && c.j.appMode === want, os + ' self-trial is ' + want + ' after a restart', p.feat.appMode);
  ok(p.exp === readLicence(a.j.licence).exp, os + ' self-trial end date is unchanged');
  await post(admin, { action: 'codemode', code: a.j.code, mode: 'offline' }, T);
  ok((await checkin()).j.appMode === 'offline', os + ' self-trial set back to Offline by Admin stays Offline');
}
for (const [os, mid] of [['android', 'AND-DUAL-0002-0002-0002'], ['ios', 'IPD-DUAL-0002-0002-0002']]) {
  const a = await post(lic, { action: 'activate', code: 'TRIAL', trialName: 'Tab ' + os, mid, name: 'x', os, ver: '1.0.0' });
  const c = await post(lic, { action: 'checkin', licence: a.j.licence, mid, ver: '9.9.9', boothModes: true });
  ok(readLicence(c.j.licence).feat.appMode === 'both', os + ' self-trial becomes both once its app is updated');
  const t = await post(ticket, { licence: c.j.licence, mid, folderKey: 'Test_Tab ' + os });
  ok(t.status === 200 && !!t.j.ticket, os + ' self-trial can get an upload ticket', t);
  const other = await post(ticket, { licence: c.j.licence, mid, folderKey: 'Somebody else' });
  ok(other.status === 403, os + ' self-trial cannot use another folder');
  const n = await post(lic, { action: 'activate', code: 'TRIAL', trialName: 'New ' + os, mid: mid.replace(/2$/, '3'), name: 'x', os, ver: '9.9.9', boothModes: true });
  ok(n.j.appMode === 'both' && readLicence(n.j.licence).feat.appMode === 'both', 'a new ' + os + ' self-trial starts with both');
}
// Codes made by Admin (paying clients and manual Test_ codes) are not changed.
const manual = await post(admin, { action: 'create', label: 'Paying Client', days: 30, offlineOpt: true, offlineOnly: true, appMode: 'offline' }, T);
const manualCode = manual.j.created[0].code;
const mAct = await post(lic, { action: 'activate', code: manualCode, mid: 'WIN-PAID-0001-0001-0001', name: 'x', os: 'win', ver: '1.1.200', onlineCapable: true });
const mChk = await post(lic, { action: 'checkin', licence: mAct.j.licence, mid: 'WIN-PAID-0001-0001-0001', ver: '1.1.200', onlineCapable: true, boothModes: true });
ok(mChk.j.ok === true && mChk.j.appMode === 'offline', 'a client code set to Offline is not changed', { c: manual.j, m: mChk.j.appMode });

await server.stop();
if (fails) { console.error(fails + ' check(s) failed'); process.exit(1); }
console.log('OK: self-serve 5-day app trial');
process.exit(0);
