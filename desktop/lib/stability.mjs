// Graphics stability, GPU cache recovery and "Not Responding" self-healing for the Desktop app.
//
// Why this exists:
//   On Windows laptops with Intel UHD / Iris Xe or AMD Radeon integrated graphics (e.g. ASUS VivoBook),
//   Chromium's Skia Graphite / Dawn backend or forced GPU rasterization can deadlock the GPU process or
//   compositor, leaving Windows showing "photobooth4u (Not Responding)" without emitting a clean GPU crash.
//   If the operator closes the frozen window via Task Manager, crash-only counters stay at 0 and every next
//   launch hangs the same way.
//
// Default: normal graphics (hardware acceleration on) everywhere, with the automatic protection below. From 1.1.147 to 2026-12-06
// Windows started in Safe Graphics on every laptop (owner's decision, 2026-12-03); that made the laptop's processor draw the whole
// booth, live view included, and slowed thin laptops during events (Asus Vivobook S14 + Canon G570 client, 2026-12-06). Owner's
// decision 2026-12-06: normal graphics by default again, Safe Graphics only after trouble on that laptop or when the operator picks it.
//
// How this protects the laptop:
//   1. Windows startup flags disable SkiaGraphite (staying on proven Ganesh + ANGLE D3D11) and never force
//      enable-gpu-rasterization over Chromium's driver allowlist.
//   2. A startup-probe marker file detects repeated interrupted/hung starts before the window became ready.
//   3. Sustained "unresponsive" window events or repeated GPU crashes record safeAt + clearCache in
//      graphics.json, clear corrupted GPU/Dawn shader caches before Chromium opens them on the next run,
//      and switch automatically to Safe Graphics (hardware acceleration off) for 30 days.
//   4. Operators can also toggle Safe Graphics manually in Setup -> licence & diagnostics, or pass
//      --safe-graphics / --disable-gpu on the command line.
//   5. Windows only: a laptop that powers off or blue-screens takes the app with it, so nothing can be recorded at the time.
//      The app leaves a run marker while it runs and removes it on a normal quit. If the marker is still there at the next start
//      and Windows logged an unexpected shutdown since (event 41 / 6008 / 1001), that is counted; the 2nd unexpected restart in 7 days
//      switches Safe Graphics on for 30 days (it also clears the GPU caches) and the Windows reason goes into camera.log.
//   6. Windows only: when the run marker is left behind but the laptop did NOT restart, the app itself ended (a crash, Task Manager,
//      an installer, or Windows short of memory). Windows' Application log is read for a crash of photobooth4u.exe and the module that
//      crashed goes into camera.log, with whether it was a graphics driver (Intel / AMD / NVIDIA / Direct3D / ANGLE) and whether
//      Safe Graphics was on at the time.
import { readFileSync, writeFileSync, rmSync, existsSync, openSync, writeSync, fsyncSync, closeSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { uptime } from 'node:os';

export const DAY_MS = 24 * 60 * 60 * 1000;
export const SAFE_GFX_DAYS = 30;
// A freeze while the app is busy (building a GIF, a big print) is the processor running out of breath, not a broken graphics driver.
// Safe Graphics makes the processor draw every frame as well, so on a thin laptop (Surface, 2026-12-08: "smooth after install, laggy
// now") it made the whole booth slower for a month after one freeze. Freezes give 2 days of Safe Graphics, then normal graphics again.
export const SAFE_GFX_HANG_DAYS = 2;
export const safeDaysFor = (reason) => (reason === 'unresponsive' ? SAFE_GFX_HANG_DAYS : SAFE_GFX_DAYS);
export const CRASH_WINDOW_MS = 7 * DAY_MS;
export const STARTUP_HANG_WINDOW_MS = DAY_MS;
export const AUTO_RELAUNCH_COOLDOWN_MS = 5 * 60 * 1000;
export const GPU_CACHE_DIRS = ['GPUCache', 'DawnGraphiteCache', 'DawnWebGPUCache', 'GrShaderCache', 'ShaderCache'];

export const RESTART_WINDOW_MS = 7 * DAY_MS;
export const RESTARTS_FOR_SAFE = 2;
/**
 * Added to every app window while Safe Graphics is on. With hardware acceleration off, the laptop's processor draws every frame, and a
 * frosted-glass panel (backdrop-filter blur) over the live camera picture has to be blurred again for every camera frame. On a thin
 * laptop (Asus Vivobook S14, 2026-12-06) that slowed the whole laptop during an event, printing included. Plain see-through panels look
 * nearly the same and cost almost nothing; the tablet apps already drop the blur for the same reason. Sent as user CSS so it wins over
 * the page's own !important rules.
 */
export const SAFE_GFX_CSS = '*,*::before,*::after{-webkit-backdrop-filter:none!important;backdrop-filter:none!important}';

/** No system starts in Safe Graphics any more: it turns on after trouble on that laptop (see above) or when the operator picks it. */
export const safeByDefaultFor = (platform = process.platform) => (void platform, false);

const gfxPath = (dataDir) => join(dataDir, 'graphics.json');
const probePath = (dataDir) => join(dataDir, 'startup-probe');
const runPath = (dataDir) => join(dataDir, 'run-marker');

/** Written once this copy of the app owns the single-instance lock; removed on a normal quit or a Windows sign-out / shutdown. */
export function markRunBegin(dataDir, now = Date.now()) {
  if (!dataDir) return;
  try {
    mkdirSync(dataDir, { recursive: true });
    writeFileSync(runPath(dataDir), JSON.stringify({ at: now }));
  } catch { /* ignore */ }
}

export function markRunClean(dataDir) {
  if (!dataDir) return;
  try { rmSync(runPath(dataDir), { force: true }); } catch { /* ignore */ }
}

/**
 * Windows System log: unexpected-shutdown events since `sinceMs` (Kernel-Power 41, "previous shutdown was unexpected" 6008,
 * "rebooted from a bugcheck" 1001, which carries the stop code). Returns lines "time|id|text", [] when there are none, and null
 * when the log could not be read (not Windows, PowerShell missing or slow). `run` is replaceable for tests.
 */
export function windowsUnexpectedShutdowns(sinceMs, run = spawnSync, platform = process.platform) {
  if (platform !== 'win32') return null;
  const script = "$ErrorActionPreference='SilentlyContinue'; $s=[DateTimeOffset]::FromUnixTimeMilliseconds(" + Math.max(0, Math.floor(Number(sinceMs) || 0)) + ").LocalDateTime; "
    + "Get-WinEvent -FilterHashtable @{LogName='System';Id=41,1001,6008;StartTime=$s} -MaxEvents 6 | ForEach-Object { $m=($_.Message -replace '\\s+',' '); if($m.Length -gt 240){$m=$m.Substring(0,240)}; '{0}|{1}|{2}' -f $_.TimeCreated.ToString('o'),$_.Id,$m }; exit 0";   // exit 0: PowerShell exits 1 when no event matched, which is the good news here
  try {
    const r = run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], { timeout: 8000, windowsHide: true, encoding: 'utf8' });
    if (!r || r.error || r.status !== 0) return null;
    return String(r.stdout || '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
  } catch { return null; }
}

/**
 * Windows Application log: crashes ("Application Error", 1000) and hangs ("Application Hang", 1002) of photobooth4u.exe since
 * `sinceMs`. Lines are "time|id|app|module|exceptionCode" (module and code only for a crash). Read from the event's fields, not its
 * message text, because the text is empty when Windows cannot find the message file. Returns [] when there are none and null when
 * the log could not be read. `run` and `exe` are replaceable for tests.
 */
export function windowsAppCrashEvents(sinceMs, run = spawnSync, platform = process.platform, exe = 'photobooth4u') {
  if (platform !== 'win32') return null;
  const name = String(exe).replace(/[^A-Za-z0-9_.-]/g, '');
  const script = "$ErrorActionPreference='SilentlyContinue'; $s=[DateTimeOffset]::FromUnixTimeMilliseconds(" + Math.max(0, Math.floor(Number(sinceMs) || 0)) + ").LocalDateTime; "
    + "Get-WinEvent -FilterHashtable @{LogName='Application';ProviderName='Application Error','Application Hang';StartTime=$s} -MaxEvents 80 | "
    + "ForEach-Object { $p=$_.Properties; if($p.Count -ge 1 -and ([string]$p[0].Value) -match '" + name + "'){ $m=''; $c=''; if($_.Id -eq 1000 -and $p.Count -ge 7){ $m=[string]$p[3].Value; $c=[string]$p[6].Value }; '{0}|{1}|{2}|{3}|{4}' -f $_.TimeCreated.ToString('o'),$_.Id,$p[0].Value,$m,$c } } | Select-Object -First 6; exit 0";
  try {
    const r = run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], { timeout: 6000, windowsHide: true, encoding: 'utf8' });
    if (!r || r.error || r.status !== 0) return null;
    return String(r.stdout || '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
  } catch { return null; }
}

/** One line from windowsAppCrashEvents -> { at, id, app, module, code }, or null for anything else. */
export function parseAppCrashLine(line) {
  const parts = String(line || '').split('|');
  if (parts.length < 3) return null;
  const id = Number(parts[1]);
  if (id !== 1000 && id !== 1002) return null;
  return { at: parts[0], id, app: parts[2], module: (parts[3] || '').trim(), code: (parts[4] || '').trim() };
}

/** A module that belongs to a graphics driver or the graphics layers on top of it (Intel, AMD, NVIDIA, Direct3D, ANGLE). */
export function isGraphicsModule(name) {
  return /^(igd|igc|ig9|igvk|igfx|iigd|ati|amd|nvwgf|nvd3d|nvoglv|nvldumd|d3d\d|dxgi|dxcore|libglesv2|libegl|vulkan-1|vk_swiftshader)/i.test(String(name || '').trim());
}

/** The camera.log sentence for what evaluateGraphicsMode().appCrash found. */
export function describeAppCrash(ac) {
  if (!ac) return '';
  const parsed = (ac.events || []).map(parseAppCrashLine).filter(Boolean);
  const crashes = parsed.filter((p) => p.id === 1000);
  if (crashes.length) {
    const what = crashes.map((p) => (p.module || 'unknown module') + (p.code ? ' (0x' + p.code.replace(/^0x/i, '') + ')' : '')).join(', ');
    const tail = ac.safeOn
      ? ' Safe graphics was on.'
      : ac.graphicsDriver ? (ac.switchedToSafe ? ' That is a graphics driver and Safe graphics was off: Safe graphics is on for the next 30 days.' : ' That is a graphics driver and Safe graphics was off: turning it on in Setup may stop it.') : ' Safe graphics was off.';
    return 'photobooth4u crashed last time: ' + what + '.' + tail;
  }
  if (parsed.length) return 'photobooth4u stopped responding and Windows closed it last time (Windows logged an Application Hang).';
  if (ac.viaEventLog) return 'photobooth4u was closed without a normal quit last time, and Windows recorded no crash for it. It was probably ended from Task Manager or by an installer, or Windows ran short of memory.';
  return 'photobooth4u ended without a normal quit last time (Windows’ crash log could not be read).';
}

function cleanTsList(arr, now, windowMs) {
  return (Array.isArray(arr) ? arr : [])
    .map(Number)
    .filter((t) => Number.isFinite(t) && t > 0 && now - t >= 0 && now - t < windowMs);
}

export function readGraphicsState(dataDir) {
  let raw = {};
  try { raw = JSON.parse(readFileSync(gfxPath(dataDir), 'utf8')) || {}; } catch { raw = {}; }
  return {
    crashes: Array.isArray(raw.crashes) ? raw.crashes : [],
    hangs: Array.isArray(raw.hangs) ? raw.hangs : [],
    startupHangs: Array.isArray(raw.startupHangs) ? raw.startupHangs : [],
    safeAt: Number(raw.safeAt) || 0,
    manualSafe: typeof raw.manualSafe === 'boolean' ? raw.manualSafe : null,
    clearCache: !!raw.clearCache,
    lastAutoRelaunchAt: Number(raw.lastAutoRelaunchAt) || 0,
    lastReason: typeof raw.lastReason === 'string' ? raw.lastReason : '',
    restarts: Array.isArray(raw.restarts) ? raw.restarts : [],
    lastRestartRunAt: Number(raw.lastRestartRunAt) || 0,
    lastCrashRunAt: Number(raw.lastCrashRunAt) || 0
  };
}

export function writeGraphicsState(dataDir, state) {
  try {
    mkdirSync(dataDir, { recursive: true });
    writeFileSync(gfxPath(dataDir), JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

export function clearGpuCaches(dataDir) {
  const removed = [];
  if (!dataDir) return removed;
  for (const name of GPU_CACHE_DIRS) {
    const dir = join(dataDir, name);
    if (!existsSync(dir)) continue;
    try {
      rmSync(dir, { recursive: true, force: true });
      removed.push(name);
    } catch { /* best effort: locked cache will be overwritten next time */ }
  }
  return removed;
}

/**
 * Evaluates whether this launch should run in Safe Graphics mode (hardware acceleration off).
 * Must be called BEFORE app.whenReady() and before Chromium creates any GPU/shader cache files.
 */
export function evaluateGraphicsMode({ dataDir, argv = [], now = Date.now(), platform = process.platform, uptimeMs = uptime() * 1000, shutdownCheck = windowsUnexpectedShutdowns, crashCheck = windowsAppCrashEvents, safeByDefault = safeByDefaultFor(platform) }) {
  const args = Array.isArray(argv) ? argv : [];
  const cliSafe = args.some((a) => a === '--safe-graphics' || a === '--disable-gpu');
  const st = readGraphicsState(dataDir);
  let dirty = false;

  // Check if the previous accelerated launch never reached a responsive ready window (e.g. hung at startup & force-closed).
  const pFile = probePath(dataDir);
  let sawStartupHang = false;
  if (existsSync(pFile)) {
    sawStartupHang = true;
    try { rmSync(pFile, { force: true }); } catch { /* ignore */ }
    st.startupHangs = cleanTsList(st.startupHangs, now, STARTUP_HANG_WINDOW_MS).concat(now);
    st.crashes = cleanTsList(st.crashes, now, CRASH_WINDOW_MS);
    st.hangs = cleanTsList(st.hangs, now, CRASH_WINDOW_MS);
    st.clearCache = true;
    if (st.manualSafe !== false && (st.startupHangs.length >= 2 || st.crashes.length >= 1 || st.hangs.length >= 1)) {
      st.safeAt = now;
      st.lastReason = 'startup-hang';
      st.startupHangs = [];
      st.crashes = [];
    }
    dirty = true;
  }

  // The previous run never removed its run marker. If Windows logged an unexpected shutdown since then, the laptop itself went down.
  // The marker is not removed here (a second launch that quits at once must not hide it); the run that owns the lock overwrites it.
  let restart = null;
  let appCrash = null;
  const runFile = runPath(dataDir);
  if (platform === 'win32' && existsSync(runFile)) {
    let at = 0;
    try { at = Number(JSON.parse(readFileSync(runFile, 'utf8')).at) || 0; } catch { at = 0; }
    if (at > 0 && at !== st.lastRestartRunAt) {
      let events = null;
      try { events = shutdownCheck(at - 60 * 1000); } catch { events = null; }
      // Windows' own log is the proof. Only when it cannot be read, fall back to "the laptop booted after the app started".
      const restarted = Array.isArray(events) ? events.length > 0 : (now - uptimeMs) > at + 5000;
      if (restarted) {
        st.lastRestartRunAt = at;
        st.restarts = cleanTsList(st.restarts, now, RESTART_WINDOW_MS).concat(now);
        st.clearCache = true;   // a power cut can leave half-written GPU shader caches
        let switchedToSafe = false;
        if (st.manualSafe !== false && st.restarts.length >= RESTARTS_FOR_SAFE) {
          st.safeAt = now;
          st.lastReason = 'laptop-restart';
          st.restarts = [];
          switchedToSafe = true;
        }
        restart = { at, count: st.restarts.length, switchedToSafe, events: Array.isArray(events) ? events : [], viaEventLog: Array.isArray(events) };
        dirty = true;
      } else if (at !== st.lastCrashRunAt) {
        // The laptop did not restart, so the app itself ended without a normal quit: a crash, Task Manager, an installer, or Windows
        // short of memory. Windows' Application log says which, and names the module that crashed. Counted once per run marker.
        st.lastCrashRunAt = at;
        let found = null;
        try { found = crashCheck(at - 60 * 1000); } catch { found = null; }
        const lines = Array.isArray(found) ? found : [];
        const parsed = lines.map(parseAppCrashLine).filter(Boolean);
        const crashed = parsed.filter((p) => p.id === 1000);
        const modules = [...new Set(crashed.map((p) => p.module).filter(Boolean))];
        const graphicsDriver = modules.some(isGraphicsModule);
        // Was Safe Graphics on during that run? (Decided the same way as below; the operator's choice wins.)
        const safeOn = st.manualSafe === true || (st.manualSafe !== false && (safeByDefault || (st.safeAt > 0 && now - st.safeAt < safeDaysFor(st.lastReason) * DAY_MS)));
        // The app crashed inside a graphics driver with normal graphics on (the default since 2026-12-06): Safe Graphics for 30 days,
        // unless the operator chose normal graphics. This is the protection Windows laptops had from Safe-by-default before.
        const switchedToSafe = !!(crashed.length && graphicsDriver && !safeOn && st.manualSafe !== false);
        if (switchedToSafe) { st.safeAt = now; st.lastReason = 'graphics-crash'; }
        appCrash = { at, events: lines, viaEventLog: Array.isArray(found), crashes: crashed.length, hangs: parsed.length - crashed.length, modules, graphicsDriver, safeOn, switchedToSafe };
        if (crashed.length) st.clearCache = true;   // a crash can leave half-written GPU shader caches
        dirty = true;
      }
    }
  }

  // Earlier builds (<= 1.1.187) passed renderer OOM stops into recordGpuCrash, locking 8 GB laptops into
  // 30-day Safe Graphics where Canvas 2D surfaces move out of GPU VRAM into the Tab renderer and worsen OOMs.
  // Heal any trapped laptop automatically on upgrade (manualSafe === true still wins below).
  if (st.safeAt && /^gpu-crash:.*oom/i.test(String(st.lastReason || ''))) {
    st.safeAt = 0;
    st.lastReason = '';
    st.crashes = [];
    dirty = true;
  }

  let safe = false;
  let reason = 'normal';
  if (cliSafe) {
    safe = true;
    reason = 'cli';
  } else if (st.manualSafe === true) {
    safe = true;
    reason = 'manual';
  } else if (st.manualSafe === false) {
    safe = false;
    reason = 'manual-off';
  } else if (st.safeAt && now - st.safeAt < safeDaysFor(st.lastReason) * DAY_MS) {
    safe = true;
    reason = st.lastReason || 'auto';
  } else if (safeByDefault) {
    safe = true;
    reason = 'default';
  }

  let clearedCaches = [];
  if (st.clearCache) {
    clearedCaches = clearGpuCaches(dataDir);
    st.clearCache = false;
    dirty = true;
  }

  if (dirty) writeGraphicsState(dataDir, st);

  return {
    safe,
    reason,
    sawStartupHang,
    clearedCaches,
    manualSafe: st.manualSafe,
    safeAt: st.safeAt,
    restart,
    appCrash,
    state: st
  };
}

/**
 * Computes Chromium command-line switches for the given OS and graphics mode.
 * Pure function so unit tests can assert exact flags across Windows and macOS.
 */
export function buildChromiumSwitches({ platform = process.platform, safe = false } = {}) {
  const isWin = platform === 'win32';
  const switches = [['force-color-profile', 'srgb']];
  if (safe) {
    switches.push([
      'disable-features',
      isWin ? 'CalculateNativeWinOcclusion,MediaFoundationVideoCapture,SkiaGraphite' : 'CalculateNativeWinOcclusion'
    ]);
    return { disableHardwareAcceleration: true, switches };
  }
  if (isWin) {
    // Keep DirectShow (MediaFoundationVideoCapture off for USB webcams/ASUS Frame Server),
    // disable SkiaGraphite (Dawn/Graphite hangs Intel UHD/Iris Xe & AMD Radeon on Windows 11),
    // stay on battle-tested Ganesh + ANGLE D3D11, and do NOT force enable-gpu-rasterization.
    switches.push(['use-angle', 'd3d11']);
    switches.push(['disable-features', 'CalculateNativeWinOcclusion,MediaFoundationVideoCapture,SkiaGraphite']);
  } else {
    switches.push(['disable-features', 'CalculateNativeWinOcclusion,MediaFoundationVideoCapture']);
  }
  return { disableHardwareAcceleration: false, switches };
}

/** Marks the start of an accelerated window launch; cleared once the window loads & responds. */
export function markStartupBegin(dataDir) {
  if (!dataDir) return;
  try {
    mkdirSync(dataDir, { recursive: true });
    const fd = openSync(probePath(dataDir), 'w');
    writeSync(fd, String(Date.now()));
    fsyncSync(fd);
    closeSync(fd);
  } catch { /* ignore */ }
}

/** Clears the startup marker after the window finishes loading and proves responsive (or on normal quit). */
export function markStartupReady(dataDir) {
  if (!dataDir) return;
  try { rmSync(probePath(dataDir), { force: true }); } catch { /* ignore */ }
}

/** Records a GPU child-process crash; activates Safe Graphics on 2nd crash in 7 days (or 1st after a hang). */
export function recordGpuCrash({ dataDir, reason = '', safe = false, now = Date.now() }) {
  const st = readGraphicsState(dataDir);
  // Out-of-memory stops are never a graphics-driver crash; Safe Graphics moves canvas buffers into
  // the renderer process and makes OOMs more likely.
  if (/\boom\b|renderer-oom/i.test(String(reason || ''))) {
    return { switchedToSafe: false, count: st.crashes.length, state: st };
  }
  st.clearCache = true;
  if (safe || st.manualSafe === false) {
    writeGraphicsState(dataDir, st);
    return { switchedToSafe: false, count: st.crashes.length, state: st };
  }
  st.crashes = cleanTsList(st.crashes, now, CRASH_WINDOW_MS).concat(now);
  st.hangs = cleanTsList(st.hangs, now, CRASH_WINDOW_MS);
  st.startupHangs = cleanTsList(st.startupHangs, now, STARTUP_HANG_WINDOW_MS);
  let switchedToSafe = false;
  if (st.crashes.length >= 2 || st.hangs.length >= 1 || st.startupHangs.length >= 1) {
    st.safeAt = now;
    st.lastReason = 'gpu-crash' + (reason ? ':' + String(reason).slice(0, 32) : '');
    st.crashes = [];
    switchedToSafe = true;
  }
  writeGraphicsState(dataDir, st);
  return { switchedToSafe, count: st.crashes.length, state: st };
}

/**
 * Records a sustained BrowserWindow "unresponsive" freeze ("Not Responding").
 * When hardware acceleration was active, switches to Safe Graphics immediately so the laptop
 * heals itself instead of hanging on every subsequent launch.
 */
export function recordUnresponsive({ dataDir, safe = false, now = Date.now(), thin = false }) {
  const st = readGraphicsState(dataDir);
  st.clearCache = true;
  st.hangs = cleanTsList(st.hangs, now, CRASH_WINDOW_MS).concat(now);
  let switchedToSafe = false;
  // A thin laptop (4 processor threads or fewer: Surface Pro / Surface Go class) freezes because its processor is busy, and Safe
  // Graphics would hand it the drawing too, so it stays on normal graphics and the page is reloaded instead. Startup hangs and
  // graphics-driver crashes still switch it to Safe Graphics.
  if (!safe && !thin && st.manualSafe !== false) {
    st.safeAt = now;
    st.lastReason = 'unresponsive';
    switchedToSafe = true;
  }
  const canAutoRelaunch = switchedToSafe && (!st.lastAutoRelaunchAt || now - st.lastAutoRelaunchAt >= AUTO_RELAUNCH_COOLDOWN_MS);
  writeGraphicsState(dataDir, st);
  return { switchedToSafe, canAutoRelaunch, state: st };
}

/** False inside the 5-minute cooldown after an automatic relaunch, so a page that keeps dying can never restart the app in a loop. */
export function canAutoRelaunchNow({ dataDir, now = Date.now() }) {
  const st = readGraphicsState(dataDir);
  return !st.lastAutoRelaunchAt || now - st.lastAutoRelaunchAt >= AUTO_RELAUNCH_COOLDOWN_MS;
}

export function markAutoRelaunch({ dataDir, now = Date.now() }) {
  const st = readGraphicsState(dataDir);
  st.lastAutoRelaunchAt = now;
  writeGraphicsState(dataDir, st);
}

/** Manual operator override from Setup -> licence & diagnostics: mode = 'on' | 'off' | 'auto'. */
export function setManualSafeGraphics({ dataDir, mode = 'auto' }) {
  const st = readGraphicsState(dataDir);
  st.clearCache = true;
  if (mode === 'on') {
    st.manualSafe = true;
    st.lastReason = 'manual';
  } else if (mode === 'off') {
    st.manualSafe = false;
    st.safeAt = 0;
    st.crashes = [];
    st.hangs = [];
    st.startupHangs = [];
    st.lastReason = '';
  } else {
    st.manualSafe = null;
    st.safeAt = 0;
    st.crashes = [];
    st.hangs = [];
    st.startupHangs = [];
    st.lastReason = '';
  }
  writeGraphicsState(dataDir, st);
  return {
    manualSafe: st.manualSafe,
    safeNextLaunch: st.manualSafe === true,
    mode: st.manualSafe === true ? 'on' : st.manualSafe === false ? 'off' : 'auto'
  };
}

/** Plain summary for the booth's Diagnostics drawer. */
export function graphicsStatusSummary({ dataDir, activeSafe, activeReason, platform = process.platform }) {
  const st = readGraphicsState(dataDir);
  const mode = st.manualSafe === true ? 'on' : st.manualSafe === false ? 'off' : 'auto';
  return {
    safe: !!activeSafe,
    safeByDefault: safeByDefaultFor(platform),   // true: "Use normal graphics" must send 'off', because 'auto' means Safe here
    reason: String(activeReason || 'normal'),
    mode,
    manualSafe: st.manualSafe,
    safeAt: st.safeAt || 0,
    lastReason: st.lastReason || ''
  };
}

/**
 * Tracks renderer (Tab) memory usage in RAM at a fast cadence (e.g. every 30 s) so an OOM stop — where Windows has
 * already reaped the Tab process and Electron reports `Tab 0 MB` — still logs the last live Tab size and peak before
 * the stop. Emits compact `[memory]` lines on a slower schedule (default 5 min) or whenever Tab memory crosses a new
 * +150 MB high-water mark so camera.log stays small while still distinguishing steady leaks from single-session spikes.
 */
export function createMemoryTracker({
  getSystemMemoryInfo,
  getAppMetrics,
  now = Date.now,
  logIntervalMs = 5 * 60 * 1000,
  peakStepMB = 150
} = {}) {
  const toMB = (kb) => Math.round((Number(kb) || 0) / 1024);
  let lastAlive = null;
  let peakTabMB = 0;
  let peakTabPrivateMB = 0;
  let lastLoggedAt = 0;
  let lastLoggedPeakMB = 0;

  function read() {
    try {
      const m = typeof getSystemMemoryInfo === 'function' ? (getSystemMemoryInfo() || {}) : {};
      const list = typeof getAppMetrics === 'function' ? (getAppMetrics() || []) : [];
      let tabMB = 0, tabPrivateMB = 0, tabOsPeakMB = 0, tabCount = 0, hasZeroTab = false, gpuMB = 0, appTotalMB = 0;
      const procs = [];
      for (const p of list) {
        if (!p) continue;
        const ws = toMB(p.memory && p.memory.workingSetSize);
        const priv = toMB(p.memory && p.memory.privateBytes);
        const osPeak = toMB(p.memory && p.memory.peakWorkingSetSize);
        appTotalMB += ws;
        if (p.type === 'Tab') {
          tabCount++;
          if (ws === 0) hasZeroTab = true;
          tabMB += ws;
          tabPrivateMB += priv;
          tabOsPeakMB += Math.max(ws, osPeak);
        } else if (p.type === 'GPU') {
          gpuMB += ws;
        }
        procs.push((p.type || 'Unknown') + ' ' + ws + ' MB');
      }
      return {
        at: Number(now()) || Date.now(),
        freeMB: toMB(m.free),
        totalMB: toMB(m.total),
        tabMB,
        tabPrivateMB,
        tabOsPeakMB,
        tabCount,
        hasZeroTab,
        gpuMB,
        appTotalMB,
        procs: procs.join(', ')
      };
    } catch {
      return null;
    }
  }

  function record(snap) {
    if (!snap || !(snap.tabMB > 0)) return;
    lastAlive = snap;
    const peakNow = Math.max(snap.tabMB, snap.tabOsPeakMB || 0);
    if (peakNow > peakTabMB) peakTabMB = peakNow;
    if (snap.tabPrivateMB > peakTabPrivateMB) peakTabPrivateMB = snap.tabPrivateMB;
  }

  function tick() {
    const snap = read();
    if (!snap || !(snap.tabMB > 0)) return null;
    record(snap);
    const due = !lastLoggedAt || (snap.at - lastLoggedAt >= logIntervalMs);
    const highNow = Math.max(snap.tabMB, snap.tabOsPeakMB || 0);
    const newHigh = highNow >= lastLoggedPeakMB + peakStepMB;
    if (!due && !newHigh) return null;
    lastLoggedAt = snap.at;
    if (highNow > lastLoggedPeakMB) lastLoggedPeakMB = highNow;
    const detail = (snap.tabPrivateMB > 0 ? 'priv ' + snap.tabPrivateMB + ' MB, ' : '') + 'peak ' + peakTabMB + ' MB';
    return '[memory] tab ' + snap.tabMB + ' MB (' + detail + '), gpu ' + snap.gpuMB + ' MB, app ' + snap.appTotalMB + ' MB, laptop ' + snap.freeMB + ' MB free of ' + snap.totalMB + ' MB';
  }

  function formatCrashSnapshot({ resetAlive = true } = {}) {
    const snap = read();
    const prev = lastAlive;
    const prevPeak = peakTabMB;
    const prevPeakPriv = peakTabPrivateMB;
    if (resetAlive) {
      lastAlive = null;
      peakTabMB = 0;
      peakTabPrivateMB = 0;
      lastLoggedPeakMB = 0;
    }
    if (!snap) {
      if (!prev) return '';
      const privPart = prev.tabPrivateMB > 0 ? ', priv ' + prev.tabPrivateMB + ' MB' : '';
      return ' (last before stop: tab ' + prev.tabMB + ' MB' + privPart + ', peak ' + prevPeak + ' MB, laptop ' + prev.freeMB + ' MB free of ' + prev.totalMB + ' MB)';
    }
    let tail = '';
    const tabDropped = snap.tabMB === 0 || snap.hasZeroTab || (prev && snap.tabCount < prev.tabCount);
    if (tabDropped && prev) {
      const ageSec = Math.max(0, Math.round((snap.at - prev.at) / 1000));
      const privPart = prev.tabPrivateMB > 0 ? ', priv ' + prev.tabPrivateMB + ' MB' : '';
      const peakPrivPart = prevPeakPriv > 0 && prevPeakPriv !== prev.tabPrivateMB ? ' / priv ' + prevPeakPriv + ' MB' : '';
      tail = '; last before stop ' + ageSec + 's ago: tab ' + prev.tabMB + ' MB' + privPart + ', peak ' + prevPeak + ' MB' + peakPrivPart + ', laptop ' + prev.freeMB + ' MB free';
    } else if (snap.tabMB > 0 && prevPeak > snap.tabMB) {
      tail = '; peak tab ' + prevPeak + ' MB';
    }
    return ' (laptop memory: ' + snap.freeMB + ' MB free of ' + snap.totalMB + ' MB; app: ' + snap.procs + tail + ')';
  }

  return {
    read,
    tick,
    formatCrashSnapshot,
    state: () => ({ lastAlive, peakTabMB, peakTabPrivateMB, lastLoggedAt, lastLoggedPeakMB })
  };
}
