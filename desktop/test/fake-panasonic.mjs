// A simulated Panasonic Lumix S5II (PTP over a fake USB pipe) to run lib/camera-mac.mjs + lib/cam-panasonic.mjs end to end.
// It answers the way the research on a real S5II says the camera does: photos wait in the camera's memory under handle
// 0x12345678 as a queue, an empty queue answers InvalidParameter, live view pictures carry a header before the JPEG, and a camera
// that cannot focus answers the shutter with OK and then sends nothing.
// Run: node desktop/test/fake-panasonic.mjs   (no camera needed; about 15 s)
const { PtpSession } = await import('../lib/ptp.mjs');
const cam = await import('../lib/camera-mac.mjs');
const { panaJpeg, panaName } = await import('../lib/cam-panasonic.mjs');

const LV = Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xDB]), Buffer.alloc(5000, 7), Buffer.from([0xFF, 0xD9])]);
const PHOTO = Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE1]), Buffer.alloc(300000, 9), Buffer.from([0xFF, 0xD9])]);
const OLD = Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]), Buffer.alloc(1000, 3), Buffer.from([0xFF, 0xD9])]);
const RAW = Buffer.alloc(2000000, 0x49);

const pstr = (s) => { if (!s) return Buffer.from([0]); const b = Buffer.alloc(1 + (s.length + 1) * 2); b[0] = s.length + 1; b.write(s, 1, 'utf16le'); return b; };
const arr16 = (a) => { const b = Buffer.alloc(4 + 2 * a.length); b.writeUInt32LE(a.length, 0); a.forEach((v, i) => b.writeUInt16LE(v, 4 + 2 * i)); return b; };
const u16 = (v) => { const b = Buffer.alloc(2); b.writeUInt16LE(v, 0); return b; };
const u32 = (v) => { const b = Buffer.alloc(4); b.writeUInt32LE(v >>> 0, 0); return b; };
function deviceInfo(vendorExt, ops, props, maker, model) {
  const h = Buffer.alloc(8); h.writeUInt16LE(100, 0); h.writeUInt32LE(vendorExt, 2); h.writeUInt16LE(100, 6);
  return Buffer.concat([h, pstr(''), Buffer.from([0, 0]), arr16(ops), arr16([0xC101, 0xC108, 0xC109]), arr16(props), arr16([]), arr16([0x3801]), pstr(maker), pstr(model), pstr('3.7'), pstr('X1234')]);
}
const OPS = [0x1001, 0x1002, 0x1003, 0x1004, 0x1008, 0x1009, 0x101B, 0x9102, 0x9103, 0x9107, 0x9401, 0x9402, 0x9403, 0x9404, 0x9405, 0x940A, 0x940B, 0x9412, 0x9414, 0x9415, 0x9706];

class FakeLumix {
  constructor(mode = 'normal') {
    this.mode = mode;
    this.out = []; this.pendingWrite = null; this.calls = [];
    this.target = 0; this.quality = mode === 'rawcard' || mode === 'rawfirst' ? 4 : 1; this.lvW = 640; this.lvH = 480;
    this.live = false; this.liveAt = 0; this.shotAt = -1e9; this.session = false; this.refused = 0;
    this.queue = mode === 'rawcard' ? [{ data: OLD, fmt: 0x3801, at: 0 }] : [];
  }
  ready() { return this.queue.length > 0 && this.queue[0].at <= Date.now(); }
  async write(buf) {
    if (this.pendingWrite) { const pw = this.pendingWrite; this.pendingWrite = null; this.onData(pw, buf.subarray(12)); return; }
    const len = buf.readUInt32LE(0), type = buf.readUInt16LE(4), code = buf.readUInt16LE(6), tid = buf.readUInt32LE(8);
    if (type !== 1) throw new Error('not a command');
    const ps = []; for (let o = 12; o + 4 <= len; o += 4) ps.push(buf.readUInt32LE(o));
    this.calls.push(code.toString(16) + (ps.length ? ':' + ps[0].toString(16) : ''));
    if ([0x940B, 0x9403, 0x9415].includes(code)) { this.pendingWrite = { code, tid, ps }; return; }
    this.handle(code, tid, ps);
  }
  dataOut(tid, code, data) { const h = Buffer.alloc(12); h.writeUInt32LE(12 + data.length, 0); h.writeUInt16LE(2, 4); h.writeUInt16LE(code, 6); h.writeUInt32LE(tid, 8); this.out.push(Buffer.concat([h, data])); }
  respond(tid, resp) { const b = Buffer.alloc(12); b.writeUInt32LE(12, 0); b.writeUInt16LE(3, 4); b.writeUInt16LE(resp, 6); b.writeUInt32LE(tid, 8); this.out.push(b); }
  async read() { if (!this.out.length) throw new Error('fake: nothing to read'); return this.out.shift(); }
  async close() { this.closed = true; }
  onData(pw, d) {
    const { code, tid, ps } = pw;
    if (this.mode === 'storage') return this.respond(tid, 0x2005);
    if (code === 0x940B) {
      if (d.length < 10 || d.readUInt32LE(0) !== 0x08000091 || d.readUInt32LE(4) !== 2) return this.respond(tid, 0x201D);
      this.target = d.readUInt16LE(8); this.calls.push('940B=' + this.target); return this.respond(tid, 0x2001);
    }
    if (code === 0x9403) {
      if (ps[0] !== 0x020000A2 || d.length < 10 || d.readUInt32LE(4) !== 2) return this.respond(tid, 0x201D);
      if (this.mode === 'rawfirst') return this.respond(tid, 0x2005);   // a body that won't take the quality from the computer
      this.quality = d.readUInt16LE(8); this.calls.push('9403=' + this.quality); return this.respond(tid, 0x2001);
    }
    if (code === 0x9415) {
      if (d.length !== 16) return this.respond(tid, 0x201D);
      this.lvH = d.readUInt16LE(8); this.lvW = d.readUInt16LE(10); this.calls.push('9415=' + this.lvW + 'x' + this.lvH); return this.respond(tid, 0x2001);
    }
    this.respond(tid, 0x2005);
  }
  handle(code, tid, ps) {
    const now = Date.now(), p1 = ps[0] || 0;
    const data = (b) => { this.dataOut(tid, code, b); this.respond(tid, 0x2001); };
    switch (code) {
      case 0x1002: case 0x1003: return this.respond(tid, 0x2001);
      case 0x1001: return data(deviceInfo(0x1C, OPS, [0x5001], 'Panasonic', 'DC-S5M2'));
      case 0x1015: return p1 === 0x5001 ? data(Buffer.from([80])) : this.respond(tid, 0x200A);
      case 0x9102: if (this.mode === 'storage') return this.respond(tid, 0x2005); this.session = true; return this.respond(tid, 0x2001);
      case 0x9103: this.session = false; return this.respond(tid, 0x2001);
      case 0x940A: if (this.mode === 'storage') return this.respond(tid, 0x2005); return data(Buffer.concat([u32(0x08000091), u32(2), u16(this.target)]));
      case 0x9402:
        if (p1 === 0x020000A0) { const inner = Buffer.concat([u32(0x020000A1), u32(2), u16(7), u32(0x020000A2), u32(2), u16(this.quality)]); return data(Buffer.concat([u32(0x020000A0), u32(inner.length), inner])); }
        return this.respond(tid, 0x201D);
      case 0x9414:
        if (p1 === 0x0D800012) {
          const sizes = Buffer.concat([[480, 640], [640, 960], [856, 1280], [1080, 1920]].map(([h, w]) => Buffer.concat([u16(h), u16(w), u16(0x100), u16(30)])));
          return data(Buffer.concat([u32(0x0D800012), u32(4 + sizes.length), u16(4), u16(8), sizes]));
        }
        if (p1 === 0x0D800011) return data(Buffer.concat([u32(0x0D800011), u32(8), u16(this.lvH), u16(this.lvW), u16(0x100), u16(30)]));
        return this.respond(tid, 0x201D);
      case 0x9412: if (p1 === 0x0D000010) { this.live = true; this.liveAt = now; } else this.live = false; return this.respond(tid, 0x2001);
      case 0x9706: {
        if (!this.live || now - this.liveAt < 150 || now - this.shotAt < 250) return this.respond(tid, 0x2019);
        // Header blocks, a histogram holding stray FF D8 FF bytes, then the JPEG at offset 244 up to the end.
        const head = Buffer.concat([u32(0x17000000), u32(4), Buffer.alloc(4),
          u32(0x17000001), u32(8), Buffer.from([1, 0, 1, 0]), u32(244),
          u32(0x17000002), u32(8), Buffer.from([1, 0, 1, 0]), u32(LV.length + 12),
          u32(0x17000003), u32(16), Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])]);
        return data(Buffer.concat([head, Buffer.alloc(244 - head.length), LV]));
      }
      case 0x9404: {
        if (p1 !== 0x03000011) return this.respond(tid, 0x201D);
        if (this.mode === 'rawcard' && this.refused === 0) { this.refused++; return this.respond(tid, 0x2002); }
        this.shotAt = now;
        if (this.mode === 'nofocus') return this.respond(tid, 0x2001);   // no focus: "OK", then nothing
        const rawToo = this.quality === 4 || this.quality === 5, rawFirst = this.mode === 'rawfirst';
        if (rawToo && rawFirst) this.queue.push({ data: RAW, fmt: 0x3800, at: now + 300 });
        this.queue.push({ data: PHOTO, fmt: 0x3801, at: now + (rawFirst ? 700 : 300) });
        if (rawToo && !rawFirst) this.queue.push({ data: RAW, fmt: 0x3800, at: now + 700 });
        return this.respond(tid, 0x2001);
      }
      case 0x1008: {
        if (p1 !== 0x12345678 || !this.ready()) return this.respond(tid, 0x201D);
        const q = this.queue[0];
        return data(Buffer.concat([u32(0x00010001), u16(q.fmt), u16(0), u32(q.data.length), Buffer.alloc(52), pstr(q.fmt === 0x3801 ? 'CARDLESS.JPG' : 'CARDLESS.RW2'), pstr(''), pstr(''), pstr('')]));
      }
      case 0x1009: {
        if (p1 !== 0x12345678 || !this.ready()) return this.respond(tid, 0x201D);
        return data(this.queue.shift().data);
      }
      case 0x9406: case 0x940D: case 0x9606: case 0x9607: this.calls.push('FORBIDDEN'); return this.respond(tid, 0x2001);
      default: return this.respond(tid, 0x2005);
    }
  }
}

let failed = 0;
const check = (name, ok, detail) => { console.log((ok ? '  ok  ' : 'FAIL  ') + name + (detail && !ok ? ' (' + detail + ')' : '')); if (!ok) failed++; };
const isJpeg = (b) => b.length > 4 && b[0] === 0xFF && b[1] === 0xD8 && b[b.length - 2] === 0xFF && b[b.length - 1] === 0xD9;
const use = (fake) => cam.setBackend({ list: () => [{ vendor: 0x04da, product: 0x2382, key: '1:2' }], open: async () => new PtpSession(fake), free: async () => {} });
const text = (r) => r.body.toString();

// Pieces on their own.
check('names: DC-S5M2 is the Lumix S5II', panaName('DC-S5M2') === 'Lumix S5II');
check('names: DC-G9M2 is the Lumix G9 II', panaName('DC-G9M2') === 'Lumix G9 II');
check('names: an unknown model keeps its code', panaName('DC-ZZ1') === 'Panasonic DC-ZZ1');
check('live view JPEG found without a header too', isJpeg(panaJpeg(Buffer.concat([Buffer.alloc(40), LV])) || Buffer.alloc(0)));

// 1. A normal S5II.
{
  console.log('[S5II]');
  const f = new FakeLumix('normal'); use(f);
  const l = JSON.parse(text(await cam.call('list')));
  check('listed as a Panasonic camera', l.devices.length === 1 && l.devices[0].maker === 'Panasonic' && l.devices[0].camera, JSON.stringify(l.devices));
  const o = await cam.call('open', '');
  const info = o.status === 'OK' ? JSON.parse(text(o)) : {};
  check('open OK, Lumix S5II, brand panasonic', o.status === 'OK' && info.name === 'Lumix S5II' && info.brand === 'panasonic', o.status + ' ' + text(o).slice(0, 160));
  check('note: computer only + JPEG Fine', /computer only/.test(info.note || '') && /JPEG Fine/.test(info.note || ''), info.note);
  check('battery from the standard property', info.battery === 80, String(info.battery));
  check('live on', (await cam.call('live', 'on')).status === 'OK');
  const fr = await cam.call('frame', '');
  check('live view JPEG after the header, not the stray bytes in it', fr.status === 'OK' && fr.kind === 'B' && fr.body.length === LV.length && isJpeg(fr.body), fr.status + ' ' + fr.body.length);
  const c = await cam.call('capture', '');
  check('capture gives the full photo', c.status === 'OK' && c.body.length === PHOTO.length && c.body[3] === 0xE1, c.status + ' ' + c.body.length + ' ' + (c.status !== 'OK' ? text(c) : ''));
  check('live view goes on after the photo', (await cam.call('frame', '')).kind === 'B');
  const mv = await cam.call('moviestart', '');
  check('360 video says Panasonic, not Sony', mv.status === 'ERR' && /Panasonic Lumix/.test(text(mv)), text(mv));
  await cam.call('close', '');
  check('photos sent to the computer (target 1)', f.calls.includes('940B=1'));
  check('Standard JPEG set to Fine', f.calls.includes('9403=0'));
  check('live view 1280x856, not 1920', f.calls.includes('9415=1280x856'));
  check('on close: card again, own quality, live view off, session closed', f.target === 0 && f.quality === 1 && !f.live && !f.session, JSON.stringify({ t: f.target, q: f.quality, live: f.live, s: f.session }));
  check('no format / power / firmware command', !f.calls.includes('FORBIDDEN'));
}

// 2. RAW + JPEG with the SD card backup on, a photo left in memory, a shutter refused once.
{
  console.log('[S5II RAW + JPEG, card backup on]');
  const f = new FakeLumix('rawcard'); use(f);
  const o = await cam.call('open', 'saveToCard');
  check('open: computer + card', o.status === 'OK' && /SD card too/.test(JSON.parse(text(o)).note), text(o).slice(0, 160));
  await cam.call('frame', '');
  const t0 = Date.now();
  const c = await cam.call('capture', '');
  check('capture gives this photo, not the old one', c.status === 'OK' && c.body.length === PHOTO.length && c.body[3] === 0xE1, c.status + ' ' + c.body.length);
  check('a shutter refused once is asked again after 1 s', Date.now() - t0 >= 1000, String(Date.now() - t0));
  const until = Date.now() + 1800;
  while (Date.now() < until) await cam.call('frame', '');
  check('the RAW was fetched out of memory between frames', f.queue.length === 0, String(f.queue.length));
  check('RAW + Fine left as it is', !f.calls.some((x) => x.startsWith('9403=')));
  await cam.call('close', '');
  check('target 2 while open, card again on close', f.calls.includes('940B=2') && f.target === 0);
}

// 3. RAW + JPEG it won't change, RAW handed over first.
{
  console.log('[S5II RAW first]');
  const f = new FakeLumix('rawfirst'); use(f);
  check('open OK when the quality change is refused', (await cam.call('open', '')).status === 'OK');
  const c = await cam.call('capture', '');
  check('capture skips the RAW and gives the JPEG', c.status === 'OK' && c.body.length === PHOTO.length, c.status + ' ' + c.body.length + ' ' + (c.status !== 'OK' ? text(c) : ''));
  const c2 = await cam.call('capture', '');
  check('a second photo comes too', c2.status === 'OK' && c2.body.length === PHOTO.length, c2.status + ' ' + c2.body.length);
  await cam.call('close', '');
  check('nothing left, quality untouched', f.queue.length === 0 && f.quality === 4);
}

// 4. No focus.
{
  console.log('[S5II no focus]');
  const f = new FakeLumix('nofocus'); use(f);
  await cam.call('open', '');
  await cam.call('frame', '');
  const c = await cam.call('capture', '');
  check('no photo -> FOCUS message', c.status === 'ERR' && /^FOCUS /.test(text(c)), c.status + ' ' + text(c).slice(0, 80));
  check('live view still works', (await cam.call('frame', '')).kind === 'B');
  await cam.call('close', '');
}

// 5. Not in PC(Tether).
{
  console.log('[Lumix wrong USB mode]');
  use(new FakeLumix('storage'));
  const o = await cam.call('open', '');
  check('MODE message naming PC(Tether)', o.status === 'ERR' && /^MODE /.test(text(o)) && /PC\(Tether\)/.test(text(o)), text(o).slice(0, 120));
}

console.log(failed ? failed + ' FAILED' : 'all passed');
process.exit(failed ? 1 : 0);
