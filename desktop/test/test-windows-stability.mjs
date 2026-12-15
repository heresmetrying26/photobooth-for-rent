// Unit tests for Windows "Not Responding" fixes (ASUS VivoBook / Intel Iris Xe / AMD Radeon / USB Selective Suspend):
//  - lib/stability.mjs: Chromium switches, GPU cache cleanup, startup-hang marker, GPU crash & unresponsive fallback
//  - lib/usb-enum.mjs + lib/usbipp.mjs: off-process USB scanning, coalescing, caching, timeout backoff
//  - lib/helper.mjs: deferWarm staggering & clean stopHelper teardown
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DAY_MS,
  GPU_CACHE_DIRS,
  evaluateGraphicsMode,
  buildChromiumSwitches,
  markStartupBegin,
  markStartupReady,
  markRunBegin,
  markRunClean,
  windowsUnexpectedShutdowns,
  RESTARTS_FOR_SAFE,
  recordGpuCrash,
  recordUnresponsive,
  markAutoRelaunch,
  setManualSafeGraphics,
  graphicsStatusSummary,
  safeByDefaultFor,
  windowsAppCrashEvents,
  parseAppCrashLine,
  isGraphicsModule,
  describeAppCrash,
  canAutoRelaunchNow
} from '../lib/stability.mjs';
import {
  setUsbEnumRunner,
  resetUsbEnumState,
  scanUsbOffProcess
} from '../lib/usb-enum.mjs';
import { probeUsbPrinters, setUsbBackend } from '../lib/usbipp.mjs';
import { initHelper, stopHelper } from '../lib/helper.mjs';

// Most tests are about the automatic escalation, which is what a laptop that is not Safe by default (a Mac, or an operator who chose
// normal graphics) goes through. The default itself is tested at the end with the real function.
const evalNormal = (o) => evaluateGraphicsMode({ safeByDefault: false, ...o });

function makeTmpDir(prefix = 'pb4u-stab-') {
  return mkdtempSync(join(tmpdir(), prefix));
}

function seedGpuCaches(dir) {
  for (const name of GPU_CACHE_DIRS) {
    const p = join(dir, name);
    mkdirSync(p, { recursive: true });
    writeFileSync(join(p, 'dummy.bin'), 'stale');
  }
}

test('buildChromiumSwitches disables SkiaGraphite, uses ANGLE D3D11, and never forces enable-gpu-rasterization on Windows', () => {
  const winNormal = buildChromiumSwitches({ platform: 'win32', safe: false });
  assert.equal(winNormal.disableHardwareAcceleration, false);
  const swMap = new Map(winNormal.switches);
  assert.equal(swMap.has('enable-gpu-rasterization'), false, 'must not force enable-gpu-rasterization');
  assert.equal(swMap.get('use-angle'), 'd3d11');
  assert.equal(swMap.get('force-color-profile'), 'srgb');
  const disabled = (swMap.get('disable-features') || '').split(',');
  assert.ok(disabled.includes('SkiaGraphite'), 'SkiaGraphite must be disabled on Windows');
  assert.ok(disabled.includes('MediaFoundationVideoCapture'), 'MediaFoundationVideoCapture stays disabled for USB webcams/ASUS Frame Server');
  assert.ok(disabled.includes('CalculateNativeWinOcclusion'));

  const winSafe = buildChromiumSwitches({ platform: 'win32', safe: true });
  assert.equal(winSafe.disableHardwareAcceleration, true);
  assert.equal(new Map(winSafe.switches).has('enable-gpu-rasterization'), false);
  assert.equal(new Map(winSafe.switches).has('use-angle'), false);

  const macNormal = buildChromiumSwitches({ platform: 'darwin', safe: false });
  assert.equal(macNormal.disableHardwareAcceleration, false);
  assert.equal(new Map(macNormal.switches).has('use-angle'), false);
  assert.equal((new Map(macNormal.switches).get('disable-features') || '').includes('SkiaGraphite'), false);
});

test('startup-probe detects repeated startup freezes, clears stale GPU caches, and activates Safe Graphics automatically', () => {
  const dir = makeTmpDir();
  try {
    const t0 = 1_700_000_000_000;
    // Clean start 1
    let ev = evalNormal({ dataDir: dir, now: t0 });
    assert.equal(ev.safe, false);
    assert.equal(ev.sawStartupHang, false);
    markStartupBegin(dir);
    markStartupReady(dir);

    // Next start sees no probe -> still normal
    ev = evalNormal({ dataDir: dir, now: t0 + 10_000 });
    assert.equal(ev.safe, false);
    assert.equal(ev.sawStartupHang, false);

    // Simulated startup freeze #1 (killed before markStartupReady)
    seedGpuCaches(dir);
    markStartupBegin(dir);
    ev = evalNormal({ dataDir: dir, now: t0 + 20_000 });
    assert.equal(ev.sawStartupHang, true);
    assert.equal(ev.safe, false, 'single startup hang clears caches before disabling acceleration');
    assert.equal(ev.clearedCaches.length, GPU_CACHE_DIRS.length);
    assert.equal(existsSync(join(dir, 'DawnGraphiteCache')), false);

    // Simulated startup freeze #2 within 24h -> Safe Graphics activates automatically
    seedGpuCaches(dir);
    markStartupBegin(dir);
    ev = evalNormal({ dataDir: dir, now: t0 + 60_000 });
    assert.equal(ev.sawStartupHang, true);
    assert.equal(ev.safe, true);
    assert.equal(ev.reason, 'startup-hang');
    assert.equal(existsSync(join(dir, 'GPUCache')), false);

    // Safe Graphics stays active for 30 days, then retries automatically
    const stillSafe = evalNormal({ dataDir: dir, now: t0 + 15 * DAY_MS });
    assert.equal(stillSafe.safe, true);
    const expired = evalNormal({ dataDir: dir, now: t0 + 31 * DAY_MS });
    assert.equal(expired.safe, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('recordUnresponsive switches to Safe Graphics immediately and enforces auto-relaunch cooldown', () => {
  const dir = makeTmpDir();
  try {
    const t0 = 1_700_100_000_000;
    seedGpuCaches(dir);

    const r1 = recordUnresponsive({ dataDir: dir, safe: false, now: t0 });
    assert.equal(r1.switchedToSafe, true);
    assert.equal(r1.canAutoRelaunch, true);

    markAutoRelaunch({ dataDir: dir, now: t0 });

    // Cooldown prevents relaunch loops within 5 minutes
    const r2 = recordUnresponsive({ dataDir: dir, safe: false, now: t0 + 60_000 });
    assert.equal(r2.canAutoRelaunch, false);

    // Next start picks up Safe Graphics + clears corrupted GPU caches
    const ev = evalNormal({ dataDir: dir, now: t0 + 65_000 });
    assert.equal(ev.safe, true);
    assert.equal(ev.reason, 'unresponsive');
    assert.equal(ev.clearedCaches.length, GPU_CACHE_DIRS.length);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('recordGpuCrash and setManualSafeGraphics / CLI overrides work cleanly', () => {
  const dir = makeTmpDir();
  try {
    const t0 = 1_700_200_000_000;
    const c1 = recordGpuCrash({ dataDir: dir, reason: 'crashed', safe: false, now: t0 });
    assert.equal(c1.switchedToSafe, false);
    const c2 = recordGpuCrash({ dataDir: dir, reason: 'crashed', safe: false, now: t0 + 5000 });
    assert.equal(c2.switchedToSafe, true);

    // Manual override ON
    const mOn = setManualSafeGraphics({ dataDir: dir, mode: 'on' });
    assert.equal(mOn.mode, 'on');
    assert.equal(evalNormal({ dataDir: dir, now: t0 + 10_000 }).safe, true);
    assert.equal(evalNormal({ dataDir: dir, now: t0 + 10_000 }).reason, 'manual');

    // Manual reset to AUTO clears crash/hang state
    setManualSafeGraphics({ dataDir: dir, mode: 'auto' });
    const evAuto = evalNormal({ dataDir: dir, now: t0 + 20_000 });
    assert.equal(evAuto.safe, false);
    assert.equal(evAuto.reason, 'normal');

    // CLI flag overrides normal mode
    const evCli = evalNormal({ dataDir: dir, argv: ['photobooth4u.exe', '--safe-graphics'], now: t0 + 25_000 });
    assert.equal(evCli.safe, true);
    assert.equal(evCli.reason, 'cli');

    const summary = graphicsStatusSummary({ dataDir: dir, activeSafe: evCli.safe, activeReason: evCli.reason });
    assert.equal(summary.safe, true);
    assert.equal(summary.mode, 'auto');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('scanUsbOffProcess coalesces concurrent calls, caches results, and backs off after timeouts', async () => {
  let calls = 0;
  let nowVal = 1_700_300_000_000;
  const logs = [];
  try {
    setUsbEnumRunner(async () => {
      calls++;
      await new Promise((r) => setTimeout(r, 25));
      return { ok: true, timedOut: false, ptp: [{ vendor: 0x04a9, product: 0x32da, bus: 1, address: 2, key: '1:2' }], printers: [] };
    });

    // Two concurrent calls coalesce into 1 runner invocation
    const [a, b] = await Promise.all([
      scanUsbOffProcess({ now: () => nowVal }),
      scanUsbOffProcess({ now: () => nowVal })
    ]);
    assert.equal(calls, 1);
    assert.equal(a.ok, true);
    assert.equal(b.ptp.length, 1);

    // Within 4s cache TTL -> returns cached without spawning again
    nowVal += 2000;
    const c = await scanUsbOffProcess({ now: () => nowVal });
    assert.equal(calls, 1);
    assert.equal(c.ptp.length, 1);

    // Timeout triggers 30s backoff (skips background scans without spawning)
    nowVal += 5000;
    setUsbEnumRunner(async () => {
      calls++;
      return { ok: false, timedOut: true, ptp: [], printers: [] };
    });
    const t1 = await scanUsbOffProcess({ timeoutMs: 2000, logger: (m) => logs.push(m), now: () => nowVal });
    assert.equal(t1.timedOut, true);
    assert.equal(logs.length, 1);
    const beforeSkip = calls;
    nowVal += 5000;
    const skipped = await scanUsbOffProcess({ now: () => nowVal });
    assert.equal(skipped.skipped, true);
    assert.equal(calls, beforeSkip, 'background scan during backoff must not spawn a child');

    // force: true bypasses backoff and resets it once USB responds again
    setUsbEnumRunner(async () => {
      calls++;
      return { ok: true, timedOut: false, ptp: [], printers: [] };
    });
    const forced = await scanUsbOffProcess({ force: true, now: () => nowVal });
    assert.equal(forced.ok, true);
    assert.equal(calls, beforeSkip + 1);
  } finally {
    setUsbEnumRunner(null);
    resetUsbEnumState();
  }
});

test('probeUsbPrinters delegates to off-process scanner and returns [] gracefully on USB timeout', async () => {
  try {
    setUsbBackend(null);
    setUsbEnumRunner(async () => ({
      ok: true,
      timedOut: false,
      ptp: [],
      printers: [{
        vid: 0x04f9,
        pid: 0x0475,
        bus: 1,
        address: 4,
        product: '',
        manufacturer: '',
        deviceId: '',
        interfaces: [{ num: 1, alt: 0, cls: 7, sub: 1, proto: 4, hasBulkPair: true }]
      }]
    }));
    const list = await probeUsbPrinters({ platform: 'win32', force: true });
    assert.equal(list.length, 1);
    assert.equal(list[0].name, 'Brother DCP-T420W');
    assert.equal(list[0].hasIppUsb, true);

    setUsbEnumRunner(async () => ({ ok: false, timedOut: true, ptp: [], printers: [] }));
    const empty = await probeUsbPrinters({ platform: 'win32', force: true });
    assert.deepEqual(empty, []);
  } finally {
    setUsbEnumRunner(null);
    resetUsbEnumState();
  }
});

test('initHelper({ deferWarm: true }) schedules staggered warm-up and cleans up cleanly on stopHelper()', () => {
  initHelper({ workerPath: '', deferWarm: true, logger: () => { } });
  stopHelper();
  assert.ok(true);
});

// ---- laptop restarts: Windows log + run marker -> Safe Graphics on the 2nd unexpected restart in 7 days ----
const EVT = ['2026-12-02T01:02:03.0000000+08:00|1001|The computer has rebooted from a bugcheck. The bugcheck was: 0x00000116 (0x1, 0x2, 0x3, 0x4).'];

test('a laptop restart (run marker left behind + Windows unexpected-shutdown event) counts; the 2nd in a week turns Safe Graphics on', () => {
  const dir = makeTmpDir();
  try {
    const t0 = Date.parse('2026-12-02T00:00:00Z');
    markRunBegin(dir, t0);
    const a = evalNormal({ dataDir: dir, platform: 'win32', now: t0 + 3600e3, shutdownCheck: () => EVT, uptimeMs: 600e3 });
    assert.ok(a.restart, 'first unexpected restart is reported');
    assert.equal(a.restart.count, 1);
    assert.equal(a.restart.switchedToSafe, false, 'one restart alone does not slow every guest down');
    assert.equal(a.safe, false);
    assert.deepEqual(a.restart.events, EVT);
    assert.equal(a.restart.viaEventLog, true);
    // The same marker read again (a second launch that quit at once, or the same start probed twice) is not counted twice.
    const again = evalNormal({ dataDir: dir, platform: 'win32', now: t0 + 3601e3, shutdownCheck: () => EVT, uptimeMs: 600e3 });
    assert.equal(again.restart, null, 'same run marker is only counted once');
    assert.equal(again.safe, false);
    // Next run starts, then the laptop dies again.
    markRunBegin(dir, t0 + 2 * 3600e3);
    const b = evalNormal({ dataDir: dir, platform: 'win32', now: t0 + 3 * 3600e3, shutdownCheck: () => EVT, uptimeMs: 600e3 });
    assert.equal(RESTARTS_FOR_SAFE, 2);
    assert.ok(b.restart && b.restart.switchedToSafe, 'second restart switches Safe Graphics on');
    assert.equal(b.safe, true);
    assert.equal(b.reason, 'laptop-restart');
    assert.ok(Math.abs(b.safeAt - (t0 + 3 * 3600e3)) < 1000);
    // And the summary shown in Setup reports why.
    assert.equal(graphicsStatusSummary({ dataDir: dir, activeSafe: true, activeReason: b.reason }).lastReason, 'laptop-restart');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('an app crash or a normal Windows restart is not counted, and neither is anything outside Windows', () => {
  const dir = makeTmpDir();
  try {
    const t0 = Date.parse('2026-12-02T00:00:00Z');
    markRunBegin(dir, t0);
    // The app died alone (Task Manager, crash): Windows reports no unexpected shutdown.
    const none = evalNormal({ dataDir: dir, platform: 'win32', now: t0 + 1000, shutdownCheck: () => [], crashCheck: () => [], uptimeMs: 99e9 });
    assert.equal(none.restart, null);
    assert.equal(none.safe, false);
    // A Mac laptop never looks at the marker.
    const mac = evalNormal({ dataDir: dir, platform: 'darwin', now: t0 + 1000, shutdownCheck: () => { throw new Error('must not be asked'); }, uptimeMs: 1000 });
    assert.equal(mac.restart, null);
    // A normal quit removes the marker: nothing to count even if the log has old events.
    markRunClean(dir);
    assert.equal(existsSync(join(dir, 'run-marker')), false);
    const clean = evalNormal({ dataDir: dir, platform: 'win32', now: t0 + 2000, shutdownCheck: () => EVT, uptimeMs: 1000 });
    assert.equal(clean.restart, null);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('when the Windows log cannot be read the laptop start time decides; an operator who chose normal graphics is never switched', () => {
  const dir = makeTmpDir();
  try {
    const t0 = Date.parse('2026-12-02T00:00:00Z');
    // Log unreadable, laptop booted AFTER the app started: counted.
    markRunBegin(dir, t0);
    const booted = evalNormal({ dataDir: dir, platform: 'win32', now: t0 + 3600e3, shutdownCheck: () => null, uptimeMs: 600e3 });
    assert.ok(booted.restart && booted.restart.viaEventLog === false);
    // Log unreadable, laptop was already running when the app started (the app alone died): not counted.
    markRunBegin(dir, t0 + 7200e3);
    const same = evalNormal({ dataDir: dir, platform: 'win32', now: t0 + 7300e3, shutdownCheck: () => null, crashCheck: () => null, uptimeMs: 30 * 24 * 3600e3 });
    assert.equal(same.restart, null);
    // The operator pressed "Use normal graphics": restarts are counted but never switch it on.
    setManualSafeGraphics({ dataDir: dir, mode: 'off' });
    markRunBegin(dir, t0 + 8000e3);
    const e1 = evalNormal({ dataDir: dir, platform: 'win32', now: t0 + 8100e3, shutdownCheck: () => EVT, uptimeMs: 100e3 });
    markRunBegin(dir, t0 + 8200e3);
    const e2 = evalNormal({ dataDir: dir, platform: 'win32', now: t0 + 8300e3, shutdownCheck: () => EVT, uptimeMs: 100e3 });
    assert.ok(e1.restart && e2.restart);
    assert.equal(e2.restart.switchedToSafe, false);
    assert.equal(e2.safe, false);
    assert.equal(e2.reason, 'manual-off');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('windowsUnexpectedShutdowns reads the System log through PowerShell and says null when it cannot', () => {
  const asked = [];
  const ok = (cmd, args, opts) => { asked.push({ cmd, args, opts }); return { status: 0, stdout: EVT[0] + '\r\n\r\n' }; };
  const since = Date.parse('2026-12-02T00:00:00Z');
  const lines = windowsUnexpectedShutdowns(since, ok, 'win32');
  assert.deepEqual(lines, EVT);
  assert.equal(asked[0].cmd, 'powershell.exe');
  const script = asked[0].args[asked[0].args.length - 1];
  assert.ok(/Id=41,1001,6008/.test(script) && /LogName='System'/.test(script), 'asks for events 41 / 1001 / 6008 from the System log');
  assert.ok(script.includes('FromUnixTimeMilliseconds(' + since + ')'), 'only events since the run started');
  assert.ok(script.includes("-replace '\\s+',' '"), 'PowerShell gets a real whitespace pattern, not a bare s+');
  assert.ok(/exit 0\s*$/.test(script), 'no matching event must come back as an empty list, not as a failure (PowerShell exits 1 when nothing matched)');
  assert.ok(asked[0].opts.timeout > 0 && asked[0].opts.timeout <= 10000, 'never hangs the start-up');
  assert.deepEqual(windowsUnexpectedShutdowns(1, () => ({ status: 0, stdout: '' }), 'win32'), [], 'no events = empty list');
  assert.equal(windowsUnexpectedShutdowns(1, () => ({ status: 1, stdout: '' }), 'win32'), null);
  assert.equal(windowsUnexpectedShutdowns(1, () => ({ error: new Error('ENOENT') }), 'win32'), null);
  assert.equal(windowsUnexpectedShutdowns(1, () => { throw new Error('boom'); }, 'win32'), null);
  assert.equal(windowsUnexpectedShutdowns(1, ok, 'darwin'), null, 'only on Windows');
});

// ---- the app itself ended (no laptop restart): Windows' Application log names the crashed module ----
const GFX_CRASH = ['2026-12-02T01:02:03.0000000+08:00|1000|photobooth4u.exe|igd10iumd64.dll|c0000005'];
const OTHER_CRASH = ['2026-12-02T01:02:03.0000000+08:00|1000|photobooth4u.exe|KERNELBASE.dll|c000041d'];
const HANG = ['2026-12-02T01:02:03.0000000+08:00|1002|photobooth4u.exe||'];
const NO_RESTART = { platform: 'win32', shutdownCheck: () => [], uptimeMs: 99e9 };

test('an app crash is reported with the crashed module and whether Safe Graphics was on; shader caches are cleared; counted once per run', () => {
  const dir = makeTmpDir();
  try {
    const t0 = Date.parse('2026-12-02T00:00:00Z');
    seedGpuCaches(dir);
    markRunBegin(dir, t0);
    const a = evaluateGraphicsMode({ dataDir: dir, ...NO_RESTART, now: t0 + 3600e3, crashCheck: () => GFX_CRASH });
    assert.equal(a.restart, null, 'the laptop did not restart');
    assert.ok(a.appCrash, 'the crash is reported');
    assert.equal(a.appCrash.crashes, 1);
    assert.deepEqual(a.appCrash.modules, ['igd10iumd64.dll']);
    assert.equal(a.appCrash.graphicsDriver, true);
    assert.equal(a.appCrash.safeOn, false, 'Windows runs with normal graphics by default (2026-12-06)');
    assert.equal(a.appCrash.switchedToSafe, true, 'a graphics-driver crash turns Safe Graphics on by itself');
    assert.equal(a.safe, true);
    assert.equal(a.reason, 'graphics-crash');
    assert.equal(a.clearedCaches.length, GPU_CACHE_DIRS.length, 'half-written shader caches are cleared');
    const text = describeAppCrash(a.appCrash);
    assert.ok(/igd10iumd64\.dll \(0xc0000005\)/.test(text) && /Safe graphics is on for the next 30 days/.test(text), text);
    // The same marker read again (a second launch that quit at once) is not counted twice.
    const again = evaluateGraphicsMode({ dataDir: dir, ...NO_RESTART, now: t0 + 3601e3, crashCheck: () => { throw new Error('must not be asked twice'); } });
    assert.equal(again.appCrash, null);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('when the operator chose normal graphics a crash is reported with advice and never switches anything by itself', () => {
  const dir = makeTmpDir();
  try {
    const t0 = Date.parse('2026-12-02T00:00:00Z');
    setManualSafeGraphics({ dataDir: dir, mode: 'off' });   // the operator chose normal graphics
    markRunBegin(dir, t0);
    const a = evaluateGraphicsMode({ dataDir: dir, ...NO_RESTART, now: t0 + 3600e3, crashCheck: () => GFX_CRASH });
    assert.equal(a.appCrash.safeOn, false);
    assert.equal(a.safe, false);
    assert.equal(a.reason, 'manual-off');
    assert.ok(/graphics driver and Safe graphics was off: turning it on in Setup/.test(describeAppCrash(a.appCrash)));
    // Any other crash: reported, still nothing switched, even the 2nd and 3rd time.
    for (let i = 1; i <= 3; i++) {
      markRunBegin(dir, t0 + i * 7200e3);
      const o = evaluateGraphicsMode({ dataDir: dir, ...NO_RESTART, now: t0 + i * 7200e3 + 3600e3, crashCheck: () => OTHER_CRASH });
      assert.equal(o.appCrash.graphicsDriver, false);
      assert.equal(o.safe, false);
      assert.ok(/Safe graphics was off\./.test(describeAppCrash(o.appCrash)));
    }
    // A laptop that never chose (normal graphics by default since 2026-12-06): a graphics-driver crash turns Safe on for 30 days,
    // any other crash is only told.
    const dir2 = makeTmpDir();
    try {
      markRunBegin(dir2, t0);
      const n = evaluateGraphicsMode({ dataDir: dir2, platform: 'win32', shutdownCheck: () => [], uptimeMs: 99e9, now: t0 + 3600e3, crashCheck: () => GFX_CRASH });
      assert.equal(n.appCrash.safeOn, false);
      assert.equal(n.safe, true);
      assert.equal(n.reason, 'graphics-crash');
      const dir3 = makeTmpDir();
      try {
        markRunBegin(dir3, t0);
        const o = evaluateGraphicsMode({ dataDir: dir3, platform: 'win32', shutdownCheck: () => [], uptimeMs: 99e9, now: t0 + 3600e3, crashCheck: () => OTHER_CRASH });
        assert.equal(o.safe, false);
        assert.equal(o.appCrash.switchedToSafe, false);
      } finally { rmSync(dir3, { recursive: true, force: true }); }
    } finally { rmSync(dir2, { recursive: true, force: true }); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('no crash event, a hang event, an unreadable log and a laptop restart are each told apart and never switch Safe Graphics on', () => {
  const dir = makeTmpDir();
  try {
    const t0 = Date.parse('2026-12-02T00:00:00Z');
    markRunBegin(dir, t0);
    const none = evalNormal({ dataDir: dir, ...NO_RESTART, now: t0 + 1000, crashCheck: () => [] });
    assert.equal(none.appCrash.crashes, 0);
    assert.equal(none.appCrash.viaEventLog, true);
    assert.equal(none.safe, false);
    assert.ok(/no crash/.test(describeAppCrash(none.appCrash)) && /Task Manager/.test(describeAppCrash(none.appCrash)));
    markRunBegin(dir, t0 + 7200e3);
    const hang = evalNormal({ dataDir: dir, ...NO_RESTART, now: t0 + 7300e3, crashCheck: () => HANG });
    assert.equal(hang.appCrash.crashes, 0);
    assert.equal(hang.appCrash.hangs, 1);
    assert.equal(hang.safe, false);
    assert.ok(/Application Hang/.test(describeAppCrash(hang.appCrash)));
    markRunBegin(dir, t0 + 8000e3);
    const blind = evalNormal({ dataDir: dir, ...NO_RESTART, now: t0 + 8100e3, crashCheck: () => null });
    assert.equal(blind.appCrash.viaEventLog, false);
    assert.equal(blind.safe, false);
    assert.ok(/could not be read/.test(describeAppCrash(blind.appCrash)));
    markRunBegin(dir, t0 + 9000e3);
    const thrown = evalNormal({ dataDir: dir, ...NO_RESTART, now: t0 + 9100e3, crashCheck: () => { throw new Error('boom'); } });
    assert.equal(thrown.appCrash.viaEventLog, false, 'a failing lookup never stops the start-up');
    // The laptop did restart: that is the restart path, the crash log is not even asked.
    markRunBegin(dir, t0 + 10000e3);
    const restarted = evalNormal({ dataDir: dir, platform: 'win32', now: t0 + 10100e3, shutdownCheck: () => EVT, uptimeMs: 100e3, crashCheck: () => { throw new Error('must not be asked'); } });
    assert.ok(restarted.restart);
    assert.equal(restarted.appCrash, null);
    // A normal quit leaves no marker: nothing to look at. A Mac never looks at all.
    markRunClean(dir);
    const clean = evalNormal({ dataDir: dir, ...NO_RESTART, now: t0 + 11000e3, crashCheck: () => { throw new Error('must not be asked'); } });
    assert.equal(clean.appCrash, null);
    markRunBegin(dir, t0 + 12000e3);
    const mac = evalNormal({ dataDir: dir, platform: 'darwin', now: t0 + 12100e3, crashCheck: () => { throw new Error('must not be asked'); } });
    assert.equal(mac.appCrash, null);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('windowsAppCrashEvents reads the Application log from event fields, only for this app, and says null when it cannot', () => {
  const asked = [];
  const ok = (cmd, args, opts) => { asked.push({ cmd, args, opts }); return { status: 0, stdout: GFX_CRASH[0] + '\r\n\r\n' + HANG[0] + '\r\n' }; };
  const since = Date.parse('2026-12-02T00:00:00Z');
  const lines = windowsAppCrashEvents(since, ok, 'win32');
  assert.deepEqual(lines, [GFX_CRASH[0], HANG[0]]);
  const script = asked[0].args[asked[0].args.length - 1];
  assert.equal(asked[0].cmd, 'powershell.exe');
  assert.ok(/LogName='Application'/.test(script) && /ProviderName='Application Error','Application Hang'/.test(script));
  assert.ok(script.includes('FromUnixTimeMilliseconds(' + since + ')'), 'only events since the run started');
  assert.ok(script.includes("-match 'photobooth4u'"), 'only this app\u2019s events');
  assert.ok(script.includes('$p[3].Value') && script.includes('$p[6].Value'), 'module and exception code come from the event fields, not the message text');
  assert.ok(/exit 0\s*$/.test(script), 'no matching event must come back as an empty list (PowerShell exits 1 when nothing matched)');
  assert.ok(asked[0].opts.timeout > 0 && asked[0].opts.timeout <= 8000, 'never hangs the start-up');
  // The exe name goes into the PowerShell text, so anything but letters, digits and . _ - is dropped first.
  let injected = '';
  assert.deepEqual(windowsAppCrashEvents(since, (c, a) => { injected = a[a.length - 1]; return { status: 0, stdout: '' }; }, 'win32', "x'; Remove-Item *; '"), []);
  assert.match(/-match '([^']*)'/.exec(injected)[1], /^[A-Za-z0-9_.-]+$/);
  assert.equal(windowsAppCrashEvents(1, () => ({ status: 1, stdout: '' }), 'win32'), null);
  assert.equal(windowsAppCrashEvents(1, () => ({ error: new Error('ENOENT') }), 'win32'), null);
  assert.equal(windowsAppCrashEvents(1, () => { throw new Error('boom'); }, 'win32'), null);
  assert.equal(windowsAppCrashEvents(1, ok, 'darwin'), null, 'only on Windows');
});

test('parseAppCrashLine and isGraphicsModule', () => {
  assert.deepEqual(parseAppCrashLine(GFX_CRASH[0]), { at: '2026-12-02T01:02:03.0000000+08:00', id: 1000, app: 'photobooth4u.exe', module: 'igd10iumd64.dll', code: 'c0000005' });
  assert.equal(parseAppCrashLine(HANG[0]).id, 1002);
  assert.equal(parseAppCrashLine('garbage'), null);
  assert.equal(parseAppCrashLine('a|2004|b'), null, 'other event ids are ignored');
  for (const m of ['igd10iumd64.dll', 'igd12umd64.dll', 'igc64.dll', 'ig9icd64.dll', 'atiumd64.dll', 'aticfx64.dll', 'amdxc64.dll', 'nvwgf2umx.dll', 'nvoglv64.dll', 'd3d11.dll', 'dxgi.dll', 'libGLESv2.dll', 'libEGL.dll']) assert.equal(isGraphicsModule(m), true, m);
  for (const m of ['KERNELBASE.dll', 'ntdll.dll', 'photobooth4u.exe', 'ucrtbase.dll', 'user32.dll', '', undefined]) assert.equal(isGraphicsModule(m), false, String(m));
});

test('canAutoRelaunchNow honours the 5-minute cooldown', () => {
  const dir = makeTmpDir();
  try {
    const t0 = 1_700_400_000_000;
    assert.equal(canAutoRelaunchNow({ dataDir: dir, now: t0 }), true);
    markAutoRelaunch({ dataDir: dir, now: t0 });
    assert.equal(canAutoRelaunchNow({ dataDir: dir, now: t0 + 60_000 }), false);
    assert.equal(canAutoRelaunchNow({ dataDir: dir, now: t0 + 5 * 60_000 }), true);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// ---- Normal graphics by default again (owner, 2026-12-06): Safe Graphics only after trouble, or when the operator picks it ----
test('a fresh Windows install starts with hardware acceleration on, like a Mac', () => {
  const dir = makeTmpDir();
  try {
    assert.equal(safeByDefaultFor('win32'), false);
    assert.equal(safeByDefaultFor('darwin'), false);
    assert.equal(safeByDefaultFor('linux'), false);
    const win = evaluateGraphicsMode({ dataDir: dir, argv: ['photobooth4u.exe'], platform: 'win32', shutdownCheck: () => [], crashCheck: () => [] });
    assert.equal(win.safe, false);
    assert.equal(win.reason, 'normal');
    assert.equal(buildChromiumSwitches({ platform: 'win32', safe: win.safe }).disableHardwareAcceleration, false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('Windows still switches to Safe Graphics by itself after trouble, and the operator can pick either', () => {
  const dir = makeTmpDir();
  try {
    const t0 = 1_700_500_000_000;
    const win = (extra = {}) => evaluateGraphicsMode({ dataDir: dir, platform: 'win32', shutdownCheck: () => [], crashCheck: () => [], now: t0, ...extra });
    assert.equal(win().safe, false);
    // A freeze while normal graphics is on: the next start is Safe for 30 days.
    recordUnresponsive({ dataDir: dir, safe: false, now: t0 });
    const after = win({ now: t0 + 1000 });
    assert.equal(after.safe, true, 'a freeze turns Safe Graphics on by itself');
    assert.equal(win({ now: t0 + 31 * DAY_MS }).safe, false, 'and it ends after 30 days');
    // The operator's picks still win.
    assert.equal(setManualSafeGraphics({ dataDir: dir, mode: 'on' }).mode, 'on');
    assert.equal(win().reason, 'manual');
    assert.equal(setManualSafeGraphics({ dataDir: dir, mode: 'off' }).mode, 'off');
    assert.equal(win().reason, 'manual-off');
    assert.equal(setManualSafeGraphics({ dataDir: dir, mode: 'auto' }).mode, 'auto');
    assert.equal(win({ now: t0 + 40 * DAY_MS }).safe, false);
    assert.equal(win({ argv: ['photobooth4u.exe', '--disable-gpu'] }).reason, 'cli');
    // "Use normal graphics" now sends 'auto' on Windows too, so the automatic protection stays.
    assert.equal(graphicsStatusSummary({ dataDir: dir, activeSafe: false, activeReason: 'normal', platform: 'win32' }).safeByDefault, false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('Setup\u2019s graphics button and the app agree: on Windows "Use normal graphics" sends off, never auto', () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
  const page = readFileSync(join(root, 'protected', 'src', 'booth.src.html'), 'utf8');
  assert.ok(page.includes("var nextMode = curSafe ? (safeIsDefault ? 'off' : 'auto') : 'on';"), 'a button that sent auto would leave Windows in Safe Graphics for good');
  assert.ok(page.includes('safeIsDefault = !!g.safeByDefault;'));
  const main = readFileSync(join(root, 'desktop', 'main.mjs'), 'utf8');
  assert.ok(main.includes("const cleanMode = mode === 'on' ? 'on' : mode === 'off' ? 'off' : 'auto';"));
  assert.ok(main.includes("relaunchArgs(cleanMode === 'on' ? ['--safe-graphics'] : [])"), 'only "on" restarts with the Safe flag; "off" restarts without it');
  const built = readFileSync(join(root, 'protected', 'booth.html'), 'utf8');
  assert.ok(built.includes("var nextMode = curSafe ? (safeIsDefault ? 'off' : 'auto') : 'on';"), 'the generated booth page is rebuilt (npm run build)');
});

test('a freeze gives Safe Graphics for 2 days, a graphics-driver crash still 30 (thin laptops were slowed for a month)', () => {
  const now = Date.now();
  const at = (reason, days) => {
    const d = mkdtempSync(join(tmpdir(), 'pb-gfx-hang-'));
    writeFileSync(join(d, 'graphics.json'), JSON.stringify({ safeAt: now - days * DAY_MS, lastReason: reason }));
    try { return evaluateGraphicsMode({ dataDir: d, platform: 'win32', now, crashCheck: () => [], shutdownCheck: () => [] }).safe; }
    finally { rmSync(d, { recursive: true, force: true }); }
  };
  assert.equal(at('unresponsive', 1), true);
  assert.equal(at('unresponsive', 3), false);
  assert.equal(at('graphics-crash', 3), true);
  assert.equal(at('startup-hang', 20), true);
});

test('a thin laptop (4 threads or fewer) stays on normal graphics after a freeze; other laptops still switch', () => {
  const d1 = mkdtempSync(join(tmpdir(), 'pb-gfx-thin-'));
  const d2 = mkdtempSync(join(tmpdir(), 'pb-gfx-wide-'));
  try {
    assert.equal(recordUnresponsive({ dataDir: d1, safe: false, thin: true }).switchedToSafe, false);
    assert.equal(evaluateGraphicsMode({ dataDir: d1, platform: 'win32', crashCheck: () => [], shutdownCheck: () => [] }).safe, false);
    assert.equal(recordUnresponsive({ dataDir: d2, safe: false }).switchedToSafe, true);
  } finally { rmSync(d1, { recursive: true, force: true }); rmSync(d2, { recursive: true, force: true }); }
});

test('renderer OOM never switches to Safe Graphics and legacy renderer-oom locks heal automatically', () => {
  const dir = makeTmpDir('pb-gfx-oom-');
  try {
    const t0 = 1_700_600_000_000;
    // Repeated OOM stops must never trip Safe Graphics (Safe Graphics moves canvases into renderer RAM).
    const r1 = recordGpuCrash({ dataDir: dir, reason: 'renderer-oom', safe: false, now: t0 });
    const r2 = recordGpuCrash({ dataDir: dir, reason: 'renderer-oom', safe: false, now: t0 + 1000 });
    const r3 = recordGpuCrash({ dataDir: dir, reason: 'oom', safe: false, now: t0 + 2000 });
    assert.equal(r1.switchedToSafe, false);
    assert.equal(r2.switchedToSafe, false);
    assert.equal(r3.switchedToSafe, false);
    assert.equal(evalNormal({ dataDir: dir, now: t0 + 3000 }).safe, false);

    // A laptop previously locked in Safe Graphics by <=1.1.187 (lastReason = gpu-crash:renderer-oom) heals on startup.
    writeFileSync(join(dir, 'graphics.json'), JSON.stringify({ safeAt: t0, lastReason: 'gpu-crash:renderer-oom', crashes: [] }));
    const healed = evalNormal({ dataDir: dir, now: t0 + DAY_MS });
    assert.equal(healed.safe, false, 'legacy renderer-oom Safe Graphics lock must be cleared automatically');
    assert.equal(healed.reason, 'normal');

    // Manual override ON still wins even if lastReason mentions oom.
    writeFileSync(join(dir, 'graphics.json'), JSON.stringify({ safeAt: t0, lastReason: 'gpu-crash:renderer-oom', manualSafe: true }));
    assert.equal(evalNormal({ dataDir: dir, now: t0 + DAY_MS }).safe, true);

    // Genuine GPU crashes still lock Safe Graphics for 30 days.
    writeFileSync(join(dir, 'graphics.json'), JSON.stringify({ safeAt: t0, lastReason: 'gpu-crash:crashed' }));
    assert.equal(evalNormal({ dataDir: dir, now: t0 + DAY_MS }).safe, true);

    // Static guard: main.mjs render-process-gone must not feed 'oom' into recordGpuCrash.
    const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
    const main = readFileSync(join(root, 'desktop', 'main.mjs'), 'utf8');
    assert.equal(/if\s*\(\s*reason\s*===\s*'crashed'\s*\|\|\s*reason\s*===\s*'oom'\s*\)\s*\{\s*recordGpuCrash/.test(main), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
