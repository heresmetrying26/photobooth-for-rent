param([string]$Printer = 'PB4U L3210 capture', [string]$Sets = '', [string]$Paper = '10 x 15 cm (4 x 6 in)', [string]$Out = '')
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing, System.Printing, ReachFramework
$doc = New-Object System.Drawing.Printing.PrintDocument
$doc.PrinterSettings.PrinterName = $Printer
$pq = (New-Object System.Printing.LocalPrintServer).GetPrintQueue($Printer)
$tx = [xml]([IO.StreamReader]::new($pq.UserPrintTicket.GetXmlStream()).ReadToEnd())
foreach ($pair in ($Sets -split ';' | Where-Object { $_ })) {
  $k, $v = $pair -split '=', 2
  $f = $tx.SelectSingleNode("//*[local-name()='Feature' and @name='$k']")
  if ($f) { $f.SelectSingleNode("*[local-name()='Option']").SetAttribute('name', $v) }
}
$ms = New-Object IO.MemoryStream (,[Text.Encoding]::UTF8.GetBytes($tx.OuterXml))
$vt = $pq.MergeAndValidatePrintTicket($pq.UserPrintTicket, (New-Object System.Printing.PrintTicket($ms))).ValidatedPrintTicket
$dm = (New-Object System.Printing.Interop.PrintTicketConverter($Printer, $pq.ClientPrintSchemaVersion)).ConvertPrintTicketToDevMode($vt, [System.Printing.Interop.BaseDevModeType]::UserDefault)
$hd = [Runtime.InteropServices.Marshal]::AllocHGlobal($dm.Length)
[Runtime.InteropServices.Marshal]::Copy($dm, 0, $hd, $dm.Length)
$doc.PrinterSettings.SetHdevmode($hd); $doc.DefaultPageSettings.SetHdevmode($hd)
[Runtime.InteropServices.Marshal]::FreeHGlobal($hd)
$p = $doc.PrinterSettings.PaperSizes | Where-Object { $_.PaperName -eq $Paper } | Select-Object -First 1
if ($p) { $doc.DefaultPageSettings.PaperSize = $p }
$doc.DefaultPageSettings.Margins = New-Object System.Drawing.Printing.Margins(0, 0, 0, 0)
$doc.PrintController = New-Object System.Drawing.Printing.StandardPrintController
$doc.DocumentName = 'pb4u-cube'

# 27 x 27 patches = every node of the 9 x 9 x 9 RGB cube (levels 0,32,...,224,255), index r*81+g*9+b, row-major.
$lv = @(0, 32, 64, 96, 128, 160, 192, 224, 255)
$bmp = New-Object System.Drawing.Bitmap 1200, 1800, ([System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
$bmp.SetResolution(300, 300)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.Clear([System.Drawing.Color]::White)
$g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::Half
# black registration frame: outer edge at 30 px, 20 px thick
$g.FillRectangle([System.Drawing.Brushes]::Black, 30, 30, 1140, 1740)
$g.FillRectangle([System.Drawing.Brushes]::White, 50, 50, 1100, 1700)
for ($i = 0; $i -lt 729; $i++) {
  $r = (($i * 73 + 29) % 256); $gg = (($i * 151 + 71) % 256); $b = (($i * 211 + 113) % 256)
  $cx = $i % 27; $cy = [math]::Floor($i / 27)
  $br = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb($r, $gg, $b))
  $g.FillRectangle($br, 60 + $cx * 40, 60 + $cy * 62, 40, 62)
  $br.Dispose()
}
$g.Dispose()
$doc.add_PrintPage({ param($s, $e) $e.Graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::NearestNeighbor; $e.Graphics.DrawImage($bmp, 0, 0, $e.PageBounds.Width, $e.PageBounds.Height); $e.HasMorePages = $false })
$doc.Print()
'printed'
