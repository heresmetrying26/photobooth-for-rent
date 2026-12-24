// Persistent warm Windows .NET print worker.
//
// Keeps one background PowerShell process alive with System.Drawing, System.Printing, ReachFramework,
// and PB4U.K32 already loaded so every Windows print job, paper-size query, and capability query skips
// cold PowerShell + .NET startup (~0.8-1.5 s saved per print).
//
// Protocol: UTF-8 newline-delimited JSON on stdin; framed replies prefixed with "__PBW__:" on stdout so
// stray driver or .NET output can never corrupt the channel. If the worker ever exits or fails to start,
// callers fall back seamlessly to one-shot PowerShell printing.
import { spawn } from 'node:child_process';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const IS_WIN = process.platform === 'win32';
const PS_ARGS = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass'];
const FRAME_PREFIX = '__PBW__:';

// Single UTF-8 BOM helper (matches helper.mjs psFileText; Windows PowerShell 5.1 requires exactly one BOM).
const withSingleBom = (src) => '\uFEFF' + String(src == null ? '' : src).replace(/^\uFEFF+/, '');

export const WIN_PRINT_WORKER_PS = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [System.Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)

Add-Type -AssemblyName System.Drawing
try { Add-Type -AssemblyName System.Printing } catch { }
try { Add-Type -AssemblyName ReachFramework } catch { }
if (-not ('PB4U.K32' -as [type])) {
  Add-Type -MemberDefinition @'
[DllImport("kernel32.dll")] public static extern IntPtr GlobalLock(IntPtr h);
[DllImport("kernel32.dll")] public static extern bool GlobalUnlock(IntPtr h);
[DllImport("kernel32.dll")] public static extern UIntPtr GlobalSize(IntPtr h);
[DllImport("kernel32.dll")] public static extern IntPtr GlobalFree(IntPtr h);
[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint esFlags);
'@ -Name K32 -Namespace PB4U
}
if (-not ('PB4U.UsbPrint' -as [type])) {
  try {
    Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;

namespace PB4U {
  public class UsbPrintDevice {
    public string Path;
    public int Vid;
    public int Pid;
    public string Serial;
  }

  public class UsbPrintDnpStatusResult {
    public string DevicePath;
    public string StatusRaw;
    public string FreeBufRaw;
    public string MqtyRaw;
    public string MediaRaw;
  }

  public class UsbPrintDnpPrintResult {
    public string DevicePath;
    public int Pages;
    public string MqtyRaw;
    public int LastStatus;
  }

  public static class UsbPrint {
    public static readonly Guid GUID_DEVINTERFACE_USBPRINT = new Guid("28d78fad-5a12-11d1-ae5b-0000f803a8c2");
    private const uint DIGCF_PRESENT = 0x02;
    private const uint DIGCF_DEVICEINTERFACE = 0x10;
    private const uint GENERIC_READ = 0x80000000;
    private const uint GENERIC_WRITE = 0x40000000;
    private const uint FILE_SHARE_READ = 0x01;
    private const uint FILE_SHARE_WRITE = 0x02;
    private const uint OPEN_EXISTING = 3;
    private const uint FILE_FLAG_OVERLAPPED = 0x40000000;
    private const int ERROR_IO_PENDING = 997;
    private const uint WAIT_OBJECT_0 = 0;
    private const uint IOCTL_USBPRINT_GET_PROTOCOL = 0x00220044;
    private const uint IOCTL_USBPRINT_SET_PROTOCOL = 0x00220048;

    [StructLayout(LayoutKind.Sequential)]
    private struct SP_DEVICE_INTERFACE_DATA {
      public uint cbSize;
      public Guid InterfaceClassGuid;
      public uint Flags;
      public UIntPtr Reserved;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct OVERLAPPED {
      public UIntPtr Internal;
      public UIntPtr InternalHigh;
      public uint Offset;
      public uint OffsetHigh;
      public IntPtr hEvent;
    }

    [DllImport("setupapi.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern IntPtr SetupDiGetClassDevs(ref Guid ClassGuid, IntPtr Enumerator, IntPtr hwndParent, uint Flags);
    [DllImport("setupapi.dll", SetLastError = true)]
    private static extern bool SetupDiEnumDeviceInterfaces(IntPtr DeviceInfoSet, IntPtr DeviceInfoData, ref Guid InterfaceClassGuid, uint MemberIndex, ref SP_DEVICE_INTERFACE_DATA DeviceInterfaceData);
    [DllImport("setupapi.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool SetupDiGetDeviceInterfaceDetail(IntPtr DeviceInfoSet, ref SP_DEVICE_INTERFACE_DATA DeviceInterfaceData, IntPtr DeviceInterfaceDetailData, uint DeviceInterfaceDetailDataSize, out uint RequiredSize, IntPtr DeviceInfoData);
    [DllImport("setupapi.dll", SetLastError = true)]
    private static extern bool SetupDiDestroyDeviceInfoList(IntPtr DeviceInfoSet);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern IntPtr CreateFileW(string lpFileName, uint dwDesiredAccess, uint dwShareMode, IntPtr lpSecurityAttributes, uint dwCreationDisposition, uint dwFlagsAndAttributes, IntPtr hTemplateFile);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool CloseHandle(IntPtr hObject);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern IntPtr CreateEventW(IntPtr lpEventAttributes, bool bManualReset, bool bInitialState, string lpName);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern uint WaitForSingleObject(IntPtr hHandle, uint dwMilliseconds);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool WriteFile(IntPtr hFile, IntPtr lpBuffer, uint nNumberOfBytesToWrite, out uint lpNumberOfBytesWritten, ref OVERLAPPED lpOverlapped);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool ReadFile(IntPtr hFile, IntPtr lpBuffer, uint nNumberOfBytesToRead, out uint lpNumberOfBytesRead, ref OVERLAPPED lpOverlapped);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool GetOverlappedResult(IntPtr hFile, ref OVERLAPPED lpOverlapped, out uint lpNumberOfBytesTransferred, bool bWait);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool CancelIoEx(IntPtr hFile, ref OVERLAPPED lpOverlapped);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool DeviceIoControl(IntPtr hDevice, uint dwIoControlCode, IntPtr lpInBuffer, uint nInBufferSize, IntPtr lpOutBuffer, uint nOutBufferSize, out uint lpBytesReturned, ref OVERLAPPED lpOverlapped);

    public static UsbPrintDevice[] ListDevices() {
      var list = new List<UsbPrintDevice>();
      Guid g = GUID_DEVINTERFACE_USBPRINT;
      IntPtr h = SetupDiGetClassDevs(ref g, IntPtr.Zero, IntPtr.Zero, DIGCF_PRESENT | DIGCF_DEVICEINTERFACE);
      if (h == new IntPtr(-1)) return list.ToArray();
      try {
        var did = new SP_DEVICE_INTERFACE_DATA();
        did.cbSize = (uint)Marshal.SizeOf(did);
        uint idx = 0;
        var re = new Regex(@"vid_([0-9a-f]{4})&pid_([0-9a-f]{4})(?:&mi_[0-9a-f]{2})?#([^#]+)", RegexOptions.IgnoreCase);
        while (SetupDiEnumDeviceInterfaces(h, IntPtr.Zero, ref g, idx++, ref did)) {
          uint req = 0;
          SetupDiGetDeviceInterfaceDetail(h, ref did, IntPtr.Zero, 0, out req, IntPtr.Zero);
          if (req < 8) continue;
          IntPtr buf = Marshal.AllocHGlobal((int)req);
          try {
            Marshal.WriteInt32(buf, IntPtr.Size == 8 ? 8 : 6);
            if (SetupDiGetDeviceInterfaceDetail(h, ref did, buf, req, out req, IntPtr.Zero)) {
              string path = Marshal.PtrToStringUni(IntPtr.Add(buf, 4)) ?? "";
              int vid = 0, pid = 0;
              string serial = "";
              var m = re.Match(path);
              if (m.Success) {
                vid = Convert.ToInt32(m.Groups[1].Value, 16);
                pid = Convert.ToInt32(m.Groups[2].Value, 16);
                serial = m.Groups[3].Value;
              }
              list.Add(new UsbPrintDevice { Path = path, Vid = vid, Pid = pid, Serial = serial });
            }
          } finally { Marshal.FreeHGlobal(buf); }
        }
      } finally { SetupDiDestroyDeviceInfoList(h); }
      return list.ToArray();
    }

    public static string ResolvePath(string devicePath, int vid, int pid) {
      if (!string.IsNullOrEmpty(devicePath)) return devicePath;
      foreach (var d in ListDevices()) {
        if (d.Vid == vid && d.Pid == pid && !string.IsNullOrEmpty(d.Path)) return d.Path;
      }
      return "";
    }

    private static IntPtr OpenDevice(string path) {
      IntPtr h = CreateFileW(path, GENERIC_READ | GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_WRITE, IntPtr.Zero, OPEN_EXISTING, FILE_FLAG_OVERLAPPED, IntPtr.Zero);
      if (h == new IntPtr(-1)) {
        int err = Marshal.GetLastWin32Error();
        throw new IOException("Could not open Windows USB printer port (Win32 error " + err + ").");
      }
      return h;
    }

    private static int WriteOverlapped(IntPtr hDev, byte[] data, int offset, int count, int timeoutMs) {
      IntPtr hEv = CreateEventW(IntPtr.Zero, true, false, null);
      if (hEv == IntPtr.Zero) throw new IOException("CreateEvent failed");
      var pin = GCHandle.Alloc(data, GCHandleType.Pinned);
      try {
        var ov = new OVERLAPPED { hEvent = hEv };
        uint written = 0;
        IntPtr ptr = IntPtr.Add(pin.AddrOfPinnedObject(), offset);
        bool ok = WriteFile(hDev, ptr, (uint)count, out written, ref ov);
        if (!ok) {
          int err = Marshal.GetLastWin32Error();
          if (err != ERROR_IO_PENDING) throw new IOException("USB write failed (Win32 error " + err + ").");
          uint w = WaitForSingleObject(hEv, (uint)Math.Max(500, timeoutMs));
          if (w != WAIT_OBJECT_0) {
            CancelIoEx(hDev, ref ov);
            WaitForSingleObject(hEv, 1000);
            throw new TimeoutException("USB write timed out after " + timeoutMs + " ms.");
          }
          if (!GetOverlappedResult(hDev, ref ov, out written, false)) {
            throw new IOException("USB write completion failed (Win32 error " + Marshal.GetLastWin32Error() + ").");
          }
        }
        return (int)written;
      } finally {
        pin.Free();
        CloseHandle(hEv);
      }
    }

    private static int ReadOverlapped(IntPtr hDev, byte[] buf, int timeoutMs) {
      IntPtr hEv = CreateEventW(IntPtr.Zero, true, false, null);
      if (hEv == IntPtr.Zero) return 0;
      var pin = GCHandle.Alloc(buf, GCHandleType.Pinned);
      try {
        var ov = new OVERLAPPED { hEvent = hEv };
        uint got = 0;
        bool ok = ReadFile(hDev, pin.AddrOfPinnedObject(), (uint)buf.Length, out got, ref ov);
        if (!ok) {
          int err = Marshal.GetLastWin32Error();
          if (err != ERROR_IO_PENDING) return -1;
          uint w = WaitForSingleObject(hEv, (uint)Math.Max(20, timeoutMs));
          if (w != WAIT_OBJECT_0) {
            CancelIoEx(hDev, ref ov);
            WaitForSingleObject(hEv, 500);
            return 0;
          }
          if (!GetOverlappedResult(hDev, ref ov, out got, false)) return -1;
        }
        return (int)got;
      } finally {
        pin.Free();
        CloseHandle(hEv);
      }
    }

    // ---- Raw sessions (Canon SELPHY): open once, then short read / write steps, so other printers' jobs can run in between ----
    private class RawSession {
      public IntPtr Handle;
      public string Path;
      public int RestoreProtocol;
    }
    private static readonly Dictionary<int, RawSession> RawSessions = new Dictionary<int, RawSession>();
    private static int rawSeq = 0;

    // Reads (set = false) or sets (set = true) the protocol usbprint.sys uses on this interface: 2 = normal two-way, 4 = IPP over USB.
    // Returns the protocol, or -1 when this Windows cannot tell.
    private static int PrinterProtocol(IntPtr hDev, bool set, int value) {
      IntPtr hEv = CreateEventW(IntPtr.Zero, true, false, null);
      if (hEv == IntPtr.Zero) return -1;
      IntPtr mem = Marshal.AllocHGlobal(4);
      bool pending = false;
      try {
        Marshal.WriteInt32(mem, value);
        var ov = new OVERLAPPED { hEvent = hEv };
        uint got = 0;
        bool ok = set
          ? DeviceIoControl(hDev, IOCTL_USBPRINT_SET_PROTOCOL, mem, 4, IntPtr.Zero, 0, out got, ref ov)
          : DeviceIoControl(hDev, IOCTL_USBPRINT_GET_PROTOCOL, IntPtr.Zero, 0, mem, 4, out got, ref ov);
        if (!ok) {
          if (Marshal.GetLastWin32Error() != ERROR_IO_PENDING) return -1;
          if (WaitForSingleObject(hEv, 5000) != WAIT_OBJECT_0) {
            CancelIoEx(hDev, ref ov);
            pending = WaitForSingleObject(hEv, 2000) != WAIT_OBJECT_0;
            return -1;
          }
          if (!GetOverlappedResult(hDev, ref ov, out got, false)) return -1;
        }
        if (set) return value;
        return got >= 1 ? (Marshal.ReadInt32(mem) & 0xff) : -1;
      } finally {
        if (!pending) { Marshal.FreeHGlobal(mem); CloseHandle(hEv); }
      }
    }

    // The connected port for this printer: the path found earlier while it is still there, else the wanted interface (mi_NN) of the
    // same model. Looked up again for every print, because the path changes when the cable moves to another USB port.
    private static string FindRawPath(string devicePath, int vid, int pid, int mi) {
      string found = "";
      foreach (var d in ListDevices()) {
        if (d.Vid != vid || d.Pid != pid || string.IsNullOrEmpty(d.Path)) continue;
        if (!string.IsNullOrEmpty(devicePath) && string.Equals(devicePath, d.Path, StringComparison.OrdinalIgnoreCase)) return d.Path;
        var m = Regex.Match(d.Path, @"&mi_([0-9a-f]{2})", RegexOptions.IgnoreCase);
        if (m.Success && Convert.ToInt32(m.Groups[1].Value, 16) != mi) continue;
        if (found.Length == 0) found = d.Path;
      }
      return found;
    }

    // Windows starts a printer that also knows IPP over USB in IPP mode, where raw print data is not understood. A raw job needs
    // protocol 2 first; RawClose puts back what Windows had.
    public static string[] RawOpen(string devicePath, int vid, int pid, int mi, int protocol) {
      string path = FindRawPath(devicePath, vid, pid, mi);
      if (string.IsNullOrEmpty(path)) throw new FileNotFoundException("USBPRINT_NOT_FOUND");
      IntPtr h = OpenDevice(path);
      bool keep = false;
      try {
        int before = PrinterProtocol(h, false, 0);
        int now = before;
        if (protocol > 0 && before > 0 && before != protocol) {
          PrinterProtocol(h, true, protocol);
          Thread.Sleep(200);
          now = PrinterProtocol(h, false, 0);
          if (now != protocol) throw new IOException("USBPRINT_PROTOCOL:" + before + ">" + now);
        }
        int id = ++rawSeq;
        RawSessions[id] = new RawSession { Handle = h, Path = path, RestoreProtocol = now != before ? before : 0 };
        keep = true;
        return new string[] { id.ToString(), path, before.ToString(), now.ToString() };
      } finally { if (!keep) CloseHandle(h); }
    }

    private static RawSession RawGet(int id) {
      RawSession s;
      if (!RawSessions.TryGetValue(id, out s)) throw new IOException("USBPRINT_SESSION_GONE");
      return s;
    }

    // One reply as base64; "" when the printer sent nothing in time.
    public static string RawRead(int id, int maxBytes, int timeoutMs) {
      var buf = new byte[Math.Max(64, Math.Min(65536, maxBytes))];
      int n = ReadOverlapped(RawGet(id).Handle, buf, timeoutMs);
      if (n < 0) throw new IOException("USBPRINT_READ_FAILED");
      return n == 0 ? "" : Convert.ToBase64String(buf, 0, n);
    }

    public static int RawWrite(int id, string file, int timeoutMs) {
      IntPtr h = RawGet(id).Handle;
      byte[] data = File.ReadAllBytes(file);
      const int CHUNK = 32768;
      int off = 0;
      while (off < data.Length) {
        int w = WriteOverlapped(h, data, off, Math.Min(CHUNK, data.Length - off), Math.Max(10000, timeoutMs));
        if (w <= 0) throw new IOException("USB printer stopped accepting data.");
        off += w;
      }
      return off;
    }

    public static void RawClose(int id) {
      RawSession s;
      if (!RawSessions.TryGetValue(id, out s)) return;
      RawSessions.Remove(id);
      try { if (s.RestoreProtocol > 0) PrinterProtocol(s.Handle, true, s.RestoreProtocol); }
      finally { CloseHandle(s.Handle); }
    }

    private static byte[] DnpHeader(string group, string name) {
      var h = new byte[32];
      for (int i = 0; i < 32; i++) h[i] = 0x20;
      h[0] = 0x1b; h[1] = 0x50;
      var gb = Encoding.ASCII.GetBytes(group ?? "");
      Array.Copy(gb, 0, h, 2, Math.Min(6, gb.Length));
      var nb = Encoding.ASCII.GetBytes(name ?? "");
      Array.Copy(nb, 0, h, 8, Math.Min(16, nb.Length));
      return h;
    }

    private static string DnpQuery(IntPtr hDev, string group, string name, int timeoutMs) {
      var tmp = new byte[4096];
      for (int i = 0; i < 4; i++) {
        if (ReadOverlapped(hDev, tmp, 40) <= 0) break;
      }
      var cmd = DnpHeader(group, name);
      WriteOverlapped(hDev, cmd, 0, cmd.Length, 5000);
      var ms = new MemoryStream();
      var sw = System.Diagnostics.Stopwatch.StartNew();
      int lim = Math.Max(500, timeoutMs);
      while (sw.ElapsedMilliseconds < lim) {
        int sliceMs = Math.Min(1200, Math.Max(150, lim - (int)sw.ElapsedMilliseconds));
        int n = ReadOverlapped(hDev, tmp, sliceMs);
        if (n < 0) return null;
        if (n > 0) {
          ms.Write(tmp, 0, n);
          var all = ms.ToArray();
          if (all.Length >= 8) {
            string lenStr = Encoding.ASCII.GetString(all, 0, 8).Trim();
            int len;
            if (!int.TryParse(lenStr, out len)) return Encoding.ASCII.GetString(all).Trim();
            if (all.Length >= 8 + len) return Encoding.ASCII.GetString(all, 8, len).Trim();
          }
        } else if (ms.Length > 0) {
          break;
        }
      }
      var fin = ms.ToArray();
      return fin.Length > 8 ? Encoding.ASCII.GetString(fin, 8, fin.Length - 8).Trim() : null;
    }

    private static int ParseIntReply(string raw) {
      if (string.IsNullOrEmpty(raw)) return -1;
      var m = Regex.Match(raw, @"\d+");
      int v;
      return m.Success && int.TryParse(m.Value, out v) ? v : -1;
    }

    public static UsbPrintDnpStatusResult DnpStatus(string devicePath, int vid, int pid, int queryTimeoutMs) {
      string path = ResolvePath(devicePath, vid, pid);
      if (string.IsNullOrEmpty(path)) throw new FileNotFoundException("USBPRINT_NOT_FOUND");
      IntPtr h = OpenDevice(path);
      try {
        int qt = Math.Max(500, queryTimeoutMs);
        return new UsbPrintDnpStatusResult {
          DevicePath = path,
          StatusRaw = DnpQuery(h, "STATUS", "", qt) ?? "",
          FreeBufRaw = DnpQuery(h, "INFO", "FREE_PBUFFER", qt) ?? "",
          MqtyRaw = DnpQuery(h, "INFO", "MQTY", qt) ?? "",
          MediaRaw = DnpQuery(h, "INFO", "MEDIA", qt) ?? ""
        };
      } finally { CloseHandle(h); }
    }

    public static UsbPrintDnpPrintResult DnpPrint(string devicePath, int vid, int pid, string[] jobFiles, int pollMs, int busyTimeoutMs, int printTimeoutMs, int writeTimeoutMs, int settleAfterMs, int queryTimeoutMs) {
      string path = ResolvePath(devicePath, vid, pid);
      if (string.IsNullOrEmpty(path)) throw new FileNotFoundException("USBPRINT_NOT_FOUND");
      IntPtr h = OpenDevice(path);
      try {
        int qt = Math.Max(500, queryTimeoutMs);
        int wt = Math.Max(10000, writeTimeoutMs);
        bool answers = true;
        int lastStatus = -1;
        foreach (string jf in jobFiles) {
          if (answers) {
            var waitSw = System.Diagnostics.Stopwatch.StartNew();
            while (true) {
              int st = ParseIntReply(DnpQuery(h, "STATUS", "", qt));
              lastStatus = st;
              if (st < 0) { answers = false; break; }
              if (st >= 1000) throw new InvalidOperationException("DNP_STATUS_ERR:" + st);
              int fb = ParseIntReply(DnpQuery(h, "INFO", "FREE_PBUFFER", qt));
              if (fb < 0 || fb > 0) break;
              if (waitSw.ElapsedMilliseconds > Math.Max(1000, busyTimeoutMs)) {
                throw new TimeoutException("The DNP printer stayed busy for 90 seconds. Check it and retry.");
              }
              if (pollMs > 0) Thread.Sleep(pollMs);
            }
          }
          byte[] data = File.ReadAllBytes(jf);
          const int CHUNK = 32768;
          for (int off = 0; off < data.Length; off += CHUNK) {
            int n = Math.Min(CHUNK, data.Length - off);
            int sent = 0;
            while (sent < n) {
              int w = WriteOverlapped(h, data, off + sent, n - sent, wt);
              if (w <= 0) throw new IOException("USB printer stopped accepting data.");
              sent += w;
            }
          }
        }
        string mqtyRaw = "";
        if (answers) {
          var doneSw = System.Diagnostics.Stopwatch.StartNew();
          bool started = false;
          int pLim = Math.Max(2000, printTimeoutMs);
          while (doneSw.ElapsedMilliseconds < pLim) {
            if (pollMs > 0) Thread.Sleep(pollMs);
            int st = ParseIntReply(DnpQuery(h, "STATUS", "", qt));
            lastStatus = st;
            if (st < 0) break;
            if (st >= 1000) throw new InvalidOperationException("DNP_STATUS_ERR:" + st);
            if (st == 1) started = true;
            if ((st == 0 || st == 900) && (started || doneSw.ElapsedMilliseconds > settleAfterMs)) break;
          }
          try { mqtyRaw = DnpQuery(h, "INFO", "MQTY", qt) ?? ""; } catch { }
        }
        return new UsbPrintDnpPrintResult { DevicePath = path, Pages = jobFiles.Length, MqtyRaw = mqtyRaw, LastStatus = lastStatus };
      } finally { CloseHandle(h); }
    }
  }
}
'@
  } catch { }
}
if ($env:PB4U_PREVENT_SLEEP -eq '1') {
  try { [void][PB4U.K32]::SetThreadExecutionState([uint32]2147483649) } catch { }
}

function Send-Frame($obj) {
  $json = $obj | ConvertTo-Json -Compress -Depth 6
  [Console]::Out.WriteLine('__PBW__:' + $json)
  [Console]::Out.Flush()
}

function Handle-Paper($req) {
  $printer = [string]$req.printer
  $ps = New-Object System.Drawing.Printing.PrinterSettings
  $ps.PrinterName = $printer
  if (-not $ps.IsValid) { throw "Printer not found: $printer" }
  $def = [string]$ps.DefaultPageSettings.PaperSize.PaperName
  $sizes = New-Object System.Collections.ArrayList
  foreach ($p in $ps.PaperSizes) {
    if ($p.Width -gt 0 -and $p.Height -gt 0) {
      [void]$sizes.Add(@([string]$p.PaperName, [int]$p.Width, [int]$p.Height))
    }
  }
  return @{ id = $req.id; ok = $true; def = $def; sizes = @($sizes) }
}

function Handle-Caps($req) {
  $printer = [string]$req.printer
  $pq = (New-Object System.Printing.LocalPrintServer).GetPrintQueue($printer)
  $tx = [xml]([IO.StreamReader]::new($pq.UserPrintTicket.GetXmlStream()).ReadToEnd())
  $cx = [xml]([IO.StreamReader]::new($pq.GetPrintCapabilitiesAsXml()).ReadToEnd())
  $curNode = $tx.SelectSingleNode("//*[local-name()='Feature' and @name='psk:PageMediaType']/*[local-name()='Option']")
  $cur = if ($curNode) { $curNode.GetAttribute('name') } else { '' }
  $opts = @($cx.SelectNodes("//*[local-name()='Feature' and @name='psk:PageMediaType']/*[local-name()='Option']"))
  $media = New-Object System.Collections.ArrayList
  foreach ($o in $opts) {
    $nm = $o.GetAttribute('name')
    if (-not $nm) { continue }
    $dn = $o.SelectSingleNode("*[local-name()='Property' and @name='psf:DisplayName']/*[local-name()='Value']")
    $label = if ($dn) { [string]$dn.InnerText } else { '' }
    $sel = if ($nm -eq $cur) { 1 } else { 0 }
    [void]$media.Add(@([string]$nm, $label, $sel))
  }
  $blo = @($cx.SelectNodes("//*[local-name()='Feature' and @name='psk:PageBorderless']/*[local-name()='Option']") | Where-Object { $_.GetAttribute('name') -eq 'psk:Borderless' })
  return @{ id = $req.id; ok = $true; borderless = ($blo.Count -gt 0); mediaTypes = @($media) }
}

function Handle-Print($req) {
  $logs = New-Object System.Collections.ArrayList
  $addLog = { param([string]$s) [void]$logs.Add($s) }

  $Printer = [string]$req.printer
  $files = @($req.files | Where-Object { $_ })
  if ($files.Count -eq 0) { throw "No pages to print" }
  $FitWidth = [bool]$req.fitWidth
  $PaperName = if ($req.paperName) { [string]$req.paperName } else { '' }
  $Quality = if ($req.quality) { [string]$req.quality } else { 'best' }
  $MediaType = if ($req.mediaType) { [string]$req.mediaType } else { '' }
  $Borderless = [bool]$req.borderless
  $DyeSub = [bool]$req.dyeSub
  $Selphy = [bool]$req.selphy
  $TwoUp = if ($null -ne $req.twoUp -and $req.twoUp -ne '') { [int]$req.twoUp } else { -1 }
  $DyeSubBorderless = [bool]$req.dyeSubBorderless
  $CustomW = if ($req.customW) { [int]$req.customW } else { 0 }
  $CustomH = if ($req.customH) { [int]$req.customH } else { 0 }
  $ActualW = if ($req.actualW) { [int]$req.actualW } else { 0 }
  $ActualH = if ($req.actualH) { [int]$req.actualH } else { 0 }
  $EpsonScale = if ($req.epsonScale) { [double]$req.epsonScale } else { 0.0 }
  $DocName = if ($req.docName) { [string]$req.docName } else { 'photobooth4u' }

  $doc = New-Object System.Drawing.Printing.PrintDocument
  try {
    $doc.DocumentName = $DocName
    $doc.PrinterSettings.PrinterName = $Printer
    if (-not $doc.PrinterSettings.IsValid) { throw "Printer not found: $Printer" }

    $edgeScale = 1.0
    $l8050 = $false
    if ($EpsonScale -gt 0 -and $EpsonScale -lt 1 -and -not $DyeSub) {
      $dn = ''
      try { $dn = (New-Object System.Printing.LocalPrintServer).GetPrintQueue($Printer).QueueDriver.Name } catch { }
      if (-not $dn) { try { $dn = (Get-Printer -Name $Printer -ErrorAction Stop).DriverName } catch { } }
      if (("$Printer $dn") -match '(?<![a-z0-9])L[\s_-]?3210(?![0-9])') { $edgeScale = $EpsonScale }
      if (("$Printer $dn") -match '(?<![a-z0-9])L[\s_-]?8050(?![0-9])') { $l8050 = $true }
    }

    # Dye-sub drivers (DNP, HiTi, Citizen, Sinfonia, Mitsubishi...) keep 2-inch cut, matte/glossy finish
    # and factory color LUT in private DEVMODE bytes, so skip PrintTicketConverter mutations unless MediaType is explicit.
    if (-not $DyeSub -or $MediaType) {
      for ($ptTry = 0; $ptTry -lt 2; $ptTry++) {
        try {
          $pq = (New-Object System.Printing.LocalPrintServer).GetPrintQueue($Printer)
          $tx = [xml]([IO.StreamReader]::new($pq.UserPrintTicket.GetXmlStream()).ReadToEnd())
          $tn = New-Object Xml.XmlNamespaceManager($tx.NameTable)
          $tn.AddNamespace('psf', 'http://schemas.microsoft.com/windows/2003/08/printing/printschemaframework')
          $cx = [xml]([IO.StreamReader]::new($pq.GetPrintCapabilitiesAsXml()).ReadToEnd())
          $best = $null
          if (-not $DyeSub) {
            $qo = @($cx.SelectNodes("//*[local-name()='Feature' and @name='psk:PageOutputQuality']/*[local-name()='Option']") | ForEach-Object { $_.name })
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
                & $addLog ('info|quality ' + $best)
              }
            }
          }
          if ($MediaType) {
            $mhas = $cx.SelectNodes("//*[local-name()='Feature' and @name='psk:PageMediaType']/*[local-name()='Option']") | Where-Object { $_.GetAttribute('name') -eq $MediaType } | Select-Object -First 1
            if ($mhas) {
              $mconv = New-Object System.Printing.Interop.PrintTicketConverter($Printer, $pq.ClientPrintSchemaVersion)
              $mh0 = $doc.PrinterSettings.GetHdevmode($doc.DefaultPageSettings)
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
                  # The Epson L3210 / L8050 drivers put the quality back to Standard whenever the paper type changes (read from the installed
                  # drivers), so a Matte or Glossy print came out at Standard even with Best picked. Set the quality again on top of the new paper.
                  if ($best -and -not $DyeSub) {
                    $rx = [xml]([IO.StreamReader]::new($mvt.GetXmlStream()).ReadToEnd())
                    $rq = $rx.SelectSingleNode("//*[local-name()='Feature' and @name='psk:PageOutputQuality']/*[local-name()='Option']")
                    if ($rq -and $rq.GetAttribute('name') -ne $best) {
                      $rq.SetAttribute('name', $best)
                      $rvt = $pq.MergeAndValidatePrintTicket($mvt, (New-Object System.Printing.PrintTicket((New-Object IO.MemoryStream (,[Text.Encoding]::UTF8.GetBytes($rx.OuterXml)))))).ValidatedPrintTicket
                      $rvx = [xml]([IO.StreamReader]::new($rvt.GetXmlStream()).ReadToEnd())
                      $rvq = $rvx.SelectSingleNode("//*[local-name()='Feature' and @name='psk:PageOutputQuality']/*[local-name()='Option']")
                      $rvm = $rvx.SelectSingleNode("//*[local-name()='Feature' and @name='psk:PageMediaType']/*[local-name()='Option']")
                      if ($rvq -and $rvq.GetAttribute('name') -eq $best -and $rvm -and $rvm.GetAttribute('name') -eq $MediaType) { $mvt = $rvt; & $addLog ('info|quality ' + $best + ' (set again after the paper type)') }
                    }
                  }
                  $mdm = $mconv.ConvertPrintTicketToDevMode($mvt, [System.Printing.Interop.BaseDevModeType]::UserDefault)
                  $mhd = [Runtime.InteropServices.Marshal]::AllocHGlobal($mdm.Length)
                  [Runtime.InteropServices.Marshal]::Copy($mdm, 0, $mhd, $mdm.Length)
                  $doc.PrinterSettings.SetHdevmode($mhd); $doc.DefaultPageSettings.SetHdevmode($mhd)
                  [Runtime.InteropServices.Marshal]::FreeHGlobal($mhd)
                  & $addLog ('info|mediaType ' + $MediaType)
                } else { & $addLog ('warn|Printer driver did not accept paper type "' + $MediaType + '".') }
              }
            }
          }
          break
        } catch {
          if ($ptTry -eq 0) { Start-Sleep -Milliseconds 200 }
          else { & $addLog ('info|print ticket not applied: ' + $_.Exception.Message) }
        }
      }
    }

    if ($PaperName) {
      $p = $doc.PrinterSettings.PaperSizes | Where-Object { $_.PaperName -eq $PaperName } | Select-Object -First 1
      if (-not $p) { $p = $doc.PrinterSettings.PaperSizes | Where-Object { $_.PaperName.Trim() -eq $PaperName.Trim() } | Select-Object -First 1 }
      if ($p) {
        $doc.DefaultPageSettings.PaperSize = $p
        $doc.PrinterSettings.DefaultPageSettings.PaperSize = $p
        try {
          $ph = $doc.PrinterSettings.GetHdevmode($doc.DefaultPageSettings)
          try {
            $doc.PrinterSettings.SetHdevmode($ph)
            $doc.DefaultPageSettings.SetHdevmode($ph)
          } finally { [void][PB4U.K32]::GlobalFree($ph) }
        } catch { }
        & $addLog ('info|paper set to ' + $p.PaperName + ' (RawKind=' + $p.RawKind + ')')
      } else {
        & $addLog ('warn|Requested paper "' + $PaperName + '" not found in driver; using "' + $doc.DefaultPageSettings.PaperSize.PaperName + '".')
      }
    }

    $customApplied = $false
    if ($CustomW -gt 0 -and $CustomH -gt 0 -and -not $PaperName) {
      try {
        $cq = (New-Object System.Printing.LocalPrintServer).GetPrintQueue($Printer)
        $cc = New-Object System.Printing.Interop.PrintTicketConverter($Printer, $cq.ClientPrintSchemaVersion)
        $ch = $doc.PrinterSettings.GetHdevmode($doc.DefaultPageSettings)
        $cp = [PB4U.K32]::GlobalLock($ch); $cn = ([PB4U.K32]::GlobalSize($ch)).ToUInt32()
        $cb = New-Object byte[] $cn
        [Runtime.InteropServices.Marshal]::Copy($cp, $cb, 0, $cn)
        [void][PB4U.K32]::GlobalUnlock($ch); [void][PB4U.K32]::GlobalFree($ch)
        $cwMic = [int]($CustomW * 254); $chMic = [int]($CustomH * 254)
        $cxml = '<psf:PrintTicket xmlns:psf="http://schemas.microsoft.com/windows/2003/08/printing/printschemaframework" xmlns:psk="http://schemas.microsoft.com/windows/2003/08/printing/printschemakeywords" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema" version="1"><psf:Feature name="psk:PageMediaSize"><psf:Option name="psk:CustomMediaSize"><psf:ScoredProperty name="psk:MediaSizeWidth"><psf:ParameterRef name="psk:PageMediaSizeMediaSizeWidth"/></psf:ScoredProperty><psf:ScoredProperty name="psk:MediaSizeHeight"><psf:ParameterRef name="psk:PageMediaSizeMediaSizeHeight"/></psf:ScoredProperty></psf:Option></psf:Feature><psf:ParameterInit name="psk:PageMediaSizeMediaSizeWidth"><psf:Value xsi:type="xsd:integer">__W__</psf:Value></psf:ParameterInit><psf:ParameterInit name="psk:PageMediaSizeMediaSizeHeight"><psf:Value xsi:type="xsd:integer">__H__</psf:Value></psf:ParameterInit></psf:PrintTicket>'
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
          $cur = $doc.DefaultPageSettings.PaperSize
          $np = New-Object System.Drawing.Printing.PaperSize($cur.PaperName, $CustomW, $CustomH)
          $np.RawKind = $cur.RawKind
          $doc.DefaultPageSettings.PaperSize = $np
          $customApplied = $true
          & $addLog ('info|custom paper ' + $CustomW + 'x' + $CustomH + ' (1/100 in) set on the driver')
        } else { & $addLog ('warn|Printer driver did not accept custom paper size (' + [Math]::Round($CustomW / 100, 2) + 'x' + [Math]::Round($CustomH / 100, 2) + ' in); printed using "' + $doc.DefaultPageSettings.PaperSize.PaperName + '". Set up this custom size in Configure printer if needed.') }
      } catch { & $addLog ('warn|Custom paper size could not be applied: ' + $_.Exception.Message) }
    }

    $applyBorderlessTicket = {
      try {
        $bq = (New-Object System.Printing.LocalPrintServer).GetPrintQueue($Printer)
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
            & $addLog 'info|borderless switched on'
          } else { & $addLog 'info|driver did not accept Borderless on this paper' }
        }
      } catch { & $addLog ('info|borderless not set: ' + $_.Exception.Message) }
    }
    if ($Borderless -and -not $DyeSub) { & $applyBorderlessTicket }
    elseif ($Borderless -and $Selphy) { & $applyBorderlessTicket }

    # DNP DS-RX1 / Unidrv dye-sub drivers (DSRX1.gpd): CUTTERCONTROL (CUT_2INCH vs CUT_STANDARD) and PrintMargin (MarginOff)
    # are standard Unidrv DOC_PROPERTY GPD features exposed in PrintCapabilities/PrintTicket XML. Only applied when the driver
    # explicitly lists those exact features; HiTi/Citizen/other dye-sub drivers without them keep DEVMODE untouched.
    if ($DyeSub -and -not $Selphy -and ($TwoUp -eq 0 -or $TwoUp -eq 1 -or $DyeSubBorderless)) {
      try {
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
              & $addLog ('info|dye-sub Unidrv ticket applied: ' + ($notes -join ', '))
            }
          }
        }
      } catch { & $addLog ('info|dye-sub Unidrv ticket skipped: ' + $_.Exception.Message) }
    }

    $l8050Mode = ''; $l8050Level = 2
    if ($l8050) {
      try {
        $xh = $doc.PrinterSettings.GetHdevmode($doc.DefaultPageSettings)
        $xp = [PB4U.K32]::GlobalLock($xh); $xn = ([PB4U.K32]::GlobalSize($xh)).ToUInt32()
        $xb = New-Object byte[] $xn
        [Runtime.InteropServices.Marshal]::Copy($xp, $xb, 0, $xn)
        [void][PB4U.K32]::GlobalUnlock($xh); [void][PB4U.K32]::GlobalFree($xh)
        if ($xn -ge 8192 -and [BitConverter]::ToUInt16($xb, 66) -eq 768 -and [BitConverter]::ToUInt16($xb, 68) -eq 220 -and [BitConverter]::ToUInt16($xb, 70) -eq 7972 -and $xb[7940] -le 2 -and $xb[7942] -le 1) {
          $l8050Mode = if ($xb[7942] -eq 1) { 'retain' } else { 'auto' }; $l8050Level = [int]$xb[7940]
          & $addLog ('info|Epson L8050 driver Borderless setting: ' + $(if ($l8050Mode -eq 'retain') { 'Retain Size' } else { 'Auto Expand, ' + @('Min', 'Med', 'Std')[$l8050Level] }))
        } else { & $addLog 'info|Epson L8050 driver settings have another layout than the one measured: Auto Expand, Std assumed' }
      } catch { & $addLog ('info|Epson L8050 Borderless setting not read: ' + $_.Exception.Message) }
    }

    $pbSplitLog = $addLog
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
    $state = @{ idx = 0 }
    $doc.add_PrintPage({
      param($sender, $e)
      $img = [System.Drawing.Image]::FromFile($files[$state.idx])
      try {
        if ($FitWidth) {
          $pa = $e.PageSettings.PrintableArea
          $w = [single]$pa.Width; $h = [single]($w * $img.Height / $img.Width)
          if ($pa.Height -gt 0 -and $h -gt $pa.Height) { $h = [single]$pa.Height; $w = [single]($h * $img.Width / $img.Height) }
          $e.Graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
          $e.Graphics.DrawImage($img, [single](($pa.Width - $w) / 2), [single]0, $w, $h)
          $state.idx++
          $e.HasMorePages = ($state.idx -lt $files.Count)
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
          $vis = $e.Graphics.VisibleClipBounds; $pa = $e.PageSettings.PrintableArea
          $paW = if (($pa.Width -gt $pa.Height) -ne $pageLandscape) { $pa.Height } else { $pa.Width }
          $paH = if (($pa.Width -gt $pa.Height) -ne $pageLandscape) { $pa.Width } else { $pa.Height }
          $clip = New-Object System.Drawing.RectangleF $vis.X, $vis.Y, ([Math]::Min($vis.Width, $paW)), ([Math]::Min($vis.Height, $paH))
          & $addLog ('info|sheet {0}x{1}, printable {2}x{3} at {4},{5}, hard margin {6},{7} (1/100 in)' -f $page.Width, $page.Height, $clip.Width, $clip.Height, $clip.X, $clip.Y, $hx, $hy)
          $aw = 0; $ah = 0
          if ($ActualW -gt 0 -and $ActualH -gt 0) { if ($pageLandscape) { $aw = $ActualH; $ah = $ActualW } else { $aw = $ActualW; $ah = $ActualH } }
          $fullBleed = ($clip.Width -ge $page.Width * 0.99 -and $clip.Height -ge $page.Height * 0.99) -or ($DyeSub -and $aw -le 0 -and $clip.Width -ge $page.Width * 0.92 -and $clip.Height -ge $page.Height * 0.92)
          if ($fullBleed) {
            if ($edgeScale -lt 1) { & $addLog ('info|Epson L3210 borderless: picture drawn at {0}% so the driver''s enlargement does not trim the edges' -f [Math]::Round($edgeScale * 100, 1)) }
            $shortU = [Math]::Min($page.Width, $page.Height); $longU = [Math]::Max($page.Width, $page.Height)
            if ($l8050 -and $aw -le 0 -and [Math]::Abs($shortU - 400) -le 3 -and [Math]::Abs($longU - 600) -le 3 -and [Math]::Abs(($page.Width / $page.Height) / ($img.Width / $img.Height) - 1) -le 0.04) {
              $encl = 3032 / 2880
              $um = $shortU / 101.6
              $bl = 0.5 * $um; $dyc = (18 / 720 * 25.4) * $um
              if ($l8050Mode -eq 'auto' -and $l8050Level -eq 1) { $encl = 2956 / 2880; $dyc = (9 / 720 * 25.4) * $um }
              elseif ($l8050Mode -eq 'auto' -and $l8050Level -eq 0) { $encl = 2920 / 2880; $dyc = (5 / 720 * 25.4) * $um }
              if ($pageLandscape) { $bl = 0.7 * $um; $bw = [single](($page.Width + 2 * $bl) / $encl); $bh = [single](($page.Height + 2 * $bl) / $encl); $cx = $page.Width / 2; $cy = $page.Height / 2 }
              else { $bw = [single](($page.Width + 2 * $bl) / $encl); $bh = [single](($page.Height + 2 * $bl) / $encl); $cx = $page.Width / 2; $cy = $page.Height / 2 - $dyc / $encl }
              if ($l8050Mode -eq 'retain' -and -not $pageLandscape) {
                $px = $shortU / 2880
                $rx0 = 76 * $px - $bl; $ry0 = 22 * $px - $bl
                & $addLog 'warn|The Epson L8050 driver is set to Retain Size (Printing preferences > Borderless > Settings), so the right and bottom edge of the print keep a white strip of about 3 mm. Choose Auto Expand with the slider on Std there.'
                & $drawCrisp ([single](-$hx + $rx0)) ([single](-$hy + $ry0)) ([single]($page.Width - $rx0)) ([single]($page.Height - $ry0))
              } else {
                & $addLog ('info|Epson L8050 borderless 4x6: picture drawn at {0}% across and {1}% along so the driver''s enlargement does not trim the edges' -f [Math]::Round($bw / $page.Width * 100, 1), [Math]::Round($bh / $page.Height * 100, 1))
                & $drawCrisp ([single](-$hx + $cx - $bw / 2)) ([single](-$hy + $cy - $bh / 2)) $bw $bh
              }
            } elseif ($DyeSub -and -not $Selphy -and $aw -le 0 -and $edgeScale -ge 1 -and $e.Graphics.DpiX -gt 0 -and $e.Graphics.DpiY -gt 0 -and [Math]::Abs($img.Width - $page.Width * $e.Graphics.DpiX / 100) -le 3 -and [Math]::Abs($img.Height - $page.Height * $e.Graphics.DpiY / 100) -le 3) {
              # A dye-sub page the booth drew at this sheet's own pixels (DNP, HiTi, Citizen...): one picture pixel on one printer dot,
              # no second resize (it used to be stretched from 1200x1800 onto the 1239x1845 DNP sheet, which softened every print).
              $kx = 100.0 / $e.Graphics.DpiX; $ky = 100.0 / $e.Graphics.DpiY
              $ox = [Math]::Round((-$hx + ($page.Width - $img.Width * $kx) / 2) / $kx) * $kx
              $oy = [Math]::Round((-$hy + ($page.Height - $img.Height * $ky) / 2) / $ky) * $ky
              $e.Graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::NearestNeighbor
              $e.Graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::Half
              $dst = New-Object System.Drawing.RectangleF ([single]$ox), ([single]$oy), ([single]($img.Width * $kx)), ([single]($img.Height * $ky))
              $src = New-Object System.Drawing.RectangleF 0, 0, ([single]$img.Width), ([single]$img.Height)
              $e.Graphics.DrawImage($img, $dst, $src, [System.Drawing.GraphicsUnit]::Pixel)
              & $addLog ('info|dye-sub page printed pixel for pixel ({0}x{1} at {2} dpi, no resize)' -f $img.Width, $img.Height, [Math]::Round($e.Graphics.DpiX))
            } elseif ($aw -le 0 -and [Math]::Abs(($page.Width / $page.Height) / ($img.Width / $img.Height) - 1) -le 0.04) {
              $bw = [single]($page.Width * $edgeScale); $bh = [single]($page.Height * $edgeScale)
              & $drawCrisp ([single](-$hx + ($page.Width - $bw) / 2)) ([single](-$hy + ($page.Height - $bh) / 2)) $bw $bh
            } else {
              if ($aw -gt 0) { $rs = [Math]::Min([Math]::Min($page.Width / $aw, $page.Height / $ah) * $edgeScale, 1.0); $w = [single]($aw * $rs); $h = [single]($ah * $rs) }
              else { $rs = [Math]::Min($page.Width / $img.Width, $page.Height / $img.Height) * $edgeScale; $w = [single]($img.Width * $rs); $h = [single]($img.Height * $rs) }
              & $drawCrisp ([single](-$hx + ($page.Width - $w) / 2)) ([single](-$hy + ($page.Height - $h) / 2)) $w $h
            }
          } else {
            $s = [Math]::Min($clip.Width / $img.Width, $clip.Height / $img.Height)
            $sc = [Math]::Max($clip.Width / $img.Width, $clip.Height / $img.Height)
            if ($customApplied -and ($s / $sc) -ge 0.95) {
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
      $state.idx++
      $e.HasMorePages = ($state.idx -lt $files.Count)
    })
    $doc.Print()
  } finally {
    try { $doc.Dispose() } catch { }
  }
  return @{ id = $req.id; ok = $true; logs = @($logs) }
}

function Handle-JobStatus($req) {
  $Printer = [string]$req.printer
  if (-not $Printer) { throw "Missing printer name" }
  $DocName = if ($req.docName) { [string]$req.docName } else { '' }
  $DoubleCheck = [bool]$req.doubleCheck

  $ps = New-Object System.Printing.LocalPrintServer
  $pq = $ps.GetPrintQueue($Printer)
  $pq.Refresh()

  $qStatusStr = [string]$pq.QueueStatus
  $printerBusy = [bool]($pq.IsPrinting -or $pq.IsBusy -or $pq.IsProcessing -or $pq.IsWarmingUp -or $pq.IsInitializing -or $pq.IsIOActive -or ($qStatusStr -match 'Printing|Busy|Processing|WarmingUp|Initializing|IOActive'))
  $queueFault = ''
  if ($pq.IsPaperJammed -or ($qStatusStr -match 'PaperJam')) { $queueFault = 'Paper jam' }
  elseif ($pq.IsOutOfPaper -or ($qStatusStr -match 'PaperOut')) { $queueFault = 'Out of paper' }
  elseif ($pq.HasPaperProblem -or ($qStatusStr -match 'PaperProblem')) { $queueFault = 'Paper problem' }
  elseif ($pq.IsDoorOpened -or ($qStatusStr -match 'DoorOpen')) { $queueFault = 'Printer cover open' }
  elseif ($pq.IsOutputBinFull -or ($qStatusStr -match 'OutputBinFull')) { $queueFault = 'Output tray full' }
  elseif ($pq.IsOffline -or ($qStatusStr -match 'Offline')) { $queueFault = 'Printer offline' }
  elseif ($pq.IsPaused -or ($qStatusStr -match 'Paused')) { $queueFault = 'Printer paused' }
  elseif ($pq.NeedUserIntervention -or ($qStatusStr -match 'UserIntervention')) { $queueFault = 'Printer needs attention' }
  elseif ($pq.IsServerUnknown -or ($qStatusStr -match 'NotAvailable|ServerUnknown')) { $queueFault = 'Printer unavailable' }
  elseif ($DoubleCheck -and ($pq.IsInError -or ($qStatusStr -match '\bError\b'))) { $queueFault = 'Printer reported an error' }

  $activeJobs = 0
  $matchingJobs = 0
  $printingJobs = 0
  $spoolingOnlyCount = 0
  $pagesPrinted = 0
  $jobFault = ''
  $jobStatusList = New-Object System.Collections.ArrayList

  $jobs = @()
  try { $jobs = @($pq.GetPrintJobInfoCollection()) } catch { $jobs = @() }
  foreach ($j in $jobs) {
    if ($null -eq $j) { continue }
    $isDone = [bool]($j.IsDeleted -or $j.IsDeleting -or $j.IsCompleted -or $j.IsRetained -or ($j.IsPrinted -and -not $j.IsPrinting))
    if ($isDone) { continue }
    $activeJobs++
    $jn = ''
    try { $jn = [string]$j.Name } catch { }
    if (-not $jn) { try { $jn = [string]$j.JobName } catch { } }
    if ($DocName -and $jn -and ($jn -like ('*' + $DocName + '*'))) { $matchingJobs++ }
    $js = ''
    try { $js = [string]$j.JobStatus } catch { }
    if ($js) { [void]$jobStatusList.Add($js) }
    try { if ($j.NumberOfPagesPrinted -gt $pagesPrinted) { $pagesPrinted = [int]$j.NumberOfPagesPrinted } } catch { }

    $jPrinting = [bool]($j.IsPrinting -or ($js -match 'Printing'))
    if ($jPrinting) { $printingJobs++ }
    elseif ([bool]($j.IsSpooling -or ($js -match 'Spooling|None|^$'))) { $spoolingOnlyCount++ }

    if (-not $jobFault) {
      if ($j.IsPaperOut -or ($js -match 'PaperOut')) { $jobFault = 'Out of paper' }
      elseif ($j.IsOffline -or ($js -match 'Offline')) { $jobFault = 'Printer offline' }
      elseif ($j.IsPaused -or ($js -match 'Paused')) { $jobFault = 'Print job paused' }
      elseif ($j.IsBlocked -or ($js -match 'Blocked')) { $jobFault = 'Print queue blocked' }
      elseif ($j.IsUserInterventionRequired -or ($js -match 'UserIntervention')) { $jobFault = 'Printer needs attention' }
      elseif ($j.IsInError -or ($js -match '\bError\b')) { $jobFault = 'Print job error' }
    }
  }

  $hasMatching = ($DocName -and $matchingJobs -gt 0)
  $numJobsProp = 0
  try { $numJobsProp = [int]$pq.NumberOfJobs } catch { }
  if ($activeJobs -eq 0 -and $DoubleCheck -and $numJobsProp -gt 0 -and $printerBusy) { $activeJobs = $numJobsProp }

  $state = 'idle'
  $errMsg = ''
  if ($jobFault) {
    $state = 'error'
    $errMsg = $jobFault
  } elseif (($activeJobs -gt 0 -or $printerBusy) -and $queueFault) {
    $state = 'error'
    $errMsg = $queueFault
  } elseif ($activeJobs -gt 0 -or $printerBusy) {
    $state = 'printing'
  }

  $spoolingOnly = [bool]($activeJobs -gt 0 -and $printingJobs -eq 0 -and -not $printerBusy -and $spoolingOnlyCount -ge $activeJobs)
  return @{
    id = $req.id
    ok = $true
    supported = $true
    state = $state
    jobs = $activeJobs
    matchingJobs = $matchingJobs
    hasMatching = [bool]$hasMatching
    printerBusy = $printerBusy
    spoolingOnly = $spoolingOnly
    printerStatus = $qStatusStr
    jobStatus = ($jobStatusList -join ', ')
    pagesPrinted = $pagesPrinted
    error = $errMsg
  }
}

function Handle-UsbPrintList($req) {
  if (-not ('PB4U.UsbPrint' -as [type])) { return @{ id = $req.id; ok = $true; devices = @() } }
  $devs = @([PB4U.UsbPrint]::ListDevices() | ForEach-Object { @{ path = $_.Path; vid = $_.Vid; pid = $_.Pid; serial = $_.Serial } })
  return @{ id = $req.id; ok = $true; devices = @($devs) }
}

function Handle-UsbPrintDnpStatus($req) {
  if (-not ('PB4U.UsbPrint' -as [type])) { throw 'USBPRINT_UNAVAILABLE' }
  $dp = if ($req.devicePath) { [string]$req.devicePath } else { '' }
  $vid = if ($req.vid) { [int]$req.vid } else { 0 }
  $pidv = if ($req.pid) { [int]$req.pid } else { 0 }
  $qt = if ($req.queryTimeoutMs) { [int]$req.queryTimeoutMs } else { 4000 }
  $r = [PB4U.UsbPrint]::DnpStatus($dp, $vid, $pidv, $qt)
  return @{ id = $req.id; ok = $true; devicePath = $r.DevicePath; statusRaw = $r.StatusRaw; freeBufRaw = $r.FreeBufRaw; mqtyRaw = $r.MqtyRaw; mediaRaw = $r.MediaRaw }
}

function Handle-UsbPrintDnpPrint($req) {
  if (-not ('PB4U.UsbPrint' -as [type])) { throw 'USBPRINT_UNAVAILABLE' }
  $dp = if ($req.devicePath) { [string]$req.devicePath } else { '' }
  $vid = if ($req.vid) { [int]$req.vid } else { 0 }
  $pidv = if ($req.pid) { [int]$req.pid } else { 0 }
  $files = [string[]]@($req.files | Where-Object { $_ })
  if ($files.Count -eq 0) { throw 'No pages to print.' }
  $pollMs = if ($null -ne $req.pollMs) { [int]$req.pollMs } else { 1000 }
  $busyMs = if ($req.busyTimeoutMs) { [int]$req.busyTimeoutMs } else { 90000 }
  $printMs = if ($req.printTimeoutMs) { [int]$req.printTimeoutMs } else { 120000 }
  $writeMs = if ($req.writeTimeoutMs) { [int]$req.writeTimeoutMs } else { 60000 }
  $settleMs = if ($null -ne $req.settleAfterMs) { [int]$req.settleAfterMs } else { 6000 }
  $qt = if ($req.queryTimeoutMs) { [int]$req.queryTimeoutMs } else { 4000 }
  $r = [PB4U.UsbPrint]::DnpPrint($dp, $vid, $pidv, $files, $pollMs, $busyMs, $printMs, $writeMs, $settleMs, $qt)
  return @{ id = $req.id; ok = $true; devicePath = $r.DevicePath; pages = $r.Pages; mqtyRaw = $r.MqtyRaw; lastStatus = $r.LastStatus }
}

function Handle-UsbRaw($req) {
  if (-not ('PB4U.UsbPrint' -as [type])) { throw 'USBPRINT_UNAVAILABLE' }
  $op = [string]$req.op
  if ($op -eq 'open') {
    $dp = if ($req.devicePath) { [string]$req.devicePath } else { '' }
    $r = [PB4U.UsbPrint]::RawOpen($dp, [int]$req.vid, [int]$req.pid, [int]$req.mi, [int]$req.protocol)
    return @{ id = $req.id; ok = $true; session = [int]$r[0]; devicePath = $r[1]; protocolBefore = [int]$r[2]; protocol = [int]$r[3] }
  }
  $ses = [int]$req.session
  if ($op -eq 'read') { return @{ id = $req.id; ok = $true; data = [PB4U.UsbPrint]::RawRead($ses, [int]$req.maxBytes, [int]$req.timeoutMs) } }
  if ($op -eq 'write') { return @{ id = $req.id; ok = $true; bytes = [PB4U.UsbPrint]::RawWrite($ses, [string]$req.file, [int]$req.timeoutMs) } }
  if ($op -eq 'close') { [PB4U.UsbPrint]::RawClose($ses); return @{ id = $req.id; ok = $true } }
  throw ('Unknown usbprint-raw step: ' + $op)
}

Send-Frame @{ ready = $true }

while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  $line = $line.Trim()
  if (-not $line) { continue }
  $req = $null
  try {
    $req = $line | ConvertFrom-Json
    $cmd = [string]$req.cmd
    if ($cmd -eq 'quit') { Send-Frame @{ id = $req.id; ok = $true }; break }
    elseif ($cmd -eq 'ping') { Send-Frame @{ id = $req.id; ok = $true; pong = $true } }
    elseif ($cmd -eq 'paper') { Send-Frame (Handle-Paper $req) }
    elseif ($cmd -eq 'caps') { Send-Frame (Handle-Caps $req) }
    elseif ($cmd -eq 'print') { Send-Frame (Handle-Print $req) }
    elseif ($cmd -eq 'job-status') { Send-Frame (Handle-JobStatus $req) }
    elseif ($cmd -eq 'usbprint-list') { Send-Frame (Handle-UsbPrintList $req) }
    elseif ($cmd -eq 'usbprint-dnp-status') { Send-Frame (Handle-UsbPrintDnpStatus $req) }
    elseif ($cmd -eq 'usbprint-dnp-print') { Send-Frame (Handle-UsbPrintDnpPrint $req) }
    elseif ($cmd -eq 'usbprint-raw') { Send-Frame (Handle-UsbRaw $req) }
    else { Send-Frame @{ id = $req.id; ok = $false; error = ('Unknown command: ' + $cmd) } }
  } catch {
    $rid = if ($req -and $null -ne $req.id) { $req.id } else { 0 }
    Send-Frame @{ id = $rid; ok = $false; error = [string]$_.Exception.Message; logs = @() }
  }
}
`;

/**
 * Creates a persistent warm Windows .NET print worker controller.
 * Safe to instantiate on any OS (all operations fail cleanly with unsupported on non-Windows).
 */
export function createWinPrintWorker({ logger = () => { }, bootTimeoutMs = 25000, preventSleep = false } = {}) {
  let proc = null;
  let scriptDir = '';
  let starting = null;
  let seq = 0;
  let buf = '';
  let inflight = null; // { id, resolve, reject, timer }
  let queue = Promise.resolve();
  let stopped = false;

  function cleanupDir(dir) {
    if (dir) rm(dir, { recursive: true, force: true }).catch(() => { });
  }

  function transportErr(msg) {
    const e = new Error(msg || 'Windows print worker unavailable');
    e.workerTransport = true;
    return e;
  }

  function reset(reason) {
    const oldProc = proc;
    const oldDir = scriptDir;
    proc = null;
    scriptDir = '';
    buf = '';
    if (inflight) {
      const cur = inflight;
      inflight = null;
      clearTimeout(cur.timer);
      cur.reject(transportErr(reason || 'Windows print worker stopped'));
    }
    if (oldProc) {
      try { oldProc.kill(); } catch { /* ignore */ }
    }
    if (oldDir) cleanupDir(oldDir);
  }

  function handleLine(line, onReady) {
    if (!line.startsWith(FRAME_PREFIX)) return;
    let msg = null;
    try { msg = JSON.parse(line.slice(FRAME_PREFIX.length)); } catch { return; }
    if (msg && msg.ready) {
      if (onReady) onReady();
      return;
    }
    if (inflight && msg && Number(msg.id) === inflight.id) {
      const cur = inflight;
      inflight = null;
      clearTimeout(cur.timer);
      cur.resolve(msg);
    }
  }

  async function ensureStarted() {
    if (!IS_WIN) throw transportErr('Persistent Windows print worker is Windows-only.');
    if (stopped) throw transportErr('Windows print worker is stopped.');
    if (proc && !proc.killed && proc.exitCode === null) return;
    if (starting) return starting;

    starting = (async () => {
      const dir = await mkdtemp(join(tmpdir(), 'pb4u-wpw-'));
      const ps1 = join(dir, 'print-worker.ps1');
      await writeFile(ps1, withSingleBom(WIN_PRINT_WORKER_PS), 'utf8');

      let readyResolve = null;
      let readyReject = null;
      const readyP = new Promise((res, rej) => { readyResolve = res; readyReject = rej; });
      let readyDone = false;
      const markReady = () => { if (!readyDone) { readyDone = true; readyResolve(); } };
      const failReady = (err) => { if (!readyDone) { readyDone = true; readyReject(err); } };

      const childEnv = preventSleep ? { ...process.env, PB4U_PREVENT_SLEEP: '1' } : process.env;
      const child = spawn('powershell.exe', [...PS_ARGS, '-File', ps1], { windowsHide: true, env: childEnv });
      proc = child;
      scriptDir = dir;
      buf = '';
      let stderrTail = '';

      child.stdout.on('data', (chunk) => {
        if (proc !== child) return;
        buf += chunk.toString('utf8');
        let nl;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl).replace(/\r$/, '');
          buf = buf.slice(nl + 1);
          handleLine(line, markReady);
        }
      });
      child.stderr.on('data', (chunk) => {
        stderrTail = (stderrTail + chunk.toString('utf8')).slice(-600);
      });
      child.on('error', (err) => {
        failReady(transportErr('Print worker spawn error: ' + (err && err.message || err)));
        if (proc === child) reset('Print worker spawn error: ' + (err && err.message || err));
      });
      child.on('close', (code) => {
        failReady(transportErr('Print worker exited during start (code ' + code + (stderrTail ? ': ' + stderrTail.trim() : '') + ')'));
        if (proc === child) reset('Print worker exited (code ' + code + ')');
      });

      const bootTimer = setTimeout(() => {
        failReady(transportErr('Print worker start timeout'));
        if (proc === child) reset('Print worker start timeout');
      }, Math.max(3000, Number(bootTimeoutMs) || 25000));

      try {
        await readyP;
        logger('Windows warm print worker ready.');
      } finally {
        clearTimeout(bootTimer);
      }
    })().finally(() => { starting = null; });

    return starting;
  }

  function callWorker(payload, timeoutMs = 60000) {
    const runOne = async () => {
      await ensureStarted();
      if (!proc || !proc.stdin || proc.stdin.destroyed) throw transportErr('Print worker stdin unavailable');
      const id = ++seq;
      const req = { ...payload, id };
      return await new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          if (inflight && inflight.id === id) {
            reset('Print worker timed out on ' + payload.cmd);
          }
        }, Math.max(1000, Number(timeoutMs) || 60000));
        inflight = { id, resolve, reject, timer };
        try {
          proc.stdin.write(JSON.stringify(req) + '\n', 'utf8');
        } catch (err) {
          reset('Print worker write failed: ' + (err && err.message || err));
        }
      });
    };
    const next = queue.then(runOne, runOne);
    queue = next.catch(() => { });
    return next;
  }

  return {
    isRunning: () => !!(proc && !proc.killed && proc.exitCode === null),
    warm() {
      if (!IS_WIN || stopped) return Promise.resolve(false);
      return ensureStarted().then(() => true).catch((e) => {
        logger('Windows warm print worker failed to pre-warm (will retry / fallback): ' + (e && e.message || e));
        return false;
      });
    },
    async ping(timeoutMs = 10000) {
      const r = await callWorker({ cmd: 'ping' }, timeoutMs);
      return !!(r && r.ok && r.pong);
    },
    async paperSizes(printer, timeoutMs = 15000) {
      const r = await callWorker({ cmd: 'paper', printer }, timeoutMs);
      if (!r || !r.ok) throw new Error((r && r.error) || 'Paper query failed');
      return { def: r.def || null, sizes: Array.isArray(r.sizes) ? r.sizes : [] };
    },
    async printerCaps(printer, timeoutMs = 15000) {
      const r = await callWorker({ cmd: 'caps', printer }, timeoutMs);
      if (!r || !r.ok) throw new Error((r && r.error) || 'Caps query failed');
      return { borderless: !!r.borderless, mediaTypes: Array.isArray(r.mediaTypes) ? r.mediaTypes : [] };
    },
    async print(opts, timeoutMs = 90000) {
      const r = await callWorker({ cmd: 'print', ...opts }, timeoutMs);
      if (!r || !r.ok) throw new Error((r && r.error) || 'Print failed');
      return { logs: Array.isArray(r.logs) ? r.logs : [] };
    },
    async jobStatus(printer, { docName = '', doubleCheck = false } = {}, timeoutMs = 8000) {
      const r = await callWorker({ cmd: 'job-status', printer, docName, doubleCheck: !!doubleCheck }, timeoutMs);
      if (!r || !r.ok) throw new Error((r && r.error) || 'Job status query failed');
      return {
        supported: r.supported !== false,
        state: r.state || 'unknown',
        jobs: Number(r.jobs) || 0,
        matchingJobs: Number(r.matchingJobs) || 0,
        hasMatching: !!r.hasMatching,
        printerBusy: !!r.printerBusy,
        spoolingOnly: !!r.spoolingOnly,
        printerStatus: String(r.printerStatus || ''),
        jobStatus: String(r.jobStatus || ''),
        pagesPrinted: Number(r.pagesPrinted) || 0,
        error: String(r.error || '')
      };
    },
    async usbPrintList(timeoutMs = 10000) {
      const r = await callWorker({ cmd: 'usbprint-list' }, timeoutMs);
      if (!r || !r.ok) throw new Error((r && r.error) || 'USB printer enumeration failed');
      return Array.isArray(r.devices) ? r.devices : [];
    },
    async usbPrintDnpStatus({ devicePath = '', vid = 0, pid = 0, queryTimeoutMs = 4000 } = {}, timeoutMs = 20000) {
      const r = await callWorker({ cmd: 'usbprint-dnp-status', devicePath, vid, pid, queryTimeoutMs }, timeoutMs);
      if (!r || !r.ok) throw new Error((r && r.error) || 'USB DNP status failed');
      return { devicePath: r.devicePath || '', statusRaw: r.statusRaw || '', freeBufRaw: r.freeBufRaw || '', mqtyRaw: r.mqtyRaw || '', mediaRaw: r.mediaRaw || '' };
    },
    async usbPrintDnpPrint({ devicePath = '', vid = 0, pid = 0, files = [], pollMs = 1000, busyTimeoutMs = 90000, printTimeoutMs = 120000, writeTimeoutMs = 60000, settleAfterMs = 6000, queryTimeoutMs = 4000 } = {}, timeoutMs = 240000) {
      const r = await callWorker({ cmd: 'usbprint-dnp-print', devicePath, vid, pid, files, pollMs, busyTimeoutMs, printTimeoutMs, writeTimeoutMs, settleAfterMs, queryTimeoutMs }, Math.max(timeoutMs, (busyTimeoutMs || 90000) + (printTimeoutMs || 120000) + 30000));
      if (!r || !r.ok) throw new Error((r && r.error) || 'USB DNP print failed');
      return { devicePath: r.devicePath || '', pages: Number(r.pages) || files.length, mqtyRaw: r.mqtyRaw || '', lastStatus: Number(r.lastStatus) };
    },
    // Raw two-way session with a USB printer through Windows' own usbprint.sys (Canon SELPHY). Every step is its own short worker call.
    async usbRawOpen({ devicePath = '', vid = 0, pid = 0, mi = 0, protocol = 2 } = {}, timeoutMs = 25000) {
      const r = await callWorker({ cmd: 'usbprint-raw', op: 'open', devicePath, vid, pid, mi, protocol }, timeoutMs);
      if (!r || !r.ok) throw new Error((r && r.error) || 'USB printer open failed');
      return { session: Number(r.session), devicePath: r.devicePath || '', protocolBefore: Number(r.protocolBefore), protocol: Number(r.protocol) };
    },
    async usbRawRead(session, { maxBytes = 512, timeoutMs = 2000 } = {}) {
      const r = await callWorker({ cmd: 'usbprint-raw', op: 'read', session, maxBytes, timeoutMs }, timeoutMs + 10000);
      if (!r || !r.ok) throw new Error((r && r.error) || 'USB printer read failed');
      return r.data ? Buffer.from(String(r.data), 'base64') : null;
    },
    async usbRawWrite(session, file, { timeoutMs = 60000 } = {}) {
      const r = await callWorker({ cmd: 'usbprint-raw', op: 'write', session, file, timeoutMs }, timeoutMs + 120000);
      if (!r || !r.ok) throw new Error((r && r.error) || 'USB printer write failed');
      return Number(r.bytes) || 0;
    },
    async usbRawClose(session) {
      const r = await callWorker({ cmd: 'usbprint-raw', op: 'close', session }, 15000);
      return !!(r && r.ok);
    },
    stop() {
      stopped = true;
      if (proc && proc.stdin && !proc.stdin.destroyed) {
        try { proc.stdin.write(JSON.stringify({ id: ++seq, cmd: 'quit' }) + '\n', 'utf8'); } catch { /* ignore */ }
      }
      reset('Stopped');
    }
  };
}
