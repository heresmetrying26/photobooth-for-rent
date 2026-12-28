# Tests the Windows camera worker's Canon "Save to" setting (0xD11C): photos go to the laptop instead of waiting for the
# SD card, and the camera is put back on the card afterwards (CanonToHost / CanonToCard / CanonAvail).
# Run with Windows PowerShell, the same one the app uses:
#   powershell -ExecutionPolicy Bypass -File tools\print-helper\test-camera-worker-saveto.ps1
# It compiles the worker's C# exactly as camera-worker.ps1 does and feeds it a made-up Canon EOS (no camera needed).
$ErrorActionPreference = 'Stop'
$src = Get-Content -Raw -Encoding UTF8 (Join-Path $PSScriptRoot 'camera-worker.ps1')
$m = [regex]::Match($src, "(?s)\`$cs = @'\r?\n(.*?)\r?\n'@")
if (-not $m.Success) { Write-Output 'FAIL could not find the C# part of camera-worker.ps1'; exit 1 }
# A made-up Canon EOS: answers the event poll (0x9116) with what the test queued, and takes setting writes (0x9110).
$fakeSrc = @'
namespace PbTest
{
    using System;
    using System.Collections.Generic;
    public class FakeEos : Pb4uCam.Ptp
    {
        public List<string> Sets = new List<string>();
        public uint Refuse;          // answer to a "Save to" write (0 = accept it)
        public uint RefuseVal;       // refuse only a "Save to" write of this value (0 = none), e.g. 6 = computer + card
        public int CapacityFails;    // how many PCHDDCapacity (0x911A) calls to refuse before accepting them
        public bool Silent;          // accept it but never announce the change
        public List<byte> Events = new List<byte>();
        static void U(List<byte> l, uint v) { l.Add((byte)v); l.Add((byte)(v >> 8)); l.Add((byte)(v >> 16)); l.Add((byte)(v >> 24)); }
        public void Changed(uint prop, uint val) { U(Events, 16); U(Events, 0xC189); U(Events, prop); U(Events, val); }
        public void Avail(uint prop, int es, params uint[] vals)
        {
            U(Events, (uint)(20 + vals.Length * es)); U(Events, 0xC18A); U(Events, prop); U(Events, es == 4 ? 6U : es == 2 ? 4U : 2U); U(Events, (uint)vals.Length);
            foreach (uint v in vals) { for (int k = 0; k < es; k++) Events.Add((byte)(v >> (8 * k))); }
        }
        public override uint Op(ushort code, params uint[] ps)
        {
            if (code == 0x911A && CapacityFails > 0) { CapacityFails--; return 0x2002; }
            return OK;
        }
        public override uint OpRead(ushort code, out byte[] data, params uint[] ps)
        {
            data = new byte[0];
            if (code == 0x9116) { data = Events.ToArray(); Events.Clear(); }
            return OK;
        }
        public override uint OpWrite(ushort code, byte[] data, params uint[] ps)
        {
            if (code != 0x9110) return OK;
            uint prop = BitConverter.ToUInt32(data, 4), val = BitConverter.ToUInt32(data, 8);
            Sets.Add(prop.ToString("X4") + "=" + val);
            if (prop == 0xD11C && Refuse != 0) return Refuse;
            if (prop == 0xD11C && RefuseVal != 0 && val == RefuseVal) return 0x2002;
            if (!Silent) Changed(prop, val);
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

$toHost = $W.GetMethod('CanonToHost', $flags)
$toCard = $W.GetMethod('CanonToCard', $flags)
$poll = $W.GetMethod('CanonPoll', $flags)
$vals = $W.GetField('eosVals', $flags).GetValue($null)
$avail = $W.GetField('eosAvail', $flags).GetValue($null)
function Get-Flag([string]$n) { return $W.GetField($n, $flags).GetValue($null) }
function New-Eos([object]$cur, [uint32[]]$offers, [int]$es) {
    $e = New-Object PbTest.FakeEos
    $vals.Clear(); $avail.Clear()
    $W.GetField('ptp', $flags).SetValue($null, $e)
    $W.GetField('canonToHost', $flags).SetValue($null, $false)
    $W.GetField('canonHostGaveUp', $flags).SetValue($null, $false)
    if ($null -ne $cur) { $e.Changed(0xD11C, [uint32]$cur) }
    if ($offers) { $e.Avail(0xD11C, $es, $offers) }
    [void]$poll.Invoke($null, $null)                                                                  # the camera's first batch of news
    return $e
}

$e = New-Eos 2 ([uint32[]]@(2, 4)) 4
Check 'save-to: the first poll learns the current value and the choices' ($vals[[uint16]0xD11C] -eq 2 -and ($avail[[uint16]0xD11C] -join ',') -eq '2,4') (($avail[[uint16]0xD11C]) -join ',')
[void]$toHost.Invoke($null, $null)
Check 'save-to: a card camera that offers the computer is set to it' ((Get-Flag 'canonToHost') -and ($e.Sets -join ' ') -eq 'D11C=4') ($e.Sets -join ' ')
[void]$toCard.Invoke($null, @($false))
Check 'save-to: letting go of the camera puts it back on the card' (-not (Get-Flag 'canonToHost') -and ($e.Sets -join ' ') -eq 'D11C=4 D11C=2' -and -not (Get-Flag 'canonHostGaveUp')) ($e.Sets -join ' ')
[void]$toCard.Invoke($null, @($false))
Check 'save-to: putting it back twice writes once' (($e.Sets -join ' ') -eq 'D11C=4 D11C=2') ($e.Sets -join ' ')

$e = New-Eos 2 ([uint32[]]@(2, 4)) 2                                                                 # a model that sends 16 bit values
Check 'save-to: 16 bit choices are read too' (($avail[[uint16]0xD11C] -join ',') -eq '2,4') (($avail[[uint16]0xD11C]) -join ',')

$e = New-Eos 2 ([uint32[]]@(1, 2)) 4
[void]$toHost.Invoke($null, $null)
Check 'save-to: a camera that does not offer the computer is left alone' (-not (Get-Flag 'canonToHost') -and $e.Sets.Count -eq 0) ($e.Sets -join ' ')

$e = New-Eos 2 $null 4
[void]$toHost.Invoke($null, $null)
Check 'save-to: choices not reported: still tries the computer' ((Get-Flag 'canonToHost') -and ($e.Sets -join ' ') -eq 'D11C=4') ($e.Sets -join ' ')

$e = New-Eos $null $null 4
[void]$toHost.Invoke($null, $null)
Check 'save-to: a camera that does not list it is left alone' (-not (Get-Flag 'canonToHost') -and $e.Sets.Count -eq 0) ($e.Sets -join ' ')

$e = New-Eos 2 ([uint32[]]@(2, 4)) 4; $e.Refuse = 0x2002
[void]$toHost.Invoke($null, $null)
Check 'save-to: a camera that refuses stays on the card, no crash' (-not (Get-Flag 'canonToHost') -and $vals[[uint16]0xD11C] -eq 2) ("$($vals[[uint16]0xD11C]) " + ($e.Sets -join ' '))

$e = New-Eos 2 ([uint32[]]@(2, 4)) 4; $e.Silent = $true
[void]$toHost.Invoke($null, $null)
Check 'save-to: accepted and not announced: taken as set (the first photo tells)' ((Get-Flag 'canonToHost')) ($e.Sets -join ' ')

$e = New-Eos 4 ([uint32[]]@(2, 4)) 4
[void]$toHost.Invoke($null, $null)
Check 'save-to: left on the computer by a crashed session: kept, and returned to the card at the end' ((Get-Flag 'canonToHost') -and $e.Sets.Count -eq 0) ($e.Sets -join ' ')
[void]$toCard.Invoke($null, @($false))
Check 'save-to: ... the card value is 2 (SD)' (($e.Sets -join ' ') -eq 'D11C=2') ($e.Sets -join ' ')

$e = New-Eos 2 ([uint32[]]@(2, 4)) 4
[void]$toHost.Invoke($null, $null)
[void]$toCard.Invoke($null, @($true))
Check 'save-to: giving up puts it back and remembers' ((Get-Flag 'canonHostGaveUp') -and -not (Get-Flag 'canonToHost') -and ($e.Sets -join ' ') -eq 'D11C=4 D11C=2') ($e.Sets -join ' ')
[void]$toHost.Invoke($null, $null)
Check 'save-to: after giving up it is not tried again' (-not (Get-Flag 'canonToHost') -and $e.Sets.Count -eq 2) ($e.Sets -join ' ')

# --- SD card backup on Auto: the computer AND the card at once where the camera offers it, otherwise the computer alone, never card first ---
$saveAuto = $W.GetMethod('CanonSaveAuto', $flags)
$dropBoth = $W.GetMethod('CanonAutoDropBoth', $flags)
function New-AutoEos([object]$cur, [uint32[]]$offers) {
    $e = New-Eos $cur $offers 4
    foreach ($n in 'canonSaveBoth', 'canonAutoDropped', 'saveToCard') { $W.GetField($n, $flags).SetValue($null, $false) }
    $W.GetField('setupNote', $flags).SetValue($null, '')
    $W.GetField('cardAuto', $flags).SetValue($null, $true)
    return $e
}
$e = New-AutoEos 2 ([uint32[]]@(2, 4, 6))
[void]$saveAuto.Invoke($null, $null)
Check 'auto: a camera that offers computer + card is set to both' ((Get-Flag 'canonSaveBoth') -and (Get-Flag 'canonToHost') -and ($e.Sets -join ' ') -eq 'D11C=6') ($e.Sets -join ' ')
Check 'auto: ... and the set-up note says the card copy is kept' ([string](Get-Flag 'setupNote') -match 'SD card') ([string](Get-Flag 'setupNote'))
[void]$toCard.Invoke($null, @($false))
Check 'auto: letting go puts it back on the card (2), not 6' (($e.Sets -join ' ') -eq 'D11C=6 D11C=2' -and -not (Get-Flag 'canonSaveBoth')) ($e.Sets -join ' ')

$e = New-AutoEos 2 ([uint32[]]@(2, 4))
[void]$saveAuto.Invoke($null, $null)
Check 'auto: no combined mode offered: the computer alone, never the card first' ((Get-Flag 'canonToHost') -and -not (Get-Flag 'canonSaveBoth') -and ($e.Sets -join ' ') -eq 'D11C=4') ($e.Sets -join ' ')

$e = New-AutoEos 2 ([uint32[]]@(1, 2))
[void]$saveAuto.Invoke($null, $null)
Check 'auto: a card-only camera is left alone' (-not (Get-Flag 'canonToHost') -and $e.Sets.Count -eq 0) ($e.Sets -join ' ')

$e = New-AutoEos 2 ([uint32[]]@(2, 4, 6)); $e.RefuseVal = 6
[void]$saveAuto.Invoke($null, $null)
Check 'auto: the camera refuses computer + card: falls back to the computer alone' ((Get-Flag 'canonToHost') -and -not (Get-Flag 'canonSaveBoth') -and -not (Get-Flag 'canonHostGaveUp') -and ($e.Sets -join ' ') -eq 'D11C=6 D11C=4') ($e.Sets -join ' ')

$e = New-AutoEos 2 ([uint32[]]@(2, 4, 6)); $e.CapacityFails = 1
[void]$saveAuto.Invoke($null, $null)
Check 'auto: the combined attempt gave up (no capacity): the computer alone is still tried once' ((Get-Flag 'canonToHost') -and -not (Get-Flag 'canonSaveBoth') -and -not (Get-Flag 'canonHostGaveUp') -and ($e.Sets -join ' ') -eq 'D11C=6 D11C=2 D11C=4') ($e.Sets -join ' ')

$e = New-AutoEos 2 ([uint32[]]@(2, 4, 6)); $e.CapacityFails = 5
[void]$saveAuto.Invoke($null, $null)
Check 'auto: nothing works: back on the card and remembered, no crash' (-not (Get-Flag 'canonToHost') -and (Get-Flag 'canonHostGaveUp') -and $vals[[uint16]0xD11C] -eq 2) (($e.Sets -join ' ') + ' now ' + $vals[[uint16]0xD11C])

$e = New-AutoEos 6 ([uint32[]]@(2, 4, 6))
[void]$saveAuto.Invoke($null, $null)
Check 'auto: left on computer + card by a crashed session: kept, nothing written' ((Get-Flag 'canonSaveBoth') -and $e.Sets.Count -eq 0) ($e.Sets -join ' ')

$e = New-AutoEos 2 ([uint32[]]@(2, 4, 6))
$W.GetField('canonHostGaveUp', $flags).SetValue($null, $true)
[void]$saveAuto.Invoke($null, $null)
Check 'auto: after an earlier give-up the camera is not fought over: no writes' (-not (Get-Flag 'canonToHost') -and $e.Sets.Count -eq 0 -and (Get-Flag 'canonHostGaveUp')) ($e.Sets -join ' ')

$e = New-AutoEos 2 ([uint32[]]@(2, 4, 6))
[void]$saveAuto.Invoke($null, $null)
$r1 = $dropBoth.Invoke($null, $null)
Check 'auto: no photo reached the computer in the combined mode: the computer alone is tried' ($r1 -and (Get-Flag 'canonToHost') -and -not (Get-Flag 'canonSaveBoth') -and (Get-Flag 'canonAutoDropped') -and ($e.Sets -join ' ') -eq 'D11C=6 D11C=2 D11C=4') ($e.Sets -join ' ')
$r2 = $dropBoth.Invoke($null, $null)
Check 'auto: ... only once per session' (-not $r2 -and $e.Sets.Count -eq 3) ($e.Sets -join ' ')
[void]$toCard.Invoke($null, @($false))
Check 'auto: ... and letting go still returns it to the card (2)' (($e.Sets -join ' ') -eq 'D11C=6 D11C=2 D11C=4 D11C=2') ($e.Sets -join ' ')

$e = New-AutoEos 2 ([uint32[]]@(2, 4, 6))
[void]$saveAuto.Invoke($null, $null)
$W.GetField('cardAuto', $flags).SetValue($null, $false)                                              # the switch is On, not Auto
Check 'on (not auto): the combined mode is never swapped for the computer alone' (-not $dropBoth.Invoke($null, $null) -and (Get-Flag 'canonSaveBoth') -and $e.Sets.Count -eq 1) ($e.Sets -join ' ')
foreach ($n in 'cardAuto', 'canonSaveBoth', 'canonAutoDropped', 'canonToHost', 'canonHostGaveUp') { $W.GetField($n, $flags).SetValue($null, $false) }
$W.GetField('setupNote', $flags).SetValue($null, '')

# --- a Canon 2000D: on its card unless the switch is Off (cardOff) ---
$W.GetField('canon', $flags).SetValue($null, $true)
$W.GetField('camName', $flags).SetValue($null, 'Canon EOS 2000D')
$e = New-AutoEos 2 ([uint32[]]@(2, 4, 6))
[void]$saveAuto.Invoke($null, $null)
Check '2000D on Auto: stays on the card, nothing written' (-not (Get-Flag 'canonToHost') -and $e.Sets.Count -eq 0) ($e.Sets -join ' ')
$W.GetField('cardAuto', $flags).SetValue($null, $false)
$e = New-Eos 2 ([uint32[]]@(2, 4, 6)) 4
[void]$toHost.Invoke($null, $null)
Check '2000D, a caller that says nothing about the card: stays on the card' (-not (Get-Flag 'canonToHost') -and $e.Sets.Count -eq 0) ($e.Sets -join ' ')
$W.GetField('cardOff', $flags).SetValue($null, $true)
$e = New-Eos 2 ([uint32[]]@(2, 4, 6)) 4
[void]$toHost.Invoke($null, $null)
Check '2000D on Off: the computer alone' ((Get-Flag 'canonToHost') -and ($e.Sets -join ' ') -eq 'D11C=4') ($e.Sets -join ' ')
$e = New-Eos 2 ([uint32[]]@(2, 4, 6)) 4; $e.Refuse = 0x2002
[void]$toHost.Invoke($null, $null)
Check '2000D on Off, the camera refuses: stays on the card, no crash' (-not (Get-Flag 'canonToHost') -and $vals[[uint16]0xD11C] -eq 2) ($e.Sets -join ' ')
$W.GetField('cardOff', $flags).SetValue($null, $false)
$W.GetField('canon', $flags).SetValue($null, $false)
$W.GetField('camName', $flags).SetValue($null, '')
$W.GetField('canonToHost', $flags).SetValue($null, $false)

# --- the three Canon statuses the booth's Canon guide reads from the camera list (ListJson) ---
$listJson = $W.GetMethod('ListJson', $flags)
$W.GetField('ListDevs', [Reflection.BindingFlags]'Public,NonPublic,Static').SetValue($null, [Func[System.Collections.Generic.List[Pb4uCam.DevInfo]]]{ return , (New-Object 'System.Collections.Generic.List[Pb4uCam.DevInfo]') })
function Canon-Status([bool]$canon, [bool]$toHost, [bool]$noAfBad, [bool]$focusInShot) {
    $e = New-Eos 2 ([uint32[]]@(2, 4)) 4
    $W.GetField('canon', $flags).SetValue($null, $canon)
    $W.GetField('canonToHost', $flags).SetValue($null, $toHost)
    $W.GetField('canonNoAfBad', $flags).SetValue($null, $noAfBad)
    $W.GetField('canonFocusInShot', $flags).SetValue($null, $focusInShot)
    return ($listJson.Invoke($null, $null) | ConvertFrom-Json)
}
$s = Canon-Status $true $false $false $true
Check 'status: a Canon saving on the card, focusing in the shot' ($s.toCard -eq $true -and $s.focusInShot -eq $true -and $s.noAfOff -eq $false) ($s | ConvertTo-Json -Compress)
$s = Canon-Status $true $true $false $false
Check 'status: a Canon sending photos to the laptop, focused beforehand' ($s.toCard -eq $false -and $s.focusInShot -eq $false -and $s.noAfOff -eq $false) ($s | ConvertTo-Json -Compress)
$s = Canon-Status $true $true $true $true
Check 'status: the press without focusing turned off' ($s.noAfOff -eq $true -and $s.toCard -eq $false) ($s | ConvertTo-Json -Compress)
$s = Canon-Status $false $false $true $true
Check 'status: not a Canon: all three false' ($s.toCard -eq $false -and $s.focusInShot -eq $false -and $s.noAfOff -eq $false) ($s | ConvertTo-Json -Compress)

# --- older Canon (!Has 0x9128) and lens on MF (0xD108 = 3) ---
$ops = $W.GetField('ops', $flags).GetValue($null)
$infoJson = $W.GetMethod('InfoJson', $flags)
$canonLensMf = $W.GetMethod('CanonLensMf', $flags)
$ops.Clear(); [void]$ops.Add([uint16]0x910F)
$W.GetField('canon', $flags).SetValue($null, $true)
$W.GetField('nikon', $flags).SetValue($null, $false)
$W.GetField('sony', $flags).SetValue($null, $false)
$W.GetField('canonNoAfBad', $flags).SetValue($null, $true)
$W.GetField('canonFocusInShot', $flags).SetValue($null, $true)
$e = New-Eos 2 ([uint32[]]@(2, 4)) 4
$e.Changed(0xD108, 0)
[void]$poll.Invoke($null, $null)
$inf = ($infoJson.Invoke($null, $null) | ConvertFrom-Json)
Check 'older Canon InfoJson: preFocus=false, olderCanon=true, lensMf=false' (-not $inf.preFocus -and $inf.olderCanon -and -not $inf.lensMf) ($inf | ConvertTo-Json -Compress)
$s = ($listJson.Invoke($null, $null) | ConvertFrom-Json)
Check 'older Canon on AF: olderCanon=true, lensMf=false' ($s.olderCanon -eq $true -and $s.lensMf -eq $false -and $s.focusInShot -eq $true) ($s | ConvertTo-Json -Compress)
$e.Changed(0xD108, 3)
[void]$poll.Invoke($null, $null)
$infMf = ($infoJson.Invoke($null, $null) | ConvertFrom-Json)
Check 'Canon lens on MF (0xD108=3): CanonLensMf=true, InfoJson lensMf=true' (([bool]$canonLensMf.Invoke($null, $null)) -and $infMf.lensMf) ($infMf | ConvertTo-Json -Compress)
$ops.Clear(); [void]$ops.Add([uint16]0x9128)
$infNew = ($infoJson.Invoke($null, $null) | ConvertFrom-Json)
Check 'newer Canon (0x9128) InfoJson: preFocus=true, olderCanon=false' ($infNew.preFocus -and -not $infNew.olderCanon) ($infNew | ConvertTo-Json -Compress)
$sMf = $listJson.Invoke($null, $null) | ConvertFrom-Json
Check 'ListJson when lensMf=true clears focusInShot and noAfOff' ($sMf.lensMf -eq $true -and $sMf.focusInShot -eq $false -and $sMf.noAfOff -eq $false) ($sMf | ConvertTo-Json -Compress)

$W.GetField('saveToCard', $flags).SetValue($null, $true)
$W.GetField('canonToHost', $flags).SetValue($null, $false)
$sSc = $listJson.Invoke($null, $null) | ConvertFrom-Json
$infSc = $infoJson.Invoke($null, $null) | ConvertFrom-Json
Check 'saveToCard=true suppresses toCard warning in ListJson and InfoJson' (-not $sSc.toCard -and -not $infSc.toCard) ($infSc | ConvertTo-Json -Compress)

$ops.Clear()
$vals.Clear()
$W.GetField('canon', $flags).SetValue($null, $false)
$W.GetField('canonNoAfBad', $flags).SetValue($null, $false)
$W.GetField('canonFocusInShot', $flags).SetValue($null, $false)
$W.GetField('saveToCard', $flags).SetValue($null, $false)
$W.GetField('ptp', $flags).SetValue($null, $null)

if ($fails -eq 0) { Write-Output 'PASS'; exit 0 } else { Write-Output "FAIL ($fails)"; exit 1 }
