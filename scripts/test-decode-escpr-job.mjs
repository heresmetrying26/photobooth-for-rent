// scripts/decode-escpr-job.mjs reads an iPad print file: settings, page, rows, a picture, and row jumps (streaks in our data).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { decodeJob, findRowJumps, pngRgb, summary } from './decode-escpr-job.mjs';

let passed = 0;
function test(name, fn) { fn(); console.log('PASS:', name); passed++; }

const be32 = (v) => { const b = Buffer.alloc(4); b.writeUInt32BE(v); return b; };
const be16 = (v) => { const b = Buffer.alloc(2); b.writeInt16BE(v); return b; };
function cmd(letter, name, params) {
  const h = Buffer.alloc(10); h[0] = 0x1b; h[1] = letter.charCodeAt(0); h.writeUInt32LE(params.length, 2); h.write(name, 6, 'latin1');
  return Buffer.concat([h, params]);
}
function packBits(row) {
  const out = []; const n = row.length / 3; let i = 0;
  const same = (a, b) => row[a * 3] === row[b * 3] && row[a * 3 + 1] === row[b * 3 + 1] && row[a * 3 + 2] === row[b * 3 + 2];
  while (i < n) {
    let run = 1; while (i + run < n && run < 128 && same(i, i + run)) run++;
    if (run >= 2) { out.push((257 - run) & 0xff, row[i * 3], row[i * 3 + 1], row[i * 3 + 2]); i += run; }
    else { out.push(0, row[i * 3], row[i * 3 + 1], row[i * 3 + 2]); i++; }
  }
  return Buffer.from(out);
}
function job({ W = 40, H = 60, media = 0x34, quality = 2, stripes = [], cut = false } = {}) {
  const parts = [Buffer.from([0, 0, 0, 0x1b, 1]), Buffer.from('@EJL 1284.4\n@EJL     \n'), Buffer.from([0x1b, 0x40]),
    Buffer.from([0x1b, 0x28, 0x52, 0x08, 0x00, 0x00]), Buffer.from('REMOTE1'), Buffer.from([0x50, 0x50, 0x03, 0x00, 0x00, 0x01, 0xff]), Buffer.from([0x1b, 0, 0, 0]),
    Buffer.from([0x1b, 0x28, 0x52, 0x06, 0x00, 0x00]), Buffer.from('ESCPR'),
    cmd('q', 'setq', Buffer.from([media, quality, 0, 0, 0, 0, 0, 0, 0])),
    cmd('j', 'setj', Buffer.concat([be32(W), be32(H), be16(0), be16(0), be32(W), be32(H), Buffer.from([0, 0])]))];
  for (let y = 0; y < H; y++) {
    const v = stripes.includes(y) ? 20 : 200 - y; // smooth gradient, dark lines where asked
    const row = Buffer.alloc(W * 3, v);
    if (y < 3) continue; // white rows skipped like the app
    const rle = packBits(row);
    const p = Buffer.concat([Buffer.from([0, 0, y >> 8, y & 0xff, 1, rle.length >> 8, rle.length & 0xff]), rle]);
    parts.push(cmd('d', 'dsnd', p));
  }
  parts.push(cmd('p', 'endp', Buffer.from([0])), cmd('j', 'endj', Buffer.alloc(0)), Buffer.from([0x1b, 0x40]),
    Buffer.from([0x1b, 0x28, 0x52, 0x08, 0x00, 0x00]), Buffer.from('REMOTE1'), Buffer.from([0x4c, 0x44, 0, 0, 0x4a, 0x45, 1, 0, 0]), Buffer.from([0x1b, 0, 0, 0]));
  const b = Buffer.concat(parts);
  return cut ? b.subarray(0, b.length - 300) : b;
}

test('reads paper, quality, page and rows from a smooth job; no row jumps', () => {
  const j = decodeJob(job());
  assert.equal(j.complete, true, j.errors.join('; '));
  assert.equal(j.setq.media, 0x34); assert.equal(j.setq.quality, 2);
  assert.equal(j.setj.areaW, 40); assert.equal(j.rows, 57); assert.equal(j.packedRows, 57);
  assert.equal(findRowJumps(j.rowMeans).length, 0);
  const s = summary(j);
  assert(/Photo paper glossy/.test(s) && /quality High/.test(s) && /3 blank rows skipped/.test(s) && /rows we sent are smooth/.test(s), s);
  assert.equal(j.pixels[(10 * 40) * 3], 190);
});

test('dark lines put into our data are found as row jumps', () => {
  const j = decodeJob(job({ stripes: [20, 35, 48] }));
  const ys = findRowJumps(j.rowMeans).map((x) => x.y);
  assert.deepEqual(ys, [20, 35, 48]);
  assert(/Row jumps in our data/.test(summary(j)));
});

test('plain paper / normal quality named; a cut-short file is reported as not complete', () => {
  const j = decodeJob(job({ media: 0x00, quality: 1, cut: true }));
  assert.equal(j.complete, false);
  const s = summary(j);
  assert(/Plain paper/.test(s) && /quality Normal/.test(s) && /NOT complete/.test(s), s);
});

test('PNG output has a valid signature and size header', () => {
  const j = decodeJob(job());
  const png = pngRgb(j.setj.areaW, j.setj.areaH, j.pixels);
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
  assert.equal(png.readUInt32BE(16), 40); assert.equal(png.readUInt32BE(20), 60);
});

// A job built from the real iPad header and trailer (the simulation reads them from EscprLpdPrint.swift).
{
  const sim = fs.readFileSync('scripts/simulate-ipad-l8050-print.mjs', 'utf8');
  const cutAt = sim.indexOf('function wholeJob');
  const endAt = sim.indexOf('\n', cutAt);
  const tmp = 'scripts/_decode_test_sim_' + process.pid + '.mjs';
  fs.writeFileSync(tmp, sim.slice(0, endAt + 1) + 'export { wholeJob, jobHeader, jobTrailer, L8050_CFG };\n');
  try {
    const { wholeJob, jobHeader, jobTrailer, L8050_CFG } = await import('./' + tmp.replace('scripts/', ''));
    test('reads the Epson driver job layout (iPad 1.1.119+ on 4x6): second set-up, padding, settings, complete', () => {
      const cfg = { ...L8050_CFG, driverJob: true, rhv2: true, dpi: 720 };
      const band = Buffer.alloc(10 + 4); band[0] = 0x1b; band[1] = 0x64; band.writeUInt32LE(4, 2); band.write('bsnd', 6, 'latin1');
      const j = decodeJob(Buffer.concat([jobHeader(cfg), band, band, jobTrailer()]));
      assert.equal(j.driverJob, true);
      assert.equal(j.setq.media, 0x34); assert.equal(j.setq.colorPlane, 3);
      assert.ok(j.setj); assert.equal(j.bands, 2);   // the simulation's page geometry is fixed at 360 dpi
      assert.equal(j.complete, true, j.errors.join('; '));
      const s = summary(j);
      assert(/Epson driver job/.test(s) && /RHV2 bands are counted but not drawn/.test(s), s);
    });
    test('decodes a job built from the real iPad (Swift) header and trailer', () => {
      const j = decodeJob(wholeJob());
      assert.equal(j.complete, true, j.errors.join('; '));
      assert.equal(j.setq.media, 0x34);
      assert.equal(j.setj.dpi, 360);
      assert.equal(j.rows, j.setj.areaH);
      assert.deepEqual(j.remote.slice(-2), ['LD', 'JE']);
    });
  } finally { fs.rmSync(tmp, { force: true }); }
}

console.log(passed + ' passed');
