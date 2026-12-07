// Turn the Windows screen the booth window is on (landscape / portrait) from Setup, so an operator
// can stand a laptop or monitor on its side without hunting for Windows display settings.
// Uses EnumDisplaySettings / ChangeDisplaySettingsEx through PowerShell (no native module).
// Windows only; other platforms report { supported: false }.
import { spawn } from 'node:child_process';
import { platform } from 'node:os';

const IS_WIN = platform() === 'win32';

// Degrees -> DMDO_* value. 90 = portrait, 270 = portrait the other way up.
const DEG_TO_DMDO = { 0: 0, 90: 1, 180: 2, 270: 3 };

const CS = `
using System;
using System.Runtime.InteropServices;
public static class PbRot {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public struct DEVMODE {
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string dmDeviceName;
    public short dmSpecVersion; public short dmDriverVersion; public short dmSize; public short dmDriverExtra;
    public int dmFields; public int dmPositionX; public int dmPositionY;
    public int dmDisplayOrientation; public int dmDisplayFixedOutput;
    public short dmColor; public short dmDuplex; public short dmYResolution; public short dmTTOption; public short dmCollate;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string dmFormName;
    public short dmLogPixels; public int dmBitsPerPel; public int dmPelsWidth; public int dmPelsHeight;
    public int dmDisplayFlags; public int dmDisplayFrequency;
    public int dmICMMethod; public int dmICMIntent; public int dmMediaType; public int dmDitherType;
    public int dmReserved1; public int dmReserved2; public int dmPanningWidth; public int dmPanningHeight;
  }
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  public static extern bool EnumDisplaySettings(string dev, int mode, ref DEVMODE dm);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  public static extern int ChangeDisplaySettingsEx(string dev, ref DEVMODE dm, IntPtr hwnd, int flags, IntPtr lParam);
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int x; public int y; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public struct MONITORINFOEX {
    public int cbSize; public int l, t, r, b; public int wl, wt, wr, wb; public int dwFlags;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string szDevice;
  }
  [DllImport("user32.dll")] public static extern IntPtr MonitorFromPoint(POINT pt, int flags);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern bool GetMonitorInfo(IntPtr h, ref MONITORINFOEX mi);
  public static string DeviceAt(int x, int y) {
    POINT p; p.x = x; p.y = y;
    IntPtr h = MonitorFromPoint(p, 2);
    MONITORINFOEX mi = new MONITORINFOEX(); mi.cbSize = Marshal.SizeOf(typeof(MONITORINFOEX));
    if (!GetMonitorInfo(h, ref mi)) return null;
    return mi.szDevice;
  }
  public static string Get(string dev) {
    DEVMODE dm = new DEVMODE(); dm.dmSize = (short)Marshal.SizeOf(typeof(DEVMODE));
    if (!EnumDisplaySettings(dev, -1, ref dm)) return "{\\"ok\\":false,\\"error\\":\\"read\\"}";
    return "{\\"ok\\":true,\\"device\\":\\"" + dev.Replace("\\\\", "\\\\\\\\") + "\\",\\"orientation\\":" + dm.dmDisplayOrientation + ",\\"width\\":" + dm.dmPelsWidth + ",\\"height\\":" + dm.dmPelsHeight + "}";
  }
  public static int Set(string dev, int o) {
    DEVMODE dm = new DEVMODE(); dm.dmSize = (short)Marshal.SizeOf(typeof(DEVMODE));
    if (!EnumDisplaySettings(dev, -1, ref dm)) return -100;
    int cur = dm.dmDisplayOrientation;
    if (cur == o) return 0;
    if ((cur % 2) != (o % 2)) { int t = dm.dmPelsWidth; dm.dmPelsWidth = dm.dmPelsHeight; dm.dmPelsHeight = t; }
    dm.dmDisplayOrientation = o;
    dm.dmFields = 0x80 | 0x80000 | 0x100000; // DM_DISPLAYORIENTATION | DM_PELSWIDTH | DM_PELSHEIGHT
    return ChangeDisplaySettingsEx(dev, ref dm, IntPtr.Zero, 0x01, IntPtr.Zero); // CDS_UPDATEREGISTRY
  }
}
`;

function psScript(x, y, setDmdo) {
  const act = setDmdo == null
    ? 'Write-Output ([PbRot]::Get($dev))'
    : `$r = [PbRot]::Set($dev, ${setDmdo}); Start-Sleep -Milliseconds 300; $g = [PbRot]::Get($dev); Write-Output ($g.TrimEnd('}') + ',"result":' + $r + '}')`;
  return [
    "$ErrorActionPreference='Stop'",
    "Add-Type -TypeDefinition @'\n" + CS + "\n'@",
    `$dev = [PbRot]::DeviceAt(${Math.round(x) | 0}, ${Math.round(y) | 0})`,
    "if (-not $dev) { Write-Output '{\"ok\":false,\"error\":\"no screen\"}'; exit 0 }",
    act,
  ].join('\n');
}

function runPs(script, timeoutMs = 20000) {
  return new Promise((resolve) => {
    let out = '', err = '', done = false, proc;
    const finish = (v) => { if (done) return; done = true; clearTimeout(timer); resolve(v); };
    const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')];
    try { proc = spawn('powershell.exe', args, { windowsHide: true }); }
    catch (e) { return resolve({ ok: false, error: String(e && e.message || e) }); }
    const timer = setTimeout(() => { try { proc.kill(); } catch { } finish({ ok: false, error: 'timed out' }); }, timeoutMs);
    proc.stdout.on('data', (d) => { out += d; });
    proc.stderr.on('data', (d) => { err += d; });
    proc.on('error', (e) => finish({ ok: false, error: String(e && e.message || e) }));
    proc.on('close', () => {
      const line = out.trim().split(/\r?\n/).filter(Boolean).pop() || '';
      try { finish(JSON.parse(line)); }
      catch { finish({ ok: false, error: (err || out || 'no answer').trim().slice(0, 300) }); }
    });
  });
}

function shape(r) {
  if (!r || !r.ok) return { supported: IS_WIN, ok: false, error: (r && r.error) || 'unknown' };
  const deg = [0, 90, 180, 270][r.orientation] ?? 0;
  return { supported: true, ok: true, device: r.device, degrees: deg, portrait: r.height > r.width, width: r.width, height: r.height, result: r.result };
}

// x, y: a point on the screen in physical pixels (the middle of the booth window).
export async function screenRotation(x, y) {
  if (!IS_WIN) return { supported: false, ok: false };
  return shape(await runPs(psScript(x, y, null)));
}

// Change codes from ChangeDisplaySettingsEx: 0 ok, 1 restart needed, negatives = refused.
const FAIL_TEXT = { 1: 'Windows needs a restart to turn this screen.', '-2': 'This screen or its driver cannot turn.', '-1': 'Windows refused to turn this screen.', '-100': 'Could not read this screen.' };

export async function setScreenRotation(x, y, degrees) {
  if (!IS_WIN) return { supported: false, ok: false };
  const dmdo = DEG_TO_DMDO[Number(degrees)];
  if (dmdo == null) return { supported: true, ok: false, error: 'bad angle' };
  const r = shape(await runPs(psScript(x, y, dmdo)));
  if (r.ok && r.result !== 0) { r.ok = false; r.error = FAIL_TEXT[String(r.result)] || ('Windows refused (' + r.result + ').'); }
  return r;
}
