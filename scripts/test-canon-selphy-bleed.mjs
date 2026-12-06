// Run: node scripts/test-canon-selphy-bleed.mjs
// Verifies Canon SELPHY borderless overscan compensation across:
//   1) protected/src/printer/canon-selphy.js (Android & iPad Wi-Fi / USB-IPP bleed pad + 2-up 4R strip centering)
//   2) protected/booth.html wiring alongside _epsonL8050 inside wifiPhotoJob / ippRun
//   3) desktop/lib/selphyusb.mjs (direct USB Neo + direct IPP makeSelphyBleedJpeg edge-clamped bleed & idempotency)
//   4) desktop/lib/netprinters.mjs live mock Canon CP1500 IPP server (pads when borderless, skips when borderless=false or non-SELPHY)
//   5) android CanonSelphyJob.kt & NetPrintBridge.kt native bleed compensation hooks
import assert from 'node:assert/strict';
import http from 'node:http';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  SPEC_P, SPEC_L, SPEC_C,
  selphySpecFor, matchSelphySpec, encodeSelphyJob, makeSelphyJobBuilder, makeSelphyBleedJpeg
} from '../desktop/lib/selphyusb.mjs';
import { ippPrintDirect } from '../desktop/lib/netprinters.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const rd = (rel) => readFileSync(join(ROOT, rel), 'utf8');

let pass = 0, fail = 0;
async function check(name, fn) {
  try { await fn(); pass++; console.log('PASS:', name); }
  catch (e) { fail++; console.error('FAIL:', name, '\n ', e.stack || e.message); }
}

// Minimal recording canvas mock for VM testing of protected/src/printer/canon-selphy.js
function mkCanvas(w = 0, h = 0) {
  const ops = [];
  const ctx = {
    fillStyle: '',
    imageSmoothingEnabled: true,
    imageSmoothingQuality: 'low',
    fillRect(...a) { ops.push({ op: 'fillRect', a, fillStyle: ctx.fillStyle }); },
    drawImage(...a) { ops.push({ op: 'drawImage', a, smooth: ctx.imageSmoothingEnabled, q: ctx.imageSmoothingQuality }); }
  };
  return { width: w, height: h, ops, getContext: () => ctx };
}

function loadCanonSelphy() {
  const src = rd('protected/src/printer/canon-selphy.js');
  const g = {};
  vm.runInNewContext(src, { window: g, globalThis: g, document: { createElement: () => mkCanvas() } });
  return g._canonSelphy;
}

await check('canon-selphy.js: Postcard (4R & 100x148), L-size, Card layouts & exact 2-up center alignment', () => {
  const S = loadCanonSelphy();
  assert.ok(S && typeof S.bleedPage === 'function');

  // 4R (4x6 in) portrait -> 1248 x 1872 full-bleed with centered 1180 x 1748 physical card box
  const g4r = { ...S.layout(1200, 1800, { w: 101.6, h: 152.4 }) };
  assert.deepEqual(g4r, { key: 'postcard', pageW: 1248, pageH: 1872, paperW: 1180, paperH: 1748, left: 34, right: 34, top: 62, bottom: 62 });
  assert.equal(g4r.left + g4r.paperW + g4r.right, g4r.pageW, 'horizontal pixels sum to full bleed width');
  assert.equal(g4r.top + g4r.paperH + g4r.bottom, g4r.pageH, 'vertical pixels sum to full bleed height');
  assert.equal(g4r.left + g4r.paperW / 2, g4r.pageW / 2, 'center cut seam lands on exact physical center x=624');

  // Selphy postcard (100x148 mm) portrait -> identical physical card placement
  const gPc = { ...S.layout(1181, 1748, { w: 100, h: 148 }) };
  assert.deepEqual(gPc, g4r);

  // Landscape orientation swaps page & pad axes cleanly
  const gLand = { ...S.layout(1800, 1200, { w: 101.6, h: 152.4 }) };
  assert.deepEqual(gLand, { key: 'postcard', pageW: 1872, pageH: 1248, paperW: 1748, paperH: 1180, left: 62, right: 62, top: 34, bottom: 34 });

  // L-size & Card
  const gL = S.layout(1051, 1406, { w: 89, h: 119 });
  assert.equal(gL.pageW, 1152); assert.equal(gL.pageH, 1472);
  assert.equal(gL.left + gL.paperW + gL.right, 1152);
  assert.equal(gL.top + gL.paperH + gL.bottom, 1472);

  const gC = S.layout(638, 1016, { w: 54, h: 86 });
  assert.equal(gC.pageW, 668); assert.equal(gC.pageH, 1088);
  assert.equal(gC.left + gC.paperW + gC.right, 668);
  assert.equal(gC.top + gC.paperH + gC.bottom, 1088);

  // Non-SELPHY paper (A4, 8x10) returns null
  assert.equal(S.layout(2480, 3508, { w: 210, h: 297 }), null);
});

await check('canon-selphy.js: applies() scope, bleedPage() edge-clamped draw ops, and idempotency', () => {
  const S = loadCanonSelphy();
  const cv = mkCanvas(1200, 1800);
  const paper4r = { w: 101.6, h: 152.4 };

  // Applies to Wi-Fi / USB-IPP SELPHY (including CP1500 HTTP with or without explicit wo.borderless)
  assert.equal(S.applies({ name: 'Canon SELPHY CP1500 HTTP', ipp: true }, paper4r, { borderless: true }, cv), true);
  assert.equal(S.applies({ name: 'Canon SELPHY CP1300', ipp: true }, { w: 100, h: 148 }, { borderless: false }, cv), true);
  assert.equal(S.applies({ name: 'Canon CP1500', ipp: true }, paper4r, {}, cv), true);

  // Excluded: direct USB Neo (CanonSelphyJob.kt pads natively), dialog, non-SELPHY, receipts, A4
  assert.equal(S.applies({ name: 'Canon SELPHY CP1500 (USB)', selphy: true }, paper4r, { borderless: true }, cv), false);
  assert.equal(S.applies({ name: 'AirPrint (Canon SELPHY CP1500)', dialog: true }, paper4r, { borderless: true }, cv), false);
  assert.equal(S.applies({ name: 'EPSON L8050 Series', ipp: true }, paper4r, { borderless: true }, cv), false);
  assert.equal(S.applies({ name: 'Canon SELPHY CP1500 HTTP', ipp: true }, { w: 72, h: 200, receipt: true }, {}, cv), false);
  assert.equal(S.applies({ name: 'Canon SELPHY CP1500 HTTP', ipp: true }, { w: 210, h: 297 }, {}, cv), false);

  const page = S.bleedPage(cv, paper4r, () => mkCanvas());
  assert.equal(page.width, 1248);
  assert.equal(page.height, 1872);
  assert.equal(page._pbDpi, 300);
  assert.equal(page._pbSelphyBleedDone, true);

  const draws = page.ops.filter((o) => o.op === 'drawImage');
  assert.equal(draws.length, 9, '4 edge strips + 4 corners + 1 main sheet draw');
  const main = draws[8];
  assert.equal(main.smooth, true, 'main sheet draw uses smooth resampling');
  assert.equal(main.q, 'high');
  assert.deepEqual(main.a.slice(1), [0, 0, 1200, 1800, 34, 62, 1180, 1748]);
  for (let i = 0; i < 8; i++) assert.equal(draws[i].smooth, false, 'edge/corner bleed draw #' + i + ' uses crisp edge clamping');

  // Idempotent: calling bleedPage or applies again on padded output never double-pads
  assert.equal(S.applies({ name: 'Canon SELPHY CP1500 HTTP', ipp: true }, paper4r, {}, page), false);
  assert.equal(S.bleedPage(page, paper4r, () => mkCanvas()), page);
  const alreadyFull = mkCanvas(1248, 1872);
  assert.equal(S.bleedPage(alreadyFull, paper4r, () => mkCanvas()), alreadyFull);
});

await check('protected/booth.html: pastes canon-selphy.js and wires selphyPage into wifiPhotoJob ippRun', () => {
  const html = rd('protected/booth.html');
  assert.ok(html.includes('G._canonSelphy = {'), 'canon-selphy.js pasted into protected/booth.html');
  assert.ok(/window\._canonSelphy && window\._canonSelphy\.applies\(p, paper, wo, cv\) \? window\._canonSelphy\.bleedPage\(cv, paper\) : cv/.test(html), 'ippRun calls _canonSelphy.bleedPage');
});

await check('canon-selphy.js: appliesAirPrint() pads a saved SELPHY AirPrint page only, never twice', () => {
  const S = loadCanonSelphy();
  const cv = mkCanvas(1200, 1800);
  const paper4r = { w: 101.6, h: 152.4 };
  assert.equal(typeof S.appliesAirPrint, 'function');
  // The iPad AirPrint printer is a name, not a Wi-Fi record: a SELPHY name on a photo paper is padded.
  assert.equal(S.appliesAirPrint('Canon SELPHY CP1500 (AirPrint)', paper4r, cv), true);
  assert.equal(S.appliesAirPrint('Canon SELPHY CP1500 (AirPrint)', { w: 100, h: 148 }, cv), true);
  assert.equal(S.appliesAirPrint('CP1500', paper4r, cv), true);
  // Not a SELPHY, no name (print sheet opens each time), a receipt roll, A4, or a page already padded.
  assert.equal(S.appliesAirPrint('EPSON L8050 Series', paper4r, cv), false);
  assert.equal(S.appliesAirPrint('', paper4r, cv), false);
  assert.equal(S.appliesAirPrint('Canon SELPHY CP1500', { w: 72, h: 200, receipt: true }, cv), false);
  assert.equal(S.appliesAirPrint('Canon SELPHY CP1500', { w: 210, h: 297 }, cv), false);
  const page = S.bleedPage(cv, paper4r, () => mkCanvas());
  assert.equal(S.appliesAirPrint('Canon SELPHY CP1500', paper4r, page), false, 'an already padded page is left alone');
  // The Wi-Fi rule is unchanged: a dialog printer is still excluded from applies().
  assert.equal(S.applies({ name: 'Canon SELPHY CP1500', dialog: true }, paper4r, {}, cv), false);
});

await check('protected/booth.html: iPad AirPrint pages and the Edge test go through the SELPHY pad', () => {
  const html = rd('protected/booth.html');
  assert.ok(html.includes('function pbAirPrintSelphyName()'), 'saved AirPrint printer name lookup present');
  assert.ok(/function pbEncodePrintDataUrls\(all, mime, quality, paper\)/.test(html), 'encoder takes the paper');
  assert.ok(/_canonSelphy\.appliesAirPrint\(selphy, paper, cv\)\) \{ pg = window\._canonSelphy\.bleedPage\(cv, paper\)/.test(html), 'encoder pads a SELPHY AirPrint page');
  // Every photo print that can open AirPrint hands its paper to the encoder.
  assert.ok(html.includes("pbEncodePrintDataUrls(all, 'image/jpeg', 0.92, paper)"), 'dialog / queued / desk photo paths pass the paper');
  assert.ok(html.includes("pbEncodePrintDataUrls(all, 'image/jpeg', 0.92, P)"), 'Studio path passes its paper');
  assert.ok(html.includes("pbEncodePrintDataUrls([edgeTestSheet(paper, 'AirPrint')], 'image/jpeg', 0.92, paper)"), 'Edge test can be printed through AirPrint');
});

await check('desktop/lib/selphyusb.mjs: USB Neo builder & IPP makeSelphyBleedJpeg center artwork inside physical card box with edge-clamped bleed', () => {
  // Fake nativeImage that preserves distinct edge vs interior colors
  let lastBitmapOut = null;
  const fakeNative = {
    createFromBuffer(buf) {
      const s = JSON.parse(buf.toString('utf8'));
      const mk = (w, h) => ({
        isEmpty: () => !!s.empty,
        getSize: () => ({ width: w, height: h }),
        resize({ width, height }) { return mk(width, height); },
        toBitmap() {
          // BGRA: outer 1px border = black (0,0,0,255), interior = white (255,255,255,255), center seam x=w/2 = blue (255,0,0,255)
          const b = Buffer.alloc(w * h * 4, 255);
          for (let y = 0; y < h; y++) {
            for (let x = 0; x < w; x++) {
              const p = (y * w + x) * 4;
              if (x === 0 || x === w - 1 || y === 0 || y === h - 1) {
                b[p] = 0; b[p + 1] = 0; b[p + 2] = 0; b[p + 3] = 255;
              } else if (x === Math.floor(w / 2)) {
                b[p] = 255; b[p + 1] = 0; b[p + 2] = 0; b[p + 3] = 255; // blue center seam
              }
            }
          }
          return b;
        }
      });
      return mk(s.w, s.h);
    },
    createFromBitmap(buf, { width, height }) {
      lastBitmapOut = { buf, width, height };
      return {
        toJPEG(q) { return Buffer.from(JSON.stringify({ width, height, q, len: buf.length })); }
      };
    }
  };

  // 1. Direct USB Neo builder (1200x1800 portrait 4R -> 1180x1748 centered in 1248x1872)
  const buildJob = makeSelphyJobBuilder(fakeNative);
  const res = buildJob(Buffer.from(JSON.stringify({ w: 1200, h: 1800 })), 101.6, 152.4);
  assert.equal(res.spec, SPEC_P);
  const yAt = (x, y) => res.data[32 + y * 1248 + x];
  const cbAt = (x, y) => res.data[32 + 1248 * 1872 + y * 1248 + x];
  // Outer bleed pixels (0..33 left, 1214..1247 right, 0..61 top, 1810..1871 bottom) inherit black border (Y=0)
  assert.equal(yAt(0, 936), 0, 'left bleed edge-clamped black');
  assert.equal(yAt(33, 936), 0, 'left bleed adjacent to paper edge black');
  assert.equal(yAt(34, 936), 0, 'paper left edge (x=34) black border');
  assert.equal(yAt(35, 936), 255, 'interior starts at x=35 (white)');
  assert.equal(yAt(1212, 936), 255, 'interior ends at x=1212 (white)');
  assert.equal(yAt(1213, 936), 0, 'paper right edge (x=1213) black border');
  assert.equal(yAt(1214, 936), 0, 'right bleed adjacent to paper edge black');
  assert.equal(yAt(1247, 936), 0, 'right bleed edge-clamped black');
  assert.equal(yAt(624, 0), 0, 'top bleed edge-clamped black');
  assert.equal(yAt(624, 61), 0, 'top bleed adjacent to paper edge black');
  assert.equal(yAt(624, 1810), 0, 'bottom bleed adjacent to paper edge black');
  assert.equal(yAt(624, 1871), 0, 'bottom bleed edge-clamped black');
  // Center seam (x = 34 + 590 = 624 = exact center of 1248) has blue marker (Cb = 255)
  assert.equal(cbAt(624, 936), 255, '2-up center seam lands at exact x=624');

  // 2. Direct IPP makeSelphyBleedJpeg
  const padJpeg = makeSelphyBleedJpeg(fakeNative, 95);
  const out = JSON.parse(padJpeg(Buffer.from(JSON.stringify({ w: 1200, h: 1800 })), 101.6, 152.4).toString('utf8'));
  assert.equal(out.width, 1248);
  assert.equal(out.height, 1872);
  assert.equal(out.q, 95);
  // Verify pixel placement in emitted BGRA buffer
  const px = (x, y) => {
    const p = (y * 1248 + x) * 4;
    return [lastBitmapOut.buf[p], lastBitmapOut.buf[p + 1], lastBitmapOut.buf[p + 2], lastBitmapOut.buf[p + 3]];
  };
  assert.deepEqual(px(0, 936), [0, 0, 0, 255], 'IPP left bleed black');
  assert.deepEqual(px(35, 936), [255, 255, 255, 255], 'IPP interior white at x=35');
  assert.deepEqual(px(624, 936), [255, 0, 0, 255], 'IPP center seam blue at x=624');
  assert.deepEqual(px(1247, 936), [0, 0, 0, 255], 'IPP right bleed black');

  // Already-padded 1248x1872 skips re-padding (returns null)
  assert.equal(padJpeg(Buffer.from(JSON.stringify({ w: 1248, h: 1872 })), 101.6, 152.4), null);
  // Non-SELPHY size (A4) skips padding
  assert.equal(matchSelphySpec(210, 297), null);
  assert.equal(padJpeg(Buffer.from(JSON.stringify({ w: 2480, h: 3508 })), 210, 297), null);
  // Regression guard: "Index card 4×6" and Unicode × names map to Postcard (SPEC_P), never Card (SPEC_C)
  assert.equal(selphySpecFor(101.6, 152.4, 'Index card 4×6'), SPEC_P);
  assert.equal(matchSelphySpec(0, 0, 'Index card 4x6'), SPEC_P);
  assert.equal(matchSelphySpec(0, 0, 'Postcard 100×148 mm'), SPEC_P);
  assert.equal(matchSelphySpec(0, 0, 'L size 89×119 mm'), SPEC_L);
  assert.equal(matchSelphySpec(0, 0, 'Card 54×86 mm'), SPEC_C);
  // Landscape 4R keeps landscape 1872x1248
  const outLand = JSON.parse(padJpeg(Buffer.from(JSON.stringify({ w: 1800, h: 1200 })), 101.6, 152.4).toString('utf8'));
  assert.equal(outLand.width, 1872);
  assert.equal(outLand.height, 1248);
});

await check('desktop/lib/netprinters.mjs: ippPrintDirect calls selphyBleedJpeg only for borderless SELPHY', async () => {
  const ippStr = (s) => { const b = Buffer.from(s, 'utf8'); return Buffer.concat([Buffer.from([b.length >> 8, b.length & 255]), b]); };
  const ippAttr = (tag, name, val) => Buffer.concat([Buffer.from([tag]), ippStr(name), ippStr(val)]);
  let model = 'Canon SELPHY CP1500';
  const sentBodies = [];
  const srv = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (d) => chunks.push(d));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      const op = body.readUInt16BE(2);
      if (op === 0x000b) {
        const caps = Buffer.concat([
          Buffer.from([0x02, 0x00, 0x00, 0x00, 0, 0, 0, 1, 0x04]),
          ippAttr(0x41, 'printer-make-and-model', model),
          ippAttr(0x49, 'document-format-supported', 'image/jpeg'),
          ippAttr(0x44, 'media-ready', 'jpn_hagaki_100x148mm'),
          ippAttr(0x44, 'media-supported', 'jpn_hagaki_100x148mm'),
          Buffer.from([0x03])
        ]);
        return res.writeHead(200, { 'content-type': 'application/ipp' }).end(caps);
      }
      sentBodies.push(body);
      res.writeHead(200, { 'content-type': 'application/ipp' }).end(Buffer.from([0x02, 0x00, 0x00, 0x00, 0, 0, 0, 1, 0x03]));
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;
  const rawJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0x11, 0x11, 0xff, 0xd9]);
  const paddedMarker = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0x77, 0x88, 0x99, 0xff, 0xd9]);
  let padCalls = 0;
  let lastPadArgs = null;
  const fakePad = (buf, w, h, pn) => { padCalls++; lastPadArgs = { w, h, pn }; return paddedMarker; };

  try {
    // 1. Borderless SELPHY -> calls selphyBleedJpeg and sends padded bytes
    await ippPrintDirect({ ip: '127.0.0.1', port, jpeg: rawJpeg, image: rawJpeg, selphyBleedJpeg: fakePad, widthMm: 101.6, heightMm: 152.4, borderless: true });
    assert.equal(padCalls, 1);
    assert.equal(lastPadArgs.w, 100);
    assert.equal(lastPadArgs.h, 148);
    assert.equal(lastPadArgs.pn, 'jpn_hagaki_100x148mm');
    assert.ok(sentBodies[0].includes(Buffer.from([0x77, 0x88, 0x99])), 'padded JPEG sent over IPP');

    // 1b. Borderless SELPHY with widthMm=0, heightMm=0 -> still resolves media-ready jpn_hagaki_100x148mm
    await ippPrintDirect({ ip: '127.0.0.1', port, jpeg: rawJpeg, image: rawJpeg, selphyBleedJpeg: fakePad, widthMm: 0, heightMm: 0, borderless: true });
    assert.equal(padCalls, 2);
    assert.equal(lastPadArgs.w, 100);
    assert.equal(lastPadArgs.h, 148);

    // 2. Bordered SELPHY (borderless: false) -> skips selphyBleedJpeg
    await ippPrintDirect({ ip: '127.0.0.1', port, jpeg: rawJpeg, image: rawJpeg, selphyBleedJpeg: fakePad, widthMm: 101.6, heightMm: 152.4, borderless: false });
    assert.equal(padCalls, 2, 'bordered SELPHY must not call selphyBleedJpeg');
    assert.ok(sentBodies[2].includes(Buffer.from([0x11, 0x11])), 'raw JPEG sent when borderless=false');

    // 3. Non-SELPHY printer -> skips selphyBleedJpeg
    model = 'EPSON L8050 Series';
    await ippPrintDirect({ ip: '127.0.0.1', port, jpeg: rawJpeg, image: rawJpeg, selphyBleedJpeg: fakePad, widthMm: 101.6, heightMm: 152.4, borderless: true });
    assert.equal(padCalls, 2, 'non-SELPHY printer must not call selphyBleedJpeg');
  } finally {
    srv.close();
  }
});

await check('Android CanonSelphyJob.kt & NetPrintBridge.kt: native USB Neo, fast inJustDecodeBounds guard & sendIppJob bleed hook', () => {
  const kt = rd('android/app/src/main/java/com/photobooth4u/booth/CanonSelphyJob.kt');
  const bridge = rd('android/app/src/main/java/com/photobooth4u/booth/NetPrintBridge.kt');
  assert.ok(kt.includes('SPEC_P = PaperSpec(0x50.toByte(), 1248, 1872, 1180, 1748,'), 'SPEC_P has physical 1180x1748 paper box');
  assert.ok(kt.includes('SPEC_L = PaperSpec(0x4C.toByte(), 1152, 1472, 1052, 1406,'), 'SPEC_L has physical 1052x1406 paper box');
  assert.ok(kt.includes('SPEC_C = PaperSpec(0x43.toByte(), 1088, 668, 1016, 638,'), 'SPEC_C has physical 1016x638 paper box');
  assert.ok(kt.includes('private fun renderBleedCanvas('), 'renderBleedCanvas helper present');
  assert.ok(kt.includes('inJustDecodeBounds = true'), 'bleedJpeg fast-paths already-padded JPEGs without allocating bitmap');
  assert.ok(kt.includes('if (shouldRecycleRotated && bmp !== rotatedSrc)'), 'does not recycle rotatedSrc when bmp aliases it');
  assert.ok(bridge.includes('val jpegSrc = if (selphy) CanonSelphyJob.bleedJpeg(jpegIn, wMm, hMm) else jpegIn'), 'sendIppJob pads unpadded SELPHY jobs after fetchAttrs');
});

console.log(`\nSummary: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
