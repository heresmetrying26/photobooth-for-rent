// The camera's own shutter button (the booth's "No countdown: camera's shutter button"), with simulated Canon and Nikon cameras over a fake
// USB pipe, through the real lib/camera-mac.mjs + lib/cam-nikon.mjs. Run: node desktop/test/test-camera-button.mjs   (no camera needed)
import assert from 'node:assert/strict';
const { PtpSession } = await import('../lib/ptp.mjs');
const cam = await import('../lib/camera-mac.mjs');

const LIVE = Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]), Buffer.alloc(3000, 7), Buffer.from([0xFF, 0xD9])]);
const photo = (n) => Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE1]), Buffer.alloc(150000 + n, n), Buffer.from([0xFF, 0xD9])]);
const RAW = Buffer.concat([Buffer.from('II*\0'), Buffer.alloc(200000, 3)]);
const pstr = (s) => { const b = Buffer.alloc(1 + (s.length + 1) * 2); b[0] = s.length + 1; b.write(s, 1, 'utf16le'); return b; };
const arr16 = (a) => { const b = Buffer.alloc(4 + 2 * a.length); b.writeUInt32LE(a.length, 0); a.forEach((v, i) => b.writeUInt16LE(v, 4 + 2 * i)); return b; };
const u16 = (v) => { const b = Buffer.alloc(2); b.writeUInt16LE(v, 0); return b; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Fake {
  constructor() { this.queue = []; this.pendingWrite = null; this.log = []; this.files = new Map(); this.done = []; this.cancel = []; this.events = []; this.live = false; this.next = 0x2001; }
  async write(buf) {
    if (this.pendingWrite) { const pw = this.pendingWrite; this.pendingWrite = null; this.onData(pw, buf.subarray(12)); return; }
    const len = buf.readUInt32LE(0), code = buf.readUInt16LE(6), tid = buf.readUInt32LE(8);
    const ps = []; for (let o = 12; o + 4 <= len; o += 4) ps.push(buf.readUInt32LE(o));
    this.log.push(code);
    if (this.writes.includes(code)) { this.pendingWrite = { code, tid, ps }; return; }
    this.handle(code, tid, ps);
  }
  out(tid, code, data) { const h = Buffer.alloc(12); h.writeUInt32LE(12 + data.length, 0); h.writeUInt16LE(2, 4); h.writeUInt16LE(code, 6); h.writeUInt32LE(tid, 8); this.queue.push(Buffer.concat([h, data])); this.ok(tid); }
  ok(tid, resp = 0x2001, ps = []) { const b = Buffer.alloc(12 + 4 * ps.length); b.writeUInt32LE(b.length, 0); b.writeUInt16LE(3, 4); b.writeUInt16LE(resp, 6); b.writeUInt32LE(tid, 8); ps.forEach((p, i) => b.writeUInt32LE(p, 12 + 4 * i)); this.queue.push(b); }
  info(ext, ops, props, maker, model) { const h = Buffer.alloc(8); h.writeUInt16LE(100, 0); h.writeUInt32LE(ext, 2); h.writeUInt16LE(100, 6); return Buffer.concat([h, pstr('x'), Buffer.from([0, 0]), arr16(ops), arr16([]), arr16(props), arr16([]), arr16([0x3801]), pstr(maker), pstr(model), pstr('1.0'), pstr('123')]); }
  file(handle, tid, code, ps) {
    const f = this.files.get(handle);
    if (!f) return this.ok(tid, 0x2009);
    if (code === 0x1008) { const b = Buffer.alloc(54); b.writeUInt16LE(f.fmt, 4); b.writeUInt32LE(f.data.length, 8); return this.out(tid, code, b); }
    if (code === 0x1009) return this.out(tid, code, f.data);
    const off = ps[1] || 0; return this.out(tid, code, f.data.subarray(off, Math.min(f.data.length, off + (ps[2] || f.data.length))));
  }
  async read() { if (!this.queue.length) throw new Error('fake: nothing to read'); return this.queue.shift(); }
  async close() { }
}

class Canon extends Fake {
  constructor(model, host) { super(); this.model = model; this.host = host; this.writes = [0x9110]; this.saveTo = 2; this.avail = 500; this.half = false; this.shots = 0; }
  ev(type, words) { const b = Buffer.alloc(8 + words.length * 4); b.writeUInt32LE(b.length, 0); b.writeUInt32LE(type, 4); words.forEach((w, i) => b.writeUInt32LE(w >>> 0, 8 + 4 * i)); this.events.push(b); }
  prop(p, v) { this.ev(0xC189, [p, v]); }
  add(fmt, data) {
    const h = this.next++; this.files.set(h, { fmt, data });
    if (this.saveTo === 4) { const b = Buffer.alloc(0x18); b.writeUInt32LE(0x18, 0); b.writeUInt32LE(0xC186, 4); b.writeUInt32LE(h, 8); b.writeUInt16LE(fmt, 0x0C); b.writeUInt32LE(data.length, 0x14); this.events.push(b); }
    else { const b = Buffer.alloc(0x24); b.writeUInt32LE(0x24, 0); b.writeUInt32LE(0xC181, 4); b.writeUInt32LE(h, 8); b.writeUInt16LE(fmt, 0x10); b.writeUInt32LE(data.length, 0x1C); this.events.push(b); }
    return h;
  }
  // The photographer presses the button on the camera: it takes the photo by itself and leaves live view.
  press(n, raw) { if (this.saveTo === 4 && this.avail < 1) return false; this.live = false; if (raw === 'only') { this.add(0xB103, RAW); return true; } if (raw) this.add(0xB103, RAW); this.add(0x3801, photo(n)); return true; }
  onData(pw, d) {
    const p = d.readUInt32LE(4), v = d.readUInt32LE(8);
    if (p === 0xD1B0) this.live = v !== 0;
    if (p === 0xD11C) { this.saveTo = v; this.avail = v === 4 ? 0 : 500; this.prop(0xD11B, this.avail); }
    this.prop(p, v); this.ok(pw.tid);
  }
  handle(code, tid, ps) {
    if (code === 0x1001) return this.out(tid, code, this.info(0x0B, [0x1008, 0x1009, 0x101B, 0x9110, 0x9114, 0x9115, 0x9116, 0x9117, 0x9118, 0x9151, 0x9152, 0x9153, 0x911D, 0x9107, 0x9128, 0x9129].concat(this.host ? [0x911A] : []), [], 'Canon Inc.', this.model));
    if (code === 0x9115 && ps[0] === 1) { this.prop(0xD11C, this.saveTo); this.ev(0xC18A, [0xD11C, 6, 3, 2, 4, 6]); this.prop(0xD11B, this.avail); this.prop(0xD108, 3); return this.ok(tid); }
    if (code === 0x911A) { this.avail = 9999; this.prop(0xD11B, 9999); return this.ok(tid); }
    if (code === 0x9116) { const b = Buffer.concat(this.events.length ? this.events : [Buffer.alloc(8)]); this.events = []; return this.out(tid, code, b); }
    if (code === 0x9153) { if (!this.live) return this.ok(tid, 0xA102); const b = Buffer.alloc(8 + LIVE.length); b.writeUInt32LE(b.length, 0); b.writeUInt32LE(1, 4); LIVE.copy(b, 8); return this.out(tid, code, b); }
    if (code === 0x9128) { if (ps[0] === 1) this.half = true; else if ((ps[0] === 2 && this.half) || ps[0] === 3) { this.shots++; this.press(200, true); } return this.ok(tid); }
    if (code === 0x9117) this.done.push(ps[0]);
    if (code === 0x9118) this.cancel.push(ps[0]);
    if ([0x1008, 0x1009, 0x101B, 0x9107].includes(code)) return this.file(ps[0], tid, code, ps);
    return this.ok(tid);
  }
}

class Nikon extends Fake {
  constructor() { super(); this.writes = [0x1016]; this.media = 0; this.bodyLocked = true; }
  press(n, raw) {
    if (this.bodyLocked) return false;
    this.live = false;
    if (this.media === 1) { this.files.set(0xFFFF0001, { fmt: 0x3801, data: photo(n) }); this.events.push([0xC101, 0]); return true; }
    if (raw) { const r = this.next++; this.files.set(r, { fmt: 0x3000, data: RAW }); this.events.push([0x4002, r]); if (raw === 'only') return true; }
    const h = this.next++; this.files.set(h, { fmt: 0x3801, data: photo(n) }); this.events.push([0x4002, h]); return true;
  }
  onData(pw, d) { if (pw.ps[0] === 0xD10B) this.media = d[0]; this.ok(pw.tid); }
  handle(code, tid, ps) {
    if (code === 0x1001) return this.out(tid, code, this.info(0x0A, [0x1008, 0x1009, 0x1014, 0x1016, 0x90C0, 0x90C1, 0x90C2, 0x90C7, 0x90C8, 0x9201, 0x9202, 0x9203], [], 'Nikon Corporation', 'NIKON D5600'));
    if (code === 0x1014) return ps[0] === 0xD10B ? this.out(tid, code, Buffer.concat([u16(0xD10B), u16(2), Buffer.from([1, 0, this.media, 0])])) : this.ok(tid, 0x200A);
    if (code === 0x90C2) { this.bodyLocked = ps[0] !== 0; return this.ok(tid); }
    if (code === 0x9201) { this.live = true; return this.ok(tid); }
    if (code === 0x9202) { this.live = false; return this.ok(tid); }
    if (code === 0x9203) return this.live ? this.out(tid, code, Buffer.concat([Buffer.alloc(64, 1), LIVE])) : this.ok(tid, 0xA00B);
    if (code === 0x90C0) { this.files.set(0xFFFF0001, { fmt: 0x3801, data: photo(200) }); this.events.push([0xC101, 0xFFFF0001]); this.live = false; return this.ok(tid); }
    if (code === 0x90C7) { const b = Buffer.alloc(2 + 6 * this.events.length); b.writeUInt16LE(this.events.length, 0); this.events.forEach((e, i) => { b.writeUInt16LE(e[0], 2 + 6 * i); b.writeUInt32LE(e[1], 4 + 6 * i); }); this.events = []; return this.out(tid, code, b); }
    if ([0x1008, 0x1009, 0x101B].includes(code)) return this.file(ps[0], tid, code, ps);
    return this.ok(tid);
  }
}

const J = (r) => JSON.parse(r.body.toString());
async function open(fake, vendor, arg = '') {
  await cam.reset();
  cam.setBackend({ list: () => [{ vendor, product: 1, key: '1:1' }], open: async () => new PtpSession(fake), free: async () => { } });
  const o = await cam.call('open', arg); assert.equal(o.status, 'OK', o.body.toString());
  assert.equal((await cam.call('live', 'on')).status, 'OK');
  assert.equal((await cam.call('frame', '')).kind, 'B');
}
// What the booth does while it waits: live view pictures, and "did the photographer press?" in between.
async function waitPress(ms = 4000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const f = await cam.call('frame', ''); assert.equal(f.status, 'OK', f.body.toString());
    const p = await cam.call('pressed', '');
    if (p.status !== 'OK') return p;
    if (p.kind === 'B') return p.body;
    await sleep(40);
  }
  return null;
}

for (const [name, make, vendor, arg] of [
  ['Canon R50, photos to the laptop', () => new Canon('Canon EOS R50', true), 0x04a9, ''],
  ['Canon 60D, photos to the laptop', () => new Canon('Canon EOS 60D', true), 0x04a9, ''],
  ['Canon 1500D, photos on its card', () => new Canon('Canon EOS 1500D', true), 0x04a9, 'cardAuto'],
  ['Nikon D5600, photos in its memory', () => new Nikon(), 0x04b0, '']
]) {
  const fake = make(); await open(fake, vendor, arg);
  if (fake.bodyLocked) fake.bodyLocked = false;
  fake.press(9, false);                                         // a test shot from before the session
  assert.deepEqual(J(await cam.call('pressed', 'start')), { supported: true, watching: true }, name);
  assert.equal(await waitPress(400), null, name + ': a photo from before the session is not used');
  for (const n of [1, 2, 3]) {
    assert.equal(fake.press(n, false), true, name + ': the camera takes the photo');
    const got = await waitPress();
    assert.ok(Buffer.isBuffer(got) && got.equals(photo(n)), name + ': press ' + n + ' gives photo ' + n);
    const f = await cam.call('frame', ''); assert.equal(f.kind, 'B', name + ': live view comes back after the press');
  }
  assert.equal(await waitPress(300), null, name + ': one press is one photo');
  if (fake instanceof Canon) {
    assert.equal(fake.shots, 0, name + ': the booth never fired the shutter itself');
    if (fake.saveTo === 4) assert.ok(fake.done.length >= 3, name + ': the camera is told each photo arrived, so its memory is free again');
  }
  // A tap still works while the button is watched, and is not counted twice.
  const c = await cam.call('capture', ''); assert.equal(c.status, 'OK', c.body.toString()); assert.ok(c.body.equals(photo(200)), name + ': tap photo');
  assert.equal(await waitPress(600), null, name + ': the tap\'s own photo is not a press');
  assert.deepEqual(J(await cam.call('pressed', 'stop')), { supported: true, watching: false });
  console.log('PASS ' + name);
}

{ // two quick presses fill two photos, in order
  const fake = new Canon('Canon EOS R50', true); await open(fake, 0x04a9); await cam.call('pressed', 'start');
  fake.press(1, false); fake.press(2, false);
  assert.ok((await waitPress()).equals(photo(1))); assert.ok((await waitPress()).equals(photo(2)));
  console.log('PASS two quick presses give two photos in order');
}
{ // RAW + JPEG on the camera: only the JPEG, also when the RAW comes first or late; RAW alone says what to change
  const fake = new Canon('Canon EOS R50', true); await open(fake, 0x04a9); await cam.call('pressed', 'start');
  fake.press(1, true); assert.ok((await waitPress()).equals(photo(1))); assert.equal(fake.cancel.length, 1, 'the RAW is let go');
  fake.press(2, false); assert.ok((await waitPress()).equals(photo(2))); fake.add(0xB103, RAW);
  assert.equal(await waitPress(3200), null, 'a RAW that comes after its JPEG is not a photo of its own');
  await sleep(3500); fake.press(0, 'only');
  const r = await waitPress(4000); assert.equal(r.status, 'ERR'); assert.match(r.body.toString(), /RAW photo\. Set Image quality to JPEG/);
  console.log('PASS Canon RAW + JPEG');
  const nik = new Nikon(); await open(nik, 0x04b0, 'saveToCard'); await cam.call('pressed', 'start'); assert.equal(nik.bodyLocked, false, 'the Nikon\'s own button is unlocked');
  nik.media = 0; nik.press(4, true); assert.ok((await waitPress()).equals(photo(4)));
  console.log('PASS Nikon RAW + JPEG on the card');
}
{ // a press while another picture is on the screen (the pause between photos) is kept, also when live view reads the camera's news itself
  const nik = new Nikon(); await open(nik, 0x04b0); await cam.call('pressed', 'start');
  nik.press(5, false); await sleep(3100); for (let i = 0; i < 3; i++) await cam.call('frame', '');
  assert.ok((await waitPress()).equals(photo(5)));
  console.log('PASS a press during the pause between photos is not lost');
}
{ // reconnected in the middle of a session: asking without a start begins again and uses nothing older
  const fake = new Canon('Canon EOS R50', true); await open(fake, 0x04a9); fake.press(1, false);
  assert.equal((await cam.call('pressed', '')).kind, 'N'); assert.equal(await waitPress(300), null);
  fake.press(2, false); assert.ok((await waitPress()).equals(photo(2)));
  console.log('PASS after a reconnect');
}
await cam.reset();
console.log('all passed');
process.exit(0);
