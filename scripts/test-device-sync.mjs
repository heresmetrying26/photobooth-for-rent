// "Sync with other devices" (Setup > Share): each device keeps its own setup unless the renter links them.
// Run from the repo root: node scripts/test-device-sync.mjs
// A REAL local @netlify/blobs store stands in for the website; the laptop runs the desktop app's own sync code
// (desktop/lib/setup-sync.mjs + the server functions copied as scripts/prepare.mjs copies them); a tablet app and a
// browser call the website directly, as they do in real life.
import { pathToFileURL } from 'node:url';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateKeyPairSync } from 'node:crypto';

const repo = process.argv[2] || process.cwd();
const url = (p) => pathToFileURL(join(repo, p)).href;
const tmp = mkdtempSync(join(tmpdir(), 'pb-devsync-'));
process.env.USERPROFILE = process.env.HOME = join(tmp, 'home');   // the laptop's licence clock file must not be the real one
mkdirSync(process.env.HOME, { recursive: true });

const { BlobsServer } = await import(url('node_modules/@netlify/blobs/dist/server.js'));
const blobs = new BlobsServer({ directory: join(tmp, 'blobs'), token: 'test-token', port: 0, logger: () => {} });
const { port } = await blobs.start();
process.env.NETLIFY_BLOBS_CONTEXT = Buffer.from(JSON.stringify({ edgeURL: 'http://localhost:' + port, uncachedEdgeURL: 'http://localhost:' + port, token: 'test-token', siteID: 'test-site' })).toString('base64');
const { privateKey } = generateKeyPairSync('ed25519');
process.env.PB_LICENSE_KEY = privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64');
process.env.ADMIN_PASSWORD = 'test-admin-pw';

// ---- the laptop's copy of the server functions (same rewrite as desktop/scripts/prepare.mjs) ----
const build = join(tmp, 'build');
mkdirSync(join(build, 'server', 'lib'), { recursive: true });
mkdirSync(join(build, 'server', 'functions'), { recursive: true });
for (const rel of ['lib/core.mjs', 'lib/pay.mjs', 'lib/profiles-merge.mjs', 'lib/device-sync.mjs', 'lib/license.mjs', 'functions/setup.mjs']) {
  const s = readFileSync(join(repo, 'netlify', rel), 'utf8').replace(/from '@netlify\/blobs';/, "from '" + url('desktop/lib/store.mjs') + "';");
  writeFileSync(join(build, 'server', rel), s);
}
const laptopServer = await import(url('desktop/lib/server.mjs'));
laptopServer.initServer({ buildDir: build, dataDir: join(tmp, 'laptop') });   // also sets TOKEN_SECRET etc.

const admin = (await import(url('netlify/functions/admin.mjs'))).default;
const license = (await import(url('netlify/functions/license.mjs'))).default;
const redeem = (await import(url('netlify/functions/redeem.mjs'))).default;
const cloud = (await import(url('netlify/functions/setup.mjs'))).default;
const licLib = await import(url('netlify/lib/license.mjs'));

let ipn = 0;
const call = async (fn, body, auth) => {
  const r = await fn(new Request('http://x/api', { method: 'POST', headers: { 'content-type': 'application/json', ...(auth ? { authorization: 'Bearer ' + auth } : {}) }, body: JSON.stringify(body) }), { ip: '10.3.0.' + (++ipn % 250) });
  return { status: r.status, ...(await r.json().catch(() => ({}))) };
};
let fails = 0;
const check = (name, ok, extra) => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok || extra === undefined ? '' : '  ' + JSON.stringify(extra).slice(0, 300))); if (!ok) fails++; };

const desk = await import(url('desktop/lib/licence.mjs'));
const sync = await import(url('desktop/lib/setup-sync.mjs'));

const T = (await call(admin, { action: 'login', password: 'test-admin-pw' })).token;
const made = await call(admin, { action: 'create', days: 30, label: 'Sync Tester', folderName: 'Sync Tester', maxDevices: 5, offlineOpt: true, appMode: 'both' }, T);
const code = made.created && made.created[0].code;
check('(setup) a 30-day code with 5 devices', !!code, made);

// ---- laptop app ----
desk.initLicence({ dataDir: join(tmp, 'laptop'), pubKeyB64: licLib.publicKeyInfo().spki, version: '1.0.0' });
const la = await call(license, { action: 'activate', code, mid: desk.machineId(), name: 'Booth laptop', os: 'win', ver: '1.0.0' });
const stored = desk.activateOffline(la.licence || '');
check('(setup) the laptop activates', la.ok === true && desk.status().ok === true, [la.error, stored]);
const deviceId = desk.deviceId();
await laptopServer.syncRecord(desk.status().p, deviceId, true);
const token = await laptopServer.localToken(deviceId);
let online = true, lastDown = 0;   // bytes the laptop last downloaded from the website
sync.initSetupSync({
  dataDir: join(tmp, 'laptop'),
  fetchFn: async (u, o) => {
    if (!online) throw new Error('offline');
    const res = await cloud(new Request(u, { method: 'POST', headers: o.headers, body: o.body }), { ip: '10.4.0.1' });
    lastDown = (await res.clone().text()).length;
    return res;
  }
});
// What the booth page on the laptop sends (setupBody): a per-device, per-event app booth.
const lap = async (action, event, extra, headers) => {
  const body = { token, deviceId, event, perDevice: true, perEvent: true, action, ...(extra || {}) };
  const r = await sync.handleSetupRequest(new Request('app://booth/api/setup', { method: 'POST', headers: { 'content-type': 'application/json', ...(headers || {}) }, body: JSON.stringify(body) }));
  return { status: r.status, ...(await r.json()) };
};

// ---- tablet app ----
const tabMid = 'AND-TABL-ETTA-BLET-0001';
const ta = await call(license, { action: 'activate', code, mid: tabMid, name: 'Booth tablet', os: 'android', ver: '1.0.0' });
check('(setup) the tablet activates', ta.ok === true && !!ta.licence, ta.error);
const tab = (action, event, extra) => call(cloud, { licence: ta.licence, mid: tabMid, event, perDevice: true, perEvent: true, action, ...(extra || {}) });
const oldTab = (action, event, extra) => call(cloud, { licence: ta.licence, mid: tabMid, event, perEvent: true, action, ...(extra || {}) });   // an app not updated yet

// ---- browser ----
const webDev = 'web-device-AAAAAAAA';
const rd = await call(redeem, { code, deviceId: webDev });
check('(setup) a browser signs in', !!rd.token, rd);
const web = (action, extra) => call(cloud, { token: rd.token, deviceId: webDev, event: '', perDevice: true, action, ...(extra || {}) });

const S = (name) => ({ v: 1, label: name });
const label = (r) => r.settings && r.settings.label;

console.log('\n-- the laptop keeps one setup per event --');
await lap('save', 'Standard', { settings: S('standard receipt') });
await lap('save', 'Receipt party', { settings: S('party receipt') });
let r = await lap('get', 'Standard');
check('going back to an earlier event gets that event’s setup, not the last one saved', label(r) === 'standard receipt' && !r.carried, r);
online = false;
r = await lap('get', 'Standard');
check('...also with no internet', label(r) === 'standard receipt', r);
online = true;
// The booth asks every 30 seconds: an unchanged setup must not be written to the laptop's disk again each time.
const saved = join(tmp, 'laptop', 'store', 'setups');
const stamps = () => readdirSync(saved).map((f) => f + ':' + statSync(join(saved, f)).mtimeMs).join();
await lap('get', 'Standard');
const before = stamps();
await new Promise((res) => setTimeout(res, 30));
await lap('get', 'Standard');
check('checking for changes writes nothing when nothing changed', stamps() === before);

console.log('\n-- sync is off by default --');
r = await tab('get', 'Standard');
check('a device with nothing of its own is only offered a starting point', r.carried === true && r.shared === false, r);
await tab('save', 'Standard', { settings: S('tablet receipt') });
r = await lap('get', 'Standard');
check('the tablet’s change does not reach the laptop', label(r) === 'standard receipt', r);
await lap('save', 'Standard', { settings: S('standard receipt 2') });
r = await tab('get', 'Standard');
check('the laptop’s change does not reach the tablet', label(r) === 'tablet receipt' && !r.carried, r);
r = await web('get');
check('a third device is never silently synced', r.shared === false && (!r.settings || r.carried === true), r);
await web('save', { settings: S('web setup') });
check('...and then keeps its own', label(await web('get')) === 'web setup');

console.log('\n-- an app that has not been updated --');
await oldTab('save', '', { settings: S('old app setup') });
r = await lap('get', 'Standard');
check('an older app’s save does not change an updated laptop', label(r) === 'standard receipt 2', r);
r = await web('get');
check('...or an updated browser', label(r) === 'web setup', r);

console.log('\n-- choosing devices --');
await tab('save', 'Other', { settings: S('tablet other, before linking') });
await lap('save', 'Both had it', { settings: S('laptop, before linking') });
await tab('save', 'Both had it', { settings: S('tablet, before linking') });
r = await lap('sync-get', 'Standard');
check('the laptop lists the other devices, none ticked', r.ok && r.shared === false && r.devices.length === 2 && r.devices.every((d) => !d.linked), r);
check('...by name, without their device ids', r.devices.some((d) => d.name === 'Booth tablet') && !JSON.stringify(r).includes(webDev), r);
const tabRef = r.devices.find((d) => d.name === 'Booth tablet').ref;
const webRef = r.devices.find((d) => d.ref !== tabRef).ref;
online = false;
r = await lap('sync-set', 'Standard', { peers: [tabRef] });
check('with no internet, choosing devices says so', r.ok === false && r.offline === true, r);
online = true;

const tabletSeenAt = (await tab('get', 'Standard')).updatedAt;
await lap('save', 'Standard', { settings: S('laptop picture'), image: 'data:image/png;base64,AAAA' });
r = await lap('sync-set', 'Standard', { peers: [tabRef] });
check('ticking the tablet turns sync on', r.ok && r.shared === true && r.devices.find((d) => d.ref === tabRef).linked, r);
check('...and the laptop need not fetch its own setup again', r.updatedAt > 0 && (await lap('get', 'Standard', { have: r.updatedAt })).same === true, r);
r = await tab('save', 'Standard', { settings: S('tablet, not reloaded yet'), seenAt: tabletSeenAt, updatedAt: Date.now() });
check('a tablet that has not reloaded since cannot overwrite what was just shared', r.outdated === true && label(r) === 'laptop picture', r);
r = await tab('get', 'Standard');
check('the tablet gets the laptop’s setup, with the backdrop photo', label(r) === 'laptop picture' && r.image === 'data:image/png;base64,AAAA' && r.shared === true && !r.carried, r);
r = await lap('get', 'Both had it');
check('setups saved before linking are not swapped', label(r) === 'laptop, before linking', r);
r = await tab('get', 'Both had it');
check('...on either side', label(r) === 'tablet, before linking', r);
r = await lap('get', 'Other');
check('an event only the other linked device has can be opened', label(r) === 'tablet other, before linking' && !r.carried, r);
r = await web('get');
check('an unticked device is left alone', label(r) === 'web setup' && r.shared === false, r);

await tab('save', 'Standard', { settings: S('changed on tablet'), seenAt: (await tab('get', 'Standard')).updatedAt });
r = await lap('get', 'Standard');
check('a change on the tablet reaches the laptop', label(r) === 'changed on tablet' && r.shared === true, r);

console.log('\n-- the 30 second check downloads nothing when nothing changed --');
const lapNow = await lap('get', 'Standard');
r = await lap('get', 'Standard', { have: lapNow.updatedAt });
check('nothing new: the laptop booth gets no setup or photo back', r.same === true && !r.settings && !r.image && r.updatedAt === lapNow.updatedAt, r);
check('...and the laptop downloads almost nothing', lastDown > 0 && lastDown < 2000, lastDown);
const tabNow = await tab('get', 'Standard');
r = await tab('get', 'Standard', { have: tabNow.updatedAt });
check('the same for a tablet or browser', r.same === true && !r.settings && !r.image && r.shared === true, r);
r = await tab('get', 'Standard', { peek: true });
check('the welcome preset check never gets the setup', r.same === true && !r.settings && !r.image && r.adminPresetUpdatedAt !== undefined, r);
r = await lap('get', 'Standard', { peek: true });
check('...on the laptop too', r.same === true && !r.settings && !r.image, r);
await tab('save', 'Standard', { settings: S('newer on tablet'), seenAt: tabNow.updatedAt });
r = await lap('get', 'Standard', { have: lapNow.updatedAt });
check('a newer one still arrives in full, photo included', label(r) === 'newer on tablet' && !!r.image && !r.same, r);
online = false;
const off = await lap('get', 'Standard', { have: r.updatedAt });
check('offline: the check is just as small', off.same === true && !off.settings, off);
check('offline: opening the event still loads it', label(await lap('get', 'Standard')) === 'newer on tablet');
online = true;

r = await lap('sync-set', 'Standard', { peers: [tabRef, webRef] });
check('several devices can be ticked', r.ok && r.devices.every((d) => d.linked), r);
await web('get');
await web('save', { event: 'Standard', settings: S('changed in browser'), seenAt: Date.now() });
r = await tab('get', 'Standard');
check('a browser’s change (it keeps one setup) reaches the apps’ open event', label(r) === 'changed in browser', r);
r = await lap('get', 'Standard');
check('...on the laptop too', label(r) === 'changed in browser', r);
r = await lap('get', 'Both had it');
check('...and does not spill into the next event opened', label(r) === 'laptop, before linking', r);
await lap('save', 'Standard', { settings: S('laptop again'), seenAt: (await lap('get', 'Standard')).updatedAt });
r = await web('get');
check('an app’s save reaches the browser', label(r) === 'laptop again', r);
await web('save', { settings: S('changed in browser'), seenAt: Date.now() });

console.log('\n-- turning it off --');
await lap('get', 'Standard');
r = await lap('sync-set', 'Standard', { peers: [] });
check('switching off takes only this device out', r.ok && r.shared === false, r);
check('...the other two stay linked', (await tab('sync-get', '')).devices.filter((d) => d.linked).length === 1);
await tab('save', 'Standard', { settings: S('tablet after off'), seenAt: Date.now() });
r = await lap('get', 'Standard');
check('the laptop keeps what it had and stops following', label(r) === 'changed in browser', r);

console.log('\n-- saved while offline --');
online = false;
r = await lap('save', 'Offline event', { settings: S('made offline') });
check('the save is kept on the laptop', r.ok && r.synced === false, r);
online = true;
await sync.syncAllNow();
online = false;
check('it is still the offline event’s setup', label(await lap('get', 'Offline event')) === 'made offline');
online = true;
r = await lap('get', 'Offline event');
check('...and is backed up under that event once online', label(r) === 'made offline' && !r.carried, r);
r = await tab('get', 'Offline event');
check('...without reaching an unlinked tablet as its own', r.carried === true || !r.settings, r);

console.log('\n-- the iPad page served by the laptop --');
await lap('get', 'Standard');
const lan = async (action, extra) => {
  const body = { token, deviceId, event: '', perDevice: true, action, ...(extra || {}) };
  const res = await sync.handleSetupRequest(new Request('app://booth/api/setup', { method: 'POST', headers: { 'content-type': 'application/json', 'x-pb-lan': '1' }, body: JSON.stringify(body) }));
  return res.json();
};
r = await lan('get');
check('it follows the event the laptop is on', label(r) === 'changed in browser', r);

console.log('\n-- a Lifetime code (every device keeps a setup per event) --');
const life = await call(admin, { action: 'create', lifetime: true, label: 'Life Tester', maxDevices: 5 }, T);
const lifeCode = life.created && life.created[0].code;
const browser = async (devId) => {
  const t = (await call(redeem, { code: lifeCode, deviceId: devId })).token;
  return (action, event, extra) => call(cloud, { token: t, deviceId: devId, event, perDevice: true, action, ...(extra || {}) });
};
const one = await browser('life-device-one-11111');
const two = await browser('life-device-two-22222');
await one('save', 'Wedding', { settings: S('one wedding') });
r = await two('get', '');
check('a new device is offered the latest event and its setup as a start', r.latestEvent === 'Wedding' && label(r) === 'one wedding' && r.carried === true, r);
await two('save', 'Wedding', { settings: S('two wedding') });
check('...and then keeps its own for that event', label(await one('get', 'Wedding')) === 'one wedding' && label(await two('get', 'Wedding')) === 'two wedding');
await one('save', 'Debut', { settings: S('one debut') });
r = await two('get', '');
check('another device’s newer event is not opened by itself', r.latestEvent === 'Wedding' && label(r) === 'two wedding', r);
const otherRef = (await one('sync-get', 'Wedding')).devices[0].ref;
await one('sync-set', 'Wedding', { peers: [otherRef] });
check('linked: the other device gets this event', label(await two('get', 'Wedding')) === 'one wedding');
await two('save', 'Debut', { settings: S('two debut'), seenAt: Date.now() });
check('...and later changes reach each other per event', label(await one('get', 'Debut')) === 'two debut' && label(await one('get', 'Wedding')) === 'one wedding');

await blobs.stop();
console.log(fails ? '\n' + fails + ' FAILED' : '\nALL PASSED');
process.exit(fails ? 1 : 0);
