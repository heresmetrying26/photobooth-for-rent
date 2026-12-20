#!/usr/bin/env node
// Opens an Epson ESC/P-R print file (the iPad's "Share last print file", or any .prn spooled to an Epson L-series printer)
// and shows what the printer was told: paper and quality bytes, page geometry, rows, and a picture of the rows we sent.
//
//   node scripts/decode-escpr-job.mjs photobooth4u-print-job-20261221-1030.prn [out.png]
//
// The PNG is the job exactly as the printer received it (before its own ink processing). If the streaks are in this
// picture, our app put them there; if the picture is clean, they come from how the printer prints that job.
// RHV2 (bsnd) bands are counted but not drawn.
import fs from 'node:fs';
import zlib from 'node:zlib';
import { pathToFileURL } from 'node:url';

const MEDIA = { 0x00: 'Plain paper', 0x05: 'Matte', 0x0b: 'Premium glossy', 0x0c: 'Semi-gloss', 0x34: 'Photo paper glossy (Epson)' };
const QUALITY = { 0: 'Draft', 1: 'Normal', 2: 'High' };

export function decodeJob(buf, { wantPixels = true } = {}) {
  const out = { commands: [], remote: [], errors: [], rows: 0, packedRows: 0, bands: 0, setq: null, setj: null, pixels: null, rowMeans: null };
  let off = 0;
  const need = (n) => off + n <= buf.length;
  const err = (m) => { if (out.errors.length < 10) out.errors.push(m); };
  // Epson "exit packet mode" prefix and any @EJL lines.
  const pre = Buffer.from([0, 0, 0, 0x1b, 1]);
  if (buf.subarray(0, 5).equals(pre)) { off = 5; out.commands.push('exit-packet'); }
  while (need(4) && buf.toString('latin1', off, off + 4) === '@EJL') {
    const nl = buf.indexOf(0x0a, off); if (nl < 0) break; off = nl + 1;
  }
  let mode = 'cmd';
  while (off < buf.length) {
    if (mode === 'remote') {
      if (!need(4)) { err('file ends inside a remote block'); break; }
      if (buf[off] === 0x1b && buf[off + 1] === 0 && buf[off + 2] === 0 && buf[off + 3] === 0) { off += 4; mode = 'cmd'; continue; }
      const name = buf.toString('latin1', off, off + 2); const len = buf.readUInt16LE(off + 2);
      if (!/^[A-Z]{2}$/.test(name) || !need(4 + len)) { err('bad remote command at byte ' + off); break; }
      out.remote.push(name); off += 4 + len; continue;
    }
    // The Epson driver job (iPad 1.1.119+ on 4x6) leaves packet mode a second time half-way through.
    if (need(5) && buf.subarray(off, off + 5).equals(pre)) {
      off += 5; out.commands.push('exit-packet');
      while (need(4) && buf.toString('latin1', off, off + 4) === '@EJL') { const nl = buf.indexOf(0x0a, off); if (nl < 0) break; off = nl + 1; }
      continue;
    }
    if (buf[off] !== 0x1b) { err('stray byte 0x' + buf[off].toString(16) + ' at ' + off); break; }
    if (!need(2)) break;
    if (buf[off + 1] === 0x40) { out.commands.push('ESC @'); off += 2; continue; }
    if (buf[off + 1] === 0x28) {
      if (!need(5)) break;
      const letter = String.fromCharCode(buf[off + 2]);
      const len = buf.readUInt16LE(off + 3);
      if (!need(5 + len)) { err('ESC ( ' + letter + ' runs past the end of the file'); break; }
      if (letter === 'R') {
        const name = buf.toString('latin1', off + 6, off + 5 + len);
        out.commands.push(name);
        if (name === 'REMOTE1') mode = 'remote';
      } else {
        out.commands.push('ESC(' + letter + (letter === 'd' ? ' ' + len + ' padding' : '') + ')');   // driver job: ESC ( d padding, ESC ( A
      }
      off += 5 + len;
      continue;
    }
    if (!need(10)) { err('file ends inside a command'); break; }
    const len = buf.readUInt32LE(off + 2); const name = buf.toString('latin1', off + 6, off + 10);
    if (!need(10 + len)) { err(name + ' runs past the end of the file (cut short?)'); break; }
    const p = buf.subarray(off + 10, off + 10 + len); off += 10 + len;
    if (name === 'dsnd') { row(p); continue; }
    if (name === 'bsnd') { out.bands++; continue; }
    out.commands.push(name);
    if (name === 'setq' && out.setq && len !== 9) { out.pageSetq = [...p].map((b) => b.toString(16).padStart(2, '0')).join(' '); continue; }
    if (name === 'setq' && !out.setq) out.setq = { media: p[0], quality: p[1], mono: p[2], colorPlane: p[6], raw: [...p].map((b) => b.toString(16).padStart(2, '0')).join(' ') };
    if (name === 'setj') {
      out.setj = { paperW: p.readUInt32BE(0), paperH: p.readUInt32BE(4), top: p.readInt16BE(8), left: p.readInt16BE(10), areaW: p.readUInt32BE(12), areaH: p.readUInt32BE(16), dpi: p[20] === 1 ? 720 : 360 };
      if (wantPixels) { const n = out.setj.areaW * out.setj.areaH * 3; out.pixels = Buffer.alloc(n, 0xff); }
      out.rowMeans = new Float64Array(out.setj.areaH).fill(255);
    }
  }
  function row(p) {
    if (!out.setj) return err('photo row before page setup');
    const y = (p[2] << 8) | p[3]; const comp = p[4]; const dl = (p[5] << 8) | p[6]; const data = p.subarray(7);
    const W = out.setj.areaW;
    if (data.length !== dl) return err('row ' + y + ': length ' + dl + ' but ' + data.length + ' bytes');
    if (y >= out.setj.areaH) return err('row ' + y + ' is outside the page');
    const line = Buffer.alloc(W * 3, 0xff);
    if (comp === 1) {
      out.packedRows++;
      let i = 0, o = 0;
      while (i < data.length && o < line.length) {
        const n = data[i++];
        if (n < 128) { const c = (n + 1) * 3; data.copy(line, o, i, i + c); i += c; o += c; }
        else { const c = 257 - n; for (let k = 0; k < c; k++) { line[o] = data[i]; line[o + 1] = data[i + 1]; line[o + 2] = data[i + 2]; o += 3; } i += 3; }
      }
      if (o !== line.length) err('row ' + y + ': decodes to ' + o + ' bytes, page width needs ' + line.length);
    } else {
      if (data.length !== line.length) err('row ' + y + ': ' + data.length + ' bytes, page width needs ' + line.length);
      data.copy(line, 0, 0, Math.min(data.length, line.length));
    }
    let sum = 0; for (let x = 0; x < line.length; x += 3) sum += (line[x] * 299 + line[x + 1] * 587 + line[x + 2] * 114) / 1000;
    out.rowMeans[y] = sum / W;
    if (out.pixels) line.copy(out.pixels, y * W * 3);
    out.rows++;
  }
  out.driverJob = out.commands.some((c) => c.startsWith('ESC(d'));
  out.complete = out.remote.includes('JE') && !out.errors.length;
  return out;
}

// Rows whose average brightness jumps against the rows just above and below, inside an otherwise smooth area.
// Streaks that are in our data show up here; a clean list means the rows we sent were smooth.
export function findRowJumps(rowMeans, threshold = 6) {
  const jumps = [];
  for (let y = 2; y < rowMeans.length - 2; y++) {
    const nb = (rowMeans[y - 1] + rowMeans[y + 1]) / 2;
    const h = threshold / 2;
    const smooth = Math.abs(rowMeans[y - 1] - rowMeans[y + 1]) < h && Math.abs(rowMeans[y - 2] - rowMeans[y - 1]) < h && Math.abs(rowMeans[y + 1] - rowMeans[y + 2]) < h;
    const d = rowMeans[y] - nb;
    if (smooth && Math.abs(d) >= threshold) jumps.push({ y, delta: Math.round(d * 10) / 10 });
  }
  return jumps;
}

export function pngRgb(w, h, rgb) {
  const crcTable = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
  const crc = (b) => { let c = -1; for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ -1) >>> 0; };
  const chunk = (type, data) => { const l = Buffer.alloc(4); l.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) rgb.copy(raw, y * (w * 3 + 1) + 1, y * w * 3, (y + 1) * w * 3);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 3 })), chunk('IEND', Buffer.alloc(0))]);
}

export function summary(j) {
  const L = [];
  if (j.setq) L.push('Paper setting: ' + (MEDIA[j.setq.media] || 'unknown') + ' (0x' + j.setq.media.toString(16).padStart(2, '0') + '), quality ' + (QUALITY[j.setq.quality] || j.setq.quality) + (j.setq.mono ? ', black and white' : '') + ', format ' + (j.setq.colorPlane === 3 ? 'RHV2 bands' : 'RGB rows') + '  [setq ' + j.setq.raw + ']');
  if (j.setj) L.push('Page: ' + j.setj.dpi + ' dpi, paper ' + j.setj.paperW + 'x' + j.setj.paperH + ', print area ' + j.setj.areaW + 'x' + j.setj.areaH + ' at top ' + j.setj.top + ' left ' + j.setj.left + (j.setj.top < 0 ? ' (borderless)' : ''));
  L.push('Data: ' + j.rows + ' rows (' + j.packedRows + ' packed)' + (j.bands ? ', ' + j.bands + ' RHV2 bands' : '') + (j.setj ? ', ' + (j.setj.areaH - j.rows) + ' blank rows skipped' : ''));
  if (j.driverJob) L.push('Layout: Epson driver job (two-part set-up with padding)' + (j.pageSetq ? ', page setq ' + j.pageSetq : ''));
  if (j.bands && !j.rows) L.push('RHV2 bands are counted but not drawn by this script yet (no picture for this job).');
  L.push('Commands: ' + j.commands.join(' ') + ' | remote: ' + j.remote.join(' '));
  L.push(j.complete ? 'Job is complete (ends with JE).' : 'Job is NOT complete: ' + (j.errors.join('; ') || 'no JE at the end'));
  if (j.rowMeans && j.rows) {
    const jumps = findRowJumps(j.rowMeans);
    L.push(jumps.length ? ('Row jumps in our data (possible streaks we sent): ' + jumps.length + ', first at rows ' + jumps.slice(0, 12).map((x) => x.y + ' (' + x.delta + ')').join(', ')) : 'No row-to-row jumps in our data: the rows we sent are smooth.');
  }
  return L.join('\n');
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const file = process.argv[2];
  if (!file) { console.error('Usage: node scripts/decode-escpr-job.mjs <job.prn> [out.png]'); process.exit(2); }
  const j = decodeJob(fs.readFileSync(file));
  console.log(summary(j));
  const png = process.argv[3] || file.replace(/\.[^.]+$/, '') + '.png';
  if (j.pixels && j.rows) { fs.writeFileSync(png, pngRgb(j.setj.areaW, j.setj.areaH, j.pixels)); console.log('Picture of the rows sent: ' + png); }
}
