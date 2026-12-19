param([string]$Source)
# Checks the Windows print step for a dye-sub page the booth drew at the driver's own sheet pixels (DNP, HiTi, Citizen...).
# It takes the real PowerShell branch out of winprint-worker.mjs (or helper.mjs, the one-shot fallback), runs it against a 300 dpi
# bitmap standing in for the printer (1/100 inch units, like a printer's Graphics), and checks every sampled pixel landed exactly:
# no resize, no blur, no shift, also with a hard margin, an image 1 px off the sheet, and a landscape sheet.
# Run by scripts/test-dye-sub-sheet-print.mjs on Windows. Prints ALL OK, or exits 1.
Add-Type -AssemblyName System.Drawing
$text = [IO.File]::ReadAllText($Source)
$a = $text.IndexOf('elseif ($DyeSub -and -not $Selphy -and $aw -le 0 -and $edgeScale -ge 1')
$b = $text.IndexOf('} elseif ($aw -le 0 -and [Math]::Abs(', $a)
if ($a -lt 0 -or $b -lt 0) { Write-Host 'FAIL: dye-sub 1:1 branch not found'; exit 1 }
$branch = $text.Substring($a, $b - $a)
$cond = $branch.Substring($branch.IndexOf('('), $branch.IndexOf(') {') - $branch.IndexOf('(') + 1)
$body = $branch.Substring($branch.IndexOf(') {') + 3)
$body = $body -replace '& \$addLog', 'Write-Host' -replace '\[Console\]::Out\.WriteLine', 'Write-Host'
$condSb = [ScriptBlock]::Create($cond)
$bodySb = [ScriptBlock]::Create($body)

function New-Noise([int]$w, [int]$h) {
  $bmp = New-Object System.Drawing.Bitmap $w, $h, ([System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
  $rect = New-Object System.Drawing.Rectangle 0, 0, $w, $h
  $bd = $bmp.LockBits($rect, [System.Drawing.Imaging.ImageLockMode]::WriteOnly, $bmp.PixelFormat)
  $bytes = New-Object byte[] ($bd.Stride * $h)
  (New-Object System.Random 7).NextBytes($bytes)
  [System.Runtime.InteropServices.Marshal]::Copy($bytes, 0, $bd.Scan0, $bytes.Length)
  $bmp.UnlockBits($bd)
  return $bmp
}
function Get-Bytes($bmp) {
  $rect = New-Object System.Drawing.Rectangle 0, 0, $bmp.Width, $bmp.Height
  $bd = $bmp.LockBits($rect, [System.Drawing.Imaging.ImageLockMode]::ReadOnly, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
  $bytes = New-Object byte[] ($bd.Stride * $bmp.Height)
  [System.Runtime.InteropServices.Marshal]::Copy($bd.Scan0, $bytes, 0, $bytes.Length)
  $bmp.UnlockBits($bd)
  return @{ b = $bytes; s = $bd.Stride }
}

$fails = 0
foreach ($case in @(
  @{ n = 'DNP 6x4, no hard margin'; iw = 1239; ih = 1845; pw = 413; ph = 615; hx = 0; hy = 0; dpi = 300; take = $true },
  @{ n = 'DNP 6x4, hard margin 4/6 px'; iw = 1239; ih = 1845; pw = 413; ph = 615; hx = (4 / 3.0); hy = 2; dpi = 300; take = $true },
  @{ n = 'image 1 px wider than sheet'; iw = 1240; ih = 1845; pw = 413; ph = 615; hx = 0; hy = 0; dpi = 300; take = $true },
  @{ n = 'landscape sheet'; iw = 1845; ih = 1239; pw = 615; ph = 413; hx = 0; hy = 0; dpi = 300; take = $true },
  @{ n = 'old 1200x1800 page is not taken (stretched as before)'; iw = 1200; ih = 1800; pw = 413; ph = 615; hx = 0; hy = 0; dpi = 300; take = $false },
  @{ n = 'printer at 600 dpi is not taken (stretched as before)'; iw = 1239; ih = 1845; pw = 413; ph = 615; hx = 0; hy = 0; dpi = 600; take = $false }
)) {
  $img = New-Noise $case.iw $case.ih
  $devW = [int][Math]::Round(($case.pw - 2 * $case.hx) * $case.dpi / 100); $devH = [int][Math]::Round(($case.ph - 2 * $case.hy) * $case.dpi / 100)
  $dev = New-Object System.Drawing.Bitmap $devW, $devH, ([System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
  $dev.SetResolution($case.dpi, $case.dpi)
  $g = [System.Drawing.Graphics]::FromImage($dev)
  $g.PageUnit = [System.Drawing.GraphicsUnit]::Inch; $g.PageScale = 0.01
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $e = [pscustomobject]@{ Graphics = $g }
  $page = [pscustomobject]@{ Width = $case.pw; Height = $case.ph }
  $DyeSub = $true; $Selphy = $false; $aw = 0; $edgeScale = 1.0; $hx = [single]$case.hx; $hy = [single]$case.hy
  $took = [bool](& $condSb)
  if ($took -ne $case.take) { Write-Host ("FAIL {0}: branch taken = {1}" -f $case.n, $took); $fails++; $g.Dispose(); $img.Dispose(); $dev.Dispose(); continue }
  if (-not $took) { Write-Host ("OK   {0}" -f $case.n); $g.Dispose(); $img.Dispose(); $dev.Dispose(); continue }
  . $bodySb
  $g.Dispose()
  $kx = 100.0 / $case.dpi
  $ox = [Math]::Round((-$case.hx + ($case.pw - $case.iw * $kx) / 2) / $kx)
  $oy = [Math]::Round((-$case.hy + ($case.ph - $case.ih * $kx) / 2) / $kx)
  $A = Get-Bytes $img; $B = Get-Bytes $dev
  $bad = 0; $checked = 0
  for ($y = 0; $y -lt $devH; $y += 7) {
    $sy = $y - $oy; if ($sy -lt 0 -or $sy -ge $case.ih) { continue }
    for ($x = 0; $x -lt $devW; $x += 5) {
      $sx = $x - $ox; if ($sx -lt 0 -or $sx -ge $case.iw) { continue }
      $checked++
      $ia = $sy * $A.s + $sx * 3; $ib = $y * $B.s + $x * 3
      if ($A.b[$ia] -ne $B.b[$ib] -or $A.b[$ia + 1] -ne $B.b[$ib + 1] -or $A.b[$ia + 2] -ne $B.b[$ib + 2]) { $bad++ }
    }
  }
  if ($bad -eq 0 -and $checked -gt 1000) { Write-Host ("OK   {0}: {1} pixels checked, all exact (offset {2},{3})" -f $case.n, $checked, $ox, $oy) }
  else { Write-Host ("FAIL {0}: {1} of {2} pixels differ" -f $case.n, $bad, $checked); $fails++ }
  $img.Dispose(); $dev.Dispose()
}
if ($fails -eq 0) { Write-Host 'ALL OK' } else { Write-Host "$fails FAILED"; exit 1 }
