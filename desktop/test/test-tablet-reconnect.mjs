// Tablet guest screen after the laptop app restarts (client report 2026-12-15: the laptop app closed itself during an event and
// the tablet guest screen hung).
//   1. The pairing code is saved (initBridge tokenFile), so a fresh app start answers the tablet's old address instead of 403.
//   2. The tablet page's live-picture loop gives each frame 4 s and is replaced when it stalls, instead of freezing for good.
// Run: node desktop/test/test-tablet-reconnect.mjs
import { strict as assert } from 'node:assert';
import http from 'node:http';
import net from 'node:net';
import vm from 'node:vm';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const LIB = new URL('../lib/guest-bridge.mjs', import.meta.url).href;
let gen = 0;
// A new copy of the module = a new start of the laptop app (module state such as the pairing code starts over).
const freshBridge = () => import(LIB + '?start=' + (++gen));

const dir = mkdtempSync(join(tmpdir(), 'pb-bridge-token-'));
const file = join(dir, 'sub', 'tablet-bridge.json');
const savedToken = () => JSON.parse(readFileSync(file, 'utf8')).token;

function startServer(B, port = 0) {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    if (await B.handleBridgeHttp(req, res, url)) return;
    res.writeHead(404); res.end();
  });
  B.attachBridgeUpgrade(server);
  server._pbSocks = new Set();   // WebSocket sockets leave the HTTP server's own list: close them as an app exit would
  server.on('upgrade', (req, sock) => { server._pbSocks.add(sock); sock.on('close', () => server._pbSocks.delete(sock)); });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}
function stopServer(server) {
  for (const s of server._pbSocks) s.destroy();
  return new Promise((r) => { try { server.closeAllConnections(); } catch { /* old Node */ } server.close(() => r()); });
}
// What the tablet does: open its WebSocket on the address it already has. Resolves with the HTTP status of the answer.
function upgradeStatus(port, path) {
  return new Promise((resolve, reject) => {
    const sock = net.createConnection({ host: '127.0.0.1', port }, () => {
      sock.write('GET ' + path + ' HTTP/1.1\r\nHost: 127.0.0.1:' + port + '\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
        'Sec-WebSocket-Key: ' + randomBytes(16).toString('base64') + '\r\nSec-WebSocket-Version: 13\r\n\r\n');
    });
    let buf = '';
    sock.on('data', (c) => {
      buf += c.toString('latin1');
      const m = /^HTTP\/1\.1 (\d{3})/.exec(buf);
      if (m) { sock.destroy(); resolve(Number(m[1])); }
    });
    sock.on('error', reject);
    setTimeout(() => { sock.destroy(); reject(new Error('no answer')); }, 3000);
  });
}

// ---------- 1. Pairing code kept across a restart ----------
{
  const port = () => 0;
  const A = await freshBridge();
  A.initBridge({ getPort: port, tokenFile: file });
  const t1 = A.getBridgeInfo().token;
  assert.ok(existsSync(file), 'first start saves the pairing code (folder made if missing)');
  assert.equal(savedToken(), t1, 'saved code = the code in use');
  assert.ok(!existsSync(file + '.tmp'), 'no temp file left behind');

  const B = await freshBridge();
  B.initBridge({ getPort: port, tokenFile: file });
  assert.equal(B.getBridgeInfo().token, t1, 'next start uses the saved code');

  const t2 = B.renewBridgeToken().token;
  assert.notEqual(t2, t1, '"New pairing code" makes a new code');
  assert.equal(savedToken(), t2, '"New pairing code" saves it');
  const C = await freshBridge();
  C.initBridge({ getPort: port, tokenFile: file });
  assert.equal(C.getBridgeInfo().token, t2, 'a start after "New pairing code" keeps the new code');

  writeFileSync(file, '{"token":"bad token/../x"}');
  const D = await freshBridge();
  D.initBridge({ getPort: port, tokenFile: file });
  const t3 = D.getBridgeInfo().token;
  assert.match(t3, /^[a-f0-9]{16}$/, 'a damaged file gives a fresh code');
  assert.equal(savedToken(), t3, '... and the fresh code is saved over it');
  writeFileSync(file, 'not json');
  const D2 = await freshBridge();
  D2.initBridge({ getPort: port, tokenFile: file });
  assert.match(D2.getBridgeInfo().token, /^[a-f0-9]{16}$/, 'a file that is not JSON gives a fresh code');

  const E = await freshBridge();
  const F = await freshBridge();
  E.initBridge({ getPort: port });
  F.initBridge({ getPort: port });
  assert.notEqual(E.getBridgeInfo().token, F.getBridgeInfo().token, 'without tokenFile (Print Helper) every start still makes its own code');
  console.log('PASS: pairing code saved, reused, renewed, and replaced when the file is damaged');
}

// ---------- 2. The tablet's old address works after the app restarts ----------
{
  rmSync(file, { force: true });
  let port = 0;
  const A = await freshBridge();
  A.initBridge({ getPort: () => port, tokenFile: file });
  const s1 = await startServer(A);
  port = s1.address().port;
  const tok = A.getBridgeInfo().token;
  const wsPath = '/bridge/' + tok + '/ws?role=guest';
  assert.equal(await upgradeStatus(port, wsPath), 101, 'tablet connects before the restart');
  assert.equal(await upgradeStatus(port, '/bridge/' + tok + '/ws?role=cam'), 101, 'tablet camera connects before the restart');
  await stopServer(s1);

  const B = await freshBridge();
  B.initBridge({ getPort: () => port, tokenFile: file });
  const s2 = await startServer(B, port);
  assert.equal(await upgradeStatus(port, wsPath), 101, 'guest screen reconnects on its old address after the restart (was 403)');
  assert.equal(await upgradeStatus(port, '/bridge/' + tok + '/ws?role=cam'), 101, 'tablet camera reconnects on its old address after the restart');
  const r = await new Promise((res) => http.get('http://127.0.0.1:' + port + '/bridge/' + tok + '/hello', (x) => { x.resume(); res(x.statusCode); }));
  assert.equal(r, 200, 'pairing check answers on the old address');
  B.renewBridgeToken();
  assert.equal(await upgradeStatus(port, wsPath), 403, 'after "New pairing code" the old address is refused, as before');
  await stopServer(s2);
  console.log('PASS: tablet guest screen and camera reconnect on their old address after the laptop app restarts');
}

// ---------- 3. Tablet page: live-picture loop survives a frame that never answers ----------
{
  const { guestBridgeHtml } = await freshBridge();
  const html = guestBridgeHtml('abcdef123456');
  const start = html.indexOf('function startRemoteLoop(){');
  assert.ok(start > 0, 'tablet page has startRemoteLoop');
  let depth = 0, end = -1;
  for (let i = html.indexOf('{', start); i < html.length; i++) {
    if (html[i] === '{') depth++;
    else if (html[i] === '}' && --depth === 0) { end = i + 1; break; }
  }
  const fnText = html.slice(start, end);
  assert.match(html, /var ws = null, curState = null, toastTimer = null, remotePollOn = false, remoteGen = 0, remoteTick = 0;/, 'loop state declared on the page');

  // Fake clock and timers.
  let now = 1000;
  const timers = [];
  let tid = 0;
  const fakeSetTimeout = (fn, ms) => { const id = ++tid; timers.push({ id, at: now + (ms || 0), fn }); return id; };
  const fakeClearTimeout = (id) => { const i = timers.findIndex((t) => t.id === id); if (i >= 0) timers.splice(i, 1); };
  const advance = (ms) => {
    const until = now + ms;
    for (;;) {
      timers.sort((a, b) => a.at - b.at || a.id - b.id);
      if (!timers.length || timers[0].at > until) break;
      const t = timers.shift();
      now = t.at;
      t.fn();
    }
    now = until;
  };
  // Fake pictures: the test decides when (or whether) each one answers.
  const reqs = [];
  class FakeImage {
    constructor() { this._src = ''; this.onload = null; this.onerror = null; }
    set src(v) { this._src = v; if (v) reqs.push(this); }
    get src() { return this._src; }
    load() { if (this.onload) this.onload(); }
    fail() { if (this.onerror) this.onerror(); }
  }
  const shown = { src: '', style: { display: 'none' } };
  const ctx = vm.createContext({
    els: { vRemote: shown },
    base: '/bridge/abcdef123456',
    Image: FakeImage,
    setTimeout: fakeSetTimeout,
    clearTimeout: fakeClearTimeout,
    Date: { now: () => now }
  });
  vm.runInContext('var curState = { useRemoteStream: true }, remotePollOn = false, remoteGen = 0, remoteTick = 0;\n' + fnText, ctx);
  const pending = () => reqs.filter((r) => r.onload || r.onerror);

  ctx.startRemoteLoop();
  assert.equal(reqs.length, 1, 'first frame requested');
  reqs[0].load();
  assert.equal(shown.src, reqs[0].src, 'frame shown');
  assert.equal(shown.style.display, 'block');
  advance(35);
  assert.equal(reqs.length, 2, 'next frame requested 35 ms later');

  // Frame 2 never answers (Wi-Fi blip / laptop restarting). Before: the loop stopped here forever.
  advance(3999);
  assert.equal(reqs.length, 2, 'waits up to 4 s for a frame');
  advance(1);
  assert.equal(reqs[1].src, '', 'stalled frame request is dropped after 4 s');
  advance(200);
  assert.equal(reqs.length, 3, 'loop carries on with a new request after a stalled frame');
  reqs[2].load();
  assert.equal(shown.src, reqs[2].src, 'live picture moves again');
  reqs[1].load();   // a late answer from the dropped request changes nothing
  assert.equal(shown.src, reqs[2].src, 'late answer from a dropped request is ignored');

  // A failed frame retries after 200 ms, as before.
  advance(35);
  reqs[3].fail();
  advance(199);
  assert.equal(reqs.length, 4);
  advance(1);
  assert.equal(reqs.length, 5, 'failed frame retried after 200 ms');

  // The laptop sends the screen again while the loop is healthy: no second loop.
  ctx.startRemoteLoop();
  assert.equal(pending().length, 1, 'only one frame request at a time while the loop is healthy');

  // A loop that has not moved for 6 s (timers held up) is replaced by the next screen update, and the old one stops.
  const before = reqs.length;
  timers.length = 0;       // the old loop's timers never fire again
  now += 6001;
  ctx.startRemoteLoop();
  assert.equal(reqs.length, before + 1, 'stuck loop replaced by a new one');
  const oldReq = reqs[before - 1];
  oldReq.load();           // the old loop's request answers late
  assert.equal(pending().length, 1, 'old loop does not start a second chain of requests');
  reqs[before].load();
  assert.equal(shown.src, reqs[before].src, 'new loop shows frames');

  // The laptop stops sending its camera picture: the loop ends and starts again cleanly later.
  ctx.curState = { useRemoteStream: false };
  vm.runInContext('curState = { useRemoteStream: false };', ctx);
  advance(35);
  assert.equal(vm.runInContext('remotePollOn', ctx), false, 'loop ends when the live picture is no longer wanted');
  assert.equal(shown.style.display, 'none');
  vm.runInContext('curState = { useRemoteStream: true };', ctx);
  const n0 = reqs.length;
  ctx.startRemoteLoop();
  assert.equal(reqs.length, n0 + 1, 'loop starts again when the live picture is wanted again');
  console.log('PASS: tablet live picture recovers from a frame that never answers and from a stuck loop');
}

rmSync(dir, { recursive: true, force: true });
console.log('OK: tablet reconnect after laptop restart');
