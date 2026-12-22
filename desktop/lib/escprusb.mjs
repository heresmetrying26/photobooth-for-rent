// Direct USB print driver for Epson ESC/P-R ink-tank photo printers on desktop (macOS & Windows):
// Epson L805, L800, L810, L850, L8050, L18050, L210, L3150, L3250, L3276, etc.
//
// Used when the computer has no OS print queue installed for the plugged-in USB printer (especially on
// macOS where Epson L805 exposes only USB Printer Class 7/1/2 ESC/P-R and not AirPrint / IPP-over-USB 7/1/4).
// Implements the exact 360 DPI ESC/P-R wire protocol proven in android/.../EscprJob.kt:
//   @EJL 1284.4 -> REMOTE1 (TI/JS/JH ESCPRLib/HD/PP) -> ESCPR -> setq (cp=0x00 24-bit RGB)
//   -> seti + chku (borderless handshake) -> setj -> sttp -> setn -> PackBits RLE dsnd scanlines
//   -> endp -> endj -> REMOTE1 JE.
// Pure Node: Electron's nativeImage is passed into makeEscprJobBuilder so unit tests run without Electron.

export const EPSON_VENDOR_ID = 0x04b8;

export const EPSON_ESCPR_MEDIA = Object.freeze({
  PLAIN: 0x00,
  MATTE: 0x05,
  PREMIUM_GLOSSY: 0x0b, // EPS_MTID_PGPHOTO (proven borderless photo paper on L805)
  SEMI_GLOSS: 0x0c,
  EPSON_GLOSSY: 0x34 // Epson Photo Paper Glossy (L8050)
});

const DPI = 360;
const BORDER_3MM = 42; // 3 mm at 360 dpi
const BL_LEFT = 36; // Standard Epson ESC/P-R borderless overscan (360 dpi)
const BL_TOP = 42;
const BL_EXTRA_W = 72;
const BL_EXTRA_H = 112;

// Known USB PIDs from Epson drivers & Android NetPrintBridge.kt
const EPSON_ESCP2_ONLY_PIDS = new Set([0x005e]); // L120 / L121 (ESC/P2 only, no ESC/P-R)
const EPSON_ESCPR_KNOWN_PIDS = new Map([
  [0x1331, 'L8050'],
  [0x0866, 'L8050'],
  [0x1188, 'L3210'],
  [0xe671, 'L3210'],
  [0x11c8, 'L3276'],
  [0x445a, 'L3276']
]);

const POS_THERMAL_RE = /(?:^|[^A-Za-z0-9])(?:TM|EU|BA|UB|DM)[\s_-]?[A-Z0-9]/i;
const ESCP2_ONLY_NAME_RE = /(?:^|[^A-Za-z0-9])L\s?(?:110|120|121)(?![0-9])/i;
const EPSON_L_NAME_RE = /(?:^|[^A-Za-z0-9])(L\s?(?:1\d\d|2\d\d|3\d\d|5\d\d|8\d\d|[1-8]\d{3}|18050)|ET-?18100)(?![0-9])/i;
const EPSON_L8050_RE = /(?:^|[^A-Za-z0-9])L\s?8050(?![0-9])/i;
const CMD_FIELD_RE = /\bCMD:([^;]+)/i;

/** Borderless sheet sizes from Epson's ESC/P-R media table in 1/360 inch (portrait: short side first). */
export const EPSON_BORDERLESS_PAPERS = Object.freeze([
  Object.freeze({ key: '3.5x5', name: '3.5×5 (3R)', wMm: 88.9, hMm: 127.0, wPx: 1261, hPx: 1800 }),
  Object.freeze({ key: '100x148mm', name: 'Postcard 100×148 mm', wMm: 100.0, hMm: 148.0, wPx: 1417, hPx: 2098 }),
  Object.freeze({ key: '4x6', name: '4×6 (4R)', wMm: 101.6, hMm: 152.4, wPx: 1440, hPx: 2160 }),
  Object.freeze({ key: '16:9', name: '4×7 Wide (16:9)', wMm: 101.6, hMm: 180.6, wPx: 1440, hPx: 2560 }),
  Object.freeze({ key: '5x7', name: '5×7 (5R)', wMm: 127.0, hMm: 177.8, wPx: 1800, hPx: 2522 }),
  Object.freeze({ key: '8x10', name: '8×10 (8R)', wMm: 203.2, hMm: 254.0, wPx: 2880, hPx: 3600 }),
  Object.freeze({ key: 'a4', name: 'A4', wMm: 210.0, hMm: 297.0, wPx: 2976, hPx: 4209 }),
  Object.freeze({ key: 'letter', name: 'Letter', wMm: 215.9, hMm: 279.4, wPx: 3060, hPx: 3960 })
]);

export function isEpsonL8050Name(text = '') {
  return EPSON_L8050_RE.test(String(text || ''));
}

/**
 * Returns true if the USB device is an Epson ink-tank printer speaking ESC/P-R (e.g. L805, L8050, L3250, L210).
 * Mirrors android/.../NetPrintBridge.kt#usbIsEscpr:
 *   - Rejects non-Epson VIDs, POS/thermal TM-series printers, and ESC/P2-only L120/L121 models.
 *   - When IEEE-1284 Device ID exposes a CMD: field, trusts whether CMD contains ESCPR.
 *   - Otherwise falls back to known PIDs or Epson L-series photo/EcoTank model names.
 */
export function isEpsonEscprUsb(vid, pid, infoText = '', deviceId = '') {
  const v = Number(vid) || 0;
  const p = Number(pid) || 0;
  if (v !== EPSON_VENDOR_ID) return false;
  if (EPSON_ESCP2_ONLY_PIDS.has(p)) return false;
  const combined = `${infoText || ''} ${deviceId || ''}`;
  if (POS_THERMAL_RE.test(combined)) return false;
  if (EPSON_ESCPR_KNOWN_PIDS.has(p)) return true;
  const cmdM = CMD_FIELD_RE.exec(String(deviceId || '') || String(infoText || ''));
  if (cmdM) return /ESCPR/i.test(cmdM[1]);
  if (ESCP2_ONLY_NAME_RE.test(combined)) return false;
  return EPSON_L_NAME_RE.test(combined);
}

/** Normalized Epson model label ("L805", "L8050"...) or '' when not an Epson ESC/P-R USB printer. */
export function epsonEscprModelName(vid, pid, infoText = '', deviceId = '') {
  if (!isEpsonEscprUsb(vid, pid, infoText, deviceId)) return '';
  const known = EPSON_ESCPR_KNOWN_PIDS.get(Number(pid) || 0);
  if (known) return known;
  const combined = `${deviceId || ''} ${infoText || ''}`;
  const m = EPSON_L_NAME_RE.exec(combined);
  if (m && m[1]) return m[1].toUpperCase().replace(/\s+/g, '');
  const mdl = /\bMDL:([^;]+)/i.exec(String(deviceId || ''));
  if (mdl && mdl[1]) return mdl[1].trim();
  return 'ESC/P-R';
}

/** Looks up Epson's 360-dpi borderless table entry for widthMm x heightMm (portrait), or null if unsupported. */
export function epsonBorderlessPaper(widthMm, heightMm) {
  const a = Math.min(Number(widthMm) || 0, Number(heightMm) || 0);
  const b = Math.max(Number(widthMm) || 0, Number(heightMm) || 0);
  if (!(a > 0 && b > 0)) return null;
  return EPSON_BORDERLESS_PAPERS.find((p) => Math.abs(a - p.wMm) <= 1.5 && Math.abs(b - p.hMm) <= 1.5) || null;
}

export function paperPixels360(widthMm, heightMm) {
  const a = Math.min(Number(widthMm) || 101.6, Number(heightMm) || 152.4);
  const b = Math.max(Number(widthMm) || 101.6, Number(heightMm) || 152.4);
  return { wPx: Math.max(1, Math.round((a / 25.4) * DPI)), hPx: Math.max(1, Math.round((b / 25.4) * DPI)) };
}

function u16be(v) {
  const b = Buffer.allocUnsafe(2);
  b.writeUInt16BE(v & 0xffff, 0);
  return b;
}

function i16be(v) {
  const b = Buffer.allocUnsafe(2);
  b.writeInt16BE(v, 0);
  return b;
}

function u32be(v) {
  const b = Buffer.allocUnsafe(4);
  b.writeUInt32BE(v >>> 0, 0);
  return b;
}

/**
 * PackBits RLE over whole pixels (bpp bytes each) matching EscprJob.kt#packBitsInto.
 * Returns a Buffer smaller than row, or null when RLE does not shrink the row.
 */
export function packBitsRow(row, bpp = 3) {
  const n = Math.floor(row.length / bpp);
  const limit = row.length;
  const dst = Buffer.allocUnsafe(limit);
  let pos = 0;

  const same = (a, b) => {
    const ia = a * bpp;
    const ib = b * bpp;
    for (let k = 0; k < bpp; k++) if (row[ia + k] !== row[ib + k]) return false;
    return true;
  };

  let i = 0;
  while (i < n) {
    let run = 1;
    while (i + run < n && run < 128 && same(i, i + run)) run++;
    if (run >= 2) {
      if (pos + 1 + bpp >= limit) return null;
      dst[pos++] = (0xff - run + 2) & 0xff;
      row.copy(dst, pos, i * bpp, i * bpp + bpp);
      pos += bpp;
      i += run;
    } else {
      let lit = 1;
      while (i + lit < n && lit < 127 && !(i + lit + 1 < n && same(i + lit, i + lit + 1))) lit++;
      const litBytes = lit * bpp;
      if (pos + 1 + litBytes >= limit) return null;
      dst[pos++] = (lit - 1) & 0xff;
      row.copy(dst, pos, i * bpp, i * bpp + litBytes);
      pos += litBytes;
      i += lit;
    }
  }
  return dst.subarray(0, pos);
}

function resolveMediaCode(mediaType, { isL8050, useBleed }) {
  const mt = String(mediaType || '').toLowerCase();
  if (mt.includes('plain') || mt.includes('stationery')) return EPSON_ESCPR_MEDIA.PLAIN;
  if (mt.includes('matte')) return EPSON_ESCPR_MEDIA.MATTE;
  if (mt.includes('semi') || mt === 'photosg') return EPSON_ESCPR_MEDIA.SEMI_GLOSS;
  if (mt.includes('premium') || mt === 'photopg') return EPSON_ESCPR_MEDIA.PREMIUM_GLOSSY;
  if (mt.includes('gloss') || mt.includes('photo')) return isL8050 ? EPSON_ESCPR_MEDIA.EPSON_GLOSSY : EPSON_ESCPR_MEDIA.PREMIUM_GLOSSY;
  if (isL8050) return EPSON_ESCPR_MEDIA.EPSON_GLOSSY;
  return useBleed ? EPSON_ESCPR_MEDIA.PREMIUM_GLOSSY : EPSON_ESCPR_MEDIA.PLAIN;
}

// Huffman length and code tables extracted from Epson libescpr2 RHV2Comp (.rodata).
const RHV2_LENG = [
  3, 3, 4, 4, 6, 6, 6, 6, 7, 7, 7, 7, 7, 7, 7, 7,
  9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9,
  11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11,
  11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11,
  13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13,
  13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13,
  13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13,
  13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13,
  7, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13,
  13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13,
  13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13,
  13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13,
  13, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11,
  11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11,
  11, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9,
  9, 7, 7, 7, 7, 7, 7, 7, 7, 6, 6, 6, 6, 4, 4, 3
];

const RHV2_CODE = [
  0x5, 0x4, 0xa, 0xe, 0x21, 0x29, 0x31, 0x39, 0x43, 0x4b, 0x53, 0x5b, 0x63, 0x6b, 0x73, 0x7b,
  0x107, 0x117, 0x127, 0x137, 0x147, 0x157, 0x167, 0x177, 0x187, 0x197, 0x1a7, 0x1b7, 0x1c7, 0x1d7, 0x1e7, 0x1f7,
  0x40f, 0x42f, 0x44f, 0x46f, 0x48f, 0x4af, 0x4cf, 0x4ef, 0x50f, 0x52f, 0x54f, 0x56f, 0x58f, 0x5af, 0x5cf, 0x5ef,
  0x60f, 0x62f, 0x64f, 0x66f, 0x68f, 0x6af, 0x6cf, 0x6ef, 0x70f, 0x72f, 0x74f, 0x76f, 0x78f, 0x7af, 0x7cf, 0x7ef,
  0x101f, 0x105f, 0x109f, 0x10df, 0x111f, 0x115f, 0x119f, 0x11df, 0x121f, 0x125f, 0x129f, 0x12df, 0x131f, 0x135f, 0x139f, 0x13df,
  0x141f, 0x145f, 0x149f, 0x14df, 0x151f, 0x155f, 0x159f, 0x15df, 0x161f, 0x165f, 0x169f, 0x16df, 0x171f, 0x175f, 0x179f, 0x17df,
  0x181f, 0x185f, 0x189f, 0x18df, 0x191f, 0x195f, 0x199f, 0x19df, 0x1a1f, 0x1a5f, 0x1a9f, 0x1adf, 0x1b1f, 0x1b5f, 0x1b9f, 0x1bdf,
  0x1c1f, 0x1c5f, 0x1c9f, 0x1cdf, 0x1d1f, 0x1d5f, 0x1d9f, 0x1ddf, 0x1e1f, 0x1e5f, 0x1e9f, 0x1edf, 0x1f1f, 0x1f5f, 0x1f9f, 0x1fdf,
  0x3f, 0x1f, 0x5f, 0x9f, 0xdf, 0x11f, 0x15f, 0x19f, 0x1df, 0x21f, 0x25f, 0x29f, 0x2df, 0x31f, 0x35f, 0x39f,
  0x3df, 0x41f, 0x45f, 0x49f, 0x4df, 0x51f, 0x55f, 0x59f, 0x5df, 0x61f, 0x65f, 0x69f, 0x6df, 0x71f, 0x75f, 0x79f,
  0x7df, 0x81f, 0x85f, 0x89f, 0x8df, 0x91f, 0x95f, 0x99f, 0x9df, 0xa1f, 0xa5f, 0xa9f, 0xadf, 0xb1f, 0xb5f, 0xb9f,
  0xbdf, 0xc1f, 0xc5f, 0xc9f, 0xcdf, 0xd1f, 0xd5f, 0xd9f, 0xddf, 0xe1f, 0xe5f, 0xe9f, 0xedf, 0xf1f, 0xf5f, 0xf9f,
  0xfdf, 0xf, 0x2f, 0x4f, 0x6f, 0x8f, 0xaf, 0xcf, 0xef, 0x10f, 0x12f, 0x14f, 0x16f, 0x18f, 0x1af, 0x1cf,
  0x1ef, 0x20f, 0x22f, 0x24f, 0x26f, 0x28f, 0x2af, 0x2cf, 0x2ef, 0x30f, 0x32f, 0x34f, 0x36f, 0x38f, 0x3af, 0x3cf,
  0x3ef, 0x7, 0x17, 0x27, 0x37, 0x47, 0x57, 0x67, 0x77, 0x87, 0x97, 0xa7, 0xb7, 0xc7, 0xd7, 0xe7,
  0xf7, 0x3, 0xb, 0x13, 0x1b, 0x23, 0x2b, 0x33, 0x3b, 0x1, 0x9, 0x11, 0x19, 0x2, 0x6, 0x0
];

/** Compresses one contiguous channel of length n using Epson ESC/P-R2 RHV2; returns a Buffer. */
export function rhv2CompressChannel(src, n = src.length) {
  const dst = Buffer.allocUnsafe(n + 16);
  let pos = 0;
  let bits = 0;
  let bitlen = 0;

  const emitBits = (v, blen) => {
    bits |= (v << bitlen);
    bitlen += blen;
    while (bitlen > 7) {
      if (pos >= n) return false;
      dst[pos++] = bits & 0xff;
      bits >>>= 8;
      bitlen -= 8;
    }
    return true;
  };

  const emitRunVal = (rIn) => {
    let r10d = rIn;
    while (r10d > 0xfe) {
      if (!emitBits(0x1fdf, 13)) return false;
      r10d -= 0xff;
    }
    if (r10d === 0) return emitBits(0x3f, 7);
    const idx = (r10d & 1) !== 0 ? ((r10d >>> 1) & 0x7f) : ((-(r10d >>> 1)) & 0xff);
    return emitBits(RHV2_CODE[idx], RHV2_LENG[idx]);
  };

  let ebp = 2;
  let r14 = 0xff;
  let r15 = 0x00;
  let prevR34 = 1;
  let curR3c = 1;
  let i = 0;
  let overflow = false;

  outer: while (i < n) {
    const r10 = src[i] & 0xff;
    if (r10 === r14) {
      let j = i + 1;
      while (j < n && (src[j] & 0xff) === r14) j++;
      const run = j - i;
      if (!emitBits(ebp === 2 ? 3 : 7, ebp === 2 ? 3 : 4)) { overflow = true; break; }
      if (curR3c === run) prevR34 = run;
      curR3c = run;
      const r10d = j === n ? 0 : run;
      i = j;
      if (!emitRunVal(r10d)) { overflow = true; break; }
      continue;
    } else if (r10 === r15) {
      const dil = (r15 < r14 ? -(r14 + r15) : (r15 - r14)) & 0xff;
      if (dil > 7) {
        let j = i + 1;
        while (j < n && (src[j] & 0xff) === r15) j++;
        const run = j - i;
        if (!emitBits(ebp === 2 ? 1 : 0x0f, ebp === 2 ? 2 : 5)) { overflow = true; break; }
        ebp = 2;
        const tmp = r14; r14 = r15; r15 = tmp;
        if (curR3c === run) prevR34 = run;
        curR3c = run;
        const r10d = j === n ? 0 : run;
        i = j;
        if (!emitRunVal(r10d)) { overflow = true; break; }
        continue;
      }
    }

    const nextSame = i + 1 < n && (src[i + 1] & 0xff) === r10;
    if (nextSame || i + 1 === n) {
      const diff = i > 0 ? ((r10 - (src[i - 1] & 0xff)) & 0xff) : r10;
      let j, r6c;
      if (i + 1 === n) {
        j = n; r6c = 0;
      } else {
        let k = i + 1;
        while (k < n && (src[k] & 0xff) === r10) k++;
        // A new colour is one pixel plus a run: Epson's encoder writes the pixels AFTER the first one. Writing the full
        // count made the printer draw one pixel too many at every new colour, which smeared text sideways (2026-12-21).
        j = k; r6c = k - i - 1;
      }
      if (ebp === 4 && prevR34 === r6c) {
        if (!emitBits(0, 1) || !emitBits(RHV2_CODE[diff], RHV2_LENG[diff])) { overflow = true; break; }
        r15 = r14; r14 = r10; ebp = 4; curR3c = r6c; i = j;
        continue;
      } else {
        if (!emitBits(ebp === 2 ? 7 : 1, ebp === 2 ? 4 : 2)) { overflow = true; break; }
        if (!emitBits(RHV2_CODE[diff], RHV2_LENG[diff])) { overflow = true; break; }
        if (r6c !== 0) {
          if (curR3c === r6c) prevR34 = r6c;
          r15 = r14; r14 = r10; ebp = 4;
          const r10d = j === n ? 0 : r6c;
          curR3c = r6c; i = j;
          if (!emitRunVal(r10d)) { overflow = true; break; }
          continue;
        } else {
          r15 = r14; r14 = r10; ebp = 4; curR3c = 0; i = n;
          continue;
        }
      }
    }

    if (ebp === 2) {
      if (!emitBits(0x0f, 5)) { overflow = true; break outer; }
    } else if (ebp === 3) {
      bitlen += 1;
      if (bitlen > 7) {
        if (pos >= n) { overflow = true; break outer; }
        dst[pos++] = bits & 0xff;
        bits >>>= 8; bitlen -= 8;
      }
    } else {
      if (!emitBits(0x1f, 6)) { overflow = true; break outer; }
    }

    while (true) {
      const v = src[i] & 0xff;
      if (r14 === v) r14 = r15;
      const diff = i > 0 ? ((v - (src[i - 1] & 0xff)) & 0xff) : v;
      if (!emitBits(RHV2_CODE[diff], RHV2_LENG[diff])) { overflow = true; break outer; }
      i++;
      if (i === n) break;
      if ((src[i] & 0xff) === v && i + 1 < n && (src[i + 1] & 0xff) === v) {
        if (!emitBits(0x7f, 7)) { overflow = true; break outer; }
        r15 = r14; r14 = v;
        let j = i + 1;
        while (j < n && (src[j] & 0xff) === v) j++;
        const run = j - i;
        ebp = 3;
        if (curR3c === run) prevR34 = run;
        curR3c = run;
        const r10d = j === n ? 0 : run;
        i = j;
        if (!emitRunVal(r10d)) { overflow = true; break outer; }
        break;
      }
      r15 = r14; r14 = v;
    }
  }

  if (!overflow && bitlen > 0) {
    if (pos >= n) overflow = true;
    else dst[pos++] = bits & 0xff;
  }
  if (overflow || pos > n) {
    dst[0] = 0x7f;
    Buffer.from(src.buffer, src.byteOffset, n).copy(dst, 1, 0, n);
    return dst.subarray(0, n + 1);
  }
  return dst.subarray(0, pos);
}

/**
 * Resolves sheet and printable area geometry at 360 or 720 dpi for a direct USB ESC/P-R job.
 */
export function escprGeometry(widthMm, heightMm, { borderless = true, isL8050 = false, mediaType = '', dpi = 360 } = {}) {
  const shortMm = Math.min(Number(widthMm) || 101.6, Number(heightMm) || 152.4);
  const longMm = Math.max(Number(widthMm) || 101.6, Number(heightMm) || 152.4);
  const plainRequested = /plain|stationery/i.test(String(mediaType || ''));
  const is4x6 = Math.abs(shortMm - 101.6) <= 1.5 && Math.abs(longMm - 152.4) <= 1.5;
  const useDpi = (dpi >= 720 && isL8050 && is4x6) ? 720 : 360;
  const scale = useDpi / 360;
  const ep = borderless && !plainRequested ? epsonBorderlessPaper(shortMm, longMm) : null;

  if (ep && isL8050 && is4x6) {
    return {
      paperW: 1440 * scale,
      paperH: 2160 * scale,
      areaW: 1516 * scale,
      areaH: 2200 * scale,
      blLeft: 38 * scale,
      blTop: 11 * scale,
      marginLeft: -38 * scale,
      marginTop: -11 * scale,
      useBleed: true,
      dpi: useDpi,
      paper: ep
    };
  }
  if (ep) {
    return {
      paperW: ep.wPx * scale,
      paperH: ep.hPx * scale,
      areaW: (ep.wPx + BL_EXTRA_W) * scale,
      areaH: (ep.hPx + BL_EXTRA_H) * scale,
      blLeft: BL_LEFT * scale,
      blTop: BL_TOP * scale,
      marginLeft: -BL_LEFT * scale,
      marginTop: -BL_TOP * scale,
      useBleed: true,
      dpi: useDpi,
      paper: ep
    };
  }
  const px = paperPixels360(shortMm, longMm);
  const paperW = px.wPx * scale;
  const paperH = px.hPx * scale;
  const b = BORDER_3MM * scale;
  const areaW = Math.max(1, paperW - 2 * b);
  const areaH = Math.max(1, paperH - 2 * b);
  return {
    paperW,
    paperH,
    areaW,
    areaH,
    blLeft: 0,
    blTop: 0,
    marginLeft: b,
    marginTop: b,
    useBleed: false,
    dpi: useDpi,
    paper: null
  };
}

/**
 * Encodes a 32-bit BGRA bitmap (Electron nativeImage.toBitmap() layout) into a complete ESC/P-R print job Buffer.
 */
export function encodeEscprJob({
  bgra,
  width,
  height,
  stride = width * 4,
  widthMm = 101.6,
  heightMm = 152.4,
  borderless = true,
  mediaType = '',
  quality = '',
  mono = false,
  isL8050 = false,
  rhv2 = isL8050,
  turn = false,
  now = new Date()
}) {
  const qLower = String(quality || '').toLowerCase();
  const wantDpi = (isL8050 && qLower === 'high720') ? 720 : 360;
  const geo = escprGeometry(widthMm, heightMm, { borderless, isL8050, mediaType, dpi: wantDpi });
  const { paperW, paperH, areaW, areaH, blLeft, blTop, marginLeft, marginTop, useBleed } = geo;
  const useRhv2 = !!rhv2;
  const dstW = useBleed ? paperW : areaW;
  const dstH = useBleed ? paperH : areaH;
  const l = useBleed ? Math.max(0, Math.min(blLeft, areaW - paperW)) : 0;
  const t = useBleed ? Math.max(0, Math.min(blTop, areaH - paperH)) : 0;

  const media = resolveMediaCode(mediaType, { isL8050, useBleed });
  // 0 draft, 1 normal, 2 high. Best / High is the app's default, so every Epson over USB (L3210 and L805 too, not only the L8050) prints at High
  // unless Normal or Draft is picked; before, anything but the L8050 fell to Normal and looked "standard" next to the driver's Matte High.
  const qualityCode = qLower === 'draft' ? 0x00 : (qLower === 'normal' || qLower === 'standard' ? 0x01 : 0x02);

  const chunks = [];
  // ── Job start header ──
  chunks.push(
    Buffer.from([0x00, 0x00, 0x00, 0x1b, 0x01]),
    Buffer.from('@EJL 1284.4\n@EJL     \n', 'latin1'),
    Buffer.from([0x1b, 0x40]),
    Buffer.from([0x1b, 0x28, 0x52, 0x08, 0x00, 0x00]),
    Buffer.from('REMOTE1', 'latin1'),
    Buffer.from([0x54, 0x49, 0x08, 0x00, 0x00]),
    u16be(now.getFullYear()),
    Buffer.from([now.getMonth() + 1, now.getDate(), now.getHours(), now.getMinutes(), now.getSeconds()]),
    Buffer.from([0x4a, 0x53, 0x04, 0x00, 0x00, 0x00, 0x00, 0x00]), // JS
    Buffer.from([0x4a, 0x48, 0x0e, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]),
    Buffer.from('ESCPRLib', 'latin1'), // JH
    Buffer.from([0x48, 0x44, 0x03, 0x00, 0x00, 0x03, 0x04]), // HD
    Buffer.from([0x50, 0x50, 0x03, 0x00, 0x00, 0x01, 0xff]), // PP
    Buffer.from([0x1b, 0x00, 0x00, 0x00]), // exit REMOTE1
    Buffer.from([0x1b, 0x28, 0x52, 0x06, 0x00, 0x00]),
    Buffer.from('ESCPR', 'latin1'),
    // setq: byte 6 is colorPlane (0x00 = 24-bit RGB dsnd, 0x03 = ESC/P-R2 RHV2 16-row bsnd bands)
    Buffer.from([0x1b, 0x71, 0x09, 0x00, 0x00, 0x00]),
    Buffer.from('setq', 'latin1'),
    Buffer.from([media, qualityCode, (!useRhv2 && mono) ? 1 : 0, 0, 0, 0, useRhv2 ? 0x03 : 0x00, 0x00, 0x00])
  );

  if (useRhv2) {
    // ESC/P-R2 (libescpr2 clsPrvCmdSeti): seti[0]=0x01 is always sent for RHV2 jobs.
    chunks.push(
      Buffer.from([0x1b, 0x71, 0x0a, 0x00, 0x00, 0x00]),
      Buffer.from('seti', 'latin1'),
      Buffer.from([0x01, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
      Buffer.from([0x1b, 0x75, 0x02, 0x00, 0x00, 0x00]),
      Buffer.from('chku', 'latin1'),
      Buffer.from([0x01, useBleed ? 0x01 : 0x00])
    );
  } else if (useBleed) {
    // Standard epson-inkjet-printer-escpr borderless handshake (required on L805 for edge-to-edge output).
    chunks.push(
      Buffer.from([0x1b, 0x71, 0x0a, 0x00, 0x00, 0x00]),
      Buffer.from('seti', 'latin1'),
      Buffer.alloc(10),
      Buffer.from([0x1b, 0x75, 0x02, 0x00, 0x00, 0x00]),
      Buffer.from('chku', 'latin1'),
      Buffer.from([0x01, 0x01])
    );
  }

  // setj: 360 dpi (resByte = 0x00) or 720 dpi (resByte = 0x01), bidirectional
  const resByte = geo.dpi >= 720 ? 0x01 : 0x00;
  chunks.push(
    Buffer.from([0x1b, 0x6a, 0x16, 0x00, 0x00, 0x00]),
    Buffer.from('setj', 'latin1'),
    u32be(paperW),
    u32be(paperH),
    i16be(marginTop),
    i16be(marginLeft),
    u32be(areaW),
    u32be(areaH),
    Buffer.from([resByte, 0x00]),
    Buffer.from([0x1b, 0x70, 0x00, 0x00, 0x00, 0x00]),
    Buffer.from('sttp', 'latin1'),
    Buffer.from([0x1b, 0x70, 0x01, 0x00, 0x00, 0x00]),
    Buffer.from('setn', 'latin1'),
    Buffer.from([useRhv2 ? 0x00 : 0x01])
  );

  // ── Scanlines / bands with seamless edge-pixel bleed ──
  const samplePixel = (ay, ax) => {
    const dy = ay < t ? 0 : ay >= t + dstH ? dstH - 1 : ay - t;
    const dx = ax < l ? 0 : ax >= l + dstW ? dstW - 1 : ax - l;
    const sx = turn ? dy : dx;
    const sy = turn ? height - 1 - dx : dy;
    let r = 255, g = 255, b = 255;
    if (sx >= 0 && sx < width && sy >= 0 && sy < height) {
      const p = sy * stride + sx * 4;
      const a = bgra[p + 3];
      b = bgra[p];
      g = bgra[p + 1];
      r = bgra[p + 2];
      if (a !== 255) {
        const w = 255 - a;
        b = b + w > 255 ? 255 : b + w;
        g = g + w > 255 ? 255 : g + w;
        r = r + w > 255 ? 255 : r + w;
      }
    }
    if (mono) {
      const lum = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
      r = lum; g = lum; b = lum;
    }
    return [r, g, b];
  };

  if (useRhv2) {
    const alignedW = (areaW + 7) & ~7;
    const bandR = Buffer.alloc(alignedW * 16, 0xff);
    const bandG = Buffer.alloc(alignedW * 16, 0xff);
    const bandB = Buffer.alloc(alignedW * 16, 0xff);
    const bandX = Buffer.alloc(alignedW * 16, 0x00);
    const zeroPad = Buffer.alloc(8);

    for (let bandY0 = 0; bandY0 < areaH; bandY0 += 16) {
      const bandRow = Math.min(16, areaH - bandY0);
      let bandWhite = true;
      for (let br = 0; br < bandRow; br++) {
        const ay = bandY0 + br;
        const rowOff = br * alignedW;
        for (let ax = 0; ax < areaW; ax++) {
          const [r, g, b] = samplePixel(ay, ax);
          bandR[rowOff + ax] = r;
          bandG[rowOff + ax] = g;
          bandB[rowOff + ax] = b;
          if (r !== 0xff || g !== 0xff || b !== 0xff) bandWhite = false;
        }
        for (let ax = areaW; ax < alignedW; ax++) {
          bandR[rowOff + ax] = 0xff;
          bandG[rowOff + ax] = 0xff;
          bandB[rowOff + ax] = 0xff;
        }
      }
      if (bandWhite) continue;
      const n = alignedW * bandRow;
      const cR = Buffer.from(rhv2CompressChannel(bandR, n));
      const cG = Buffer.from(rhv2CompressChannel(bandG, n));
      const cB = Buffer.from(rhv2CompressChannel(bandB, n));
      const cX = Buffer.from(rhv2CompressChannel(bandX, n));
      const pR = (cR.length + 7) & ~7;
      const pG = (cG.length + 7) & ~7;
      const pB = (cB.length + 7) & ~7;
      const pX = (cX.length + 7) & ~7;
      const totalLen = 18 + 16 + pR + pG + pB + pX;
      const hdr = Buffer.alloc(44);
      hdr[0] = 0x1b;
      hdr[1] = 0x64;
      hdr.writeUInt32LE(totalLen, 2);
      hdr.write('bsnd', 6, 'latin1');
      hdr[10] = bandRow;
      hdr.writeUInt16BE(areaW, 11);
      hdr.writeUInt32BE(bandY0, 13);
      hdr[17] = 0x01;
      hdr.writeUInt32BE(cR.length, 28);
      hdr.writeUInt32BE(cG.length, 32);
      hdr.writeUInt32BE(cB.length, 36);
      hdr.writeUInt32BE(cX.length, 40);
      chunks.push(hdr);
      chunks.push(cR); if (pR > cR.length) chunks.push(zeroPad.subarray(0, pR - cR.length));
      chunks.push(cG); if (pG > cG.length) chunks.push(zeroPad.subarray(0, pG - cG.length));
      chunks.push(cB); if (pB > cB.length) chunks.push(zeroPad.subarray(0, pB - cB.length));
      chunks.push(cX); if (pX > cX.length) chunks.push(zeroPad.subarray(0, pX - cX.length));
    }
  } else {
    const row = Buffer.allocUnsafe(areaW * 3);
    for (let ay = 0; ay < areaH; ay++) {
      let white = true;
      for (let ax = 0; ax < areaW; ax++) {
        const [r, g, b] = samplePixel(ay, ax);
        const o = ax * 3;
        row[o] = r;
        row[o + 1] = g;
        row[o + 2] = b;
        if (r !== 0xff || g !== 0xff || b !== 0xff) white = false;
      }
      if (white) continue;
      const rle = packBitsRow(row, 3);
      const useRle = rle !== null && rle.length < row.length;
      const data = useRle ? Buffer.from(rle) : Buffer.from(row);
      const len = 7 + data.length;
      const dsndHdr = Buffer.allocUnsafe(17);
      dsndHdr[0] = 0x1b;
      dsndHdr[1] = 0x64;
      dsndHdr.writeUInt32LE(len, 2);
      dsndHdr.write('dsnd', 6, 'latin1');
      dsndHdr.writeUInt16BE(0, 10);
      dsndHdr.writeUInt16BE(ay, 12);
      dsndHdr[14] = useRle ? 1 : 0;
      dsndHdr.writeUInt16BE(data.length, 15);
      chunks.push(dsndHdr, data);
    }
  }

  // ── Page end & job end ──
  chunks.push(
    Buffer.from([0x1b, 0x70, 0x01, 0x00, 0x00, 0x00]),
    Buffer.from('endp', 'latin1'),
    Buffer.from([0x00]),
    Buffer.from([0x1b, 0x6a, 0x00, 0x00, 0x00, 0x00]),
    Buffer.from('endj', 'latin1'),
    Buffer.from([0x1b, 0x40]),
    Buffer.from([0x1b, 0x28, 0x52, 0x08, 0x00, 0x00]),
    Buffer.from('REMOTE1', 'latin1'),
    Buffer.from([0x4a, 0x45, 0x01, 0x00, 0x00]), // JE
    Buffer.from([0x1b, 0x00, 0x00, 0x00])
  );

  return { data: Buffer.concat(chunks), geo, media, qualityCode, rhv2: useRhv2 };
}

/**
 * Wraps Electron's nativeImage: (imageBuf, opts) -> { data: Buffer, geo, media, qualityCode }.
 */
export function makeEscprJobBuilder(nativeImage) {
  return (imageBuf, { widthMm = 101.6, heightMm = 152.4, borderless = true, mediaType = '', quality = '', mono = false, isL8050 = false, rhv2 = isL8050 } = {}) => {
    const im = nativeImage.createFromBuffer(Buffer.from(imageBuf));
    if (im.isEmpty()) throw new Error('Couldn’t read the picture to print.');
    const wantDpi = (isL8050 && String(quality || '').toLowerCase() === 'high720') ? 720 : 360;
    const geo = escprGeometry(widthMm, heightMm, { borderless, isL8050, mediaType, dpi: wantDpi });
    const dstW = geo.useBleed ? geo.paperW : geo.areaW;
    const dstH = geo.useBleed ? geo.paperH : geo.areaH;
    const src = im.getSize();
    const turn = (src.width > src.height) !== (dstW > dstH);
    const targetW = turn ? dstH : dstW;
    const targetH = turn ? dstW : dstH;
    const resized = (src.width === targetW && src.height === targetH)
      ? im
      : im.resize({ width: targetW, height: targetH, quality: 'best' });
    const sz = resized.getSize();
    const bgra = resized.toBitmap();
    const stride = Math.floor(bgra.length / sz.height);
    if (stride < sz.width * 4) throw new Error('Couldn’t prepare the picture for the Epson USB printer.');
    return encodeEscprJob({
      bgra,
      width: sz.width,
      height: sz.height,
      stride,
      widthMm,
      heightMm,
      borderless,
      mediaType,
      quality,
      mono,
      isL8050,
      rhv2,
      turn
    });
  };
}
