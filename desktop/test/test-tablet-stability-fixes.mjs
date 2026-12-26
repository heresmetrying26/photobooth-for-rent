// Regression tests for tablet-bridge, guest-bridge, relaunch/shutdown, and canvas cleanup stability fixes.
import { strict as assert } from 'node:assert';
import http from 'node:http';
import net from 'node:net';
import vm from 'node:vm';
import { EventEmitter } from 'node:events';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  initBridge,
  getBridgeInfo,
  attachBridgeUpgrade,
  handleBridgeHttp,
  setBridgeMedia,
  pushBridgeState,
  sendBridgeEvent,
  waitLatestFrame,
  closeBridgeSockets,
  MAX_MEDIA_ITEMS,
  MAX_MEDIA_BYTES,
  MAX_WS_BUFFERED
} from '../lib/guest-bridge.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const BRIDGE_SRC = readFileSync(join(ROOT, 'protected', 'src', 'bridge', 'tablet-bridge.js'), 'utf8');
const MAIN_SRC = readFileSync(join(ROOT, 'desktop', 'main.mjs'), 'utf8');
const PHOTOS_SRC = readFileSync(join(ROOT, 'desktop', 'lib', 'photos.mjs'), 'utf8');
const UPDATER_SRC = readFileSync(join(ROOT, 'desktop', 'lib', 'updater.mjs'), 'utf8');
const BOOTH_BUILT = readFileSync(join(ROOT, 'protected', 'booth.html'), 'utf8');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function makeTrackedCanvas({ onDraw, onToBlob } = {}) {
  const rec = { w: 0, h: 0, widthSets: 0, heightSets: 0, draws: [], released: false };
  const cv = {
    _rec: rec,
    style: { display: 'none' },
    classList: { add() { }, remove() { } },
    appendChild() { },
    get width() { return rec.w; },
    set width(v) { rec.w = v; rec.widthSets++; if (v === 0 && rec.h === 0) rec.released = true; },
    get height() { return rec.h; },
    set height(v) { rec.h = v; rec.heightSets++; if (rec.w === 0 && v === 0) rec.released = true; },
    getContext() {
      return {
        drawImage(src, _x, _y, w, h) {
          rec.draws.push({ src, w, h });
          if (onDraw) onDraw(src, w, h);
        }
      };
    },
    toBlob(cb, type, q) {
      if (onToBlob) return onToBlob(cb, type, q, rec);
      cb({ type, size: 16 });
    },
    captureStream() {
      const track = { stop() { }, dispatchEvent() { } };
      return { getVideoTracks: () => [track] };
    }
  };
  return cv;
}

function loadBridgeSandbox(extra = {}) {
  let actionHandler = null;
  const ctx = {
    console,
    setTimeout, clearTimeout,
    setInterval: () => 1,
    clearInterval() { },
    Promise, JSON, Array, Object, Math, Date, Number, String, Error, RegExp, Event,
    parseFloat, encodeURIComponent, AbortSignal, isFinite,
    DESKTOP: true, USB_SHOT_MAX: 3000, wait,
    window: {
      Uint8Array,
      pb4u: {
        bridge: {
          pushState() { },
          info: () => new Promise(() => { }),
          onStatus() { },
          onAction(fn) { actionHandler = fn; },
          camCmd() { },
          sendEvent() { },
          renew() { }
        }
      }
    },
    document: {
      body: { classList: { contains: () => false } },
      documentElement: { style: { getPropertyValue: () => '' } },
      getElementById: () => null,
      createElement: () => makeTrackedCanvas()
    },
    guestWelcomeStyle: 'photo',
    readyOverlay: { classList: { contains: () => false } },
    readySub: { textContent: '' },
    layoutEditorActive: false,
    state: 'idle',
    sess: null,
    shotCanvases: [],
    pickOpen: false,
    pickDesignMode: false,
    pickKeys: [],
    pickIdx: 0,
    pickBackAllowed: false,
    pickTierMode: false,
    pickTierFilter: '',
    LAYOUT_DEFS: {},
    pickName: (k) => k,
    pickTitleText: () => '',
    pickSubText: () => '',
    layoutThumbUrl: () => 'data:image/jpeg;base64,AA==',
    welcomeOn: false, welcomeDataUrl: '', attractMode: 'card', attractPlaylist: [], attractPosterUrl: '', attractPosterType: '', attractPlayIndex: 0, welcomeGeo: null,
    currentDeviceId: 'dslr',
    liveFilterCss: () => '',
    qrPopOn: false, hideQrOn: false, shareStationOn: false, printFirstHolding: false,
    qrGuideSlotInfo: (el) => ({ label: (el.querySelector('.qr-caption') || {}).textContent || '', sub: [] }), qrNoteNow: () => '',
    qrResults: { querySelectorAll: () => [] },
    filmTrack: { children: [] },
    shotThumb: () => '',
    currentBoxAspect: () => 0.8,
    camAspect: () => 1.5,
    shotsNeeded: () => 1,
    layoutDef: () => ({ name: 'Test' }),
    countingDown: false,
    guestLooksOn: false, isTraditional: () => true, guestLookOpen: false, filterKey: 'none', FILTER_LABELS: { none: 'Normal' },
    currentFolderLink: '', gvPrivate: () => true,
    mirrorPreview: () => false, currentDateLabel: () => '', labelInput: { value: '' },
    retakeBtn: { hidden: true, textContent: 'Retake' }, doneBtn: { hidden: true, textContent: 'Done' },
    printSection: { classList: { contains: () => true } },
    printPrefs: { guestBtn: false, copies: 1 }, printSize: '', autoPrint: false, printing: false, printQueued: 0,
    previewCanvas: { width: 0, height: 0, style: { display: 'none' } },
    ...extra
  };
  vm.runInNewContext(BRIDGE_SRC, ctx);
  ctx._getActionHandler = () => actionHandler;
  return ctx;
}

// ---- 1. syncRemoteFrameToBridge: no per-tick resize, 1080p LUT downscale, AbortSignal, stop cleanup ----
{
  let intervalFn = null;
  let cleared = 0;
  let remotePosts = 0;
  let lastSignal = null;
  let pendingBlobCb = null;
  let lutDirectBlobs = 0;
  const created = [];
  let camSrc = { videoWidth: 1280, videoHeight: 960 };
  const lutCanvas = {
    width: 1080, height: 720,
    style: { display: 'none' },
    toBlob() { lutDirectBlobs++; }
  };

  const ctx = loadBridgeSandbox({
    setInterval(fn) { intervalFn = fn; return 42; },
    clearInterval(id) { if (id === 42) cleared++; },
    camFrameSource: () => camSrc,
    lutLive: { canvas: lutCanvas },
    document: {
      body: { classList: { contains: () => false } },
      documentElement: { style: { getPropertyValue: () => '' } },
      getElementById: () => null,
      createElement(tag) {
        const cv = makeTrackedCanvas({
          onToBlob(cb) { pendingBlobCb = () => cb({ type: 'image/jpeg', size: 64 }); }
        });
        if (tag === 'canvas') created.push(cv);
        return cv;
      }
    },
    fetch: async (u, init) => {
      assert.ok(String(u).endsWith('/media/remoteFrame'));
      lastSignal = init && init.signal;
      remotePosts++;
      return { ok: true, json: async () => ({ seq: remotePosts }) };
    }
  });
  ctx.tabletBridge.guestConnected = true;
  ctx.tabletBridge.port = 47777;

  ctx.syncRemoteFrameToBridge(true, false);
  assert.ok(intervalFn, 'remote frame interval started');

  // 3 ticks at the same 1280x960 resolution -> scaled to 720x540, width/height assigned only ONCE
  for (let i = 0; i < 3; i++) {
    intervalFn();
    assert.ok(pendingBlobCb, 'toBlob queued on tick ' + i);
    const cb = pendingBlobCb; pendingBlobCb = null;
    cb();
    await wait(5);
  }
  assert.equal(created.length, 1, 'reuses a single bridgeRemoteCanvas');
  assert.equal(created[0]._rec.w, 720);
  assert.equal(created[0]._rec.h, 540);
  assert.equal(created[0]._rec.widthSets, 1, 'width is not reassigned on same-size ticks');
  assert.equal(created[0]._rec.heightSets, 1, 'height is not reassigned on same-size ticks');
  assert.equal(remotePosts, 3);
  assert.ok(lastSignal && typeof lastSignal.aborted === 'boolean', 'remoteFrame POST includes AbortSignal');

  // 1080x720 LUT WebGL canvas -> downscaled through bridgeRemoteCanvas to 720x480, never direct lutCanvas.toBlob
  lutCanvas.style.display = 'block';
  intervalFn();
  assert.equal(lutDirectBlobs, 0, 'must not call toBlob directly on >720px LUT WebGL canvas');
  assert.equal(created[0]._rec.w, 720);
  assert.equal(created[0]._rec.h, 480);
  assert.equal(created[0]._rec.widthSets, 2, 'resizes once when dimensions change');
  const lateCb = pendingBlobCb; pendingBlobCb = null;

  // Stop while toBlob is in flight -> canvas released, late callback ignored
  ctx.syncRemoteFrameToBridge(false, false);
  assert.equal(cleared, 1);
  assert.equal(created[0]._rec.w, 0);
  assert.equal(created[0]._rec.h, 0);
  assert.equal(ctx.tabletBridge.bgSending, false);
  lateCb();
  await wait(5);
  assert.equal(remotePosts, 3, 'late toBlob callback after stop must not POST');
  console.log('PASS: syncRemoteFrameToBridge (no per-tick resize, LUT 720px cap, AbortSignal, stop cleanup)');
}

// ---- 2. tabletUploadMediaNow includes AbortSignal and recovers on rejection ----
{
  let seenSignal = null;
  const ctx = loadBridgeSandbox({
    fetch: async (u, init) => {
      if (String(u).startsWith('data:')) return { blob: async () => ({ type: 'image/png', size: 8 }) };
      seenSignal = init && init.signal;
      throw new Error('aborted');
    }
  });
  ctx.tabletBridge.port = 47777;
  const out = await ctx.tabletBridgeUploadMedia('welcome', 'data:image/png;base64,AA==', 'image/png', 0);
  assert.equal(out, '');
  assert.ok(seenSignal && typeof seenSignal.aborted === 'boolean', 'tabletUploadMediaNow POST includes AbortSignal');
  assert.equal(ctx.tabletBridge.mediaUploading.welcome, undefined, 'mediaUploading cleared after failure');
  console.log('PASS: tabletUploadMediaNow AbortSignal & failure cleanup');
}

// ---- 3. openTabletCameraStream releases canvas on stop and closes ImageBitmap on drawImage error ----
{
  let bmpClosed = 0;
  let streamCanvas = null;
  let frameCalls = 0;
  const ctx = loadBridgeSandbox({
    document: {
      body: { classList: { contains: () => false } },
      documentElement: { style: { getPropertyValue: () => '' } },
      getElementById: () => null,
      createElement() {
        streamCanvas = makeTrackedCanvas({
          onDraw() { throw new Error('draw boom'); }
        });
        return streamCanvas;
      }
    },
    createImageBitmap: async () => ({
      width: 640, height: 480,
      close() { bmpClosed++; }
    }),
    fetch: async () => {
      frameCalls++;
      if (frameCalls === 1) return { status: 200, headers: { get: () => '1' }, blob: async () => ({}) };
      await wait(50);
      return { status: 204, headers: { get: () => '1' } };
    }
  });
  ctx.tabletBridge.camConnected = true;
  ctx.tabletBridge.port = 47777;
  const stream = ctx.openTabletCameraStream();
  await wait(25);
  assert.equal(bmpClosed, 1, 'ImageBitmap closed even when drawImage throws');
  stream.getVideoTracks()[0].stop();
  assert.equal(streamCanvas._rec.w, 0, 'stream canvas width zeroed on stop');
  assert.equal(streamCanvas._rec.h, 0, 'stream canvas height zeroed on stop');
  console.log('PASS: openTabletCameraStream canvas & ImageBitmap cleanup');
}

// ---- 4. pickOpen bounds concurrent layout thumbnail uploads to <= 3 ----
{
  let inFlight = 0;
  let maxInFlight = 0;
  const pushed = [];
  const ctx = loadBridgeSandbox({
    pickOpen: true,
    pickKeys: ['k0', 'k1', 'k2', 'k3', 'k4', 'k5', 'k6'],
    layoutThumbUrl: (k) => 'data:image/jpeg;base64,' + Buffer.from(k).toString('base64'),
    window: {
      Uint8Array,
      pb4u: {
        bridge: {
          pushState(p) { pushed.push(p); },
          info: () => new Promise(() => { }),
          onStatus() { }, onAction() { }, camCmd() { }, sendEvent() { }, renew() { }
        }
      }
    },
    fetch: async (u) => {
      if (String(u).startsWith('data:')) return { blob: async () => ({ type: 'image/jpeg', size: 12 }) };
      inFlight++;
      if (inFlight > maxInFlight) maxInFlight = inFlight;
      await wait(15);
      inFlight--;
      return { ok: true, json: async () => ({ seq: 1 }) };
    }
  });
  ctx.tabletBridge.guestConnected = true;
  ctx.tabletBridge.port = 47777;
  await ctx.buildAndPushTabletState();
  assert.ok(maxInFlight > 1 && maxInFlight <= 3, 'expected concurrency 2..3, got ' + maxInFlight);
  assert.deepEqual(pushed[0].layouts.map((x) => x.k), ['k0', 'k1', 'k2', 'k3', 'k4', 'k5', 'k6'], 'layout order preserved');
  console.log('PASS: pickOpen bounded thumbnail upload concurrency (max ' + maxInFlight + ')');
}

// ---- 5. Tablet deleteSession releases shotCanvases before clearing ----
{
  const events = [];
  const s1 = { id: 1 }, s2 = { id: 2 };
  const ctx = loadBridgeSandbox({
    state: 'result',
    qrGeneration: 1,
    shotCanvases: [s1, s2],
    pbReleaseShotList(arr) { events.push(['release', arr.map((x) => x.id)]); },
    resetForNextGuest() { events.push(['reset', ctx.shotCanvases.length]); }
  });
  ctx._getActionHandler()({ action: 'deleteSession' });
  assert.deepEqual(events, [['release', [1, 2]], ['reset', 0]], 'pbReleaseShotList runs before shotCanvases is cleared');
  console.log('PASS: tablet deleteSession releases shotCanvases');
}

// ---- 6. guest-bridge.mjs: mediaStore byte cap + LRU, WS backpressure, closeBridgeSockets, aborted POST, upgrade error ----
{
  assert.ok(MAX_MEDIA_ITEMS === 60 && MAX_MEDIA_BYTES > 0 && MAX_WS_BUFFERED > 0);
  closeBridgeSockets();
  let port = 0;
  initBridge({ getPort: () => port, maxMediaBytes: 1000, maxWsBuffered: 64 });
  const tok = getBridgeInfo().token;

  const srv = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    handleBridgeHttp(req, res, url).catch(() => { try { res.end(); } catch { } });
  });
  attachBridgeUpgrade(srv);
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  port = srv.address().port;

  try {
    // Byte cap + LRU: insert a (400), b (400), touch a (400), insert c (400) -> b evicted, a & c remain
    setBridgeMedia('a', 'image/jpeg', Buffer.alloc(400, 1));
    setBridgeMedia('b', 'image/jpeg', Buffer.alloc(400, 2));
    setBridgeMedia('a', 'image/jpeg', Buffer.alloc(400, 3)); // refresh LRU order
    setBridgeMedia('c', 'image/jpeg', Buffer.alloc(400, 4));
    const statusOf = async (slot) => (await fetch(`http://127.0.0.1:${port}/bridge/${tok}/media/${slot}`)).status;
    assert.equal(await statusOf('b'), 404, 'oldest slot b evicted by byte cap');
    assert.equal(await statusOf('a'), 200, 'recently updated slot a kept');
    assert.equal(await statusOf('c'), 200, 'newest slot c kept');

    // Single oversized slot (> maxMediaBytes) is kept while evicting others
    setBridgeMedia('big', 'video/mp4', Buffer.alloc(1500, 5));
    assert.equal(await statusOf('big'), 200, 'single oversized newest slot kept');
    assert.equal(await statusOf('a'), 404);
    assert.equal(await statusOf('c'), 404);

    // Upgrade early error listener (no uncaught error on 403 socket error)
    const fakeSock = new EventEmitter();
    fakeSock.destroyed = false;
    fakeSock.write = () => { fakeSock.emit('error', new Error('EPIPE')); };
    fakeSock.destroy = () => { fakeSock.destroyed = true; };
    srv.emit('upgrade', { url: '/bridge/wrongtoken/ws', headers: {} }, fakeSock);
    assert.equal(fakeSock.destroyed, true);

    // WS backpressure via fake upgraded guest socket + healthy socket
    const makeFakeWsSock = (writableLength) => {
      const s = new EventEmitter();
      s.destroyed = false;
      s.writable = true;
      s.writableLength = writableLength;
      s.writes = [];
      s.setNoDelay = () => { };
      s.setKeepAlive = () => { };
      s.write = (buf) => { s.writes.push(buf); return true; };
      s.end = () => { s.writable = false; };
      s.destroy = () => { s.destroyed = true; s.writable = false; };
      return s;
    };
    const key = randomBytes(16).toString('base64');
    const acceptCheck = createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    const slowSock = makeFakeWsSock(100); // > maxWsBuffered (64)
    const fastSock = makeFakeWsSock(0);
    srv.emit('upgrade', { url: `/bridge/${tok}/ws?role=guest`, headers: { 'sec-websocket-key': key } }, slowSock);
    srv.emit('upgrade', { url: `/bridge/${tok}/ws?role=guest`, headers: { 'sec-websocket-key': key } }, fastSock);
    assert.ok(String(fastSock.writes[0]).includes(acceptCheck));
    const slowBefore = slowSock.writes.length;
    const fastBefore = fastSock.writes.length;
    const sent = sendBridgeEvent({ type: 'tick', num: '3' });
    assert.equal(sent, 1, 'only healthy socket receives event under backpressure');
    assert.equal(slowSock.writes.length, slowBefore, 'congested socket skipped');
    assert.equal(fastSock.writes.length, fastBefore + 1, 'healthy socket written');
    pushBridgeState({ msg: 'Hi' });
    assert.equal(slowSock.writes.length, slowBefore, 'congested socket skipped on state push');
    assert.equal(fastSock.writes.length, fastBefore + 2, 'healthy socket received state push');

    // Aborted POST body rejects cleanly without storing truncated entry
    await new Promise((resolve) => {
      const raw = net.createConnection({ host: '127.0.0.1', port }, () => {
        raw.write(
          `POST /bridge-local/media/partial HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nContent-Type: image/jpeg\r\nContent-Length: 5000\r\n\r\nabcd`
        );
        setTimeout(() => { raw.destroy(); resolve(); }, 25);
      });
    });
    await wait(30);
    assert.equal(await statusOf('partial'), 404, 'aborted POST must not store partial media');

    // closeBridgeSockets destroys sockets, wakes frameWaiters, clears mediaStore
    const waiterP = waitLatestFrame(0, 1500);
    closeBridgeSockets();
    assert.equal(slowSock.destroyed, true);
    assert.equal(fastSock.destroyed, true);
    assert.equal(await statusOf('big'), 404, 'closeBridgeSockets clears mediaStore');
    await waiterP;
    console.log('PASS: guest-bridge.mjs (mediaStore byte cap/LRU, backpressure, upgrade error, aborted POST, closeBridgeSockets)');
  } finally {
    closeBridgeSockets();
    try { srv.closeAllConnections(); } catch { }
    await new Promise((r) => srv.close(() => r()));
  }
}

// ---- 7. Desktop wiring & built booth.html ----
{
  assert.ok(PHOTOS_SRC.includes('closeBridgeSockets()') && PHOTOS_SRC.includes('closeAllConnections'), 'stopShareServer tears down WS and HTTP connections');
  const relaunches = [...MAIN_SRC.matchAll(/app\.relaunch\(/g)];
  assert.equal(relaunches.length, 3, 'expected 3 app.relaunch call sites');
  for (const m of relaunches) {
    const before = MAIN_SRC.slice(Math.max(0, m.index - 120), m.index);
    assert.ok(before.includes('app.releaseSingleInstanceLock()'), 'app.releaseSingleInstanceLock() precedes every app.relaunch()');
  }
  assert.ok(/initBridge\(\{[\s\S]{0,400}writeCamLogAsync\(m\)/.test(MAIN_SRC), 'initBridge logs forwarded to camera.log');
  assert.ok(/initHotspot\(\{[\s\S]{0,400}writeCamLogAsync\('\[hotspot\] ' \+ m\)/.test(MAIN_SRC), 'initHotspot logs forwarded to camera.log');
  assert.ok(/initUpdater\(\{[^}]*beforeInstall/.test(UPDATER_SRC) && /if \(!runInstaller\(true\)\) return false;\s*try \{ if \(typeof cfg\.beforeInstall === 'function'\) cfg\.beforeInstall\(\); \}/.test(UPDATER_SRC), 'updater.mjs honors beforeInstall');
  assert.ok(BOOTH_BUILT.includes('var _rot = rotateCameraShotCanvas(c);') && BOOTH_BUILT.includes('if (_rot !== c) pbReleaseCanvas(c);'), 'built booth releases unrotated shot canvas');
  assert.ok(BOOTH_BUILT.includes('if (typeof pbReleaseShotList === \'function\') pbReleaseShotList(shotCanvases);'), 'built booth releases shotCanvases on deleteSession');
  assert.ok(BOOTH_BUILT.includes('if (bridgeRemoteCanvas.width !== tw || bridgeRemoteCanvas.height !== th)'), 'built booth includes updated syncRemoteFrameToBridge');
  console.log('PASS: desktop wiring & built booth.html verified');
}

console.log('OK: all tablet stability fixes verified');
