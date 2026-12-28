// The Print Helper, built into the app: silent printing to a named printer
// (Windows: .NET printing in PowerShell; Mac: CUPS `lp`) and, on Windows, the
// Nikon / Canon EOS / Sony Alpha camera over USB through Windows' own camera driver (camera-worker.ps1).
// Same endpoints as tools/print-helper/print-helper.js, served to the booth at
// app://booth/helper/... (same origin, so no CORS or permission prompts).
import { tmpdir, platform, release as osRelease } from 'node:os';
import { join } from 'node:path';
import { writeFile, rm, mkdtemp, mkdir, readFile } from 'node:fs/promises';
import { readFileSync, writeFileSync, existsSync, readdirSync, statSync, mkdirSync } from 'node:fs';
import { spawn } from 'node:child_process';
import net from 'node:net';
import { discoverNetworkPrinters, ippCaps, ippPrintDirect, waitIppIdle, checkIppJobStatus, pickMediaName, mediaSizeMm, directFormats, labelMediaType, diagNetworkInfo, ippDiagProbe, ippDiagPrint } from './netprinters.mjs';
import { probeUsbPrinters, makeUsbIppTransport, usbSelphyPrint, usbDnpPrint, usbDnpStatus, usbEscprPrint, setWinUsbPrintBridge } from './usbipp.mjs';
import { canScanUsbOffProcess, scanUsbOffProcess, stopUsbEnum } from './usb-enum.mjs';
import { SELPHY_SPECS, selphySpecFor } from './selphyusb.mjs';
import { DNP_SHEETS, dnpSheetFor } from './dnpusb.mjs';
import { EPSON_BORDERLESS_PAPERS, epsonBorderlessPaper, isEpsonL8050Name } from './escprusb.mjs';
import { createHotFolderStore, detectDnpHotFolders, dropToHotFolder } from './hotfolder.mjs';
import { createWinPrintWorker } from './winprint-worker.mjs';
import * as gopro from './cam-gopro.mjs';

export const HELPER_VERSION = '1.1.12-app';
const IS_WIN = platform() === 'win32';
const IS_MAC = platform() === 'darwin' || process.env.PB_TEST_MAC_CAMERA === '1';   // (the env var lets tests run the Mac camera path on another system)
const PS = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass'];
let WORKER_PS = '';
// A PowerShell script file needs exactly ONE byte-order mark at the top (Windows PowerShell 5.1 reads it as UTF-8 that way).
// Two make PowerShell run the first comment line as code, so `param([int]$Port)` is ignored and the camera part connects to
// port 0 ("The requested address is not valid in its context 127.0.0.1:0"). Desktop 1.1.87 shipped that way.
export const psFileText = (src) => '﻿' + String(src == null ? '' : src).replace(/^﻿+/, '');
let log = (m) => console.log('[helper] ' + m);
let winPrintWorker = null;
function getWinPrintWorker() {
  if (!IS_WIN) return null;
  if (!winPrintWorker) winPrintWorker = createWinPrintWorker({ logger: (m) => log(m) });
  return winPrintWorker;
}
let shrinkPage = null;   // (png Buffer, scale) -> png Buffer of the same size, the picture smaller in the middle on white. Given by the app (Electron).

let toJpeg = null;       // (png Buffer) -> jpeg Buffer. Given by the app (Electron). Needed for printing straight to a printer over IPP.
let rasterize = null;    // (png / jpeg Buffer, page spec) -> PWG Raster Buffer. Given by the app (Electron). For printers that take only PWG Raster (Brother DCP-T420W).
let buildSelphyJob = null;   // (png / jpeg Buffer, wMm, hMm, paperName) -> { data: Buffer, spec }. Given by Electron for native Canon SELPHY USB printing (Neo YUV444).
let selphyBleedJpeg = null;  // (png / jpeg Buffer, wMm, hMm, paperName) -> jpeg Buffer | null. Edge-clamped full-bleed pad for direct IPP SELPHY.
let selphyPrintOpts = {};
let buildDnpJob = null;      // (png / jpeg Buffer, opts) -> { data: Buffer, sheet, cut, matte }. Given by Electron for direct DNP USB printing (ESC 'P' YMC BMP).
let dnpPrintOpts = {};
let buildEscprJob = null;    // (png / jpeg Buffer, opts) -> { data: Buffer, geo, media, qualityCode }. Given by Electron for direct Epson ESC/P-R USB printing (L805, L8050...).
let escprPrintOpts = {};
let pickHotFolderDir = null; // () => Promise<string> native OS folder picker (Electron dialog)
const hotFolderStore = createHotFolderStore('');
let ippWaitOpts = {};
let directFile = '';     // where the printers used without a driver are remembered between runs

// Printers used straight over IPP (Wi-Fi: Canon SELPHY, Brother DCP-T420W...), with no Windows / Mac driver. They show up
// in the printer list under a name like "Brother DCP-T420W (direct 192.168.1.50)" and the booth picks them like any other.
const direct = new Map();   // name -> { ip, port, path }
// USB printers used straight over libusb when no OS print queue exists for them:
// driverless IPP-over-USB (7/1/4), native Canon SELPHY Neo USB (CP820–CP1500), native DNP ESC 'P' USB (DS-RX1 / DS620 / DS40),
// or native Epson ESC/P-R USB (L805, L8050, L3250...).
const usbDirect = new Map();   // name -> usbProbe entry (with usbMode: 'ipp' | 'selphy' | 'dnp' | 'escpr')
let usbDirectAt = 0;
function loadDirect() {
  try {
    const a = JSON.parse(readFileSync(directFile, 'utf8'));
    for (const d of Array.isArray(a) ? a : []) if (d && d.name && /^\d{1,3}(\.\d{1,3}){3}$/.test(d.ip || '')) direct.set(String(d.name), { ip: d.ip, port: Number(d.port) || 631, path: String(d.path || '') });
  } catch { /* none saved yet */ }
}
function saveDirect() {
  if (!directFile) return;
  try { writeFileSync(directFile, JSON.stringify([...direct].map(([name, v]) => ({ name, ...v })))); } catch { /* ignore */ }
}

function directTarget(name) {
  const hf = hotFolderStore.get(name);
  if (hf) return { kind: 'hot-folder', entry: hf };
  if (direct.has(name)) {
    const d = direct.get(name);
    return { kind: 'wifi', ip: d.ip, port: d.port, path: d.path, transport: null };
  }
  if (usbDirect.has(name)) {
    const entry = usbDirect.get(name);
    if (entry.usbMode === 'selphy') return { kind: 'usb-selphy', entry };
    if (entry.usbMode === 'dnp') return { kind: 'usb-dnp', entry };
    if (entry.usbMode === 'escpr') return { kind: 'usb-escpr', entry };
    return { kind: 'usb', ip: 'localhost', port: 631, path: '', entry, transport: makeUsbIppTransport(entry) };
  }
  return null;
}

async function refreshUsbDirect(sysList, force, preFound) {
  if (!force && usbDirectAt && Date.now() - usbDirectAt < 8000) return;
  usbDirectAt = Date.now();
  try {
    const found = Array.isArray(preFound) ? preFound : await probeUsbPrinters({ force: !!force, logger: log });
    usbDirect.clear();
    const sys = (sysList || []).map((n) => ({ name: n, port: '', host: '' }));
    for (const p of found) {
      const canSelphy = !!(p.isSelphy && p.hasSelphyUsb && buildSelphyJob);
      const canDnp = !!(p.isDnp && p.hasDnpUsb && buildDnpJob);
      const canIpp = !!p.hasIppUsb;
      const canEscpr = !!(p.isEpsonEscpr && p.hasEscprUsb && buildEscprJob);
      if (!canSelphy && !canDnp && !canIpp && !canEscpr) continue;
      // On both Windows and macOS, if the OS already has a print queue for this model (e.g. official DNP Windows/macOS
      // driver, macOS AirPrint/CUPS queue, Brother USB driver, or Microsoft IPP), keep using that OS queue rather than
      // showing a duplicate "(USB direct)" entry that can conflict with the OS holding the USB interface.
      if (installedAs({ ip: '', name: p.name }, sys)) continue;
      const clean = String(p.name || 'USB printer').replace(/\s*\(USB[^)]*\)\s*$/i, '').replace(/[^\w .\-+]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 48) || 'USB printer';
      const label = clean + ' (USB direct)';
      usbDirect.set(label, { ...p, usbMode: canSelphy ? 'selphy' : canDnp ? 'dnp' : canIpp ? 'ipp' : 'escpr' });
    }
  } catch { /* libusb unavailable or no USB printers */ }
}

let getSpinInboxDir = () => '';
const movieState = { active: false, state: 'idle', startedAt: 0, brand: '', outDir: '', error: '' };
function readMovieProgress() {
  const dir = movieState.outDir || (typeof getSpinInboxDir === 'function' ? String(getSpinInboxDir() || '') : '');
  let bytesDownloaded = 0, totalBytes = 0, filename = '';
  if (dir && existsSync(dir)) {
    try {
      const partName = readdirSync(dir).find((n) => n.endsWith('.part') && !n.endsWith('.part.meta'));
      if (partName) {
        const partPath = join(dir, partName);
        try { bytesDownloaded = statSync(partPath).size || 0; } catch { /* ignore */ }
        const metaPath = partPath + '.meta';
        if (existsSync(metaPath)) {
          try {
            const m = JSON.parse(readFileSync(metaPath, 'utf8'));
            totalBytes = Number(m && m.total) || 0;
            filename = String((m && m.filename) || partName.slice(0, -5));
          } catch { /* ignore */ }
        }
        if (!filename) filename = partName.slice(0, -5);
      }
    } catch { /* ignore */ }
  }
  const pct = totalBytes > 0 ? Math.min(100, Math.round((bytesDownloaded / totalBytes) * 100)) : 0;
  return {
    ok: true,
    active: movieState.active,
    state: movieState.state,
    startedAt: movieState.startedAt,
    elapsedMs: movieState.startedAt ? Math.max(0, Date.now() - movieState.startedAt) : 0,
    brand: movieState.brand,
    outDir: dir,
    filename,
    bytesDownloaded,
    totalBytes,
    pct,
    error: movieState.error
  };
}

const warmTimers = [];
function clearWarmTimers() {
  while (warmTimers.length) clearTimeout(warmTimers.pop());
}
function scheduleWarm(fn, delayMs) {
  const t = setTimeout(() => {
    const idx = warmTimers.indexOf(t);
    if (idx >= 0) warmTimers.splice(idx, 1);
    try { fn(); } catch { /* ignore */ }
  }, delayMs);
  if (t.unref) t.unref();
  warmTimers.push(t);
}

export function initHelper({ workerPath, logger, shrinkPage: shrink, toJpeg: jpeg, rasterize: raster, selphyJob, selphyBleedJpeg: selphyBleed, selphyPrintOpts: sOpts, dnpJob, dnpPrintOpts: dOpts, escprJob, escprPrintOpts: eOpts, hotFoldersFile, pickHotFolder, ippWaitOpts: iOpts, directPrintersFile, spinInboxDir, deferWarm = false }) {
  clearWarmTimers();
  if (logger) { log = logger; gopro.setLogger((m) => log('GoPro: ' + m)); }
  if (typeof shrink === 'function') shrinkPage = shrink;
  if (typeof jpeg === 'function') toJpeg = jpeg;
  if (typeof raster === 'function') rasterize = raster;
  if (typeof selphyJob === 'function') buildSelphyJob = selphyJob;
  else if (selphyJob === null) buildSelphyJob = null;
  if (typeof selphyBleed === 'function') selphyBleedJpeg = selphyBleed;
  else if (selphyBleed === null) selphyBleedJpeg = null;
  selphyPrintOpts = sOpts && typeof sOpts === 'object' ? sOpts : {};
  if (typeof dnpJob === 'function') buildDnpJob = dnpJob;
  else if (dnpJob === null) buildDnpJob = null;
  dnpPrintOpts = dOpts && typeof dOpts === 'object' ? dOpts : {};
  if (typeof escprJob === 'function') buildEscprJob = escprJob;
  else if (escprJob === null) buildEscprJob = null;
  escprPrintOpts = eOpts && typeof eOpts === 'object' ? eOpts : {};
  if (typeof pickHotFolder === 'function') pickHotFolderDir = pickHotFolder;
  else if (pickHotFolder === null) pickHotFolderDir = null;
  if (hotFoldersFile !== undefined) hotFolderStore.load(hotFoldersFile || '');
  ippWaitOpts = iOpts && typeof iOpts === 'object' ? iOpts : {};
  if (typeof spinInboxDir === 'function') getSpinInboxDir = spinInboxDir;
  else if (typeof spinInboxDir === 'string') getSpinInboxDir = () => spinInboxDir;
  usbDirect.clear();
  usbDirectAt = 0;
  if (IS_WIN) {
    setWinUsbPrintBridge({
      usbPrintList: () => getWinPrintWorker().usbPrintList(),
      usbPrintDnpStatus: (o) => getWinPrintWorker().usbPrintDnpStatus(o),
      usbPrintDnpPrint: (o) => getWinPrintWorker().usbPrintDnpPrint(o),
      usbRawOpen: (o) => getWinPrintWorker().usbRawOpen(o),
      usbRawRead: (id, o) => getWinPrintWorker().usbRawRead(id, o),
      usbRawWrite: (id, file, o) => getWinPrintWorker().usbRawWrite(id, file, o),
      usbRawClose: (id) => getWinPrintWorker().usbRawClose(id)
    });
  }
  if (directPrintersFile) { directFile = directPrintersFile; loadDirect(); }
  try { WORKER_PS = readFileSync(workerPath, 'utf8').replace(/^\uFEFF+/, ''); } catch { WORKER_PS = ''; }   // no BOM here: the one written in front of it at start-up is the only one PowerShell may see (two broke every start in 1.1.87)
  if (deferWarm) {
    // Stagger PowerShell/.NET workers after window creation so lower-end laptops (e.g. ASUS VivoBook)
    // do not run two csc.exe compilations + WMI + Chromium startup at the exact same millisecond.
    // Any explicit /status, /camera/*, /paper, or /print request still starts its worker immediately on demand.
    scheduleWarm(() => { refreshPrinters(); }, 1500);
    if (IS_WIN && WORKER_PS) {
      scheduleWarm(() => { camStart().catch((e) => log(String(e && e.message || e))); }, 2500);
      scheduleWarm(() => { getWinPrintWorker()?.warm(); }, 6000);
    }
  } else {
    refreshPrinters();
    if (IS_WIN && WORKER_PS) {
      camStart().catch((e) => log(String(e && e.message || e)));
      getWinPrintWorker()?.warm();
    }
  }
}

// Every command gets a time limit. Without one, a stuck Windows print spooler (Get-CimInstance Win32_Printer waits on it) or a
// CUPS queue whose network printer is switched off (lpstat / lpoptions / lp wait for it) never answered: the printer list stayed
// "loading" for the rest of the session and every later print for that printer queued behind the one that never finished.
const RUN_TIMEOUT_MS = 60 * 1000;          // look-ups: printer list, paper sizes, queue options
export const RUN_PRINT_TIMEOUT_MS = 4 * 60 * 1000;   // sending a job (large pages, several copies, a busy spooler)
function killTree(p) {
  try {
    if (process.platform === 'win32' && p.pid) spawn('taskkill', ['/PID', String(p.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => { });
    else p.kill('SIGKILL');
  } catch { /* already gone */ }
}
function run(cmd, args, input, timeoutMs = RUN_TIMEOUT_MS) {
  return new Promise((resolve) => {
    let out = '', err = '', p, done = false, timer = null;
    const finish = (r) => { if (done) return; done = true; if (timer) clearTimeout(timer); resolve(r); };
    try { p = spawn(cmd, args, { windowsHide: true }); } catch (e) { finish({ code: -1, out: '', err: String(e && e.message || e) }); return; }
    timer = setTimeout(() => {
      killTree(p);
      log('"' + cmd + '" did not finish in ' + Math.round(timeoutMs / 1000) + ' s and was stopped');
      finish({ code: -2, out, err: (err ? err + '\n' : '') + cmd + ' timed out after ' + Math.round(timeoutMs / 1000) + ' s' });
    }, timeoutMs);
    if (timer.unref) timer.unref();
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { err += d; });
    p.on('error', (e) => finish({ code: -1, out, err: String(e && e.message || e) }));
    p.on('close', (code) => finish({ code, out, err }));
    p.stdin.on('error', () => { });   // the command ended before reading its input
    if (input !== undefined) p.stdin.write(input);
    p.stdin.end();
  });
}

export const _runForTest = run;   // scripts/test-perf-hotpaths.mjs

// ---------- printers (listed in the background, so /status answers at once) ----------
let printersCache = { at: 0, list: [], loading: null };
async function listPrinters() {
  if (IS_WIN) {
    const r = await run('powershell.exe', [...PS, '-Command', '[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-CimInstance Win32_Printer | ForEach-Object { $_.Name }']);
    return r.out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  }
  // Merge both `lpstat -e` (CUPS/AirPrint destinations) and `lpstat -a` (local USB/driver queues) so macOS USB queues are never missed.
  const [eRes, aRes] = await Promise.all([run('lpstat', ['-e']), run('lpstat', ['-a'])]);
  const seen = new Set();
  const out = [];
  const add = (n) => { const s = String(n || '').trim(); if (s && !seen.has(s)) { seen.add(s); out.push(s); } };
  for (const line of eRes.out.split(/\r?\n/)) add(line);
  for (const line of aRes.out.split(/\r?\n/)) {
    const m = /^(\S+)\s+(?:not\s+)?accepting\b/i.exec(line.trim());
    if (m) add(m[1]);
  }
  return out;
}
function refreshPrinters() {
  if (printersCache.loading) return printersCache.loading;
  // An empty answer (PowerShell slow or failed right after start-up) never replaces a good list, and is asked for again next time.
  printersCache.loading = listPrinters().then((list) => {
    if (!list.length && printersCache.list.length) return printersCache.list;
    printersCache.list = list; printersCache.at = list.length ? Date.now() : 0; return list;
  })
    .catch(() => printersCache.list).finally(() => { printersCache.loading = null; });
  return printersCache.loading;
}
async function systemPrinters(force) {
  if (force) return refreshPrinters();
  if (!printersCache.at) { await Promise.race([refreshPrinters(), new Promise((r) => setTimeout(r, 6000))]); return printersCache.list; }
  if (Date.now() - printersCache.at > 10000) refreshPrinters();
  return printersCache.list;
}
// The computer's own printers, then configured Hot Folders, then Wi-Fi direct IPP printers, then USB direct printers.
async function printers(force) {
  const list = await systemPrinters(force);
  await refreshUsbDirect(list, force);
  const extra = [...hotFolderStore.names(), ...direct.keys(), ...usbDirect.keys()].filter((n) => !list.includes(n));
  return extra.length ? [...list, ...extra] : list;
}

// Remembers a printer to print to straight over IPP. Asks it first, so a wrong address is caught here and not at the event.
async function addDirectPrinter({ ip, port, path, name }) {
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(ip || '')) return { ok: false, error: 'Bad printer address.' };
  const p = Number(port) || 631, rp = /^\/[\w\-./]*$/.test(path || '') ? path : '';
  const caps = await ippCaps(ip, p, rp);
  if (!caps) return { ok: false, error: 'The printer at ' + ip + ' did not answer. Is it on and on the same Wi-Fi as this computer?' };
  const can = directFormats(caps, !!rasterize);   // a JPEG, or (a Brother DCP-T420W) a PWG Raster page the app makes itself
  if (!can.jpeg && !can.pwg) return { ok: false, error: (caps.model || name || 'This printer') + ' can’t take photos straight from the app. Use “Add to this computer” instead.' };
  const label = (String(name || caps.model || 'Photo printer').replace(/\s*\(direct[^)]*\)\s*$/i, '').replace(/[^\w .\-+]/g, ' ').replace(/\s+/g, ' ').trim() || 'Photo printer').slice(0, 48);
  const full = label + ' (direct ' + ip + ')';
  for (const [n, v] of [...direct]) if (v.ip === ip && n !== full) direct.delete(n);
  direct.set(full, { ip, port: p, path: caps.path });
  saveDirect();
  log('Direct printer: ' + full + ' (' + (caps.model || 'unknown model') + ')');
  return { ok: true, printer: full, direct: true };
}

// Verified English labels from Epson's official macOS L8050 PPD (/etc/cups/ppd/EPSON_L8050_Series.ppd).
// Used as a fallback whenever the PPD file cannot be read or leaves a numeric choice unlabeled; the PPD's own
// translation strings always win first so every Mac printer (L8050, L3210, Canon, Brother, HiTi, DNP...) gets
// its exact driver text instead of raw codes like "0", "145", or "306".
const MAC_EPSON_L8050_MEDIA_LABELS = {
  '0': 'Plain paper',
  '2': 'Epson Photo Quality Ink Jet',
  '12': 'Epson Matte',
  '13': 'Epson Premium Glossy',
  '15': 'Epson Premium Semigloss',
  '26': 'Disc Label',
  '75': 'Epson Photo Stickers',
  '92': 'Epson Ultra Glossy',
  '93': 'Envelope',
  '142': 'Letterhead',
  '145': 'Photo Paper Glossy',
  '198': 'PVC ID Card (Borders)',
  '199': 'PVC ID Card (Borderless)'
};
const MAC_EPSON_L8050_QUALITY_LABELS = {
  '302': 'Economy',
  '303': 'Normal',
  '304': 'Fine',
  '305': 'Quality',
  '306': 'High Quality',
  '308': 'Draft'
};
const MAC_EPSON_L8050_CHOICE_LABELS = {
  MediaType: MAC_EPSON_L8050_MEDIA_LABELS,
  EPIJ_Medi: MAC_EPSON_L8050_MEDIA_LABELS,
  EPIJ_Qual: MAC_EPSON_L8050_QUALITY_LABELS
};

function decodePpdString(s) {
  return String(s || '')
    .replace(/(?:<[0-9A-Fa-f]{2}>)+/g, (m) => {
      try { return Buffer.from(m.replace(/[<>]/g, ''), 'hex').toString('utf8'); } catch { return m; }
    })
    .trim();
}

function parsePpdChoiceLabels(ppd) {
  const byKey = Object.create(null);
  const put = (key, val, rawLabel, prefer) => {
    const label = decodePpdString(rawLabel);
    if (!key || !val || !label) return;
    const map = byKey[key] || (byKey[key] = Object.create(null));
    if (!map[val] || prefer || /^\d+$/.test(map[val])) map[val] = label;
  };
  for (const line of String(ppd || '').split(/\r?\n/)) {
    let m = /^\*en(?:_[A-Za-z]{2})?\.([A-Za-z0-9_-]+)\s+([^\s/:]+)\/([^:\r\n]+):/.exec(line);
    if (m) { put(m[1], m[2], m[3], true); continue; }
    m = /^\*([A-Za-z0-9_-]+)\s+([^\s/:]+)\/([^:\r\n]+):/.exec(line);
    if (m) put(m[1], m[2], m[3], false);
  }
  return byKey;
}

function fallbackChoiceLabel(printer, key, val) {
  if (/^EPIJ_Qual$/i.test(key) && MAC_EPSON_L8050_QUALITY_LABELS[val]) return MAC_EPSON_L8050_QUALITY_LABELS[val];
  if (EPSON_L8050.test(String(printer || ''))) {
    const map = MAC_EPSON_L8050_CHOICE_LABELS[key];
    if (map && map[val]) return map[val];
  }
  return '';
}

function parseCupsOptionsOutput(lpoptionsOut, ppdText, printer) {
  const ppdLabels = ppdText ? parsePpdChoiceLabels(ppdText) : Object.create(null);
  return String(lpoptionsOut || '').split(/\r?\n/).flatMap((line) => {
    const m = /^([^/:]+)\/([^:]*):\s*(.*)$/.exec(line);
    if (!m) return [];
    const key = m[1];
    const optLabels = ppdLabels[key] || null;
    const choices = m[3].trim().split(/\s+/).filter(Boolean).map((v) => {
      const value = v.replace(/^\*/, '');
      let label = (optLabels && optLabels[value]) || '';
      if (!label || /^\d+$/.test(label)) {
        const fb = fallbackChoiceLabel(printer, key, value);
        if (fb) label = fb;
      }
      return { value, label: label || value, selected: v.startsWith('*') };
    });
    return choices.length ? [{ key, label: decodePpdString(m[2]) || key, choices }] : [];
  });
}

async function cupsPrinterOptions(printer) {
  const r = await run('lpoptions', ['-p', printer, '-l']);
  if (r.code !== 0) throw new Error((r.err || r.out || 'Could not read printer options').trim());
  let ppd = '';
  try { ppd = await readFile('/etc/cups/ppd/' + printer + '.ppd', 'utf8'); } catch { ppd = ''; }
  return parseCupsOptionsOutput(r.out, ppd, printer);
}

function launchDetached(cmd, args) {
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { windowsHide: true, detached: true, stdio: 'ignore' });
    p.once('error', (e) => resolve({ ok: false, error: String(e.message || e) }));
    p.once('spawn', () => { p.unref(); resolve({ ok: true }); });
  });
}

async function openPrinterSettings(printer) {
  PAPER_CACHE.delete(printer);
  CAPS_CACHE.delete(printer);
  if (IS_WIN) {
    const r = await launchDetached('rundll32.exe', ['printui.dll,PrintUIEntry', '/e', '/n', printer]);
    return r.ok ? { ok: true, message: 'Printer preferences opened. Set the loaded paper and print quality, then save or apply the changes.' } : r;
  }
  if (platform() === 'darwin') {
    const modern = Number(osRelease().split('.')[0]) >= 22;
    const app = modern ? 'System Settings' : 'System Preferences';
    const pane = modern ? 'x-apple.systempreferences:com.apple.Print-Scan-Settings.extension' : '/System/Library/PreferencePanes/PrintAndFax.prefPane';
    let r = await run('open', [pane]);
    if (r.code !== 0) r = await run('open', ['-a', app]);
    return r.code === 0 ? { ok: true, message: app + ' opened. Select “Printers & Scanners”, then choose “' + printer + '” to review its available settings. If it shows no paper or quality choices, the Mac is using Apple\u2019s generic driver: install the printer maker\u2019s driver for macOS, then press Configure printer again.' } : { ok: false, error: 'Could not open ' + app + '.' };
  }
  return { ok: false, error: 'Opening printer settings is supported on Windows and Mac.' };
}

async function openBluetoothSettings() {
  if (IS_WIN) {
    const r = await launchDetached('cmd.exe', ['/c', 'start', '', 'ms-settings:bluetooth']);
    return r.ok ? { ok: true, message: 'Bluetooth settings opened. Pair the printer, then add it in Printers & scanners so it appears in the printer list.' } : r;
  }
  if (platform() === 'darwin') {
    const r = await launchDetached('open', ['x-apple.systempreferences:com.apple.BluetoothSettings']);
    return r.ok ? { ok: true, message: 'Bluetooth settings opened. Pair the printer, then add it in Printers & Scanners so it appears in the printer list.' } : r;
  }
  return { ok: false, error: 'Opening Bluetooth settings is supported on Windows and Mac.' };
}

// ---------- network printers: find the ones on this Wi-Fi / LAN (like Windows "Add a printer"), and add one ----------
// What this computer already has: name + the address its port points at (Standard TCP/IP ports show it; WSD ports don't).
async function installedPrinterHosts() {
  if (IS_WIN) {
    const r = await run('powershell.exe', [...PS, '-Command', '[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-Printer | ForEach-Object { $p = Get-PrinterPort -Name $_.PortName -ErrorAction SilentlyContinue; ($_.Name + "`t" + $_.PortName + "`t" + $p.PrinterHostAddress) }']);
    return r.out.split(/\r?\n/).map((l) => l.split('\t')).filter((c) => c[0]).map((c) => ({ name: c[0].trim(), port: (c[1] || '').trim(), host: (c[2] || '').trim() }));
  }
  const r = await run('lpstat', ['-v']);
  return r.out.split(/\r?\n/).map((l) => /^device for ([^:]+):\s*(\S+)/.exec(l)).filter(Boolean).map((m) => ({ name: m[1].trim(), port: m[2], host: (/\/\/(?:[^@/]*@)?\[?([^\]:/]+)/.exec(m[2]) || [])[1] || '' }));
}
const normName = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
// "EPSON L14150 Series" -> "l14150": Windows names the same printer "EPSONC95FED (L14150 Series)", so match on the model code.
const modelCode = (s) => { const m = String(s || '').match(/\b[A-Za-z]{0,4}-?[A-Za-z]?\d{3,}[A-Za-z0-9-]*\b/g); return m ? normName(m[m.length - 1]) : ''; };
// Match model code with a trailing non-digit boundary so "l805" NEVER collides with "EPSON_L8050_Series".
function codeMatchesQueueName(queueName, code) {
  if (!queueName || !code) return false;
  const pat = code.split('').map((ch) => ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[\\s_-]*');
  const re = new RegExp((/^\d/.test(code) ? '(?<![0-9])' : '') + pat + '(?![0-9])', 'i');
  return re.test(String(queueName));
}
function installedAs(printer, installed) {
  const byHost = printer.ip ? installed.find((i) => i.host === printer.ip || (i.port && i.port.includes(printer.ip))) : null;
  if (byHost) return byHost.name;
  const code = modelCode(printer.name);
  if (code.length >= 4) { const hit = installed.find((i) => codeMatchesQueueName(i.name, code)); if (hit) return hit.name; }
  // Short DNP model codes (DS-RX1, DS40, DS80) or renamed DNP queues ("DNP 4x6") have fewer than 3 digits.
  if (/\bdnp\b|ds[\s_-]?(?:rx1|40|80|620|820)|qw[\s_-]?410/i.test(String(printer.name || ''))) {
    const shortM = /(?:rx1|ds40|ds80|ds620|ds820|qw410)/i.exec(normName(printer.name));
    const dnpHit = installed.find((i) => {
      const n = normName(i.name);
      return (shortM && n.includes(shortM[0].toLowerCase())) || /(?<![a-z])dnp(?![a-z])/i.test(i.name);
    });
    if (dnpHit) return dnpHit.name;
  }
  return '';
}
async function usbProbeReport() {
  const [usbFound, installed] = await Promise.all([probeUsbPrinters().catch(() => []), installedPrinterHosts().catch(() => [])]);
  await refreshUsbDirect(installed.map((i) => i.name), true, usbFound);
  return usbFound.map((p) => {
    const inst = installedAs({ ip: '', name: p.name }, installed);
    const usbDirectEntry = [...usbDirect.entries()].find(([, v]) => v.key === p.key);
    return {
      name: p.name,
      vid: p.vid,
      pid: p.pid,
      vidHex: p.vidHex,
      pidHex: p.pidHex,
      isSelphy: !!p.isSelphy,
      hasSelphyUsb: !!p.hasSelphyUsb,
      isDnp: !!p.isDnp,
      dnpModel: p.dnpModel || '',
      hasDnpUsb: !!p.hasDnpUsb,
      dnpUnsupportedReason: p.dnpUnsupportedReason || '',
      isEpsonEscpr: !!p.isEpsonEscpr,
      epsonEscprModel: p.epsonEscprModel || '',
      hasEscprUsb: !!p.hasEscprUsb,
      hasIppUsb: p.hasIppUsb,
      hasRawPrinter: p.hasRawPrinter,
      deviceId: p.deviceId,
      interfaces: p.interfaces.map((i) => `#${i.num} alt${i.alt} ${i.cls}/${i.sub}/${i.proto}${i.hasBulkPair ? ' bulk' : ''}`),
      installed: inst,
      usbDirectName: usbDirectEntry ? usbDirectEntry[0] : '',
      note: inst ? `Installed on this computer as “${inst}”.` : p.note
    };
  });
}
let discoverRun = null;
function discoverPrinters(extra) {
  if (!discoverRun) {
    discoverRun = (async () => {
      const [res, installed, usbPrinters] = await Promise.all([
        discoverNetworkPrinters({ extra }),
        installedPrinterHosts().catch(() => []),
        usbProbeReport().catch(() => [])
      ]);
      const withDirect = [...installed, ...[...direct.entries()].map(([name, v]) => ({ name, port: 'direct:' + v.ip, host: v.ip }))];
      return {
        ok: true,
        subnets: res.subnets,
        checked: res.checked,
        printers: res.printers.map((p) => ({ ...p, installed: installedAs(p, withDirect) })),
        usbPrinters
      };
    })().finally(() => { discoverRun = null; });
  }
  return discoverRun;
}
// A printer that takes PWG Raster and nothing the system's ready-made drivers use (no JPEG, no PDF, no Apple Raster): a Brother DCP-T420W.
// The app makes the raster pages itself and sends them over IPP, so it needs no driver on either system.
async function takesOnlyRaster(ip, port, path) {
  if (!rasterize) return false;
  const caps = await ippCaps(ip, port, path, 3000).catch(() => null);
  const f = (caps && caps.formats) || [];
  return f.includes('image/pwg-raster') && !f.includes('image/jpeg') && !f.includes('application/pdf') && !f.includes('image/urf');
}
async function addNetworkPrinter({ ip, port, path, name }) {
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(ip || '')) return { ok: false, error: 'Bad printer address.' };
  const p = Number(port) || 631, rp = /^\/[\w\-./]*$/.test(path || '') ? path : '/ipp/print';
  const url = `http://${ip}:${p}${rp}`;
  // macOS has no driver for such a printer (it is not AirPrint), so the app prints to it directly. Windows has its own IPP driver: tried first below.
  if (!IS_WIN && await takesOnlyRaster(ip, p, rp)) { log('Raster-only printer at ' + ip + ': used straight from the app, no Mac driver.'); return addDirectPrinter({ ip, port: p, path: rp, name }); }
  if (IS_WIN) {
    const script = '$ErrorActionPreference="Stop"; $b=@(Get-Printer|ForEach-Object Name); Add-Printer -IppURL "' + url + '"; $a=@(Get-Printer|ForEach-Object Name); ($a|Where-Object{$b -notcontains $_}) -join "`n"';
    const r = await run('powershell.exe', [...PS, '-Command', script], undefined, RUN_PRINT_TIMEOUT_MS);   // driver install can be slow
    const added = r.out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)[0];
    if (r.code === 0 && added) { await printers(true); return { ok: true, printer: added }; }
    // Windows could not add it, but the app can print to it by itself (a Brother DCP-T420W): no driver needed.
    if (await takesOnlyRaster(ip, p, rp)) { const d = await addDirectPrinter({ ip, port: p, path: rp, name }); if (d.ok) { log('Windows could not add the printer at ' + ip + '; using it straight from the app.'); return d; } }
    // Older Windows builds, or a printer that wants its own driver: hand over to Windows' own "Add a printer".
    launchDetached('cmd.exe', ['/c', 'start', '', 'ms-settings:printers']).catch(() => { });
    return { ok: false, opened: true, error: 'Windows could not add it by itself, so Printers & scanners was opened. Choose Add device and pick ' + (name || ip) + ' there, then come back and refresh.' };
  }
  const queue = (String(name || '').replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'Network_Printer_' + ip.replace(/\./g, '_')).slice(0, 60);
  const r = await run('lpadmin', ['-p', queue, '-E', '-v', `ipp://${ip}:${p}${rp}`, '-m', 'everywhere']);
  if (r.code !== 0) return { ok: false, error: (r.err || r.out || 'Could not add the printer.').trim() };
  await printers(true);
  return { ok: true, printer: queue };
}

// ---------- paper sizes: tell the printer which paper to use ----------
// Without this, the printer uses its own default paper (often A4 or Letter),
// so a 4R photo came out on A4. We look up the paper sizes the printer offers
// and pick the one that matches the booth's paper size (borderless if it has it).
const PAPER_CACHE = new Map();
const CAPS_CACHE = new Map();
function formatCapsLabel(val, disp) {
  if (disp && String(disp).trim()) return String(disp).trim();
  const s = String(val || '').replace(/^[a-z0-9]+:/i, '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').trim();
  return s || String(val || '');
}
const WIN_CAPS_PS = String.raw`
param([string]$Printer)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName System.Printing
Add-Type -AssemblyName ReachFramework
$pq = (New-Object System.Printing.LocalPrintServer).GetPrintQueue($Printer)
$tx = [xml]([IO.StreamReader]::new($pq.UserPrintTicket.GetXmlStream()).ReadToEnd())
$cx = [xml]([IO.StreamReader]::new($pq.GetPrintCapabilitiesAsXml()).ReadToEnd())
$curNode = $tx.SelectSingleNode("//*[local-name()='Feature' and @name='psk:PageMediaType']/*[local-name()='Option']")
$cur = if ($curNode) { $curNode.GetAttribute('name') } else { '' }
$opts = @($cx.SelectNodes("//*[local-name()='Feature' and @name='psk:PageMediaType']/*[local-name()='Option']"))
foreach ($o in $opts) {
  $nm = $o.GetAttribute('name')
  if (-not $nm) { continue }
  $dn = $o.SelectSingleNode("*[local-name()='Property' and @name='psf:DisplayName']/*[local-name()='Value']")
  $label = if ($dn) { $dn.InnerText } else { '' }
  $sel = if ($nm -eq $cur) { '1' } else { '0' }
  '{0}|{1}|{2}' -f $nm, $label, $sel
}
# Does the driver offer a Borderless mode at all (read from the driver, no print)?
$blo = @($cx.SelectNodes("//*[local-name()='Feature' and @name='psk:PageBorderless']/*[local-name()='Option']") | Where-Object { $_.GetAttribute('name') -eq 'psk:Borderless' })
'@borderless|' + $(if ($blo.Count -gt 0) { '1' } else { '0' })
`;
async function winPrinterCaps(printer) {
  const w = getWinPrintWorker();
  if (w) {
    try {
      const res = await w.printerCaps(printer);
      const mediaTypes = (res.mediaTypes || []).map((row) => {
        const value = String(row[0] || '').trim();
        return value ? { value, label: formatCapsLabel(value, row[1]), selected: Number(row[2]) === 1 } : null;
      }).filter(Boolean);
      return { mediaTypes, borderless: !!res.borderless };
    } catch (e) {
      if (!e || !e.workerTransport) throw e;
      log('Warm print worker caps fallback: ' + (e.message || e));
    }
  }
  const dir = await mkdtemp(join(tmpdir(), 'pb4u-'));
  try {
    const ps1 = join(dir, 'caps.ps1');
    await writeFile(ps1, '﻿' + WIN_CAPS_PS, 'utf8');
    const r = await run('powershell.exe', [...PS, '-File', ps1, '-Printer', printer]);
    const mediaTypes = [];
    let borderless = false;
    for (const line of r.out.split(/\r?\n/)) {
      if (/^@borderless\|1\s*$/.test(line)) { borderless = true; continue; }
      const m = /^([^|]+)\|([^|]*)\|([01])\s*$/.exec(line);
      if (!m) continue;
      const value = m[1].trim();
      mediaTypes.push({ value, label: formatCapsLabel(value, m[2]), selected: m[3] === '1' });
    }
    return { mediaTypes, borderless };
  } finally { rm(dir, { recursive: true, force: true }).catch(() => { }); }
}
async function printerCaps(printer) {
  const c = CAPS_CACHE.get(printer);
  if (c && Date.now() - c.at < 120000) return c.caps;
  let caps = { mediaTypes: [] };
  try {
    if (IS_WIN) {
      caps = await winPrinterCaps(printer);
    } else {
      const opts = await cupsPrinterOptions(printer);
      const mt = opts.find((o) => /^media-?type$/i.test(o.key)) || opts.find((o) => /^EPIJ_Medi$/i.test(o.key));
      const epij = opts.find((o) => /^EPIJ_Medi$/i.test(o.key));
      const pInfo = await paperSizes(printer).catch(() => ({ sizes: [] }));
      const borderless = Array.isArray(pInfo.sizes) && pInfo.sizes.some((s) => s.borderless);
      if (mt) {
        caps = {
          mediaKey: mt.key,
          ...(epij && epij.key !== mt.key ? { epijMediaKey: epij.key } : {}),
          borderless,
          mediaTypes: mt.choices.map((ch) => ({ value: ch.value, label: formatCapsLabel(ch.value, ch.label && ch.label !== ch.value ? ch.label : ''), selected: !!ch.selected }))
        };
      } else {
        caps = { mediaTypes: [], borderless };
      }
    }
  } catch { caps = { mediaTypes: [] }; }
  CAPS_CACHE.set(printer, { at: Date.now(), caps });
  return caps;
}
// The glossy photo paper type of a driver's list ([{ value, label }] or plain strings), or '' when it has none it can be sure of.
// Read from the drivers installed on a real laptop (Windows PageMediaType): Epson "ns0000:EpsonPhotoPaperGlossy" (L8050, L805, L3210,
// L18050), Brother "psk:PhotographicGlossy", Canon "ns0000:PhotoPaperPlusGlossy2" / "GlossyPaperStandard"; the Epson L210 only has
// "psk:PhotographicHighGloss". Matte, luster, silky, semi-gloss, postcard and "contents" papers are never picked as glossy, and an
// opaque name (an HP driver names its papers by numbers) gives ''.
export function pickGlossyMediaType(list) {
  const items = (Array.isArray(list) ? list : []).map((m) => (typeof m === 'string' ? { value: m, label: '' } : m)).filter((m) => m && m.value);
  const bare = (m) => String(m.value).replace(/^[a-z0-9]+:/i, '');
  const prefs = [/^EpsonPhotoPaperGlossy$/i, /^PhotographicGlossy$/i, /^PhotoPaperPlusGlossy\d*$/i, /^GlossyPaperStandard$/i, /^PhotographicHighGloss$/i];
  for (const re of prefs) { const hit = items.find((m) => re.test(bare(m))); if (hit) return hit.value; }
  // macOS PPD labels (e.g. Epson L8050 lists "Epson Ultra Glossy" before "Photo Paper Glossy"): prefer standard Photo Paper Glossy,
  // then Premium Glossy, before falling back to any other glossy paper.
  const stdGlossy = items.find((m) => /^(?:epson\s+)?photo\s+paper\s+glossy$/i.test(String(m.label || '').trim()));
  if (stdGlossy) return stdGlossy.value;
  const premGlossy = items.find((m) => /premium.*gloss/i.test(String(m.label || '')) && !/semi|ultra|matte|luster|lustre/i.test(String(m.label || '')));
  if (premGlossy) return premGlossy.value;
  const generic = items.find((m) => /gloss/i.test(bare(m) + ' ' + (m.label || '')) && !/semi|contents|post.?card|hagaki|matte|luster|lustre|silky|plain|bond|bp71/i.test(bare(m) + ' ' + (m.label || '')));
  return generic ? generic.value : '';
}
const PAPER_NAMES = {
  a3: [297, 420], a4: [210, 297], a5: [148, 210], a6: [105, 148], letter: [215.9, 279.4], legal: [215.9, 355.6],
  postcard: [100, 148], hagaki: [100, 148], l: [89, 127], '2l': [127, 178], kg: [102, 152], '4r': [102, 152], '5r': [127, 178], '6r': [152, 203], '8r': [203, 254], '3r': [89, 127],
  '80mm': [80, 297], '58mm': [58, 210], roll80: [80, 297], roll58: [58, 210], receipt80: [80, 297], receipt58: [58, 210]
};
function sizeFromName(key) {
  const k = String(key).toLowerCase();
  let m = /^w(\d+(?:\.\d+)?)h(\d+(?:\.\d+)?)/.exec(k);           // CUPS style: width and height in points
  if (m) return [Number(m[1]) * 25.4 / 72, Number(m[2]) * 25.4 / 72];
  m = /(\d+(?:\.\d+)?)\s*x\s*(\d+(?:\.\d+)?)\s*(mm|cm|in(?:ch(?:es)?)?)?/.exec(k.replace(/_/g, ' '));
  if (m) {
    const a = Number(m[1]), b = Number(m[2]), u = m[3] || (a < 30 && b < 30 ? 'in' : 'mm');
    const f = u === 'mm' ? 1 : u === 'cm' ? 10 : 25.4;
    return [a * f, b * f];
  }
  const base = k.replace(/\.(?:fullbleed|borderless|fb|bl).*$/, '').replace(/[^a-z0-9]/g, '');
  return PAPER_NAMES[base] || null;
}
const isBorderlessName = (s) => /borderless|full.?bleed|\.fb\b|\bfb\b|\.bl\b|randlos|sans.?marge|sin.?bordes/i.test(String(s));
async function cupsPaperSizes(printer) {
  const sizes = [];
  // The printer's current default paper (marked * by lpoptions; it may carry cutting, e.g. DNP "w288h432-div2").
  const lo = await run('lpoptions', ['-p', printer, '-l']);
  let def = null;
  for (const line of lo.out.split(/\r?\n/)) {
    const m = /^(PageSize|media)\/[^:]*:.*?\*(\S+)/.exec(line);
    if (m) { def = m[2]; break; }
  }
  // 1) The printer's PPD lists every paper size with its exact dimensions (points).
  let ppd = '';
  try { ppd = await readFile('/etc/cups/ppd/' + printer + '.ppd', 'latin1'); } catch { ppd = ''; }
  if (ppd) {
    if (!def) { const d = /^\*DefaultPageSize:\s*(\S+)/m.exec(ppd); if (d) def = d[1]; }
    const area = {};
    for (const m of ppd.matchAll(/^\*ImageableArea\s+([^\s/:]+)(?:\/[^:]*)?:\s*"([\d.\s-]+)"/gm)) area[m[1]] = m[2].trim().split(/\s+/).map(Number);
    for (const m of ppd.matchAll(/^\*PaperDimension\s+([^\s/:]+)(?:\/([^:]*))?:\s*"([\d.]+)\s+([\d.]+)"/gm)) {
      const key = m[1], name = decodePpdString(m[2] || key) || key, w = Number(m[3]), h = Number(m[4]), a = area[key];
      const full = a && a.length === 4 && a[0] <= 1 && a[1] <= 1 && a[2] >= w - 1 && a[3] >= h - 1;
      sizes.push({ key, name, w: w * 25.4 / 72, h: h * 25.4 / 72, borderless: full || isBorderlessName(key + ' ' + name) });
    }
  }
  if (sizes.length) return { sizes, def };
  // 2) No PPD (driverless printers): the PageSize / media choices, sized from their names.
  for (const line of lo.out.split(/\r?\n/)) {
    const m = /^(PageSize|media)\/[^:]*:\s*(.*)$/.exec(line);
    if (!m) continue;
    for (let key of m[2].trim().split(/\s+/)) {
      key = key.replace(/^\*/, '');
      const d = sizeFromName(key);
      if (d) sizes.push({ key, name: key, w: d[0], h: d[1], borderless: isBorderlessName(key), opt: m[1] });
    }
    if (sizes.length) break;
  }
  return { sizes, def };
}
const WIN_PAPER_PS = String.raw`
param([string]$Printer)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName System.Drawing
$ps = New-Object System.Drawing.Printing.PrinterSettings
$ps.PrinterName = $Printer
if (-not $ps.IsValid) { throw "Printer not found: $Printer" }
'DEFAULT|' + $ps.DefaultPageSettings.PaperSize.PaperName
foreach ($p in $ps.PaperSizes) { '{0}|{1}|{2}' -f $p.PaperName, $p.Width, $p.Height }
`;
async function winPaperSizes(printer) {
  const w = getWinPrintWorker();
  if (w) {
    try {
      const res = await w.paperSizes(printer);
      const sizes = (res.sizes || []).map((row) => {
        const key = String(row[0] || '');
        const rw = Number(row[1]), rh = Number(row[2]);
        return (key && rw > 0 && rh > 0) ? { key, name: key, w: rw * 0.254, h: rh * 0.254, borderless: isBorderlessName(key) } : null;
      }).filter(Boolean);
      return { sizes, def: res.def || null };
    } catch (e) {
      if (!e || !e.workerTransport) throw e;
      log('Warm print worker paper fallback: ' + (e.message || e));
    }
  }
  const dir = await mkdtemp(join(tmpdir(), 'pb4u-'));
  try {
    const ps1 = join(dir, 'paper.ps1');
    await writeFile(ps1, '﻿' + WIN_PAPER_PS, 'utf8');
    const r = await run('powershell.exe', [...PS, '-File', ps1, '-Printer', printer]);
    const sizes = [];
    let def = null;
    for (const line of r.out.split(/\r?\n/)) {
      if (line.startsWith('DEFAULT|')) { def = line.slice(8).trim() || null; continue; }
      const m = /^(.*)\|(\d+)\|(\d+)\s*$/.exec(line);
      if (!m || !Number(m[2]) || !Number(m[3])) continue;
      sizes.push({ key: m[1], name: m[1], w: Number(m[2]) * 0.254, h: Number(m[3]) * 0.254, borderless: isBorderlessName(m[1]) });
    }
    return { sizes, def };
  } finally { rm(dir, { recursive: true, force: true }).catch(() => { }); }
}
async function paperSizes(printer) {
  const c = PAPER_CACHE.get(printer);
  if (c && Date.now() - c.at < 120000) return { sizes: c.sizes, def: c.def };
  let info = { sizes: [], def: null };
  try { info = IS_WIN ? await winPaperSizes(printer) : await cupsPaperSizes(printer); } catch { info = { sizes: [], def: null }; }
  PAPER_CACHE.set(printer, { at: Date.now(), sizes: info.sizes, def: info.def });
  return { sizes: info.sizes, def: info.def };
}
// The printer's paper size for the booth's paper (mm), or null. Within 3 mm a side; borderless preferred.
// When the printer's default paper already is that size it's kept (keep: true), so its own
// settings (borderless, cutting) stay. A strip on a sheet twice as wide (cut in two) counts too.
// On dye-sub printers (HiTi, DNP, Citizen, Sinfonia, Mitsubishi...), also match split/2-UP paper slots
// when twoUp is explicitly requested, and avoid split slots when a whole 4x6 print is requested.
const near = (s, a, b, tol = 3) => { const sa = Math.min(s.w, s.h), sb = Math.max(s.w, s.h); return Math.abs(sa - a) <= tol && Math.abs(sb - b) <= tol; };
// Real 2x6 composite split paper slots (HiTi "6x4 Split", "6x4/2-UP", CUPS "w288h432-div2", Mitsubishi "5x15x2 Type1 (2x6\"x2)", explicit "2x6" / "2-inch cut").
// Note: DNP Windows driver slots "(6x4) x 2" (6x4x2) and "PR (4x6) x 2" (PR_4x6x2) and Mitsubishi "10x15x2 Type1 (4x6\"x2)" are NOT 2x6 strips —
// they print two 4x6 pages onto a 6x8 roll. On DNP Windows, 2x6 strip cutting uses CUTTERCONTROL=CUT_2INCH.
// Note: Mitsubishi "5x15x2 Type2 (2x6\"x2)" (614x1864 dots) expects two separate 2x6 pages and outputs a blank second strip for a single composite 4x6 job —
// always exclude Type2 so photobooth4u selects "5x15x2 Type1 (2x6\"x2)" (1228x1864 dots).
const SPLIT_TYPE2_PAPER_NAME = /\btype\s*2\b/i;
const isSplitType2Paper = (s) => !!(s && SPLIT_TYPE2_PAPER_NAME.test((s.key || '') + ' ' + (s.name || '')));
// A split / 2-UP slot on a BIGGER sheet is two photos on one sheet, never two 2x6 strips: HiTi "6x8-Split", "6x8-2UP/6x4",
// "5x7-2UP", "6x8 for 6x4 2 Splits" (Gutenprint P52x: w432h576-div2 "4x6*2" = one 6x8 cut into two 4x6, w360h504-div2 "3.5x5*2").
const BIG_SHEET_SIZE = /(?:^|[^0-9.])(?:6\s*[x×]\s*8|8\s*[x×]\s*6|5\s*[x×]\s*7|7\s*[x×]\s*5|15\s*[x×]\s*20|20\s*[x×]\s*15|13\s*[x×]\s*18|18\s*[x×]\s*13)(?=$|[^0-9])|w432h576|w576h432|w360h504|w504h360/i;
const BIG_SHEET_CUT = /split|2[\s_-]?up|div[23]/i;
// HiTi "6x4 Combo print (3up)" (three prints cut from one 4x6) is never picked on its own either.
const MULTI_PRINT_NAME = /combo|(?:^|[^a-z0-9])3[\s_-]?(?:up|splits?)(?=$|[^a-z0-9])/i;
const isBigSheetSplitName = (s) => (BIG_SHEET_SIZE.test(String(s || '')) && BIG_SHEET_CUT.test(String(s || ''))) || MULTI_PRINT_NAME.test(String(s || ''));
const SPLIT_PAPER_NAME = /(?:(?:^|[^a-z0-9])(?:split|2[\s_-]?up|div2|2[\s_-]?in(?:ch)?[\s_-]?cut|2[\s_-]?cut|2[\s_-]?strips?)(?=$|[^a-z0-9])|(?:^|[^0-9])(?:2\s*[x×]\s*6|6\s*[x×]\s*2|5\s*[x×]\s*15|15\s*[x×]\s*5)(?=$|[^0-9])|cut[\s_-]?2\s*[x×]\s*6)/i;
export const isSplitPaperName = (s) => {
  const str = String(s || '');
  return SPLIT_PAPER_NAME.test(str) && !SPLIT_TYPE2_PAPER_NAME.test(str) && !isBigSheetSplitName(str);
};
const isSplitPaper = (s) => !!(s && isSplitPaperName((s.key || '') + ' ' + (s.name || '')));
// Double-length-media multi-print slots (DNP "(6x4) x 2", "PR (4x6) x 2", "(5x3.5) x 2", "PR (3.5x5) x 2"; Mitsubishi "10x15x2 Type1 (4x6\"x2)")
// that print two separate photos on a 6x8 or 5x7 roll. Never auto-select these for single 4x6 or 2x6 strip jobs.
const DOUBLE_SHEET_PAPER_NAME = /(?:^|[^0-9])(?:4\s*[x×]\s*6|6\s*[x×]\s*4|10\s*[x×]\s*15|15\s*[x×]\s*10|3\.5\s*[x×]\s*5|5\s*[x×]\s*3\.5)["”']?\)?\s*[*×x]\s*2(?=$|[^0-9])/i;
export const isDoubleSheetPaperName = (s) => (DOUBLE_SHEET_PAPER_NAME.test(String(s || '')) || isBigSheetSplitName(s)) && !isSplitPaperName(s);
const isDoubleSheetPaper = (s) => !!(s && isDoubleSheetPaperName((s.key || '') + ' ' + (s.name || '')));
const BORDERED_PAPER_NAME = /\b(?:white[\s_-]?border|with[\s_-]?border|bordered)\b/i;
const isBorderedPaper = (s) => !!(s && BORDERED_PAPER_NAME.test((s.key || '') + ' ' + (s.name || '')));
// Dedicated cut-queue names (e.g. "MITSUBISHI CPD80D - 2x6 Cut", "HiTi 2x6 cut", "DNP Split"):
// when an operator sets up a separate Windows/Mac queue explicitly for 2x6 cuts, preserve its split default even on custom 4x6 templates.
const DEDICATED_CUT_QUEUE = /(?:^|[^a-z0-9])(?:2\s*[x×]\s*6|6\s*[x×]\s*2|5\s*[x×]\s*15|15\s*[x×]\s*5|split|2[\s_-]?up|2[\s_-]?in(?:ch)?[\s_-]?cut|2[\s_-]?cut|cut|strips?)(?=$|[^a-z0-9])/i;
export const isDedicatedCutQueueName = (s) => DEDICATED_CUT_QUEUE.test(String(s || ''));
const IS_SELPHY = /selphy|\bcp[\s_-]?(?:820|910|1000|1200|1300|1500)\b|canon.*\bcp\s?\d{3,4}\b/i;
async function pickPaper(printer, widthMm, heightMm, twoUp) {
  if (!(widthMm > 0 && heightMm > 0)) return null;
  const a = Math.min(widthMm, heightMm), b = Math.max(widthMm, heightMm);
  const allowTwoUp = twoUp !== false && (twoUp === true || a <= 60);
  const isDyeSub = DYE_SUB.test(String(printer || ''));
  const isSelphy = IS_SELPHY.test(String(printer || ''));
  const { sizes, def } = await paperSizes(printer);
  const d = def && sizes.find((s) => s.key === def);
  // A whole 4x6 sheet of two strips to be cut (twoUp) also fits a split slot the driver lists as ONE 2x6 strip a page (HiTi
  // "6x4-Split (6x2 2 prints)"): the print script then sends the sheet as its two 2x6 halves.
  const halfSplit = (s, tol) => twoUp === true && a / b > 0.55 && isSplitPaper(s) && !isSplitType2Paper(s) && near(s, a / 2, b, tol);
  const matchesDim = (s, tol = 3) => near(s, a, b, tol) || (allowTwoUp && a / b < 0.45 && near(s, a * 2, b, tol)) || halfSplit(s, tol);
  const scoreOf = (s, tol = 3) => {
    const sa = Math.min(s.w, s.h), sb = Math.max(s.w, s.h);
    const direct = Math.abs(sa - a) <= tol && Math.abs(sb - b) <= tol;
    const da = direct ? Math.abs(sa - a) : halfSplit(s, tol) ? Math.abs(sa - a / 2) : Math.abs(sa - a * 2);
    const db = Math.abs(sb - b);
    return da + db - (s.borderless ? 2.5 : 0)
      + (isDyeSub && !isSelphy && isDoubleSheetPaper(s) ? 20 : 0)
      + (isDyeSub && !isSelphy && isBorderedPaper(s) ? 15 : 0)
      + (isDyeSub && !isSelphy && allowTwoUp && isSplitType2Paper(s) ? 20 : 0);
  };
  const betterBorderlessFor = (tol) => {
    if (!isSelphy || !d || d.borderless) return null;
    let bestBl = null;
    for (const s of sizes) {
      if (!s.borderless || !matchesDim(s, tol)) continue;
      const sc = scoreOf(s, tol);
      if (!bestBl || sc < bestBl.score) bestBl = { ...s, score: sc };
    }
    return bestBl;
  };
  const pickDyeSubAtTol = (tol) => {
    const wantSplit = twoUp === true;
    const isDedicatedCutQueue = isDedicatedCutQueueName(printer);
    const allCands = sizes.filter((s) => matchesDim(s, tol) && !(wantSplit && isSplitType2Paper(s)));
    if (!allCands.length) return null;
    const cleanCands = allCands.filter((s) => !isDoubleSheetPaper(s) && !isBorderedPaper(s));
    const singleCands = cleanCands.length ? cleanCands : allCands.filter((s) => !isDoubleSheetPaper(s));
    const cands = singleCands.length ? singleCands : allCands;
    const dOk = !!(d && matchesDim(d, tol) && !(wantSplit && isSplitType2Paper(d)));
    const dUsable = !!(dOk && (!isDoubleSheetPaper(d) || !allCands.some((s) => !isDoubleSheetPaper(s))) && (!isBorderedPaper(d) || !cleanCands.length));
    if (dUsable && (isSplitPaper(d) === wantSplit || (isDedicatedCutQueue && isSplitPaper(d)))) return { ...d, keep: true };
    const preferred = cands.filter((s) => isSplitPaper(s) === wantSplit);
    if (preferred.length) {
      let bestPref = null;
      for (const s of preferred) {
        const score = scoreOf(s, tol);
        if (!bestPref || score < bestPref.score) bestPref = { ...s, score };
      }
      if (bestPref) {
        const overrodeSplitDefault = !wantSplit && !!(d && isSplitPaper(d) && !isSplitPaper(bestPref));
        return { ...bestPref, keep: bestPref.key === def, ...(overrodeSplitDefault ? { overrodeSplitDefault: true, splitDefaultName: d.name || d.key } : {}) };
      }
    }
    // No distinct split/whole paper slot listed (e.g. DNP DS-RX1 where 2-inch cut is CUTTERCONTROL in DSRX1.gpd,
    // or a dedicated queue where 2-inch cut is a driver checkbox): preserve single-sheet default when dimensions match.
    if (dUsable) return { ...d, keep: true };
    let bestSingle = null;
    for (const s of cands) {
      const score = scoreOf(s, tol);
      if (!bestSingle || score < bestSingle.score) bestSingle = { ...s, score };
    }
    return bestSingle ? { ...bestSingle, keep: bestSingle.key === def } : null;
  };
  if (isDyeSub && !isSelphy && typeof twoUp === 'boolean') {
    const picked3 = pickDyeSubAtTol(3);
    if (picked3) return picked3;
    // Dye-sub drivers report the sheet with bleed: DNP DS-RX1 "(6x4)" / "PR (4x6)" is 105.0 x 156.1 mm (+3.4/+3.7 mm),
    // and Mitsubishi CP-D80DW "10x15 (4x6")" / "5x15x2 Type1 (2x6"x2)" (1228 x 1864 dots @ 300 dpi) is 104.1 x 158.0 mm (+2.5/+5.6 mm).
    const picked5 = pickDyeSubAtTol(5);
    if (picked5) return picked5;
    const picked7 = pickDyeSubAtTol(7);
    if (picked7) return picked7;
  } else if (d && matchesDim(d, 3) && !(isDyeSub && !isSelphy && (isDoubleSheetPaper(d) || isBorderedPaper(d)))) {
    const bl = betterBorderlessFor(3);
    if (bl) return { ...bl, keep: false };
    return { ...d, keep: true };
  }
  let best = null;
  for (const s of sizes) {
    if (!matchesDim(s, 3)) continue;
    const splitPenalty = isDyeSub && !isSelphy && isSplitPaper(s) ? (twoUp === true || a <= 60 ? -4 : 4) : 0;
    const score = scoreOf(s, 3) + splitPenalty;
    if (!best || score < best.score) best = { ...s, score };
  }
  if (!best && (isSelphy || isDyeSub)) {
    // Dye-sub drivers report the sheet with bleed: DNP DS-RX1 is 105.0 x 156.1 mm (+3.7 mm);
    // Mitsubishi CP-D80DW is 104.1 x 158.0 mm for 4x6 (+5.6 mm), 132.8 x 180.2 mm for 5x7 (+5.8 mm), 157.8 x 205.1 mm for 6x8 (+5.4 mm).
    // A Canon SELPHY Postcard sheet is 100 x 148 mm (4.4 mm shorter than 4x6 in = 101.6 x 152.4 mm).
    for (const tol of (isDyeSub && !isSelphy ? [5, 7] : [5])) {
      if (d && matchesDim(d, tol) && !(isDyeSub && !isSelphy && (isDoubleSheetPaper(d) || isBorderedPaper(d)))) {
        const bl = betterBorderlessFor(tol);
        if (bl) return { ...bl, keep: false };
        return { ...d, keep: true };
      }
      for (const s of sizes) {
        if (!matchesDim(s, tol)) continue;
        const splitPenalty = isDyeSub && !isSelphy && isSplitPaper(s) ? (twoUp === true || a <= 60 ? -4 : 4) : 0;
        const score = scoreOf(s, tol) + splitPenalty;
        if (!best || score < best.score) best = { ...s, score };
      }
      if (best) break;
    }
  }
  return best;
}

function pickDyeSubCupsCutOption(opts, twoUp) {
  if (!Array.isArray(opts) || !opts.length || typeof twoUp !== 'boolean') return [];
  const cutOpt = opts.find((o) => /^(?:(?:dnp(?:box)?|hiti)?[\s_-]?cut(?:ter(?:mode)?|2x6|mode|opt(?:ion)?|operation)?|split(?:mode)?|media-?cut|multi-?cut|2[\s_-]?in(?:ch)?[\s_-]?cut|two[\s_-]?inch[\s_-]?cut|strip-?cut)$/i.test(o.key));
  if (!cutOpt || !cutOpt.choices || !cutOpt.choices.length) return [];
  const textOf = (c) => String(c.value || '') + ' ' + String(c.label || '');
  const pickChoice = twoUp
    ? cutOpt.choices.find((c) => /(?:2\s*[x×]\s*6|2[\s_-]?in|2[\s_-]?cut|split|strip)/i.test(textOf(c)))
      || cutOpt.choices.find((c) => /^(?:on|yes|true|1|enable|enabled|cut)$/i.test(c.value))
    : cutOpt.choices.find((c) => /^(?:off|no|none|false|0|disable|disabled|normal|standard|uncut)$/i.test(c.value))
      || cutOpt.choices.find((c) => /\b(?:off|disable|disabled|normal|standard|uncut|none)\b/i.test(String(c.label || '')));
  if (!pickChoice || pickChoice.selected) return [];
  return ['-o', cutOpt.key + '=' + pickChoice.value];
}

// macOS CUPS: when a single dye-sub queue exposes an explicit cut/split PPD option (not already encoded in PageSize
// and not a dedicated "2x6 cut" queue whose saved defaults should stay untouched), toggle only the exact option the PPD lists.
async function dyeSubCupsCutOptions(printer, twoUp, pick) {
  try {
    if (IS_WIN || typeof twoUp !== 'boolean' || !DYE_SUB.test(String(printer || ''))) return [];
    if (pick && (isSplitPaper(pick) || pick.keepDriver)) return [];
    if (isDedicatedCutQueueName(printer)) return [];
    const opts = await cupsPrinterOptions(printer);
    const out = pickDyeSubCupsCutOption(opts, twoUp);
    if (out.length) log('Dye-sub CUPS cut option: ' + out[1]);
    return out;
  } catch { return []; }
}

// ---------- photo quality for AirPrint queues (Mac) ----------
// A printer added on a Mac as AirPrint is a driverless IPP queue and prints at its draft/normal
// quality unless told otherwise. For those queues only, ask for the best quality and photo paper,
// using just the options the queue lists (DNP / HiTi / SELPHY dye-sub and vendor driver queues keep their own handling).
// A Wi-Fi (Bonjour / dnssd://) printer installed with Epson/Canon/Brother's official macOS driver still uses
// a dnssd:// URI, so check its PPD too: vendor driver PPDs (e.g. Epson EPIJ_Medi/EPIJ_Qual) are NOT AirPrint.
function isAirPrintFromInfo(lpstatV, ppdText) {
  if (!/^device for [^:]+:\s*(?:ipps?|dnssd|mdns|ippusb):/im.test(lpstatV || '')) return false;
  if (ppdText) {
    const hasVendorDriver = /^\*(?:OpenUI \*|Default)?EPIJ_(?:Medi|Qual)\b/m.test(ppdText)
      || /\/Library\/Printers\/(?:EPSON|Canon|Brother)\//i.test(ppdText);
    const isAirPrintPpd = /^\*NickName:[^\r\n]*AirPrint/im.test(ppdText)
      || /^\*APAirPrint\b/im.test(ppdText);
    if (hasVendorDriver && !isAirPrintPpd) return false;
  }
  return true;
}
async function isAirPrintQueue(printer) {
  const r = await run('lpstat', ['-v', printer]);
  if (!/^device for [^:]+:\s*(?:ipps?|dnssd|mdns|ippusb):/im.test(r.out || '')) return false;
  let ppd = '';
  try { ppd = await readFile('/etc/cups/ppd/' + printer + '.ppd', 'utf8'); } catch { ppd = ''; }
  return isAirPrintFromInfo(r.out || '', ppd);
}
async function airPrintQualityOptions(printer, want, skipMedia) {
  try {
    if (DYE_SUB.test(printer)) return [];
    if (!(await isAirPrintQueue(printer))) return [];
    const opts = await cupsPrinterOptions(printer);
    const out = [], notes = [];
    const quality = opts.find((o) => /^(?:cups)?print-?quality$/i.test(o.key));
    if (quality) {
      const rank = want === 'draft' ? [/^(?:3|draft|fast)/i, /^(?:4|normal)/i] : want === 'normal' ? [/^(?:4|normal)/i] : [/^(?:5|high|best|photo)/i, /^(?:4|normal)/i];
      let best = null; for (const re of rank) { best = quality.choices.find((c) => re.test(c.value) || re.test(c.label || '')); if (best) break; }
      if (best) { out.push('-o', quality.key + '=' + best.value); notes.push(quality.key + '=' + best.value); }
    } else { const pq = want === 'draft' ? 3 : want === 'normal' ? 4 : 5; out.push('-o', 'print-quality=' + pq); notes.push('print-quality=' + pq); }
    const type = !skipMedia && opts.find((o) => /^media-?type$/i.test(o.key));
    if (type && !type.choices.some((c) => c.selected && /photo|glossy/i.test(c.value + ' ' + (c.label || '')))) {
      const photo = type.choices.find((c) => /photo.*gloss|glossy/i.test(c.value + ' ' + (c.label || ''))) || type.choices.find((c) => /photo/i.test(c.value + ' ' + (c.label || '')));
      if (photo) { out.push('-o', type.key + '=' + photo.value); notes.push(type.key + '=' + photo.value); }
    }
    if (notes.length) log('AirPrint quality: ' + notes.join(', '));
    return out;
  } catch { return []; }
}

// ---------- photo quality for Epson macOS driver queues (EPIJ_Qual + Resolution) ----------
// Official Epson macOS drivers (e.g. L8050) default to Normal (303) and 360x360dpi, and are not AirPrint queues
// so airPrintQualityOptions above skips them. Match the booth's Best / Normal / Draft choice to the driver's real
// EPIJ_Qual and Resolution options, respecting Epson's own presets (e.g. Plain paper uses Fine 304 rather than High Quality 306).
function pickCupsDriverQualityOptions(opts, want, activeMediaVal) {
  if (!Array.isArray(opts) || !opts.length) return [];
  const q = want || 'best';
  const qualOpt = opts.find((o) => /^EPIJ_Qual$/i.test(o.key));
  if (!qualOpt || !qualOpt.choices || !qualOpt.choices.length) return [];
  const resOpt = opts.find((o) => /^Resolution$/i.test(o.key));
  const mediaOpt = opts.find((o) => /^EPIJ_Medi$/i.test(o.key)) || opts.find((o) => /^media-?type$/i.test(o.key));
  const activeChoice = (activeMediaVal && mediaOpt && mediaOpt.choices.find((c) => c.value === activeMediaVal))
    || (mediaOpt && mediaOpt.choices.find((c) => c.selected)) || null;
  const mediaText = activeChoice ? String(activeChoice.label || activeChoice.value) : '';
  const isPlain = !!(activeChoice && (activeChoice.value === '0' || /\bplain\b|letterhead|envelope/i.test(mediaText)));
  const isSticker = !!(activeChoice && (activeChoice.value === '75' || /sticker/i.test(mediaText)));

  let qRanks;
  if (q === 'draft') {
    qRanks = [/^draft$/i, /^economy$/i, /draft|economy|fast/i, /^normal$/i];
  } else if (q === 'normal') {
    qRanks = isPlain
      ? [/^normal$/i, /^standard$/i, /^fine$/i, /^quality$/i]
      : [/^quality$/i, /^fine$/i, /^normal$/i, /^high\s*quality$/i];
  } else {
    // best
    qRanks = isPlain
      ? [/^fine$/i, /^quality$/i, /^normal$/i]
      : isSticker
        ? [/^quality$/i, /^fine$/i, /^high\s*quality$/i]
        : [/^high\s*quality$/i, /^best/i, /^photo/i, /^quality$/i, /^fine$/i];
  }
  let pickedQual = null;
  for (const re of qRanks) {
    pickedQual = qualOpt.choices.find((c) => re.test(String(c.label || c.value).trim()));
    if (pickedQual) break;
  }

  const out = [];
  if (pickedQual) out.push('-o', qualOpt.key + '=' + pickedQual.value);

  if (resOpt && Array.isArray(resOpt.choices) && resOpt.choices.length) {
    const parsed = resOpt.choices.map((c) => {
      const m = /(\d+)\s*x\s*(\d+)\s*dpi/i.exec(c.value) || /(\d+)\s*dpi/i.exec(c.value);
      return { choice: c, dpi: m ? Number(m[1]) : 0 };
    }).filter((x) => x.dpi > 0).sort((a, b) => a.dpi - b.dpi);
    if (parsed.length) {
      let pickedRes;
      if (q === 'draft' || (q === 'normal' && isPlain)) {
        pickedRes = parsed.find((x) => x.dpi >= 300 && x.dpi <= 400) || parsed.find((x) => x.dpi >= 300) || parsed[0];
      } else {
        const capped = parsed.filter((x) => x.dpi <= 1440);
        pickedRes = (capped.length ? capped : parsed)[(capped.length ? capped : parsed).length - 1];
      }
      if (pickedRes) out.push('-o', resOpt.key + '=' + pickedRes.choice.value);
    }
  }
  return out;
}

async function cupsDriverQualityOptions(printer, want, activeMediaVal) {
  try {
    if (DYE_SUB.test(printer)) return [];
    if (await isAirPrintQueue(printer)) return [];
    const opts = await cupsPrinterOptions(printer);
    const out = pickCupsDriverQualityOptions(opts, want, activeMediaVal);
    if (out.length) log('Driver quality: ' + out.filter((x) => x !== '-o').join(', '));
    return out;
  } catch { return []; }
}

// ---------- borderless on AirPrint ink-tank printers (Mac) ----------
// An inkjet (Canon G3030, Epson ...) printing borderless enlarges the picture a little past the paper edge so no
// white line shows. Over AirPrint the Mac has no setting for how much, and a Canon G3030 trimmed about 2.5% off
// every side (the title, the footer and the characters at the edges). So on those queues the page is sent
// 2% smaller on white. At 100% a G3030 trimmed about 2.5 mm a side; at 96% it left about 2 mm of white, so 98% is
// close to edge to edge. Each printer and paper differs a little: the booth's Print settings > Edges (per printer)
// moves each side in or out from there.
// Dye-sub printers (SELPHY, DNP, HiTi ...) print borderless without enlarging, so their pages are left as they are.
const MAC_BORDERLESS_SCALE = 0.98;
// An Epson (L8050, L3210 ...) enlarges a borderless page more than the Canon does, and on a Mac it may be added with Epson's own
// driver instead of AirPrint, which the 98% above never reached: an L8050 trimmed the top strip and the right photos. So an Epson
// gets its own, smaller scale, whatever kind of queue it is. Edges fine-tunes it per printer.
// Measured on an L8050 (Epson driver queue, 4x6) with the edge test: at 94% nothing was trimmed but about 0.6-0.8 mm of white
// was left on the top, bottom and left (right: 0.5 mm trimmed). 96.5% puts about 0.7 mm past the top and bottom edges and
// about 1.2 mm past the left; the right loses about 2.5 mm.
const MAC_EPSON_BORDERLESS_SCALE = 0.965;
// The L8050 on 4x6, measured side by side. A real layout printed at 96.5% was matched to its on-screen preview (13 points, fit
// within 0.4 mm): the page as sent (portrait, a sideways layout turned clockwise) lost 0.8 mm at its top, 2.4 mm at its bottom,
// 0.95 mm on its left and 0.6 mm on its right. With the 94% edge test that gives the printer's enlargement: 5.1% across the short
// side, 6.0% along the long side, and the picture about 0.7 mm toward the bottom of the page. The values below undo that and
// leave about 0.5 mm past every edge (less shows white on some sheets: the feed varies about 0.3 mm). See shrinkBox for the fields.
const MAC_EPSON_L8050_4X6 = { x: 0.9608, y: 0.9496, dx: 0.001, dy: -0.0045 };
const EPSON_L8050 = /(?<![a-z0-9-])l[\s_-]?8050(?![0-9])/i;
const L8050_WIN_GLOSSY = 'ns0000:EpsonPhotoPaperGlossy';       // the paper type name in the L8050's Windows driver (read from the driver on a real laptop)
const EPSON = /epson|(?<![a-z0-9-])l[1-9]\d{2,4}(?![0-9])/i;
const DYE_SUB = /selphy|(?<![a-z])(?:cp[\s_-]?[dk]?\d{2,4}|cp[\s_-]?m1[ae]?|(?:d70|d707|d80|d90|k60)dw)(?![0-9])|(?<![a-z])dnp(?![a-z])|(?<![a-z])(?:dp[\s_-]?)?ds[\s_-]?(?:rx|\d)|(?<![a-z])(?:rx1(?:hs)?|(?:dp[\s_-]?)?qw[\s_-]?410|sl[\s_-]?620)(?![a-z0-9])|hiti|mitsubishi|kodak|citizen|sinfonia|shinko|dye/i;
async function macBorderlessScale(printer, pick) {
  if (!shrinkPage || !pick || !pick.borderless || DYE_SUB.test(printer)) return 1;
  if (EPSON_L8050.test(printer) && near(pick, 101.6, 152.4)) return MAC_EPSON_L8050_4X6;
  if (EPSON.test(printer)) return MAC_EPSON_BORDERLESS_SCALE;
  try { return (await isAirPrintQueue(printer)) ? MAC_BORDERLESS_SCALE : 1; } catch { return 1; }
}

// Epson L3210 on Windows, borderless: the driver enlarges the page past the paper edge, so a picture sent at 100% loses its edges
// (a strip's frame and the text on the border). Hardcoded: the picture is drawn at this fraction of the sheet, centred. The value
// is the one measured for the L8050 (see MAC_EPSON_BORDERLESS_SCALE); the booth's Print settings > Edges moves each side from here.
const WIN_EPSON_L3210_SCALE = 0.965;

// Epson L8050 on Windows, 4x6 in borderless. Read from Epson's own Windows driver for the L8050 (e1wf1b0e.inf) run into a file port:
// the job's page set-up is the sheet 2880 x 4320 and a print area of 3032 x 4400 (1/720 in) that starts 76 left of and 22 above the
// sheet, and a test page with thin lines (tools/epson-l8050/README.md) shows the driver enlarges the page 3032 / 2880 = 5.28% in both
// directions about the middle of that area, which sits 18 (0.64 mm) below the middle of the sheet. So a picture sent at 100% lost about
// 2.55 mm on the left and right, 3.2 mm at the top and 4.4 mm at the bottom. The picture is drawn smaller by that enlargement and
// 0.64 mm higher, plus 0.5 mm of bleed past every edge (the feed varies about 0.3 mm). The same numbers are in the Mac values above
// (MAC_EPSON_L8050_4X6: 1 / 1.0528 = 0.9498 and a drop of 0.6 mm), which were measured on paper. Kept here as numbers for the script
// below, and checked against the driver's own bytes in desktop/test/test-win-l8050.mjs.
export const WIN_EPSON_L8050_4X6 = { sheetW: 2880, sheetH: 4320, areaW: 3032, areaH: 4400, areaLeft: 76, areaTop: 22, bleedMm: 0.5 };

// The numbers above are for the driver's default Borderless setting: Printing preferences > Borderless > Settings > Auto Expand, slider on
// Std. The same dialog has a slider (Min / Med / Std) and "Retain Size"; the driver keeps them in its own bytes of the page settings
// (DEVMODE, byte 7940 = slider 0 Min, 1 Med, 2 Std; byte 7942 = 0 Auto Expand, 1 Retain Size; found by changing the setting in the driver
// and comparing the saved bytes; the layout is checked before they are read) and writes a different job for each. Read from the driver's job
// (tools/epson-l8050, 720 dpi, 4x6 in borderless) and from thin-line test pages through the same queue:
//   Std     area 3032 x 4400 at (-76, -22)  page enlarged 3032/2880 about the middle of the area, which sits 18 px below the sheet's middle
//   Med     area 2956 x 4362 at (-38, -12)  enlarged 2956/2880, middle 9 px below
//   Min     area 2920 x 4342 at (-20, -6)   enlarged 2920/2880, middle 5 px below
//   Retain  area 3032 x 4400 at (-76, -22)  NOT enlarged: the page sits 1:1 at the area's top-left corner, so on paper it is 76 px (2.68 mm)
//           too far left and 22 px (0.78 mm) too high: the left and top edges lose that much and the right and bottom edges stay white.
// A client's Retain Size was the white strip along two sides on a 4R print. Retain Size cannot print edge to edge from the app (the page
// is only 2880 x 4320, so the strips at the right and bottom cannot be drawn on): the picture covers the left and top edges and the
// operator is told to choose Auto Expand.
export const WIN_EPSON_L8050_EXPANSION = {
  std: { areaW: 3032, dy: 18 }, med: { areaW: 2956, dy: 9 }, min: { areaW: 2920, dy: 5 },
  retain: { left: 76, top: 22 },
  devmode: { size: 8192, driverVersion: 768, dmSize: 220, extra: 7972, level: 7940, method: 7942 }
};
const WIN_PRINT_PS = String.raw`
param([string]$Printer, [string]$ListFile, [switch]$FitWidth, [string]$PaperName, [string]$Quality = 'best', [string]$MediaType = '', [switch]$Borderless, [switch]$DyeSub, [switch]$Selphy, [int]$TwoUp = -1, [switch]$DyeSubBorderless, [int]$CustomW = 0, [int]$CustomH = 0, [int]$ActualW = 0, [int]$ActualH = 0, [double]$EpsonScale = 0, [string]$DocName = 'photobooth4u')
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$files = @(Get-Content -LiteralPath $ListFile -Encoding UTF8 | Where-Object { $_ })
if ($files.Count -eq 0) { throw "No pages to print" }
$doc = New-Object System.Drawing.Printing.PrintDocument
if ($DocName) { $doc.DocumentName = $DocName }
$doc.PrinterSettings.PrinterName = $Printer
if (-not $doc.PrinterSettings.IsValid) { throw "Printer not found: $Printer" }
# Epson L3210 (also when the queue is a shared or renamed one: the driver's name counts too). Its Windows driver enlarges a
# Borderless page past the paper edge by its own "Expansion" setting, which the app cannot change, so the picture is
# drawn a little smaller to land edge to edge instead of trimmed. Used only in the Borderless (whole sheet) case below.
$edgeScale = 1.0
# Epson L8050 (same way: the queue's or the driver's name). Its driver enlarges a 4x6 Borderless page 5.28% about a point 0.64 mm below
# the middle of the sheet, so a 4x6 picture is drawn smaller and higher by that (see WIN_EPSON_L8050_4X6). Only the 4x6 Borderless
# whole-sheet case below uses it.
$l8050 = $false
if ($EpsonScale -gt 0 -and $EpsonScale -lt 1 -and -not $DyeSub) {
  $dn = ''
  try { Add-Type -AssemblyName System.Printing; $dn = (New-Object System.Printing.LocalPrintServer).GetPrintQueue($Printer).QueueDriver.Name } catch { }
  if (-not $dn) { try { $dn = (Get-Printer -Name $Printer -ErrorAction Stop).DriverName } catch { } }
  if (("$Printer $dn") -match '(?<![a-z0-9])L[\s_-]?3210(?![0-9])') { $edgeScale = $EpsonScale }
  if (("$Printer $dn") -match '(?<![a-z0-9])L[\s_-]?8050(?![0-9])') { $l8050 = $true }
}
# Print quality and paper type: applied on top of the printer's own saved settings (its paper,
# Borderless and orientation stay as they are set). Dye-sub drivers (HiTi, DNP, Citizen, Sinfonia...)
# keep their 2-inch cut, matte/glossy finish and factory color calibration in private DEVMODE bytes, so
# we skip PrintTicketConverter mutations on them unless an explicit MediaType was picked.
if (-not $DyeSub -or $MediaType) {
for ($ptTry = 0; $ptTry -lt 2; $ptTry++) {
  try {
    Add-Type -AssemblyName System.Printing
    Add-Type -AssemblyName ReachFramework
    $pq = (New-Object System.Printing.LocalPrintServer).GetPrintQueue($Printer)
    $tx = [xml]([IO.StreamReader]::new($pq.UserPrintTicket.GetXmlStream()).ReadToEnd())
    $tn = New-Object Xml.XmlNamespaceManager($tx.NameTable)
    $tn.AddNamespace('psf', 'http://schemas.microsoft.com/windows/2003/08/printing/printschemaframework')
    $cx = [xml]([IO.StreamReader]::new($pq.GetPrintCapabilitiesAsXml()).ReadToEnd())
    $best = $null
    if (-not $DyeSub) {
      $qo = @($cx.SelectNodes("//*[local-name()='Feature' and @name='psk:PageOutputQuality']/*[local-name()='Option']") | ForEach-Object { $_.name })
      # Best (the default), Normal or Draft, set per printer in the booth. Only an option the driver really lists is used.
      # 'psk:High' is the standard name the Brother, Canon and HP drivers use for their best quality (Epson: ns0000:HighQuality).
      $qpat = switch ($Quality) { 'draft' { 'Draft|Fast|Economy' } 'normal' { 'Normal|Standard' } default { 'HighQuality|Best|Photographic|^psk:High$' } }
      $best = $qo | Where-Object { $_ -match $qpat } | Select-Object -First 1
      $qf = $tx.SelectSingleNode("//psf:Feature[@name='psk:PageOutputQuality']/psf:Option", $tn)
      if ($best -and $qf -and $qf.GetAttribute('name') -ne $best) {
        $qf.SetAttribute('name', $best)
        $vt = $pq.MergeAndValidatePrintTicket($pq.UserPrintTicket, (New-Object System.Printing.PrintTicket((New-Object IO.MemoryStream (,[Text.Encoding]::UTF8.GetBytes($tx.OuterXml)))))).ValidatedPrintTicket
        $vx = [xml]([IO.StreamReader]::new($vt.GetXmlStream()).ReadToEnd())
        $vq = $vx.SelectSingleNode("//*[local-name()='Feature' and @name='psk:PageOutputQuality']/*[local-name()='Option']")
        if ($vq -and $vq.GetAttribute('name') -eq $best) {
          $dm = (New-Object System.Printing.Interop.PrintTicketConverter($Printer, $pq.ClientPrintSchemaVersion)).ConvertPrintTicketToDevMode($vt, [System.Printing.Interop.BaseDevModeType]::UserDefault)
          $hd = [Runtime.InteropServices.Marshal]::AllocHGlobal($dm.Length)
          [Runtime.InteropServices.Marshal]::Copy($dm, 0, $hd, $dm.Length)
          $doc.PrinterSettings.SetHdevmode($hd); $doc.DefaultPageSettings.SetHdevmode($hd)
          [Runtime.InteropServices.Marshal]::FreeHGlobal($hd)
          [Console]::Out.WriteLine('info|quality ' + $best)
        }
      }
    }
    if ($MediaType) {
      $mhas = $cx.SelectNodes("//*[local-name()='Feature' and @name='psk:PageMediaType']/*[local-name()='Option']") | Where-Object { $_.GetAttribute('name') -eq $MediaType } | Select-Object -First 1
      if ($mhas) {
        $mconv = New-Object System.Printing.Interop.PrintTicketConverter($Printer, $pq.ClientPrintSchemaVersion)
        $mh0 = $doc.PrinterSettings.GetHdevmode($doc.DefaultPageSettings)
        if (-not ('PB4U.K32' -as [type])) {
          Add-Type -MemberDefinition @'
[DllImport("kernel32.dll")] public static extern IntPtr GlobalLock(IntPtr h);
[DllImport("kernel32.dll")] public static extern bool GlobalUnlock(IntPtr h);
[DllImport("kernel32.dll")] public static extern UIntPtr GlobalSize(IntPtr h);
[DllImport("kernel32.dll")] public static extern IntPtr GlobalFree(IntPtr h);
'@ -Name K32 -Namespace PB4U
        }
        $mp = [PB4U.K32]::GlobalLock($mh0); $mn = ([PB4U.K32]::GlobalSize($mh0)).ToUInt32()
        $mb = New-Object byte[] $mn
        [Runtime.InteropServices.Marshal]::Copy($mp, $mb, 0, $mn)
        [void][PB4U.K32]::GlobalUnlock($mh0); [void][PB4U.K32]::GlobalFree($mh0)
        $mt0 = $mconv.ConvertDevModeToPrintTicket($mb)
        $mx = [xml]([IO.StreamReader]::new($mt0.GetXmlStream()).ReadToEnd())
        $mf = $mx.SelectSingleNode("//*[local-name()='Feature' and @name='psk:PageMediaType']/*[local-name()='Option']")
        if ($mf -and $mf.GetAttribute('name') -ne $MediaType) {
          $mf.SetAttribute('name', $MediaType)
          $mvt = $pq.MergeAndValidatePrintTicket($mt0, (New-Object System.Printing.PrintTicket((New-Object IO.MemoryStream (,[Text.Encoding]::UTF8.GetBytes($mx.OuterXml)))))).ValidatedPrintTicket
          $mvx = [xml]([IO.StreamReader]::new($mvt.GetXmlStream()).ReadToEnd())
          $mvo = $mvx.SelectSingleNode("//*[local-name()='Feature' and @name='psk:PageMediaType']/*[local-name()='Option']")
          if ($mvo -and $mvo.GetAttribute('name') -eq $MediaType) {
            # The Epson L3210 / L8050 drivers put the quality back to Standard whenever the paper type changes; set it again on top of the new paper.
            if ($best -and -not $DyeSub) {
              $rx = [xml]([IO.StreamReader]::new($mvt.GetXmlStream()).ReadToEnd())
              $rq = $rx.SelectSingleNode("//*[local-name()='Feature' and @name='psk:PageOutputQuality']/*[local-name()='Option']")
              if ($rq -and $rq.GetAttribute('name') -ne $best) {
                $rq.SetAttribute('name', $best)
                $rvt = $pq.MergeAndValidatePrintTicket($mvt, (New-Object System.Printing.PrintTicket((New-Object IO.MemoryStream (,[Text.Encoding]::UTF8.GetBytes($rx.OuterXml)))))).ValidatedPrintTicket
                $rvx = [xml]([IO.StreamReader]::new($rvt.GetXmlStream()).ReadToEnd())
                $rvq = $rvx.SelectSingleNode("//*[local-name()='Feature' and @name='psk:PageOutputQuality']/*[local-name()='Option']")
                $rvm = $rvx.SelectSingleNode("//*[local-name()='Feature' and @name='psk:PageMediaType']/*[local-name()='Option']")
                if ($rvq -and $rvq.GetAttribute('name') -eq $best -and $rvm -and $rvm.GetAttribute('name') -eq $MediaType) { $mvt = $rvt; [Console]::Out.WriteLine('info|quality ' + $best + ' (set again after the paper type)') }
              }
            }
            $mdm = $mconv.ConvertPrintTicketToDevMode($mvt, [System.Printing.Interop.BaseDevModeType]::UserDefault)
            $mhd = [Runtime.InteropServices.Marshal]::AllocHGlobal($mdm.Length)
            [Runtime.InteropServices.Marshal]::Copy($mdm, 0, $mhd, $mdm.Length)
            $doc.PrinterSettings.SetHdevmode($mhd); $doc.DefaultPageSettings.SetHdevmode($mhd)
            [Runtime.InteropServices.Marshal]::FreeHGlobal($mhd)
            [Console]::Out.WriteLine('info|mediaType ' + $MediaType)
          } else { [Console]::Out.WriteLine('warn|Printer driver did not accept paper type "' + $MediaType + '".') }
        }
      }
    }
    break
  } catch {
    if ($ptTry -eq 0) { Start-Sleep -Milliseconds 250 }
    else { [Console]::Out.WriteLine('info|print ticket not applied: ' + $_.Exception.Message) }
  }
}
}
# Canon's "Preview before printing" (ns0000:JobPreview) opens a window on the laptop and holds every print until
# someone clicks Print in it: at an event the queue just stops. Switch it off for the booth's own prints only (the
# printer's saved setting is left alone). Only drivers that list the option are touched.
if (-not $DyeSub) {
  try {
    Add-Type -AssemblyName System.Printing
    Add-Type -AssemblyName ReachFramework
    $jq = (New-Object System.Printing.LocalPrintServer).GetPrintQueue($Printer)
    $jcx = [xml]([IO.StreamReader]::new($jq.GetPrintCapabilitiesAsXml()).ReadToEnd())
    $joff = $jcx.SelectNodes("//*[local-name()='Feature' and @name='ns0000:JobPreview']/*[local-name()='Option']") | Where-Object { $_.GetAttribute('name') -eq 'ns0000:OFF' } | Select-Object -First 1
    if ($joff) {
      if (-not ('PB4U.K32' -as [type])) {
        Add-Type -MemberDefinition @'
[DllImport("kernel32.dll")] public static extern IntPtr GlobalLock(IntPtr h);
[DllImport("kernel32.dll")] public static extern bool GlobalUnlock(IntPtr h);
[DllImport("kernel32.dll")] public static extern UIntPtr GlobalSize(IntPtr h);
[DllImport("kernel32.dll")] public static extern IntPtr GlobalFree(IntPtr h);
'@ -Name K32 -Namespace PB4U
      }
      $jconv = New-Object System.Printing.Interop.PrintTicketConverter($Printer, $jq.ClientPrintSchemaVersion)
      $jh0 = $doc.PrinterSettings.GetHdevmode($doc.DefaultPageSettings)
      $jp = [PB4U.K32]::GlobalLock($jh0); $jn = ([PB4U.K32]::GlobalSize($jh0)).ToUInt32()
      $jb = New-Object byte[] $jn
      [Runtime.InteropServices.Marshal]::Copy($jp, $jb, 0, $jn)
      [void][PB4U.K32]::GlobalUnlock($jh0); [void][PB4U.K32]::GlobalFree($jh0)
      $jt0 = $jconv.ConvertDevModeToPrintTicket($jb)
      $jx = [xml]([IO.StreamReader]::new($jt0.GetXmlStream()).ReadToEnd())
      $jf = $jx.SelectSingleNode("//*[local-name()='Feature' and @name='ns0000:JobPreview']/*[local-name()='Option']")
      if ($jf -and $jf.GetAttribute('name') -ne 'ns0000:OFF') {
        $jf.SetAttribute('name', 'ns0000:OFF')
        $jvt = $jq.MergeAndValidatePrintTicket($jt0, (New-Object System.Printing.PrintTicket((New-Object IO.MemoryStream (,[Text.Encoding]::UTF8.GetBytes($jx.OuterXml)))))).ValidatedPrintTicket
        $jvx = [xml]([IO.StreamReader]::new($jvt.GetXmlStream()).ReadToEnd())
        $jvo = $jvx.SelectSingleNode("//*[local-name()='Feature' and @name='ns0000:JobPreview']/*[local-name()='Option']")
        if ($jvo -and $jvo.GetAttribute('name') -eq 'ns0000:OFF') {
          $jdm = $jconv.ConvertPrintTicketToDevMode($jvt, [System.Printing.Interop.BaseDevModeType]::UserDefault)
          $jhd = [Runtime.InteropServices.Marshal]::AllocHGlobal($jdm.Length)
          [Runtime.InteropServices.Marshal]::Copy($jdm, 0, $jhd, $jdm.Length)
          $doc.PrinterSettings.SetHdevmode($jhd); $doc.DefaultPageSettings.SetHdevmode($jhd)
          [Runtime.InteropServices.Marshal]::FreeHGlobal($jhd)
          [Console]::Out.WriteLine('info|print preview window off')
        }
      }
    }
  } catch { [Console]::Out.WriteLine('info|print preview setting not changed: ' + $_.Exception.Message) }
}
if ($PaperName) {
  $p = $doc.PrinterSettings.PaperSizes | Where-Object { $_.PaperName -eq $PaperName } | Select-Object -First 1
  if (-not $p) { $p = $doc.PrinterSettings.PaperSizes | Where-Object { $_.PaperName.Trim() -eq $PaperName.Trim() } | Select-Object -First 1 }
  if ($p) {
    $doc.DefaultPageSettings.PaperSize = $p
    $doc.PrinterSettings.DefaultPageSettings.PaperSize = $p
    try {
      if (-not ('PB4U.K32' -as [type])) {
        Add-Type -MemberDefinition @'
[DllImport("kernel32.dll")] public static extern IntPtr GlobalLock(IntPtr h);
[DllImport("kernel32.dll")] public static extern bool GlobalUnlock(IntPtr h);
[DllImport("kernel32.dll")] public static extern UIntPtr GlobalSize(IntPtr h);
[DllImport("kernel32.dll")] public static extern IntPtr GlobalFree(IntPtr h);
'@ -Name K32 -Namespace PB4U
      }
      $ph = $doc.PrinterSettings.GetHdevmode($doc.DefaultPageSettings)
      try {
        $doc.PrinterSettings.SetHdevmode($ph)
        $doc.DefaultPageSettings.SetHdevmode($ph)
      } finally { [void][PB4U.K32]::GlobalFree($ph) }
    } catch { }
    [Console]::Out.WriteLine('info|paper set to ' + $p.PaperName + ' (RawKind=' + $p.RawKind + ')')
  } else {
    [Console]::Out.WriteLine('warn|Requested paper "' + $PaperName + '" not found in driver; using "' + $doc.DefaultPageSettings.PaperSize.PaperName + '".')
  }
}
# A size the renter typed in (4 x 12 in ...) that the driver has no paper for: ask the driver for its own "User-Defined"
# paper at exactly that size (Windows print ticket, Epson L-series list it with the width and length it can do). It is
# only kept when the driver confirms the size back; otherwise nothing changes and the printer's own paper is used,
# as before. Never errors out: a print always goes ahead.
$customApplied = $false
if ($CustomW -gt 0 -and $CustomH -gt 0 -and -not $PaperName) {
  try {
    Add-Type -AssemblyName System.Printing
    Add-Type -AssemblyName ReachFramework
    if (-not ('PB4U.K32' -as [type])) {
      Add-Type -MemberDefinition @'
[DllImport("kernel32.dll")] public static extern IntPtr GlobalLock(IntPtr h);
[DllImport("kernel32.dll")] public static extern bool GlobalUnlock(IntPtr h);
[DllImport("kernel32.dll")] public static extern UIntPtr GlobalSize(IntPtr h);
[DllImport("kernel32.dll")] public static extern IntPtr GlobalFree(IntPtr h);
'@ -Name K32 -Namespace PB4U
    }
    $cq = (New-Object System.Printing.LocalPrintServer).GetPrintQueue($Printer)
    $cc = New-Object System.Printing.Interop.PrintTicketConverter($Printer, $cq.ClientPrintSchemaVersion)
    $ch = $doc.PrinterSettings.GetHdevmode($doc.DefaultPageSettings)
    $cp = [PB4U.K32]::GlobalLock($ch); $cn = ([PB4U.K32]::GlobalSize($ch)).ToUInt32()
    $cb = New-Object byte[] $cn
    [Runtime.InteropServices.Marshal]::Copy($cp, $cb, 0, $cn)
    [void][PB4U.K32]::GlobalUnlock($ch); [void][PB4U.K32]::GlobalFree($ch)
    $cwMic = [int]($CustomW * 254); $chMic = [int]($CustomH * 254)
    $cxml = @'
<psf:PrintTicket xmlns:psf="http://schemas.microsoft.com/windows/2003/08/printing/printschemaframework" xmlns:psk="http://schemas.microsoft.com/windows/2003/08/printing/printschemakeywords" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema" version="1"><psf:Feature name="psk:PageMediaSize"><psf:Option name="psk:CustomMediaSize"><psf:ScoredProperty name="psk:MediaSizeWidth"><psf:ParameterRef name="psk:PageMediaSizeMediaSizeWidth"/></psf:ScoredProperty><psf:ScoredProperty name="psk:MediaSizeHeight"><psf:ParameterRef name="psk:PageMediaSizeMediaSizeHeight"/></psf:ScoredProperty></psf:Option></psf:Feature><psf:ParameterInit name="psk:PageMediaSizeMediaSizeWidth"><psf:Value xsi:type="xsd:integer">__W__</psf:Value></psf:ParameterInit><psf:ParameterInit name="psk:PageMediaSizeMediaSizeHeight"><psf:Value xsi:type="xsd:integer">__H__</psf:Value></psf:ParameterInit></psf:PrintTicket>
'@
    $cxml = $cxml.Replace('__W__', [string]$cwMic).Replace('__H__', [string]$chMic)
    $cwant = New-Object System.Printing.PrintTicket((New-Object IO.MemoryStream (,[Text.Encoding]::UTF8.GetBytes($cxml))))
    $cvt = $cq.MergeAndValidatePrintTicket($cc.ConvertDevModeToPrintTicket($cb), $cwant).ValidatedPrintTicket
    $cvx = [xml]([IO.StreamReader]::new($cvt.GetXmlStream()).ReadToEnd())
    $cvo = $cvx.SelectSingleNode("//*[local-name()='Feature' and @name='psk:PageMediaSize']/*[local-name()='Option']")
    $cvw = $cvx.SelectSingleNode("//*[local-name()='ParameterInit' and @name='psk:PageMediaSizeMediaSizeWidth']")
    $cvh = $cvx.SelectSingleNode("//*[local-name()='ParameterInit' and @name='psk:PageMediaSizeMediaSizeHeight']")
    if ($cvo -and $cvo.GetAttribute('name') -eq 'psk:CustomMediaSize' -and $cvw -and $cvh -and [int]$cvw.InnerText -eq $cwMic -and [int]$cvh.InnerText -eq $chMic) {
      $cm = $cc.ConvertPrintTicketToDevMode($cvt, [System.Printing.Interop.BaseDevModeType]::UserDefault)
      $chd = [Runtime.InteropServices.Marshal]::AllocHGlobal($cm.Length)
      [Runtime.InteropServices.Marshal]::Copy($cm, 0, $chd, $cm.Length)
      $doc.PrinterSettings.SetHdevmode($chd); $doc.DefaultPageSettings.SetHdevmode($chd)
      [Runtime.InteropServices.Marshal]::FreeHGlobal($chd)
      # .NET reads the driver's own User-Defined entry back (A4); tell it the size that was really asked for.
      $cur = $doc.DefaultPageSettings.PaperSize
      $np = New-Object System.Drawing.Printing.PaperSize($cur.PaperName, $CustomW, $CustomH)
      $np.RawKind = $cur.RawKind
      $doc.DefaultPageSettings.PaperSize = $np
      $customApplied = $true
      [Console]::Out.WriteLine('info|custom paper ' + $CustomW + 'x' + $CustomH + ' (1/100 in) set on the driver')
    } else { [Console]::Out.WriteLine('warn|Printer driver did not accept custom paper size (' + [Math]::Round($CustomW / 100, 2) + 'x' + [Math]::Round($CustomH / 100, 2) + ' in); printed using "' + $doc.DefaultPageSettings.PaperSize.PaperName + '". Set up this custom size in Configure printer if needed.') }
  } catch { [Console]::Out.WriteLine('warn|Custom paper size could not be applied: ' + $_.Exception.Message) }
}
# Borderless: when the booth's paper matched one of the printer's papers, ask the driver for its Borderless mode on
# that paper (Epson L-series keep it as a separate switch, off unless someone ticked it in the printer's preferences,
# and with it off the page is fitted inside a ~3 mm margin: white edges). Only if the driver lists a Borderless
# option and accepts it on this paper; otherwise nothing changes.
$applyBorderlessTicket = {
  try {
    Add-Type -AssemblyName System.Printing
    Add-Type -AssemblyName ReachFramework
    if (-not ('PB4U.K32' -as [type])) {
      Add-Type -MemberDefinition @'
[DllImport("kernel32.dll")] public static extern IntPtr GlobalLock(IntPtr h);
[DllImport("kernel32.dll")] public static extern bool GlobalUnlock(IntPtr h);
[DllImport("kernel32.dll")] public static extern UIntPtr GlobalSize(IntPtr h);
[DllImport("kernel32.dll")] public static extern IntPtr GlobalFree(IntPtr h);
'@ -Name K32 -Namespace PB4U
    }
    $bq =(New-Object System.Printing.LocalPrintServer).GetPrintQueue($Printer)
    $bc = New-Object System.Printing.Interop.PrintTicketConverter($Printer, $bq.ClientPrintSchemaVersion)
    $bh = $doc.PrinterSettings.GetHdevmode($doc.DefaultPageSettings)
    $bp = [PB4U.K32]::GlobalLock($bh); $bn = ([PB4U.K32]::GlobalSize($bh)).ToUInt32()
    $bb = New-Object byte[] $bn
    [Runtime.InteropServices.Marshal]::Copy($bp, $bb, 0, $bn)
    [void][PB4U.K32]::GlobalUnlock($bh); [void][PB4U.K32]::GlobalFree($bh)
    $bt = $bc.ConvertDevModeToPrintTicket($bb)
    $bx = [xml]([IO.StreamReader]::new($bt.GetXmlStream()).ReadToEnd())
    $bf = $bx.SelectSingleNode("//*[local-name()='Feature' and @name='psk:PageBorderless']/*[local-name()='Option']")
    $bcx = [xml]([IO.StreamReader]::new($bq.GetPrintCapabilitiesAsXml()).ReadToEnd())
    $bhas = $bcx.SelectSingleNode("//*[local-name()='Feature' and @name='psk:PageBorderless']/*[local-name()='Option' and @name='psk:Borderless']")
    if ($bhas -and (-not $bf -or $bf.GetAttribute('name') -ne 'psk:Borderless')) {
      $bxml = if ($bf) { $bf.SetAttribute('name', 'psk:Borderless'); $bx.OuterXml } else { '<psf:PrintTicket xmlns:psf="http://schemas.microsoft.com/windows/2003/08/printing/printschemaframework" xmlns:psk="http://schemas.microsoft.com/windows/2003/08/printing/printschemakeywords" version="1"><psf:Feature name="psk:PageBorderless"><psf:Option name="psk:Borderless"/></psf:Feature></psf:PrintTicket>' }
      $bd = New-Object System.Printing.PrintTicket((New-Object IO.MemoryStream (,[Text.Encoding]::UTF8.GetBytes($bxml))))
      $bv = $bq.MergeAndValidatePrintTicket($bt, $bd).ValidatedPrintTicket
      $bvx = [xml]([IO.StreamReader]::new($bv.GetXmlStream()).ReadToEnd())
      $bvo = $bvx.SelectSingleNode("//*[local-name()='Feature' and @name='psk:PageBorderless']/*[local-name()='Option']")
      if ($bvo -and $bvo.GetAttribute('name') -eq 'psk:Borderless') {
        $bm = $bc.ConvertPrintTicketToDevMode($bv, [System.Printing.Interop.BaseDevModeType]::UserDefault)
        $bhd = [Runtime.InteropServices.Marshal]::AllocHGlobal($bm.Length)
        [Runtime.InteropServices.Marshal]::Copy($bm, 0, $bhd, $bm.Length)
        $doc.PrinterSettings.SetHdevmode($bhd); $doc.DefaultPageSettings.SetHdevmode($bhd)
        [Runtime.InteropServices.Marshal]::FreeHGlobal($bhd)
        [Console]::Out.WriteLine('info|borderless switched on')
      } else { [Console]::Out.WriteLine('info|driver did not accept Borderless on this paper') }
    }
  } catch { [Console]::Out.WriteLine('info|borderless not set: ' + $_.Exception.Message) }
}
if ($Borderless -and -not $DyeSub) { & $applyBorderlessTicket }
elseif ($Borderless -and $Selphy) { & $applyBorderlessTicket }
# DNP DS-RX1 / Unidrv dye-sub drivers (DSRX1.gpd): CUTTERCONTROL (CUT_2INCH vs CUT_STANDARD) and PrintMargin (MarginOff)
# are standard Unidrv DOC_PROPERTY GPD features exposed in PrintCapabilities/PrintTicket XML. Only applied when the driver
# explicitly lists those exact features; HiTi/Citizen/other dye-sub drivers without them keep DEVMODE untouched.
if ($DyeSub -and -not $Selphy -and ($TwoUp -eq 0 -or $TwoUp -eq 1 -or $DyeSubBorderless)) {
  try {
    Add-Type -AssemblyName System.Printing
    Add-Type -AssemblyName ReachFramework
    if (-not ('PB4U.K32' -as [type])) {
      Add-Type -MemberDefinition @'
[DllImport("kernel32.dll")] public static extern IntPtr GlobalLock(IntPtr h);
[DllImport("kernel32.dll")] public static extern bool GlobalUnlock(IntPtr h);
[DllImport("kernel32.dll")] public static extern UIntPtr GlobalSize(IntPtr h);
[DllImport("kernel32.dll")] public static extern IntPtr GlobalFree(IntPtr h);
'@ -Name K32 -Namespace PB4U
    }
    $dq = (New-Object System.Printing.LocalPrintServer).GetPrintQueue($Printer)
    $dcx = [xml]([IO.StreamReader]::new($dq.GetPrintCapabilitiesAsXml()).ReadToEnd())
    $wants = New-Object System.Collections.ArrayList
    if ($TwoUp -eq 0 -or $TwoUp -eq 1) {
      $cf = $dcx.SelectNodes("//*[local-name()='Feature']") | Where-Object { $_.GetAttribute('name') -match '(?:^|:)(?:Job|Document|Page)?CUTTERCONTROL$' } | Select-Object -First 1
      if ($cf) {
        $opat = if ($TwoUp -eq 1) { '(?:^|:)CUT_2INCH$' } else { '(?:^|:)CUT_STANDARD$' }
        $co = $cf.SelectNodes("./*[local-name()='Option']") | Where-Object { $_.GetAttribute('name') -match $opat } | Select-Object -First 1
        if ($co) { [void]$wants.Add(@{ kind = 'cutter'; featNode = $cf; featName = $cf.GetAttribute('name'); optName = $co.GetAttribute('name'); optPat = $opat; featPat = '(?:^|:)(?:Job|Document|Page)?CUTTERCONTROL$' }) }
      }
    }
    if ($DyeSubBorderless) {
      $mf = $dcx.SelectNodes("//*[local-name()='Feature']") | Where-Object { $_.GetAttribute('name') -match '(?:^|:)(?:Job|Document|Page)?PrintMargin$' } | Select-Object -First 1
      if ($mf) {
        $mo = $mf.SelectNodes("./*[local-name()='Option']") | Where-Object { $_.GetAttribute('name') -match '(?:^|:)MarginOff$' } | Select-Object -First 1
        if ($mo) { [void]$wants.Add(@{ kind = 'borderless'; featNode = $mf; featName = $mf.GetAttribute('name'); optName = $mo.GetAttribute('name'); optPat = '(?:^|:)MarginOff$'; featPat = '(?:^|:)(?:Job|Document|Page)?PrintMargin$' }) }
      }
    }
    if ($wants.Count -gt 0) {
      $dconv = New-Object System.Printing.Interop.PrintTicketConverter($Printer, $dq.ClientPrintSchemaVersion)
      $dh = $doc.PrinterSettings.GetHdevmode($doc.DefaultPageSettings)
      $dp = [PB4U.K32]::GlobalLock($dh); $dn = ([PB4U.K32]::GlobalSize($dh)).ToUInt32()
      $db = New-Object byte[] $dn
      [Runtime.InteropServices.Marshal]::Copy($dp, $db, 0, $dn)
      [void][PB4U.K32]::GlobalUnlock($dh); [void][PB4U.K32]::GlobalFree($dh)
      $dt = $dconv.ConvertDevModeToPrintTicket($db)
      $dx = [xml]([IO.StreamReader]::new($dt.GetXmlStream()).ReadToEnd())
      $psfNs = 'http://schemas.microsoft.com/windows/2003/08/printing/printschemaframework'
      $changed = $false
      foreach ($w in $wants) {
        $optLocal = ($w.optName -split ':')[-1]
        $featLocal = ($w.featName -split ':')[-1]
        $curFeat = $dx.SelectNodes("//*[local-name()='Feature']") | Where-Object { $_.GetAttribute('name') -match $w.featPat } | Select-Object -First 1
        if ($curFeat) {
          $curOpt = $curFeat.SelectSingleNode("./*[local-name()='Option']")
          if ($curOpt -and $curOpt.GetAttribute('name') -notmatch $w.optPat) {
            $curPfx = if ($curFeat.GetAttribute('name') -match '^([^:]+:)') { $Matches[1] } else { '' }
            $curOpt.SetAttribute('name', $curPfx + $optLocal)
            $changed = $true
          }
        } else {
          $capPfx = if ($w.featName -match '^([^:]+):') { $Matches[1] } else { '' }
          $nsUri = if ($capPfx) { $w.featNode.GetNamespaceOfPrefix($capPfx) } else { '' }
          $usePfx = ''
          if ($nsUri) {
            $usePfx = 'pbdnp'
            if (-not $dx.DocumentElement.HasAttribute('xmlns:' + $usePfx)) { $dx.DocumentElement.SetAttribute('xmlns:' + $usePfx, $nsUri) }
            $usePfx = $usePfx + ':'
          }
          $nf = $dx.CreateElement('psf', 'Feature', $psfNs)
          $nf.SetAttribute('name', $usePfx + $featLocal)
          $no = $dx.CreateElement('psf', 'Option', $psfNs)
          $no.SetAttribute('name', $usePfx + $optLocal)
          [void]$nf.AppendChild($no)
          [void]$dx.DocumentElement.AppendChild($nf)
          $changed = $true
        }
      }
      if ($changed) {
        $dreq = New-Object System.Printing.PrintTicket((New-Object IO.MemoryStream (,[Text.Encoding]::UTF8.GetBytes($dx.OuterXml))))
        $dvt = $dq.MergeAndValidatePrintTicket($dt, $dreq).ValidatedPrintTicket
        $dvx = [xml]([IO.StreamReader]::new($dvt.GetXmlStream()).ReadToEnd())
        $accepted = $false
        $notes = New-Object System.Collections.ArrayList
        foreach ($w in $wants) {
          $vf = $dvx.SelectNodes("//*[local-name()='Feature']") | Where-Object { $_.GetAttribute('name') -match $w.featPat } | Select-Object -First 1
          $vo = if ($vf) { $vf.SelectSingleNode("./*[local-name()='Option']") } else { $null }
          if ($vo -and $vo.GetAttribute('name') -match $w.optPat) { $accepted = $true; [void]$notes.Add($w.kind + '=' + (($vo.GetAttribute('name') -split ':')[-1])) }
        }
        if ($accepted) {
          $ddm = $dconv.ConvertPrintTicketToDevMode($dvt, [System.Printing.Interop.BaseDevModeType]::UserDefault)
          $dhd = [Runtime.InteropServices.Marshal]::AllocHGlobal($ddm.Length)
          [Runtime.InteropServices.Marshal]::Copy($ddm, 0, $dhd, $ddm.Length)
          $doc.PrinterSettings.SetHdevmode($dhd); $doc.DefaultPageSettings.SetHdevmode($dhd)
          [Runtime.InteropServices.Marshal]::FreeHGlobal($dhd)
          [Console]::Out.WriteLine('info|dye-sub Unidrv ticket applied: ' + ($notes -join ', '))
        }
      }
    }
  } catch { [Console]::Out.WriteLine('info|dye-sub Unidrv ticket skipped: ' + $_.Exception.Message) }
}
# Epson L8050 driver, Borderless > Settings: Auto Expand (slider Min / Med / Std) or Retain Size. It decides how far the driver enlarges a
# Borderless page, so the picture is drawn for the one that is set (see WIN_EPSON_L8050_EXPANSION). Read from the driver's own bytes of the
# page settings, and only when their layout is the one it was measured on; otherwise the default (Auto Expand, Std) is assumed.
$l8050Mode = ''; $l8050Level = 2
if ($l8050) {
  try {
    if (-not ('PB4U.K32' -as [type])) {
      Add-Type -MemberDefinition @'
[DllImport("kernel32.dll")] public static extern IntPtr GlobalLock(IntPtr h);
[DllImport("kernel32.dll")] public static extern bool GlobalUnlock(IntPtr h);
[DllImport("kernel32.dll")] public static extern UIntPtr GlobalSize(IntPtr h);
[DllImport("kernel32.dll")] public static extern IntPtr GlobalFree(IntPtr h);
'@ -Name K32 -Namespace PB4U
    }
    $xh = $doc.PrinterSettings.GetHdevmode($doc.DefaultPageSettings)
    $xp = [PB4U.K32]::GlobalLock($xh); $xn = ([PB4U.K32]::GlobalSize($xh)).ToUInt32()
    $xb = New-Object byte[] $xn
    [Runtime.InteropServices.Marshal]::Copy($xp, $xb, 0, $xn)
    [void][PB4U.K32]::GlobalUnlock($xh); [void][PB4U.K32]::GlobalFree($xh)
    if ($xn -ge 8192 -and [BitConverter]::ToUInt16($xb, 66) -eq 768 -and [BitConverter]::ToUInt16($xb, 68) -eq 220 -and [BitConverter]::ToUInt16($xb, 70) -eq 7972 -and $xb[7940] -le 2 -and $xb[7942] -le 1) {
      $l8050Mode = if ($xb[7942] -eq 1) { 'retain' } else { 'auto' }; $l8050Level = [int]$xb[7940]
      [Console]::Out.WriteLine('info|Epson L8050 driver Borderless setting: ' + $(if ($l8050Mode -eq 'retain') { 'Retain Size' } else { 'Auto Expand, ' + @('Min', 'Med', 'Std')[$l8050Level] }))
    } else { [Console]::Out.WriteLine('info|Epson L8050 driver settings have another layout than the one measured: Auto Expand, Std assumed') }
  } catch { [Console]::Out.WriteLine('info|Epson L8050 Borderless setting not read: ' + $_.Exception.Message) }
}
$pbSplitLog = { param([string]$s) [Console]::Out.WriteLine($s) }
# HiTi "6x4-Split (6x2 2 prints)" and similar dye-sub split papers: the driver's page is ONE 2x6 strip and it puts two pages on each
# 4x6 sheet, then cuts. A 4x6 picture that holds two strips (the DSLRBooth way) is sent as its left and right halves, one page each,
# instead of being shrunk into a single 2x6 page (it came out small in the middle of the sheet, cut through).
$pbPaper0 = $doc.DefaultPageSettings.PaperSize
if ($DyeSub -and -not $FitWidth -and $pbPaper0 -and $pbPaper0.Width -gt 0 -and $pbPaper0.Height -gt 0) {
  $pbPs = [Math]::Min($pbPaper0.Width, $pbPaper0.Height) / [Math]::Max($pbPaper0.Width, $pbPaper0.Height)
  if ($pbPs -ge 0.28 -and $pbPs -le 0.40) {
    $pbHalves = New-Object System.Collections.ArrayList
    $pbSplitAny = $false
    foreach ($pbF in $files) {
      $pbDone = $false
      try {
        $pbIm = [System.Drawing.Bitmap]::FromFile($pbF)
        try {
          $pbIs = [Math]::Min($pbIm.Width, $pbIm.Height) / [Math]::Max($pbIm.Width, $pbIm.Height)
          if ([Math]::Abs(($pbIs / 2) / $pbPs - 1) -le 0.08) {
            $pbOuts = New-Object System.Collections.ArrayList
            for ($pbH = 0; $pbH -lt 2; $pbH++) {
              if ($pbIm.Width -le $pbIm.Height) {
                $pbW = [int][Math]::Floor($pbIm.Width / 2)
                $pbRect = New-Object System.Drawing.Rectangle ($(if ($pbH -eq 0) { 0 } else { $pbIm.Width - $pbW })), 0, $pbW, $pbIm.Height
              } else {
                $pbHh = [int][Math]::Floor($pbIm.Height / 2)
                $pbRect = New-Object System.Drawing.Rectangle 0, ($(if ($pbH -eq 0) { 0 } else { $pbIm.Height - $pbHh })), $pbIm.Width, $pbHh
              }
              $pbBmp = $pbIm.Clone($pbRect, $pbIm.PixelFormat)
              $pbOut = $pbF + '.half' + ($pbH + 1) + '.png'
              try { $pbBmp.Save($pbOut, [System.Drawing.Imaging.ImageFormat]::Png) } finally { $pbBmp.Dispose() }
              [void]$pbOuts.Add($pbOut)
            }
            foreach ($pbO in $pbOuts) { [void]$pbHalves.Add($pbO) }
            $pbDone = $true; $pbSplitAny = $true
          }
        } finally { $pbIm.Dispose() }
      } catch { & $pbSplitLog ('info|4x6 not split into two 2x6 pages: ' + $_.Exception.Message) }
      if (-not $pbDone) { [void]$pbHalves.Add($pbF) }
    }
    if ($pbSplitAny) {
      $files = @($pbHalves)
      & $pbSplitLog ('info|split paper "' + $pbPaper0.PaperName + '" is one 2x6 strip a page: each 4x6 sheet sent as its two 2x6 halves (' + $files.Count + ' pages)')
    }
  }
}
$doc.DocumentName = 'photobooth4u'
$doc.PrintController = New-Object System.Drawing.Printing.StandardPrintController
$doc.OriginAtMargins = $false
$doc.DefaultPageSettings.Margins = New-Object System.Drawing.Printing.Margins(0,0,0,0)
$script:i = 0
$doc.add_PrintPage({
  param($sender, $e)
  $img = [System.Drawing.Image]::FromFile($files[$script:i])
  try {
    if ($FitWidth) {
      $pa = $e.PageSettings.PrintableArea
      $w = [single]$pa.Width; $h = [single]($w * $img.Height / $img.Width)
      if ($pa.Height -gt 0 -and $h -gt $pa.Height) { $h = [single]$pa.Height; $w = [single]($h * $img.Width / $img.Height) }
      $e.Graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
      $e.Graphics.DrawImage($img, [single](($pa.Width - $w) / 2), [single]0, $w, $h)
      $script:i++
      $e.HasMorePages = ($script:i -lt $files.Count)
      return
    }
    $page = $e.PageBounds
    $pageLandscape = $page.Width -gt $page.Height
    $imgLandscape = $img.Width -gt $img.Height
    if ($pageLandscape -ne $imgLandscape) { $img.RotateFlip([System.Drawing.RotateFlipType]::Rotate270FlipNone) }
    $e.Graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $e.Graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
    $e.Graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $e.Graphics.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
    $ia = New-Object System.Drawing.Imaging.ImageAttributes
    $ia.SetWrapMode([System.Drawing.Drawing2D.WrapMode]::TileFlipXY)
    $drawCrisp = {
      param([single]$dx, [single]$dy, [single]$dw, [single]$dh)
      $pts = [System.Drawing.PointF[]]@(
        [System.Drawing.PointF]::new($dx, $dy),
        [System.Drawing.PointF]::new($dx + $dw, $dy),
        [System.Drawing.PointF]::new($dx, $dy + $dh)
      )
      $srcRect = New-Object System.Drawing.RectangleF 0, 0, ([single]$img.Width), ([single]$img.Height)
      $e.Graphics.DrawImage($img, $pts, $srcRect, [System.Drawing.GraphicsUnit]::Pixel, $ia)
    }
    try {
    $hx = $e.PageSettings.HardMarginX; $hy = $e.PageSettings.HardMarginY
    # What the driver says it can print on this paper: the smaller of its printable area and the page's clip.
    # (.NET's PageSettings.PrintableArea stays in portrait even when the driver is set to Landscape.)
    $vis = $e.Graphics.VisibleClipBounds; $pa = $e.PageSettings.PrintableArea
    $paW = if (($pa.Width -gt $pa.Height) -ne $pageLandscape) { $pa.Height } else { $pa.Width }
    $paH = if (($pa.Width -gt $pa.Height) -ne $pageLandscape) { $pa.Width } else { $pa.Height }
    $clip = New-Object System.Drawing.RectangleF $vis.X, $vis.Y, ([Math]::Min($vis.Width, $paW)), ([Math]::Min($vis.Height, $paH))
    [Console]::Out.WriteLine(('info|sheet {0}x{1}, printable {2}x{3} at {4},{5}, hard margin {6},{7} (1/100 in)' -f $page.Width, $page.Height, $clip.Width, $clip.Height, $clip.X, $clip.Y, $hx, $hy))
    # The picture's true size on the sheet, when the booth's paper size is known. It is only given when none of the
    # driver's own papers matched: then the picture is printed at that size, never stretched to whatever paper the
    # printer happens to hold.
    $aw = 0; $ah = 0
    if ($ActualW -gt 0 -and $ActualH -gt 0) { if ($pageLandscape) { $aw = $ActualH; $ah = $ActualW } else { $aw = $ActualW; $ah = $ActualH } }
    # Dye-sub printers (HiTi, DNP, Citizen...) print full-bleed natively even when their Windows driver reports a
    # slightly inset PrintableArea (94-99% for cutter/bleed allowance); never shrink those into white borders.
    $fullBleed = ($clip.Width -ge $page.Width * 0.99 -and $clip.Height -ge $page.Height * 0.99) -or ($DyeSub -and $aw -le 0 -and $clip.Width -ge $page.Width * 0.92 -and $clip.Height -ge $page.Height * 0.92)
    if ($fullBleed) {
      # The driver says the whole sheet is printable (Borderless is on): the picture covers it edge to edge.
      # How far the driver enlarges it past the edge is its own setting (Epson: Borderless > Settings >
      # Expansion), so the app does not add a margin of its own: move that slider if a white line or a
      # trimmed edge shows.
      if ($edgeScale -lt 1) { [Console]::Out.WriteLine(('info|Epson L3210 borderless: picture drawn at {0}% so the driver''s enlargement does not trim the edges' -f [Math]::Round($edgeScale * 100, 1))) }
      $shortU = [Math]::Min($page.Width, $page.Height); $longU = [Math]::Max($page.Width, $page.Height)
      if ($l8050 -and $aw -le 0 -and [Math]::Abs($shortU - 400) -le 3 -and [Math]::Abs($longU - 600) -le 3 -and [Math]::Abs(($page.Width / $page.Height) / ($img.Width / $img.Height) - 1) -le 0.04) {
        # Epson L8050, 4x6 Borderless: the driver enlarges the page by $encl about a point $dyc below the middle of the sheet (along the
        # long side), so the picture is drawn $encl smaller, $dyc/$encl higher, and 0.5 mm bigger than the sheet on every side.
        $encl = 3032 / 2880
        $um = $shortU / 101.6                                  # page units (1/100 in) per mm, from the sheet itself
        $bl = 0.5 * $um; $dyc = (18 / 720 * 25.4) * $um
        # Auto Expand with the slider on Med or Min: the driver enlarges less (see WIN_EPSON_L8050_EXPANSION).
        if ($l8050Mode -eq 'auto' -and $l8050Level -eq 1) { $encl = 2956 / 2880; $dyc = (9 / 720 * 25.4) * $um }
        elseif ($l8050Mode -eq 'auto' -and $l8050Level -eq 0) { $encl = 2920 / 2880; $dyc = (5 / 720 * 25.4) * $um }
        # A page set to Landscape in the driver is turned by the driver, and which way is not known, so the 0.64 mm cannot be moved:
        # the bleed is 0.7 mm instead (no white either way, at most 1.3 mm trimmed on one side).
        if ($pageLandscape) { $bl = 0.7 * $um; $bw = [single](($page.Width + 2 * $bl) / $encl); $bh = [single](($page.Height + 2 * $bl) / $encl); $cx = $page.Width / 2; $cy = $page.Height / 2 }
        else { $bw = [single](($page.Width + 2 * $bl) / $encl); $bh = [single](($page.Height + 2 * $bl) / $encl); $cx = $page.Width / 2; $cy = $page.Height / 2 - $dyc / $encl }
        if ($l8050Mode -eq 'retain' -and -not $pageLandscape) {
          # Retain Size: no enlargement, and the page starts at the area's top-left corner (76 px left of and 22 px above the sheet at 720 dpi).
          # The picture covers the left and top edges (plus the bleed); the right and bottom strips are outside the page and stay white.
          $px = $shortU / 2880
          $rx0 = 76 * $px - $bl; $ry0 = 22 * $px - $bl
          [Console]::Out.WriteLine('warn|The Epson L8050 driver is set to Retain Size (Printing preferences > Borderless > Settings), so the right and bottom edge of the print keep a white strip of about 3 mm. Choose Auto Expand with the slider on Std there.')
          & $drawCrisp ([single](-$hx + $rx0)) ([single](-$hy + $ry0)) ([single]($page.Width - $rx0)) ([single]($page.Height - $ry0))
        } else {
        [Console]::Out.WriteLine(('info|Epson L8050 borderless 4x6: picture drawn at {0}% across and {1}% along so the driver''s enlargement does not trim the edges' -f [Math]::Round($bw / $page.Width * 100, 1), [Math]::Round($bh / $page.Height * 100, 1)))
        & $drawCrisp ([single](-$hx + $cx - $bw / 2)) ([single](-$hy + $cy - $bh / 2)) $bw $bh
        }
      } elseif ($DyeSub -and -not $Selphy -and $aw -le 0 -and $edgeScale -ge 1 -and $e.Graphics.DpiX -gt 0 -and $e.Graphics.DpiY -gt 0 -and [Math]::Abs($img.Width - $page.Width * $e.Graphics.DpiX / 100) -le 3 -and [Math]::Abs($img.Height - $page.Height * $e.Graphics.DpiY / 100) -le 3) {
        # A dye-sub page the booth drew at this sheet's own pixels (DNP, HiTi, Citizen...): one picture pixel on one printer dot,
        # no second resize (same as the print worker, winprint-worker.mjs).
        $kx = 100.0 / $e.Graphics.DpiX; $ky = 100.0 / $e.Graphics.DpiY
        $ox = [Math]::Round((-$hx + ($page.Width - $img.Width * $kx) / 2) / $kx) * $kx
        $oy = [Math]::Round((-$hy + ($page.Height - $img.Height * $ky) / 2) / $ky) * $ky
        $e.Graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::NearestNeighbor
        $e.Graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::Half
        $dst = New-Object System.Drawing.RectangleF ([single]$ox), ([single]$oy), ([single]($img.Width * $kx)), ([single]($img.Height * $ky))
        $src = New-Object System.Drawing.RectangleF 0, 0, ([single]$img.Width), ([single]$img.Height)
        $e.Graphics.DrawImage($img, $dst, $src, [System.Drawing.GraphicsUnit]::Pixel)
        [Console]::Out.WriteLine(('info|dye-sub page printed pixel for pixel ({0}x{1} at {2} dpi, no resize)' -f $img.Width, $img.Height, [Math]::Round($e.Graphics.DpiX)))
      } elseif ($aw -le 0 -and [Math]::Abs(($page.Width / $page.Height) / ($img.Width / $img.Height) - 1) -le 0.04) {
        $bw = [single]($page.Width * $edgeScale); $bh = [single]($page.Height * $edgeScale)
        & $drawCrisp ([single](-$hx + ($page.Width - $bw) / 2)) ([single](-$hy + ($page.Height - $bh) / 2)) $bw $bh
      } else {
        # A different shape or size from this sheet: never stretch it. Real size, centred (smaller only if it would not fit).
        if ($aw -gt 0) { $rs = [Math]::Min([Math]::Min($page.Width / $aw, $page.Height / $ah) * $edgeScale, 1.0); $w = [single]($aw * $rs); $h = [single]($ah * $rs) }
        else { $rs = [Math]::Min($page.Width / $img.Width, $page.Height / $img.Height) * $edgeScale; $w = [single]($img.Width * $rs); $h = [single]($img.Height * $rs) }
        & $drawCrisp ([single](-$hx + ($page.Width - $w) / 2)) ([single](-$hy + ($page.Height - $h) / 2)) $w $h
      }
    } else {
      # The driver keeps a margin it cannot print on. Fit the whole picture inside the part it says it can
      # print, so nothing is cut off at the edges.
      $s = [Math]::Min($clip.Width / $img.Width, $clip.Height / $img.Height)
      $sc = [Math]::Max($clip.Width / $img.Width, $clip.Height / $img.Height)
      if ($customApplied -and ($s / $sc) -ge 0.95) {
        # A renter's own size (the driver gives no Borderless on custom paper): the driver's own unprintable edge is
        # the only border left. Fill the whole printable area and trim the small excess (under 5%) evenly off the
        # two sides, instead of leaving extra white bars.
        $sw = [single]($clip.Width / $sc); $sh = [single]($clip.Height / $sc)
        $src = New-Object System.Drawing.RectangleF ([single](($img.Width - $sw) / 2)), ([single](($img.Height - $sh) / 2)), $sw, $sh
        $dst = New-Object System.Drawing.RectangleF $clip.X, $clip.Y, $clip.Width, $clip.Height
        $e.Graphics.DrawImage($img, $dst, $src, [System.Drawing.GraphicsUnit]::Pixel)
      } else {
        if ($aw -gt 0) { $rs = [Math]::Min([Math]::Min($clip.Width / $aw, $clip.Height / $ah), 1.0); $w = [single]($aw * $rs); $h = [single]($ah * $rs) }
        else { $w = [single]($img.Width * $s); $h = [single]($img.Height * $s) }
        & $drawCrisp ([single]($clip.X + ($clip.Width - $w) / 2)) ([single]($clip.Y + ($clip.Height - $h) / 2)) $w $h
      }
    }
    } finally { $ia.Dispose() }
  } finally { $img.Dispose() }
  $script:i++
  $e.HasMorePages = ($script:i -lt $files.Count)
})
$doc.Print()
'ok'
`;
async function printPages(printer, pageItems, fit, widthMm, heightMm, quality, custom, opts) {
  opts = opts || {};
  const twoUp = typeof opts.twoUp === 'boolean' ? opts.twoUp : undefined;
  const reqPaperName = typeof opts.paperName === 'string' ? opts.paperName.trim() : '';
  let reqMediaType = typeof opts.mediaType === 'string' ? opts.mediaType.trim() : '';
  // Hardcoded: an Epson L8050 on Windows with no paper type picked prints on Epson Photo Paper Glossy. Its Windows driver's own
  // default is Plain paper (and Standard quality), so photos came out soft and dull, and an iPad that prints through this laptop
  // never had a way to say otherwise. Picking a paper type in Print settings (Plain included) overrides it. If this driver does not
  // list that paper type the print goes out as before and no warning is shown.
  // 'driver' (Print settings > Paper / media type > Driver default) means the operator wants the driver's own paper type left alone.
  const keepDriverMedia = reqMediaType === 'driver';
  if (keepDriverMedia) reqMediaType = '';
  let defaultedMedia = false;
  if (!reqMediaType && !keepDriverMedia && process.platform === 'win32' && EPSON_L8050.test(printer)) { reqMediaType = L8050_WIN_GLOSSY; defaultedMedia = true; }
  const warnings = [];
  const items = pageItems.map((p) => (Buffer.isBuffer(p) ? { buf: p, ext: 'png' } : p));
  const dir = await mkdtemp(join(tmpdir(), 'pb4u-'));
  try {
    const files = [];
    for (let i = 0; i < items.length; i++) { const f = join(dir, 'page' + (i + 1) + '.' + (items[i].ext || 'png')); await writeFile(f, items[i].buf); files.push(f); }
    let r;
    const resolvePick = async () => {
      if (fit === 'width') return null;
      if (reqPaperName) {
        const info = await paperSizes(printer);
        if (reqPaperName.toLowerCase() === 'driver') {
          const foundDef = info.def && info.sizes.find((s) => s.key === info.def);
          if (foundDef) return { ...foundDef, keep: true, explicit: false, keepDriver: true };
          return { key: info.def || '', name: info.def || 'Driver default', borderless: false, keep: true, explicit: false, keepDriver: true };
        }
        const found = info.sizes.find((s) => s.key === reqPaperName || s.name === reqPaperName);
        if (found) return { ...found, keep: found.key === info.def && !reqPaperName, explicit: true };
        return { key: reqPaperName, name: reqPaperName, borderless: isBorderlessName(reqPaperName), explicit: true };
      }
      return pickPaper(printer, widthMm, heightMm, twoUp);
    };
    const pick = await resolvePick();
    if (pick) {
      log('Paper: ' + pick.name + (pick.keepDriver ? ' (keeping driver default)' : pick.explicit ? ' (selected by operator)' : pick.keep ? ' (the printer\'s default)' : ''));
      if (pick.overrodeSplitDefault) log('Paper: switched from split default "' + pick.splitDefaultName + '" to "' + pick.name + '" for a whole 4x6 template (if your 4x6 design has two strips to cut, use a 2x6 Strip template or pick "' + pick.splitDefaultName + '" / "Driver default" in Driver paper size / slot).');
    }
    // Any printer that can print borderless prints on its glossy photo paper type unless a paper type was picked (the Epson L8050 on Windows
    // is done above): the driver lists a Borderless mode (Windows), or the paper matched is a borderless one (Mac). A dye-sub printer, a
    // receipt roll and an AirPrint queue on a Mac (which chooses its own photo paper in airPrintQualityOptions) are left as they are. If the
    // driver lists no glossy photo paper that can be told apart, or refuses it, the print goes out as before and no warning is shown.
    if (!reqMediaType && !keepDriverMedia && fit !== 'width' && !DYE_SUB.test(printer)) {
      try {
        const caps = await printerCaps(printer);
        if ((caps.borderless === true || !!(pick && pick.borderless)) && (IS_WIN || !(await isAirPrintQueue(printer)))) {
          const g = pickGlossyMediaType(caps.mediaTypes);
          if (g) { reqMediaType = g; defaultedMedia = true; log('Paper type: ' + g + ' (glossy photo paper, the default for a printer that prints borderless)'); }
        }
      } catch { /* no default: the print goes out as before */ }
    }
    const isDyeSub = DYE_SUB.test(String(printer || ''));
    const isSelphy = IS_SELPHY.test(String(printer || ''));
    if (IS_WIN) {
      const docName = (typeof opts.docName === 'string' && opts.docName.trim()) ? opts.docName.trim().slice(0, 64) : 'photobooth4u';
      // A renter's own size with no matching paper in the driver: ask for it as a custom size (hundredths of an inch).
      const customW = (custom && !pick && fit !== 'width' && widthMm > 0 && heightMm > 0) ? Math.round(Math.min(widthMm, heightMm) / 25.4 * 100) : 0;
      const customH = (custom && !pick && fit !== 'width' && widthMm > 0 && heightMm > 0) ? Math.round(Math.max(widthMm, heightMm) / 25.4 * 100) : 0;
      if (customW && customH) log('Paper: no match in the driver, asking for a custom ' + customW + 'x' + customH + ' (1/100 in)');
      // The booth's real paper size, so a sheet that is not the same shape is printed true to size and never stretched.
      // Only when no paper of the driver matched at all (a matched paper, including a strip on a 2x wider cut sheet, keeps its own handling).
      const actualW = (!pick && fit !== 'width' && widthMm > 0 && heightMm > 0) ? Math.round(Math.min(widthMm, heightMm) / 25.4 * 100) : 0;
      const actualH = (!pick && fit !== 'width' && widthMm > 0 && heightMm > 0) ? Math.round(Math.max(widthMm, heightMm) / 25.4 * 100) : 0;
      const paperArg = (pick && (!pick.keep || pick.explicit)) ? pick.key : '';
      // Cutter dye-sub printers (DNP, HiTi, Citizen...) keep private DEVMODE intact; Canon SELPHY Windows IPP/WSD queues need psk:Borderless explicitly enabled.
      const borderlessArg = (!isDyeSub || isSelphy) && (opts.borderless !== false) && !!((pick && (pick.borderless || !pick.explicit)) || (customW && customH) || isSelphy);
      // DNP DS-RX1 Unidrv GPD (DSRX1.gpd): pass twoUp so CUTTERCONTROL (CUT_2INCH vs CUT_STANDARD) and PrintMargin (MarginOff)
      // switch cleanly per job on a single Windows queue without touching HiTi/Citizen drivers that don't expose them.
      const twoUpArg = (isDyeSub && !isSelphy && typeof twoUp === 'boolean' && !(pick && (isSplitPaper(pick) || pick.keepDriver)) && !(isDedicatedCutQueueName(printer) && twoUp === false)) ? (twoUp ? 1 : 0) : -1;
      const dyeSubBorderlessArg = !!(isDyeSub && !isSelphy && fit !== 'width' && opts.borderless !== false);
      const w = getWinPrintWorker();
      let usedWarm = false;
      if (w) {
        try {
          const wr = await w.print({
            printer,
            files,
            fitWidth: fit === 'width',
            paperName: paperArg,
            quality: quality || 'best',
            mediaType: reqMediaType || '',
            borderless: borderlessArg,
            dyeSub: isDyeSub,
            selphy: isSelphy,
            twoUp: twoUpArg,
            dyeSubBorderless: dyeSubBorderlessArg,
            customW,
            customH,
            actualW,
            actualH,
            epsonScale: WIN_EPSON_L3210_SCALE,
            docName
          });
          r = { code: 0, out: (wr.logs || []).join('\n'), err: '' };
          usedWarm = true;
        } catch (e) {
          if (!e || !e.workerTransport) throw e;
          log('Warm print worker fallback (using one-shot PowerShell): ' + (e.message || e));
        }
      }
      if (!usedWarm) {
        const ps1 = join(dir, 'print.ps1'), list = join(dir, 'pages.txt');
        await writeFile(ps1, '﻿' + WIN_PRINT_PS, 'utf8');
        await writeFile(list, files.join('\r\n'), 'utf8');
        const cust = (customW && customH) ? ['-CustomW', String(customW), '-CustomH', String(customH)] : [];
        const actual = (actualW && actualH) ? ['-ActualW', String(actualW), '-ActualH', String(actualH)] : [];
        r = await run('powershell.exe', [...PS, '-File', ps1, '-Printer', printer, '-ListFile', list, ...(quality ? ['-Quality', quality] : []), ...(reqMediaType ? ['-MediaType', reqMediaType] : []), ...(fit === 'width' ? ['-FitWidth'] : []), ...(isDyeSub ? ['-DyeSub'] : []), ...(isSelphy ? ['-Selphy'] : []), ...(twoUpArg >= 0 ? ['-TwoUp', String(twoUpArg)] : []), ...(dyeSubBorderlessArg ? ['-DyeSubBorderless'] : []), ...(paperArg ? ['-PaperName', paperArg] : []), ...(borderlessArg ? ['-Borderless'] : []), '-EpsonScale', String(WIN_EPSON_L3210_SCALE), '-DocName', docName, ...cust, ...actual], undefined, RUN_PRINT_TIMEOUT_MS);
      }
    } else {
      const scale = fit === 'width' ? 1 : await macBorderlessScale(printer, pick);
      const perSide = !!scale && typeof scale === 'object';
      const pct = (v) => Math.round(v * 1000) / 10 + '%';
      if (perSide || scale < 1) {
        let done = 0;
        for (let i = 0; i < files.length; i++) {
          try { const b = await shrinkPage(items[i].buf, scale); if (b && b.length) { await writeFile(files[i], b); done++; } } catch (e) { log('Borderless shrink failed: ' + (e && e.message || e)); }
        }
        if (done) log('Borderless: page sent at ' + (perSide ? pct(scale.x) + ' across and ' + pct(scale.y) + ' along the sheet (measured for this printer)' : pct(scale)) + ' so the printer\'s enlargement does not trim the edges');
      }
      const media = fit === 'width' && widthMm > 0 && heightMm > 0 ? ['-o', 'media=Custom.' + Math.round(widthMm) + 'x' + Math.round(heightMm) + 'mm']
        : pick && (!pick.keep || pick.explicit) ? ['-o', (pick.opt === 'media' ? 'media=' : 'PageSize=') + pick.key]
          : custom && !pick && widthMm > 0 && heightMm > 0 ? ['-o', 'media=Custom.' + Math.round(Math.min(widthMm, heightMm)) + 'x' + Math.round(Math.max(widthMm, heightMm)) + 'mm'] : [];
      const mopts = [];
      if (reqMediaType) {
        try {
          const caps = await printerCaps(printer);
          const mkey = caps.mediaKey || 'media-type';
          if (caps.mediaTypes && caps.mediaTypes.some((m) => m.value === reqMediaType)) {
            mopts.push('-o', mkey + '=' + reqMediaType);
            if (caps.epijMediaKey && caps.epijMediaKey !== mkey) mopts.push('-o', caps.epijMediaKey + '=' + reqMediaType);
            log('Media type: ' + mopts.filter((x) => x !== '-o').join(', '));
          }
        } catch { }
      }
      const cutOpts = await dyeSubCupsCutOptions(printer, twoUp, pick);
      const qopts = fit === 'width' ? [] : await airPrintQualityOptions(printer, quality, !!(reqMediaType || keepDriverMedia));
      const dqopts = (fit === 'width' || qopts.length) ? [] : await cupsDriverQualityOptions(printer, quality, reqMediaType);
      const orientOpts = fit === 'width' ? ['-o', 'orientation-requested=3'] : [];
      r = await run('lp', ['-d', printer, ...media, ...orientOpts, ...cutOpts, ...mopts, ...qopts, ...dqopts, '-o', 'fit-to-page', '-t', 'photobooth4u', ...files], undefined, RUN_PRINT_TIMEOUT_MS);
    }
    if (r.code !== 0) throw new Error((r.err || r.out || ('exit ' + r.code)).trim().slice(0, 300));
    for (const line of String(r.out || '').split(/\r?\n/)) {
      if (line.startsWith('info|')) log('Page: ' + line.slice(5));
      else if (line.startsWith('warn|')) { const w = line.slice(5).trim(); if (w && !(defaultedMedia && /did not accept paper type/i.test(w))) { warnings.push(w); log('Warn: ' + w); } }
    }
    let cupsJobId = '';
    if (!IS_WIN) {
      const mJob = /request id is\s+(\S+)/i.exec(String(r.out || ''));
      if (mJob) cupsJobId = mJob[1];
    }
    return { warnings, cupsJobId };
  } finally {
    setTimeout(() => rm(dir, { recursive: true, force: true }).catch(() => { }), 60000);
  }
}

// ---------- Real print completion tracking (Windows spooler / macOS CUPS / Direct IPP) ----------
const trackedPrintJobs = new Map();
let trackSeq = 0;
function makeTrackId() {
  trackSeq = (trackSeq + 1) % 1000000;
  return Date.now().toString(36) + '-' + trackSeq.toString(36);
}
function registerTrackedJob(info) {
  const now = Date.now();
  for (const [k, v] of trackedPrintJobs.entries()) {
    if (!v || now - (v.createdAt || 0) > 5 * 60 * 1000) trackedPrintJobs.delete(k);
  }
  const id = info.id || makeTrackId();
  trackedPrintJobs.set(id, { ...info, id, createdAt: now });
  return id;
}

/** Parses macOS / Linux CUPS lpstat output into a unified job-status object. */
export function parseCupsJobStatus(notCompletedOut, printerDetailOut, { cupsJobId = '', doubleCheck = false } = {}) {
  const lines = String(notCompletedOut || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const jobIds = lines.map((l) => l.split(/\s+/)[0]).filter(Boolean);
  const activeJobs = jobIds.length;
  const hasMatching = !!(cupsJobId && jobIds.some((id) => id === cupsJobId));
  const detail = String(printerDetailOut || '');
  const detailLow = detail.toLowerCase();
  const isNowPrinting = /now printing\b/i.test(detail);
  const isIdleLine = /\bis idle\b/i.test(detail);
  let fault = '';
  if (/media-jam|paper\s*jam/i.test(detailLow)) fault = 'Paper jam';
  else if (/media-empty|media-needed|out of paper/i.test(detailLow)) fault = 'Out of paper';
  else if (/cover-open|door-open|interlock-open|cover is open/i.test(detailLow)) fault = 'Printer cover open';
  else if (/output-area-full|output-tray/i.test(detailLow)) fault = 'Output tray full';
  else if (/marker-supply-empty|ink-empty|toner-empty/i.test(detailLow)) fault = 'Out of ink / ribbon';
  else if (/\bdisabled\b|\bpaused\b|not accepting/i.test(detailLow)) fault = 'Printer paused';
  else if (/\boffline\b|unplugged|not connected/i.test(detailLow)) fault = 'Printer offline';
  else if (doubleCheck && /waiting for printer to become available|unable to locate printer|communication error/i.test(detailLow)) fault = 'Waiting for printer — check connection';

  const jobStillInQueue = cupsJobId ? hasMatching : activeJobs > 0;
  let state = 'idle';
  let error = '';
  if (fault && (jobStillInQueue || activeJobs > 0 || !isIdleLine)) {
    state = 'error';
    error = fault;
  } else if (jobStillInQueue || isNowPrinting) {
    state = 'printing';
  }
  return {
    ok: true,
    supported: true,
    state,
    jobs: activeJobs,
    matchingJobs: hasMatching ? 1 : 0,
    hasMatching,
    printerBusy: isNowPrinting,
    spoolingOnly: !!(jobStillInQueue && !isNowPrinting),
    printerStatus: isNowPrinting ? 'Printing' : (isIdleLine ? 'Idle' : (fault ? 'Error' : '')),
    jobStatus: jobStillInQueue ? (isNowPrinting ? 'Printing' : 'Queued') : '',
    error
  };
}

async function getPrinterJobStatus(printer, { trackId = '', doubleCheck = false } = {}) {
  const tracked = trackId ? trackedPrintJobs.get(String(trackId)) : null;
  const targetPrinter = String(printer || (tracked && tracked.printer) || '').trim();
  if (tracked && tracked.kind === 'ipp') {
    try {
      const st = await checkIppJobStatus({
        ip: tracked.ip,
        port: tracked.port,
        path: tracked.path,
        jobId: tracked.jobId,
        transport: tracked.transport,
        doubleCheck: !!doubleCheck
      });
      return { ...st, elapsedMs: Date.now() - (tracked.createdAt || Date.now()) };
    } catch (e) {
      return { ok: true, supported: true, state: 'unknown', error: String(e && e.message || ''), elapsedMs: Date.now() - (tracked.createdAt || Date.now()) };
    }
  }
  if (!targetPrinter) return { ok: true, supported: false, state: 'unknown', error: '' };
  const dp = directTarget(targetPrinter);
  if (dp && dp.kind === 'hot-folder') return { ok: true, supported: false, state: 'unknown', kind: 'hot-folder', error: '' };
  if (dp && (dp.kind === 'usb-dnp' || dp.kind === 'usb-selphy' || dp.kind === 'usb-escpr')) {
    return { ok: true, supported: true, state: 'idle', jobs: 0, error: '' };
  }
  if (dp && dp.ip) {
    try {
      const st = await checkIppJobStatus({ ip: dp.ip, port: dp.port, path: dp.path, jobId: 0, transport: dp.transport, doubleCheck: !!doubleCheck });
      return { ...st, elapsedMs: tracked ? (Date.now() - (tracked.createdAt || Date.now())) : 0 };
    } catch {
      return { ok: true, supported: true, state: 'unknown', error: '' };
    }
  }
  if (IS_WIN) {
    const w = getWinPrintWorker();
    if (w) {
      try {
        const st = await w.jobStatus(targetPrinter, { docName: (tracked && tracked.docName) || '', doubleCheck: !!doubleCheck }, 7000);
        return { ok: true, ...st, elapsedMs: tracked ? (Date.now() - (tracked.createdAt || Date.now())) : 0 };
      } catch (e) {
        log('jobStatus query error on ' + targetPrinter + ': ' + (e && e.message || e));
      }
    }
    return { ok: true, supported: false, state: 'unknown', error: '' };
  }
  const [jobsRes, prRes] = await Promise.all([
    run('lpstat', ['-W', 'not-completed', '-o', targetPrinter], undefined, 4000),
    run('lpstat', ['-l', '-p', targetPrinter], undefined, 4000)
  ]);
  if (jobsRes.code !== 0 && prRes.code !== 0) {
    return { ok: true, supported: false, state: 'unknown', error: '' };
  }
  const parsed = parseCupsJobStatus(jobsRes.out, prRes.out, { cupsJobId: (tracked && tracked.cupsJobId) || '', doubleCheck: !!doubleCheck });
  return { ...parsed, elapsedMs: tracked ? (Date.now() - (tracked.createdAt || Date.now())) : 0 };
}

// ---------- camera (Windows) ----------
// On a Mac (and as a WinUSB fallback on Windows) the camera part runs inside the app (lib/camera-mac.mjs, libusb); loaded on demand.
let macCamP = null;
const macCam = () => (macCamP || (macCamP = import('./camera-mac.mjs')));
let winUsbOpen = false;
const camOk = () => (IS_MAC ? true : IS_WIN ? (!!WORKER_PS || true) : !!process.env.PB_CAMERA_WORKER);
// hangs: calls in a row the camera never answered; recover: the camera part was restarted, so the next open tells a Canon to leave remote mode first; resetAt: when it was stopped last.
const cam = { proc: null, sock: null, server: null, starting: null, buf: Buffer.alloc(0), wait: null, seq: 0, queue: Promise.resolve(), open: null, hangs: 0, recover: false, resetAt: 0 };
function camReset(why) {
  if (why) log('Camera part stopped: ' + why);
  cam.resetAt = Date.now();
  try { cam.proc && cam.proc.kill(); } catch { /* gone */ }
  try { cam.sock && cam.sock.destroy(); } catch { /* gone */ }
  try { cam.server && cam.server.close(); } catch { /* gone */ }
  if (cam.wait) { const w = cam.wait; cam.wait = null; w.reject(new Error('The camera part stopped. Try again.')); }
  cam.proc = null; cam.sock = null; cam.server = null; cam.buf = Buffer.alloc(0); cam.open = null;
}
function camParse() {
  for (; ;) {
    const nl = cam.buf.indexOf(10);
    if (nl < 0) return;
    const head = cam.buf.subarray(0, nl).toString('utf8').trim().split(' ');
    const len = Number(head[3]) || 0;
    if (cam.buf.length < nl + 1 + len) return;
    const body = Buffer.from(cam.buf.subarray(nl + 1, nl + 1 + len));
    cam.buf = cam.buf.subarray(nl + 1 + len);
    const w = cam.wait;
    if (w && head[0] === w.id) {
      cam.wait = null;
      if (head[1] === 'OK' && (w.cmd === 'frame' || w.cmd === 'capture')) cam.hangs = 0;   // real work got through, not just a reconnect
      w.resolve({ status: head[1], kind: head[2], body, flags: head.slice(4) });
    }
  }
}
async function camStart() {
  if (cam.sock) return;
  if (cam.starting) return cam.starting;
  cam.starting = (async () => {
    // Give the USB connection a moment to settle after the camera part was stopped.
    const settle = 1500 - (Date.now() - cam.resetAt);
    if (settle > 0) await new Promise((r) => setTimeout(r, settle));
    let onConn;
    const connected = new Promise((res) => { onConn = res; });
    const server = net.createServer((sock) => {
      if (cam.sock) { sock.end(); return; }
      cam.sock = sock;
      sock.on('data', (chunk) => { if (sock !== cam.sock) return; cam.buf = Buffer.concat([cam.buf, chunk]); camParse(); });
      sock.on('close', () => { if (sock === cam.sock) camReset('connection closed'); });
      sock.on('error', (e) => { if (sock === cam.sock) camReset(String(e && e.message || e)); });
      onConn();
    });
    cam.server = server;
    const port = await new Promise((res, rej) => { server.once('error', rej); server.listen(0, '127.0.0.1', () => res(server.address().port)); });
    let cmd, args;
    if (process.env.PB_CAMERA_WORKER) {
      const parts = process.env.PB_CAMERA_WORKER.split(' ');
      cmd = parts[0]; args = [...parts.slice(1), String(port)];
    } else {
      const dir = join(tmpdir(), 'photobooth4u-app');
      await mkdir(dir, { recursive: true });
      const ps1 = join(dir, 'camera-worker-' + HELPER_VERSION + '.ps1');
      await writeFile(ps1, psFileText(WORKER_PS), 'utf8');
      cmd = 'powershell.exe'; args = [...PS, '-File', ps1, '-Port', String(port)];
    }
    const proc = spawn(cmd, args, { windowsHide: true });
    cam.proc = proc;
    let early = '';
    const show = (d) => String(d).split(/\r?\n/).map((s) => s.trim()).filter(Boolean).forEach((s) => { early += s + '\n'; if (/^\[camera\]/.test(s)) log(s.replace(/^\[camera\]\s*/, 'Camera: ')); });
    proc.stdout.on('data', show);
    proc.stderr.on('data', show);
    const exited = new Promise((res) => proc.on('close', (code) => res(code)));
    proc.on('close', () => { if (cam.proc === proc) camReset(); });
    proc.on('error', (e) => { early += String(e && e.message || e); });
    const timeout = new Promise((res) => setTimeout(() => res('timeout'), 60000));
    const r = await Promise.race([connected.then(() => 'ok'), exited.then((c) => 'exit ' + c), timeout]);
    if (r !== 'ok') {
      camReset();
      const msg = (early.split('\n').filter(Boolean).pop() || r).replace(/^\[camera\]\s*/, '');
      throw new Error('The camera part could not start (' + msg.slice(0, 200) + ').');
    }
  })().finally(() => { cam.starting = null; });
  return cam.starting;
}
// A GoPro (Open GoPro over USB or its Wi-Fi, lib/cam-gopro.mjs) answers the same commands as the DSLR camera part. A DSLR / mirrorless
// camera is used when one is plugged in; the GoPro when that is the camera found. Windows can list a GoPro as a picture-transfer
// device (MTP), so a device named like a GoPro never counts as a DSLR here.
const isGoproDev = (d) => /gopro|\bhero\s?\d/i.test(String((d && d.name) || '') + ' ' + String((d && d.maker) || ''));
const goproJson = (r) => { try { return r && r.status === 'OK' ? JSON.parse(r.body.toString('utf8')) : null; } catch { return null; } };
const dslrPresent = (j) => !!(j && (j.open || (j.devices || []).some((d) => d.camera && !isGoproDev(d))));
const WIN_LIBUSB = () => IS_WIN && !IS_MAC && !process.env.PB_CAMERA_WORKER;
const WIN_USB_MAKERS = new Map([[0x04a9, 'Canon'], [0x04b0, 'Nikon'], [0x054c, 'Sony'], [0x04da, 'Panasonic']]);
let winUsbLastScanAt = 0;
let winUsbLastResult = null;
const WIN_USB_BG_TTL_MS = 15000;
async function winUsbList({ force = false } = {}) {
  if (!WIN_LIBUSB()) return null;
  // Inside Electron, scan USB PTP devices inside an isolated utilityProcess so synchronous
  // libusb_get_device_list() calls on slow/suspended Windows USB hubs can never block the main UI thread.
  if (canScanUsbOffProcess()) {
    const now = Date.now();
    if (!force && winUsbLastScanAt && now - winUsbLastScanAt < WIN_USB_BG_TTL_MS) return winUsbLastResult;
    winUsbLastScanAt = now;
    try {
      const scan = await scanUsbOffProcess({ platform: 'win32', readDescriptors: false, force, logger: log });
      if (!scan.unavailable) {
        if (!scan.ok) { winUsbLastResult = null; return null; }
        const devices = (scan.ptp || []).map((e) => (WIN_USB_MAKERS.has(e.vendor)
          ? { name: WIN_USB_MAKERS.get(e.vendor) + ' camera', maker: WIN_USB_MAKERS.get(e.vendor), camera: true }
          : { name: 'USB camera ' + Number(e.vendor || 0).toString(16) + ':' + Number(e.product || 0).toString(16), maker: '', camera: false }));
        winUsbLastResult = { devices, open: false, name: '' };
        return winUsbLastResult;
      }
    } catch { return null; }
  }
  try {
    const r = await (await macCam()).call('list', '');
    return goproJson(r);
  } catch { return null; }
}
async function camDispatch(cmd, arg, timeoutMs) {
  if (cmd === 'diag') return camRaw(cmd, arg, timeoutMs);
  if (gopro.isOpen()) {
    if (cmd === 'open' && /\brecover\b/.test(arg || '')) await gopro.reset();   // the booth lost the picture: connect again from scratch
    else return gopro.call(cmd, arg);
  }
  if (winUsbOpen) {
    if (cmd === 'close') { const r = await camCallMac('close', '', timeoutMs); winUsbOpen = false; return r; }
    const r = await camCallMac(cmd, arg, timeoutMs);
    if (r.status === 'GONE') winUsbOpen = false;
    else if (cmd === 'list') { const j = goproJson(r); if (j && !j.open) winUsbOpen = false; }
    if (cmd !== 'open' || r.status === 'OK') return r;
    winUsbOpen = false;
  }
  if (cmd === 'list') {
    let r = null;
    let rawErr = null;
    if (WORKER_PS || !WIN_LIBUSB()) {
      try { r = await camRaw(cmd, arg, timeoutMs); } catch (e) { rawErr = e; }   // the DSLR part failed: a GoPro or WinUSB DSLR may still be there
    }
    const j = goproJson(r);
    if (dslrPresent(j)) return r;
    const u = await winUsbList();
    if (dslrPresent(u)) return { status: 'OK', kind: 'J', body: Buffer.from(JSON.stringify(u), 'utf8'), flags: [] };
    const g = await gopro.detect().catch(() => null);
    if (!g) { if (r) return r; if (rawErr) throw rawErr; return { status: 'OK', kind: 'J', body: Buffer.from('{"devices":[],"open":false,"name":""}', 'utf8'), flags: [] }; }
    const out = j || { devices: [] };
    out.devices = (out.devices || []).filter((d) => !isGoproDev(d)).concat([{ name: g.name, maker: 'GoPro', camera: true, gopro: true }]);
    return { status: 'OK', kind: 'J', body: Buffer.from(JSON.stringify(out), 'utf8'), flags: [] };
  }
  if (cmd === 'open') {
    const g = await gopro.detect().catch(() => null);
    if (g) {
      let present = false;
      try { present = dslrPresent(goproJson(await camRaw('list', '', 20000))); } catch { /* check WinUSB next */ }
      if (!present) {
        const u = await winUsbList({ force: true });
        present = dslrPresent(u);
      }
      if (!present) return gopro.call('open', arg);
    }
    if (!WORKER_PS && WIN_LIBUSB()) {
      const ur = await camCallMac('open', arg, timeoutMs);
      if (ur.status === 'OK') winUsbOpen = true;
      return ur;
    }
    const r = await camRaw('open', arg, timeoutMs);
    if (r.status === 'OK' || !WIN_LIBUSB()) return r;
    const u = await winUsbList({ force: true });
    if (!dslrPresent(u)) return r;
    const ur = await camCallMac('open', arg, timeoutMs);
    if (ur.status === 'OK') {
      winUsbOpen = true;
      log('Camera opened over direct USB (libusb/WinUSB fallback).');
      return ur;
    }
    const wpdErr = camError(r);
    const usbErr = camError(ur);
    if (wpdErr.code === 'NOCAMERA') return ur;
    if (/WinUSB|built-in camera driver/i.test(usbErr.error)) {
      const msg = wpdErr.code + ' ' + wpdErr.error + ' (If Windows\' built-in driver keeps refusing remote control, you can switch the camera to WinUSB once with Zadig and reconnect.)';
      return { status: r.status, kind: 'N', body: Buffer.from(msg, 'utf8'), flags: [] };
    }
    return r;
  }
  return camRaw(cmd, arg, timeoutMs);
}
let camListPending = null;
function camCall(cmd, arg, timeoutMs) {
  if (cmd === 'list' && !arg && camListPending) return camListPending;
  const job = cam.queue.then(() => camDispatch(cmd, arg, timeoutMs));
  cam.queue = job.catch(() => { });
  if (cmd === 'list' && !arg) {
    camListPending = job;
    job.finally(() => { if (camListPending === job) camListPending = null; });
  }
  return job;
}
// The DSLR camera part: the in-app code on a Mac, the PowerShell worker on Windows.
async function camRaw(cmd, arg, timeoutMs) {
  {
    if (IS_MAC) return camCallMac(cmd, arg, timeoutMs);
    await camStart();
    const id = String(++cam.seq);
    const reply = new Promise((resolve, reject) => { cam.wait = { id, cmd, resolve, reject }; });
    cam.sock.write(id + ' ' + cmd + (arg ? ' ' + arg : '') + '\n');
    let timer;
    const to = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), timeoutMs || 15000); });
    try { return await Promise.race([reply, to]); }
    catch (e) {
      if (e && e.message === 'timeout') {
        camReset('no answer to ' + cmd);
        cam.hangs++; cam.recover = true;
        throw new Error(cam.hangs >= 2
          ? 'The camera stopped answering again. Switch the camera off and on, check its USB cable, then try again.'
          : 'The camera didn’t answer. Check it is on and its USB cable is plugged in.');
      }
      throw e;
    } finally { clearTimeout(timer); }
  }
}
// Mac: the same call, answered by the in-app Canon code instead of a separate worker program.
async function camCallMac(cmd, arg, timeoutMs) {
  const m = await macCam();
  let timer;
  const to = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), timeoutMs || 15000); });
  try {
    const r = await Promise.race([m.call(cmd, arg), to]);
    if (r.status === 'OK' && (cmd === 'frame' || cmd === 'capture')) cam.hangs = 0;
    return r;
  }
  catch (e) {
    if (e && e.message === 'timeout') {
      log('Camera part stopped: no answer to ' + cmd);
      m.reset().catch(() => { });
      cam.hangs++; cam.recover = true;
      throw new Error(cam.hangs >= 2
        ? 'The camera stopped answering again. Switch the camera off and on, check its USB cable, then try again.'
        : 'The camera didn’t answer. Check it is on and its USB cable is plugged in.');
    }
    throw e;
  } finally { clearTimeout(timer); }
}
function camError(r) {
  const text = r.body.toString('utf8');
  const m = /^([A-Z]+) (.*)$/s.exec(text);
  return { code: r.status === 'GONE' ? 'GONE' : (m ? m[1] : 'ERROR'), error: m ? m[2] : text };
}

// ---------- requests from the booth ----------
const json = (obj, status) => new Response(JSON.stringify(obj), { status: status || 200, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const printQueues = new Map();
// How many prints each printer still has to do: prints this helper accepted but has not handed over yet, plus the jobs in the
// computer's print queue (Windows spooler / CUPS). Shown on the booth's printer chip ("Printing 3…") so the attendant sees a
// backlog building (Canon G570 client, 2026-12-06: 20 prints behind before anyone noticed), and used by "Share the work" to send
// the next print to the printer with the shortest queue. Cached 2.5 s; a slow spooler answer never holds a print up.
const helperPending = new Map();
const queueCache = new Map();
const queueInflight = new Map();   // one status question per printer at a time, so polls never pile up behind a busy print worker
function pendingAdd(name, d) {
  const n = Math.max(0, (helperPending.get(name) || 0) + d);
  if (n) helperPending.set(name, n); else helperPending.delete(name);
  queueCache.delete(name);
}
async function printerWaiting(name, { timeoutMs = 3000, now = Date.now } = {}) {
  const c = queueCache.get(name);
  if (c && now() - c.at < 2500) return c.val;
  let st = null;
  let ask = queueInflight.get(name);
  if (!ask) {
    ask = Promise.resolve().then(() => getPrinterJobStatus(name)).catch(() => null).finally(() => queueInflight.delete(name));
    queueInflight.set(name, ask);
  }
  let timer = null;
  try { st = await Promise.race([ask, new Promise((r) => { timer = setTimeout(() => r(null), timeoutMs); })]); } catch { st = null; } finally { clearTimeout(timer); }
  const pending = helperPending.get(name) || 0;
  if (!st && c) return { ...c.val, pending, waiting: pending + c.val.jobs, stale: true };   // no answer in time: last count
  const known = !!(st && st.supported !== false);
  const jobs = known ? Math.max(0, Number(st.jobs) || 0) : 0;
  const val = {
    name,
    pending,
    jobs,
    waiting: pending + jobs,
    known: known || pending > 0,
    state: st ? String(st.state || 'unknown') : 'unknown',
    error: st ? String(st.error || '') : ''
  };
  if (st) queueCache.set(name, { at: now(), val });
  return val;
}
function getPrintQueue(name) {
  if (!printQueues.has(name)) printQueues.set(name, Promise.resolve());
  return printQueues.get(name);
}

// path is what follows /helper (e.g. "/status", "/camera/open").
export async function handleHelper(req, path, search) {
  const method = req.method;
  if (method === 'GET' && path === '/status') {
    const refresh = search.get('refresh') === '1';
    if (refresh) { PAPER_CACHE.clear(); CAPS_CACHE.clear(); }
    return json({
      ok: true, app: 'photobooth4u-print-helper', builtIn: true, version: HELPER_VERSION, printerDiag: true, printers: await printers(refresh),
      camera: { supported: camOk(), open: !!cam.open, name: cam.open ? cam.open.name : '' }
    });
  }
  if (method === 'GET' && path === '/printer/caps') {
    const name = String(search.get('printer') || '').trim();
    if (!name || !(await printers(false)).includes(name)) return json({ ok: false, error: 'No printer called "' + name + '"' }, 404);
    const dt = directTarget(name);
    if (dt) {
      if (dt.kind === 'usb-selphy' || dt.kind === 'hot-folder') return json({ ok: true, known: false, mediaTypes: [], mediaLabels: {}, mediaDefault: '', autoMedia: '' });
      if (dt.kind === 'usb-dnp') {
        return json({
          ok: true,
          known: true,
          mediaTypes: ['glossy', 'matte'],
          mediaLabels: { glossy: 'Glossy finish', matte: 'Matte finish' },
          mediaDefault: 'glossy',
          autoMedia: ''
        });
      }
      if (dt.kind === 'usb-escpr') {
        return json({
          ok: true,
          known: true,
          mediaTypes: ['photo', 'photopg', 'photosg', 'matte', 'plain'],
          mediaLabels: {
            photo: 'Photo Paper Glossy',
            photopg: 'Epson Premium Glossy',
            photosg: 'Epson Semi-Gloss',
            matte: 'Epson Matte',
            plain: 'Plain paper'
          },
          mediaDefault: 'photo',
          autoMedia: 'photo'
        });
      }
      const cached = CAPS_CACHE.get(name);
      if (cached && Date.now() - cached.at < 120000) return json({ ok: true, ...cached.caps });
      const caps = await ippCaps(dt.ip, dt.port, dt.path, 3500, dt.transport).catch(() => null);
      const list = (caps && Array.isArray(caps.mediaTypes) ? caps.mediaTypes : []).filter(Boolean);
      const mediaLabels = {};
      for (const kw of list) mediaLabels[kw] = labelMediaType(kw);
      const autoMedia = ((caps && caps.borderlessCap) || EPSON_L8050.test((caps && caps.model) || '')) && !/selphy/i.test((caps && caps.model) || '') && list.includes('photographic-glossy') ? 'photographic-glossy' : '';
      const out = { known: list.length > 0, mediaTypes: list, mediaLabels, mediaDefault: '', autoMedia };
      CAPS_CACHE.set(name, { at: Date.now(), caps: out });
      return json({ ok: true, ...out });
    }
    const raw = await printerCaps(name);
    const items = Array.isArray(raw && raw.mediaTypes) ? raw.mediaTypes : [];
    const mediaLabels = {};
    let mediaDefault = '';
    const mediaTypes = [];
    for (const it of items) {
      if (!it || !it.value) continue;
      mediaTypes.push(it.value);
      mediaLabels[it.value] = it.label || it.value;
      if (it.selected && !mediaDefault) mediaDefault = it.value;
    }
    // autoMedia: the paper type a print uses when none is picked (the glossy photo paper of a printer that prints borderless); the Print settings show it.
    const autoMedia = (raw && raw.borderless === true && !DYE_SUB.test(name)) ? pickGlossyMediaType(items) : '';
    return json({ ok: true, known: mediaTypes.length > 0, mediaTypes, mediaLabels, mediaDefault, autoMedia, ...(raw && raw.mediaKey ? { mediaKey: raw.mediaKey } : {}) });
  }
  if (method === 'GET' && path === '/printer/usb-probe') {
    try { return json({ ok: true, platform: platform(), printers: await usbProbeReport() }); }
    catch (e) { return json({ ok: false, error: String(e && e.message || e) }, 500); }
  }
  if (method === 'GET' && path === '/printer/dnp-status') {
    const name = String(search.get('printer') || '').trim();
    if (!name || !(await printers(false)).includes(name)) return json({ ok: false, error: 'No printer called "' + name + '"' }, 404);
    const dt = directTarget(name);
    if (!dt || dt.kind !== 'usb-dnp') return json({ ok: false, error: 'Live DNP USB status is only available on direct-USB DNP printers.' }, 400);
    try { return json(await usbDnpStatus(dt.entry, dnpPrintOpts)); }
    catch (e) { return json({ ok: false, error: String(e && e.message || e) }, 500); }
  }
  if (method === 'GET' && path === '/printer/queue') {
    const names = [...new Set(search.getAll('p').map((x) => String(x || '').trim()).filter(Boolean))].slice(0, 6);
    const printers = await Promise.all(names.map((n) => printerWaiting(n).catch(() => ({ name: n, pending: 0, jobs: 0, waiting: 0, known: false, state: 'unknown', error: '' }))));
    return json({ ok: true, printers });
  }
  if (method === 'GET' && path === '/printer/job-status') {
    const name = String(search.get('printer') || '').trim();
    const trackId = String(search.get('trackId') || '').trim();
    const doubleCheck = search.get('doubleCheck') === '1' || search.get('doubleCheck') === 'true';
    try { return json(await getPrinterJobStatus(name, { trackId, doubleCheck })); }
    catch (e) { return json({ ok: true, supported: false, state: 'unknown', error: String(e && e.message || '') }); }
  }
  if (path === '/printer/hotfolder' && method === 'GET') {
    return json({ ok: true, folders: hotFolderStore.list(), detected: detectDnpHotFolders(), canPick: typeof pickHotFolderDir === 'function' });
  }
  if (path === '/printer/hotfolder' && method === 'POST') {
    let body;
    try { body = await req.json(); } catch { return json({ ok: false, error: 'Bad request' }, 400); }
    const res = hotFolderStore.add(body || {});
    if (!res.ok) return json(res, 400);
    log('Hot Folder added: ' + res.printer + ' -> ' + res.entry.dir);
    return json({ ...res, folders: hotFolderStore.list() });
  }
  if (path === '/printer/hotfolder/remove' && method === 'POST') {
    let body;
    try { body = await req.json(); } catch { return json({ ok: false, error: 'Bad request' }, 400); }
    const res = hotFolderStore.remove((body && (body.printer || body.name)) || '');
    return json({ ...res, folders: hotFolderStore.list() });
  }
  if (path === '/printer/hotfolder/pick' && method === 'POST') {
    if (typeof pickHotFolderDir !== 'function') return json({ ok: false, error: 'Folder picker is only available in the Laptop App. Type the folder path directly instead.' }, 501);
    try {
      const dir = await pickHotFolderDir();
      return json({ ok: true, dir: dir || '' });
    } catch (e) { return json({ ok: false, error: String(e && e.message || e) }, 500); }
  }
  if (path === '/printer/configure' && method === 'POST') {
    let body;
    try { body = await req.json(); } catch { return json({ ok: false, error: 'Bad request' }, 400); }
    const name = String(body.printer || '').trim();
    if (!name || !(await printers(false)).includes(name)) return json({ ok: false, error: 'No printer selected' }, 404);
    const dtCfg = directTarget(name);
    if (dtCfg) {
      if (dtCfg.kind === 'hot-folder') {
        const openCmd = IS_WIN ? launchDetached('explorer.exe', [dtCfg.entry.dir]) : launchDetached('open', [dtCfg.entry.dir]);
        await openCmd.catch(() => { });
        return json({ ok: true, message: 'Opened Hot Folder: ' + dtCfg.entry.dir + '. Make sure DNP Hot Folder Print is running and watching this folder.' });
      }
      if (dtCfg.kind === 'usb-dnp') {
        return json({ ok: true, message: 'This DNP printer is used straight over USB (no driver). Pick Glossy or Matte under Paper Type right here — 2×6 strips are cut automatically.' });
      }
      if (dtCfg.kind === 'usb-escpr') {
        return json({ ok: true, message: 'This Epson printer is used straight over USB with no driver needed. Choose your paper size (e.g. 4×6) and Paper Type right here in Print settings, then print a test.' });
      }
      const msg = /selphy/i.test(name)
        ? 'This printer is used straight from the app, with no driver, so there are no system settings to change. Choose Postcard 100×148 mm paper in the app and load the matching paper and ink cassette.'
        : 'This printer is used straight from the app with no driver needed. Choose paper size, Paper Type (pick Glossy Photo Paper for borderless photo prints) and Print Quality right here in Print settings.';
      return json({ ok: true, message: msg });
    }
    if (platform() === 'darwin') {
      // macOS has no per-printer preferences window like Windows: hand the driver's own options (paper, media type, quality...) to the app to show.
      try { const options = await cupsPrinterOptions(name); if (options.length) return json({ ok: true, options }); } catch { /* fall back to System Settings */ }
    }
    return json(await openPrinterSettings(name));
  }
  if (path === '/printer/bluetooth' && method === 'POST') return json(await openBluetoothSettings());
  if (path === '/printer/discover' && method === 'GET') {
    const extra = String(search.get('ip') || '').split(',').map((s) => s.trim()).filter((s) => /^\d{1,3}(\.\d{1,3}){3}$/.test(s));
    try { return json(await discoverPrinters(extra)); }
    catch (e) { return json({ ok: false, error: String(e && e.message || e) }, 500); }
  }
  if (path === '/printer/diag/info' && method === 'GET') {
    try { return json({ ok: true, ...diagNetworkInfo({ appVersion: HELPER_VERSION }) }); }
    catch (e) { return json({ ok: false, error: String(e && e.message || e) }, 500); }
  }
  if (path === '/printer/diag/probe' && method === 'POST') {
    let body;
    try { body = await req.json(); } catch { return json({ ok: false, error: 'Bad request' }, 400); }
    try {
      const res = await ippDiagProbe({ ip: body.ip, port: body.port || 631, rawPort: body.rawPort || 9100, cases: body.cases || null, appVersion: HELPER_VERSION });
      return json(res);
    } catch (e) { return json({ ok: false, error: String(e && e.message || e) }, 500); }
  }
  if (path === '/printer/diag/print' && method === 'POST') {
    let body;
    try { body = await req.json(); } catch { return json({ ok: false, error: 'Bad request' }, 400); }
    try { return json(await ippDiagPrint(body)); }
    catch (e) { return json({ ok: false, error: String(e && e.message || e) }, 500); }
  }
  if (path === '/printer/add' && method === 'POST') {
    let body;
    try { body = await req.json(); } catch { return json({ ok: false, error: 'Bad request' }, 400); }
    try {
      if (body.direct === true) return json(await addDirectPrinter({ ip: String(body.ip || ''), port: body.port, path: String(body.path || ''), name: String(body.name || '') }));
      return json(await addNetworkPrinter({ ip: String(body.ip || ''), port: body.port, path: String(body.path || ''), name: String(body.name || '') }));
    }
    catch (e) { return json({ ok: false, error: String(e && e.message || e) }, 500); }
  }
  if (path === '/printer/options' && method === 'GET') {
    const name = String(search.get('printer') || '').trim();
    if (!name || !(await printers(false)).includes(name)) return json({ ok: false, error: 'No printer selected' }, 404);
    if (directTarget(name)) return json({ ok: true, options: [] });
    if (IS_WIN) return json({ ok: true, platformDialog: true, options: [] });
    try { return json({ ok: true, options: await cupsPrinterOptions(name) }); }
    catch (e) { return json({ ok: false, error: String(e && e.message || e) }, 500); }
  }
  if (path === '/printer/options' && method === 'POST') {
    let body;
    try { body = await req.json(); } catch { return json({ ok: false, error: 'Bad request' }, 400); }
    const name = String(body.printer || '').trim();
    if (!name || !(await printers(false)).includes(name)) return json({ ok: false, error: 'No printer selected' }, 404);
    if (directTarget(name)) return json({ ok: true });
    if (IS_WIN) return json(await openPrinterSettings(name));
    const selected = body.options && typeof body.options === 'object' ? { ...body.options } : {};
    try {
      const available = await cupsPrinterOptions(name), args = ['-p', name];
      // Epson macOS drivers expose both MediaType and EPIJ_Medi with identical codes; keep them in sync unless both were sent explicitly.
      if (selected.MediaType !== undefined && selected.EPIJ_Medi === undefined) selected.EPIJ_Medi = selected.MediaType;
      else if (selected.EPIJ_Medi !== undefined && selected.MediaType === undefined) selected.MediaType = selected.EPIJ_Medi;
      for (const [key, value] of Object.entries(selected)) {
        const option = available.find((x) => x.key === key);
        if (!option || !option.choices.some((x) => x.value === value)) continue;
        args.push('-o', key + '=' + value);
      }
      if (args.length > 2) {
        const r = await run('lpoptions', args);
        if (r.code !== 0) throw new Error((r.err || r.out || 'Could not save printer options').trim());
        PAPER_CACHE.delete(name);
        CAPS_CACHE.delete(name);
      }
      return json({ ok: true });
    } catch (e) { return json({ ok: false, error: String(e && e.message || e) }, 500); }
  }
  if (path.startsWith('/camera')) {
    if (!camOk()) return json({ ok: false, code: 'UNSUPPORTED', error: 'On a Mac the booth connects to the camera by itself.' }, 501);
    const send = (r, okFn) => {
      if (r.status === 'OK') return okFn();
      const e = camError(r);
      if (e.code === 'GONE' || e.code === 'NOCAMERA') cam.open = null;
      return json({ ok: false, code: e.code, error: e.error }, e.code === 'GONE' ? 410 : e.code === 'NOCAMERA' ? 404 : 409);
    };
    const classic = search.get('classic') === '1' ? 'classic' : '';   // booth setting "Classic Nikon behaviour": the camera part keeps its old JPEG / autofocus behaviour
    const jpeg = (body) => new Response(body, { status: 200, headers: { 'content-type': 'image/jpeg', 'cache-control': 'no-store' } });
    try {
      if (method === 'GET' && path === '/camera/diag' && IS_MAC) { const r = await camCall('diag', '', 8000); return send(r, () => json({ ok: true, ...JSON.parse(r.body.toString('utf8')) })); }
      if (method === 'GET' && path === '/camera') { const r = await camCall('list', '', 20000); return send(r, () => json({ ok: true, ...JSON.parse(r.body.toString('utf8')) })); }
      if (method === 'GET' && path === '/camera/info') { const r = await camCall('info', '', 8000); return send(r, () => json({ ok: true, ...JSON.parse(r.body.toString('utf8')) })); }
      if (method === 'POST' && path === '/camera/open') {
        if (search.get('fresh') === '1') cam.recover = true;   // the booth lost the picture: start a clean camera session
        // saveToCard=1 -> SD card backup forced on; saveToCard=auto -> the camera program keeps the card copy only where it costs no speed
        // saveToCard=0 -> the operator chose Off: the computer alone, also for a Canon 1500D / 2000D (which otherwise stays on its card)
        const saveCardQ = search.get('saveToCard');
        const saveCard = saveCardQ === '1' ? 'saveToCard' : saveCardQ === 'auto' ? 'cardAuto' : saveCardQ === '0' ? 'cardOff' : '';
        const r = await camCall('open', [cam.recover ? 'recover' : '', classic, saveCard].filter(Boolean).join(' '), 60000);
        cam.recover = false;
        return send(r, () => { cam.open = JSON.parse(r.body.toString('utf8')); log('Camera connected: ' + cam.open.name); return json({ ok: true, ...cam.open }); });
      }
      if (method === 'POST' && path === '/camera/af') { const afArg = [classic, search.get('pre') === '1' ? 'pre' : ''].filter(Boolean).join(' '); const r = await camCall('af', afArg, 15000); return send(r, () => json({ ok: true })); }
      if (method === 'POST' && path === '/camera/live') { const on = search.get('on') !== '0'; const r = await camCall('live', on ? 'on' : 'off', 20000); return send(r, () => json({ ok: true })); }
      if (method === 'GET' && path === '/camera/frame') { const r = await camCall('frame', '', 10000); return send(r, () => (r.kind === 'B' ? jpeg(r.body) : new Response(null, { status: 204 }))); }
      if (method === 'POST' && path === '/camera/capture') {
        const t0 = Date.now(); const r = await camCall('capture', classic, 45000);
        return send(r, () => {
          const miss = Array.isArray(r.flags) && r.flags.includes('focus-miss');   // a Nikon photo taken without a focus lock
          log('Photo taken (' + Math.round(r.body.length / 1024) + ' KB, ' + (Date.now() - t0) + ' ms)' + (miss ? ', NOT focused' : ''));
          const res = jpeg(r.body);
          if (miss) { res.headers.set('x-pb-focus', 'miss'); res.headers.set('access-control-expose-headers', 'x-pb-focus'); }
          return res;
        });
      }
      // The camera's own shutter button (the booth's "No countdown" choice): ?start=1 = begin waiting (older photos are forgotten),
      // ?stop=1 = done, neither = the next photo taken with the button on the camera, or 204. Canon and Nikon; others answer supported:false.
      if (method === 'POST' && path === '/camera/pressed') {
        const r = await camCall('pressed', search.get('start') === '1' ? 'start' : search.get('stop') === '1' ? 'stop' : '', 30000);
        return send(r, () => {
          if (r.kind === 'J') return json({ ok: true, ...JSON.parse(r.body.toString('utf8')) });
          if (r.kind !== 'B') return new Response(null, { status: 204 });
          log('Photo from the camera\'s own button (' + Math.round(r.body.length / 1024) + ' KB)');
          return jpeg(r.body);
        });
      }
      if (method === 'GET' && path === '/camera/battery') { const r = await camCall('battery', '', 10000); return send(r, () => json({ ok: true, ...JSON.parse(r.body.toString('utf8')) })); }
      if (method === 'GET' && path === '/camera/movie/status') { return json(readMovieProgress()); }
      // The booth's Camera check & 360 Video settings: read/set shutter, aperture, ISO & white balance (Nikon & Canon EOS; other cameras answer supported:false).
      // Only finite numbers ever reach the camera program: each value goes through Number().
      if (method === 'GET' && path === '/camera/props') { const r = await camCall('props', '', 10000); return send(r, () => json({ ok: true, ...JSON.parse(r.body.toString('utf8')) })); }
      if (method === 'POST' && path === '/camera/setprops') {
        const q = ['shutter', 'f', 'iso', 'wb'].map((k) => {
          const raw = search.get(k);
          if (raw === null || raw === '') return '';
          const v = Number(raw);
          return Number.isFinite(v) && (k === 'wb' ? (v >= 0 && v < 100000) : (v > 0 && v < 100000)) ? k + '=' + v : '';
        }).filter(Boolean).join('&');
        const r = await camCall('setprops', q, 20000);
        return send(r, () => json({ ok: true, ...JSON.parse(r.body.toString('utf8')) }));
      }
      // Live view brightness (Canon): ?iso=3200 = the ISO wanted while live view runs (0 = off), ?release=1 = put the photo's own ISO back now
      // (just before a photo). Other cameras answer supported:false. Only whole numbers in range ever reach the camera program.
      if (method === 'POST' && path === '/camera/liveassist') {
        const parts = [];
        const isoRaw = search.get('iso');
        if (isoRaw !== null && isoRaw !== '') { const v = Number(isoRaw); if (Number.isFinite(v) && v >= 0 && v <= 12800) parts.push('iso=' + Math.round(v)); }
        if (search.get('release') === '1') parts.push('release');
        const r = await camCall('liveassist', parts.join('&'), 15000);
        return send(r, () => json({ ok: true, ...JSON.parse(r.body.toString('utf8')) }));
      }
      if (method === 'POST' && path === '/camera/movie/start') {
        const isGuestbook = search.get('dest') === 'guestbook';
        const outDir = isGuestbook
          ? join(tmpdir(), 'pb4u-vg-movie')
          : (typeof getSpinInboxDir === 'function' ? String(getSpinInboxDir() || '') : '');
        if (!outDir) return json({ ok: false, code: 'NOFOLDER', error: 'Spin inbox folder is not configured yet.' }, 409);
        try { mkdirSync(outDir, { recursive: true }); } catch { /* ignore */ }
        movieState.active = true; movieState.state = 'recording'; movieState.startedAt = Date.now();
        movieState.outDir = outDir; movieState.error = ''; movieState.brand = (cam.open && cam.open.brand) || '';
        const r = await camCall('moviestart', '', 25000);
        if (r.status !== 'OK') { movieState.active = false; movieState.state = 'idle'; movieState.startedAt = 0; }
        return send(r, () => {
          const info = JSON.parse(r.body.toString('utf8'));
          movieState.brand = info.brand || movieState.brand;
          return json({ ok: true, ...info, startedAt: movieState.startedAt });
        });
      }
      if (method === 'POST' && path === '/camera/movie/stop') {
        const isGuestbook = search.get('dest') === 'guestbook';
        const outDir = movieState.outDir || (isGuestbook ? join(tmpdir(), 'pb4u-vg-movie') : (typeof getSpinInboxDir === 'function' ? String(getSpinInboxDir() || '') : ''));
        if (!outDir) { movieState.active = false; movieState.state = 'idle'; return json({ ok: false, code: 'NOFOLDER', error: 'Spin inbox folder is not configured yet.' }, 409); }
        try { mkdirSync(outDir, { recursive: true }); } catch { /* ignore */ }
        movieState.state = 'downloading'; movieState.outDir = outDir;
        try {
          const r = await camCall('moviestop', outDir, 180000);
          return send(r, () => json({ ok: true, ...JSON.parse(r.body.toString('utf8')) }));
        } finally {
          movieState.active = false; movieState.state = 'idle'; movieState.startedAt = 0;
        }
      }
      if (method === 'POST' && path === '/camera/close') { movieState.active = false; movieState.state = 'idle'; movieState.startedAt = 0; movieState.error = ''; const r = await camCall('close', '', 10000); cam.open = null; return send(r, () => json({ ok: true })); }
    } catch (e) {
      cam.open = null;
      return json({ ok: false, code: 'HELPER', error: String(e && e.message || e) }, 503);
    }
    return json({ ok: false, error: 'Not found' }, 404);
  }
  if (method === 'GET' && path === '/paper') {
    const name = String(search.get('printer') || '').trim();
    if (!name || !(await printers(false)).includes(name)) return json({ ok: false, error: 'No printer called "' + name + '"' }, 404);
    const twoUpQ = search.get('twoUp');
    const twoUp = twoUpQ === '1' ? true : twoUpQ === '0' ? false : undefined;
    const dtPaper = directTarget(name);
    if (dtPaper) {
      if (dtPaper.kind === 'hot-folder') {
        return json({
          ok: true,
          known: true,
          match: { name: 'Hot Folder (' + dtPaper.entry.dir + ')', borderless: true, isDefault: true },
          def: dtPaper.entry.dir,
          sizes: [],
          paperList: []
        });
      }
      if (dtPaper.kind === 'usb-dnp') {
        const w = Number(search.get('w')) || 0, h = Number(search.get('h')) || 0;
        const sheet = w > 0 && h > 0 ? dnpSheetFor(w, h) : null;
        const paperList = DNP_SHEETS.map((s) => ({ key: s.key, name: s.name, w: s.wMm, h: s.hMm, borderless: true }));
        return json({
          ok: true,
          known: true,
          match: sheet ? { name: sheet.name + (twoUp ? ' · 2×6 auto-cut' : '') + ' (sent straight over USB)', borderless: true, isDefault: false } : null,
          def: '',
          sizes: paperList.map((s) => s.name),
          paperList
        });
      }
      if (dtPaper.kind === 'usb-selphy') {
        const w = Number(search.get('w')) || 0, h = Number(search.get('h')) || 0;
        const spec = w > 0 && h > 0 ? selphySpecFor(w, h) : null;
        const paperList = SELPHY_SPECS.map((s) => ({ key: s.key, name: s.name, w: s.wMm, h: s.hMm, borderless: true }));
        return json({
          ok: true,
          known: true,
          match: spec ? { name: spec.name + ' (sent straight over USB)', borderless: true, isDefault: false } : null,
          def: '',
          sizes: paperList.map((s) => s.name),
          paperList
        });
      }
      if (dtPaper.kind === 'usb-escpr') {
        const w = Number(search.get('w')) || 0, h = Number(search.get('h')) || 0;
        const ep = w > 0 && h > 0 ? epsonBorderlessPaper(w, h) : null;
        const paperList = EPSON_BORDERLESS_PAPERS.map((s) => ({ key: s.key, name: s.name, w: s.wMm, h: s.hMm, borderless: true }));
        return json({
          ok: true,
          known: true,
          match: ep
            ? { name: ep.name + ' (sent straight over USB · borderless)', borderless: true, isDefault: false }
            : (w > 0 && h > 0 ? { name: `${Math.round(Math.min(w, h))}×${Math.round(Math.max(w, h))} mm (sent straight over USB)`, borderless: false, isDefault: false } : null),
          def: '',
          sizes: paperList.map((s) => s.name),
          paperList
        });
      }
      // A printer used straight over IPP (Wi-Fi or IPP-over-USB) names its own papers: say which one this booth size will go on.
      const caps = await ippCaps(dtPaper.ip, dtPaper.port, dtPaper.path, 3000, dtPaper.transport);
      if (!caps) return json({ ok: true, known: false });
      const media = pickMediaName(caps, Number(search.get('w')) || 0, Number(search.get('h')) || 0);
      const paperList = caps.mediaSupported.slice(0, 80).map((s) => {
        const dims = mediaSizeMm(s);
        return dims ? { key: s, name: s, w: Math.round(dims[0] * 10) / 10, h: Math.round(dims[1] * 10) / 10, borderless: true } : null;
      }).filter(Boolean);
      return json({ ok: true, known: true, match: media ? { name: media + (dtPaper.kind === 'usb' ? ' (sent straight over USB)' : ' (sent straight to the printer)'), borderless: true, isDefault: false } : null, def: '', sizes: caps.mediaSupported.slice(0, 40), paperList });
    }
    const info = await paperSizes(name), pick = await pickPaper(name, Number(search.get('w')) || 0, Number(search.get('h')) || 0, twoUp);
    const def = info.def && info.sizes.find((x) => x.key === info.def);
    // exactSheet: a dye-sub page the booth draws at the driver's own sheet size (its paperList w x h at 300 dpi) is printed pixel for
    // pixel by the Windows print worker, with no second resize (booth dyeSubSheetPx). Older apps leave it out and the booth draws as before.
    const exactSheet = IS_WIN && DYE_SUB.test(name) && !IS_SELPHY.test(name);
    return json({ ok: true, known: info.sizes.length > 0, match: pick ? { name: pick.name, borderless: !!pick.borderless, isDefault: !!pick.keep, ...(pick.overrodeSplitDefault ? { overrodeSplitDefault: true, splitDefaultName: pick.splitDefaultName || '' } : {}) } : null, def: def ? def.name : (info.def || ''), sizes: info.sizes.slice(0, 40).map((x) => x.name), paperList: info.sizes.slice(0, 80).map((x) => ({ key: x.key, name: x.name, w: Math.round(x.w * 10) / 10, h: Math.round(x.h * 10) / 10, borderless: !!x.borderless })), ...(exactSheet ? { exactSheet: true } : {}) });
  }
  if (method === 'POST' && path === '/print') {
    let body;
    try { body = await req.json(); } catch { return json({ ok: false, error: 'Bad request' }, 400); }
    const name = String(body.printer || '').trim();
    const pages = Array.isArray(body.pages) ? body.pages : [];
    if (!name) return json({ ok: false, error: 'No printer chosen' }, 400);
    if (!pages.length || pages.length > 20) return json({ ok: false, error: 'No pages' }, 400);
    let list = await printers(false);
    if (!list.includes(name)) list = await printers(true);
    if (!list.includes(name)) return json({ ok: false, error: 'No printer called "' + name + '"' }, 404);
    const buffers = [];
    for (const p of pages) {
      const m = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/=]+)$/.exec(String(p));
      if (!m) return json({ ok: false, error: 'Pages must be PNG or JPEG images' }, 400);
      buffers.push({ buf: Buffer.from(m[2], 'base64'), ext: m[1] === 'jpeg' ? 'jpg' : 'png' });
    }
    const fit = body.fit === 'width' ? 'width' : '';
    const prev = getPrintQueue(name);
    const quality = ['draft', 'normal', 'best'].includes(body.quality) ? body.quality : '';
    const opts = {
      twoUp: typeof body.twoUp === 'boolean' ? body.twoUp : undefined,
      paperName: typeof body.paperName === 'string' ? body.paperName.slice(0, 120) : '',
      mediaType: typeof body.mediaType === 'string' ? body.mediaType.slice(0, 120) : '',
      borderless: typeof body.borderless === 'boolean' ? body.borderless : undefined
    };
    const dp = directTarget(name);
    const warnings = [];
    let mediaRemaining = null;
    let trackId = '';
    let printCompleted = false;
    let trackable = false;
    const job = dp && dp.kind === 'hot-folder'
      ? prev.then(async () => {
        const res = await dropToHotFolder(dp.entry, buffers, { toJpeg });
        log('Hot Folder drop on ' + name + ': ' + res.files.join(', '));
      })
      : dp && dp.kind === 'usb-dnp'
        ? prev.then(async () => {
          if (!buildDnpJob) throw new Error('Could not prepare the photo for the DNP USB printer.');
          const wMm = Number(body.widthMm) || 101.6, hMm = Number(body.heightMm) || 152.4;
          const matte = /matte/i.test(opts.mediaType || '');
          const built = buffers.map((it) => buildDnpJob(it.buf, {
            widthMm: wMm,
            heightMm: hMm,
            paperName: opts.paperName,
            copies: 1,
            matte,
            stripCut: opts.twoUp === true
          }));
          const res = await usbDnpPrint(dp.entry, built.map((b) => b.data), dnpPrintOpts);
          if (res && typeof res.mediaRemaining === 'number') mediaRemaining = res.mediaRemaining;
          printCompleted = true;
          log('Direct USB DNP print on ' + name + ': ' + built[0].sheet.name + (built[0].cut ? ' (2×6 cut)' : '') + (matte ? ', matte' : ', glossy') + ' (' + built.length + ' page' + (built.length === 1 ? '' : 's') + (mediaRemaining !== null ? ', ~' + mediaRemaining + ' left' : '') + ')');
        })
        : dp && dp.kind === 'usb-selphy'
          ? prev.then(async () => {
            if (!buildSelphyJob) throw new Error('Could not prepare the photo for the Canon SELPHY printer.');
            const wMm = Number(body.widthMm) || 100, hMm = Number(body.heightMm) || 148;
            const built = buffers.map((it) => buildSelphyJob(it.buf, wMm, hMm, opts.paperName));
            await usbSelphyPrint(dp.entry, built.map((b) => b.data), { log, ...selphyPrintOpts });
            printCompleted = true;
            log('Direct USB SELPHY print on ' + name + ': ' + built[0].spec.name + ' (' + built.length + ' page' + (built.length === 1 ? '' : 's') + ')');
          })
          : dp && dp.kind === 'usb-escpr'
            ? prev.then(async () => {
              if (!buildEscprJob) throw new Error('Could not prepare the photo for the Epson USB printer.');
              const wMm = Number(body.widthMm) || 101.6, hMm = Number(body.heightMm) || 152.4;
              const isL8050 = isEpsonL8050Name(name + ' ' + ((dp.entry && dp.entry.name) || ''));
              const built = buffers.map((it) => buildEscprJob(it.buf, {
                widthMm: wMm,
                heightMm: hMm,
                borderless: opts.borderless !== false,
                mediaType: opts.mediaType,
                quality,
                isL8050
              }));
              await usbEscprPrint(dp.entry, built.map((b) => b.data), escprPrintOpts);
              printCompleted = true;
              log('Direct USB Epson ESC/P-R print on ' + name + ': ' + (built[0].geo.paper ? built[0].geo.paper.name : `${Math.round(wMm)}×${Math.round(hMm)} mm`) + (built[0].geo.useBleed ? ' (borderless)' : '') + ' (' + built.length + ' page' + (built.length === 1 ? '' : 's') + ')');
            })
            : dp
            ? prev.then(async () => {
              // No driver: each page goes straight over IPP (Wi-Fi or IPP-over-USB) as JPEG or PWG Raster.
              let lastIppRes = null;
              const reqWMm = Number(body.widthMm) || 0, reqHMm = Number(body.heightMm) || 0;
              for (let bi = 0; bi < buffers.length; bi++) {
                const it = buffers[bi];
                const jpeg = it.ext === 'jpg' ? it.buf : null;
                if (!jpeg && !toJpeg && !rasterize) throw new Error('Could not prepare the photo for the printer.');
                const r = await ippPrintDirect({
                  ip: dp.ip, port: dp.port, path: dp.path, transport: dp.transport,
                  jpeg, toJpeg, selphyBleedJpeg, image: it.buf, widthMm: reqWMm, heightMm: reqHMm,
                  rasterize, quality, mediaType: opts.mediaType, paperName: opts.paperName,
                  borderless: typeof body.borderless === 'boolean' ? body.borderless : undefined,
                  ...(ippWaitOpts.busyWaitMs !== undefined ? { busyWaitMs: ippWaitOpts.busyWaitMs } : {}),
                  ...(ippWaitOpts.maxBusyRetries !== undefined ? { maxBusyRetries: ippWaitOpts.maxBusyRetries } : {})
                });
                lastIppRes = r;
                log((dp.kind === 'usb' ? 'Direct USB print on ' : 'Direct print on ') + name + ': paper ' + r.media + (r.format === 'image/pwg-raster' ? ', PWG raster ' + r.dpi + ' dpi' + (r.mediaType ? ', ' + r.mediaType : '') : ', scaling ' + (r.scaling || 'printer default')));
                if (bi < buffers.length - 1 && /selphy|\bcp[\s_-]?(?:820|910|1000|1200|1300|1500)\b/i.test(name + ' ' + (r.model || ''))) {
                  await waitIppIdle({ ip: dp.ip, port: dp.port, path: r.path || dp.path, jobId: r.jobId, transport: dp.transport, ...ippWaitOpts });
                }
              }
              trackId = registerTrackedJob({
                kind: 'ipp',
                printer: name,
                ip: dp.ip,
                port: dp.port,
                path: (lastIppRes && lastIppRes.path) || dp.path,
                jobId: (lastIppRes && lastIppRes.jobId) || 0,
                transport: dp.transport
              });
              trackable = true;
            })
            : prev.then(async () => {
              const wMm = Number(body.widthMm) || 0, hMm = Number(body.heightMm) || 0;
              const nextId = makeTrackId();
              const docName = 'photobooth4u-' + nextId;
              const pageOpts = { ...opts, docName };
              // A Canon SELPHY CP1500 can stop halfway, print only yellow or freeze the Windows print service when several photos reach it
              // in one print job, so on a SELPHY each page goes as its own job, one after the other.
              let lastCupsJobId = '';
              if (buffers.length > 1 && /selphy|\bcp[\s_-]?(?:820|910|1000|1200|1300|1500)\b|canon.*\bCP\s?\d{3,4}\b/i.test(name)) {
                for (const it of buffers) {
                  const res = await printPages(name, [it], fit, wMm, hMm, quality, body.custom === true, pageOpts);
                  if (res && res.warnings) warnings.push(...res.warnings);
                  if (res && res.cupsJobId) lastCupsJobId = res.cupsJobId;
                }
              } else {
                const res = await printPages(name, buffers, fit, wMm, hMm, quality, body.custom === true, pageOpts);
                if (res && res.warnings) warnings.push(...res.warnings);
                if (res && res.cupsJobId) lastCupsJobId = res.cupsJobId;
              }
              trackId = registerTrackedJob({
                id: nextId,
                kind: IS_WIN ? 'win' : 'cups',
                printer: name,
                docName,
                cupsJobId: lastCupsJobId
              });
              trackable = true;
            });
    printQueues.set(name, job.catch(() => { }));
    pendingAdd(name, 1);
    job.then(() => pendingAdd(name, -1), () => pendingAdd(name, -1));
    try {
      await job;
      log('Printed ' + buffers.length + ' page(s) on ' + name);
      return json({
        ok: true,
        printCompleted,
        trackable,
        ...(trackId ? { trackId } : {}),
        ...(warnings.length ? { warnings: Array.from(new Set(warnings)) } : {}),
        ...(mediaRemaining !== null ? { mediaRemaining } : {})
      });
    }
    catch (e) { log('Print failed on ' + name + ': ' + (e && e.message || e)); return json({ ok: false, error: String(e && e.message || e) }, 500); }
  }
  return json({ ok: false, error: 'Not found' }, 404);
}
export function stopHelper() {
  clearWarmTimers();
  try { stopUsbEnum(); } catch { /* ignore */ }
  try { setWinUsbPrintBridge(null); } catch { /* ignore */ }
  try { cam.proc && cam.proc.kill(); } catch { /* gone */ }
  try { if (winPrintWorker) { winPrintWorker.stop(); winPrintWorker = null; } } catch { /* ignore */ }
  gopro.reset().catch(() => { });
  if (macCamP) macCamP.then((m) => m.reset()).catch(() => { });
}
export const _helperTest = { pickPaper, sizeFromName, formatCapsLabel, pickGlossyMediaType, decodePpdString, parsePpdChoiceLabels, parseCupsOptionsOutput, pickCupsDriverQualityOptions, pickDyeSubCupsCutOption, isAirPrintFromInfo, MAC_EPSON_L8050_CHOICE_LABELS, isSplitPaperName, isDoubleSheetPaperName, isDedicatedCutQueueName, DYE_SUB, IS_SELPHY, refreshUsbDirect, installedAs, codeMatchesQueueName, directTarget, usbDirect, hotFolderStore, PAPER_CACHE, CAPS_CACHE, parseCupsJobStatus, getPrinterJobStatus, trackedPrintJobs, registerTrackedJob, printerWaiting, pendingAdd, helperPending, queueCache };
