// Tests for "Wait for the print before showing the QR" real print-completion tracking
// and slow-print double-checking across Windows spooler, macOS CUPS, Direct IPP,
// LAN Print Station, Android/iOS native bridges, and the assembled booth UI state machine.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { checkIppJobStatus, ippBlockingError } from '../lib/netprinters.mjs';
import { _helperTest } from '../lib/helper.mjs';
import { createWinPrintWorker } from '../lib/winprint-worker.mjs';
import { initLanStation, handleLanStationHttp, getLanStationInfo } from '../lib/lan-print-station.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const BOOTH_HTML = readFileSync(join(ROOT, 'protected', 'booth.html'), 'utf8');
const ANDROID_KT = readFileSync(join(ROOT, 'android', 'app', 'src', 'main', 'java', 'com', 'photobooth4u', 'booth', 'NetPrintBridge.kt'), 'utf8');
const IOS_SWIFT = readFileSync(join(ROOT, 'ios', 'photobooth4u', 'ViewController.swift'), 'utf8');

let passed = 0;
async function test(name, fn) {
  await fn();
  console.log('PASS:', name);
  passed++;
}

// Helper to build a minimal IPP 2.0 response packet for unit-testing checkIppJobStatus
function buildIppReply(statusCode, attrs) {
  const parts = [Buffer.from([0x02, 0x00, (statusCode >> 8) & 0xff, statusCode & 0xff, 0, 0, 0, 1, 0x01])];
  parts.push(Buffer.from([0x02])); // job/printer group tag
  for (const { tag, name, val } of attrs) {
    const nb = Buffer.from(name, 'utf8');
    let vb;
    if (tag === 0x23) {
      vb = Buffer.alloc(4);
      vb.writeInt32BE(val, 0);
    } else {
      vb = Buffer.from(String(val), 'utf8');
    }
    const hdr = Buffer.alloc(3);
    hdr[0] = tag;
    hdr.writeUInt16BE(nb.length, 1);
    const vlen = Buffer.alloc(2);
    vlen.writeUInt16BE(vb.length, 0);
    parts.push(hdr, nb, vlen, vb);
  }
  parts.push(Buffer.from([0x03]));
  return Buffer.concat(parts);
}

// 1. macOS CUPS lpstat parser
await test('macOS CUPS parseCupsJobStatus: printing, spoolingOnly, idle, and blocking faults', async () => {
  const { parseCupsJobStatus } = _helperTest;

  const printing = parseCupsJobStatus(
    'DNP_DS_RX1-42 user 123456 Thu Dec 3 16:00:00 2026\n',
    'printer DNP_DS_RX1 now printing DNP_DS_RX1-42.  enabled since Thu Dec 3 15:00:00 2026\n',
    { cupsJobId: 'DNP_DS_RX1-42' }
  );
  assert.equal(printing.state, 'printing');
  assert.equal(printing.spoolingOnly, false);
  assert.equal(printing.hasMatching, true);

  const queuedOnly = parseCupsJobStatus(
    'DNP_DS_RX1-42 user 123456 Thu Dec 3 16:00:00 2026\n',
    'printer DNP_DS_RX1 is idle.  enabled since Thu Dec 3 15:00:00 2026\n',
    { cupsJobId: 'DNP_DS_RX1-42' }
  );
  assert.equal(queuedOnly.state, 'printing');
  assert.equal(queuedOnly.spoolingOnly, true);

  const done = parseCupsJobStatus(
    '',
    'printer DNP_DS_RX1 is idle.  enabled since Thu Dec 3 15:00:00 2026\n',
    { cupsJobId: 'DNP_DS_RX1-42' }
  );
  assert.equal(done.state, 'idle');
  assert.equal(done.jobs, 0);

  const paperOut = parseCupsJobStatus(
    'DNP_DS_RX1-42 user 123456 Thu Dec 3 16:00:00 2026\n',
    'printer DNP_DS_RX1 now printing DNP_DS_RX1-42.\n\tAlerts: media-empty-error\n',
    { cupsJobId: 'DNP_DS_RX1-42' }
  );
  assert.equal(paperOut.state, 'error');
  assert.equal(paperOut.error, 'Out of paper');

  const waitingOnlyOnDoubleCheck = parseCupsJobStatus(
    'Epson_L8050-9 user 123456 Thu Dec 3 16:00:00 2026\n',
    'printer Epson_L8050 now printing Epson_L8050-9.\n\tWaiting for printer to become available.\n',
    { cupsJobId: 'Epson_L8050-9', doubleCheck: false }
  );
  assert.equal(waitingOnlyOnDoubleCheck.state, 'printing');

  const waitingCaughtOnDoubleCheck = parseCupsJobStatus(
    'Epson_L8050-9 user 123456 Thu Dec 3 16:00:00 2026\n',
    'printer Epson_L8050 now printing Epson_L8050-9.\n\tWaiting for printer to become available.\n',
    { cupsJobId: 'Epson_L8050-9', doubleCheck: true }
  );
  assert.equal(waitingCaughtOnDoubleCheck.state, 'error');
  assert.match(waitingCaughtOnDoubleCheck.error, /Waiting for printer/i);
});

// 2. Direct IPP checkIppJobStatus & ippBlockingError
await test('Direct IPP checkIppJobStatus & ippBlockingError classify printing, idle, purged, and faults', async () => {
  assert.equal(ippBlockingError(4, ['marker-supply-low-warning'], false), '');
  assert.equal(ippBlockingError(4, ['media-empty-error'], false), 'Out of paper');
  assert.equal(ippBlockingError(5, ['none'], false), 'Printer stopped — check paper and ink');

  const makeMockTransport = (jobReply, printerReply) => ({
    baseUri: 'ipp://192.168.1.50:631',
    post: async (_p, body) => {
      const op = body.readUInt16BE(2);
      if (op === 0x0009) return { http: 200, body: jobReply };
      return { http: 200, body: printerReply };
    }
  });

  // Processing job -> printing
  const st1 = await checkIppJobStatus({
    ip: '192.168.1.50', jobId: 7,
    transport: makeMockTransport(
      buildIppReply(0x0000, [{ tag: 0x23, name: 'job-state', val: 5 }]),
      buildIppReply(0x0000, [{ tag: 0x23, name: 'printer-state', val: 4 }, { tag: 0x44, name: 'printer-state-reasons', val: 'none' }])
    )
  });
  assert.equal(st1.state, 'printing');
  assert.equal(st1.spoolingOnly, false);

  // Completed job -> idle
  const st2 = await checkIppJobStatus({
    ip: '192.168.1.50', jobId: 7,
    transport: makeMockTransport(
      buildIppReply(0x0000, [{ tag: 0x23, name: 'job-state', val: 9 }]),
      buildIppReply(0x0000, [{ tag: 0x23, name: 'printer-state', val: 3 }, { tag: 0x44, name: 'printer-state-reasons', val: 'none' }])
    )
  });
  assert.equal(st2.state, 'idle');

  // Purged job (0x0406) + idle printer -> idle
  const st3 = await checkIppJobStatus({
    ip: '192.168.1.50', jobId: 7,
    transport: makeMockTransport(
      buildIppReply(0x0406, []),
      buildIppReply(0x0000, [{ tag: 0x23, name: 'printer-state', val: 3 }, { tag: 0x44, name: 'printer-state-reasons', val: 'none' }])
    )
  });
  assert.equal(st3.state, 'idle');

  // Stopped with paper jam -> error
  const st4 = await checkIppJobStatus({
    ip: '192.168.1.50', jobId: 7, doubleCheck: true,
    transport: makeMockTransport(
      buildIppReply(0x0000, [{ tag: 0x23, name: 'job-state', val: 6 }]),
      buildIppReply(0x0000, [{ tag: 0x23, name: 'printer-state', val: 5 }, { tag: 0x44, name: 'printer-state-reasons', val: 'media-jam-error' }])
    )
  });
  assert.equal(st4.state, 'error');
  assert.equal(st4.error, 'Paper jam');
});

// 3. LAN Print Station forwards trackId / trackable and exposes /lan-station/printer/job-status
await test('LAN Print Station relays trackId on /print and handles GET /lan-station/printer/job-status', async () => {
  let lastStatusArgs = null;
  initLanStation({
    getPort: () => 47777,
    getPrinters: async () => ['DNP DS-RX1'],
    printJob: async () => ({ ok: true, trackId: 'trk-99', printCompleted: false, trackable: true }),
    getJobStatus: async (args) => {
      lastStatusArgs = args;
      return { ok: true, supported: true, state: 'printing', jobs: 1, error: '' };
    }
  });
  const pin = getLanStationInfo().pin;

  function mockReq(method, path, bodyObj) {
    const raw = bodyObj ? JSON.stringify(bodyObj) : '';
    const listeners = {};
    const req = {
      method,
      url: path,
      headers: { 'x-pb-pin': pin, 'content-type': 'application/json' },
      socket: { remoteAddress: '192.168.1.99' },
      on(ev, fn) {
        listeners[ev] = fn;
        if (ev === 'end') {
          if (raw && listeners.data) listeners.data(Buffer.from(raw));
          fn();
        }
      },
      destroy() { }
    };
    let resCode = 0, resBody = '';
    const res = {
      writableEnded: false,
      writeHead(code) { resCode = code; },
      end(chunk) { resBody += chunk || ''; this.writableEnded = true; }
    };
    return { req, res, getOut: () => ({ status: resCode, json: JSON.parse(resBody || '{}') }) };
  }

  const tinyPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const pReq = mockReq('POST', '/lan-station/print', { printer: 'DNP DS-RX1', copies: 1, pages: [tinyPng] });
  await handleLanStationHttp(pReq.req, pReq.res, new URL('http://x/lan-station/print'));
  const pOut = pReq.getOut();
  assert.equal(pOut.status, 200);
  assert.equal(pOut.json.ok, true);
  assert.equal(pOut.json.trackId, 'trk-99');
  assert.equal(pOut.json.trackable, true);
  assert.equal(pOut.json.printCompleted, false);

  const sReq = mockReq('GET', '/lan-station/printer/job-status?printer=DNP+DS-RX1&trackId=trk-99&doubleCheck=1');
  await handleLanStationHttp(sReq.req, sReq.res, new URL('http://x/lan-station/printer/job-status?printer=DNP+DS-RX1&trackId=trk-99&doubleCheck=1'));
  const sOut = sReq.getOut();
  assert.equal(sOut.status, 200);
  assert.equal(sOut.json.state, 'printing');
  assert.deepEqual(lastStatusArgs, { printer: 'DNP DS-RX1', trackId: 'trk-99', doubleCheck: true });
});

// 4. Windows warm worker real jobStatus query (on Windows)
if (process.platform === 'win32') {
  await test('Windows warm print worker jobStatus responds cleanly on live Windows spooler', async () => {
    const w = createWinPrintWorker({ logger: () => { } });
    try {
      const ok = await w.ping();
      assert.equal(ok, true);
      // Querying a nonexistent printer should throw cleanly without killing the worker
      let threw = false;
      try { await w.jobStatus('__NO_SUCH_PRINTER_PB4U_TEST__', { doubleCheck: true }); } catch { threw = true; }
      assert.equal(threw, true);
      assert.equal(await w.ping(), true, 'worker stays alive after missing-printer error');
    } finally {
      w.stop();
    }
  });
}

// 5. Native Android & iOS IPP waitForComplete + double-check wiring check
await test('Android NetPrintBridge.kt and iOS ViewController.swift wire waitForComplete and AirPrint done callback', async () => {
  assert.match(ANDROID_KT, /val waitForComplete = o\.optBoolean\("waitForComplete", false\)/);
  assert.match(ANDROID_KT, /private fun awaitIppJobComplete\(/);
  assert.match(ANDROID_KT, /r\.put\("waitWarning", waitWarn\)/);
  assert.match(IOS_SWIFT, /let waitForComplete = \(opts\["waitForComplete"\] as\? Bool\) \?\? false/);
  assert.match(IOS_SWIFT, /static func waitJobComplete\(/);
  assert.match(IOS_SWIFT, /window\.__pbAirPrintDone&&window\.__pbAirPrintDone/);
});

// 6. Booth frontend state-machine simulation (extracted directly from built protected/booth.html!)
await test('Built booth.html wait-for-print state machine: real wait, 20s double-check, error abort, stall abort, & Auto-print warning', async () => {
  const startMark = 'function willAutoPrint() {';
  const endMark = 'function refreshGuestStickerControls(opts) {';
  const i0 = BOOTH_HTML.indexOf(startMark);
  const i1 = BOOTH_HTML.indexOf(endMark, i0);
  assert.ok(i0 > 0 && i1 > i0, 'found print-first block in built booth.html');
  const pfCode = BOOTH_HTML.slice(i0, i1);

  const wStart = 'function refreshPrintFirstWarnings() {';
  const wEnd = "['afterPrintFirstAutoBtn', 'ppPrintFirstAutoBtn']";
  const wi0 = BOOTH_HTML.indexOf(wStart);
  const wi1 = BOOTH_HTML.indexOf(wEnd, wi0);
  assert.ok(wi0 > 0 && wi1 > wi0, 'found refreshPrintFirstWarnings in built booth.html');
  const warnCode = BOOTH_HTML.slice(wi0, wi1);

  function makeHarness(statusHandler) {
    const els = {};
    for (const id of ['printFirstHold', 'printFirstStatus', 'printFirstSub', 'printFirstSkipBtn', 'resultDoneBtn', 'qrHint', 'qrSectionTitle', 'afterPrintFirstWarn', 'afterPrintFirstWarnText', 'afterPrintFirstAutoBtn', 'ppPrintFirstWarn', 'ppPrintFirstWarnText', 'ppPrintFirstAutoBtn']) {
      els[id] = { id, style: { display: '' }, textContent: '', disabled: false };
    }
    const timers = [];
    let nowMs = 1000000;
    const toasts = [];
    let resetScheduled = 0;
    const fetchLog = [];

    const ctx = {
      Date: { now: () => nowMs },
      Math,
      Promise,
      Array,
      encodeURIComponent,
      window: {},
      document: { getElementById: (id) => els[id] || null },
      qrResults: { style: { display: '' } },
      printFirstHolding: false,
      printFirstState: { gen: 0, startedAt: 0, softMs: 20000, maxWaitMs: 45000, pollTimer: 0, softTimer: 0, hardTimer: 0, tracks: [], doubleChecked: false, waitingAirPrint: false, isReceipt: false, canSkip: false, guestMsg: '', guestSub: '' },
      printPrefs: { printFirst: true, copies: 1 },
      autoPrint: true,
      printSize: '4x6',
      hideQrOn: false,
      shareStationOn: false,
      printSettings: () => ['4x6'],
      sizeFitsLayout: () => true,
      defaultSessionPrintCopies: () => 1,
      isReceiptLayoutNow: () => false,
      updateUI: () => { },
      guestRender: () => { },
      tabletBridgeSync: () => { },
      triggerShareStationHandoff: () => { },
      scheduleResultReset: () => { resetScheduled++; },
      showToast: (msg) => { toasts.push(msg); },
      helperFetch: async (url) => {
        fetchLog.push(url);
        const res = await statusHandler(url, fetchLog.length);
        return { ok: true, status: res._status || 200, json: async () => res };
      },
      setTimeout: (fn, ms) => {
        const t = { id: timers.length + 1, fn, at: nowMs + ms, cleared: false };
        timers.push(t);
        return t.id;
      },
      clearTimeout: (id) => {
        const t = timers.find((x) => x.id === id);
        if (t) t.cleared = true;
      }
    };
    vm.runInNewContext(pfCode + '\n' + warnCode, ctx);

    async function advance(ms) {
      const target = nowMs + ms;
      while (true) {
        const due = timers.filter((t) => !t.cleared && t.at <= target).sort((a, b) => a.at - b.at)[0];
        if (!due) break;
        due.cleared = true;
        nowMs = due.at;
        await due.fn();
        for (let m = 0; m < 12; m++) await Promise.resolve();
      }
      nowMs = target;
    }

    return { ctx, els, toasts, fetchLog, advance, getResets: () => resetScheduled };
  }

  // Scenario A: Normal 12-second real print (printing -> printing -> idle)
  {
    let calls = 0;
    const h = makeHarness(async () => {
      calls++;
      if (calls <= 3) return { ok: true, supported: true, state: 'printing', jobs: 1, spoolingOnly: false };
      return { ok: true, supported: true, state: 'idle', jobs: 0 };
    });
    h.ctx.beginPrintFirstHold(false);
    assert.equal(h.ctx.printFirstHolding, true);
    assert.equal(h.ctx.qrResults.style.display, 'none');
    assert.equal(h.els.resultDoneBtn.disabled, true);
    h.ctx.printFirstState.tracks.push({ printer: 'DNP DS-RX1', trackId: 't1', trackable: true, printCompleted: false, done: false });
    h.ctx.onPrintFirstDispatchDone(true, {});
    await h.advance(3500);
    assert.equal(h.ctx.printFirstHolding, true, 'still holding while printer reports printing');
    await h.advance(4000);
    assert.equal(h.ctx.printFirstHolding, false, 'released as soon as printer returned idle after printing');
    assert.equal(h.els.resultDoneBtn.disabled, false);
    assert.equal(h.getResets(), 1);
  }

  // Scenario B: Slow print (> 20s) triggers doubleCheck=1, reveals "Show QR now", then finishes at 25s
  {
    let seenDoubleCheck = false;
    let pollCount = 0;
    const h = makeHarness(async (url) => {
      pollCount++;
      const isDc = url.includes('doubleCheck=1');
      if (isDc) seenDoubleCheck = true;
      if (isDc && pollCount >= 16) return { ok: true, supported: true, state: 'idle', jobs: 0 };
      return { ok: true, supported: true, state: 'printing', jobs: 1, spoolingOnly: false };
    });
    h.ctx.beginPrintFirstHold(false);
    h.ctx.printFirstState.tracks.push({ printer: 'Epson L8050', trackId: 't2', trackable: true, printCompleted: false, done: false });
    h.ctx.onPrintFirstDispatchDone(true, {});
    await h.advance(20500);
    assert.equal(h.ctx.printFirstHolding, true, 'still holding when Epson L8050 confirms actively printing');
    assert.equal(seenDoubleCheck, true, '20s threshold triggered doubleCheck=1');
    assert.equal(h.els.printFirstSkipBtn.style.display, 'inline-flex', 'Show QR now button revealed at 20s');
    assert.equal(h.els.resultDoneBtn.disabled, false, 'Done button unlocked at 20s escape hatch');
    assert.match(h.els.printFirstStatus.textContent, /Still printing on Epson L8050/);
    await h.advance(10000);
    assert.equal(h.ctx.printFirstHolding, false, 'released cleanly once double-checked job finished');
  }

  // Scenario C: Printer out of paper fault -> immediate release + clear toast
  {
    const h = makeHarness(async () => ({ ok: true, supported: true, state: 'error', error: 'Out of paper', jobs: 1 }));
    h.ctx.beginPrintFirstHold(false);
    h.ctx.printFirstState.tracks.push({ printer: 'DNP DS-RX1', trackId: 't3', trackable: true, printCompleted: false, done: false });
    h.ctx.onPrintFirstDispatchDone(true, {});
    await h.advance(1500);
    assert.equal(h.ctx.printFirstHolding, false);
    assert.ok(h.toasts.some((m) => /Out of paper/i.test(m)), 'toasted printer fault reason');
  }

  // Scenario D: Job stuck in spoolingOnly past 20s double-check -> releases cleanly with toast
  {
    const h = makeHarness(async () => ({ ok: true, supported: true, state: 'printing', jobs: 1, spoolingOnly: true }));
    h.ctx.beginPrintFirstHold(false);
    h.ctx.printFirstState.tracks.push({ printer: 'Canon SELPHY', trackId: 't4', trackable: true, printCompleted: false, done: false });
    h.ctx.onPrintFirstDispatchDone(true, {});
    await h.advance(30000);
    assert.equal(h.ctx.printFirstHolding, false, 'released stuck spoolingOnly job after double-check');
    assert.ok(h.toasts.some((m) => /taking a while to start/i.test(m)));
  }

  // Scenario E: Direct USB (printCompleted: true) releases immediately without extra polling
  {
    const h = makeHarness(async () => ({ ok: true, supported: true, state: 'printing' }));
    h.ctx.beginPrintFirstHold(false);
    h.ctx.printFirstState.tracks.push({ printer: 'DNP USB', trackId: '', trackable: false, printCompleted: true, done: true });
    h.ctx.onPrintFirstDispatchDone(true, {});
    assert.equal(h.ctx.printFirstHolding, false);
    assert.equal(h.fetchLog.length, 0);
  }

  // Scenario F: Auto-print OFF warning appears when printFirst is checked
  {
    const h = makeHarness(async () => ({ ok: true }));
    h.ctx.printPrefs.printFirst = true;
    h.ctx.autoPrint = false;
    h.ctx.refreshPrintFirstWarnings();
    assert.equal(h.els.afterPrintFirstWarn.style.display, '');
    assert.equal(h.els.afterPrintFirstAutoBtn.style.display, 'block');
    h.ctx.autoPrint = true;
    h.ctx.refreshPrintFirstWarnings();
    assert.equal(h.els.afterPrintFirstWarn.style.display, 'none');
  }

  // Scenario G: Fast-spool guard requires 2 consecutive idle checks if 'printing' was never seen yet
  {
    const h = makeHarness(async () => ({ ok: true, supported: true, state: 'idle', jobs: 0 }));
    h.ctx.beginPrintFirstHold(false);
    h.ctx.printFirstState.tracks.push({ printer: 'Fast Thermal', trackId: 't5', trackable: true, printCompleted: false, done: false });
    h.ctx.onPrintFirstDispatchDone(true, {});
    await h.advance(1000);
    assert.equal(h.ctx.printFirstHolding, true, 'does not exit on first idle confirmation before double-checking');
    await h.advance(2000);
    assert.equal(h.ctx.printFirstHolding, false, 'exits after 2nd consecutive idle confirmation');
  }

  // Scenario H: Hard cap (45s) runs one final doubleCheck=1 and releases cleanly
  {
    const h = makeHarness(async () => ({ ok: true, supported: true, state: 'printing', jobs: 1, spoolingOnly: false }));
    h.ctx.beginPrintFirstHold(false);
    h.ctx.printFirstState.tracks.push({ printer: 'Slow SELPHY', trackId: 't6', trackable: true, printCompleted: false, done: false });
    h.ctx.onPrintFirstDispatchDone(true, {});
    await h.advance(46000);
    assert.equal(h.ctx.printFirstHolding, false, 'hard cap releases cleanly after final doubleCheck');
    assert.ok(h.toasts.some((m) => /still finishing in the background/i.test(m)));
  }

  // Scenario I: iOS AirPrint waits until window.__pbAirPrintDone fires
  {
    const h = makeHarness(async () => ({ ok: true }));
    h.ctx.beginPrintFirstHold(false);
    h.ctx.onPrintFirstDispatchDone(true, { airPrint: true });
    await h.advance(5000);
    assert.equal(h.ctx.printFirstHolding, true, 'still holding while AirPrint is active');
    h.ctx.window.__pbAirPrintDone(true, '');
    assert.equal(h.ctx.printFirstHolding, false, 'released immediately when AirPrint finishes');
  }
});

console.log(`\nAll ${passed} print-first real-wait & double-check tests passed!`);
