#!/usr/bin/env node
// Simulates the iPad app printing a 4x6 borderless photo to an Epson L8050 over Wi-Fi, end to end, on this computer.
//
// - The job header and job end bytes are taken from ios/photobooth4u/EscprLpdPrint.swift itself (the Swift lines are turned
//   into JavaScript at run time), so a change there is simulated without editing this file. The photo rows (dsnd + PackBits)
//   and the network senders (port 9100 and LPD 515, their time limits, and which port is tried first) are a line-by-line
//   JavaScript copy of the Swift, checked against the Swift source below so the copy can't silently drift.
// - A fake L8050 listens on 9100 and 515. It reads the job like a printer would (slowly, while "printing"), checks every
//   ESC/P-R command, decodes every photo row, and reports whether the job was complete and properly ended, or whether it was
//   left half-sent (the "busy" state that needs a power cycle).
// Time is sped up 100x: "300 s" below runs in 3 s.
//
// What this can't prove: how the real L8050 firmware reacts to a byte stream (it is closed source). It proves our side sends a
// complete, well-formed job that ends the way Epson's own drivers end one, on the port we expect, within the time limits.
//
// Since 2026-12-18 a 4x6 sheet goes to the L8050 laid out like Epson's own driver job (RHV2 bands, EscprJob.Config.driverJob); that
// layout is checked byte for byte against the Windows driver in scripts/test-ipad-l8050-driver-job.mjs. The photo rows simulated here
// are the "Simple" job (Setup > Printer > Epson print mode), the one iPad apps up to 1.1.118 sent. Both go through the same senders.
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SWIFT = fs.readFileSync(path.join(ROOT, 'ios/photobooth4u/EscprLpdPrint.swift'), 'utf8');
const VC = fs.readFileSync(path.join(ROOT, 'ios/photobooth4u/ViewController.swift'), 'utf8');
const SCALE = 0.01;
const ms = (sec) => Math.max(1, Math.round(sec * 1000 * SCALE));
const sleep = (t) => new Promise((r) => setTimeout(r, t));

let fails = 0;
const results = [];
function report(name, ok, detail) {
  results.push({ name, ok });
  if (!ok) fails++;
  console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${detail ? `\n      ${detail}` : ''}`);
}

// ───────────── 1. Job bytes from the Swift source ─────────────
function swiftBlock(src, startRe, endStr) {
  const s = src.search(startRe);
  if (s < 0) throw new Error('Swift block not found: ' + startRe);
  const e = src.indexOf(endStr, s);
  return src.slice(s, e);
}
function swiftToJs(block) {
  return block.split('\n').map((ln) => {
    let l = ln;
    if (/reserveCapacity/.test(l)) return '';
    if (/let setmSizeId: Int\? =/.test(l)) return '';   // the size id comes in as setmSizeId (4x6 here)
    l = l.replace(/^(\s*)if let (\w+) = (\w+) \{\s*$/, '$1if ($3 !== null) { const $2 = $3;');
    if (/let dc = Calendar/.test(l)) return 'const dc = {year: 2026, month: 12, day: 17, hour: 12, minute: 0, second: 0};';
    l = l.replace(/var (\w+): \[UInt8\] = \[\]/, 'const $1 = []');
    l = l.replace(/let (\w+): \w+ =/, 'let $1 =');
    l = l.replace(/\[UInt8\]\(repeating: (\w+), count: (\w+)\)/g, 'Array($2).fill($1)');
    l = l.replace(/(\w+)\.append\(contentsOf: /g, '$1.push(...');
    l = l.replace(/(\w+)\.append\(/g, '$1.push(');
    l = l.replace(/UInt8\(/g, 'u8(');
    l = l.replace(/^(\s*)(\} else )?if (.+) \{\s*$/, '$1$2if ($3) {');
    return l;
  }).join('\n');
}
const hdrJs = swiftToJs(swiftBlock(SWIFT, /var hdr: \[UInt8\] = \[\]/, 'try emit(hdr)'));
const trlJs = swiftToJs(swiftBlock(SWIFT, /var trl: \[UInt8\] = \[\]/, 'try emit(trl)'));
const helpers = {
  u8: (v) => Number(v) & 0xff,
  max: Math.max, min: Math.min,
  ascii: (s) => [...Buffer.from(s, 'utf8')],
  be16: (v) => [(v >> 8) & 0xff, v & 0xff],
  be32: (v) => [(v >>> 24) & 0xff, (v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff],
  driverJobId: () => [0x00, 0x01, 0x11, 0x22, 0x33, 0x44, 0x55, 0x66, 0x77, 0x88, 0x99, 0xaa],
};
function runBlock(js, outName, ctx) {
  const names = Object.keys(ctx);
  // eslint-disable-next-line no-new-func
  return new Function(...names, `${js}\nreturn ${outName};`)(...names.map((k) => ctx[k]));
}

// EscprNet.l8050EscprConfig for a 4x6 glossy borderless print in the "Simple" Epson print mode ({"escprStyle":"rgb"}).
const L8050_CFG = { dpi: 360, mediaCode: 0x34, qualityCode: 2, borderless: true, l8050Geo: true, sendSetiChku: true, mono: false, sendSetm: false, rhv2: false, driverJob: false };
// Geometry of the L8050 4x6 borderless branch of streamWithConfig at 360 dpi.
const GEO = { useDpi: 360, is4x6: true, setmSizeId: 0x0a, paperW: 1440, paperH: 2160, blLeftPx: 38, blTopPx: 11, areaW: 1516, areaH: 2200, useBleed: true };
GEO.marginTop = -GEO.blTopPx; GEO.marginLeft = -GEO.blLeftPx;

function jobHeader(cfg = L8050_CFG) {
  return Buffer.from(runBlock(hdrJs, 'hdr', { ...helpers, ...GEO, cfg }));
}
function jobTrailer(src = trlJs, cfg = L8050_CFG) {
  return Buffer.from(runBlock(src, 'trl', { ...helpers, cfg }));
}

// PackBits by pixel, copied from EscprJob.packBitsInto.
function packBits(row, bpp, dst) {
  const n = row.length / bpp; const limit = row.length; let pos = 0;
  const same = (a, b) => { const ia = a * bpp, ib = b * bpp; for (let k = 0; k < bpp; k++) if (row[ia + k] !== row[ib + k]) return false; return true; };
  let i = 0;
  while (i < n) {
    let run = 1;
    while (i + run < n && run < 128 && same(i, i + run)) run++;
    if (run >= 2) {
      if (pos + 1 + bpp >= limit) return -1;
      dst[pos++] = (257 - run) & 0xff;
      for (let k = 0; k < bpp; k++) dst[pos + k] = row[i * bpp + k];
      pos += bpp; i += run;
    } else {
      let lit = 1;
      while (i + lit < n && lit < 127 && !(i + lit + 1 < n && same(i + lit, i + lit + 1))) lit++;
      const lb = lit * bpp;
      if (pos + 1 + lb >= limit) return -1;
      dst[pos++] = lit - 1;
      row.copy(dst, pos, i * bpp, i * bpp + lb);
      pos += lb; i += lit;
    }
  }
  return pos;
}

// A photo-like test picture: smooth gradients, a flat backdrop band and sensor noise (so rows compress like a real photo).
function photoRow(y, W, rowRgb) {
  let seed = (y * 2654435761) >>> 0;
  for (let x = 0; x < W; x++) {
    seed = (seed * 1103515245 + 12345) >>> 0;
    const noise = (seed >>> 28) - 8;
    const flat = x < 300; // plain backdrop area: long PackBits runs
    const r = flat ? 230 : 120 + ((x * 3 + y) % 100) + noise;
    const g = flat ? 225 : 90 + ((y >> 2) % 120) + noise;
    const b = flat ? 220 : 60 + ((x + (y >> 1)) % 140) + noise;
    rowRgb[x * 3] = Math.max(0, Math.min(255, r));
    rowRgb[x * 3 + 1] = Math.max(0, Math.min(255, g));
    rowRgb[x * 3 + 2] = Math.max(0, Math.min(255, b));
  }
}

// Streams one job in 64 KB pieces, like streamWithConfig (header, one dsnd per non-white row, trailer).
function* jobChunks({ trailer } = {}) {
  const W = GEO.areaW, H = GEO.areaH;
  const out = Buffer.alloc(65536); let pos = 0;
  const chunks = [];
  function emit(buf) {
    let p = 0;
    while (p < buf.length) {
      if (pos === out.length) { chunks.push(Buffer.from(out)); pos = 0; }
      const n = Math.min(out.length - pos, buf.length - p);
      buf.copy(out, pos, p, p + n); pos += n; p += n;
    }
  }
  emit(jobHeader());
  yield* chunks.splice(0);
  const row = Buffer.alloc(W * 3), rle = Buffer.alloc(W * 3), dh = Buffer.alloc(17);
  dh[0] = 0x1b; dh[1] = 0x64; dh.write('dsnd', 6, 'latin1');
  for (let y = 0; y < H; y++) {
    photoRow(y, W, row);
    const rl = packBits(row, 3, rle);
    const useRle = rl > 0 && rl < row.length;
    const dl = useRle ? rl : row.length;
    dh.writeUInt32LE(7 + dl, 2);
    dh[12] = (y >> 8) & 0xff; dh[13] = y & 0xff; dh[14] = useRle ? 1 : 0; dh[15] = (dl >> 8) & 0xff; dh[16] = dl & 0xff;
    emit(dh); emit((useRle ? rle : row).subarray(0, dl));
    yield* chunks.splice(0);
  }
  emit(trailer || jobTrailer());
  if (pos) chunks.push(Buffer.from(out.subarray(0, pos)));
  yield* chunks.splice(0);
}
function wholeJob(opts) { return Buffer.concat([...jobChunks(opts)]); }

// ───────────── 2. Fake Epson L8050 ─────────────
// Reads like an inkjet: only as fast as it prints (pageSeconds per photo), can stop reading for a head cleaning, and
// keeps a status the booth's ready check would see over SNMP: idle, printing, or stuck with half a job.
// TCP flow control as on Wi-Fi: the printer only has a small receive buffer, so the iPad's send of a piece completes only once
// the printer has read all but WINDOW bytes. (On this computer's loopback the operating system would buffer the whole 8 MB
// job and hide every stall, so the window is modelled here instead.)
const WINDOW = 256 * 1024;
const flow = { sent: 0, read: 0, waiters: new Set() };
function noteRead(n) { flow.read += n; for (const w of [...flow.waiters]) w(); }
function resetFlow() { flow.sent = 0; flow.read = 0; }

class EscprChecker {
  constructor() { this.buf = Buffer.alloc(0); this.st = 'packet'; this.errors = []; this.rows = 0; this.lastY = -1; this.cmds = []; this.remote = []; this.ended = false; this.bytes = 0; this.inEscpr = false; this.setj = null; }
  err(m) { if (this.errors.length < 5) this.errors.push(m); }
  feed(chunk) {
    noteRead(chunk.length);
    this.bytes += chunk.length;
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    let off = 0; const b = this.buf;
    const need = (n) => off + n <= b.length;
    for (;;) {
      if (this.errors.length) break;
      if (this.st === 'packet') {
        const pre = Buffer.concat([Buffer.from([0, 0, 0, 0x1b, 1]), Buffer.from('@EJL 1284.4\n@EJL     \n')]);
        if (!need(pre.length)) break;
        if (!b.subarray(off, off + pre.length).equals(pre)) { this.err('job does not start with Epson "exit packet mode"'); break; }
        off += pre.length; this.st = 'cmd'; this.cmds.push('exit-packet'); continue;
      }
      if (this.st === 'remote') {
        if (!need(4)) break;
        if (b[off] === 0x1b) {
          if (b[off + 1] !== 0 || b[off + 2] !== 0 || b[off + 3] !== 0) { this.err('bad end of remote mode'); break; }
          off += 4; this.st = 'cmd'; this.cmds.push('remote-end');
          if (this.remote.includes('JE')) this.ended = true;
          continue;
        }
        const name = b.toString('latin1', off, off + 2); const len = b.readUInt16LE(off + 2);
        if (!/^[A-Z]{2}$/.test(name)) { this.err('bad remote command at byte ' + (this.bytes - b.length + off)); break; }
        if (!need(4 + len)) break;
        this.remote.push(name); this.cmds.push('remote:' + name); off += 4 + len; continue;
      }
      // command mode
      if (!need(2)) break;
      if (b[off] !== 0x1b) { this.err(`stray byte 0x${b[off].toString(16)} at ${this.bytes - b.length + off}`); break; }
      if (b[off + 1] === 0x40) { off += 2; this.cmds.push('ESC @'); continue; }
      if (b[off + 1] === 0x28) {
        if (!need(5)) break;
        const len = b.readUInt16LE(off + 3);
        if (!need(5 + len)) break;
        const name = b.toString('latin1', off + 6, off + 5 + len);
        off += 5 + len;
        if (name === 'REMOTE1') { this.st = 'remote'; this.cmds.push('REMOTE1'); this.remote = []; }
        else if (name === 'ESCPR') { this.inEscpr = true; this.cmds.push('ESCPR'); }
        else { this.err('unknown mode ' + name); break; }
        continue;
      }
      if (!this.inEscpr) { this.err('ESC/P-R command before entering ESC/P-R mode'); break; }
      if (!need(10)) break;
      const len = b.readUInt32LE(off + 2); const name = b.toString('latin1', off + 6, off + 10);
      if (!need(10 + len)) break;
      const p = b.subarray(off + 10, off + 10 + len);
      off += 10 + len;
      if (name === 'dsnd') this.row(p); else this.cmds.push(name);
      if (name === 'setq' && (len !== 9 || p[0] !== 0x34)) this.err('setq is not glossy photo paper');
      if (name === 'setj') this.setj = { paperW: p.readUInt32BE(0), paperH: p.readUInt32BE(4), top: p.readInt16BE(8), left: p.readInt16BE(10), areaW: p.readUInt32BE(12), areaH: p.readUInt32BE(16), res: p[20] };
      if (name === 'endp' && this.rows === 0) this.err('page ended with no photo rows');
    }
    this.buf = b.subarray(off);
  }
  row(p) {
    const y = (p[2] << 8) | p[3]; const comp = p[4]; const dl = (p[5] << 8) | p[6]; const data = p.subarray(7);
    if (!this.setj) return this.err('photo row before page setup');
    if (data.length !== dl) return this.err(`row ${y}: length field ${dl} but ${data.length} bytes`);
    if (y <= this.lastY || y >= this.setj.areaH) return this.err(`row ${y} out of order or outside the page`);
    const want = this.setj.areaW * 3; let got = 0;
    if (comp === 1) {
      let i = 0;
      while (i < data.length) { const n = data[i++]; if (n < 128) { got += (n + 1) * 3; i += (n + 1) * 3; } else { got += (257 - n) * 3; i += 3; } }
      if (i !== data.length) return this.err(`row ${y}: compressed data runs past its end`);
    } else got = data.length;
    if (got !== want) return this.err(`row ${y}: decodes to ${got} bytes, page width needs ${want}`);
    this.lastY = y; this.rows++;
  }
  verdict() {
    const order = this.cmds.filter((c) => !c.startsWith('remote:'));
    const endSeq = this.cmds.slice(this.cmds.lastIndexOf('endj'));
    return {
      complete: this.ended && !this.errors.length && this.buf.length === 0,
      errors: this.errors, rows: this.rows, bytes: this.bytes, order, remoteEnd: this.remote.join(' '),
      epsonEnd: endSeq.join(' ') === 'endj ESC @ REMOTE1 remote:LD remote:JE remote-end',
    };
  }
}

class FakeL8050 {
  constructor(o = {}) {
    this.o = { pageSeconds: 45, cleanAtFraction: 0, cleanSeconds: 0, lpdAckDelaySeconds: 20, open9100: true, open515: true, idleDropSeconds: 0, ...o };
    this.jobs = []; this.state = 'idle'; this.servers = []; this.active = 0; this.overlap = false;
  }
  async start() {
    const listen = (handler) => new Promise((res) => { const s = net.createServer(handler); s.listen(0, '127.0.0.1', () => { this.servers.push(s); res(s.address().port); }); });
    this.rawPort = this.o.open9100 ? await listen((s) => this.onRaw(s)) : await this.closedPort();
    this.lpdPort = this.o.open515 ? await listen((s) => this.onLpd(s)) : await this.closedPort();
    return this;
  }
  async closedPort() { const s = net.createServer(); await new Promise((r) => s.listen(0, '127.0.0.1', r)); const p = s.address().port; await new Promise((r) => s.close(r)); return p; }
  stop() { for (const s of this.servers) s.close(); }
  newJob(via) {
    if (this.active > 0) this.overlap = true;
    this.active++; this.state = 'printing';
    const j = { via, chk: new EscprChecker(), done: false }; this.jobs.push(j); return j;
  }
  endJob(j) {
    this.active--; j.done = true;
    const v = j.chk.verdict();
    if (!v.complete) this.state = 'stuck'; // half a job: the L8050 shows busy until it is turned off and on
    else if (this.state !== 'stuck') this.state = this.active ? 'printing' : 'idle';
  }
  // Paces reading to the print speed; pauses for a head cleaning partway through.
  throttle(sock, j, totalGuess = 9.5e6) {
    const rate = totalGuess / ms(this.o.pageSeconds); // bytes per ms
    let t0 = Date.now(); let cleaned = false; let idleTimer = null;
    const armIdle = () => {
      if (!this.o.idleDropSeconds) return;
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => { j.droppedIdle = true; sock.destroy(); }, ms(this.o.idleDropSeconds));
    };
    armIdle();
    return (chunk, after) => {
      armIdle();
      const expectAt = t0 + j.chk.bytes / rate;
      let wait = Math.max(0, expectAt - Date.now());
      if (!cleaned && this.o.cleanSeconds && j.chk.bytes > totalGuess * this.o.cleanAtFraction) { cleaned = true; wait += ms(this.o.cleanSeconds); t0 += ms(this.o.cleanSeconds); }
      if (wait > 2) { sock.pause(); setTimeout(() => { after(); sock.resume(); }, wait); } else after();
    };
  }
  onRaw(sock) {
    // A connection that sends nothing (the app's "is 9100 open?" check) is not a job.
    let j = null, pace = null, pending = 0, closed = false;
    const maybeEnd = () => { if (closed && !pending && j && !j.done) this.endJob(j); };
    sock.on('data', (c) => {
      if (!j) { j = this.newJob('9100'); pace = this.throttle(sock, j); }
      pending++;
      pace(c, () => { j.chk.feed(c); pending--; maybeEnd(); });
    });
    sock.on('error', () => {});
    sock.on('close', () => { closed = true; maybeEnd(); });
    sock.on('end', () => sock.end());
  }
  onLpd(sock) {
    let buf = Buffer.alloc(0); let stage = 'queue'; let left = 0; let j = null; let pace = null;
    sock.on('error', () => {});
    sock.on('close', () => { if (j && !j.done) this.endJob(j); });
    const handle = () => {
      for (;;) {
        if (stage === 'queue' || stage === 'sub') {
          const nl = buf.indexOf(0x0a); if (nl < 0) return;
          const line = buf.subarray(0, nl); buf = buf.subarray(nl + 1);
          if (stage === 'queue') {
            const q = line.toString('latin1', 1);
            if (line[0] !== 2 || q !== 'PASSTHRU') { sock.write(Buffer.from([1])); continue; }
            sock.write(Buffer.from([0])); stage = 'sub'; continue;
          }
          const [n] = line.toString('latin1', 1).split(' ');
          if (line[0] === 2) { left = Number(n) + 1; stage = 'cf'; sock.write(Buffer.from([0])); continue; }
          if (line[0] === 3) { left = Number(n); stage = 'df'; j = this.newJob('LPD'); pace = this.throttle(sock, j); sock.write(Buffer.from([0])); continue; }
          return;
        }
        if (stage === 'cf') { const n = Math.min(left, buf.length); left -= n; buf = buf.subarray(n); if (left) return; stage = 'sub'; sock.write(Buffer.from([0])); continue; }
        if (stage === 'df') {
          if (!buf.length) return;
          const n = Math.min(left, buf.length); const piece = buf.subarray(0, n); buf = buf.subarray(n); left -= n;
          pace(piece, () => j.chk.feed(piece));
          if (left) continue;
          stage = 'dfend'; continue;
        }
        if (stage === 'dfend') {
          if (!buf.length) return;
          buf = buf.subarray(1); stage = 'done';
          setTimeout(() => { this.endJob(j); if (!sock.destroyed) sock.write(Buffer.from([0])); }, ms(this.o.lpdAckDelaySeconds));
          return;
        }
        return;
      }
    };
    sock.on('data', (c) => { buf = Buffer.concat([buf, c]); handle(); });
  }
}

// ───────────── 3. The iPad senders (copy of EscprNet + sendEscprPrint port choice) ─────────────
class Failure extends Error { constructor(m, unreached) { super(m); this.unreached = unreached; } }
function connect(port, timeoutSec) {
  return new Promise((res, rej) => {
    const s = net.connect(port, '127.0.0.1');
    const t = setTimeout(() => { s.destroy(); rej(new Error('Connection timed out.')); }, ms(timeoutSec));
    s.once('connect', () => { clearTimeout(t); res(s); });
    s.once('error', (e) => { clearTimeout(t); rej(e); });
  });
}
function send(s, data, timeoutSec, isJobData = false) {
  return new Promise((res, rej) => {
    if (s.destroyed) return rej(new Error('Connection reset'));
    let done = false; let waiter = null;
    const finish = (e) => { if (done) return; done = true; clearTimeout(t); if (waiter) flow.waiters.delete(waiter); s.off('close', onClose); e ? rej(e) : res(); };
    const onClose = () => finish(new Error('Connection reset by printer'));
    const t = setTimeout(() => finish(new Error('Timed out sending print data.')), ms(timeoutSec));
    s.once('close', onClose);
    if (isJobData) flow.sent += data.length;
    s.write(data, (e) => {
      if (e) return finish(e);
      if (!isJobData) return finish();
      waiter = () => { if (flow.sent - flow.read <= WINDOW) finish(); };
      flow.waiters.add(waiter); waiter();
    });
  });
}
function readByte(s, timeoutSec) {
  return new Promise((res, rej) => {
    const t = setTimeout(() => { cleanup(); rej(new Error('timedOut')); }, ms(timeoutSec));
    const onData = (c) => { cleanup(); if (c.length > 1) s.unshift(c.subarray(1)); res(c[0]); };
    const onEnd = () => { cleanup(); rej(new Error('Connection closed.')); };
    const cleanup = () => { clearTimeout(t); s.off('data', onData); s.off('end', onEnd); s.off('close', onEnd); };
    s.on('data', onData); s.once('end', onEnd); s.once('close', onEnd);
  });
}
function swiftNum(re, src = SWIFT) { const m = src.match(re); if (!m) throw new Error('not found in Swift: ' + re); return Number(m[1]); }
const T = {
  stall: swiftNum(/static let dataStallTimeout: TimeInterval = ([\d.]+)/),
  lpdHdr: swiftNum(/try conn\.send\(dfHdr, timeout: ([\d.]+)\)/),
  lpdFinal: swiftNum(/let dfAck = try conn\.readByte\(timeout: ([\d.]+)\)/),
  finish: swiftNum(/conn\.finishOutput\(timeout: ([\d.]+)\)/),
  drainIdle: swiftNum(/drainQuietly\(idleTimeout: ([\d.]+)/),
};

// `pauseAt`: simulate iOS pausing the app (left the app longer than the background time): stop sending for `pauseFor`
// seconds after `pauseAt` seconds of sending; `killAt`: iOS ends the app, which closes the connection.
async function streamTo(s, timeoutSec, opts, chunks) {
  const t0 = Date.now(); let paused = false;
  for (const c of chunks) {
    if (opts.killAt != null && Date.now() - t0 >= ms(opts.killAt)) { s.destroy(); throw new Error('App was closed by iOS'); }
    if (!paused && opts.pauseAt != null && Date.now() - t0 >= ms(opts.pauseAt)) { paused = true; await sleep(ms(opts.pauseFor)); }
    await send(s, c, timeoutSec, true);
  }
}
async function netRawStream(port, opts = {}) {
  let s;
  try { s = await connect(port, 6); } catch (e) { throw new Failure(`Could not reach printer on port ${port}: ${e.message}`, true); }
  try {
    await streamTo(s, opts.stall ?? T.stall, opts, jobChunks(opts));
    await new Promise((r) => { const t = setTimeout(r, ms(T.finish)); s.end(() => { clearTimeout(t); r(); }); });
  } catch (e) {
    s.destroy();
    throw new Failure(`Printer stopped answering while receiving photo (${e.message}).`, false);
  }
  await new Promise((r) => { let t = setTimeout(done, ms(T.drainIdle)); const max = setTimeout(done, ms(20)); function done() { clearTimeout(t); clearTimeout(max); s.destroy(); r(); } s.on('data', () => { clearTimeout(t); t = setTimeout(done, ms(T.drainIdle)); }); s.on('close', done); });
}
async function netLpdStream(port, opts = {}) {
  const file = wholeJob(opts); // the iPad spools the whole job to a file first to know its size
  for (const queue of ['PASSTHRU', 'LPT1', 'AUTO', 'lp', 'raw']) {
    let s;
    try { s = await connect(port, 6); } catch (e) { throw new Failure(`Could not reach printer on LPD port ${port}: ${e.message}`, true); }
    let stage = 1;
    try {
      await send(s, Buffer.from(`\x02${queue}\n`, 'latin1'), 15);
      if ((await readByte(s, 15)) !== 0) { s.destroy(); continue; }
      stage = 2;
      const cf = Buffer.from('Hpb4u\nPphotobooth\nJpb4u\nldfA001pb4u\nUdfA001pb4u\nNpb4u.prn\n');
      await send(s, Buffer.from(`\x02${cf.length} cfA001pb4u\n`), 15); if ((await readByte(s, 15)) !== 0) throw new Failure('control header rejected');
      await send(s, Buffer.concat([cf, Buffer.from([0])]), 15); if ((await readByte(s, 15)) !== 0) throw new Failure('control body rejected');
      await send(s, Buffer.from(`\x03${file.length} dfA001pb4u\n`), T.lpdHdr); if ((await readByte(s, T.lpdHdr)) !== 0) throw new Failure('data header rejected');
      const pieces = []; for (let i = 0; i < file.length; i += 65536) pieces.push(file.subarray(i, i + 65536));
      await streamTo(s, opts.stall ?? T.stall, opts, pieces);
      await send(s, Buffer.from([0]), T.stall);
      stage = 3;
      const ack = await readByte(s, opts.lpdFinal ?? T.lpdFinal);
      s.destroy();
      if (ack > 0) throw new Failure('printer rejected LPD data');
      return queue;
    } catch (e) {
      s.destroy();
      if (stage === 1) continue;
      if (e instanceof Failure) throw e;
      throw new Failure(stage === 3 ? 'Printer took too long to answer after receiving LPD photo.' : `Printer stopped answering while receiving LPD photo (${e.message}).`, false);
    }
  }
  throw new Failure('Could not reach LPD print queue', true);
}
function portOpen(port) { return connect(port, 1.2).then((s) => { s.destroy(); return true; }, () => false); }
// The port choice and fallback in ViewController.sendEscprPrint.
async function iPadPrint(printer, { isL8050 = true, wantLpd = false, savedRawPort = 0, savedLpdPort = 0, copies = 1, ...opts } = {}) {
  const rawOpenNow = await portOpen(printer.rawPort);
  const useLpdFirst = (isL8050 && rawOpenNow) ? false : (wantLpd || (savedRawPort === 0 && savedLpdPort > 0) || (!rawOpenNow && await portOpen(printer.lpdPort)));
  const used = [];
  for (let c = 0; c < copies; c++) {
    if (c > 0) await sleep(ms(0.4));
    if (useLpdFirst) {
      try { await netLpdStream(printer.lpdPort, opts); used.push('LPD'); } catch (f) {
        if (f.unreached && await portOpen(printer.rawPort)) { await netRawStream(printer.rawPort, opts); used.push('9100'); } else throw f;
      }
    } else {
      try { await netRawStream(printer.rawPort, opts); used.push('9100'); } catch (f) {
        if (f.unreached && await portOpen(printer.lpdPort)) { await netLpdStream(printer.lpdPort, opts); used.push('LPD'); } else throw f;
      }
    }
  }
  return used;
}

// ───────────── 4. Guard: the JavaScript copy still matches the Swift ─────────────
function guardCopy() {
  const checks = [
    [/let useLpdFirst = \(isL8050 && rawOpenNow\) \? false : \(wantLpd \|\|\s*\n\s*\(savedRawPort == 0 && savedLpdPort > 0\) \|\|\s*\n\s*\(!rawOpenNow && PrinterProbe\.isPortOpen\(ip: host, port: lpdPort, timeout: 1\.2\)\)\)/, VC, 'port choice in sendEscprPrint'],
    [/catch let f as EscprNet\.Failure where f\.unreached \{\s*\n\s*if PrinterProbe\.isPortOpen\(ip: host, port: lpdPort/, VC, 'falls back to LPD only when 9100 was never reached'],
    [/rhv2: driverJob \? true : \(\(opts\["rhv2"\] as\? Bool\) \?\? false\)/, SWIFT, 'Simple mode is plain RGB rows (rhv2 off); the driver job is RHV2'],
    [/let driverJob = \(is4x6 \|\| EscprJob\.epsonMediaSizeId\(widthMm: widthMm, heightMm: heightMm\) != nil\) && style != "rgb"/, SWIFT, 'only {"escprStyle":"rgb"} (or a size Epson has no id for) sends the Simple job'],
    [/default: mediaCode = EscprJob\.mediaEpsonGlossy/, SWIFT, 'L8050 default paper is Epson glossy'],
    [/dsndHdr\[14\] = useRle \? 1 : 0/, SWIFT, 'photo row header layout'],
    [/dst\[pos\] = UInt8\(\(257 - run\) & 0xFF\)/, SWIFT, 'PackBits run code'],
    [/addQ\("PASSTHRU"\)/, SWIFT, 'LPD queue PASSTHRU tried first'],
    [/let bg = Thread\.isMainThread \? PBBackgroundTask\(name: "pb4u-escpr-print"\)/, VC, 'Epson-mode send asks iOS for background time'],
  ];
  const missing = checks.filter(([re, src]) => !re.test(src)).map(([, , n]) => n);
  report('The simulated sender is still a faithful copy of the iPad code', !missing.length, missing.length ? 'changed in Swift: ' + missing.join('; ') : `${checks.length} checks; time limits read from Swift: data ${T.stall}s, LPD header ${T.lpdHdr}s, LPD final answer ${T.lpdFinal}s`);
}

// ───────────── 5. Scenarios ─────────────
async function scenario(name, printerOpts, printOpts, expect) {
  resetFlow();
  const p = await new FakeL8050(printerOpts).start();
  let used = null, error = null;
  try { used = await iPadPrint(p, printOpts); } catch (e) { error = e.message; }
  await sleep(ms(2) + 30);
  for (let i = 0; i < 200 && p.jobs.some((j) => !j.done); i++) await sleep(10); // let the printer finish reading
  p.stop();
  const v = p.jobs.map((j) => j.chk.verdict());
  const r = { used, error, jobs: p.jobs.length, state: p.state, v, overlap: p.overlap, droppedIdle: p.jobs.some((j) => j.droppedIdle) };
  const { ok, detail } = expect(r);
  report(name, ok, detail);
  return r;
}
const allGood = (r) => r.v.length > 0 && r.v.every((x) => x.complete && x.epsonEnd) && r.state === 'idle' && !r.error;
const sum = (r) => `sent via ${r.used ? r.used.join(', ') : '-'}; ${r.jobs} job(s) on printer; printer ${r.state}; rows ${r.v.map((x) => x.rows).join('/')}; ${(r.v[0]?.bytes / 1e6 || 0).toFixed(1)} MB${r.error ? '; app showed: ' + r.error : ''}${r.v.some((x) => x.errors.length) ? '; printer saw: ' + r.v.flatMap((x) => x.errors).join('; ') : ''}`;

async function main() {
  guardCopy();

  // Static: the job the iPad builds, checked command by command.
  const chk = new EscprChecker(); chk.feed(wholeJob()); const v = chk.verdict();
  report('iPad job is a complete ESC/P-R job (every row decodes, page and job ended)', v.complete && v.rows === GEO.areaH,
    `${v.rows} rows, ${(v.bytes / 1e6).toFixed(1)} MB, order: ${[...new Set(v.order)].join(' > ')}${v.errors.length ? '; ' + v.errors.join('; ') : ''}`);
  report('Job ends the way Epson\'s own drivers do (endj, ESC @, REMOTE1 LD JE)', v.epsonEnd, 'last remote block: ' + v.remoteEnd);
  const oldTrl = jobTrailer(trlJs.replace(/^.*0x4C, 0x44, 0x00, 0x00.*$/gm, ''));
  const c2 = new EscprChecker(); c2.feed(wholeJob({ trailer: oldTrl })); const v2 = c2.verdict();
  report('Before this fix (iPad 1.1.116) the job ended without LD, unlike Epson\'s drivers', !v2.epsonEnd, 'old last remote block: ' + v2.remoteEnd);
  const sj = chk.setj;
  report('Page setup is the L8050 4x6 borderless size', sj && sj.paperW === 1440 && sj.paperH === 2160 && sj.areaW === 1516 && sj.areaH === 2200 && sj.top === -11 && sj.left === -38,
    JSON.stringify(sj));

  await scenario('Router (515 and 9100 open): L8050 prints over 9100, one job, printer back to idle', {}, {},
    (r) => ({ ok: allGood(r) && r.used.join() === '9100' && r.jobs === 1, detail: sum(r) }));
  await scenario('Same printer, old 1.1.116 port choice (LPD first) for comparison', {}, { isL8050: false, savedLpdPort: 515 },
    (r) => ({ ok: allGood(r) && r.used.join() === 'LPD', detail: sum(r) + ' (fake printer prints LPD fine; the real one stuck there)' }));
  await scenario('Wi-Fi Direct (only LPD 515 open): prints over LPD', { open9100: false }, {},
    (r) => ({ ok: allGood(r) && r.used.join() === 'LPD', detail: sum(r) }));
  await scenario('Slow printer: stops reading for 2 minutes (head cleaning) halfway, still prints', { cleanAtFraction: 0.4, cleanSeconds: 120 }, {},
    (r) => ({ ok: allGood(r), detail: sum(r) }));
  await scenario('Same head cleaning with the old 30 s limit: cut off, half a job left (the old "busy")', { cleanAtFraction: 0.4, cleanSeconds: 120 }, { stall: 30 },
    (r) => ({ ok: !!r.error && r.state === 'stuck' && r.jobs === 1, detail: sum(r) }));
  await scenario('Slow printer over LPD: answers 3 minutes after the photo, still OK', { open9100: false, lpdAckDelaySeconds: 180 }, {},
    (r) => ({ ok: allGood(r), detail: sum(r) }));
  await scenario('9100 refuses: falls back to LPD, exactly one job', { open9100: false }, { savedRawPort: 9100 },
    (r) => ({ ok: allGood(r) && r.jobs === 1, detail: sum(r) }));
  await scenario('2 copies: sent one after another, never two jobs at once', {}, { copies: 2 },
    (r) => ({ ok: allGood(r) && r.jobs === 2 && !r.overlap, detail: sum(r) }));
  await scenario('Leave the app briefly (under iOS\'s ~30 s background time): no pause, prints', {}, {},
    (r) => ({ ok: allGood(r), detail: sum(r) + ' (iOS keeps the send running for about 30 s after leaving)' }));
  await scenario('Leave the app for 2 minutes mid-photo: send pauses, printer waits, finishes on return', {}, { pauseAt: 15, pauseFor: 90 },
    (r) => ({ ok: allGood(r), detail: sum(r) }));
  await scenario('Leave the app for 2 minutes, printer gives up on a quiet connection after 60 s', { idleDropSeconds: 60 }, { pauseAt: 15, pauseFor: 90 },
    (r) => ({ ok: !!r.error && r.state === 'stuck', detail: sum(r) + ' (expected: half a job, needs turn off and on; real printer\'s give-up time is unknown)' }));
  await scenario('iPad app closed by iOS mid-photo: half a job, app cannot recover it', {}, { killAt: 15 },
    (r) => ({ ok: !!r.error && r.state === 'stuck' && r.jobs === 1, detail: sum(r) }));

  console.log(`\n${results.length - fails}/${results.length} checks passed.`);
  if (fails) process.exit(1);
  console.log('OK');
}
main().catch((e) => { console.error(e); process.exit(1); });
