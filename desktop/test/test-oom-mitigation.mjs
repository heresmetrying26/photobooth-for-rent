// Verifies all four OOM mitigation & diagnostics changes for Desktop 1.1.191:
//   1. Lighter tablet updates: previewCanvas is downscaled directly to <= 1800 px and encoded once via toBlob
//      (never full-res previewCanvas.toDataURL), unchanged _pbRev skips re-encoding on repeat result updates,
//      scratch canvases are freed (width = height = 0), and overlapping tabletBridgeSync() calls coalesce.
//   2. Memory tracker (desktop/lib/stability.mjs): 30 s sampling keeps lastAlive fresh, logs every 5 min or on
//      a +150 MB Tab jump, and reports the last pre-crash Tab size + peak when Windows already reaped Tab (0 MB).
//   3. OOM Safe Graphics guard (desktop/main.mjs): renderer 'oom' no longer counts toward recordGpuCrash()
//      so a memory stop cannot lock a laptop into Safe Graphics (CPU rendering) for 30 days.
//   4. Built booth.html: Desktop staggers GIF encoding behind active composite save and printing, bumps _pbRev
//      on every previewCanvas redraw/release, and skips throwaway full-res review toDataURL when only the tablet is open.
import { strict as assert } from 'node:assert';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createMemoryTracker } from '../lib/stability.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const BRIDGE_SRC = readFileSync(join(ROOT, 'protected', 'src', 'bridge', 'tablet-bridge.js'), 'utf8');
const MAIN_SRC = readFileSync(join(ROOT, 'desktop', 'main.mjs'), 'utf8');
const BOOTH_BUILT = readFileSync(join(ROOT, 'protected', 'booth.html'), 'utf8');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- 1. Lighter tablet updates (direct scale + _pbRev cache + scratch cleanup + sync coalescing) ----
{
  let seq = 0;
  const posts = [];
  const pushed = [];
  const drawn = [];
  const scratchLog = [];
  let blobCalls = 0;
  let fullResDataUrlCalls = 0;
  let postDelayMs = 0;

  const previewCanvas = {
    width: 4500,
    height: 3000,
    _pbRev: 1,
    style: { display: 'block' },
    toDataURL() {
      fullResDataUrlCalls++;
      throw new Error('full-resolution previewCanvas.toDataURL() must not be called when 2D canvas + toBlob exist');
    }
  };

  function makeScratchCanvas() {
    const rec = { w: 0, h: 0, maxW: 0, maxH: 0, released: false };
    scratchLog.push(rec);
    const cv = {
      get width() { return rec.w; },
      set width(v) { rec.w = v; if (v > rec.maxW) rec.maxW = v; if (v === 0 && rec.h === 0) rec.released = true; },
      get height() { return rec.h; },
      set height(v) { rec.h = v; if (v > rec.maxH) rec.maxH = v; if (rec.w === 0 && v === 0) rec.released = true; },
      style: {},
      classList: { add() { }, remove() { } },
      appendChild() { },
      getContext() {
        return {
          fillStyle: '',
          imageSmoothingEnabled: false,
          imageSmoothingQuality: '',
          fillRect() { },
          drawImage(src, _x, _y, w, h) { drawn.push({ src, w, h }); }
        };
      },
      toBlob(cb, type, q) {
        blobCalls++;
        const payload = Buffer.from('scaled-jpeg-' + rec.w + 'x' + rec.h + '-q' + q + '-rev' + previewCanvas._pbRev);
        const fakeBlob = { type, size: payload.length, arrayBuffer: async () => payload.buffer };
        setTimeout(() => cb(fakeBlob), 5);
      }
    };
    return cv;
  }

  const ctx = {
    console, setInterval: () => 0, clearInterval() { }, setTimeout, Promise, JSON, Array, Object, Math, Date, Number, String, Error,
    parseFloat, encodeURIComponent, AbortSignal,
    DESKTOP: true, USB_SHOT_MAX: 3000,
    window: {
      Uint8Array,
      pb4u: { bridge: { pushState: (p) => pushed.push(p), info: () => new Promise(() => { }), onStatus() { }, onAction() { }, camCmd() { }, sendEvent() { }, renew() { } } }
    },
    fetch: async (u) => {
      const m = /bridge-local\/media\/([^?]+)/.exec(String(u));
      if (m) {
        if (postDelayMs > 0) await wait(postDelayMs);
        const mySeq = ++seq;
        posts.push(m[1]);
        return { ok: true, json: async () => ({ seq: mySeq }) };
      }
      return { ok: false, json: async () => ({}) };
    },
    document: {
      body: { classList: { contains: () => false } },
      documentElement: { style: { getPropertyValue: () => '' } },
      getElementById: (id) => (id === 'galleryPopQr' ? { src: '' } : id === 'qrSectionTitle' ? { textContent: '' } : null),
      createElement: (tag) => (tag === 'canvas' ? makeScratchCanvas() : { style: {}, classList: { add() { }, remove() { } }, appendChild() { } })
    },
    guestWelcomeStyle: 'photo', readyOverlay: { classList: { contains: () => false } }, layoutEditorActive: false,
    state: 'result', shotCanvases: [{ w: 1 }, { w: 1 }, { w: 1 }, { w: 1 }], sess: null, welcomeOn: false, pickOpen: false,
    welcomeDataUrl: '', attractMode: 'poster', attractPlaylist: [], attractPosterUrl: '', attractPosterType: 'image', attractPlayIndex: 0, attractPosterFit: 'cover',
    welcomeBtnOn: false, welcomeGeo: null, bgGuestStream: () => null, liveFilterCss: () => '', currentDeviceId: 'canon-usb', mirrorPreview: () => true,
    previewCanvas,
    labelInput: { value: 'Event' }, currentDateLabel: () => 'DEC 15', currentBoxAspect: () => 1.5, camAspect: () => 1.5, camViewAspect: () => 1.5,
    shotBoxAspect: () => 1.5, stageShot: 0, liveFullOn: false,
    qrGuideSlotInfo: (el) => ({ label: (el.querySelector('.qr-caption') || {}).textContent || '', sub: [] }), qrNoteNow: () => '',
    qrResults: { querySelectorAll: () => ctx.__slots || [] }, __slots: [], printFirstHolding: false,
    filmTrack: { children: [] }, shotThumb: () => 'data:image/jpeg;base64,THUMB',
    pickKeys: [], pickGrid: { children: [] }, pickDesignMode: false, pickTierMode: false, pickTierFilter: null, pickBackAllowed: false, pickDesignsList: [], pickIdx: 0,
    retakeBtn: { hidden: true, textContent: 'Retake' }, doneBtn: { hidden: true, textContent: 'Done' },
    guestLooksOn: false, isTraditional: () => false, guestLookKeys: () => [], FILTER_LABELS: {}, guestLookOpen: false, filterKey: 'none',
    currentFolderLink: '', gvPrivate: () => false,
    printSection: { classList: { contains: () => false } }, printPrefs: { guestBtn: true, guestCopies: false, copies: 1, printFirst: false },
    printSize: '4x6', maxCopies: () => 3, printLimits: () => ({ se: 0, ev: 0 }), printQueued: 0, printTxt: (k) => k, noPrintSession: () => false,
    willAutoPrint: () => false, MAX_COPIES: 10, qrPopOn: false, hideQrOn: false, printing: false, autoPrint: false,
    qrPop: { phase: '' }, shareStationOn: false,
    layoutDef: () => ({ name: 'Frame' }), shotsNeeded: () => 4, readySub: { textContent: '' }, fx: { hands: '' }, countingDown: false,
    retakesAllowed: () => true, enumerateCameras: async () => { }, savedCamera: () => null, initCamera: async () => true, showToast() { },
    boothTrigger() { }, resetForNextGuest() { }, updateGuestStatus() { }, updateFullStage() { }, cameraSelect: { options: [], value: '' }, streamActive: false
  };
  vm.createContext(ctx);
  vm.runInContext(BRIDGE_SRC, ctx);
  ctx.tabletBridge.guestConnected = true;
  ctx.tabletBridge.port = 4321;

  // First push on the 4500x3000 result screen: scales directly to 1800x1200, encodes once, releases scratch canvas
  await ctx.buildAndPushTabletState();
  assert.equal(fullResDataUrlCalls, 0, 'never called full-res previewCanvas.toDataURL');
  assert.equal(drawn.length, 1, 'drew previewCanvas once');
  assert.deepEqual({ w: drawn[0].w, h: drawn[0].h }, { w: 1800, h: 1200 }, 'downscaled 4500x3000 -> 1800x1200');
  assert.equal(blobCalls, 1, 'encoded scaled JPEG once');
  assert.deepEqual(posts, ['result'], 'posted /media/result once');
  assert.equal(pushed[pushed.length - 1].resSrc, '/media/result?v=1');
  const usedScratch = scratchLog.filter((r) => r.maxW > 0);
  assert.equal(usedScratch.length, 1);
  assert.equal(usedScratch[0].released, true, 'scratch canvas released (width = height = 0)');

  // 10 more result-screen state pushes (QR updates, print status, etc.) with unchanged _pbRev: zero re-encodes
  for (let i = 0; i < 10; i++) {
    ctx.printing = (i % 2 === 1);
    await ctx.buildAndPushTabletState();
  }
  assert.equal(drawn.length, 1, '10 repeat result updates did 0 extra canvas draws');
  assert.equal(blobCalls, 1, '10 repeat result updates did 0 extra JPEG encodes');
  assert.equal(posts.length, 1, '10 repeat result updates did 0 extra /media/result uploads');
  assert.equal(pushed[pushed.length - 1].resSrc, '/media/result?v=1', 'cached URL reused');

  // Next guest / retake bumps _pbRev -> scales and uploads fresh picture
  previewCanvas._pbRev = 2;
  await ctx.buildAndPushTabletState();
  assert.equal(drawn.length, 2, 'rev 2 redrew scaled canvas');
  assert.equal(blobCalls, 2, 'rev 2 encoded scaled JPEG');
  assert.equal(posts.length, 2, 'rev 2 posted new /media/result');
  assert.equal(pushed[pushed.length - 1].resSrc, '/media/result?v=2');

  // Overlapping tabletBridgeSync() calls coalesce via syncInFlight + syncDirty
  postDelayMs = 40;
  previewCanvas._pbRev = 3;
  const beforePushes = pushed.length;
  ctx.tabletBridgeSync();
  await wait(25); // first build is now in flight (awaiting 40ms POST)
  ctx.printing = true;
  ctx.tabletBridgeSync();
  ctx.printing = false;
  ctx.tabletBridgeSync();
  await wait(160);
  assert.equal(pushed.length - beforePushes, 2, 'coalesced burst into at most 1 in-flight + 1 trailing dirty push');
  assert.equal(pushed[pushed.length - 1].printBusy, false, 'trailing state reflected final printBusy=false');

  // Stalled syncInFlight (>10 s old) does not deadlock future tabletBridgeSync() calls
  postDelayMs = 0;
  ctx.tabletBridge.syncInFlight = true;
  ctx.tabletBridge.syncStartedAt = Date.now() - 12000;
  const beforeRecover = pushed.length;
  ctx.tabletBridgeSync();
  await wait(80);
  assert(pushed.length > beforeRecover, 'stale syncInFlight (>10 s) recovered automatically');
  console.log('PASS: lighter tablet updates (direct <=1800px scale, _pbRev cache, scratch cleanup, sync coalescing + watchdog)');
}

// ---- 2. Memory tracker (periodic logging, +150 MB peak jump, OOM last-before-stop) ----
{
  let fakeNow = 100000;
  let sysMem = { free: 4200 * 1024, total: 7515 * 1024 };
  let metrics = [
    { type: 'Browser', memory: { workingSetSize: 220 * 1024 } },
    { type: 'GPU', memory: { workingSetSize: 110 * 1024 } },
    { type: 'Tab', memory: { workingSetSize: 380 * 1024, privateBytes: 440 * 1024 } }
  ];
  const tracker = createMemoryTracker({
    getSystemMemoryInfo: () => sysMem,
    getAppMetrics: () => metrics,
    now: () => fakeNow,
    logIntervalMs: 5 * 60 * 1000,
    peakStepMB: 150
  });

  // First live sample emits baseline
  const l1 = tracker.tick();
  assert(l1 && l1.startsWith('[memory] tab 380 MB (priv 440 MB, peak 380 MB)'), 'baseline line: ' + l1);

  // 30 s later, small change -> silent in camera.log, but lastAlive refreshed
  fakeNow += 30000;
  metrics[2] = { type: 'Tab', memory: { workingSetSize: 420 * 1024, privateBytes: 490 * 1024 } };
  assert.equal(tracker.tick(), null, 'steady 30 s tick stays silent');
  assert.equal(tracker.state().lastAlive.tabMB, 420);

  // 30 s later, +150 MB spike -> logs immediately without waiting 5 min
  fakeNow += 30000;
  metrics[2] = { type: 'Tab', memory: { workingSetSize: 560 * 1024, privateBytes: 630 * 1024 } };
  sysMem = { free: 3800 * 1024, total: 7515 * 1024 };
  const l2 = tracker.tick();
  assert(l2 && l2.includes('tab 560 MB') && l2.includes('peak 560 MB'), 'spike logged immediately: ' + l2);

  // 5 min later, steady -> periodic line emitted
  fakeNow += 5 * 60 * 1000;
  const l3 = tracker.tick();
  assert(l3 && l3.includes('tab 560 MB'), 'periodic 5 min line emitted: ' + l3);

  // 14 s later, Tab spikes higher at last sample (1480 MB) then dies (Tab 0 MB, Windows freed RAM)
  fakeNow += 10000;
  metrics[2] = { type: 'Tab', memory: { workingSetSize: 1480 * 1024, privateBytes: 1820 * 1024 } };
  sysMem = { free: 2610 * 1024, total: 7515 * 1024 };
  tracker.tick();
  fakeNow += 14000;
  metrics[2] = { type: 'Tab', memory: { workingSetSize: 0, privateBytes: 0 } };
  sysMem = { free: 4067 * 1024, total: 7515 * 1024 };
  const crash = tracker.formatCrashSnapshot({ resetAlive: true });
  assert(crash.includes('Tab 0 MB'), 'crash line still includes immediate metrics: ' + crash);
  assert(crash.includes('last before stop 14s ago: tab 1480 MB, priv 1820 MB, peak 1480 MB, laptop 2610 MB free'), 'crash line includes pre-stop Tab size + peak: ' + crash);
  assert.equal(tracker.state().lastAlive, null, 'lastAlive reset after crash for the reloaded renderer');
  assert.equal(tracker.state().peakTabMB, 0, 'peakTabMB reset for the reloaded renderer');

  // Windows kernel peakWorkingSetSize catches a brief spike between ticks, and dual-window OOM (one Tab dies, one survives) still logs last-before-stop
  fakeNow += 30000;
  metrics = [
    { type: 'Browser', memory: { workingSetSize: 220 * 1024 } },
    { type: 'Tab', memory: { workingSetSize: 400 * 1024, peakWorkingSetSize: 1650 * 1024, privateBytes: 500 * 1024 } },
    { type: 'Tab', memory: { workingSetSize: 150 * 1024, peakWorkingSetSize: 180 * 1024, privateBytes: 170 * 1024 } }
  ];
  const lPeak = tracker.tick();
  assert(lPeak && lPeak.includes('peak 1830 MB'), 'kernel peakWorkingSetSize captured in baseline/spike: ' + lPeak);
  fakeNow += 8000;
  metrics = [
    { type: 'Browser', memory: { workingSetSize: 220 * 1024 } },
    { type: 'Tab', memory: { workingSetSize: 0, privateBytes: 0 } },
    { type: 'Tab', memory: { workingSetSize: 150 * 1024, privateBytes: 170 * 1024 } }
  ];
  const dualCrash = tracker.formatCrashSnapshot({ resetAlive: true });
  assert(dualCrash.includes('last before stop 8s ago: tab 550 MB') && dualCrash.includes('peak 1830 MB'), 'dual-Tab OOM logs last-before-stop + kernel peak: ' + dualCrash);
  console.log('PASS: memory tracker (baseline, silent 30s refresh, +150 MB spike, 5 min periodic, OOM last-before-stop, kernel peak & dual-Tab)');
}

// ---- 3. OOM Safe Graphics guard & memory tracker wiring in desktop/main.mjs ----
{
  const goneIdx = MAIN_SRC.indexOf("on('render-process-gone'");
  assert(goneIdx > 0, 'render-process-gone handler exists in desktop/main.mjs');
  const goneBlock = MAIN_SRC.slice(goneIdx, goneIdx + 1200);
  assert(!/reason\s*===\s*'crashed'\s*\|\|\s*reason\s*===\s*'oom'/.test(goneBlock), 'OOM must not be passed to recordGpuCrash()');
  assert(/if\s*\(\s*reason\s*===\s*'crashed'\s*\)\s*\{[\s\S]{0,240}recordGpuCrash\(/.test(goneBlock), 'crashed still calls recordGpuCrash()');
  assert(MAIN_SRC.includes('createMemoryTracker('), 'main.mjs wires createMemoryTracker');
  assert(MAIN_SRC.includes('clearInterval(memTimer)'), 'cleanupForExit clears memTimer');
  console.log('PASS: desktop/main.mjs OOM Safe Graphics guard & memory tracker lifecycle');
}

// ---- 4. Built protected/booth.html: Desktop GIF stagger, _pbRev bumps, tablet-only review skip ----
{
  const gifIdx = BOOTH_BUILT.indexOf('async function gifJobBody(');
  assert(gifIdx > 0, 'gifJobBody present in built booth.html');
  const gifHead = BOOTH_BUILT.slice(gifIdx, gifIdx + 3200);
  assert(gifHead.includes("var gifOnLaptop = typeof DESKTOP !== 'undefined' && DESKTOP;") && gifHead.includes("if (IS_IOS_APP || pbLowMemDevice() || serialHeavy || gifOnLaptop) {"), 'Desktop (and 8 GB / Safe Graphics laptops) stagger GIF behind composite save and printing');
  assert(gifHead.includes('var gifPrintGap = (IS_IOS_APP || pbLowMemDevice()) ? 2500 : 250;'), '2500ms iOS AirPrint cooldown stays iOS/lowMem-only (other devices wait 250 ms at most)');
  assert(BOOTH_BUILT.includes('function pbBumpCanvasRev('), 'pbBumpCanvasRev built into booth.html');
  assert(BOOTH_BUILT.includes('tabletBridgeUploadCanvas('), 'tabletBridgeUploadCanvas built into booth.html');
  assert(BOOTH_BUILT.includes("guestCall('review', localGuestOpen() ? previewCanvas.toDataURL('image/jpeg', 0.85) : '')"), 'reviewOnce / guestPickLook skip full-res toDataURL when only tablet is open');
  console.log('PASS: built protected/booth.html verified (GIF stagger, _pbRev, tablet canvas upload)');
}

console.log('OK: all OOM mitigation & diagnostics checks passed');
