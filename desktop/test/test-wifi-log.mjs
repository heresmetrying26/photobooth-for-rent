// The booth Wi-Fi part of the diagnostics log (lib/wifi-log.mjs): how many phones, when it was full, when it went off by itself,
// and guests' pages that failed. Three parts:
//  1. the wording and the limits, on a pretend clock
//  2. trackGuestPage (photos.mjs) on real connections that are cut off, with a guest's address put on them
//  3. the real booth Wi-Fi watcher (hotspot.mjs) with stand-ins for Windows and PowerShell
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import cp from 'node:child_process';
import { EventEmitter } from 'node:events';
import { syncBuiltinESMExports } from 'node:module';
import { createReadStream, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const { createWifiLog, guestRequest, phoneName, howLong, wifiLog, wifiNowLines, GUEST_LOG_LINE, GUEST_LINES_MAX } = await import('../lib/wifi-log.mjs');

const SEC = 1000, MIN = 60 * SEC;
function make() {
  const lines = [];
  const clock = { t: 1_000_000_000 };
  const w = createWifiLog({ log: (m) => lines.push(m), now: () => clock.t });
  return { w, lines, clock, on: (clients, more = {}) => w.phones({ clients, cap: 8, windowsMax: 20, chipMax: 8, ...more }) };
}
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X)', ANDROID = 'Mozilla/5.0 (Linux; Android 14; SM-A155F)';
const CODE = 'AbCdEf0123456789AbCdEf';

test('phone count: said when it changes, one line per 5 minutes, nothing while it stays the same', () => {
  const { w, lines, clock, on } = make();
  on(0);
  assert.deepEqual(lines, [], 'no phones yet: nothing to say');
  clock.t += 30 * SEC; on(3);
  assert.deepEqual(lines, ['phones connected: 3 of 8']);
  for (const n of [4, 5, 2, 6]) { clock.t += 30 * SEC; on(n); }
  assert.equal(lines.length, 1, 'changes inside 5 minutes wait');
  clock.t += 4 * MIN; on(5);
  assert.equal(lines[1], 'phones connected: 5 of 8 (between 2 and 6 since the last count)');
  for (let i = 0; i < 40; i++) { clock.t += 30 * SEC; on(5); }
  assert.equal(lines.length, 2, 'no lines while nothing changes');
  assert.match(w.summary()[0], /^since the app opened: 5 phones now, most 6 of 8, full 0 times, went off by itself 0 times/);
});

test('full: said at once with both limits and why it is not cleared, then how long it lasted', () => {
  const { w, lines, clock, on } = make();
  on(6); clock.t += 15 * SEC;
  on(8, { why: 'recent-activity' });
  assert.equal(lines.at(-1), 'FULL: 8 of 8 phones connected (Windows allows 20, the Wi-Fi chip 8). More phones may not be able to join. Not cleared yet: a guest just opened a photo.');
  clock.t += 30 * SEC; on(8, { why: 'cooldown' });
  assert.equal(lines.length, 2, 'a reason that passes by itself gets no line of its own');
  clock.t += 30 * SEC; on(8, { why: 'station-connected' });
  clock.t += 30 * SEC; on(8, { why: 'station-connected' });
  assert.equal(lines.length, 3, 'a reason that stays is said once');
  assert.match(lines[2], /^still full \(60 s\): idle phones are not cleared by themselves while a booth tablet or station/);
  clock.t += 90 * SEC; on(5);
  assert.equal(lines.at(-1), 'not full any more: 5 of 8 phones, it was full for about 3 min');
  assert.match(w.summary()[0], /most 8 of 8, full 1 time \(about 3 min\)/);
});

test('full on and off every 15 seconds: few lines, every time counted; still full later: said', () => {
  const { w, lines, clock, on } = make();
  for (let i = 0; i < 40; i++) { clock.t += 15 * SEC; on(i % 2 ? 7 : 8, { why: 'recent-join' }); }   // 10 minutes
  assert.ok(lines.length <= 12, 'got ' + lines.length + ' lines');
  assert.match(w.summary()[0], /full 20 times \(about 5 min\)/);
  const n = lines.filter((l) => l.startsWith('FULL')).length;
  for (let i = 0; i < 12; i++) { clock.t += 15 * SEC; on(8); }
  assert.equal(lines.filter((l) => l.startsWith('FULL')).length, n + 1, 'a long full spell is always said, also right after a short one');
});

test('the Wi-Fi going off, being cleared, the venue Wi-Fi and unreadable counts', () => {
  const { w, lines, clock, on } = make();
  on(4); clock.t += MIN;
  on(4, { venueWifi: 'HotelGuest' });
  assert.match(lines.at(-1), /also joined the venue Wi-Fi "HotelGuest"/);
  clock.t += MIN; on(4, { venueWifi: '' });
  assert.equal(lines.at(-1), 'the laptop left the venue Wi-Fi "HotelGuest"');
  w.wentOff();
  assert.equal(lines.at(-1), 'the booth Wi-Fi went off by itself (4 phones were connected at the last count)');
  assert.match(w.summary()[0], /0 phones now, most 4 of 8, .*went off by itself 1 time,/);
  const before = lines.length;
  w.countFailed('timed-out'); w.countFailed('timed-out');
  assert.equal(lines.length, before, 'one slow answer is not worth a line');
  for (let i = 0; i < 10; i++) w.countFailed('timed-out');
  assert.equal(lines.length, before + 1);
  assert.match(lines.at(-1), /could not be read 3 times in a row \(timed-out\)/);
  on(2);
  assert.ok(lines.includes('the phone count can be read again'));
  w.clearedPhones(); on(1);
  assert.match(w.summary()[0], /idle phones cleared 1 time$/);
});

test('guest pages: what counts as a guest page, and no code, file name or full address in a line', () => {
  assert.equal(guestRequest('/o/' + CODE).name, 'photo page');
  assert.equal(guestRequest('/e/Slug123/').name, 'gallery page');
  assert.equal(guestRequest('/e/Slug123/p/12_strip.jpg').name, 'photo page');
  assert.equal(guestRequest('/o/' + CODE + '/v/12_strip.jpg').name, 'photo');
  assert.equal(guestRequest('/e/Slug123/f/12.gif').name, 'GIF');
  assert.equal(guestRequest('/e/Slug123/f/12_360.mp4').media, true);
  for (const p of ['/qr.js', '/wifi', '/station/x', '/e/Slug123/list.json', '/e/Slug123/t/12_strip.jpg', '/e/Slug123/print/1.jpg', '/', '']) assert.equal(guestRequest(p), null, p);
  assert.equal(phoneName(IPHONE, '192.168.137.23'), 'iPhone (.23)');
  assert.equal(phoneName(ANDROID, ''), 'Android');

  const { w, lines } = make();
  const path = '/o/' + CODE + '/v/12_strip_Maria.jpg';
  w.guest({ ip: '192.168.137.23', ua: IPHONE, path, done: false, ms: 12_000, sent: 90_000, size: 300_000 });
  w.guest({ ip: '192.168.137.40', ua: ANDROID, path, status: 404 });
  assert.equal(lines[0], 'guest iPhone (.23): photo cut off after 12 s, about 30% sent (the phone left, lost the Wi-Fi or closed the page)');
  assert.equal(lines[1], 'guest Android (.40): photo not opened, it is not on this laptop');
  assert.ok(!/AbCdEf|Maria|192\.168/.test(lines.join('\n')));
  // the camera report that is sent by itself leaves guests' lines out (Agreement: no guest details)
  const at = '2026-12-27T10:00:00.000Z [hotspot] ';
  for (const l of [...lines, w.summary()[0]]) assert.ok(GUEST_LOG_LINE.test(at + l), l);
  assert.ok(!GUEST_LOG_LINE.test(at + 'phones connected: 5 of 8'));
  const main = readFileSync(new URL('../main.mjs', import.meta.url), 'utf8');
  assert.match(main, /workerLog = t\.split\('\\n'\)\.filter\(\(l\) => !GUEST_LOG_LINE\.test\(l\)\)/);
});

test('guest pages: normal phone behaviour is not called a failure', () => {
  const { w, lines } = make();
  const g = (o) => w.guest({ ip: '192.168.137.9', ua: IPHONE, path: '/e/Slug123/f/1.mp4', ...o });
  g({ done: false, ms: 9000, sent: 5, size: 10 });                                               // a player stops a video
  g({ path: '/e/Slug123/f/1.jpg', done: false, ms: 9000, ranged: true, status: 206 });            // a part download
  g({ path: '/e/Slug123/p/1.jpg', done: false, ms: 400 });                                       // tapped on at once
  g({ path: '/e/Slug123/f/1.jpg', status: 304 });
  assert.deepEqual(lines, []);
  assert.match(w.summary()[0], /about 1 phone, 0 pages opened, none failed$/);
  g({ done: false, ms: 9000, sent: 5, size: 10, saving: true });
  assert.match(lines[0], /video cut off after 9 s, about 50% sent/, 'Save video that breaks off does count');
  // a booth tablet or station on the same Wi-Fi is not a guest
  w.station('192.168.137.77');
  w.guest({ ip: '192.168.137.77', ua: 'iPad', path: '/e/Slug123/f/1.jpg', status: 404 });
  assert.equal(lines.length, 1);
});

test('guest pages: a photo that never arrives, slow photos, and a limit on lines', () => {
  const { w, lines, clock } = make();
  const page = { ip: '192.168.137.9', ua: IPHONE, path: '/o/' + CODE, waiting: true };
  for (let i = 0; i < 30; i++) { w.guest(page); clock.t += 4 * SEC; }
  assert.deepEqual(lines, ['guest iPhone (.9): still waiting for its photo after 32 s (the page opened, the photo is not on this laptop yet)'], 'said once');
  w.guest({ ...page, waiting: false });
  w.guest({ ip: '192.168.137.9', ua: IPHONE, path: '/o/' + CODE + '/v/a.jpg', ms: 22_000 });
  assert.match(w.summary()[0], /1 page opened, 1 kept waiting, 1 slow \(longest 22 s\)$/);
  for (let i = 0; i < 50; i++) w.guest({ ip: '192.168.137.' + (10 + i), ua: ANDROID, path: '/e/Slug123/p/x.jpg', status: 404 });
  assert.equal(lines.length, GUEST_LINES_MAX);
  clock.t += 11 * MIN;
  w.guest({ ip: '192.168.137.99', ua: ANDROID, path: '/e/Slug123/p/x.jpg', status: 500 });
  assert.match(lines.at(-1), /error 500 \(and 45 more like this, not listed\)$/);
  assert.match(w.summary()[0], /50 not on this laptop, 1 failed/);
});

test('guest pages: the page opened but its photo never appeared', () => {
  const { w, lines, clock } = make();
  const open = (ip) => w.guest({ ip, ua: IPHONE, path: '/o/' + CODE, picture: true });
  open('192.168.137.5'); open('192.168.137.6'); open('192.168.137.7');
  clock.t += 2 * SEC; w.shown('192.168.137.5');
  clock.t += 40 * SEC; w.tick();
  assert.deepEqual(lines, [], 'still loading');
  open('192.168.137.6');                                   // the guest reloads the page: the minute goes on
  w.shown('192.168.137.7');                                // slow, but it came
  clock.t += 20 * SEC; w.tick(); w.tick();
  assert.deepEqual(lines, ['guest iPhone (.6): the photo page opened, but its photo did not appear within a minute (weak signal, the phone left the Wi-Fi or closed the page)']);
  assert.match(w.summary()[0], /about 3 phones, 4 pages opened, 1 without its photo$/);
  w.guest({ ip: '192.168.137.8', ua: IPHONE, path: '/e/Slug123/' });   // a gallery has no first photo to wait for
  clock.t += 5 * MIN; w.tick();
  assert.equal(lines.length, 1);
});

test('the real guest pages say when their photo is on the screen, and the laptop hears it', async () => {
  const photos = await import('../lib/photos.mjs');
  const dir = mkdtempSync(join(os.tmpdir(), 'pb4u-wl-')), heard = [];
  mkdirSync(join(dir, 'data'));
  photos.initPhotos({ root: join(dir, 'photos'), dataDir: join(dir, 'data') });
  const shown = wifiLog.shown; wifiLog.shown = (ip) => { heard.push(ip); shown(ip); };
  try {
    const jpg = Buffer.concat([Buffer.from([255, 216, 255, 224]), Buffer.alloc(3000, 5)]);
    const save = (filename) => photos.driveRequest({ folderKey: 'Party', filename, buffer: jpg });
    const slug = (await save('1_strip.jpg')).fileId.split('/')[0];
    await save('1_solo_1.jpg'); await save('2.gif');
    const base = 'http://127.0.0.1:' + await photos.startShareServer();
    const seenIn = async (p) => (await (await fetch(base + p)).text()).split("fetch('/seen'").length - 1;
    assert.equal(await seenIn('/e/' + slug + '/p/1_strip.jpg'), 1);
    assert.equal(await seenIn('/e/' + slug + '/s/1'), 1, 'only the first photo of a session says it');
    assert.equal(await seenIn('/e/' + slug + '/p/2.gif'), 0);
    assert.equal(await seenIn('/e/' + slug + '/'), 0);
    assert.equal(await seenIn('/e/' + slug + '/p/9_strip.jpg'), 0, 'the waiting page has no photo yet');
    const r = await fetch(base + '/seen', { method: 'POST' });
    assert.equal(r.status, 204);
    assert.equal(heard.length, 1);
  } finally { wifiLog.shown = shown; photos.stopShareServer(); rmSync(dir, { recursive: true, force: true }); }
});

test('the totals go into the log every 30 minutes, only when something happened, and fit the emailed line length', () => {
  const { w, lines, clock, on } = make();
  clock.t += 31 * MIN; w.tick();
  assert.deepEqual(lines, []);
  on(8); w.guest({ ip: '1.1.1.1', path: '/e/S1/', ua: IPHONE });
  const n = lines.length;
  w.tick(); assert.equal(lines.length, n);
  clock.t += 31 * MIN; w.tick();
  assert.equal(lines.length, n + 2);
  clock.t += 31 * MIN; w.tick();
  assert.equal(lines.length, n + 2, 'the same totals are not repeated');
  // the longest it can get
  for (let i = 0; i < 1200; i++) {
    clock.t += 5 * MIN; on(i % 2 ? 20 : 3, { cap: 20 }); w.wentOff(); w.clearedPhones(); w.refused();
    const g = { ip: '10.0.' + (i % 250) + '.' + (i % 200), path: '/e/S1/f/a.jpg' };
    w.guest({ ...g, status: 404 }); w.guest({ ...g, status: 500 }); w.guest({ ...g, done: false, ms: 9e3 }); w.guest({ ...g, ms: 500_000 }); w.guest({ ...g, path: '/e/S1/p/a.jpg', picture: true }); w.tick();
  }
  for (const l of w.summary()) assert.ok((new Date().toISOString() + ' [hotspot] ' + l).length <= 240, l.length + ': ' + l);
  assert.equal(howLong(45_000), '45 s'); assert.equal(howLong(100_000), '2 min'); assert.equal(howLong(3_900_000), '1 h 5 min'); assert.equal(howLong(7_200_000), '2 h');
});

test('real connections: a photo that is cut off, one that arrives, and the laptop itself', async () => {
  const { trackGuestPage, pipeStreamSafe } = await import('../lib/photos.mjs');
  const lines = [];
  wifiLog.setLogger((m) => lines.push(m));
  // Streamed from a file like serveFile does. (Handed over in one piece, Windows takes all of it at once and nothing looks cut off.)
  const dir = mkdtempSync(join(os.tmpdir(), 'pb4u-wl-')), file = join(dir, 'a.jpg'), size = 40 * 1024 * 1024;
  writeFileSync(file, Buffer.alloc(size, 7));
  const server = http.createServer((req, res) => {
    const from = req.headers['x-from'];
    if (from) Object.defineProperty(req.socket, 'remoteAddress', { value: from, configurable: true });
    trackGuestPage(req, res);
    const big = req.url.includes('/f/');
    res.writeHead(req.url.includes('gone') ? 404 : 200, { 'content-type': 'image/jpeg', 'content-length': big ? size : 2 });
    if (!big) { res.end('ok'); return; }
    res.pbSize = size;
    pipeStreamSafe(createReadStream(file), res);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const get = (path, from) => new Promise((resolve, reject) => {
    http.get({ port, path, headers: { 'user-agent': ANDROID, ...(from ? { 'x-from': from } : {}) } }, (r) => { r.resume(); r.on('end', resolve); }).on('error', reject);
  });
  try {
    await get('/e/Slug123/p/gone.jpg');                                  // the laptop's own window
    await get('/e/Slug123/p/ok.jpg', '192.168.137.31');
    await get('/e/Slug123/p/gone.jpg', '::ffff:192.168.137.31');
    // a phone that reads a little, then is gone
    await new Promise((resolve) => {
      const s = net.connect(port, '127.0.0.1', () => s.write('GET /e/Slug123/f/a.jpg HTTP/1.1\r\nHost: x\r\nUser-Agent: ' + IPHONE + '\r\nx-from: 192.168.137.32\r\n\r\n'));
      s.once('data', () => { s.pause(); setTimeout(() => { s.destroy(); resolve(); }, 2300); });
    });
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(lines.length, 2, lines.join('\n'));
    assert.equal(lines[0], 'guest Android (.31): photo page not opened, it is not on this laptop');
    assert.match(lines[1], /^guest iPhone \(\.32\): photo cut off after 2 s, about \d{1,2}% sent/);
    const now = wifiNowLines();
    assert.match(now.at(-1), /^\S+Z \[hotspot\] guests since the app opened: about 2 phones, 1 page opened, 1 cut off, 1 not on this laptop$/);
  } finally { server.closeAllConnections(); server.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('the real booth Wi-Fi watcher on a stand-in for Windows: count, full, off by itself, back on', async () => {
  const real = { platform: os.platform, nets: os.networkInterfaces, prio: os.setPriority, spawn: cp.spawn, execFile: cp.execFile, setInterval: globalThis.setInterval };
  const dir = mkdtempSync(join(os.tmpdir(), 'pb4u-wl-'));
  const win = { up: false, clients: 0, venue: '', ok: true, asked: [] };
  const lines = [];
  let beat = null;
  os.platform = () => 'win32';
  os.networkInterfaces = () => (win.up ? { 'Local Area Connection* 10': [{ address: '192.168.137.1', family: 'IPv4', internal: false }] } : {});
  os.setPriority = () => { };
  cp.execFile = (cmd, args, o, cb) => { setImmediate(() => cb(null, args.includes('wirelesscapabilities') ? 'P2P Max Mobile AP Clients : 8' : args.includes('drivers') ? 'Driver : Intel Wi-Fi 6 AX201\nVersion : 22.1' : '')); };
  cp.spawn = (cmd, args) => {
    const p = new EventEmitter(); p.stdout = new EventEmitter(); p.stderr = new EventEmitter(); p.kill = () => { };
    const mode = args[args.indexOf('-Mode') + 1];
    win.asked.push(args.includes('-Mode') ? mode : 'firewall');
    setImmediate(() => {
      let out;
      if (!args.includes('-Mode')) out = { blocks: 0, missing: [], blockAll: [], thirdPartyFirewalls: ['McAfee Firewall'] };
      else if (!win.ok) out = { ok: false, error: 'timed-out' };
      else { if (mode === 'start') win.up = true; if (mode === 'stop') win.up = false; out = { ok: true, state: 'On', clients: win.clients, maxClients: 20, regMaxClients: 20, venueWifi: win.venue }; }
      p.stdout.emit('data', JSON.stringify(out) + '\n'); p.emit('close', 0);
    });
    return p;
  };
  globalThis.setInterval = (fn) => { beat = fn; return { unref() { } }; };
  syncBuiltinESMExports();
  try {
    const hs = await import('../lib/hotspot.mjs?stand-in');
    const cfg = { ssid: 'photobooth4u-test', pass: 'password1', autoRecycle: false };
    hs.initHotspot({ get: () => cfg, save() { }, logger: (m) => lines.push(m), dir, onChange() { }, skipAuto: true, isOffline: () => true, version: '9.9.9' });
    globalThis.setInterval = real.setInterval;
    await new Promise((r) => setTimeout(r, 30));
    const step = async (n) => { for (let i = 0; i < n; i++) { beat(); await new Promise((r) => setTimeout(r, 15)); } };
    assert.equal((await hs.hotspotStart()).on, true);
    assert.ok(lines.some((l) => /^firewall OK, but another firewall is active: McAfee Firewall/.test(l)), lines.join('\n'));
    hs.hotspotTouch();
    win.clients = 5; await step(2);
    assert.ok(lines.includes('phones connected: 5 of 8'), lines.join('\n'));
    win.clients = 8; await step(2);
    assert.ok(lines.some((l) => /^FULL: 8 of 8 phones connected \(Windows allows 20, the Wi-Fi chip 8\)\. .*Auto-clear idle phones is switched off\.$/.test(l)), lines.join('\n'));
    win.up = false; win.clients = 2; await step(1);
    const off = lines.indexOf('the booth Wi-Fi went off by itself (8 phones were connected at the last count)');
    assert.ok(off > 0, lines.join('\n'));
    assert.equal(lines[off + 1], 'hotspot went off during active event - restarting');
    await step(2);
    assert.equal(win.up, true, 'it was started again, as before');
    // switched off by the operator: not "by itself", and the totals are written
    const n = lines.length;
    await hs.hotspotStop(); await step(3);
    const after = lines.slice(n);
    assert.equal(after[0], 'off');
    assert.match(after[1], /^since the app opened: 0 phones now, most 8 of 8, full 1 time .*went off by itself 1 time, idle phones cleared 0 times$/);
    assert.ok(!after.some((l) => /by itself \(/.test(l)), after.join('\n'));
    hs.hotspotStopOnQuit();
  } finally {
    Object.assign(os, { platform: real.platform, networkInterfaces: real.nets, setPriority: real.prio });
    Object.assign(cp, { spawn: real.spawn, execFile: real.execFile });
    globalThis.setInterval = real.setInterval;
    syncBuiltinESMExports();
    rmSync(dir, { recursive: true, force: true });
  }
});
