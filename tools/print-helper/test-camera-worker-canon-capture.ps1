# End-to-end tests for Canon EOS 60D / 6D / Mirrorless fixes in tools/print-helper/camera-worker.ps1:
#   1. 0x911A PCHDDCapacity + AvailableShots (0xD11B) handshake for SaveTo=Host (0xD11C=4)
#   2. Immediate revert to card when 0x911A is unsupported/fails or AvailableShots stays 0
#   3. DSLR two-stage shutter 0x9128(1,0)->0x9128(2,0)->0x9129(2)->0x9129(1) (never EOS-M param1=3)
#   4. DSLR mechanical flash X-sync: drops Live View (0xD1B0=0) before shutter (and 0 ms extra wait after Pose)
#   5. RAM (0xC186) direct 0x101B chunked download + 0x9117 TransferComplete + 0x9118 CancelTransfer on RAW
#   6. 0x910F RemoteRelease fallback on DSLRs that list it + immediate error on result 7 (card full/locked)
#   7. CloseCamera() resets per-camera Canon failure flags (canonHostGaveUp, canonNoAfBad, canonHostWorked)
#   8. WPD 0x802A0002 / 0x802A0003 throw GoneException
#   9. Mirrorless (EOS R50 / M50) keeps param1=3 & Live View; DSLRs (60D, 6D, 5D, 1500D, Rebel) detected as DSLR
# Run:
#   powershell -NoProfile -ExecutionPolicy Bypass -File tools\print-helper\test-camera-worker-canon-capture.ps1
$ErrorActionPreference = 'Stop'
$src = Get-Content -Raw -Encoding UTF8 (Join-Path $PSScriptRoot 'camera-worker.ps1')
$m = [regex]::Match($src, "(?s)\`$cs = @'\r?\n(.*?)\r?\n'@")
if (-not $m.Success) { Write-Output 'FAIL could not find the C# part of camera-worker.ps1'; exit 1 }

$fakeSrc = @'
namespace PbCanonTest
{
    using System;
    using System.Collections.Generic;

    public class RealisticEos : Pb4uCam.Ptp
    {
        public bool IsDslr = true;
        public bool RefuseCap = false;
        public bool ZeroAvailForever = false;
        public bool Ignore9128 = false;
        public uint RemoteReleaseResult = 0;
        public bool Forbid1009OnRam = true;

        public uint SaveTo = 2;
        public uint AvailShots = 500;
        public uint AspectRatio = 0;
        public bool RefuseAspect = false;
        public uint ExpSim = 0;
        public bool HasExpSim = false;
        public bool RefuseExpSim = false;
        public bool LiveOn = false;
        public uint LiveOut = 0;
        public bool RefuseLcdLive = false;
        public bool BusyLcdLive = false;
        public bool HalfPressed = false;
        public uint Iso = 0x58;           // ISO 400
        public bool HasIso = false;
        public bool RefuseIso = false;    // answers an ISO write with an error
        public bool IsoStuck = false;     // accepts an ISO write but keeps its value (and announces that value)
        public bool NoIsoEvent = false;   // changes the ISO but never announces it
        public int IsoWrites = 0;

        public int CapCalls = 0;
        public bool SawParam3 = false;
        public bool Saw1009OnRam = false;
        public bool Saw101B = false;
        public bool? LiveWhenShot = null;
        public List<string> LogOps = new List<string>();
        public List<uint> DoneHandles = new List<uint>();
        public List<uint> CancelHandles = new List<uint>();
        public List<byte> Events = new List<byte>();
        public byte[] PhotoBytes;

        public RealisticEos()
        {
            PhotoBytes = new byte[120000];
            PhotoBytes[0] = 0xFF; PhotoBytes[1] = 0xD8; PhotoBytes[2] = 0xFF; PhotoBytes[3] = 0xE1;
            for (int i = 4; i < PhotoBytes.Length - 2; i++) PhotoBytes[i] = (byte)(i & 0xFF);
            PhotoBytes[PhotoBytes.Length - 2] = 0xFF; PhotoBytes[PhotoBytes.Length - 1] = 0xD9;
        }

        static void U32(List<byte> l, uint v) { l.Add((byte)v); l.Add((byte)(v >> 8)); l.Add((byte)(v >> 16)); l.Add((byte)(v >> 24)); }
        static void U16(List<byte> l, ushort v) { l.Add((byte)v); l.Add((byte)(v >> 8)); }

        public void EvProp(uint prop, uint val)
        {
            U32(Events, 16); U32(Events, 0xC189); U32(Events, prop); U32(Events, val);
        }
        public void EvAvail(uint prop, params uint[] vals)
        {
            U32(Events, (uint)(20 + vals.Length * 4)); U32(Events, 0xC18A); U32(Events, prop); U32(Events, 6); U32(Events, (uint)vals.Length);
            foreach (uint v in vals) U32(Events, v);
        }
        public void EvRam(uint handle, ushort fmt, uint size)
        {
            U32(Events, 0x18); U32(Events, 0xC186); U32(Events, handle);
            U16(Events, fmt); U16(Events, 0);
            U32(Events, 0); U32(Events, size);
        }
        public void EvCard(uint handle, ushort fmt, uint size)
        {
            U32(Events, 0x24); U32(Events, 0xC181); U32(Events, handle); U32(Events, 0);
            U16(Events, fmt); U16(Events, 0);
            U32(Events, 0); U32(Events, 0); U32(Events, 0); U32(Events, size); U32(Events, 0);
        }

        void EmitShot()
        {
            LiveWhenShot = LiveOn;
            if (SaveTo == 4)
            {
                if (AvailShots == 0) return;   // Canon EOS firmware refuses host capture when AvailableShots == 0
                EvRam(0x2001, 0xB103, (uint)PhotoBytes.Length);   // RAW
                EvRam(0x2002, 0x3801, (uint)PhotoBytes.Length);   // JPEG
                if (AvailShots > 0) AvailShots--;
            }
            else
            {
                EvCard(0x1234, 0x3801, (uint)PhotoBytes.Length);
            }
        }

        public override uint Op(ushort code, params uint[] ps)
        {
            LogOps.Add(code.ToString("X4") + (ps.Length > 0 ? "(" + string.Join(",", ps) + ")" : ""));
            if (code == 0x911A)
            {
                CapCalls++;
                if (RefuseCap) return 0x2005;
                if (!ZeroAvailForever) { AvailShots = 9999; EvProp(0xD11B, 9999); }
                return OK;
            }
            if (code == 0x9152) { LiveOn = false; return OK; }
            if (code == 0x9128)
            {
                uint p1 = ps.Length > 0 ? ps[0] : 0;
                if (p1 == 3)
                {
                    SawParam3 = true;
                    if (!IsDslr && !Ignore9128) EmitShot();
                }
                else if (p1 == 1)
                {
                    HalfPressed = true;
                    EvProp(0xD11B, AvailShots);
                }
                else if (p1 == 2)
                {
                    if (HalfPressed && !Ignore9128) EmitShot();
                }
                return OK;
            }
            if (code == 0x9129)
            {
                if (ps.Length > 0 && ps[0] == 1) HalfPressed = false;
                return OK;
            }
            if (code == 0x9117 && ps.Length > 0) { DoneHandles.Add(ps[0]); return OK; }
            if (code == 0x9118 && ps.Length > 0) { CancelHandles.Add(ps[0]); return OK; }
            return OK;
        }

        public override uint OpP(ushort code, out uint[] answer, params uint[] ps)
        {
            LogOps.Add(code.ToString("X4") + "P");
            answer = new uint[] { RemoteReleaseResult };
            if (code == 0x910F && RemoteReleaseResult == 0) EmitShot();
            return OK;
        }

        public override uint OpRead(ushort code, out byte[] data, params uint[] ps)
        {
            data = new byte[0];
            if (code == 0x9116)
            {
                data = Events.ToArray();
                Events.Clear();
                return OK;
            }
            if (code == 0x101B)
            {
                Saw101B = true;
                int off = ps.Length > 1 ? (int)ps[1] : 0;
                int max = ps.Length > 2 ? (int)ps[2] : PhotoBytes.Length;
                if (off >= PhotoBytes.Length) return OK;
                int take = Math.Min(max, PhotoBytes.Length - off);
                data = new byte[take];
                Buffer.BlockCopy(PhotoBytes, off, data, 0, take);
                return OK;
            }
            if (code == 0x1009)
            {
                uint h = ps.Length > 0 ? ps[0] : 0;
                if (Forbid1009OnRam && (h == 0x2001 || h == 0x2002)) { Saw1009OnRam = true; return 0x2005; }
                data = PhotoBytes;
                return OK;
            }
            if (code == 0x1008)
            {
                data = new byte[16];
                byte[] sz = BitConverter.GetBytes((uint)PhotoBytes.Length);
                Buffer.BlockCopy(sz, 0, data, 8, 4);
                return OK;
            }
            return OK;
        }

        public override uint OpWrite(ushort code, byte[] data, params uint[] ps)
        {
            if (code != 0x9110) return OK;
            uint prop = BitConverter.ToUInt32(data, 4), val = BitConverter.ToUInt32(data, 8);
            LogOps.Add("SET_" + prop.ToString("X4") + "=" + val);
            if (prop == 0xD1B0)
            {
                if (val == 3 && BusyLcdLive) return BUSY;
                if (val == 3 && RefuseLcdLive) return 0x2005;
                LiveOut = val;
                LiveOn = (val == 2 || val == 3);
                EvProp(0xD1B0, val);
            }
            else if (prop == 0xD11C)
            {
                SaveTo = val;
                EvProp(0xD11C, val);
                if (val == 4) { AvailShots = 0; EvProp(0xD11B, 0); }
                else { AvailShots = 500; EvProp(0xD11B, 500); }
            }
            else if (prop == 0xD194)
            {
                if (RefuseAspect) return 0x2005;
                AspectRatio = val;
                EvProp(0xD194, val);
            }
            else if (prop == 0xD1B7)
            {
                if (RefuseExpSim) return 0x2005;
                ExpSim = val;
                EvProp(0xD1B7, val);
            }
            else if (prop == 0xD103)
            {
                IsoWrites++;
                if (RefuseIso) return 0x2005;
                if (IsoStuck) { EvProp(0xD103, Iso); }
                else { Iso = val; if (!NoIsoEvent) EvProp(0xD103, val); }
            }
            return OK;
        }
    }
}
'@

Add-Type -TypeDefinition ($m.Groups[1].Value + "`r`n" + $fakeSrc) -Language CSharp

$fails = 0
function Check([string]$name, [bool]$ok, [string]$got) {
    if ($ok) { Write-Output "ok   $name" } else { Write-Output "FAIL $name`n     got: $got"; $script:fails++ }
}

$flags = [Reflection.BindingFlags]'NonPublic,Static'
$W = [Pb4uCam.Worker]
$ops = $W.GetField('ops', $flags).GetValue($null)
$vals = $W.GetField('eosVals', $flags).GetValue($null)
$avail = $W.GetField('eosAvail', $flags).GetValue($null)
$newFiles = $W.GetField('canonNew', $flags).GetValue($null)
$lags = $W.GetField('canonLags', $flags).GetValue($null)

$mToHost = $W.GetMethod('CanonToHost', $flags)
$mToCard = $W.GetMethod('CanonToCard', $flags)
$mPoll = $W.GetMethod('CanonPoll', $flags)
$mLiveOn = $W.GetMethod('CanonLiveOn', $flags)
$mLiveOff = $W.GetMethod('CanonLiveOff', $flags)
$mCapture = $W.GetMethod('CanonCapture', $flags)
$mClose = $W.GetMethod('CloseCamera', $flags)
$mIsDslr = $W.GetMethod('CanonIsDslr', $flags)
$mInfoJson = $W.GetMethod('InfoJson', $flags)
$mAspect32 = $W.GetMethod('CanonAspect32', $flags)
$mExpSimOff = $W.GetMethod('CanonExpSimOff', $flags)
$mLiveAssist = $W.GetMethod('CanonLiveAssist', $flags)
$mSetExposure = $W.GetMethod('CanonSetExposure', $flags)
$mExposureJson = $W.GetMethod('CanonExposureJson', $flags)
$mIsoRecover = $W.GetMethod('CanonIsoRecover', $flags)
$mIsoReset = $W.GetMethod('CanonIsoReset', $flags)
$mIsoRestore = $W.GetMethod('CanonIsoRestore', $flags)
$mCheck = [Pb4uCam.Ptp].GetMethod('Check', $flags)
# The crash-recovery note goes to a temp file here, never into the real %APPDATA%\photobooth4u of whoever runs this test.
$isoFile = Join-Path ([IO.Path]::GetTempPath()) ('pb4u-iso-test-' + [guid]::NewGuid().ToString('N') + '.txt')
$W.GetField('canonIsoFileOverride', $flags).SetValue($null, $isoFile)

function Reset-Worker([PbCanonTest.RealisticEos]$cam, [string]$model, [uint16[]]$opList, [uint32]$initialSaveTo, [uint32]$afMode) {
    $vals.Clear(); $avail.Clear(); $newFiles.Clear(); $lags.Clear(); $ops.Clear()
    foreach ($o in $opList) { [void]$ops.Add($o) }
    $W.GetField('ptp', $flags).SetValue($null, $cam)
    $W.GetField('canon', $flags).SetValue($null, $true)
    $W.GetField('nikon', $flags).SetValue($null, $false)
    $W.GetField('sony', $flags).SetValue($null, $false)
    $W.GetField('camName', $flags).SetValue($null, $model)
    $W.GetField('camModel', $flags).SetValue($null, $model)
    $W.GetField('camMaker', $flags).SetValue($null, 'Canon Inc.')
    $W.GetField('live', $flags).SetValue($null, $false)
    $W.GetField('canonToHost', $flags).SetValue($null, $false)
    $W.GetField('canonHostGaveUp', $flags).SetValue($null, $false)
    $W.GetField('canonHostWorked', $flags).SetValue($null, $false)
    $W.GetField('canonNoAfBad', $flags).SetValue($null, $false)
    $W.GetField('canonFocusInShot', $flags).SetValue($null, $false)
    $W.GetField('canonAspectChanged', $flags).SetValue($null, $false)
    $W.GetField('canonAspectCrop', $flags).SetValue($null, $false)
    $W.GetField('canonAspectOrig', $flags).SetValue($null, [uint32]0)
    $W.GetField('canonExpSimChanged', $flags).SetValue($null, $false)
    $W.GetField('canonExpSimOrig', $flags).SetValue($null, [uint32]0)
    $W.GetField('canonLiveOffSw', $flags).GetValue($null).Reset()
    [void]$mIsoReset.Invoke($null, $null)
    $W.GetField('canonLiveIso', $flags).SetValue($null, [uint32]0)
    if ($cam.HasIso) {
        $cam.EvProp(0xD103, $cam.Iso)
        $cam.EvAvail(0xD103, [uint32[]]@(0x48, 0x50, 0x58, 0x60, 0x68, 0x70, 0x78))   # 100, 200, 400, 800, 1600, 3200, 6400
    }
    $cam.SaveTo = $initialSaveTo
    $cam.AvailShots = if ($initialSaveTo -eq 4) { 0 } else { 500 }
    $cam.EvProp(0xD11C, $initialSaveTo)
    $cam.EvAvail(0xD11C, [uint32[]]@(2, 4, 6))
    $cam.EvProp(0xD11B, $cam.AvailShots)
    $cam.EvProp(0xD108, $afMode)
    $cam.EvProp(0xD194, $cam.AspectRatio)
    if ($cam.HasExpSim) { $cam.EvProp(0xD1B7, $cam.ExpSim) }
    [void]$mPoll.Invoke($null, $null)
}

$eos60Ops = [uint16[]]@(0x1008, 0x1009, 0x101B, 0x9107, 0x910F, 0x9110, 0x9114, 0x9115, 0x9116, 0x9117, 0x9118, 0x911A, 0x9128, 0x9129, 0x9151, 0x9152, 0x9153)

# --- 1. CanonIsDslr classification ---
foreach ($pair in @(
    @('Canon EOS 60D', $true),
    @('Canon EOS 6D', $true),
    @('Canon EOS 5D Mark III', $true),
    @('Canon EOS 1500D', $true),
    @('Canon EOS Rebel T7', $true),
    @('Canon EOS R50', $false),
    @('Canon EOS R6', $false),
    @('Canon EOS RP', $false),
    @('Canon EOS M50', $false)
)) {
    $W.GetField('canon', $flags).SetValue($null, $true)
    $W.GetField('camName', $flags).SetValue($null, $pair[0])
    $W.GetField('camModel', $flags).SetValue($null, $pair[0])
    $got = [bool]$mIsDslr.Invoke($null, $null)
    Check ("CanonIsDslr: $($pair[0]) => $($pair[1])") ($got -eq $pair[1]) ([string]$got)
}

# --- 2. Canon EOS 60D (MF) full capture: 0x911A + LV drop + two-stage 0x9128 + 0x101B RAM + 0x9117/0x9118 ---
$cam = New-Object PbCanonTest.RealisticEos
$cam.IsDslr = $true
Reset-Worker $cam 'Canon EOS 60D' $eos60Ops 2 3
[void]$mToHost.Invoke($null, $null)
Check '60D connect: switched to host + called 0x911A + AvailableShots > 0' (
    ($W.GetField('canonToHost', $flags).GetValue($null) -eq $true) -and $cam.CapCalls -ge 1 -and $vals[[uint16]0xD11B] -gt 0
) ("toHost=$($W.GetField('canonToHost', $flags).GetValue($null)) capCalls=$($cam.CapCalls) avail=$($vals[[uint16]0xD11B])")

[void]$mLiveOn.Invoke($null, $null)
Check '60D live view turned on' ($cam.LiveOn -eq $true) ([string]$cam.LiveOn)

$sw = [System.Diagnostics.Stopwatch]::StartNew()
$img = $mCapture.Invoke($null, $null)
$sw.Stop()
Check '60D standalone capture returns full JPEG fast (< 1500 ms)' ($img.Length -eq $cam.PhotoBytes.Length -and $sw.ElapsedMilliseconds -lt 1500) ("len=$($img.Length) ms=$($sw.ElapsedMilliseconds)")
Check '60D DSLR dropped Live View before firing (mechanical flash sync)' ($cam.LiveWhenShot -eq $false) ([string]$cam.LiveWhenShot)
Check '60D DSLR never sent EOS-M param1=3' ($cam.SawParam3 -eq $false) ($cam.LogOps -join ' ')
Check '60D RAM object downloaded via 0x101B (never 0x1009)' ($cam.Saw101B -and -not $cam.Saw1009OnRam) ("101B=$($cam.Saw101B) 1009=$($cam.Saw1009OnRam)")
Check '60D RAW+JPEG: 0x9117 on JPEG (0x2002) and 0x9118 on RAW (0x2001)' (($cam.DoneHandles -contains 0x2002) -and ($cam.CancelHandles -contains 0x2001)) ("done=$($cam.DoneHandles -join ',') cancel=$($cam.CancelHandles -join ',')")

# --- 3. Canon EOS 6D session capture when Pose already turned Live View off >= 350 ms earlier (0 ms extra mirror wait) ---
$cam6d = New-Object PbCanonTest.RealisticEos
$cam6d.IsDslr = $true
Reset-Worker $cam6d 'Canon EOS 6D' $eos60Ops 4 3   # already left on Host (4) with AvailShots=0!
[void]$mToHost.Invoke($null, $null)
Check '6D left on SaveTo=4 still sends 0x911A and recovers AvailableShots' (
    ($W.GetField('canonToHost', $flags).GetValue($null) -eq $true) -and $cam6d.CapCalls -ge 1 -and $vals[[uint16]0xD11B] -gt 0
) ("toHost=$($W.GetField('canonToHost', $flags).GetValue($null)) capCalls=$($cam6d.CapCalls) avail=$($vals[[uint16]0xD11B])")

[void]$mLiveOn.Invoke($null, $null)
[void]$mLiveOff.Invoke($null, $null)     # simulates "Pose" calling /camera/live?on=0
Start-Sleep -Milliseconds 360
$sw6 = [System.Diagnostics.Stopwatch]::StartNew()
$img6 = $mCapture.Invoke($null, $null)
$sw6.Stop()
Check '6D session shot after Pose LiveOff fires with 0 extra mirror wait (< 500 ms)' ($img6.Length -eq $cam6d.PhotoBytes.Length -and $sw6.ElapsedMilliseconds -lt 500 -and $cam6d.LiveWhenShot -eq $false) ("ms=$($sw6.ElapsedMilliseconds) live=$($cam6d.LiveWhenShot)")

# --- 4. Mid-session AvailableShots refresh (< 100 triggers 0x911A before firing) ---
$capsBefore = $cam6d.CapCalls
$vals[[uint16]0xD11B] = [uint32]12
$cam6d.AvailShots = 12
$img6b = $mCapture.Invoke($null, $null)
Check '6D refreshes 0x911A when AvailableShots drops below 100' ($cam6d.CapCalls -gt $capsBefore -and $img6b.Length -eq $cam6d.PhotoBytes.Length) ("before=$capsBefore after=$($cam6d.CapCalls)")

# --- 5. Immediate fallback to card if 0x911A fails OR AvailableShots stays 0 ---
$camBadCap = New-Object PbCanonTest.RealisticEos
$camBadCap.RefuseCap = $true
Reset-Worker $camBadCap 'Canon EOS 60D' $eos60Ops 2 3
[void]$mToHost.Invoke($null, $null)
Check '0x911A refused -> immediately reverts to card and sets canonHostGaveUp' (
    ($W.GetField('canonToHost', $flags).GetValue($null) -eq $false) -and
    ($W.GetField('canonHostGaveUp', $flags).GetValue($null) -eq $true) -and
    $camBadCap.SaveTo -eq 2
) ("toHost=$($W.GetField('canonToHost', $flags).GetValue($null)) gaveUp=$($W.GetField('canonHostGaveUp', $flags).GetValue($null)) saveTo=$($camBadCap.SaveTo)")

$camZero = New-Object PbCanonTest.RealisticEos
$camZero.ZeroAvailForever = $true
Reset-Worker $camZero 'Canon EOS 60D' $eos60Ops 2 3
[void]$mToHost.Invoke($null, $null)
Check 'AvailableShots stays 0 -> immediately reverts to card and sets canonHostGaveUp' (
    ($W.GetField('canonToHost', $flags).GetValue($null) -eq $false) -and
    ($W.GetField('canonHostGaveUp', $flags).GetValue($null) -eq $true) -and
    $camZero.SaveTo -eq 2
) ("toHost=$($W.GetField('canonToHost', $flags).GetValue($null)) gaveUp=$($W.GetField('canonHostGaveUp', $flags).GetValue($null)) saveTo=$($camZero.SaveTo)")

# --- 6. CloseCamera() resets stale failure flags across camera swaps (60D -> 6D) ---
$W.GetField('canonHostGaveUp', $flags).SetValue($null, $true)
$W.GetField('canonNoAfBad', $flags).SetValue($null, $true)
$W.GetField('canonHostWorked', $flags).SetValue($null, $true)
[void]$mClose.Invoke($null, $null)
Check 'CloseCamera() resets canonHostGaveUp, canonNoAfBad, canonHostWorked, canonToHost' (
    (-not $W.GetField('canonHostGaveUp', $flags).GetValue($null)) -and
    (-not $W.GetField('canonNoAfBad', $flags).GetValue($null)) -and
    (-not $W.GetField('canonHostWorked', $flags).GetValue($null)) -and
    (-not $W.GetField('canonToHost', $flags).GetValue($null))
) ("gaveUp=$($W.GetField('canonHostGaveUp', $flags).GetValue($null)) noAf=$($W.GetField('canonNoAfBad', $flags).GetValue($null))")

# --- 7. Canon Mirrorless (EOS R50) uses param1=3 and does not force LV off ---
$camR50 = New-Object PbCanonTest.RealisticEos
$camR50.IsDslr = $false
Reset-Worker $camR50 'Canon EOS R50' $eos60Ops 2 3
[void]$mToHost.Invoke($null, $null)
[void]$mLiveOn.Invoke($null, $null)
$imgR = $mCapture.Invoke($null, $null)
Check 'EOS R50 mirrorless uses param1=3, stays in LV, downloads RAM via 0x101B' (
    $imgR.Length -eq $camR50.PhotoBytes.Length -and $camR50.SawParam3 -and $camR50.LiveWhenShot -eq $true -and $camR50.Saw101B
) ("param3=$($camR50.SawParam3) live=$($camR50.LiveWhenShot) 101B=$($camR50.Saw101B)")

# --- 8. 0x910F fallback on DSLR when 0x9128 produces no photo ---
$camFb = New-Object PbCanonTest.RealisticEos
$camFb.IsDslr = $true
$camFb.Ignore9128 = $true
Reset-Worker $camFb 'Canon EOS 60D' $eos60Ops 2 3
[void]$mToHost.Invoke($null, $null)
$imgFb = $mCapture.Invoke($null, $null)
Check 'DSLR falls back to 0x910F when 0x9128 yields no photo' ($imgFb.Length -eq $camFb.PhotoBytes.Length -and ($camFb.LogOps -contains '910FP')) ($camFb.LogOps -join ' ')

# --- 9. WPD 0x802A0002 & 0x802A0003 map to GoneException ---
foreach ($hr in @(0x802A0002, 0x802A0003)) {
    $isGone = $false
    try {
        [void]$mCheck.Invoke($null, @([int]$hr, 'Camera command'))
    } catch {
        $ex = $_.Exception
        while ($ex.InnerException) { $ex = $ex.InnerException }
        $isGone = ($ex -is [Pb4uCam.GoneException])
    }
    Check ("Ptp.Check(0x{0:X8}) throws GoneException" -f $hr) $isGone ([string]$isGone)
}

# --- 10. InfoJson reports canonDslr and saveTo ---
Reset-Worker $cam 'Canon EOS 60D' $eos60Ops 2 3
[void]$mToHost.Invoke($null, $null)
$inf = ($mInfoJson.Invoke($null, $null) | ConvertFrom-Json)
Check 'InfoJson reports canonDslr=true, saveTo="host", toCard=false, lensMf=true, aspectCrop=false' (
    $inf.canonDslr -eq $true -and $inf.saveTo -eq 'host' -and $inf.toCard -eq $false -and $inf.lensMf -eq $true -and $inf.aspectCrop -eq $false
) ($inf | ConvertTo-Json -Compress)

# --- 11. Canon EOS 1300D non-3:2 aspect ratio (0xD194=3 16:9) auto-switches to 3:2 and restores on close ---
$cam1300 = New-Object PbCanonTest.RealisticEos
$cam1300.IsDslr = $true
$cam1300.AspectRatio = 3
Reset-Worker $cam1300 'Canon EOS 1300D' $eos60Ops 2 3
[void]$mAspect32.Invoke($null, $null)
$inf1300 = ($mInfoJson.Invoke($null, $null) | ConvertFrom-Json)
Check '1300D switches 0xD194 from 16:9 (3) to 3:2 (0) and clears aspectCrop' (
    $cam1300.AspectRatio -eq 0 -and
    ($W.GetField('canonAspectChanged', $flags).GetValue($null) -eq $true) -and
    $inf1300.aspectCrop -eq $false -and
    $inf1300.canonDslr -eq $true
) ("ar=$($cam1300.AspectRatio) changed=$($W.GetField('canonAspectChanged', $flags).GetValue($null)) info=$($inf1300 | ConvertTo-Json -Compress)")
[void]$mClose.Invoke($null, $null)
Check '1300D CloseCamera() restores original 0xD194 (3) and clears aspect flags' (
    $cam1300.AspectRatio -eq 3 -and
    (-not $W.GetField('canonAspectChanged', $flags).GetValue($null)) -and
    (-not $W.GetField('canonAspectCrop', $flags).GetValue($null))
) ("ar=$($cam1300.AspectRatio) changed=$($W.GetField('canonAspectChanged', $flags).GetValue($null)) crop=$($W.GetField('canonAspectCrop', $flags).GetValue($null))")

# --- 12. Canon EOS 1300D refusing 0xD194 reports aspectCrop=true in InfoJson ---
$cam1300Ref = New-Object PbCanonTest.RealisticEos
$cam1300Ref.IsDslr = $true
$cam1300Ref.AspectRatio = 3
$cam1300Ref.RefuseAspect = $true
Reset-Worker $cam1300Ref 'Canon EOS 1300D' $eos60Ops 2 3
[void]$mAspect32.Invoke($null, $null)
$infRef = ($mInfoJson.Invoke($null, $null) | ConvertFrom-Json)
Check '1300D refusing 0xD194 sets canonAspectCrop=true and InfoJson.aspectCrop=true' (
    $cam1300Ref.AspectRatio -eq 3 -and $infRef.aspectCrop -eq $true
) ("ar=$($cam1300Ref.AspectRatio) info=$($infRef | ConvertTo-Json -Compress)")

# --- 13. Canon EOS 1500D: keeps SD card backup (SaveTo=2), LCD+PC live view (0xD1B0=3), does not drop LV before shot ---
$cam1500 = New-Object PbCanonTest.RealisticEos
$cam1500.IsDslr = $true
Reset-Worker $cam1500 'Canon EOS 1500D' $eos60Ops 2 3
[void]$mToHost.Invoke($null, $null)
Check '1500D connect: keeps SaveTo=2 (SD card backup), does not switch to host' (
    ($W.GetField('canonToHost', $flags).GetValue($null) -eq $false) -and $cam1500.SaveTo -eq 2 -and $cam1500.CapCalls -eq 0
) ("toHost=$($W.GetField('canonToHost', $flags).GetValue($null)) saveTo=$($cam1500.SaveTo) capCalls=$($cam1500.CapCalls)")
[void]$mLiveOn.Invoke($null, $null)
Check '1500D live view enables rear LCD + PC simultaneously (0xD1B0=3)' (
    $cam1500.LiveOn -eq $true -and $cam1500.LiveOut -eq 3
) ("live=$($cam1500.LiveOn) out=$($cam1500.LiveOut)")
$img1500 = $mCapture.Invoke($null, $null)
Check '1500D capture saves on SD card, keeps LV active, uses DSLR half/full (no param1=3)' (
    $img1500.Length -eq $cam1500.PhotoBytes.Length -and $cam1500.SaveTo -eq 2 -and $cam1500.LiveWhenShot -eq $true -and -not $cam1500.SawParam3
) ("len=$($img1500.Length) saveTo=$($cam1500.SaveTo) liveWhenShot=$($cam1500.LiveWhenShot) param3=$($cam1500.SawParam3)")
$inf1500 = ($mInfoJson.Invoke($null, $null) | ConvertFrom-Json)
Check '1500D InfoJson reports canonDslr=true, canonKeepLive=true, saveTo="card", toCard=false (no warning toast)' (
    $inf1500.canonDslr -eq $true -and $inf1500.canonKeepLive -eq $true -and $inf1500.saveTo -eq 'card' -and $inf1500.toCard -eq $false
) ($inf1500 | ConvertTo-Json -Compress)

# --- 14. Canon EOS 1500D left stuck on SaveTo=4 restores SD card (2) on connect, and 0xD1B0=3 refused falls back to 2 ---
$cam1500Stuck = New-Object PbCanonTest.RealisticEos
$cam1500Stuck.IsDslr = $true
$cam1500Stuck.RefuseLcdLive = $true
Reset-Worker $cam1500Stuck 'Canon EOS Rebel T7' $eos60Ops 4 3
[void]$mToHost.Invoke($null, $null)
Check 'Rebel T7 (1500D) left on SaveTo=4 automatically restores SaveTo=2 (SD card)' (
    $cam1500Stuck.SaveTo -eq 2 -and ($W.GetField('canonToHost', $flags).GetValue($null) -eq $false)
) ("saveTo=$($cam1500Stuck.SaveTo) toHost=$($W.GetField('canonToHost', $flags).GetValue($null))")
[void]$mLiveOn.Invoke($null, $null)
Check 'Rebel T7 (1500D) falls back to 0xD1B0=2 if 0xD1B0=3 is refused' (
    $cam1500Stuck.LiveOn -eq $true -and $cam1500Stuck.LiveOut -eq 2
) ("live=$($cam1500Stuck.LiveOn) out=$($cam1500Stuck.LiveOut)")

# --- 15. Canon EOS 1500D transient BUSY on 0xD1B0=3 must NOT fall back to PC-only (2) ---
$cam1500Busy = New-Object PbCanonTest.RealisticEos
$cam1500Busy.IsDslr = $true
$cam1500Busy.BusyLcdLive = $true
Reset-Worker $cam1500Busy 'Canon EOS 1500D' $eos60Ops 2 3
[void]$mLiveOn.Invoke($null, $null)
Check '1500D transient BUSY on 0xD1B0=3 does not downgrade to PC-only (0xD1B0=2)' (
    $cam1500Busy.LiveOut -eq 0 -and -not ($cam1500Busy.LogOps -contains 'SET_D1B0=2')
) ("out=$($cam1500Busy.LiveOut) ops=$($cam1500Busy.LogOps -join ' ')")

# --- 15b. SD card backup on Off (cardOff): a 2000D sends its photos to the laptop alone, live view stays on both screens, card again at the end ---
$cam2000Off = New-Object PbCanonTest.RealisticEos
$cam2000Off.IsDslr = $true
Reset-Worker $cam2000Off 'Canon EOS 2000D' $eos60Ops 2 3
$W.GetField('cardOff', $flags).SetValue($null, $true)
[void]$mToHost.Invoke($null, $null)
Check '2000D + Off: photos go to the laptop (SaveTo=4 + capacity message)' (
    ($W.GetField('canonToHost', $flags).GetValue($null) -eq $true) -and $cam2000Off.SaveTo -eq 4 -and $cam2000Off.CapCalls -ge 1
) ("saveTo=$($cam2000Off.SaveTo) capCalls=$($cam2000Off.CapCalls)")
[void]$mLiveOn.Invoke($null, $null)
$img2000Off = $mCapture.Invoke($null, $null)
Check '2000D + Off: the photo comes from the camera memory, live view stays on both screens' (
    $img2000Off.Length -eq $cam2000Off.PhotoBytes.Length -and $cam2000Off.Saw101B -and -not $cam2000Off.Saw1009OnRam -and $cam2000Off.LiveOut -eq 3 -and $cam2000Off.LiveWhenShot -eq $true -and -not $cam2000Off.SawParam3
) ("len=$($img2000Off.Length) 101B=$($cam2000Off.Saw101B) out=$($cam2000Off.LiveOut) liveWhenShot=$($cam2000Off.LiveWhenShot)")
$inf2000Off = ($mInfoJson.Invoke($null, $null) | ConvertFrom-Json)
Check '2000D + Off: InfoJson says saveTo="host"' ($inf2000Off.saveTo -eq 'host' -and $inf2000Off.canonKeepLive -eq $true) ($inf2000Off | ConvertTo-Json -Compress)
[void]$mToCard.Invoke($null, @($false))
Check '2000D + Off: the camera is put back on its card when it is let go of' ($cam2000Off.SaveTo -eq 2) ("saveTo=$($cam2000Off.SaveTo)")

# A body that takes the setting but never has room for a photo: back on the card at once, before any guest
$cam2000Zero = New-Object PbCanonTest.RealisticEos
$cam2000Zero.IsDslr = $true; $cam2000Zero.ZeroAvailForever = $true
Reset-Worker $cam2000Zero 'Canon EOS 2000D' $eos60Ops 2 3
$W.GetField('cardOff', $flags).SetValue($null, $true)
[void]$mToHost.Invoke($null, $null)
Check '2000D + Off: a camera that cannot do it stays on the card and still takes photos' (
    $cam2000Zero.SaveTo -eq 2 -and ($W.GetField('canonToHost', $flags).GetValue($null) -eq $false) -and ($mCapture.Invoke($null, $null)).Length -eq $cam2000Zero.PhotoBytes.Length
) ("saveTo=$($cam2000Zero.SaveTo)")

# No photo at all in laptop-only: the camera part answers before the booth stops waiting (25 s), and goes back to the card for the next one
$cam2000None = New-Object PbCanonTest.RealisticEos
$cam2000None.IsDslr = $true; $cam2000None.Ignore9128 = $true
Reset-Worker $cam2000None 'Canon EOS 2000D' ([uint16[]]@($eos60Ops | Where-Object { $_ -ne 0x910F })) 2 1
$W.GetField('cardOff', $flags).SetValue($null, $true)
[void]$mToHost.Invoke($null, $null)
$swNone = [Diagnostics.Stopwatch]::StartNew(); $errNone = ''
try { [void]$mCapture.Invoke($null, $null) } catch { $errNone = $_.Exception.GetBaseException().Message }
Check '2000D + Off: no photo -> the real reason comes within 25 s, and the next photo uses the card' (
    $errNone -like 'FOCUS*' -and $swNone.ElapsedMilliseconds -lt 25000 -and $cam2000None.SaveTo -eq 2
) ("$($swNone.ElapsedMilliseconds) ms saveTo=$($cam2000None.SaveTo) $errNone")
$W.GetField('cardOff', $flags).SetValue($null, $false)

# --- 16. Canon EOS Exposure simulation (0xD1B7=1) disabled for bright live view and restored on CloseCamera() ---
$camExp = New-Object PbCanonTest.RealisticEos
$camExp.IsDslr = $true
$camExp.HasExpSim = $true
$camExp.ExpSim = 1
Reset-Worker $camExp 'Canon EOS 6D' $eos60Ops 2 3
[void]$mExpSimOff.Invoke($null, $null)
Check 'Canon 6D disables Exposure simulation (0xD1B7: 1 -> 0) for bright live view' (
    $camExp.ExpSim -eq 0 -and ($W.GetField('canonExpSimChanged', $flags).GetValue($null) -eq $true)
) ("expSim=$($camExp.ExpSim) changed=$($W.GetField('canonExpSimChanged', $flags).GetValue($null))")
[void]$mClose.Invoke($null, $null)
Check 'Canon 6D CloseCamera() restores original Exposure simulation (0xD1B7 -> 1)' (
    $camExp.ExpSim -eq 1 -and (-not $W.GetField('canonExpSimChanged', $flags).GetValue($null))
) ("expSim=$($camExp.ExpSim) changed=$($W.GetField('canonExpSimChanged', $flags).GetValue($null))")

# --- 17. Canon EOS refusing 0xD1B7 (or without 0xD1B7) is safely ignored without failing ---
$camExpRef = New-Object PbCanonTest.RealisticEos
$camExpRef.IsDslr = $true
$camExpRef.HasExpSim = $true
$camExpRef.ExpSim = 1
$camExpRef.RefuseExpSim = $true
Reset-Worker $camExpRef 'Canon EOS 1300D' $eos60Ops 2 3
[void]$mExpSimOff.Invoke($null, $null)
Check 'Canon refusing 0xD1B7 does not throw and leaves canonExpSimChanged=false' (
    $camExpRef.ExpSim -eq 1 -and (-not $W.GetField('canonExpSimChanged', $flags).GetValue($null))
) ("expSim=$($camExpRef.ExpSim) changed=$($W.GetField('canonExpSimChanged', $flags).GetValue($null))")

[void]$mClose.Invoke($null, $null)

# --- 18. Live view brightness assist: ISO raised while live view runs, put back before the shutter ---
function Get-W([string]$n) { $W.GetField($n, $flags).GetValue($null) }
function Set-W([string]$n, $v) { $W.GetField($n, $flags).SetValue($null, $v) }
function New-IsoCam([uint32]$iso) { $c = New-Object PbCanonTest.RealisticEos; $c.IsDslr = $true; $c.HasIso = $true; $c.Iso = $iso; $c }
function Start-Assist([PbCanonTest.RealisticEos]$c, [string]$model, [uint32]$want) {
    Remove-Item -ErrorAction SilentlyContinue $isoFile
    Reset-Worker $c $model $eos60Ops 2 3
    [void]$mToHost.Invoke($null, $null)
    Set-W 'canonLiveIso' ([uint32]$want)
    [void]$mLiveOn.Invoke($null, $null)
}
function Json($m, $a) { ($m.Invoke($null, $a) | ConvertFrom-Json) }

$c1 = New-IsoCam 0x58
Start-Assist $c1 'Canon EOS 2000D' 3200
Check 'assist: ISO 400 -> 3200 when live view starts' ($c1.Iso -eq 0x70 -and (Get-W 'canonIsoBoosted')) ("iso=0x$($c1.Iso.ToString('X')) boosted=$(Get-W 'canonIsoBoosted')")
Check 'assist: crash-recovery note written while raised' (Test-Path $isoFile) ([string](Test-Path $isoFile))
$pj = Json $mExposureJson @()
Check 'assist: Camera check still shows the photo ISO (400), liveAssist true, liveBoost 3200' ($pj.iso -eq 400 -and $pj.liveAssist -eq $true -and $pj.liveBoost -eq 3200 -and $pj.liveFault -eq $false) ($pj | ConvertTo-Json -Compress)

# 2000D keeps live view on for the shot: the ISO must already be back before the first shutter command
$img = $mCapture.Invoke($null, $null)
$ops1 = @($c1.LogOps)
$iBack = [array]::IndexOf($ops1, 'SET_D103=88')
$iShut = -1; for ($k = 0; $k -lt $ops1.Count; $k++) { if ($ops1[$k] -like '9128*' -or $ops1[$k] -eq '910FP') { $iShut = $k; break } }
Check 'assist: 2000D photo taken with live view on, ISO back to 400 BEFORE the shutter command' (
    $img.Length -eq $c1.PhotoBytes.Length -and $c1.LiveWhenShot -eq $true -and $c1.Iso -eq 0x58 -and $iBack -ge 0 -and $iShut -gt $iBack -and -not (Get-W 'canonIsoBoosted')
) ("restoreAt=$iBack shutterAt=$iShut iso=0x$($c1.Iso.ToString('X')) ops=$($ops1 -join ' ')")
Check 'assist: crash-recovery note removed once the ISO is back' (-not (Test-Path $isoFile)) ([string](Test-Path $isoFile))
# the dispatcher marks live view as ended after a photo; the next live view raises the ISO again
Set-W 'live' $false
[void]$mLiveOn.Invoke($null, $null)
Check 'assist: raised again when live view restarts after the photo' ($c1.Iso -eq 0x70 -and (Get-W 'canonIsoBoosted')) ("iso=0x$($c1.Iso.ToString('X'))")

# "release" (the booth sends it at Pose) puts the photo ISO back; the photo itself then has nothing left to do
$st = Json $mLiveAssist @('release')
Check 'assist: release puts the photo ISO back at once and reports it' ($c1.Iso -eq 0x58 -and $st.boosted -eq $false -and $st.shotIso -eq 400) ("iso=0x$($c1.Iso.ToString('X')) st=$($st | ConvertTo-Json -Compress)")
$writes = $c1.IsoWrites
$img = $mCapture.Invoke($null, $null)
Check 'assist: after a release the photo makes no further ISO write' ($c1.IsoWrites -eq $writes -and $img.Length -eq $c1.PhotoBytes.Length) ("writes before=$writes after=$($c1.IsoWrites)")
Set-W 'live' $false
[void]$mLiveOn.Invoke($null, $null)
Check 'assist: a new live view after a release raises it again' ($c1.Iso -eq 0x70) ("iso=0x$($c1.Iso.ToString('X'))")

# Live view off (a non-2000D DSLR drops live view before the shutter) and closing the camera both put it back
[void]$mLiveOff.Invoke($null, $null)
Check 'assist: live view off puts the photo ISO back' ($c1.Iso -eq 0x58 -and -not (Get-W 'canonIsoBoosted')) ("iso=0x$($c1.Iso.ToString('X'))")
Set-W 'live' $false
[void]$mLiveOn.Invoke($null, $null)
[void]$mClose.Invoke($null, $null)
Check 'assist: closing the camera puts the photo ISO back and clears the note' ($c1.Iso -eq 0x58 -and -not (Test-Path $isoFile)) ("iso=0x$($c1.Iso.ToString('X')) note=$(Test-Path $isoFile)")

# A 60D (drops live view for the shot): same guarantee
$c60 = New-IsoCam 0x58
Start-Assist $c60 'Canon EOS 60D' 1600
Check 'assist: 60D raised to 1600' ($c60.Iso -eq 0x68) ("iso=0x$($c60.Iso.ToString('X'))")
$img = $mCapture.Invoke($null, $null)
Check 'assist: 60D photo taken with live view off and ISO back to 400' ($img.Length -eq $c60.PhotoBytes.Length -and $c60.LiveWhenShot -eq $false -and $c60.Iso -eq 0x58) ("iso=0x$($c60.Iso.ToString('X')) live=$($c60.LiveWhenShot)")
[void]$mClose.Invoke($null, $null)

# The operator turns the ISO dial while it is raised: that is their ISO now, never overwritten
$cd = New-IsoCam 0x58
Start-Assist $cd 'Canon EOS 2000D' 3200
$cd.Iso = 0x60; $cd.EvProp(0xD103, 0x60)
$w0 = $cd.IsoWrites
[void]$mLiveOff.Invoke($null, $null)
Check 'assist: an ISO the operator set meanwhile (800) is left alone' ($cd.Iso -eq 0x60 -and $cd.IsoWrites -eq $w0 -and -not (Get-W 'canonIsoBoosted') -and -not (Test-Path $isoFile)) ("iso=0x$($cd.Iso.ToString('X')) writes=$w0->$($cd.IsoWrites)")
[void]$mClose.Invoke($null, $null)

# The camera refuses to take the ISO back: the photo is still taken, the assist switches itself off, the note stays for the next start
$cf = New-IsoCam 0x58
Start-Assist $cf 'Canon EOS 2000D' 3200
$cf.RefuseIso = $true
$img = $mCapture.Invoke($null, $null)
$pf = Json $mExposureJson @()
Check 'assist: refused restore -> photo still taken, assist off (fault), reported to the booth' (
    $img.Length -eq $cf.PhotoBytes.Length -and (Get-W 'canonIsoFault') -and $pf.liveFault -eq $true
) ("fault=$(Get-W 'canonIsoFault') json=$($pf | ConvertTo-Json -Compress)")
Check 'assist: refused restore keeps the crash-recovery note' (Test-Path $isoFile) ([string](Test-Path $isoFile))
Set-W 'live' $false
$cf.RefuseIso = $false
$writesF = $cf.IsoWrites
[void]$mLiveOn.Invoke($null, $null)
Check 'assist: after a fault a new live view makes no ISO write (assist stays off)' ((Get-W 'canonIsoFault') -and $cf.IsoWrites -eq $writesF) ("fault=$(Get-W 'canonIsoFault') writes=$writesF->$($cf.IsoWrites)")
[void]$mClose.Invoke($null, $null)
Check 'assist: closing the camera tries the restore again' ($cf.Iso -eq 0x58 -and $cf.IsoWrites -gt $writesF) ("iso=0x$($cf.Iso.ToString('X'))")

# Crash recovery: a new connection undoes a raised ISO the last session left behind (only when it is still exactly that raised value)
Remove-Item -ErrorAction SilentlyContinue $isoFile
$cr = New-IsoCam 0x70
Reset-Worker $cr 'Canon EOS 2000D' $eos60Ops 2 3
[IO.File]::WriteAllText($isoFile, 'Canon EOS 2000D|88|112')
[void]$mIsoRecover.Invoke($null, $null)
Check 'assist recovery: ISO left at 3200 by a stopped session goes back to 400, note removed' ($cr.Iso -eq 0x58 -and -not (Test-Path $isoFile)) ("iso=0x$($cr.Iso.ToString('X')) note=$(Test-Path $isoFile)")
$cr2 = New-IsoCam 0x60
Reset-Worker $cr2 'Canon EOS 2000D' $eos60Ops 2 3
[IO.File]::WriteAllText($isoFile, 'Canon EOS 2000D|88|112')
[void]$mIsoRecover.Invoke($null, $null)
Check 'assist recovery: an ISO the operator changed since (800) is not touched' ($cr2.Iso -eq 0x60 -and -not (Test-Path $isoFile)) ("iso=0x$($cr2.Iso.ToString('X'))")
$cr3 = New-IsoCam 0x70
Reset-Worker $cr3 'Canon EOS 2000D' $eos60Ops 2 3
[IO.File]::WriteAllText($isoFile, 'Canon EOS 6D|88|112')
[void]$mIsoRecover.Invoke($null, $null)
Check 'assist recovery: a note from another camera is not applied and is kept for that camera' ($cr3.Iso -eq 0x70 -and $cr3.IsoWrites -eq 0 -and (Test-Path $isoFile)) ("iso=0x$($cr3.Iso.ToString('X')) note=$(Test-Path $isoFile)")
[IO.File]::WriteAllText($isoFile, 'garbage')
[void]$mIsoRecover.Invoke($null, $null)
Check 'assist recovery: an unreadable note is ignored and removed' (-not (Test-Path $isoFile)) ([string](Test-Path $isoFile))

# Changing the photo ISO in the Camera check while it is raised: the new value is the photo ISO, live view is raised again from it
$cs1 = New-IsoCam 0x58
Start-Assist $cs1 'Canon EOS 2000D' 3200
$sj = ([string]$mSetExposure.Invoke($null, @('iso=800'))) | ConvertFrom-Json
Check 'assist: setting the photo ISO to 800 reports 800 and keeps live view raised to 3200' ($sj.iso -eq 800 -and $sj.results.iso -eq 'set' -and $cs1.Iso -eq 0x70 -and (Get-W 'canonIsoBoosted')) ("json=$($sj | ConvertTo-Json -Compress) iso=0x$($cs1.Iso.ToString('X'))")
[void]$mLiveAssist.Invoke($null, @('release'))
Check 'assist: ...and the photo ISO that comes back is the new 800' ($cs1.Iso -eq 0x60) ("iso=0x$($cs1.Iso.ToString('X'))")
[void]$mClose.Invoke($null, $null)

# Changing or switching off the wanted live ISO while live view runs
$cc = New-IsoCam 0x58
Start-Assist $cc 'Canon EOS 2000D' 1600
[void]$mLiveAssist.Invoke($null, @('iso=3200'))
Check 'assist: asking for 3200 while at 1600 moves live view to 3200 (photo ISO unchanged)' ($cc.Iso -eq 0x70) ("iso=0x$($cc.Iso.ToString('X'))")
$off = Json $mLiveAssist @('iso=0')
Check 'assist: iso=0 switches it off and puts the photo ISO back' ($cc.Iso -eq 0x58 -and $off.boosted -eq $false -and $off.liveIso -eq 0) ("iso=0x$($cc.Iso.ToString('X')) st=$($off | ConvertTo-Json -Compress)")
$big = Json $mLiveAssist @('iso=25600')
Check 'assist: a wish above the limit (12800) is held to what the camera offers (6400 here)' ($cc.Iso -eq 0x78 -and $big.liveIso -eq 12800 -and $big.boostIso -eq 6400) ("iso=0x$($cc.Iso.ToString('X')) st=$($big | ConvertTo-Json -Compress)")
[void]$mClose.Invoke($null, $null)

# Nothing to do: assist off, ISO already high enough, Auto ISO, ISO locked by the camera mode
$n1 = New-IsoCam 0x58
Start-Assist $n1 'Canon EOS 2000D' 0
Check 'assist off (default): no ISO write at all' ($n1.IsoWrites -eq 0 -and $n1.Iso -eq 0x58) ("writes=$($n1.IsoWrites)")
[void]$mCapture.Invoke($null, $null); [void]$mClose.Invoke($null, $null)
$n2 = New-IsoCam 0x78
Start-Assist $n2 'Canon EOS 2000D' 3200
Check 'assist: ISO already above the wanted one (6400 vs 3200): left alone' ($n2.IsoWrites -eq 0) ("writes=$($n2.IsoWrites)")
[void]$mClose.Invoke($null, $null)
$n3 = New-IsoCam 0x00
Start-Assist $n3 'Canon EOS 2000D' 3200
Check 'assist: Auto ISO is left alone' ($n3.IsoWrites -eq 0) ("writes=$($n3.IsoWrites)")
[void]$mClose.Invoke($null, $null)
$n4 = New-IsoCam 0x58
$n4.HasIso = $false
Start-Assist $n4 'Canon EOS 2000D' 3200
$p4 = Json $mExposureJson @()
Check 'assist: a camera that lists no ISO: not offered (liveAssist false), no write' ($n4.IsoWrites -eq 0 -and ($p4.supported -eq $false -or $p4.liveAssist -eq $false)) ($p4 | ConvertTo-Json -Compress)
[void]$mClose.Invoke($null, $null)
$n5 = New-IsoCam 0x58
Reset-Worker $n5 'Canon EOS 2000D' $eos60Ops 2 3
$n5.EvAvail(0xD103, [uint32[]]@(0x58))   # a mode that fixes the ISO: one choice only
[void]$mPoll.Invoke($null, $null)
Set-W 'canonLiveIso' ([uint32]3200)
[void]$mLiveOn.Invoke($null, $null)
Check 'assist: ISO locked by the camera mode (one choice): left alone, not offered' ($n5.IsoWrites -eq 0 -and ((Json $mExposureJson @()).liveAssist -eq $false)) ("writes=$($n5.IsoWrites)")
[void]$mClose.Invoke($null, $null)

# A camera that never announces the change still works: raised, then put back
$nn = New-IsoCam 0x58
$nn.NoIsoEvent = $true
Start-Assist $nn 'Canon EOS 2000D' 3200
Check 'assist: camera that does not announce ISO changes: raised' ($nn.Iso -eq 0x70 -and (Get-W 'canonIsoBoosted')) ("iso=0x$($nn.Iso.ToString('X'))")
[void]$mLiveAssist.Invoke($null, @('release'))
Check 'assist: ...and put back' ($nn.Iso -eq 0x58 -and -not (Get-W 'canonIsoBoosted')) ("iso=0x$($nn.Iso.ToString('X'))")
[void]$mClose.Invoke($null, $null)

# A camera that says it took the ISO back but still reports the raised one: three tries, then the assist is off
$ns = New-IsoCam 0x58
Start-Assist $ns 'Canon EOS 2000D' 3200
$ns.Iso = 0x70; $ns.IsoStuck = $true
$r = [bool]$mIsoRestore.Invoke($null, @('test'))
Check 'assist: camera keeps the raised ISO after 3 tries -> restore reports failure and sets the fault' ($r -eq $false -and (Get-W 'canonIsoFault')) ("result=$r fault=$(Get-W 'canonIsoFault')")
Remove-Item -ErrorAction SilentlyContinue $isoFile
Set-W 'canonIsoBoosted' $false

Remove-Item -ErrorAction SilentlyContinue $isoFile
if ($fails -eq 0) { Write-Output 'PASS'; exit 0 } else { Write-Output "FAIL ($fails)"; exit 1 }
