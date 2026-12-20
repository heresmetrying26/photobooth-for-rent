// End-to-end unit & behaviour tests for the 5 client-reported printer & Photoman fixes:
//   1. Photoman Canon SELPHY print sharpness (stepped decode, pbPrintOutputSharpen, lossless local PNG)
//   2. Photoman copies selector + eliminating all double/excess printouts
//   3. macOS + Epson L805 USB cable driverless ESC/P-R detection/printing + installedAs L805 vs L8050 fix
//   4. Popped-out Photoman live printer sync with main booth setup
//   5. Epson L8050 4R IPP freeze/0x507 busy guards (also covered in scripts/test-epson-l8050.mjs)
//
// Run: node desktop/test/test-client-printer-photoman-fixes.mjs
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import {
  EPSON_VENDOR_ID,
  EPSON_ESCPR_MEDIA,
  isEpsonEscprUsb,
  epsonEscprModelName,
  epsonBorderlessPaper,
  packBitsRow,
  encodeEscprJob,
  makeEscprJobBuilder
} from '../lib/escprusb.mjs';
import { setUsbBackend, probeUsbPrinters, usbEscprPrint, pickUsbRawInterface } from '../lib/usbipp.mjs';
import { initHelper, _helperTest } from '../lib/helper.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..');
const html = readFileSync(join(ROOT, 'protected', 'booth.html'), 'utf8');
const photoQualitySrc = readFileSync(join(ROOT, 'protected', 'src', 'camera', 'photo-quality.js'), 'utf8');

let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log('PASS: ' + name);
  } catch (e) {
    console.error('FAIL: ' + name + '\n  ' + (e && e.stack || e));
    process.exitCode = 1;
  }
}

function extractFunction(src, signaturePrefix) {
  const lines = src.split('\n');
  const start = lines.findIndex((l) => l.includes(signaturePrefix));
  assert.ok(start >= 0, 'Found ' + signaturePrefix);
  const indent = lines[start].match(/^(\s*)/)[1];
  let end = start;
  while (end < lines.length && !(end > start && lines[end].startsWith(indent + '}'))) end++;
  assert.ok(end < lines.length, 'Found closing brace for ' + signaturePrefix);
  return lines.slice(start, end + 1).join('\n');
}

// ── 1. Photoman Canon SELPHY print sharpness ─────────────────────────────────
await test('Concern 1: pbSteppedDecodeBitmap performs multi-step halving downscale and releases intermediate canvases', () => {
  const fnSrc = extractFunction(html, 'function pbSteppedDecodeBitmap(');
  const created = [];
  const released = [];
  const draws = [];
  const sb = {
    Math,
    document: {
      createElement: () => {
        const cv = {
          width: 0,
          height: 0,
          getContext: () => ({
            imageSmoothingEnabled: false,
            imageSmoothingQuality: '',
            drawImage: (src, ...args) => draws.push({ to: cv, src, args })
          })
        };
        created.push(cv);
        return cv;
      }
    },
    pbReleaseCanvas: (cv) => released.push(cv)
  };
  vm.createContext(sb);
  vm.runInContext(fnSrc, sb);

  // 6000x4000 -> maxSide 2400 => target 2400x1600 (2.5x shrink => 1 intermediate 3000x2000 step + final 2400x1600)
  const bmp = { width: 6000, height: 4000 };
  const out = sb.pbSteppedDecodeBitmap(bmp, 2400);
  assert.equal(out.width, 2400);
  assert.equal(out.height, 1600);
  assert.equal(created.length, 2, '1 intermediate halving step + 1 final output canvas');
  assert.equal(created[0].width, 3000);
  assert.equal(created[0].height, 2000);
  assert.equal(released.length, 1, 'intermediate canvas released');
  assert.equal(released[0], created[0]);
  assert.equal(draws.length, 2);
});

await test('Concern 1: pbPrintOutputSharpen sharpens Photoman & SELPHY pages, skips already-sharpened DSLR pages and receipts', () => {
  const sharpenSrc = extractFunction(photoQualitySrc, 'function pbSharpenPage(');
  const targetSrc = extractFunction(html, 'function activePrintTargetName(');
  const outSharpSrc = extractFunction(html, 'function pbPrintOutputSharpen(');
  const isSelphySrc = extractFunction(html, 'function isSelphyName(');

  const makeEdgeCanvas = (w, h) => {
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const v = x < w / 2 ? 100 : 150;
        const i = (y * w + x) * 4;
        data[i] = data[i + 1] = data[i + 2] = v;
        data[i + 3] = 255;
      }
    }
    const cv = {
      width: w,
      height: h,
      _data: data,
      getContext: () => ({
        getImageData: () => ({ data }),
        putImageData: () => { }
      })
    };
    return cv;
  };

  let curPrinter = 'Canon SELPHY CP1500';
  let curSize = 'selphy';
  let pmActive = true;
  const sb = {
    Math, String, Number, Float32Array, Uint8ClampedArray,
    printSize: curSize,
    isPhotomanSave: () => pmActive,
    isReceiptPaper: (k) => /receipt/i.test(String(k || '')),
    printerFor: () => curPrinter,
    forcedPrinterName: () => '',
    tabletPrinterName: () => ''
  };
  vm.createContext(sb);
  vm.runInContext([sharpenSrc, isSelphySrc, targetSrc, outSharpSrc].join('\n'), sb);

  // Photoman + Canon SELPHY: sharpens edge contrast and sets _pbSharp
  const c1 = makeEdgeCanvas(960, 960);
  sb.pbPrintOutputSharpen(c1);
  assert.equal(c1._pbSharp, true);
  assert.ok(c1._data[(480 * 960 + 479) * 4] < 100, 'dark edge side darkened by sharpen');
  assert.ok(c1._data[(480 * 960 + 480) * 4] > 150, 'bright edge side brightened by sharpen');

  // Photobooth DSLR already sharpened by camQPrintSharpen (_pbSharp=true): untouched
  const c2 = makeEdgeCanvas(960, 960);
  c2._pbSharp = true;
  sb.pbPrintOutputSharpen(c2);
  assert.equal(c2._data[(480 * 960 + 479) * 4], 100, 'already-sharpened DSLR page not double-sharpened');
  assert.equal(c2._data[(480 * 960 + 480) * 4], 150);

  // Receipt paper: untouched
  sb.printSize = 'receipt80';
  const c3 = makeEdgeCanvas(960, 960);
  sb.pbPrintOutputSharpen(c3);
  assert.equal(c3._pbSharp, undefined, 'receipt page skipped');
  assert.equal(c3._data[(480 * 960 + 479) * 4], 100);

  // Local SELPHY lossless PNG wiring present in printViaHelper
  assert.ok(/const selphyLossless = !lanStationActive\(\) && !paper\.receipt && typeof isSelphyName === 'function' && isSelphyName\(name\);/.test(html), 'printViaHelper enables lossless PNG for local Canon SELPHY');
  assert.ok(/\(paper\.receipt \|\| selphyLossless \|\| dyeSubLossless\) \? c\.toDataURL\('image\/png'\)/.test(html), 'printViaHelper encodes local SELPHY (and other dye-sub) pages as PNG');
});

// ── 2. Photoman copies selector & duplicate-print prevention ─────────────────
await test('Concern 2: Photoman copies UI, atomic deskPrintBusy lock, and Show-on-Booth noAutoPrint guard', async () => {
  assert.ok(/id="deskResCopiesMinus"/.test(html) && /id="deskResCopiesVal"/.test(html) && /id="deskResCopiesPlus"/.test(html), 'Copies stepper HTML present in #deskResCard');
  assert.ok(/id="deskResPrinter"/.test(html), 'Active printer badge HTML present in #deskResCard');
  assert.ok(/if \(!opts\.noAutoPrint\) maybeAutoPrint\(\);/.test(html), 'startDeskResult honours opts.noAutoPrint');
  assert.ok(/type: 'show-on-booth'[\s\S]{0,160}noAutoPrint: true/.test(html), 'popped-out Show on Booth sets noAutoPrint: true');
  assert.ok(/var noAuto = m\.noAutoPrint !== false;/.test(html), 'show-on-booth receiver defaults noAutoPrint to true');
  assert.ok(/if \(dCtx && typeof deskPrintCtx === 'function'\) \{\s*deskLastManualPrintAt = 0;\s*deskPrintCtx\(dCtx, ppv\.auto, ppv\.copies\);/.test(html), 'Print Preview confirm routes Photoman prints through deskPrintCtx lock & badge counter');

  // Execute deskPrintCtx in an isolated sandbox to verify atomic concurrency lock & copy count handling
  const fnPrint = extractFunction(html, 'async function deskPrintCtx(');
  const fnMax = extractFunction(html, 'function deskMaxCopies(');
  const fnSet = extractFunction(html, 'function deskSetCopies(');

  let printCalls = [];
  let releasePrint;
  const sb = {
    Math, Number, Date, Array, Promise,
    MAX_COPIES: 10,
    deskCopies: 1,
    deskPrintBusy: false,
    deskLastManualPrintAt: 0,
    printing: false,
    DESK_STANDALONE: false,
    printSize: '4x6',
    printPrefs: { copies: 4 }, // main booth has 4 copies, Photoman manual Print must use deskCopies!
    deskLast: { live: true, sessionNumber: 7, printing: false, printedCopies: 0 },
    maxCopies: () => 5,
    printSettings: () => ['4x6'],
    sizeFitsLayout: () => true,
    showToast: () => { },
    deskRenderResultCard: () => { },
    deskRemoteMark: () => { },
    deskWithPrintLock: async (fn) => await fn(),
    deskRunWithBoothCtx: async (_ctx, fn) => await fn(),
    printCurrentPhoto: (isAuto, copies) => new Promise((res) => {
      printCalls.push({ isAuto, copies });
      releasePrint = () => res(true);
    })
  };
  vm.createContext(sb);
  vm.runInContext([fnMax, fnSet, fnPrint].join('\n'), sb);

  // Stepper sets 3 copies (clamped to maxCopies=5)
  sb.deskSetCopies(3);
  assert.equal(sb.deskCopies, 3);
  sb.deskSetCopies(99);
  assert.equal(sb.deskCopies, 5, 'clamped to session maxCopies');
  sb.deskSetCopies(2);

  const ctx = { sessionNum: 7, printedCopies: 0 };
  const p1 = sb.deskPrintCtx(ctx, false);
  // Concurrent second tap while first print is in flight MUST be rejected synchronously!
  const p2 = await sb.deskPrintCtx(ctx, false);
  assert.equal(p2, false, 'concurrent second click blocked while first print is busy');
  assert.equal(printCalls.length, 1, 'only 1 print job sent');
  assert.deepEqual(printCalls[0], { isAuto: false, copies: 2 }, 'uses Photoman deskCopies (2), NOT hidden main booth printPrefs.copies (4)');

  releasePrint();
  assert.equal(await p1, true);
  assert.equal(ctx.printedCopies, 2);
  assert.equal(sb.deskLast.printedCopies, 2);

  // Immediate double-tap within debounce window is also blocked
  const p3 = await sb.deskPrintCtx(ctx, false);
  assert.equal(p3, false, 'rapid post-finish double-tap debounced');
  assert.equal(printCalls.length, 1);

  // Print again after debounce works cleanly (e.g., second click on Print again (1))
  sb.deskLastManualPrintAt = Date.now() - 2000;
  sb.deskSetCopies(1);
  const p4 = sb.deskPrintCtx(ctx, false);
  assert.equal(printCalls.length, 2, 'Print again fires second print job cleanly');
  releasePrint();
  assert.equal(await p4, true);
  assert.equal(ctx.printedCopies, 3);
});

await test('Concern 2b: Photoman Print again ignores guest sessionLimit, keeps concurrent upload/print safe, and never fails silently', async () => {
  // CSS & limitReached visibility
  assert.ok(/body\.desk-studio-open \.printing-note,\s*html\.pb-desk-standalone \.printing-note\s*\{\s*z-index:\s*9910;/.test(html), 'printing-note renders above #deskOverlay in both embedded and popped-out Photoman');
  assert.ok(/if \(ppv\.key\) printPreviewOk\[ppv\.key\] = true;/.test(html), 'Print Preview confirm marks the captured Photoman template key');

  // Verify printsLeft skips guest sessionLimit during Photoman context while keeping eventLimit
  const fnPrintsLeft = extractFunction(html, 'function printsLeft(');
  const limSb = {
    Math, Infinity,
    window: { _deskActiveCtx: null },
    sessPrinted: 1,
    printCount: { used: 2, left: 4 },
    printLimits: () => ({ se: 1, ev: 6 })
  };
  vm.createContext(limSb);
  vm.runInContext(fnPrintsLeft, limSb);
  assert.equal(limSb.printsLeft(), 0, 'guest booth screen still enforces sessionLimit=1');
  limSb.window._deskActiveCtx = { sessionNum: 405 };
  assert.equal(limSb.printsLeft(), 4, 'operator Photoman Print again bypasses guest sessionLimit and keeps eventLimit=4');

  // Verify ref-counted deskRunWithBoothCtx keeps concurrent upload + print from corrupting main-booth state or ctx.shots
  const fnBack = extractFunction(html, 'function deskBoothLayoutBack(');
  const fnApply = extractFunction(html, 'function deskApplyTemplate(');
  const fnRun = extractFunction(html, 'async function deskRunWithBoothCtx(');
  let setLayoutCalls = 0;
  let releaseUpload, releasePrint;
  const ctxSb = {
    Math, Array, Promise,
    window: { _deskActiveCtx: null },
    state: 'idle',
    currentLayout: 'strip',
    setupLayout: 'myframe',
    setupActiveFrameId: 'f_main',
    activeFrameId: 'f_old',
    shotCanvases: [null, null, null],
    plainResult: null,
    flipbookResult: null,
    sessionNumber: 10,
    soloPaper: null,
    deskKeepFrame: undefined,
    printSize: '4x6',
    setLayout: () => { setLayoutCalls++; },
    enterSoloLayout: () => { ctxSb.currentLayout = 'solo'; },
    pmTplById: () => null,
    frameById: () => null,
    isReceiptPaper: () => false,
    effectiveLayoutTier: () => 'photo',
    printSettings: () => ['4x6'],
    refreshPrintUI: () => { }
  };
  vm.createContext(ctxSb);
  vm.runInContext([fnBack, fnApply, fnRun].join('\n'), ctxSb);

  const shot1 = { width: 1200, height: 1800 };
  const pmCtx = { tpl: 'match', original: null, shots: [shot1], sessionNum: 405 };
  const upP = ctxSb.deskRunWithBoothCtx(pmCtx, () => new Promise((r) => { releaseUpload = () => r('uploaded'); }));
  const prP = ctxSb.deskRunWithBoothCtx(pmCtx, () => new Promise((r) => {
    assert.equal(ctxSb.state, 'result');
    assert.equal(ctxSb.currentLayout, 'myframe');
    assert.equal(ctxSb.activeFrameId, 'f_main');
    assert.notEqual(ctxSb.shotCanvases, pmCtx.shots, 'uses shallow copy so external pbReleaseShotList cannot mutate ctx.shots');
    releasePrint = () => r('printed');
  }));
  // Upload finishes FIRST while print is still in flight — state must stay active!
  releaseUpload();
  assert.equal(await upP, 'uploaded');
  assert.equal(ctxSb.state, 'result', 'state stays result while print is still running');
  assert.equal(ctxSb.window._deskActiveCtx, pmCtx, '_deskActiveCtx stays set until both finish');
  releasePrint();
  assert.equal(await prP, 'printed');
  assert.equal(setLayoutCalls, 0, 'deskBoothLayoutBack never calls setLayout during Photoman context');
  assert.equal(ctxSb.state, 'idle', 'main booth state cleanly restored after both finish');
  assert.equal(ctxSb.shotCanvases.length, 3, 'main booth shotCanvases cleanly restored');
  assert.equal(ctxSb.window._deskActiveCtx, null, '_deskActiveCtx cleared');
  assert.equal(pmCtx.shots[0], shot1, 'ctx.shots preserved intact for Print again');
});

// ── 3. macOS + Epson L805 USB cable driverless detection & printing ──────────
await test('Concern 3: escprusb.mjs classifies Epson L805 / L8050 vs L120 / TM thermal and encodes valid ESC/P-R stream', () => {
  const l805Id = 'MFG:EPSON;CMD:ESCPL2,BDC,D4,D4PX,ESCPR1,END4;MDL:L805 Series;CLS:PRINTER;DES:EPSON L805 Series;';
  assert.equal(isEpsonEscprUsb(EPSON_VENDOR_ID, 0x08d1, 'EPSON L805 Series', l805Id), true);
  assert.equal(epsonEscprModelName(EPSON_VENDOR_ID, 0x08d1, 'EPSON L805 Series', l805Id), 'L805');
  assert.equal(isEpsonEscprUsb(EPSON_VENDOR_ID, 0x08d1, 'EPSON L805 Series', ''), true, 'matches L805 by name when deviceId unavailable');
  assert.equal(isEpsonEscprUsb(EPSON_VENDOR_ID, 0x0866, 'EPSON L8050 Series', ''), true);
  assert.equal(epsonEscprModelName(EPSON_VENDOR_ID, 0x0866, 'EPSON L8050 Series', ''), 'L8050');
  assert.equal(isEpsonEscprUsb(EPSON_VENDOR_ID, 0x005e, 'EPSON L120 Series', 'MFG:EPSON;CMD:ESCPL2,BDC;MDL:L120 Series;'), false, 'excludes ESC/P2-only L120');
  assert.equal(isEpsonEscprUsb(EPSON_VENDOR_ID, 0x0202, 'EPSON TM-T88V', ''), false, 'excludes thermal POS TM-T88V');
  assert.equal(isEpsonEscprUsb(0x04a9, 0x32c0, 'Canon SELPHY CP1500', ''), false, 'excludes non-Epson VID');

  // Verify PackBits RLE shrinks solid runs
  const solid = Buffer.alloc(30, 0x42);
  const packed = packBitsRow(solid, 3);
  assert.ok(packed && packed.length < solid.length, 'PackBits compresses repeated RGB pixels');

  // Encode a 4x6 borderless L805 job from a tiny BGRA buffer (fast test)
  const w = 8, h = 12;
  const bgra = Buffer.alloc(w * h * 4, 255);
  // Put a colored pixel at (0,0) -> BGR=(10, 20, 30, 255)
  bgra[0] = 10; bgra[1] = 20; bgra[2] = 30; bgra[3] = 255;

  const l805Job = encodeEscprJob({ bgra, width: w, height: h, widthMm: 101.6, heightMm: 152.4, borderless: true, isL8050: false });
  assert.equal(l805Job.media, EPSON_ESCPR_MEDIA.PREMIUM_GLOSSY, 'L805 borderless uses Premium Glossy (0x0B)');
  // Best (the app default) is High on every Epson over USB, L3210 included, not only the L8050; Normal and Draft stay lower.
  const qOf = (quality, isL8050) => encodeEscprJob({ bgra, width: w, height: h, widthMm: 101.6, heightMm: 152.4, borderless: true, isL8050, quality }).qualityCode;
  for (const isL of [false, true]) {
    assert.equal(qOf('best', isL), 2, 'best = High');
    assert.equal(qOf('', isL), 2, 'no quality = High');
    assert.equal(qOf('normal', isL), 1, 'normal');
    assert.equal(qOf('draft', isL), 0, 'draft');
  }
  assert.equal(l805Job.geo.paperW, 1440);
  assert.equal(l805Job.geo.paperH, 2160);
  assert.equal(l805Job.geo.areaW, 1512);
  assert.equal(l805Job.geo.areaH, 2272);
  assert.equal(l805Job.geo.marginLeft, -36);
  assert.equal(l805Job.geo.marginTop, -42);
  const latin = l805Job.data.toString('latin1');
  assert.ok(latin.includes('@EJL 1284.4'), 'contains EJL header');
  assert.ok(latin.includes('REMOTE1') && latin.includes('ESCPRLib'), 'contains REMOTE1/ESCPRLib');
  const setqPos = l805Job.data.indexOf('setq', 0, 'latin1');
  assert.ok(setqPos > 0, 'contains setq');
  assert.equal(l805Job.data[setqPos + 4], EPSON_ESCPR_MEDIA.PREMIUM_GLOSSY);
  assert.equal(l805Job.data[setqPos + 10], 0x00, 'setq colorPlane byte 6 MUST be 0x00 (24-bit RGB dsnd)');
  assert.ok(latin.includes('seti') && latin.includes('chku'), 'emits L805 borderless seti+chku handshake');
  assert.ok(latin.includes('setj') && latin.includes('sttp') && latin.includes('setn') && latin.includes('dsnd'), 'emits setj/sttp/setn/dsnd');
  assert.ok(latin.includes('endp') && latin.includes('endj'), 'emits endp/endj trailer');

  // L8050 uses ESC/P-R2 RHV2 (setq[6]=0x03, seti[0]=0x01, setn=0x00, 16-row bsnd bands),
  // L8050 borderless geometry (38/11 -> 1516x2200 at 360 dpi, 3032x4400 at 720 dpi), and media 0x34
  const l8050Job = encodeEscprJob({ bgra, width: w, height: h, widthMm: 101.6, heightMm: 152.4, borderless: true, isL8050: true });
  assert.equal(l8050Job.media, EPSON_ESCPR_MEDIA.EPSON_GLOSSY);
  assert.equal(l8050Job.rhv2, true);
  assert.equal(l8050Job.geo.areaW, 1516);
  assert.equal(l8050Job.geo.areaH, 2200);
  assert.equal(l8050Job.geo.marginLeft, -38);
  assert.equal(l8050Job.geo.marginTop, -11);
  const l8050Setq = l8050Job.data.indexOf('setq', 0, 'latin1');
  assert.ok(l8050Setq > 0, 'L8050 contains setq');
  assert.equal(l8050Job.data[l8050Setq + 10], 0x03, 'L8050 setq colorPlane byte 6 MUST be 0x03 (RHV2 bsnd)');
  const l8050Seti = l8050Job.data.indexOf('seti', l8050Setq, 'latin1');
  assert.equal(l8050Job.data[l8050Seti + 4], 0x01, 'L8050 seti[0] MUST be 0x01 for RHV2');
  const l8050Setn = l8050Job.data.indexOf('setn', l8050Seti, 'latin1');
  assert.equal(l8050Job.data[l8050Setn + 4], 0x00, 'L8050 setn MUST be 0x00 for RHV2');
  const l8050Latin = l8050Job.data.toString('latin1');
  assert.ok(l8050Latin.includes('bsnd') && !l8050Latin.includes('dsnd'), 'L8050 emits bsnd RHV2 bands (not dsnd)');

  const l8050HiRes = encodeEscprJob({ bgra, width: w, height: h, widthMm: 101.6, heightMm: 152.4, borderless: true, quality: 'high720', isL8050: true });
  assert.equal(l8050HiRes.geo.dpi, 720);
  assert.equal(l8050HiRes.geo.areaW, 3032);
  assert.equal(l8050HiRes.geo.areaH, 4400);
  assert.equal(l8050HiRes.geo.marginLeft, -76);
  assert.equal(l8050HiRes.geo.marginTop, -22);
  const hiSetj = l8050HiRes.data.indexOf('setj', 0, 'latin1');
  assert.equal(l8050HiRes.data[hiSetj + 4 + 20], 0x01, 'L8050 720 dpi sets setj resByte=0x01');

  // pickUsbRawInterface prefers bidirectional 7/1/2 with bulk IN+OUT over unidirectional 7/1/1 alt setting
  const pickedRaw = pickUsbRawInterface([
    { num: 0, alt: 0, cls: 7, sub: 1, proto: 1, hasBulkPair: false },
    { num: 0, alt: 1, cls: 7, sub: 1, proto: 2, hasBulkPair: true }
  ]);
  assert.equal(pickedRaw.proto, 2);
  assert.equal(pickedRaw.alt, 1);

  assert.ok(epsonBorderlessPaper(101.6, 152.4), '4x6 is in borderless table');
  assert.equal(epsonBorderlessPaper(50.8, 152.4), null, '2x6 is not in borderless table');
});

await test('Concern 3: installedAs no longer confuses Epson L805 with EPSON_L8050_Series and registers L805 as usb-escpr', async () => {
  const { installedAs, refreshUsbDirect, directTarget, usbDirect } = _helperTest;

  // Regression check: having EPSON_L8050_Series installed MUST NOT hide a plugged-in Epson L805!
  const installedL8050 = [{ name: 'EPSON_L8050_Series', port: 'dnssd://EPSON%20L8050', host: '' }];
  assert.equal(installedAs({ ip: '', name: 'EPSON L805 Series' }, installedL8050), '', 'L805 does NOT collide with EPSON_L8050_Series');
  assert.equal(installedAs({ ip: '', name: 'EPSON L8050 Series' }, installedL8050), 'EPSON_L8050_Series', 'L8050 still matches EPSON_L8050_Series');

  const installedL805 = [{ name: 'EPSON_L805_Series_2164', port: 'usb://EPSON/L805', host: '' }];
  assert.equal(installedAs({ ip: '', name: 'EPSON L805 Series' }, installedL805), 'EPSON_L805_Series_2164', 'L805 matches EPSON_L805_Series_2164');

  // Mock a macOS USB Epson L805 exposing only 7/1/2 (no IPP-over-USB 7/1/4)
  const written = [];
  const l805IdStr = 'MFG:EPSON;CMD:ESCPL2,BDC,D4,D4PX,ESCPR1,END4;MDL:L805 Series;CLS:PRINTER;';
  const idBuf = Buffer.concat([Buffer.from([0x00, l805IdStr.length + 2]), Buffer.from(l805IdStr, 'latin1')]);
  const mockDev = {
    busNumber: 1,
    deviceAddress: 9,
    deviceDescriptor: { idVendor: EPSON_VENDOR_ID, idProduct: 0x08d1, iProduct: 1, iManufacturer: 2 },
    configDescriptor: {
      interfaces: [[{
        bInterfaceNumber: 0,
        bAlternateSetting: 0,
        bInterfaceClass: 7,
        bInterfaceSubClass: 1,
        bInterfaceProtocol: 2,
        endpoints: [
          { bmAttributes: 2, bEndpointAddress: 0x01 },
          { bmAttributes: 2, bEndpointAddress: 0x82 }
        ]
      }]]
    },
    open() { },
    close() { },
    getStringDescriptor(idx, cb) { cb(null, idx === 1 ? 'L805 Series' : 'EPSON'); },
    controlTransfer(_bm, _req, _val, _idx, _len, cb) { cb(null, idBuf); },
    interface() {
      return {
        isKernelDriverActive: () => false,
        claim() { },
        release(_close, cb) { cb(null); },
        endpoints: [
          { transferType: 2, direction: 'out', timeout: 0, transfer(buf, cb) { written.push(Buffer.from(buf)); cb(null); } },
          { transferType: 2, direction: 'in', timeout: 0, transfer(_len, cb) { cb(null, Buffer.alloc(0)); } }
        ]
      };
    }
  };
  setUsbBackend({ getDeviceList: () => [mockDev] });
  try {
    const probed = await probeUsbPrinters({ platform: 'darwin', force: true });
    assert.equal(probed.length, 1);
    assert.equal(probed[0].name, 'EPSON L805 Series');
    assert.equal(probed[0].isEpsonEscpr, true);
    assert.equal(probed[0].hasEscprUsb, true);
    assert.equal(probed[0].hasIppUsb, false);

    // Register escprJob builder in helper and verify refreshUsbDirect adds L805 even when L8050 is installed
    const fakeNativeImage = {
      createFromBuffer: () => ({
        isEmpty: () => false,
        getSize: () => ({ width: 4, height: 6 }),
        resize: () => ({ getSize: () => ({ width: 4, height: 6 }), toBitmap: () => Buffer.alloc(4 * 6 * 4, 180) }),
        toBitmap: () => Buffer.alloc(4 * 6 * 4, 180)
      })
    };
    initHelper({ workerPath: '', deferWarm: true, escprJob: makeEscprJobBuilder(fakeNativeImage) });
    await refreshUsbDirect(['EPSON_L8050_Series'], true, probed);
    const label = 'EPSON L805 Series (USB direct)';
    assert.ok(usbDirect.has(label), 'L805 registered in usbDirect even with EPSON_L8050_Series installed');
    assert.equal(directTarget(label).kind, 'usb-escpr');

    // Exercise usbEscprPrint over the mocked bulk pipe (END4 raw bulk)
    const payload = Buffer.from('@EJL 1284.4\nFAKE_ESCPR_STREAM', 'latin1');
    const res = await usbEscprPrint(probed[0], [payload], { settleAfterMs: 0 });
    assert.equal(res.ok, true);
    assert.equal(Buffer.concat(written).toString('latin1'), payload.toString('latin1'));

    // Exercise usbEscprPrint over IEEE-1284.4 CBT framing (D4 without END4, e.g. L8050 CBT mode)
    const cbtTx = [];
    const cbtRx = [];
    const l8050CbtId = 'MFG:EPSON;CMD:ESCPL2,BDC,D4,D4PX,ESCPR2;MDL:L8050 Series;CLS:PRINTER;';
    const cbtIdBuf = Buffer.concat([Buffer.from([0x00, l8050CbtId.length + 2]), Buffer.from(l8050CbtId, 'latin1')]);
    const cbtDev = {
      busNumber: 1,
      deviceAddress: 10,
      deviceDescriptor: { idVendor: EPSON_VENDOR_ID, idProduct: 0x0866, iProduct: 1, iManufacturer: 2 },
      configDescriptor: mockDev.configDescriptor,
      open() { },
      close() { },
      getStringDescriptor(idx, cb) { cb(null, idx === 1 ? 'L8050 Series' : 'EPSON'); },
      controlTransfer(_bm, _req, _val, _idx, _len, cb) { cb(null, cbtIdBuf); },
      interface() {
        return {
          isKernelDriverActive: () => false,
          claim() { },
          release(_close, cb) { cb(null); },
          endpoints: [
            {
              transferType: 2, direction: 'out', timeout: 0,
              transfer(buf, cb) {
                const b = Buffer.from(buf);
                cbtTx.push(b);
                if (b.length >= 7 && b[0] === 0 && b[1] === 0) {
                  if (b.length > 10 && b.subarray(5).toString('latin1').startsWith('@EJL 1284.4')) {
                    cbtRx.push(Buffer.from([0, 0, 0, 8, 1, 0, 0xc5, 0x00]));
                  } else if (b[6] === 0x00) {
                    cbtRx.push(Buffer.from([0, 0, 0, 8, 1, 0, 0x80, 0x00]));
                  } else if (b[6] === 0x09) {
                    const svc = b.subarray(7).toString('latin1');
                    cbtRx.push(Buffer.from([0, 0, 0, 9, 1, 0, 0x89, 0x00, svc === 'EPSON-CTRL' ? 0x02 : 0x40]));
                  } else if (b[6] === 0x01) {
                    cbtRx.push(Buffer.from([0, 0, 0, 16, 1, 0, 0x81, 0x00, b[7], b[8], 0x10, 0x00, 0x02, 0x00, 0x00, 0x04]));
                  } else if (b[6] === 0x02) {
                    cbtRx.push(Buffer.from([0, 0, 0, 10, 1, 0, 0x82, 0x00, b[7], b[8]]));
                  }
                }
                cb(null);
              }
            },
            {
              transferType: 2, direction: 'in', timeout: 0,
              transfer(_len, cb) { cb(null, cbtRx.length ? cbtRx.shift() : Buffer.alloc(0)); }
            }
          ]
        };
      }
    };
    setUsbBackend({ getDeviceList: () => [cbtDev] });
    const probedCbt = await probeUsbPrinters({ platform: 'darwin', force: true });
    assert.equal(probedCbt.length, 1);
    const cbtRes = await usbEscprPrint(probedCbt[0], [payload], { settleAfterMs: 0 });
    assert.equal(cbtRes.ok, true);
    const dataPkts = cbtTx.filter((b) => b.length > 6 && b[0] === 0x40 && b[1] === 0x40);
    assert.equal(dataPkts.length, 1, 'CBT wrapped ESC/P-R payload on EPSON-DATA socket 0x40');
    assert.equal(dataPkts[0].subarray(6).toString('latin1'), payload.toString('latin1'), 'CBT data packet carries exact ESC/P-R bytes');
  } finally {
    setUsbBackend(null);
    initHelper({ workerPath: '', deferWarm: true, escprJob: null });
  }
});

// ── 4. Popped-out Photoman live printer sync ─────────────────────────────────
await test('Concern 4: popped-out Photoman syncs live printer switches from main booth via BroadcastChannel & localStorage', () => {
  const buildFn = extractFunction(html, 'function deskBuildPrinterSnapshot(');
  const labelFn = extractFunction(html, 'function deskActivePrinterLabel(');
  const applyFn = extractFunction(html, 'function deskApplyPrinterSnapshot(');
  const storageFn = extractFunction(html, 'function deskSyncPrinterStateFromStorage(');

  // Verify all printer savers broadcast updates to popped-out Photoman
  for (const name of ['savePrinterMap', 'saveDriverPaperMap', 'saveExtraPrinters', 'saveProfileMaps', 'printPrefsChanged', 'setAutoPrint', 'setPrintRoute', 'wifiSave', 'wifiOptsSet', 'saveLanStationCfg']) {
    const fnText = extractFunction(html, 'function ' + name + '(');
    assert.ok(fnText.includes('deskNotifyPrinterChanged'), name + ' calls deskNotifyPrinterChanged()');
  }
  assert.ok(html.includes("else if (m.type === 'printer-sync')"), 'BroadcastChannel handles bidirectional printer-sync between Main Booth and popped-out Photoman');
  assert.ok(html.includes("else if (m.type === 'prints-updated')"), 'BroadcastChannel syncs Photoman Prints tab across windows');
  assert.ok(html.includes("window.addEventListener('storage'"), 'popped-out Photoman listens to storage events for printer changes');

  // Run snapshot -> apply -> storage sync in sandbox simulating popped-out Photoman stuck on L805 while main booth switched to L8050
  const store = new Map();
  let helperRefreshed = false;
  let syncedColorAdj = false;
  const sb = {
    Object, JSON, Array, String, Number, Boolean,
    PRINTER_MAP_KEY: 'pb_printer_map',
    DRIVER_PAPER_KEY: 'pb_driver_paper_map',
    PRINT_OPTS_MAP_KEY: 'pb_print_opts_by_printer',
    COLOR_ADJ_MAP_KEY: 'pb_color_adj_by_printer',
    COLOR_ADJ_KEY: 'pb_color_adj',
    WIFI_PRINTER_KEY: 'pb_wifi_printer',
    WIFI_SIZE_MAP_KEY: 'pb_wifi_printer_by_size',
    WIFI_OPTS_KEY: 'pb_wifi_print_opts',
    WIFI_OPTS_MAP_KEY: 'pb_wifi_print_opts_by_printer',
    HELPER_KEY: 'pb_print_helper',
    LAN_STATION_KEY: 'pb_lan_station_cfg',
    ROUTE_KEY: 'pb_print_route',
    LAPTOP_PRINT: true,
    deskApplyingRemoteSetup: false,
    printerMap: { '4x6': 'EPSON_L805_Series_2164' },
    driverPaperMap: {},
    printOptsMap: {},
    colorAdjMap: {},
    colorAdj: { brightness: 0, red: 0, green: 0, blue: 0, hue: 0, sat: 0 },
    printSize: '4x6',
    soloPaper: null,
    printPrefs: { auto: false, copies: 1, borderless: false },
    autoPrint: false,
    helperOn: true,
    helperToggle: { checked: true },
    helper: { ok: true, printers: ['EPSON_L805_Series_2164'] },
    printRoute: 'here',
    wifiPrinter: null,
    wifiDefault: null,
    wifiSizeMap: {},
    wifiOptsShared: { color: '', quality: '', media: '' },
    wifiOptsMap: {},
    lanStationCfg: { enabled: false },
    colorAdjKeyNow: 'EPSON_L805_Series_2164',
    window: { _colorAdj: null, _syncColorAdjToPrinter: () => { syncedColorAdj = true; } },
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null) },
    zeroAdj: () => ({ brightness: 0, red: 0, green: 0, blue: 0, hue: 0, sat: 0 }),
    cleanPrintPrefs: (p) => Object.assign({ auto: false, copies: 1, borderless: false }, p || {}),
    lanStationActive: () => false,
    lanStationQueueNoPrinter: () => false,
    useStation: () => false,
    loadLanStationCfg: () => ({ enabled: false }),
    paperFor: (k) => (k === '4x6' ? { name: '4×6' } : null),
    printerFor: (k) => sb.printerMap[k] || '',
    activePrintTargetName: (k) => sb.printerMap[k] || '',
    wifiSyncForSize: () => { },
    refreshPrintUI: () => { },
    refreshPrintSummary: () => { },
    deskUpdatePrinterBadge: () => { },
    deskRenderResultCard: () => { },
    checkHelper: async () => { helperRefreshed = true; return { ok: true }; }
  };
  vm.createContext(sb);
  vm.runInContext([buildFn, labelFn, applyFn, storageFn].join('\n'), sb);

  assert.equal(sb.deskActivePrinterLabel().text, 'EPSON_L805_Series_2164 · 4×6');

  // 1. Live BroadcastChannel push from main booth switches to L8050
  sb.deskApplyPrinterSnapshot({
    printerMap: { '4x6': 'EPSON_L8050_Series' },
    printSize: '4x6',
    autoPrint: true,
    printPrefs: { auto: true, copies: 1, borderless: true }
  });
  assert.equal(sb.printerMap['4x6'], 'EPSON_L8050_Series');
  assert.equal(sb.autoPrint, true);
  assert.equal(sb.colorAdjKeyNow, null, 'resets colorAdjKeyNow so printer profile reloads');
  assert.equal(syncedColorAdj, true);
  assert.equal(helperRefreshed, true, 'refreshes helper printer list when newly synced printer is not yet cached');
  assert.equal(sb.deskActivePrinterLabel().text, 'EPSON_L8050_Series · 4×6');

  // 2. Fallback localStorage sync (e.g. if BroadcastChannel was missed) picks up another printer switch
  store.set('pb_printer_map', JSON.stringify({ '4x6': 'Canon SELPHY CP1500' }));
  store.set('pb_print_paper', '4x6');
  sb.deskSyncPrinterStateFromStorage();
  assert.equal(sb.printerMap['4x6'], 'Canon SELPHY CP1500');
  assert.equal(sb.deskActivePrinterLabel().text, 'Canon SELPHY CP1500 · 4×6');
});

// ── 5. Roving Photoman Prints tab, built-in printer picker & 2x6/reprint sharpness ──
await test('Concern 5: Roving Photoman Prints tab, built-in printer picker, bidirectional sync & 2x6/reprint sharpness', () => {
  // 1. Prints tab HTML & CSS wiring
  for (const id of [
    'deskPrintsTabBtn', 'deskPrintsTabCnt', 'deskSecPrints', 'deskPrintsBadge',
    'deskPrSize', 'deskPrPrinter', 'deskPrRefresh', 'deskPrStatus',
    'deskPrSelBar', 'deskPrCopiesMinus', 'deskPrCopiesVal', 'deskPrCopiesPlus',
    'deskPrReprintBtn', 'deskPrShowBoothBtn', 'deskPrLoadCardBtn',
    'deskPrTplFilter', 'deskPrSearch', 'deskPrClearBtn', 'deskPrintsGrid'
  ]) {
    assert.ok(html.includes('id="' + id + '"'), 'Prints tab control #' + id + ' exists in built booth.html');
  }
  assert.ok(html.includes("'deskSecPrints'"), 'deskSetTab recognises deskSecPrints tab');
  assert.ok(html.includes("deskPrReprintItem(") && html.includes("photoman: true"), 'Prints tab reprints through printSavedNow with photoman: true');
  assert.ok(html.includes("tx.objectStore('queue').put(payload, 'prints')"), 'Prints tab persists to existing queue store without IDB version bump');

  // 2. Sharpness & memory improvements verified in source
  assert.ok(html.includes("Math.min(c.width, c.height) < 500 || Math.max(c.width, c.height) < 900"), 'pbPrintOutputSharpen supports 2x6 single strips (600x1800)');
  assert.ok(html.includes("window._deskReprintSharpen"), 'pbPrintOutputSharpen + pnRun sharpen Photoman Prints tab reprints');
  assert.ok(html.includes("pbSteppedDecodeBitmap(bmp, 760)"), 'deskPreviewShot uses stepped decode');
  assert.ok(html.includes("pbSteppedDecodeBitmap(bmp, 960)"), 'deskRenderPreview Original mode uses stepped decode');
  assert.ok(html.includes("pbSteppedDecodeBitmap(bmp, 1080)"), 'deskEdOpen Photo Editor uses stepped decode');
  assert.ok(html.includes("it.printed ? 'Printed' : 'Framed'"), 'Queue thumbnail distinguishes Framed vs Printed');

  // 3. Test pbPrintOutputSharpen on a 2x6 single strip (600x1800) AND on Photoman reprint flag
  const sharpenSrc = extractFunction(photoQualitySrc, 'function pbSharpenPage(');
  const targetSrc = extractFunction(html, 'function activePrintTargetName(');
  const outSharpSrc = extractFunction(html, 'function pbPrintOutputSharpen(');
  const isSelphySrc = extractFunction(html, 'function isSelphyName(');
  const makeStrip = (w, h) => {
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const v = x < w / 2 ? 90 : 160;
        const i = (y * w + x) * 4;
        data[i] = data[i + 1] = data[i + 2] = v;
        data[i + 3] = 255;
      }
    }
    return { width: w, height: h, _data: data, getContext: () => ({ getImageData: () => ({ data }), putImageData: () => { } }) };
  };
  const sharpSb = {
    Math, String, Number, Float32Array, Uint8ClampedArray,
    window: { _deskReprintSharpen: true },
    printSize: '2x6',
    isPhotomanSave: () => false, // reprint from Prints tab uses _deskReprintSharpen, not active desk ctx
    isReceiptPaper: () => false,
    printerFor: () => 'EPSON L8050 Series',
    forcedPrinterName: () => '',
    tabletPrinterName: () => ''
  };
  vm.createContext(sharpSb);
  vm.runInContext([sharpenSrc, isSelphySrc, targetSrc, outSharpSrc].join('\n'), sharpSb);
  const stripCv = makeStrip(600, 1800);
  sharpSb.pbPrintOutputSharpen(stripCv);
  assert.equal(stripCv._pbSharp, true, '2x6 Photoman reprint gets sharpened via _deskReprintSharpen');
  assert.ok(stripCv._data[(900 * 600 + 299) * 4] < 90, 'strip dark edge sharpened');
  assert.ok(stripCv._data[(900 * 600 + 300) * 4] > 160, 'strip bright edge sharpened');

  // 4. Test deskPrintsRecord / MarkPrinted / UpdateQr / deskPrApplyPaperSize / deskPrApplyPrinter
  const fnRec = extractFunction(html, 'function deskPrintsRecord(');
  const fnFind = extractFunction(html, 'function deskPrintsFind(');
  const fnMark = extractFunction(html, 'function deskPrintsMarkPrinted(');
  const fnQr = extractFunction(html, 'function deskPrintsUpdateQr(');
  const fnPaper = extractFunction(html, 'function deskPrApplyPaperSize(');
  const fnPrinter = extractFunction(html, 'function deskPrApplyPrinter(');

  const savedStore = new Map();
  let notifiedCount = 0;
  let savedMapCount = 0;
  let routeVal = 'here';
  let statusMsg = '';
  const fakeSizeSel = { value: '4x6', options: [{ value: '4x6' }, { value: '2x6' }, { value: 'receipt80' }] };
  const fakePrSel = { value: 'helper:EPSON L120 Series', options: [{ value: 'helper:EPSON L120 Series' }, { value: 'helper:EPSON L8050 Series' }, { value: 'station' }] };
  const prSb = {
    Date, Number, String, Array, Math, Object,
    deskPrints: [],
    deskPrSelId: '',
    deskPrCfg: { sizePrinters: { '4x6': 'helper:EPSON L120 Series', '2x6': 'helper:EPSON L8050 Series' } },
    printSize: '4x6',
    soloPaper: null,
    printerMap: { '4x6': 'EPSON L120 Series', 'strip:4x6': 'EPSON L120 Series' },
    window: { _syncColorAdjToPrinter: () => { } },
    localStorage: { setItem: (k, v) => savedStore.set(k, v) },
    document: {
      getElementById: (id) => (id === 'deskPrSize' ? fakeSizeSel : id === 'deskPrPrinter' ? fakePrSel : null)
    },
    paperFor: (k) => (['4x6', '2x6', 'receipt80'].includes(k) ? { name: k, receipt: k === 'receipt80' } : null),
    printerKey: (k) => k,
    savePrinterMap: () => { savedMapCount++; notifiedCount++; },
    setPrintRoute: (r) => { routeVal = r; notifiedCount++; },
    useStation: () => routeVal === 'station',
    wifiSyncForSize: () => { },
    refreshPrintUI: () => { },
    refreshPrintSummary: () => { },
    deskUpdatePrinterBadge: () => { },
    deskNotifyPrinterChanged: () => { notifiedCount++; },
    deskPrSetStatus: (m) => { statusMsg = m; },
    deskPrSyncQuickStatus: () => { },
    deskSchedulePreview: () => { },
    deskResultThumbFrom: () => 'data:image/jpeg;base64,AAA',
    deskTplLabel: () => 'Wedding 4R',
    deskPrintsRender: () => { },
    deskPrintsScheduleSave: () => { },
    pbReleaseCanvas: () => { }
  };
  vm.createContext(prSb);
  vm.runInContext([fnRec, fnFind, fnMark, fnQr, fnPaper, fnPrinter].join('\n'), prSb);

  // Record a made print, mark printed, update QR
  const ctx = { sessionNum: 405, tpl: 'pm:wed1', tplLabel: 'Wedding 4R', isOriginal: false, itemIds: [11], qrUrl: '', printedCopies: 0 };
  prSb.deskPrintsRecord(ctx, { width: 1200, height: 1800, toBlob: (cb) => cb({ size: 50000 }) }, false);
  assert.equal(prSb.deskPrints.length, 1);
  assert.equal(prSb.deskPrints[0].sessionNum, 405);
  assert.equal(prSb.deskPrints[0].tplLabel, 'Wedding 4R');
  assert.ok(prSb.deskPrints[0].blob, 'stores composed hi-res blob for crisp reprints');
  prSb.deskPrintsMarkPrinted(ctx.printId, 2);
  assert.equal(prSb.deskPrints[0].printedCopies, 2);
  prSb.deskPrintsUpdateQr(ctx.printId, 'https://example.com/q/405');
  assert.equal(prSb.deskPrints[0].qrUrl, 'https://example.com/q/405');

  // Switch printer inside Photoman Prints tab -> updates printerMap (4x6 + strip:4x6) & notifies main booth
  prSb.deskPrApplyPrinter('helper:EPSON L8050 Series');
  assert.equal(prSb.printerMap['4x6'], 'EPSON L8050 Series');
  assert.equal(prSb.printerMap['strip:4x6'], 'EPSON L8050 Series', 'keeps strip sibling synced when switching printer');
  assert.equal(prSb.deskPrCfg.sizePrinters['4x6'], 'helper:EPSON L8050 Series');
  assert.ok(savedMapCount >= 1 && notifiedCount >= 1, 'persists and broadcasts printer switch');
  assert.ok(statusMsg.includes('EPSON L8050 Series'), 'updates status banner');

  // Switch paper size inside Photoman Prints tab -> updates printSize, localStorage & printer dropdown
  prSb.deskPrApplyPaperSize('2x6');
  assert.equal(prSb.printSize, '2x6');
  assert.equal(savedStore.get('pb_print_paper'), '2x6');
  assert.equal(fakePrSel.value, 'helper:EPSON L8050 Series', 'selects printer mapped to 2x6');

  // Switch to Online Print Station and back to local helper
  prSb.deskPrApplyPrinter('station');
  assert.equal(routeVal, 'station');
  prSb.deskPrApplyPrinter('helper:EPSON L120 Series');
  assert.equal(routeVal, 'here', 'returns from station route to local printer cleanly');
});

// ── 6. View First & Framing Adjuster (Desktop Photoman + Roving Phone Remote) ──
await test('Concern 6: Desktop Photoman & Roving Phone View-First modal, zoom/pan crops, and preview RPC wiring', () => {
  for (const id of [
    'deskViewBtn', 'deskViewFirstChk', 'deskViewOverlay', 'deskViewCanvas',
    'deskViewSpotHl', 'deskViewSpotsBox', 'deskViewSpots', 'deskViewSwapBtn',
    'deskViewZoomOut', 'deskViewZoomRange', 'deskViewZoomIn', 'deskViewZoomVal',
    'deskViewUp', 'deskViewLeft', 'deskViewResetBtn', 'deskViewRight', 'deskViewDown',
    'deskViewResetAllBtn', 'deskViewFirstModalChk', 'deskViewCancel', 'deskViewCancel2', 'deskViewConfirm'
  ]) {
    assert.ok(html.includes('id="' + id + '"'), 'Desktop View & Adjust control #' + id + ' exists in built booth.html');
  }
  assert.ok(html.includes('outCv._recordSlots = true'), 'View & Adjust / Rove Preview captures exact slot boxes');
  assert.ok(html.includes('window.pb4u.onRovePreviewReq'), 'booth.html registers Roving live preview IPC handler');
  assert.ok(html.includes('deskApplyCropToOriginal'), 'Original prints apply zoom/pan crops cleanly');

  const preloadSrc = readFileSync(join(ROOT, 'desktop', 'preload.cjs'), 'utf8');
  const mainSrc = readFileSync(join(ROOT, 'desktop', 'main.mjs'), 'utf8');
  assert.ok(preloadSrc.includes('onRovePreviewReq') && preloadSrc.includes('rovePreviewRes'), 'preload.cjs exposes Roving preview IPC');
  assert.ok(mainSrc.includes('setRovePreviewHandler') && mainSrc.includes('pb4u:rovePreviewRes'), 'main.mjs wires Roving preview handler to Booth/Photoman windows');

  // Execute deskCleanCrop & deskCropsForPicks in VM sandbox
  const fnClean = extractFunction(html, 'function deskCleanCrop(');
  const fnMap = extractFunction(html, 'function deskCropsForPicks(');
  const sb = { Math, Number, String, Array };
  vm.createContext(sb);
  vm.runInContext([fnClean, fnMap].join('\n'), sb);

  assert.equal(sb.deskCleanCrop({ zoom: 1, panX: 0, panY: 0 }), null, 'identity crop returns null');
  assert.deepEqual({ ...sb.deskCleanCrop({ zoom: 5, panX: -2.5, panY: 1.8 }) }, { zoom: 3, panX: -1, panY: 1 }, 'clamps zoom 1..3 and pan -1..1');
  assert.deepEqual({ ...sb.deskCleanCrop({ zoom: 1.456, panX: 0.254, panY: -0.333 }) }, { zoom: 1.46, panX: 0.25, panY: -0.33 });

  const picks = [
    { id: 10, crop: { zoom: 1.5, panX: 0.3, panY: -0.2 } },
    { id: 20, crop: null }
  ];
  // 3 spots with 2 picks: spot 0 uses pick 10, spots 1 & 2 use pick 20 (with override for 20)
  const mapped = sb.deskCropsForPicks(picks, 3, { '20': { zoom: 1.25, panX: -0.4, panY: 0 } });
  assert.deepEqual({ ...mapped[0] }, { zoom: 1.5, panX: 0.3, panY: -0.2 });
  assert.deepEqual({ ...mapped[1] }, { zoom: 1.25, panX: -0.4, panY: 0 });
  assert.deepEqual({ ...mapped[2] }, { zoom: 1.25, panX: -0.4, panY: 0 });
});

// ── 7. Roving Photoman Auto-Look Chip Visibility & Edit Photo Auto-Apply ────
await test('Concern 7: Auto look pill obeys [hidden], Edit photo surfaces auto-apply toggle + Apply + auto new button', () => {
  assert.ok(/\.desk-qbar-pill\[hidden\]\s*\{\s*display:\s*none;?\s*\}/.test(html), '.desk-qbar-pill[hidden] hides #deskQueueLookChip when inactive');

  const edStart = html.indexOf('id="deskEdOverlay"');
  const advStart = html.indexOf('id="deskEdAdvPanel"', edStart);
  const autoWrapIdx = html.indexOf('id="deskEdAutoWrap"', edStart);
  const autoChkIdx = html.indexOf('id="deskEdAutoDefault"', edStart);
  const applyAutoIdx = html.indexOf('id="deskEdApplyAuto"', edStart);
  assert.ok(edStart > 0 && advStart > edStart, 'Edit photo modal and Advanced panel exist');
  assert.ok(autoWrapIdx > edStart && autoWrapIdx < advStart, 'Auto-apply checkbox sits outside Advanced options on main Edit photo panel');
  assert.ok(autoChkIdx > autoWrapIdx && autoChkIdx < advStart, 'deskEdAutoDefault input sits inside deskEdAutoWrap before Advanced panel');
  assert.ok(applyAutoIdx > advStart, 'Apply + auto new button (#deskEdApplyAuto) exists in Edit photo footer');

  // Exercise auto-look state, chip text/hidden state, Apply + auto new, and deskAdd in VM
  const fnClean = extractFunction(html, 'function deskAdjClean(');
  const fnSyncChip = extractFunction(html, 'function deskSyncLookChip(');
  const fnSyncFromRemote = extractFunction(html, 'function deskApplyDefaultAdjFromSync(');
  const fnSaveDefault = extractFunction(html, 'function deskSaveDefaultAdj(');
  const fnAdd = extractFunction(html, 'function deskAdd(');
  const fnFormat = extractFunction(html, 'function deskEdFormatVal(');
  const fnEdSync = extractFunction(html, 'function deskEdSync(');
  const fnEdApply = extractFunction(html, 'function deskEdApply(');

  const ls = new Map();
  const makeEl = () => ({
    hidden: false, checked: false, disabled: false, value: '', textContent: '',
    children: [], attrs: {},
    _classes: new Set(),
    classList: {
      toggle(c, f) { if (f) this._owner._classes.add(c); else this._owner._classes.delete(c); },
      contains(c) { return this._owner._classes.has(c); }
    },
    setAttribute(k, v) { this.attrs[k] = String(v); }
  });
  const els = new Map();
  const getEl = (id) => {
    if (!els.has(id)) {
      const e = makeEl();
      e.classList._owner = e;
      els.set(id, e);
    }
    return els.get(id);
  };
  getEl('deskQueueLookChip').hidden = true;
  getEl('deskEdAdvPanel').hidden = true;

  const broadcasts = [];
  const toasts = [];
  const sb = {
    Math, Number, String, Array, Object, JSON, Date,
    DESK_ALL_ADJ_KEYS: [
      ['b', 'Exposure', -60, 60], ['c', 'Contrast', -50, 50], ['n', 'Noise', 0, 100],
      ['w', 'Warmth', -50, 50], ['s', 'Colour', -100, 60],
      ['sh', 'Shadows', -40, 100], ['hi', 'Highlights', -100, 40], ['cn', 'Chroma', 0, 100], ['sp', 'Crispness', 0, 100]
    ],
    DESK_ADV_KEYS: [['sh', 'Shadows'], ['hi', 'Highlights'], ['cn', 'Chroma'], ['sp', 'Crispness']],
    DESK_ADJ_PRESETS: [['Original', {}], ['Crisp', { c: 16, s: 24 }]],
    DESK_ADV_PRESETS: [],
    DESK_DEFAULT_ADJ_KEY: 'pb_desk_default_adj_v1',
    deskDefaultAdj: null,
    deskSeq: 0,
    deskQueue: [],
    deskEd: { it: null, adj: {}, base: null, raf: 0, hold: false },
    deskEdPre: null,
    deskEdAdvPre: null,
    deskEdAdvPanel: getEl('deskEdAdvPanel'),
    deskEdAdvToggle: getEl('deskEdAdvToggle'),
    deskEdAdvBadge: getEl('deskEdAdvBadge'),
    deskEdAutoDefault: getEl('deskEdAutoDefault'),
    localStorage: {
      getItem: (k) => ls.has(k) ? ls.get(k) : null,
      setItem: (k, v) => ls.set(k, String(v)),
      removeItem: (k) => ls.delete(k)
    },
    document: { getElementById: getEl },
    deskBroadcast: (m) => broadcasts.push(m),
    showToast: (m) => toasts.push(m),
    deskEdClose: () => {},
    deskRender: () => {},
    deskSchedulePreview: () => {},
    deskScheduleIdbSave: () => {},
    deskThumb: () => {},
    deskAutoSoon: () => {}
  };
  vm.createContext(sb);
  vm.runInContext([fnClean, fnSyncChip, fnSyncFromRemote, fnSaveDefault, fnAdd, fnFormat, fnEdSync, fnEdApply].join('\n'), sb);

  // 1) Inactive -> look chip stays hidden
  sb.deskSyncLookChip();
  assert.equal(getEl('deskQueueLookChip').hidden, true, 'inactive auto look keeps chip hidden');

  // 2) Editing one photo with Original -> Apply + auto new button disabled
  const item1 = { id: 1, blob: {}, name: 'shot1.jpg', used: false, printed: false, adj: null, crop: null };
  sb.deskQueue.push(item1);
  sb.deskEd.it = item1;
  sb.deskEd.adj = {};
  sb.deskEdSync();
  assert.equal(getEl('deskEdApplyAuto').disabled, true, 'Apply + auto new disabled when no edit active');

  // 3) Pick Crisp and simulate clicking Apply + auto new -> applies to shot1 + enables auto for new incoming photos
  sb.deskEd.adj = { c: 16, s: 24 };
  sb.deskEdSync();
  assert.equal(getEl('deskEdApplyAuto').disabled, false, 'Apply + auto new enabled once edit has adjustments');
  sb.deskEdAutoDefault.checked = true;
  sb.deskEdSync();
  assert.equal(getEl('deskEdAutoWrap').classList.contains('is-on'), true, 'deskEdAutoWrap highlights when checked');
  sb.deskEdApply(false);

  assert.deepEqual({ ...item1.adj }, { c: 16, s: 24 }, 'selected photo gets Crisp edit');
  assert.deepEqual({ ...sb.deskDefaultAdj }, { c: 16, s: 24 }, 'deskDefaultAdj saved for incoming photos');
  assert.equal(ls.get('pb_desk_default_adj_v1'), JSON.stringify({ c: 16, s: 24 }));
  assert.equal(getEl('deskQueueLookChip').hidden, false, 'Auto look chip shown when active');
  assert.equal(getEl('deskQueueLookChip').textContent, '🎨 Auto look: Crisp ×');
  assert.ok(broadcasts.some((b) => b.type === 'desk-default-adj' && b.adj && b.adj.c === 16), 'broadcasts default look across windows');

  // 4) Newly queued photo automatically gets Crisp
  sb.deskAdd({}, 'shot2.jpg', false);
  assert.equal(sb.deskQueue.length, 2);
  assert.deepEqual({ ...sb.deskQueue[1].adj }, { c: 16, s: 24 }, 'newly queued photo inherits auto look');

  // 5) Clearing auto look hides chip and leaves subsequent arrivals unedited
  sb.deskSaveDefaultAdj(null);
  assert.equal(getEl('deskQueueLookChip').hidden, true, 'chip hidden after clearing auto look');
  sb.deskAdd({}, 'shot3.jpg', false);
  assert.equal(sb.deskQueue[2].adj, null, 'subsequent photo arrives unedited after clearing auto look');
});

console.log('\n' + passed + ' test groups passed');
