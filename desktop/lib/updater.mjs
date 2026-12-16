// Keeps the app up to date.
// photobooth4u.netlify.app/api/updates says which version is out (it only changes
// after the release's installers are on GitHub). The installer always comes from
// this repo's GitHub release for that version, over HTTPS, never from anywhere else.
// Two taps, both on purpose, on Windows and Mac:
//   1. "Download"        (nothing is downloaded until the renter taps it)
//   2. Windows: "Restart now / Install now" runs the installer. Later = nothing happens, the installer
//               stays downloaded until the renter taps it (Setup → App updates).
//      Mac:     "Open installer" opens the .dmg in Downloads, and the renter drags the app into Applications.
// Nothing happens while offline. An update is NEVER downloaded or installed by itself: not on a timer,
// not when the app is closed, and a failed download is not retried on its own. The app never restarts by itself.
import { app, net, shell } from 'electron';
import { createWriteStream, existsSync, mkdirSync, renameSync, statSync, unlinkSync, readdirSync, openSync, readSync, closeSync } from 'node:fs';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const REPO = 'heresmetrying26/photobooth-for-rent';
const IS_WIN = process.platform === 'win32';
const IS_WIN_STORE = IS_WIN && !!process.windowsStore;
const IS_MAC = process.platform === 'darwin';
let cfg = { server: '', version: '', log: () => {}, notify: () => {}, beforeInstall: null };
let st = { latest: '', tag: '', notes: '', date: '', state: 'idle', progress: 0, error: '', file: '' };
let launched = false, timer = null;
let lastCheck = { at: 0, offline: false, why: '', code: '' };   // Setup → App updates: when the server last answered, or why it didn't

// Why the update server couldn't be reached, in plain words for Setup → App updates. `code` keeps the raw error for support.
export function explainCheckError(err, status) {
  if (status) return { why: 'The update server answered with an error (' + status + '). Try again in a few minutes.', code: 'HTTP ' + status };
  const code = String((err && (err.code || err.message)) || err || '').slice(0, 200);
  const c = code.toUpperCase();
  let why;
  if (/CERT_DATE_INVALID|CERT_VALIDITY_TOO_LONG/.test(c)) why = 'This computer’s date or time looks wrong, so the secure connection was refused. Turn on “Set time automatically” and try again.';
  else if (/CERT|SSL|TLS|ERR_BAD_SSL/.test(c)) why = 'The secure connection was refused. A VPN, firewall or antivirus may be checking web traffic, or the system needs updating. Also check the date and time.';
  else if (/INTERNET_DISCONNECTED|NETWORK_CHANGED|ADDRESS_UNREACHABLE|NETWORK_ACCESS_DENIED/.test(c)) why = 'This computer isn’t connected to the internet.';
  else if (/NAME_NOT_RESOLVED|NAME_RESOLUTION|DNS/.test(c)) why = 'The website’s name couldn’t be looked up. The network or a DNS / ad-blocking setting is blocking it.';
  else if (/PROXY|TUNNEL/.test(c)) why = 'A proxy or VPN setting is blocking the connection. Turn the VPN or proxy off and try again.';
  else if (/BLOCKED|ACCESS_DENIED|CONNECTION_REFUSED|CONNECTION_RESET|CONNECTION_CLOSED|EMPTY_RESPONSE/.test(c)) why = 'Something on this computer or network blocked the connection (a firewall, VPN or antivirus app).';
  else if (/TIMED_OUT|TIMEOUT/.test(c)) why = 'The connection took too long. The internet may be very slow or blocked.';
  else if (/JSON|UNEXPECTED TOKEN|SYNTAXERROR/.test(c)) why = 'The network sent back a different page (a Wi-Fi sign-in page or a filter). Open a website in the browser first.';
  else why = 'The connection failed.';
  return { why, code };
}

const parse = (v) => String(v || '').split('.').map((n) => Number(n) || 0);
export function newer(a, b) { const x = parse(a), y = parse(b); for (let i = 0; i < 3; i++) { if (x[i] !== y[i]) return x[i] > y[i]; } return false; }
function assetName(v) {
  if (IS_WIN) return 'photobooth4u-' + v + '-windows-x64.exe';
  return 'photobooth4u-' + v + '-mac-' + (process.arch === 'arm64' ? 'arm64' : 'x64') + '.dmg';
}
export function assetUrl(v, tag) {
  const safeTag = /^desktop-(?:win-)?v\d+\.\d+\.\d+$/.test(String(tag || '')) ? tag : 'desktop-v' + v;
  return 'https://github.com/' + REPO + '/releases/download/' + safeTag + '/' + assetName(v);
}
function updDir() { const d = IS_MAC ? app.getPath('downloads') : join(app.getPath('userData'), 'updates'); try { mkdirSync(d, { recursive: true }); } catch { /* exists */ } return d; }
function tell() { try { cfg.notify(info()); } catch { /* window gone */ } }

export function info() {
  return { latest: st.latest, date: st.date, state: st.state, progress: st.progress, error: st.error, os: IS_WIN ? 'win' : IS_MAC ? 'mac' : 'other', current: cfg.version, checked: lastCheck.at, offline: lastCheck.offline, offlineWhy: lastCheck.offline ? lastCheck.why : '', offlineCode: lastCheck.offline ? lastCheck.code : '', storeManaged: IS_WIN_STORE };
}

// A finished download really is an installer (Windows: an .exe; Mac: a disk image).
function looksOk(f) {
  try {
    const size = statSync(f).size;
    if (size < 5e6) return false;
    const fd = openSync(f, 'r');
    try {
      const b = Buffer.alloc(512);
      if (IS_WIN) { readSync(fd, b, 0, 2, 0); return b.toString('latin1', 0, 2) === 'MZ'; }
      readSync(fd, b, 0, 512, size - 512); return b.toString('latin1', 0, 4) === 'koly';
    } finally { closeSync(fd); }
  } catch { return false; }
}

export function initUpdater({ server, version, log, notify, beforeInstall }) {
  cfg = { server, version, log: log || (() => {}), notify: notify || (() => {}), beforeInstall: typeof beforeInstall === 'function' ? beforeInstall : null };
  // Microsoft Store manages updates for MSIX/AppX builds (Policy 10.2.5 prohibits external self-updaters).
  if (IS_WIN_STORE) return;
  // Installers of this version or older, left from earlier updates (a newer one is kept: it's reused).
  if (IS_WIN) {
    try {
      for (const f of readdirSync(updDir())) {
        const m = /^photobooth4u-(\d+\.\d+\.\d+)-/.exec(f);
        if (f.endsWith('.part') || !m || !newer(m[1], version)) { try { unlinkSync(join(updDir(), f)); } catch { /* in use */ } }
      }
    } catch { /* none */ }
  }
  setTimeout(() => check().catch(() => {}), 20000);
  // Every few minutes: a new version is offered shortly after its installers are on GitHub (one small request each time).
  timer = setInterval(() => check().catch(() => {}), 5 * 60000);
}

export async function check() {
  if (IS_WIN_STORE || (!IS_WIN && !IS_MAC)) return info();
  let v = '', date = '';
  try {
    const r = await net.fetch(cfg.server + '/api/updates', { cache: 'no-store' });
    if (!r.ok) { const e = new Error('HTTP ' + r.status); e.status = r.status; throw e; }
    const j = await r.json();
    const appInfo = IS_WIN ? (j && (j.windowsApp || j.app)) : (j && j.app);
    v = String(appInfo && appInfo.version || ''); date = String(appInfo && appInfo.date || '');
    var tag = String(appInfo && appInfo.tag || 'desktop-v' + v);
    if (!/^desktop-(?:win-)?v\d+\.\d+\.\d+$/.test(tag)) tag = 'desktop-v' + v;
    lastCheck = { at: Date.now(), offline: false, why: '', code: '' };
  } catch (err) {   // offline, or something in the way: keep the real reason for Setup and the log
    const { why, code } = explainCheckError(err, err && err.status);
    if (!lastCheck.offline || lastCheck.code !== code) cfg.log('Update check failed: ' + code + ' (' + cfg.server + '/api/updates)');
    lastCheck = { at: lastCheck.at, offline: true, why, code };
    return info();
  }
  if (!/^\d+\.\d+\.\d+$/.test(v) || !newer(v, cfg.version)) return info();
  if (st.latest !== v || st.tag !== tag) st = { latest: v, tag, date, state: 'available', progress: 0, error: '', file: '' };
  // Nothing is downloaded here: the booth shows "Version X is out" and the renter taps Download (see download()).
  tell();
  return info();
}

export async function download() {
  if (IS_WIN_STORE || !st.latest || st.state === 'downloading') return info();
  const dir = updDir(), file = join(dir, assetName(st.latest)), part = file + '.part';
  if (existsSync(file) && looksOk(file)) { st.state = 'ready'; st.file = file; st.progress = 100; tell(); return info(); }
  st.state = 'downloading'; st.progress = 0; st.error = ''; tell();
  cfg.log('Update ' + st.latest + ': downloading ' + assetName(st.latest));
  try {
    const r = await net.fetch(assetUrl(st.latest, st.tag), { cache: 'no-store' });
    if (!r.ok || !r.body) throw new Error('The download isn’t ready yet (' + r.status + ').');
    const total = Number(r.headers.get('content-length')) || 0;
    let got = 0, lastTell = 0;
    const progress = new Transform({
      transform(chunk, encoding, callback) {
        got += chunk.length;
        if (total) {
          st.progress = Math.min(99, Math.floor(got / total * 100));
          if (Date.now() - lastTell > 1000) { lastTell = Date.now(); tell(); }
        }
        callback(null, chunk);
      }
    });
    // pipeline forwards both network and disk errors into this try/catch. A raw
    // write stream can emit an unhandled 'error' and crash Electron's main process.
    await pipeline(Readable.fromWeb(r.body), progress, createWriteStream(part));
    if (total && got !== total) throw new Error('The download stopped early.');
    if (!looksOk(part)) throw new Error('The download isn’t an installer.');
    try { unlinkSync(file); } catch { /* none */ }
    renameSync(part, file);
    st.state = 'ready'; st.file = file; st.progress = 100;
    cfg.log('Update ' + st.latest + ': downloaded');
    tell();   // downloaded. Windows waits for "Restart now / Install now"; Mac waits for "Open installer".
  } catch (e) {
    try { unlinkSync(part); } catch { /* none */ }
    st.state = 'error'; st.error = String(e && e.message || e);
    cfg.log('Update ' + st.latest + ' failed: ' + st.error);
    tell();
    // No automatic retry: the renter taps Try again.
  }
  return info();
}

// Mac: open the downloaded disk image (on the renter's tap).
export function openDownloaded() { if (st.file && existsSync(st.file)) { shell.openPath(st.file); return true; } return false; }

// Windows: run the installer silently and close the app. It asks once for
// permission (the app is installed for all users), then reopens the app.
function runInstaller(reopen) {
  if (IS_WIN_STORE || !IS_WIN || launched || st.state !== 'ready' || !st.file || !existsSync(st.file)) return false;
  launched = true;
  const args = ['/S', '--updated', ...(reopen ? ['--force-run'] : [])];
  cfg.log('Update ' + st.latest + ': installing');
  const viaElevate = () => {
    const el = join(process.resourcesPath || '', 'elevate.exe');
    if (existsSync(el)) { const c = spawn(el, [st.file, ...args], { detached: true, stdio: 'ignore', windowsHide: true }); c.on('error', (e) => cfg.log('elevate: ' + e.message)); c.unref(); return; }
    const q = (s) => "'" + String(s).replace(/'/g, "''") + "'";
    const c = spawn('powershell.exe', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', 'Start-Process -FilePath ' + q(st.file) + ' -ArgumentList ' + args.map(q).join(',') + ' -Verb RunAs'],
      { detached: true, stdio: 'ignore', windowsHide: true });
    c.on('error', (e) => cfg.log('install: ' + e.message));
    c.unref();
  };
  try {
    const p = spawn(st.file, args, { detached: true, stdio: 'ignore' });
    p.on('error', () => viaElevate());
    p.unref();
  } catch { viaElevate(); }
  return true;
}
// The silent install shows no window for 3-4 minutes (Windows checks the new files first), so after "Restart now" the
// booth would just vanish and the renter thinks it was uninstalled. This small notice lives in its own PowerShell process
// (the app has quit by then) and closes itself when the updated photobooth4u opens, or after 12 minutes.
export const UPDATING_NOTICE_PS = `
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()
$old = @(Get-Process -Name photobooth4u -ErrorAction SilentlyContinue | ForEach-Object { $_.Id })
$f = New-Object System.Windows.Forms.Form
$f.Text = 'photobooth4u'
$f.StartPosition = 'CenterScreen'
$f.TopMost = $true
$f.FormBorderStyle = 'FixedDialog'
$f.ControlBox = $false
$f.MaximizeBox = $false
$f.MinimizeBox = $false
$f.ShowInTaskbar = $true
$f.ClientSize = New-Object System.Drawing.Size(520, 230)
$f.BackColor = [System.Drawing.Color]::White
$t = New-Object System.Windows.Forms.Label
$t.Text = 'Updating photobooth4u...'
$t.Font = New-Object System.Drawing.Font('Segoe UI', 17, [System.Drawing.FontStyle]::Bold)
$t.AutoSize = $false
$t.SetBounds(24, 20, 472, 40)
$f.Controls.Add($t)
$m = New-Object System.Windows.Forms.Label
$m.Text = "Please wait 3 to 4 minutes. photobooth4u will open again by itself.\`r\`n\`r\`nIt was NOT uninstalled. Your licence code, settings and photos are kept. Please don't install it again and don't turn off the laptop."
$m.Font = New-Object System.Drawing.Font('Segoe UI', 11)
$m.AutoSize = $false
$m.SetBounds(24, 70, 472, 110)
$f.Controls.Add($m)
$bar = New-Object System.Windows.Forms.ProgressBar
$bar.Style = 'Marquee'
$bar.MarqueeAnimationSpeed = 30
$bar.SetBounds(24, 190, 472, 18)
$f.Controls.Add($bar)
$started = Get-Date
$tick = New-Object System.Windows.Forms.Timer
$tick.Interval = 2000
$tick.Add_Tick({
  $now = @(Get-Process -Name photobooth4u -ErrorAction SilentlyContinue | Where-Object { $old -notcontains $_.Id })
  if ($now.Count -gt 0 -or ((Get-Date) - $started).TotalMinutes -gt 12) { $tick.Stop(); $f.Close() }
})
$tick.Start()
[void]$f.ShowDialog()
`;
function showUpdatingNotice() {
  if (!IS_WIN) return;
  try {
    const enc = Buffer.from(UPDATING_NOTICE_PS, 'utf16le').toString('base64');
    const c = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-EncodedCommand', enc],
      { detached: true, stdio: 'ignore', windowsHide: true });
    c.on('error', (e) => cfg.log('updating notice: ' + e.message));
    c.unref();
  } catch (e) { cfg.log('updating notice: ' + (e && e.message)); }
}
export function installNow() {
  if (!runInstaller(true)) return false;
  try { if (typeof cfg.beforeInstall === 'function') cfg.beforeInstall(); } catch { /* ignore */ }
  showUpdatingNotice();
  setTimeout(() => app.quit(), 600);
  return true;
}
// Windows: an update is downloaded and waiting for the renter to install it (not started yet).
export function updateWaiting() {
  return IS_WIN && !IS_WIN_STORE && !launched && st.state === 'ready' && !!st.file && existsSync(st.file);
}
// Called when the app closes: only stops the update checks. A downloaded update is NOT installed here any more
// (it used to run silently on quit; renters didn't expect a 3-4 minute install, with a permission prompt, on close).
// It installs only through installNow(), when the renter taps Restart now / Install now.
export function stopUpdater() {
  if (timer) { clearInterval(timer); timer = null; }
}
