// The operator's phone (/pay/<token>) on the booth Wi-Fi (client report 2027-01-02, Windows laptop app 1.1.215): "Can't reach the booth" and Safari
// "the server stopped responding" while a guest was in a session, although the phone was on the booth Wi-Fi.
//   1. Auto-clear is off since 1.1.216. For who switches it on: pretend evenings through the app's own rules (hotspot.mjs, photos.mjs, pay-phone.mjs): how often is the booth Wi-Fi restarted under the
//      operator's phone in the middle of a guest's session? Must be never.
//   2. The real phone page in Chrome, behind a network that swallows everything for 6 s and never brings the old connections back (a Wi-Fi
//      restart): how long until it is connected again?
//   3. and 4. The real booth page in Chrome tells the laptop when a guest is busy.
//   node scripts/test-operator-phone-wifi.mjs
//   DESKTOP_LIB=/path/to/older/desktop/lib node scripts/test-operator-phone-wifi.mjs      the same on another version (reports, does not stop)
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const LIB = resolve(process.env.DESKTOP_LIB || join(ROOT, 'desktop', 'lib'));
const OTHER = !!process.env.DESKTOP_LIB;
const load = (f) => import(pathToFileURL(join(LIB, f)).href);
const hotspot = await load('hotspot.mjs'), photos = await load('photos.mjs'), pay = await load('pay-phone.mjs');
let bad = 0;
const check = (name, ok, more = '') => { if (!ok) bad++; console.log((ok ? 'PASS: ' : 'FAIL: ') + name + (more ? ' (' + more + ')' : '')); };

const dir = mkdtempSync(join(tmpdir(), 'pb4u-opphone-'));
mkdirSync(join(dir, 'data'), { recursive: true });
photos.initPhotos({ root: join(dir, 'photos'), dataDir: join(dir, 'data'), makeThumb: async () => null });
// like the booth page: a confirmed payment is gone before the phone gets its answer
pay.setPayPhoneHandler(async (p) => { if (p.do === 'confirm') pay.payPhoneStateSet({ ready: true, count: 138, total: 30913, session: true, waiting: null }); return { ok: true }; });
const port = await photos.startShareServer();
const local = 'http://127.0.0.1:' + port, P = '/pay/' + pay.payPhoneToken();
const key = (await (await fetch(local + P + '/act', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"do":"unlock","pin":"1234"}' })).json()).key;
assert(key, 'the phone is signed in');

// ---------- 1. pretend evenings ----------
const realNow = Date.now;
function evening({ seed, hw, lockPhone, ipad }) {
  let s = seed; const rnd = () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const T0 = realNow() + seed * 1000, END = T0 + 4 * 3600_000;
  let now = T0; Date.now = () => now;
  photos.resetHotspotTrafficForTest();
  const guests = [];                         // { ip, leaveAt, useUntil }
  let phase = 'gap', until = now + 30_000, lastPhoto = 0, lastJoin = 0, lastRecycle = 0, recycles = [], prev = 0, paid = 0, nextIp = 30, phoneLockedUntil = 0, ipadSeen = 0;
  let mid = 0, between = 0, turnedAway = 0, sessions = 0;
  const say = () => pay.payPhoneStateSet({ ready: true, count: paid, total: paid * 200, session: phase === 'choose' || phase === 'pay' || phase === 'photos', waiting: phase === 'pay' ? { id: 'g' + paid, amount: 200, label: '', at: now } : null });
  try {
    for (; now < END; now += 1500) {
      if (now >= until) {
        if (phase === 'gap') { phase = 'choose'; until = now + 20_000 + rnd() * 40_000; sessions++; }
        else if (phase === 'choose') { phase = 'pay'; until = now + 20_000 + rnd() * 40_000; }
        else if (phase === 'pay') { phase = 'photos'; paid++; until = now + 90_000 + rnd() * 210_000; }
        else if (phase === 'photos') {
          phase = 'result'; lastPhoto = now; until = now + 30_000 + rnd() * 40_000;
          const cap = Math.min(20, hw);
          for (let i = 0, n = 1 + Math.floor(rnd() * 3); i < n; i++) {
            if (guests.length + 1 + (ipad ? 1 : 0) >= cap) { turnedAway++; continue; }
            guests.push({ ip: '192.168.137.' + (30 + (nextIp++ % 200)), leaveAt: now + 120_000 + rnd() * 900_000, useUntil: now + 10_000 + rnd() * 50_000 });
          }
        } else { phase = 'gap'; until = now + 5_000 + rnd() * 60_000; }
        // the operator looks at the phone for each payment and may lock it in between
        if (lockPhone) phoneLockedUntil = phase === 'photos' ? now + 200_000 : phase === 'pay' ? 0 : phoneLockedUntil;
      }
      say();
      for (let i = guests.length - 1; i >= 0; i--) {
        if (now > guests[i].leaveAt) { guests.splice(i, 1); continue; }
        if (now < guests[i].useUntil && rnd() < 0.3) photos.noteHotspotTraffic(guests[i].ip, '/o/abcdefghijklmnopqrst', now);
      }
      const phoneOpen = now >= phoneLockedUntil;
      if (phoneOpen) photos.noteHotspotTraffic('192.168.137.20', P + '/state', now);
      // an iPad that runs on the laptop's camera: opened once, then live pictures only while photos are taken
      if (ipad && !ipadSeen) { photos.noteHotspotTraffic('192.168.137.21', '/ipad/123456', now); ipadSeen = now; }
      if (ipad && phase === 'photos') photos.noteHotspotTraffic('192.168.137.21', '/helper/frame', now);
      if ((now - T0) % 30_000 !== 0) continue;
      const clients = guests.length + 1 + (ipad ? 1 : 0);
      if (clients > prev) lastJoin = now;
      prev = clients;
      const t = photos.getHotspotTrafficState(now);
      recycles = recycles.filter((x) => now - x < 3600_000);
      const d = hotspot.evaluateAutoRecycle({
        enabled: true, clients, maxClients: 20, hwMaxClients: hw, activeTransfers: 0, lastGuestActivityAt: t.lastGuestActivityAt, lastClientJoinAt: lastJoin,
        lastRecycleAt: lastRecycle, recyclesLastHour: recycles.length, stationOnHotspot: t.stationOnHotspot, staffBusy: t.staffBusy, staffPhones: t.staffPhones,
        boothPhone: t.boothPhone, guestInSession: t.guestInSession, lastPhotoAt: lastPhoto, now
      });
      if (d.shouldRecycle) {
        lastRecycle = now; recycles.push(now); lastJoin = 0;
        if (phase === 'choose' || phase === 'pay' || phase === 'photos') mid++; else between++;
        for (let i = guests.length - 1; i >= 0; i--) if (now > guests[i].useUntil) guests.splice(i, 1);
        prev = guests.length + 1 + (ipad ? 1 : 0);
      }
    }
  } finally { Date.now = realNow; }
  return { mid, between, turnedAway, sessions };
}
for (const [name, o] of [
  ['Wi-Fi card for 20 phones, phone page open', { hw: 20 }],
  ['Wi-Fi card for 20 phones, phone locked between payments', { hw: 20, lockPhone: true }],
  ['Wi-Fi card for 8 phones, phone page open', { hw: 8 }],
  ['Wi-Fi card for 8 phones, phone locked, iPad on the laptop\'s camera', { hw: 8, lockPhone: true, ipad: true }]
]) {
  const sum = { mid: 0, between: 0, turnedAway: 0, sessions: 0 };
  for (let i = 1; i <= 25; i++) { const r = evening({ seed: i * 7919, ...o }); for (const k of Object.keys(sum)) sum[k] += r[k]; }
  check(name + ': never restarted during a session', sum.mid === 0, '25 evenings, ' + sum.sessions + ' sessions: ' + sum.mid + ' restarts during a session, ' + sum.between + ' between guests, ' + sum.turnedAway + ' guest phones found it full');
}
if (!OTHER) {
  // Auto-clear is off: for a new laptop and, once, for one that had it on. Switched on again by the operator, it stays on.
  const start = (cfg) => { hotspot.initHotspot({ get: () => cfg, save: () => {}, logger: () => {} }); return hotspot.hotspotInfo().autoRecycle; };
  const fresh = {}, older = { ssid: 'x', pass: 'y', autoRecycle: true };
  check('auto-clear is off on a new laptop and after the update', start(fresh) === false && start(older) === false && older.ssid === 'x' && older.pass === 'y');
  hotspot.hotspotSetAutoRecycle(true);
  check('switched on by the operator, it stays on at the next start', hotspot.hotspotInfo().autoRecycle === true && start(older) === true);
}
photos.resetHotspotTrafficForTest();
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
    pay.payPhoneStateSet({ ready: true, count: 137, total: 30663, session: true, waiting: { id: 'pay9', amount: 250, label: '', at: realNow() } });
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

// ---------- 3. the booth page tells the laptop when a guest is busy ----------
if (!OTHER) {
  const src = readFileSync(join(ROOT, 'protected', 'booth.html'), 'utf8');
  const body = /function payPhoneGuestOn\(\) \{[\s\S]*?\n      \}\n/.exec(src);
  check('the booth page has payPhoneGuestOn and sends it', !!body && /session: payPhoneGuestOn\(\)/.test(src));
  const run = (o) => new Function('state', 'pickOpen', 'paySheet', 'sess', 'readyOverlay', body[0] + 'return payPhoneGuestOn();')(o.state || 'idle', !!o.pick, { hidden: !o.pay }, o.sess || null, { classList: { contains: () => !!o.ready } });
  check('busy: choosing, paying, getting ready, photos, retakes; free: start and result screen', run({ pick: 1 }) && run({ pay: 1 }) && run({ ready: 1 }) && run({ state: 'capturing' })
    && run({ state: 'result', sess: { reviewing: true } }) && !run({}) && !run({ state: 'result' }) && !run({ state: 'result', sess: {} }));
  // a booth page that says "busy" for ever (a screen left open) is not believed after 20 minutes
  const t = realNow(); pay.payPhoneStateSet({ session: false }); pay.payPhoneStateSet({ session: true });
  check('a session that never ends stops counting after 20 minutes', pay.payPhoneGuestInSession(t + 60_000) && !pay.payPhoneGuestInSession(t + 21 * 60_000));
  // phones that signed out no longer hold the Wi-Fi
  photos.resetHotspotTrafficForTest(); photos.noteHotspotTraffic('192.168.137.20', P + '/state');
  const before = photos.getHotspotTrafficState().boothPhone; pay.payPhoneForget();
  check('signed out phones do not count as the operator\'s phone', before === true && photos.getHotspotTrafficState().boothPhone === false);
  photos.resetHotspotTrafficForTest(); photos.noteHotspotTraffic('192.168.137.21', '/helper/frame');
  check('an iPad on the laptop\'s camera is the booth\'s own, not a guest', photos.getHotspotTrafficState().stationOnHotspot && photos.getHotspotTrafficState().boothPhone && photos.getHotspotTrafficState().lastGuestActivityAt === 0);
}

// ---------- 4. a whole session in the real booth page: what it tells the laptop ----------
if (!OTHER && chromium) {
  const built = readFileSync(join(ROOT, 'protected', 'booth.html'), 'utf8'), HOOK = 'setTimeout(wireGuestDecorInteractions, 0);';
  const PB = { type: 'rental', exp: realNow() + 9e9, folderKey: 'test', lockFolder: true, traditional: true, print: { enabled: false, sizes: [] } };
  // only the phone's part of the laptop app; everything else stays as on the website
  const stub = 'window.__said=[];window.pb4u={payPhoneSet:function(o){window.__said.push(o);return Promise.resolve(true)},payPhoneInfo:function(){return Promise.resolve({phones:1,on:true})},payPhoneForget:function(){return Promise.resolve(true)},payPhoneRes:function(){},onPayPhoneReq:function(){}};';
  const html = built.replace('</head>', () => '<script>window.__PB=' + JSON.stringify(PB) + ';' + stub + '</script></head>').replace(HOOK, () => HOOK + '\nwindow.__ev = function (s) { return eval(s); };');
  const srv = http.createServer((q, r) => { if (q.url === '/') { r.setHeader('content-type', 'text/html; charset=utf-8'); r.end(html); } else { r.statusCode = 404; r.end('{}'); } });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const b = await chromium.launch({ args: ['--no-sandbox', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  try {
    const p = await (await b.newContext({ viewport: { width: 1366, height: 900 }, permissions: ['camera', 'microphone'] })).newPage();
    await p.route((u) => /^https?:$/.test(u.protocol) && u.hostname !== '127.0.0.1', (r) => r.abort());
    await p.goto('http://127.0.0.1:' + srv.address().port + '/');
    await p.waitForFunction(() => window.__ev); await p.waitForTimeout(900);
    const ev = (x) => p.evaluate((y) => window.__ev(y), x), last = () => p.evaluate(() => (window.__said[window.__said.length - 1] || {}).session);
    const until = async (x, ms) => { for (let t = 0; t < ms; t += 100) { if (await ev(x)) return true; await p.waitForTimeout(100); } return false; };
    const says = async (v, ms = 4000) => { for (let t = 0; t < ms; t += 100) { if ((await last()) === v) return true; await p.waitForTimeout(100); } return false; };
    await ev(`leaveStartScreen(); countdownSec = 1; switchTab('session', { keepCam: false }); 0`).catch(() => ev(`leaveStartScreen(); switchTab('session', { keepCam: false }); 0`));
    check('real page, start screen: no guest', await says(false));
    await until('video.videoWidth > 0', 10_000);
    await ev('void beginGuestFlow()');
    check('real page, guest started: busy', (await until('state === "capturing" || pickOpen || readyOverlay.classList.contains("ready-active")', 8000)) && await says(true), await ev('state'));
    await ev('if (pickOpen) finishPick(pickKeys[0] || null); 0').catch(() => {});
    if (await until('readyOverlay.classList.contains("ready-active")', 2500)) { await p.waitForTimeout(700); await ev('readyStartBtn.click(); 0'); }
    await until('!readyOverlay.classList.contains("ready-active") && !!sess', 15_000);
    check('real page, taking photos: busy', (await until('state === "capturing"', 15_000)) && await says(true), await ev('state'));
    for (let i = 0; i < 90 && (await ev('state')) !== 'result'; i++) { await ev('if (sess && sess.reviewing && !doneBtn.hidden) doneBtn.click(); 0'); await p.waitForTimeout(1000); }
    check('real page, result screen: free again', (await ev('state')) === 'result' && await says(false, 8000), await ev('state'));
    const extra = await p.evaluate(() => window.__said.length);
    await p.waitForTimeout(4000);
    check('nothing is sent over and over', (await p.evaluate(() => window.__said.length)) - extra <= 1);
  } finally { await b.close(); srv.close(); }
}
photos.stopShareServer();
rmSync(dir, { recursive: true, force: true });
console.log(bad ? 'FAILED: ' + bad : 'OK: the operator\'s phone keeps the booth');
process.exit(bad && !OTHER ? 1 : 0);
