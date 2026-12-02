// Guards three freeze/lag fixes in the laptop app (Windows + Mac). Run: node scripts/test-perf-hotpaths.mjs
//  1. Tablet bridge: a big camera frame arriving in many network chunks must be joined once, not re-copied per chunk
//     (a 6 MB frame froze the app's main loop ~230 ms) and must arrive byte-for-byte intact.
//  2. Photo gallery listing: re-listing an event must not stat every photo again (10,000 photos = ~250 ms frozen app each 2 s).
//  3. Print helper commands: a command that never ends (stuck spooler / CUPS queue) must be stopped and reported, not wait forever.
import http from 'node:http';
import net from 'node:net';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { monitorEventLoopDelay } from 'node:perf_hooks';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const lib = (f) => pathToFileURL(join(ROOT, 'desktop', 'lib', f)).href;
let bad = 0;
const ok = (m) => console.log('PASS: ' + m);
const fail = (m) => { bad++; console.error('FAIL: ' + m); };

// ---- 1. bridge frames ----
{
  const { initBridge, getBridgeInfo, attachBridgeUpgrade, handleBridgeHttp, waitLatestFrame } = await import(lib('guest-bridge.mjs'));
  let port = 0;
  initBridge({ getPort: () => port, onAction() { }, onStatus() { } });
  const server = http.createServer((q, s) => { handleBridgeHttp(q, s, new URL(q.url, 'http://x')).then((h) => { if (!h && !s.writableEnded) { s.writeHead(404); s.end(); } }); });
  attachBridgeUpgrade(server);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  port = server.address().port;
  const tok = getBridgeInfo().token;
  const mkFrame = (op, payload) => {
    const len = payload.length; let h;
    if (len < 126) h = Buffer.from([0x80 | op, 0x80 | len]);
    else if (len < 65536) { h = Buffer.alloc(4); h[0] = 0x80 | op; h[1] = 0x80 | 126; h.writeUInt16BE(len, 2); }
    else { h = Buffer.alloc(10); h[0] = 0x80 | op; h[1] = 0x80 | 127; h.writeUInt32BE(len, 6); }
    const m = randomBytes(4); const o = Buffer.allocUnsafe(len);
    for (let i = 0; i < len; i++) o[i] = payload[i] ^ m[i & 3];
    return Buffer.concat([h, m, o]);
  };
  const cam = await new Promise((res, rej) => {
    const key = randomBytes(16).toString('base64');
    const s = net.connect(port, '127.0.0.1', () => s.write('GET /bridge/' + tok + '/ws?role=cam HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ' + key + '\r\nSec-WebSocket-Version: 13\r\n\r\n'));
    s.once('data', (d) => (d.includes('101') ? res(s) : rej(new Error('upgrade failed'))));
    s.on('error', rej);
  });
  // Odd sizes on purpose: not a multiple of 4, tiny, just over 64 KB, multi-MB. Delivered in uneven pieces.
  const sizes = [1, 3, 61, 63, 64, 65, 125, 126, 1000, 65535, 65536, 65537, 300001, 2 * 1024 * 1024 + 3, 6 * 1024 * 1024 + 1];
  let allSame = true;
  let seq = 0;
  for (const n of sizes) {
    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8]), randomBytes(n), Buffer.from([0xff, 0xd9])]);
    const wire = mkFrame(0x2, jpeg);
    const waiting = waitLatestFrame(seq, 6000);   // resolves with the next frame the bridge stores
    for (let o = 0; o < wire.length;) { const step = 1 + Math.floor(Math.random() * 70000); cam.write(wire.subarray(o, o + step)); o += step; }
    const got = await waiting;
    if (!got || !got.buf) { allSame = false; fail('bridge frame of ' + n + ' bytes was not received'); continue; }
    seq = got.seq;
    if (!got.buf.equals(jpeg)) { allSame = false; fail('bridge frame of ' + n + ' bytes arrived changed'); }
  }
  if (allSame) ok('bridge: ' + sizes.length + ' frame sizes (1 byte to 6 MB) in uneven pieces arrive intact');

  const h = monitorEventLoopDelay({ resolution: 5 }); h.enable();
  const big = mkFrame(0x2, Buffer.concat([Buffer.from([0xff, 0xd8]), randomBytes(6 * 1024 * 1024), Buffer.from([0xff, 0xd9])]));
  for (let i = 0; i < 8; i++) { for (let o = 0; o < big.length; o += 32768) cam.write(big.subarray(o, o + 32768)); await new Promise((r) => setTimeout(r, 150)); }
  await new Promise((r) => setTimeout(r, 300));
  h.disable();
  const p99 = h.percentile(99) / 1e6, max = h.max / 1e6;
  // Before the fix this was ~230 ms (p99) on a fast desktop; after, about 35 ms. 120 ms leaves room for a slow CI box.
  if (p99 > 120) fail('bridge: main loop stalled while receiving 6 MB frames (p99 ' + p99.toFixed(0) + ' ms, max ' + max.toFixed(0) + ' ms)');
  else ok('bridge: main loop stays responsive receiving 6 MB frames (p99 ' + p99.toFixed(0) + ' ms)');
  cam.destroy(); server.close();
}

// ---- 2. gallery listing does not re-stat ----
{
  const { _photosInForTest: photosIn } = await import(lib('photos.mjs'));
  const dir = mkdtempSync(join(tmpdir(), 'pb-perf-'));
  try {
    const N = 3000;
    for (let i = 0; i < N; i++) writeFileSync(join(dir, (1000 + (i >> 2)) + '_' + (i & 3) + '_shot.jpg'), 'x');
    const t0 = process.hrtime.bigint(); const a = photosIn(dir); const first = Number(process.hrtime.bigint() - t0) / 1e6;
    if (a.length !== N) fail('gallery listing found ' + a.length + ' of ' + N + ' photos');
    // Wait out the 2 s listing cache so the next call really rescans the folder.
    await new Promise((r) => setTimeout(r, 2100));
    writeFileSync(join(dir, '9999_0_new.jpg'), 'x');
    const t1 = process.hrtime.bigint(); const b = photosIn(dir); const second = Number(process.hrtime.bigint() - t1) / 1e6;
    if (b.length !== N + 1) fail('gallery rescan found ' + b.length + ' of ' + (N + 1) + ' photos (new photo missing?)');
    else if (b[0].n !== '9999_0_new.jpg') fail('gallery rescan did not put the newest photo first');
    else ok('gallery: rescan shows the new photo first (' + b.length + ' photos)');
    if (second > first * 0.6 && first > 20) fail('gallery rescan took ' + second.toFixed(0) + ' ms vs ' + first.toFixed(0) + ' ms first time: photo times are not remembered');
    else ok('gallery: rescan ' + second.toFixed(0) + ' ms vs first listing ' + first.toFixed(0) + ' ms');
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

// ---- 3. helper commands cannot hang forever ----
{
  const { _runForTest: run } = await import(lib('helper.mjs'));
  const t0 = Date.now();
  const r = await run(process.execPath, ['-e', 'setTimeout(()=>{}, 600000)'], undefined, 700);
  const took = Date.now() - t0;
  if (r.code !== -2 || !/timed out/.test(r.err)) fail('a never-ending command was not reported as timed out: ' + JSON.stringify(r).slice(0, 160));
  else if (took > 6000) fail('timeout took ' + took + ' ms for a 700 ms limit');
  else ok('helper: a never-ending command is stopped and reported after its limit (' + took + ' ms)');
  const q = await run(process.execPath, ['-e', 'process.stdout.write(require("fs").readFileSync(0,"utf8").toUpperCase())'], 'hello');
  if (q.code !== 0 || q.out !== 'HELLO') fail('normal command with input broke: ' + JSON.stringify(q));
  else ok('helper: normal commands and stdin input still work');
  const src = readFileSync(join(ROOT, 'desktop', 'lib', 'helper.mjs'), 'utf8');
  if ((src.match(/RUN_PRINT_TIMEOUT_MS\)/g) || []).length < 3) fail('helper: sending a print job / adding a printer must use the longer print time limit');
  else ok('helper: print jobs and printer add use the longer limit');
}

if (bad) { console.error(bad + ' problem(s).'); process.exit(1); }
console.log('OK: perf hot paths.');
process.exit(0);
