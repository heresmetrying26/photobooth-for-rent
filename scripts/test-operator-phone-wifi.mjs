// The operator's phone (/pay/<token>) on the booth Wi-Fi (client report 2027-01-02, Windows laptop app 1.1.215): "Can't reach the booth" and Safari
// "the server stopped responding" while a guest was in a session, although the phone was on the booth Wi-Fi.
//   1. The app's own Wi-Fi timer (hotspot.mjs) run through pretend evenings of 4 hours with forgotten phones on the booth Wi-Fi: how often does
//      it restart the Wi-Fi? Must be never (automatic clearing was removed in 1.1.216). Only the Clear idle phones button does.
//   2. The real phone page in Chrome, behind a network that swallows everything for 6 s and never brings the old connections back (a Wi-Fi
//      restart): how long until it is connected again?
//   node scripts/test-operator-phone-wifi.mjs
//   DESKTOP_LIB=/path/to/older/desktop/lib node scripts/test-operator-phone-wifi.mjs      the same on another version (reports, does not stop)
import assert from 'node:assert/strict';
import net from 'node:net';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const LIB = resolve(process.env.DESKTOP_LIB || join(ROOT, 'desktop', 'lib'));
const OTHER = !!process.env.DESKTOP_LIB;
const load = (f) => import(pathToFileURL(join(LIB, f)).href);
const photos = await load('photos.mjs'), pay = await load('pay-phone.mjs');
let bad = 0;
const check = (name, ok, more = '') => { if (!ok) bad++; console.log((ok ? 'PASS: ' : 'FAIL: ') + name + (more ? ' (' + more + ')' : '')); };

const dir = mkdtempSync(join(tmpdir(), 'pb4u-opphone-'));
mkdirSync(join(dir, 'data'), { recursive: true });
photos.initPhotos({ root: join(dir, 'photos'), dataDir: join(dir, 'data'), makeThumb: async () => null });
// like the booth page: a confirmed payment is gone before the phone gets its answer
pay.setPayPhoneHandler(async (p) => { if (p.do === 'confirm') pay.payPhoneStateSet({ ready: true, count: 138, total: 30913, waiting: null }); return { ok: true }; });
const port = await photos.startShareServer();
const local = 'http://127.0.0.1:' + port, P = '/pay/' + pay.payPhoneToken();
const key = (await (await fetch(local + P + '/act', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"do":"unlock","pin":"1234"}' })).json()).key;
assert(key, 'the phone is signed in');

// ---------- 1. pretend evenings ----------
const realNow = Date.now;
{
  // The real file, as on Windows; only the three things that touch Windows are stood in for: the platform, the hotspot's address, PowerShell.
  let src = readFileSync(join(LIB, 'hotspot.mjs'), 'utf8');
  for (const [a, b] of [["const IS_WIN = platform() === 'win32';", 'const IS_WIN = true;'], ['export function hotspotUp() {', 'export function hotspotUp() {\n  return globalThis.__hs.up;'],
    ['function runPs(args, timeout) {', 'function runPs(args, timeout) {\n  return globalThis.__hs.ps(args);']]) { assert(src.includes(a), a); src = src.replace(a, () => b); }
  const file = join(dir, 'hotspot-win.mjs'); writeFileSync(file, src);
  const H = globalThis.__hs = { up: true, clients: 0, max: 20, did: {}, ps: async (args) => {
    const mode = args[args.indexOf('-Mode') + 1]; H.did[mode] = (H.did[mode] || 0) + 1;
    return { code: 0, err: '', out: JSON.stringify({ ok: true, state: 'On', clients: H.clients, maxClients: H.max, regMaxClients: 20, venueWifi: '' }) };
  } };
  const realInterval = globalThis.setInterval; let tick = null;
  globalThis.setInterval = (fn) => { tick = fn; return { unref() {} }; };
  const hs = await import(pathToFileURL(file).href);
  const cfg = { ssid: 'booth', pass: 'password1', autoRecycle: true };     // a laptop that had automatic clearing on
  let now = realNow(); Date.now = () => now;
  try {
    hs.initHotspot({ get: () => cfg, save: () => {}, logger: () => {}, getTraffic: () => ({ activeTransfers: 0, lastGuestActivityAt: now - 200_000, staffPhones: 1 }) });
    globalThis.setInterval = realInterval;
    await new Promise((r) => setTimeout(r, 300));
    cfg.on = true;
    for (const [name, clients, max] of [['a few forgotten phones', 6, 20], ['full, 20 of 20', 20, 20], ['full, a Wi-Fi card for 8', 8, 8]]) {
      H.clients = clients; H.max = max; H.did = {};
      for (let i = 0; i < 4 * 240; i++) {
        now += 15_000; if (i % 24 === 0) hs.hotspotWake();      // a photo is saved every 6 minutes
        tick(); await new Promise((r) => setImmediate(r)); await new Promise((r) => setImmediate(r));
      }
      const n = (H.did.recycle || 0) + (H.did.stop || 0) + (H.did.start || 0);
      check('4 hours, ' + name + ': the booth Wi-Fi is never restarted', n === 0 && H.did.status > 400, n + ' restarts, phones counted ' + (H.did.status || 0) + ' times');
    }
    H.did = {}; const r = await hs.hotspotRecycle();
    check('the Clear idle phones button still works', r.ok === true && H.did.recycle === 1, JSON.stringify(H.did));
    H.did = {}; H.up = false; tick(); await new Promise((x) => setTimeout(x, 50));
    check('a booth Wi-Fi that went off by itself is still started again', H.did.start === 1, JSON.stringify(H.did));
    if (!OTHER) check('the old setting is gone', !('autoRecycle' in cfg) && !('autoRecycle' in hs.hotspotInfo()) && cfg.ssid === 'booth' && cfg.pass === 'password1');
  } finally { Date.now = realNow; globalThis.setInterval = realInterval; }
}
pay.payPhoneStateSet({ ready: true, count: 137, total: 30663, waiting: null });

// ---------- 2. the real page after a Wi-Fi restart ----------
let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { console.log('SKIP: the page check needs Playwright'); }
if (chromium) {
  // A network in between: while `down`, and for every connection that was open when it went down, bytes go nowhere and nobody is told.
  let down = false; const open = new Set();
  const proxy = net.createServer((c) => {
    const o = { dead: down }; open.add(o);
    const u = down ? null : net.connect(port, '127.0.0.1');
    c.on('data', (b) => { if (!o.dead && !down && u) u.write(b); }); if (u) u.on('data', (b) => { if (!o.dead && !down) c.write(b); });
    const end = () => { open.delete(o); c.destroy(); if (u) u.destroy(); };
    c.on('error', end); c.on('close', end); if (u) { u.on('error', () => {}); u.on('close', () => { if (!o.dead) end(); }); }
  });
  await new Promise((r) => proxy.listen(0, '127.0.0.1', r));
  const cut = async (ms) => { down = true; for (const o of open) o.dead = true; await new Promise((r) => setTimeout(r, ms)); for (const o of open) o.dead = true; down = false; };
  const logs = []; if (pay.setPayPhoneLog) pay.setPayPhoneLog((m) => logs.push(m));
  const b = await chromium.launch();
  try {
    const p = await (await b.newContext({ viewport: { width: 390, height: 750 } })).newPage();
    const errs = []; p.on('pageerror', (e) => errs.push(String(e)));
    await p.addInitScript(([k, v]) => { localStorage.setItem(k, v); }, ['pb_pay_key_' + pay.payPhoneToken(), key]);
    await p.goto('http://127.0.0.1:' + proxy.address().port + P);
    const on = () => p.waitForFunction(() => /Connected to the booth/.test(document.body.innerText), null, { timeout: 150_000 });
    await on();
    check('the page connects', true);
    await p.waitForTimeout(2000);
    await cut(6000);
    const t0 = realNow();
    // a guest starts to pay while the phone is still finding its way back
    pay.payPhoneStateSet({ ready: true, count: 137, total: 30663, waiting: { id: 'pay9', amount: 250, label: '', at: realNow() } });
    await p.waitForFunction(() => /A guest is waiting to pay/.test(document.body.innerText), null, { timeout: 150_000 }).catch(() => {});
    const s = (realNow() - t0) / 1000;
    check('a 6 second Wi-Fi restart: the waiting payment is on the phone within 8 s', s < 8, s.toFixed(1) + ' s after the Wi-Fi was back');
    await p.click('#ok');
    await p.waitForFunction(() => /confirmed\. The guest can start/.test(document.body.innerText), null, { timeout: 15_000 });
    check('and one tap confirms it', true);
    await p.waitForTimeout(6000);   // the "confirmed" line goes away
    // longer: it says so, tells what to check, and still comes back by itself
    down = true; for (const o of open) o.dead = true;
    await p.waitForTimeout(13_000);
    const txt = await p.evaluate(() => document.body.innerText);
    if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT });
    check('while the booth is away it does not say "No guest is waiting to pay"', !/No guest is waiting/.test(txt) && /Reconnecting/.test(txt) && /mobile data is off/.test(txt), txt.replace(/\s+/g, ' ').slice(0, 60));
    await p.waitForTimeout(15_000);
    for (const o of open) o.dead = true; down = false;
    const t1 = realNow(); await on(); const s1 = (realNow() - t1) / 1000;
    check('a 28 second loss: connected again within 13 s', s1 < 13, s1.toFixed(1) + ' s after the Wi-Fi was back');
    await p.waitForTimeout(3500);
    check('the laptop\'s log says how long the phone was cut off', logs.some((l) => /could not reach the booth for (2|3)\d s/.test(l)), logs.join(' | '));
    // the page asks one question at a time, also after the phone was locked and opened a few times
    for (let i = 0; i < 6; i++) await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await p.waitForTimeout(1500);
    let asked = 0; p.on('request', (r) => { if (/\/state/.test(r.url())) asked++; });
    await p.waitForTimeout(6000);
    check('one question every 1.5 s, not one per unlock', asked <= 5, asked + ' in 6 s');
    check('no script errors', errs.length === 0, errs.join(' | '));
  } finally { await b.close(); proxy.close(); }
}

photos.stopShareServer();
rmSync(dir, { recursive: true, force: true });
console.log(bad ? 'FAILED: ' + bad : 'OK: the operator\'s phone keeps the booth');
process.exit(bad && !OTHER ? 1 : 0);
