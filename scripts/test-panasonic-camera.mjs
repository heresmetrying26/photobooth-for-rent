// Panasonic Lumix over USB in the Windows camera part (tools/print-helper/camera-worker.ps1), against a stand-in camera.
// The real C# is compiled with a fake S5II behind it (no camera, no Windows camera driver) and driven over the same socket
// protocol the app uses: open, frame, capture, live off, quit. The stand-in answers the way the research on a real S5II says
// the camera does (github.com/a-riceeater/lumix-photobooth, libgphoto2): photos wait in the camera's memory under handle
// 0x12345678 as a queue, an empty queue answers InvalidParameter, live view pictures carry a header before the JPEG, and a
// camera that cannot focus answers the shutter with OK and then sends nothing.
//
//   node scripts/test-panasonic-camera.mjs      exit 1 on a problem (Windows only; about 30 s)
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const WORKER = join(ROOT, 'tools', 'print-helper', 'camera-worker.ps1');
let bad = 0;
const fail = (m) => { bad++; console.error('FAIL: ' + m); };
const ok = (c, m) => { if (c) console.log('  ok  ' + m); else fail(m); };

const src = readFileSync(WORKER, 'utf8');
// Never sent to a Lumix: format card, power, firmware update.
for (const op of ['0x9406', '0x940D', '0x9606', '0x9607']) ok(!new RegExp('ptp\\.Op\\w*\\(' + op, 'i').test(src), 'the camera part never sends ' + op);

if (process.platform !== 'win32') { console.log('(not Windows: skipped the stand-in camera run)'); process.exit(bad ? 1 : 0); }

const m = src.match(/\$cs = @'\r?\n([\s\S]*?)\r?\n'@/);
if (!m) { console.error('FAIL: could not find the C# part in camera-worker.ps1'); process.exit(1); }

const FAKE = String.raw`
namespace FakeCam
{
    using System;
    using System.Collections.Generic;
    using System.Diagnostics;
    using System.Text;
    using Pb4uCam;

    public static class Setup
    {
        public static void Install()
        {
            Worker.NewPtp = delegate { return new Pana(); };
            Worker.ListDevs = delegate {
                var l = new List<DevInfo>();
                var d = new DevInfo();
                d.Id = "\\\\?\\usb#vid_04da&pid_2382#0001#{6ac27878-a6fa-4155-ba85-f98f491d4f33}"; d.Name = "DC-S5M2"; d.Maker = "Panasonic";
                l.Add(d);
                return l;
            };
            Worker.UsbDevs = delegate { return new List<UsbDev>(); };
            Worker.OpenApps = delegate { return new List<string>(); };
        }
    }

    public class Item { public byte[] Data; public ushort Fmt; public long ReadyAt; }

    // A Lumix S5II in USB Mode PC(Tether), as far as the booth sees it.
    public class Pana : Ptp
    {
        public static string Mode = "normal";
        public static int Target, Quality, Refused;
        public static int LvW, LvH;
        public static bool Live, Session;
        public static List<string> Calls = new List<string>();
        public static List<Item> Queue = new List<Item>();
        public static Stopwatch Clock = Stopwatch.StartNew();
        static long liveAt, shotAt = -100000;
        public static byte[] LvJpeg = Jpeg(0xDB, 5000, 7), Photo = Jpeg(0xE1, 300000, 9), Old = Jpeg(0xE0, 1000, 3), Raw = Fill(2000000, 0x49);

        static byte[] Fill(int n, byte v) { var b = new byte[n]; for (int i = 0; i < n; i++) b[i] = v; return b; }
        static byte[] Jpeg(byte marker, int n, byte v) { return Cat(new byte[] { 0xFF, 0xD8, 0xFF, marker }, Fill(n, v), new byte[] { 0xFF, 0xD9 }); }
        static byte[] Cat(params byte[][] parts) { int n = 0; foreach (var p in parts) n += p.Length; var b = new byte[n]; int o = 0; foreach (var p in parts) { Array.Copy(p, 0, b, o, p.Length); o += p.Length; } return b; }
        static byte[] U16(int v) { return new byte[] { (byte)v, (byte)(v >> 8) }; }
        static byte[] U32(uint v) { return new byte[] { (byte)v, (byte)(v >> 8), (byte)(v >> 16), (byte)(v >> 24) }; }
        static int R16(byte[] d, int i) { return d[i] | (d[i + 1] << 8); }
        static byte[] Pstr(string s) { if (s == "") return new byte[] { 0 }; var t = Encoding.Unicode.GetBytes(s + "\0"); return Cat(new byte[] { (byte)(s.Length + 1) }, t); }
        static byte[] Arr16(int[] a) { var parts = new List<byte[]>(); parts.Add(U32((uint)a.Length)); foreach (int v in a) parts.Add(U16(v)); return Cat(parts.ToArray()); }

        public static void Reset(string mode)
        {
            Mode = mode; Calls.Clear(); Queue.Clear(); Live = false; Session = false; Refused = 0;
            Target = 0; Quality = mode == "rawcard" || mode == "rawfirst" ? 4 : 1; LvW = 640; LvH = 480;
            if (mode == "rawcard") { var it = new Item(); it.Data = Old; it.Fmt = 0x3801; it.ReadyAt = 0; Queue.Add(it); }
        }
        public static string Report()
        {
            return "target=" + Target + " quality=" + Quality + " lv=" + LvW + "x" + LvH + " live=" + Live + " session=" + Session + " queue=" + Queue.Count + " calls=" + string.Join(",", Calls.ToArray());
        }
        static void Note(ushort code, uint[] ps) { Calls.Add(code.ToString("X4") + (ps.Length > 0 ? ":" + ps[0].ToString("X") : "")); }
        static bool Ready() { return Queue.Count > 0 && Queue[0].ReadyAt <= Clock.ElapsedMilliseconds; }

        public override void Open(string id) { Calls.Add("open"); }
        public override void Close() { Calls.Add("close"); }
        public override List<uint> DriverVendorOps() { return new List<uint>(new uint[] { 0x9102, 0x9103, 0x9402, 0x9403, 0x9404, 0x940A, 0x940B, 0x9412, 0x9414, 0x9415, 0x9706 }); }
        public override uint OpP(ushort code, out uint[] answer, params uint[] ps) { answer = new uint[0]; return Op(code, ps); }

        public override uint Op(ushort code, params uint[] ps)
        {
            Note(code, ps);
            long now = Clock.ElapsedMilliseconds;
            switch (code)
            {
                case 0x9102: if (Mode == "storage") return 0x2005; Session = true; return OK;
                case 0x9103: Session = false; return OK;
                case 0x9412: if (ps[0] == 0x0D000010) { Live = true; liveAt = now; } else Live = false; return OK;
                case 0x9404:
                    if (ps.Length == 0 || ps[0] != 0x03000011) return 0x201D;
                    if (Mode == "rawcard" && Refused == 0) { Refused++; return 0x2002; }
                    shotAt = now;
                    if (Mode == "nofocus") return OK;   // no focus: "OK", then nothing
                    bool rawToo = Quality == 4 || Quality == 5, rawFirst = Mode == "rawfirst";
                    if (rawToo && rawFirst) { var r0 = new Item(); r0.Data = Raw; r0.Fmt = 0x3800; r0.ReadyAt = now + 300; Queue.Add(r0); }
                    var j = new Item(); j.Data = Photo; j.Fmt = 0x3801; j.ReadyAt = now + (rawFirst ? 700 : 300); Queue.Add(j);
                    if (rawToo && !rawFirst) { var r = new Item(); r.Data = Raw; r.Fmt = 0x3800; r.ReadyAt = now + 700; Queue.Add(r); }
                    return OK;
                case 0x9406: case 0x940D: case 0x9606: case 0x9607: Calls.Add("FORBIDDEN"); return OK;
                default: return 0x2005;
            }
        }

        public override uint OpRead(ushort code, out byte[] data, params uint[] ps)
        {
            Note(code, ps);
            data = new byte[0];
            long now = Clock.ElapsedMilliseconds;
            uint p1 = ps.Length > 0 ? ps[0] : 0;
            switch (code)
            {
                case 0x1001:
                    data = Cat(U16(100), U32(0x1C), U16(100), Pstr(""), U16(0),
                        Arr16(new int[] { 0x1001, 0x1002, 0x1003, 0x1004, 0x1008, 0x1009, 0x101B, 0x9102, 0x9103, 0x9107, 0x9401, 0x9402, 0x9403, 0x9404, 0x9405, 0x940A, 0x940B, 0x9412, 0x9414, 0x9415, 0x9706 }),
                        Arr16(new int[] { 0xC101, 0xC108, 0xC109 }), Arr16(new int[] { 0x5001 }), Arr16(new int[] { 0x3801 }), Arr16(new int[] { 0x3801 }),
                        Pstr("Panasonic"), Pstr("DC-S5M2"), Pstr("3.7"), Pstr("X1234"));
                    return OK;
                case 0x1015: data = new byte[] { 80 }; return OK;
                case 0x940A:
                    if (Mode == "storage") return 0x2005;
                    data = Cat(U32(0x08000091), U32(2), U16(Target)); return OK;
                case 0x9402:
                    if (p1 == 0x020000A0)
                    {
                        var inner = Cat(U32(0x020000A1), U32(2), U16(7), U32(0x020000A2), U32(2), U16(Quality));
                        data = Cat(U32(0x020000A0), U32((uint)inner.Length), inner); return OK;
                    }
                    return 0x201D;
                case 0x9414:
                    if (p1 == 0x0D800012)
                    {
                        var sizes = Cat(U16(480), U16(640), U16(0x20), U16(30), U16(640), U16(960), U16(0x15E), U16(30), U16(856), U16(1280), U16(0x2BC), U16(30), U16(1080), U16(1920), U16(0x400), U16(30));
                        data = Cat(U32(0x0D800012), U32((uint)(4 + sizes.Length)), U16(4), U16(8), sizes); return OK;
                    }
                    if (p1 == 0x0D800011) { data = Cat(U32(0x0D800011), U32(8), U16(LvH), U16(LvW), U16(0x20), U16(30)); return OK; }
                    return 0x201D;
                case 0x9706:
                    if (!Live || now - liveAt < 150 || now - shotAt < 250) return BUSY;
                    // Header blocks, a histogram holding stray FF D8 FF bytes, then the JPEG at offset 244 up to the end.
                    var head = Cat(U32(0x17000000), U32(4), new byte[4],
                        U32(0x17000001), U32(8), new byte[] { 1, 0, 1, 0 }, U32(244),
                        U32(0x17000002), U32(8), new byte[] { 1, 0, 1, 0 }, U32((uint)LvJpeg.Length + 12),
                        U32(0x17000003), U32(16), new byte[] { 0xFF, 0xD8, 0xFF, 0xE0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12 });
                    data = Cat(head, new byte[244 - head.Length], LvJpeg);
                    return OK;
                case 0x1008:
                    if (p1 != 0x12345678 || !Ready()) return 0x201D;
                    data = Cat(U32(0x00010001), U16(Queue[0].Fmt), U16(0), U32((uint)Queue[0].Data.Length), new byte[40], U32(0), U32(0), U32(0), Pstr(Queue[0].Fmt == 0x3801 ? "CARDLESS.JPG" : "CARDLESS.RW2"), Pstr(""), Pstr(""), Pstr(""));
                    return OK;
                case 0x1009:
                    if (p1 != 0x12345678 || !Ready()) return 0x201D;
                    data = Queue[0].Data; Queue.RemoveAt(0); return OK;
                default: return 0x2005;
            }
        }

        public override uint OpWrite(ushort code, byte[] data, params uint[] ps)
        {
            Note(code, ps);
            switch (code)
            {
                case 0x940B:
                    if (Mode == "storage") return 0x2005;
                    if (data.Length < 10 || data[0] != 0x91 || data[3] != 0x08 || data[4] != 2) return 0x201D;
                    Target = R16(data, 8); Calls.Add("940B=" + Target); return OK;
                case 0x9403:
                    if (ps.Length == 0 || ps[0] != 0x020000A2 || data.Length < 10 || data[4] != 2) return 0x201D;
                    if (Mode == "rawfirst") return 0x2005;   // a body that won't take the quality from the computer
                    Quality = R16(data, 8); Calls.Add("9403=" + Quality); return OK;
                case 0x9415:
                    if (data.Length != 16) return 0x201D;
                    LvH = R16(data, 8); LvW = R16(data, 10); Calls.Add("9415=" + LvW + "x" + LvH); return OK;
                default: return 0x2005;
            }
        }
    }
}
`;

const MODES = ['normal', 'rawcard', 'rawfirst', 'nofocus', 'storage'];
const HARNESS = `param([int]$Port, [string]$Dir)
$ErrorActionPreference = 'Stop'
$cs = [IO.File]::ReadAllText((Join-Path $Dir 'worker.cs')) + "\`n" + [IO.File]::ReadAllText((Join-Path $Dir 'fake.cs'))
$ev = $null
Add-Type -TypeDefinition $cs -Language CSharp -ErrorVariable ev -ErrorAction SilentlyContinue
if ($ev) { $ev | ForEach-Object { Write-Output ("COMPILE " + $_.ToString()) }; exit 2 }
[FakeCam.Setup]::Install()
foreach ($m in @(${MODES.map((x) => "'" + x + "'").join(',')})) {
  [FakeCam.Pana]::Reset($m)
  [Pb4uCam.Worker]::Run($Port)
  Write-Output ("REPORT " + $m + " " + [FakeCam.Pana]::Report())
}
`;

const dir = mkdtempSync(join(tmpdir(), 'pb4u-panatest-'));
writeFileSync(join(dir, 'worker.cs'), m[1], 'utf8');
writeFileSync(join(dir, 'fake.cs'), FAKE, 'utf8');
writeFileSync(join(dir, 'harness.ps1'), '﻿' + HARNESS, 'utf8');

// ---------- the socket side, as lib/helper.mjs speaks it ----------
const conns = [];
let connWait = null;
const server = createServer((sock) => { if (connWait) { const w = connWait; connWait = null; w(sock); } else conns.push(sock); });
const port = await new Promise((res) => server.listen(0, '127.0.0.1', () => res(server.address().port)));
const nextConn = () => (conns.length ? Promise.resolve(conns.shift()) : new Promise((res) => { connWait = res; }));

let out = '';
const reports = {};
let reportWait = null;
const proc = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', join(dir, 'harness.ps1'), '-Port', String(port), '-Dir', dir], { windowsHide: true });
let partial = '';
const onOut = (d) => {
  out += d;
  const lines = (partial + String(d)).split(/\r?\n/);
  partial = lines.pop();   // a long line can arrive in pieces: only whole lines count
  for (const line of lines) {
    const r = line.match(/^REPORT (\w+) (.*)$/);
    if (r) { reports[r[1]] = r[2]; if (reportWait && reportWait.mode === r[1]) { const w = reportWait; reportWait = null; w.res(r[2]); } }
  }
};
proc.stdout.on('data', onOut);
proc.stderr.on('data', (d) => { out += d; });
let exited = false;
proc.on('close', () => { exited = true; if (reportWait) { const w = reportWait; reportWait = null; w.res(null); } if (connWait) { const w = connWait; connWait = null; w(null); } });
const killer = setTimeout(() => { try { proc.kill(); } catch { /* gone */ } }, 180000);

function client(sock) {
  let buf = Buffer.alloc(0), wait = null, seq = 0;
  sock.on('data', (d) => {
    buf = Buffer.concat([buf, d]);
    for (;;) {
      const nl = buf.indexOf(10);
      if (nl < 0 || !wait) return;
      const head = buf.subarray(0, nl).toString().trim().split(' ');
      const len = Number(head[3]) || 0;
      if (buf.length < nl + 1 + len) return;
      const body = Buffer.from(buf.subarray(nl + 1, nl + 1 + len));
      buf = buf.subarray(nl + 1 + len);
      const w = wait; wait = null;
      w({ status: head[1], kind: head[2], body, text: body.toString('utf8') });
    }
  });
  let broken = null, failWait = null;
  sock.on('error', (e) => { broken = e; if (failWait) { const f = failWait; failWait = null; f(e); } });
  sock.on('close', () => { if (!broken) broken = new Error('the camera part closed the connection'); if (failWait) { const f = failWait; failWait = null; f(broken); } });
  return {
    call(cmd, arg = '', ms = 30000) {
      const id = String(++seq);
      return new Promise((res, rej) => {
        if (broken) return rej(new Error(cmd + ': ' + broken.message));
        const t = setTimeout(() => rej(new Error('no answer to ' + cmd)), ms);
        failWait = (e) => { clearTimeout(t); wait = null; rej(new Error(cmd + ': ' + e.message)); };
        wait = (r) => { clearTimeout(t); failWait = null; res(r); };
        sock.write(id + ' ' + cmd + (arg ? ' ' + arg : '') + '\n');
      });
    },
    async quit(mode) {
      const rep = new Promise((res) => { reportWait = { mode, res }; if (reports[mode]) { reportWait = null; res(reports[mode]); } });
      sock.write('99 quit\n');
      const r = await rep;
      sock.destroy();
      return r;
    }
  };
}
const isJpeg = (b) => b.length > 4 && b[0] === 0xFF && b[1] === 0xD8 && b[b.length - 2] === 0xFF && b[b.length - 1] === 0xD9;
const field = (rep, k) => { const x = (rep || '').match(new RegExp('(?:^| )' + k + '=(\\S*)')); return x ? x[1] : null; };
const calls = (rep) => (field(rep, 'calls') || '').split(',');

try {
  // 1. A normal S5II: Standard JPEG, saving to the card, small live view.
  {
    console.log('S5II, laptop only:');
    const sock = await nextConn();
    if (!sock) throw new Error('the stand-in never connected');
    const c = client(sock);
    const o = await c.call('open', '');
    ok(o.status === 'OK' && o.kind === 'J', 'open answers OK (' + o.status + ' ' + o.text.slice(0, 160) + ')');
    const info = o.status === 'OK' ? JSON.parse(o.text) : {};
    ok(info.brand === 'panasonic' && info.name === 'Lumix S5II', 'it is a Panasonic, named Lumix S5II (' + info.brand + ', ' + info.name + ')');
    ok(/computer only/.test(info.note || '') && /JPEG Fine/.test(info.note || ''), 'set to the computer only + JPEG Fine (note: ' + info.note + ')');
    const f1 = await c.call('frame');
    ok(f1.status === 'OK' && f1.kind === 'B' && isJpeg(f1.body) && f1.body.length === 5006, 'live view gives the JPEG after the header, not the stray bytes in it (' + f1.status + ' ' + f1.body.length + ' B)');
    const f2 = await c.call('frame');
    ok(f2.status === 'OK' && f2.kind === 'B' && isJpeg(f2.body), 'a second live view picture comes');
    const t0 = Date.now();
    const cap = await c.call('capture');
    ok(cap.status === 'OK' && cap.kind === 'B' && cap.body.length === 300006 && cap.body[3] === 0xE1, 'capture gives the full photo from the camera memory (' + cap.status + ' ' + cap.body.length + ' B, ' + (Date.now() - t0) + ' ms) ' + (cap.status !== 'OK' ? cap.text : ''));
    const f3 = await c.call('frame');
    ok(f3.status === 'OK' && isJpeg(f3.body), 'live view goes on after the photo');
    const lo = await c.call('live', 'off');
    ok(lo.status === 'OK', 'live view off');
    const rep = await c.quit('normal');
    ok(!!rep, 'the stand-in reported back');
    const cl = calls(rep);
    ok(cl.includes('940B=1'), 'photos were sent to the computer (target 1)');
    ok(cl.includes('9403=0'), 'Standard JPEG was set to Fine');
    ok(cl.includes('9415=1280x856'), 'live view set to the biggest size up to 1280 wide (1280x856, not 1920)');
    ok(field(rep, 'target') === '0' && field(rep, 'quality') === '1', 'on close the camera saves to its card again with its own quality (' + field(rep, 'target') + ', ' + field(rep, 'quality') + ')');
    ok(field(rep, 'session') === 'False' && cl.includes('9102:10001') && cl.includes('9103:10001'), 'Panasonic session opened and closed');
    ok(field(rep, 'live') === 'False', 'live view is off after close');
    ok(!cl.includes('FORBIDDEN'), 'no format / power / firmware command');
  }

  // 2. RAW + JPEG with the SD card backup on, a photo left in memory, a shutter refused once.
  {
    console.log('S5II, RAW + JPEG, SD card backup on:');
    const sock = await nextConn();
    const c = client(sock);
    const o = await c.call('open', 'saveToCard');
    const info = o.status === 'OK' ? JSON.parse(o.text) : {};
    ok(o.status === 'OK' && /SD card too/.test(info.note || ''), 'open with the card backup: computer + card (' + o.status + ' ' + (info.note || o.text) + ')');
    await c.call('frame');
    const t0 = Date.now();
    const cap = await c.call('capture');
    const took = Date.now() - t0;
    ok(cap.status === 'OK' && cap.body.length === 300006 && cap.body[3] === 0xE1, 'capture gives this photo, not the one left in memory (' + cap.status + ' ' + cap.body.length + ' B) ' + (cap.status !== 'OK' ? cap.text : ''));
    ok(took >= 1000, 'a shutter refused once is asked again after 1 s (' + took + ' ms)');
    const until = Date.now() + 1800;
    while (Date.now() < until) await c.call('frame');
    const rep = await c.quit('rawcard');
    const cl = calls(rep);
    ok(cl.includes('940B=2'), 'photos to the computer + card (target 2)');
    ok(!cl.some((x) => x.startsWith('9403=')), 'RAW + Fine is left as it is when the card keeps the RAW');
    ok(field(rep, 'queue') === '0', 'the RAW was fetched out of the camera memory between frames (queue ' + field(rep, 'queue') + ')');
    ok(cl.filter((x) => x === '1009:12345678').length === 3, 'three files fetched: the old one, the JPEG, the RAW');
    ok(field(rep, 'target') === '0', 'the camera saves to its card again after close');
  }

  // 3. RAW + JPEG it won't change, card backup off, RAW handed over before the JPEG.
  {
    console.log('S5II, RAW + JPEG it keeps, RAW first:');
    const sock = await nextConn();
    const c = client(sock);
    const o = await c.call('open', '');
    ok(o.status === 'OK', 'open answers OK when the camera refuses the quality change (' + o.status + ' ' + o.text.slice(0, 80) + ')');
    await c.call('frame');
    const cap = await c.call('capture');
    ok(cap.status === 'OK' && cap.body.length === 300006 && cap.body[3] === 0xE1, 'capture skips the RAW and gives the JPEG behind it (' + cap.status + ' ' + cap.body.length + ' B) ' + (cap.status !== 'OK' ? cap.text : ''));
    const cap2 = await c.call('capture');
    ok(cap2.status === 'OK' && cap2.body.length === 300006, 'a second photo comes too (' + cap2.status + ' ' + cap2.body.length + ' B)');
    const rep = await c.quit('rawfirst');
    ok(field(rep, 'queue') === '0' && field(rep, 'quality') === '4', 'nothing left in memory, quality untouched (' + field(rep, 'queue') + ', ' + field(rep, 'quality') + ')');
  }

  // 4. No focus: the shutter is taken, no photo comes.
  {
    console.log('S5II that cannot focus:');
    const sock = await nextConn();
    const c = client(sock);
    await c.call('open', '');
    await c.call('frame');
    const cap = await c.call('capture', '', 30000);
    ok(cap.status === 'ERR' && /^FOCUS /.test(cap.text), 'no photo -> a FOCUS message for the booth (' + cap.status + ' ' + cap.text.slice(0, 80) + ')');
    const f = await c.call('frame');
    ok(f.status === 'OK', 'live view still works after the missed photo');
    await c.quit('nofocus');
  }

  // 5. Not in PC(Tether): the remote-control commands are refused.
  {
    console.log('Lumix in the wrong USB mode:');
    const sock = await nextConn();
    const c = client(sock);
    const o = await c.call('open', '');
    ok(o.status === 'ERR' && /^MODE /.test(o.text) && /PC\(Tether\)/.test(o.text), 'open says to set USB Mode to PC(Tether) (' + o.status + ' ' + o.text.slice(0, 120) + ')');
    await c.quit('storage');
  }
} catch (e) {
  fail(e.message);
} finally {
  clearTimeout(killer);
  try { proc.kill(); } catch { /* gone */ }
  server.close();
  rmSync(dir, { recursive: true, force: true });
}
if (bad) {
  console.error('\nCamera part output:\n' + out.split(/\r?\n/).filter((l) => !/^\s*$/.test(l)).slice(-80).join('\n'));
  console.error(bad + ' problem(s)');
  process.exit(1);
}
console.log('OK: Panasonic Lumix over USB works against the stand-in camera');
