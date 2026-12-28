# The camera's own shutter button (command "pressed" in tools/print-helper/camera-worker.ps1), with a simulated Canon and Nikon:
#   the booth waits, the photographer presses the button on the camera, and the photo is handed over once: not a photo from before the
#   session, not twice in computer + card mode, not the RAW half of a RAW + JPEG, and not the booth's own photo.
# Run:
#   powershell -NoProfile -ExecutionPolicy Bypass -File tools\print-helper\test-camera-worker-button.ps1
$ErrorActionPreference = 'Stop'
$src = Get-Content -Raw -Encoding UTF8 (Join-Path $PSScriptRoot 'camera-worker.ps1')
$m = [regex]::Match($src, "(?s)\`$cs = @'\r?\n(.*?)\r?\n'@")
if (-not $m.Success) { Write-Output 'FAIL could not find the C# part of camera-worker.ps1'; exit 1 }

$fakeSrc = @'
namespace PbButtonTest
{
    using System;
    using System.Collections.Generic;

    public class Cam : Pb4uCam.Ptp
    {
        public bool Nikon, Both, HostMode, Live, Locked = true, Half;
        public uint Next = 0x2001;
        public Dictionary<uint, KeyValuePair<int, byte[]>> Files = new Dictionary<uint, KeyValuePair<int, byte[]>>();
        public List<byte> Ev = new List<byte>();
        public List<uint[]> NikEv = new List<uint[]>();
        public List<uint> Done = new List<uint>(), Cancel = new List<uint>();
        static void U32(List<byte> l, uint v) { l.AddRange(BitConverter.GetBytes(v)); }
        static void U16(List<byte> l, int v) { l.AddRange(BitConverter.GetBytes((ushort)v)); }
        public static byte[] Photo(int n) { var b = new byte[90000 + n]; b[0] = 0xFF; b[1] = 0xD8; for (int k = 2; k < b.Length - 2; k++) b[k] = (byte)n; b[b.Length - 2] = 0xFF; b[b.Length - 1] = 0xD9; return b; }
        uint Put(int fmt, byte[] d) { uint h = Next++; Files[h] = new KeyValuePair<int, byte[]>(fmt, d); return h; }
        public void Host(int fmt, byte[] d) { uint h = Put(fmt, d); U32(Ev, 0x18); U32(Ev, 0xC186); U32(Ev, h); U16(Ev, fmt); U16(Ev, 0); U32(Ev, 0); U32(Ev, (uint)d.Length); }
        public void Card(int fmt, byte[] d) { uint h = Put(fmt, d); U32(Ev, 0x24); U32(Ev, 0xC181); U32(Ev, h); U32(Ev, 0); U16(Ev, fmt); U16(Ev, 0); U32(Ev, 0); U32(Ev, 0); U32(Ev, (uint)d.Length); U32(Ev, 0); }
        public void Prop(uint p, uint v) { U32(Ev, 16); U32(Ev, 0xC189); U32(Ev, p); U32(Ev, v); }
        public void Press(int n)
        {
            Live = false;
            if (Nikon) { Files[0xFFFF0001] = new KeyValuePair<int, byte[]>(0x3801, Photo(n)); NikEv.Add(new uint[] { 0xC101, 0 }); return; }
            if (HostMode) Host(0x3801, Photo(n));
            if (!HostMode || Both) Card(0x3801, Photo(n));
        }
        public override uint Op(ushort code, params uint[] ps)
        {
            if (code == 0x90C2) Locked = ps[0] != 0;
            if (code == 0x9117) Done.Add(ps[0]);
            if (code == 0x9118) Cancel.Add(ps[0]);
            if (code == 0x9201) Live = true;
            if (code == 0x9202) Live = false;
            if (code == 0x90C0) { Files[0xFFFF0001] = new KeyValuePair<int, byte[]>(0x3801, Photo(200)); NikEv.Add(new uint[] { 0xC101, 0xFFFF0001 }); Live = false; }
            if (code == 0x9128 && ps[0] == 3) { Host(0x3801, Photo(200)); }   // the booth's own photo: the card copy comes later (see the test)
            if (code == 0x911A) Prop(0xD11B, 9999);
            return OK;
        }
        public override uint OpP(ushort code, out uint[] a, params uint[] ps) { a = new uint[] { 0 }; return OK; }
        public override uint OpWrite(ushort code, byte[] d, params uint[] ps) { if (code == 0x9110) { uint p = BitConverter.ToUInt32(d, 4), v = BitConverter.ToUInt32(d, 8); if (p == 0xD1B0) Live = v != 0; Prop(p, v); } return OK; }
        public override uint OpRead(ushort code, out byte[] data, params uint[] ps)
        {
            data = new byte[0];
            if (code == 0x9116) { data = Ev.ToArray(); Ev.Clear(); return OK; }
            if (code == 0x90C7) { var l = new List<byte>(); U16(l, NikEv.Count); foreach (var e in NikEv) { U16(l, (int)e[0]); U32(l, e[1]); } NikEv.Clear(); data = l.ToArray(); return OK; }
            if (code == 0x9153 || code == 0x9203)
            {
                if (!Live) return code == 0x9153 ? 0xA102u : 0xA00Bu;
                var l = new List<byte>(); if (code == 0x9153) { U32(l, 8 + 104); U32(l, 1); }
                l.Add(0xFF); l.Add(0xD8); l.AddRange(new byte[100]); l.Add(0xFF); l.Add(0xD9); data = l.ToArray(); return OK;
            }
            if (code == 0x1008 || code == 0x1009 || code == 0x101B || code == 0x9107)
            {
                KeyValuePair<int, byte[]> f; if (!Files.TryGetValue(ps[0], out f)) return 0x2009;
                if (code == 0x1008) { data = new byte[54]; Buffer.BlockCopy(BitConverter.GetBytes((ushort)f.Key), 0, data, 4, 2); Buffer.BlockCopy(BitConverter.GetBytes((uint)f.Value.Length), 0, data, 8, 4); return OK; }
                if (code == 0x1009) { data = f.Value; return OK; }
                int off = (int)ps[1], n = Math.Min((int)ps[2], f.Value.Length - off); if (n <= 0) return OK;
                data = new byte[n]; Buffer.BlockCopy(f.Value, off, data, 0, n); return OK;
            }
            return OK;
        }
    }
}
'@
$opt = @{}
if ($PSVersionTable.PSVersion.Major -ge 6) { $opt['CompilerOptions'] = '/langversion:5' }   # Windows' own PowerShell compiles C# 5: nothing newer may slip in
Add-Type -TypeDefinition ($m.Groups[1].Value + "`r`n" + $fakeSrc) -Language CSharp @opt

$fails = 0
function Check([string]$name, [bool]$ok, [string]$got) { if ($ok) { Write-Output "ok   $name" } else { Write-Output "FAIL $name`n     got: $got"; $script:fails++ } }
$flags = [Reflection.BindingFlags]'NonPublic,Static'
$W = [Pb4uCam.Worker]
function SetF([string]$n, $v) { $f = $W.GetField($n, $flags); if (-not $f) { throw "no field $n" }; $f.SetValue($null, $v) }
$mCmd = $W.GetMethod('PressedCmd', $flags); $mClose = $W.GetMethod('CloseCamera', $flags)
$mCanonFrame = $W.GetMethod('CanonFrame', $flags); $mFrame = $W.GetMethod('Frame', $flags)
$mCanonShot = $W.GetMethod('CanonCapture', $flags); $mPoll = $W.GetMethod('CanonPoll', $flags)
$ops = $W.GetField('ops', $flags).GetValue($null)

function Open-Cam([bool]$nikon, [bool]$hostMode, [bool]$both) {
    [void]$mClose.Invoke($null, $null); $ops.Clear()
    foreach ($o in 0x1008, 0x1009, 0x101B, 0x9107, 0x9110, 0x9116, 0x9117, 0x9118, 0x911A, 0x9128, 0x9129, 0x9153) { if (-not $nikon) { [void]$ops.Add([uint16]$o) } }
    if ($nikon) { [void]$ops.Add([uint16]0x90C2) }
    $c = New-Object PbButtonTest.Cam; $c.Nikon = $nikon; $c.HostMode = $hostMode; $c.Both = $both
    SetF 'ptp' $c; SetF 'canon' (-not $nikon); SetF 'nikon' $nikon; SetF 'sony' $false
    SetF 'camName' 'Canon EOS R50'; SetF 'camModel' 'Canon EOS R50'; SetF 'canonToHost' $hostMode; SetF 'canonSaveBoth' $both
    return $c
}
function Ask([string]$arg) {
    $a = [object[]]@($arg, $null); $b = $mCmd.Invoke($null, $a)
    return @{ Kind = $a[1]; Body = [byte[]]$b }
}
function Wait-Press([bool]$nikon, [int]$ms) {
    $sw = [Diagnostics.Stopwatch]::StartNew()
    while ($sw.ElapsedMilliseconds -lt $ms) {
        if ($nikon) { [void]$mFrame.Invoke($null, $null) } else { [void]$mCanonFrame.Invoke($null, $null) }
        $r = Ask ''
        if ($r.Kind -eq 'B') { return $r.Body.Length - 90000 }
        Start-Sleep -Milliseconds 30
    }
    return 0
}

foreach ($t in @(@('Canon, photos to the laptop', $false, $true, $false), @('Canon, photos on its card', $false, $false, $false), @('Canon, laptop + card', $false, $true, $true), @('Nikon', $true, $false, $false))) {
    $name = $t[0]; $nik = $t[1]
    $c = Open-Cam $nik $t[2] $t[3]
    $c.Press(9)
    $s = Ask 'start'
    Check "$name`: start says supported" ($s.Kind -eq 'J' -and [Text.Encoding]::UTF8.GetString($s.Body) -eq '{"supported":true,"watching":true}') ([Text.Encoding]::UTF8.GetString($s.Body))
    Check "$name`: a photo from before the session is not used" ((Wait-Press $nik 1700) -eq 0) ''
    if ($nik) { Check "$name`: its own button is unlocked" (-not $c.Locked) '' }
    foreach ($n in 1, 2, 3) { $c.Press($n); $g = Wait-Press $nik 4000; Check "$name`: press $n gives photo $n" ($g -eq $n) $g }
    Check "$name`: one press is one photo" ((Wait-Press $nik 1800) -eq 0) ''
    $c.Press(4); $c.Press(5)
    if (-not $nik) {
        $g1 = Wait-Press $nik 4000; $g2 = Wait-Press $nik 4000
        Check "$name`: two quick presses give both photos in order" ($g1 -eq 4 -and $g2 -eq 5) "$g1 $g2"
        Check "$name`: and nothing after them" ((Wait-Press $nik 1800) -eq 0) ''
    }
    $e = Ask 'stop'
    Check "$name`: stop" ([Text.Encoding]::UTF8.GetString($e.Body) -eq '{"supported":true,"watching":false}') ''
}

# Laptop + card: the card copy can be announced long after the laptop's copy, and the other way round.
$c = Open-Cam $false $true $true; [void](Ask 'start')
$c.Host(0x3801, [PbButtonTest.Cam]::Photo(6)); $g = Wait-Press $false 3000; $c.Card(0x3801, [PbButtonTest.Cam]::Photo(6))
Check 'late card copy: one photo' ($g -eq 6 -and (Wait-Press $false 2000) -eq 0) $g
$c.Card(0x3801, [PbButtonTest.Cam]::Photo(7)); $g = Wait-Press $false 4000; $c.Host(0x3801, [PbButtonTest.Cam]::Photo(7))
Check 'laptop copy missing at first: the card copy is used, once' ($g -eq 7 -and (Wait-Press $false 2000) -eq 0) $g

# RAW + JPEG: the RAW is never a photo of its own.
$c = Open-Cam $false $true $false; [void](Ask 'start')
$c.Host(0xB103, (New-Object byte[] 5000)); $c.Host(0x3801, [PbButtonTest.Cam]::Photo(8)); $g = Wait-Press $false 3000
Check 'RAW + JPEG gives the JPEG and lets the RAW go' ($g -eq 8 -and $c.Cancel.Count -eq 1) "$g $($c.Cancel.Count)"
$c.Host(0xB103, (New-Object byte[] 5000)); Check 'a late RAW is not a photo' ((Wait-Press $false 3200) -eq 0) ''

# A tap or clicker while the button is watched: the booth's own photo (and its later card copy) is not a press.
$c = Open-Cam $false $true $true; [void](Ask 'start')
$img = [byte[]]$mCanonShot.Invoke($null, $null); $c.Card(0x3801, [PbButtonTest.Cam]::Photo(200))
Check 'tap photo comes through' ($img.Length -eq 90200) $img.Length
Check 'its card copy is not a press' ((Wait-Press $false 2200) -eq 0) ''

[void]$mClose.Invoke($null, $null)
if ($fails) { Write-Output "$fails FAILED"; exit 1 }
Write-Output 'PASS'
