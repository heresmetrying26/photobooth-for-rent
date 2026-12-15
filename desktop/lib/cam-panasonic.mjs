// Panasonic Lumix cameras in USB Mode PC(Tether) on a Mac, straight over USB (libusb). Part of lib/camera-mac.mjs, which opens the
// camera and hands it over here. A port of the Panasonic part of tools/print-helper/camera-worker.ps1 (the Windows camera part).
// Panasonic's own PTP commands, the ones LUMIX Tether sends (libgphoto2 uses them for the GH5 / G9; an open-source booth project
// ran them on an S5II). Settings are 32-bit codes sent as { u32 code, u32 size, value }:
// session 0x9102 / 0x9103 (0x00010001), read 0x9402, write 0x9403, shutter 0x9404 (0x03000011),
// where photos go 0x940A / 0x940B (0x08000091: 0 card, 1 computer = held in the camera's memory, 2 both),
// live view 0x9412 (on 0x0D000010, off 0x0D000011), live view sizes 0x9414 / 0x9415 (0x0D800012 the list, 0x0D800011 in use),
// live view picture 0x9706. A photo for the computer waits in the camera's memory under handle 0x12345678, as a queue: every file
// in it (RAW too) has to be fetched before the next one shows; an empty queue answers InvalidParameter (0x201D).
// Never sent: 0x9406 (format card), 0x940D (power), 0x9606 / 0x9607 (firmware update).
import { OK, BUSY, GoneError, CamError, sleep, hex } from './ptp.mjs';

const PHOTO = 0x12345678, SESSION = 0x00010001;
const TARGET = 0x08000091, TARGET_ASK = 0x08000090;
const QUALITY = 0x020000A2, QUALITY_GROUP = 0x020000A0;
const JPEG_FMT = 0x3801;
export const PANA_HINT = 'On the camera set USB Mode to PC(Tether) (Setup menu > IN/OUT > USB > USB Mode), turn its Wi-Fi and Bluetooth off, quit Photos, Image Capture and LUMIX Tether, switch the camera off and on, unplug and replug the USB cable, then try again.';

const NAMES = {
  'DC-S5M2X': 'S5IIX', 'DC-S5M2': 'S5II', 'DC-S5': 'S5', 'DC-S5D': 'S5D', 'DC-S1RM2': 'S1RII', 'DC-S1M2ES': 'S1IIE', 'DC-S1M2': 'S1II',
  'DC-S1R': 'S1R', 'DC-S1H': 'S1H', 'DC-S1': 'S1', 'DC-S9': 'S9', 'DC-BS1H': 'BS1H',
  'DC-GH5M2': 'GH5 II', 'DC-GH5S': 'GH5S', 'DC-GH5': 'GH5', 'DC-GH6': 'GH6', 'DC-GH7': 'GH7',
  'DC-G9M2': 'G9 II', 'DC-G9': 'G9', 'DC-BGH1': 'BGH1'
};
export function panaName(model) {
  const key = String(model || '').toUpperCase().replace('PANASONIC', '').trim();
  return NAMES[key] ? 'Lumix ' + NAMES[key] : 'Panasonic ' + (key === '' ? 'Lumix' : key);
}

// One code's value in a Panasonic answer: { u32 code, u32 size, value } blocks, possibly inside a group's block. -1: not there.
export function panaTlv(d, code, start = 0, end = d ? d.length : 0, depth = 0) {
  if (!d) return -1;
  let off = start;
  for (let n = 0; n < 256 && off + 8 <= end; n++) {
    const c = d.readUInt32LE(off), size = d.readUInt32LE(off + 4);
    if (size > end - off - 8) break;
    if (c === code) {
      if (size === 1) return d[off + 8];
      if (size === 2) return d.readUInt16LE(off + 8);
      if (size === 4) return d.readUInt32LE(off + 8);
      return -1;
    }
    if (depth === 0 && size >= 10) {
      const v = panaTlv(d, code, off + 8, off + 8 + size, 1);
      if (v >= 0) return v;
    }
    off += 8 + size;
  }
  return -1;
}
const value = (code, v, size = 2) => {
  const b = Buffer.alloc(8 + size);
  b.writeUInt32LE(code >>> 0, 0); b.writeUInt32LE(size, 4);
  for (let k = 0; k < size; k++) b[8 + k] = (v >>> (8 * k)) & 0xFF;
  return b;
};
const targetName = (v) => (v === 0 ? 'the card' : v === 1 ? 'the computer' : v === 2 ? 'the computer + card' : '#' + v);

// A live view answer: { u32 tag 0x17xxxxxx, u32 size, body } blocks (the body of 0x17000001 holds the JPEG's offset at bytes 4-7),
// then the JPEG up to the end.
export function panaJpeg(d) {
  if (!d || d.length < 16) return null;
  let s = -1, off = 0;
  for (let k = 0; k < 16 && off + 8 <= d.length; k++) {
    const tag = d.readUInt32LE(off), size = d.readUInt32LE(off + 4);
    if ((tag >>> 24) !== 0x17 || size > d.length - off - 8) break;
    if (tag === 0x17000001 && size >= 8) {
      const jo = d.readUInt32LE(off + 12);
      if (jo + 2 < d.length && d[jo] === 0xFF && d[jo + 1] === 0xD8) s = jo;
      break;
    }
    off += 8 + size;
  }
  if (s < 0) for (let k = 0; k + 2 < d.length && k < 8192; k++) if (d[k] === 0xFF && d[k + 1] === 0xD8 && d[k + 2] === 0xFF) { s = k; break; }
  if (s < 0) return null;
  let e = d.length;
  for (let k = d.length - 2; k > s; k--) if (d[k] === 0xFF && d[k + 1] === 0xD9) { e = k + 2; break; }
  return Buffer.from(d.subarray(s, e));
}

export function createPanasonic(ctx) {
  const { ptp, log } = ctx;
  const d = { brand: 'panasonic', live: false, lastShutterMs: 0 };
  let session = false, targetOrig = -1, target = -1, qualityOrig = -1, rawToo = false;
  let liveAt = 0, queueCheck = false, queueAt = 0, shotAt = 0, peekErr = '';

  async function getTarget() {
    const { resp, data } = await ptp.opRead(0x940A, TARGET_ASK);
    return { resp, v: resp === OK ? panaTlv(data, TARGET) : -1 };
  }
  async function setTarget(want) {
    const r = await ptp.opWrite(0x940B, value(TARGET, want), 0);
    const now = await getTarget();
    log('Save to ' + targetName(want) + ': ' + hex(r) + ', camera now saves to ' + (now.v >= 0 ? targetName(now.v) : '? (' + hex(now.resp) + ')'));
    return r === OK && (now.v < 0 || now.v === want);
  }
  async function getQuality() {
    let g = await ptp.opRead(0x9402, QUALITY_GROUP);
    const v = g.resp === OK ? panaTlv(g.data, QUALITY) : -1;
    if (v >= 0) return v;
    g = await ptp.opRead(0x9402, QUALITY);
    return g.resp === OK ? panaTlv(g.data, QUALITY) : -1;
  }
  // JPEG Fine for the booth: Standard squeezes the JPEG hard and RAW alone gives the booth no photo. RAW + JPEG stays only with the
  // SD card backup on (the RAW is fetched and dropped here; the card keeps it). Put back on close.
  // 0 Fine, 1 Standard, 3 RAW, 4 RAW + Fine, 5 RAW + Standard (any other value is left alone).
  async function setQuality() {
    rawToo = false;
    try {
      const q = await getQuality();
      if (q < 0) { log('Photo quality: not read'); return; }
      let want = q;
      if (q === 1 || q === 3) want = 0;
      else if (q === 4 || q === 5) want = ctx.saveToCard ? 4 : 0;
      if (want === q) { log('Photo quality ' + q); rawToo = q === 4 || q === 5; return; }
      const r = await ptp.opWrite(0x9403, value(QUALITY, want), QUALITY);
      const now = await getQuality();
      if (r === OK && (now < 0 || now === want)) {
        qualityOrig = q;
        rawToo = want === 4;
        ctx.note(want === 0 ? 'Set to JPEG Fine. ' : 'Set to RAW + JPEG Fine. ');
        log('Photo quality ' + q + ' -> ' + want);
      } else {
        rawToo = q === 3 || q === 4 || q === 5;
        log('Photo quality not changed (' + hex(r) + ', still ' + now + ')');
      }
    } catch (e) { if (e instanceof GoneError) throw e; log('Photo quality not changed: ' + e.message); }
  }
  // The biggest live view up to 1280 px wide. The list: { 0x0D800012, size, u16 count, u16 8, then per size: u16 height, width,
  // kB, fps }. Setting one sends { 0x0D800011, 8, that size's 8 bytes }.
  async function liveSize() {
    try {
      const { resp, data } = await ptp.opRead(0x9414, 0x0D800012);
      if (resp !== OK || data.length < 12) { log('Live view sizes: ' + hex(resp)); return; }
      const count = data.readUInt16LE(8), ss = data.readUInt16LE(10);
      if (ss < 8) { log('Live view sizes: unexpected list'); return; }
      let best = -1, bestW = 0;
      const seen = [];
      for (let k = 0; k < count && k < 32 && 12 + (k + 1) * ss <= data.length; k++) {
        const o = 12 + k * ss, h = data.readUInt16LE(o), w = data.readUInt16LE(o + 2);
        seen.push(w + 'x' + h + '@' + data.readUInt16LE(o + 6));
        if (w <= 1280 && w > bestW) { bestW = w; best = o; }
      }
      log('Live view sizes: ' + seen.join(' '));
      if (best < 0) return;
      const cur = await ptp.opRead(0x9414, 0x0D800011);
      const bestH = data.readUInt16LE(best);
      if (cur.resp === OK && cur.data.length >= 12 && cur.data.readUInt16LE(8) === bestH && cur.data.readUInt16LE(10) === bestW) { log('Live view size ' + bestW + 'x' + bestH); return; }
      const set = Buffer.alloc(16);
      set.writeUInt32LE(0x0D800011, 0); set.writeUInt32LE(8, 4);
      data.copy(set, 8, best, best + 8);
      for (let t = 0; t < 3; t++) {
        const r = await ptp.opWrite(0x9415, set, 0x0D800011);
        if (r === OK) { log('Live view size -> ' + bestW + 'x' + bestH); return; }
        if (r !== BUSY && r !== 0x201D) { log('Live view size not set: ' + hex(r)); return; }
        await sleep(300);   // refused for a moment (right after live view stopped)
      }
      log('Live view size not set: the camera stayed busy');
    } catch (e) { if (e instanceof GoneError) throw e; log('Live view size not set: ' + e.message); }
  }

  // What is waiting in the camera's memory (null: nothing). A failed call counts as "nothing yet"; only a camera that is gone stops.
  async function peek() {
    try {
      const { resp, data } = await ptp.opRead(0x1008, PHOTO);
      if (resp !== OK || data.length < 12) return null;
      return { fmt: data.readUInt16LE(4), size: data.readUInt32LE(8) };
    } catch (e) {
      if (e instanceof GoneError) throw e;
      if (peekErr !== e.message) { peekErr = e.message; log('Photo check failed: ' + e.message); }
      return null;
    }
  }
  // The file at the front of the queue (which takes it out): whole, or in 1 MB pieces when the whole one doesn't come.
  async function get(size, notes) {
    let img = Buffer.alloc(0), r = 0;
    try { const g = await ptp.opRead(0x1009, PHOTO); r = g.resp; img = g.data; notes.push('get ' + hex(r) + ' ' + img.length + ' B'); }
    catch (e) { if (e instanceof GoneError) throw e; notes.push('get failed ' + e.message); }
    if (r === OK && img.length >= 4 && (size === 0 || img.length >= size)) return img;
    if (!size) return Buffer.alloc(0);
    const parts = [];
    let off = 0, pr = 0;
    try {
      while (off < size) {
        const g = await ptp.opRead(0x101B, PHOTO, off, Math.min(1048576, size - off));
        pr = g.resp;
        if (pr !== OK || g.data.length === 0) break;
        parts.push(g.data); off += g.data.length;
      }
    } catch (e) { if (e instanceof GoneError) throw e; notes.push('pieces failed ' + e.message); }
    notes.push('pieces ' + hex(pr) + ' ' + off + ' B');
    return off >= size ? Buffer.concat(parts) : Buffer.alloc(0);
  }
  // Files left in the camera's memory (an interrupted photo, the RAW of a RAW + JPEG one) would block the next photo: fetch and drop them.
  async function drain(why) {
    let n = 0;
    for (let k = 0; k < 8; k++) {
      const it = await peek();
      if (!it) break;
      const notes = [];
      const b = await get(it.size, notes);
      n++;
      log('Cleared ' + (it.fmt === JPEG_FMT ? 'a photo' : 'a file ' + hex(it.fmt)) + " left in the camera's memory (" + why + '; ' + notes.join('; ') + ')');
      if (!b.length) break;   // it won't hand it over: don't loop on it
    }
    return n;
  }

  d.prepare = async () => {
    d.live = false;
    // Optional (live view and photos work without it); sent because LUMIX Tether sends it.
    try { const r = await ptp.op(0x9102, SESSION); session = r === OK; log('Panasonic session: ' + hex(r)); }
    catch (e) { if (e instanceof GoneError) throw e; log('Panasonic session not opened: ' + e.message); }
    let cur;
    try { cur = await getTarget(); }
    catch (e) { if (e instanceof GoneError) throw e; throw new CamError('DRIVER The ' + ctx.name + " didn't accept remote control (" + e.message + '). ' + PANA_HINT + ' [' + ctx.diag() + ']'); }
    if (cur.v < 0) throw new CamError('MODE The ' + ctx.name + ' is connected for copying files, not for remote control (' + hex(cur.resp) + '). ' + PANA_HINT + ' [' + ctx.diag() + ']');
    targetOrig = cur.v;
    // Photos to the computer: the camera's memory, so no card is needed and nothing waits for the card. With the SD card backup On:
    // the computer + card.
    const want = ctx.saveToCard ? 2 : 1;
    let now = cur.v;
    if (now !== want) {
      if (await setTarget(want)) now = want;
      else if (want === 2 && now !== 1 && await setTarget(1)) now = 1;
    }
    target = now;
    if (now === 1) ctx.note('Photos go to the computer only (no memory card needed). ' + (ctx.saveToCard ? 'The camera would not also keep the card copy. ' : ''));
    else if (now === 2) ctx.note("Backup saved to the camera's SD card too. ");
    else throw new CamError('MODE The ' + ctx.name + ' keeps saving photos to ' + targetName(now) + " and won't send them to the computer. " + PANA_HINT + ' [' + ctx.diag() + ']');
    ctx.addDiag('saves to ' + targetName(now));
    try { const g = await ptp.opRead(0x9414, 0x16000010); log('Panasonic battery ' + hex(g.resp) + ' ' + panaTlv(g.data, 0x16000011)); }
    catch (e) { if (e instanceof GoneError) throw e; }
    await setQuality();
    await liveSize();
    await drain('connecting');
  };

  d.alive = async () => { await ptp.opRead(0x1001); };
  // Battery as a percent when the camera has the standard battery property; Panasonic's own reading has an unknown scale.
  d.battery = async () => {
    if (!ctx.props.includes(0x5001)) return -1;
    try { const g = await ptp.opRead(0x1015, 0x5001); return g.resp === OK && g.data.length > 0 ? g.data[0] : -1; }
    catch (e) { if (e instanceof GoneError) throw e; return -1; }
  };

  d.liveOn = async () => {
    if (d.live) return;
    const r = await ptp.op(0x9412, 0x0D000010);
    log('Live view on: ' + hex(r));
    if (r !== OK && r !== BUSY)
      throw new CamError("LIVEVIEW The camera refused live view (" + hex(r) + "). Close the camera's menu, turn the mode dial to a photo mode (P, A, S or M, not movie) and check its USB Mode is PC(Tether).");
    liveAt = Date.now();
    d.live = true;
  };
  d.liveOff = async () => {
    if (!d.live) return;
    try { log('Live view off: ' + hex(await ptp.op(0x9412, 0x0D000011))); }
    catch (e) { if (e instanceof GoneError) throw e; log('Live view off failed: ' + e.message); }
    d.live = false;
  };

  d.frame = async () => {
    if (!d.live) await d.liveOn();
    // The RAW of the last RAW + JPEG photo: fetch it now, between frames, so the next photo isn't held up by it.
    if (queueCheck && Date.now() - queueAt > 500) {
      queueAt = Date.now();
      if ((await drain('after the photo')) > 0 || Date.now() - shotAt > 8000) queueCheck = false;
    }
    const t0 = Date.now();
    let last = 0, restarts = 0;
    while (Date.now() - t0 < 2500) {
      const since = Date.now() - liveAt;
      if (since < 200) { await sleep(200 - since); continue; }   // the first picture comes ~200 ms after live view starts
      const g = await ptp.opRead(0x9706);
      last = g.resp;
      if (g.resp === OK && g.data.length > 0) {
        const j = panaJpeg(g.data);
        if (j) return j;
      } else if (g.resp !== OK && g.resp !== BUSY && restarts < 2) {
        restarts++;   // live view stopped (a menu was opened, the camera slept): start it again
        await sleep(300);
        d.live = false;
        await d.liveOn();
        continue;
      }
      await sleep(20);   // busy: taking a photo, or no new picture yet
    }
    if (last !== OK && last !== BUSY && last !== 0)
      throw new CamError("LIVEVIEW The camera sends no live view (" + hex(last) + "). Close the camera's menu, turn the mode dial to a photo mode (not movie) and check its USB Mode is PC(Tether).");
    return null;
  };

  d.capture = async () => {
    const t0 = Date.now();
    queueCheck = false;
    await drain('before the photo');
    // The camera focuses and shoots on this one command; live view keeps running.
    let shutter = Date.now();
    let r = await ptp.op(0x9404, 0x03000011);
    if (r === 0x2002) {
      log('Shutter: ' + hex(r) + ', asking again in 1 s');   // refused for a moment, e.g. right after focusing
      await sleep(1000);
      shutter = Date.now();
      r = await ptp.op(0x9404, 0x03000011);
    }
    if (r !== OK)
      throw new CamError('CAPTURE The camera refused the shutter (' + hex(r) + "). Check the mode dial isn't on movie, the camera's menu is closed and its USB Mode is PC(Tether).");
    // "OK" only means the command was taken: a camera that can't focus takes no photo and says nothing, so wait a limited time.
    peekErr = '';
    let it = null;
    while (Date.now() - shutter < 10000) {
      it = await peek();
      if (it) break;
      await sleep(60);
    }
    const notes = [];
    if (!it) {
      log('No photo appeared after ' + (Date.now() - shutter) + ' ms');
      throw new CamError("FOCUS The camera didn't take the photo: it couldn't focus. Point it at something with detail or set the focus mode to AF-C or MF (manual focus), and check the mode dial isn't on movie.");
    }
    d.lastShutterMs = Math.min(Date.now() - shutter, 10000);
    log('Shutter lag ' + d.lastShutterMs + ' ms');
    notes.push('fmt ' + hex(it.fmt) + ' ' + it.size + ' B');
    // RAW + JPEG: the RAW may come first. Fetch files until the JPEG is there.
    let img = Buffer.alloc(0), sawRaw = false;
    for (let k = 0; k < 4; k++) {
      if (k > 0) {
        it = null;
        const wn = Date.now();
        while (Date.now() - wn < 4000) { it = await peek(); if (it) break; await sleep(60); }
        if (!it) break;
        notes.push('next fmt ' + hex(it.fmt) + ' ' + it.size + ' B');
      }
      const b = await get(it.size, notes);
      if (b.length >= 4 && b[0] === 0xFF && b[1] === 0xD8) { img = b; break; }
      if (!b.length) break;
      sawRaw = true;
    }
    log('Photo download: ' + notes.join('; '));
    if (img.length < 4) {
      if (sawRaw) throw new CamError('CAPTURE The camera saved a RAW photo only. Set Picture Quality to FINE (or RAW+FINE) on the camera.');
      throw new CamError("CAPTURE The photo didn't come through from the camera (" + notes.join('; ') + ').');
    }
    if (rawToo) { queueCheck = true; queueAt = Date.now(); shotAt = Date.now(); }
    log('Photo ' + Math.round(img.length / 1024) + ' KB in ' + (Date.now() - t0) + ' ms');
    return img;
  };

  // Let go of the camera as we found it: live view off, photos where they went before, its own photo quality.
  d.close = async () => {
    try { if (d.live) await ptp.op(0x9412, 0x0D000011); } catch { /* ignore */ }
    d.live = false;
    try { if (qualityOrig >= 0) await ptp.opWrite(0x9403, value(QUALITY, qualityOrig), QUALITY); } catch { /* ignore */ }
    try { if (targetOrig >= 0 && targetOrig !== target) await ptp.opWrite(0x940B, value(TARGET, targetOrig), 0); } catch { /* ignore */ }
    try { if (session) await ptp.op(0x9103, SESSION); } catch { /* ignore */ }
  };

  return d;
}
