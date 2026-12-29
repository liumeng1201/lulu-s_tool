# Draw PWA icon PNGs with GDI+ (no third-party dependencies)
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File deploy\make_icons.ps1
# NOTE: keep this file ASCII-only (Windows PowerShell 5.1 reads BOM-less scripts as ANSI)
Add-Type -AssemblyName System.Drawing

$repo = Split-Path -Parent $PSScriptRoot
$out = Join-Path $repo 'app\public\icons'
New-Item -ItemType Directory -Force -Path $out | Out-Null

function Color([string]$hex) { return [System.Drawing.ColorTranslator]::FromHtml($hex) }
function Brush([string]$hex) { return New-Object System.Drawing.SolidBrush((Color $hex)) }
function InkPen([string]$hex, [single]$w) {
  $p = New-Object System.Drawing.Pen((Color $hex), $w)
  $p.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
  $p.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
  $p.LineJoin = [System.Drawing.Drawing2D.LineJoin]::Round
  return $p
}

function Draw-Icon([int]$size, [string]$file, [bool]$maskable) {
  $bmp = New-Object System.Drawing.Bitmap($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.Clear((Color '#FFF3EA'))
  $k = $size / 512.0
  $g.ScaleTransform([single]$k, [single]$k)

  # soft background circle
  $g.FillEllipse((Brush '#FFE7DB'), [single](256 - 232), [single](272 - 232), [single]464, [single]464)

  if ($maskable) {
    # shrink content into the safe zone
    $m = New-Object System.Drawing.Drawing2D.Matrix
    $m.Translate([single]256, [single]268)
    $m.Scale([single]0.76, [single]0.76)
    $m.Translate([single]-256, [single]-268)
    $g.Transform = $m
  }

  # stem
  $stem = New-Object System.Drawing.Drawing2D.GraphicsPath
  $stem.AddBezier([single]256, [single]162, [single]256, [single]142, [single]259, [single]122, [single]266, [single]102)
  $g.DrawPath((InkPen '#3F9E6E' 16), $stem)

  # left leaf
  $leafL = New-Object System.Drawing.Drawing2D.GraphicsPath
  $leafL.AddBezier([single]250, [single]166, [single]214, [single]122, [single]166, [single]116, [single]134, [single]144)
  $leafL.AddBezier([single]134, [single]144, [single]176, [single]166, [single]218, [single]172, [single]250, [single]166)
  $leafL.CloseFigure()
  $g.FillPath((Brush '#58C08A'), $leafL)

  # right leaf
  $leafR = New-Object System.Drawing.Drawing2D.GraphicsPath
  $leafR.AddBezier([single]262, [single]166, [single]298, [single]122, [single]346, [single]116, [single]378, [single]144)
  $leafR.AddBezier([single]378, [single]144, [single]336, [single]166, [single]294, [single]172, [single]262, [single]166)
  $leafR.CloseFigure()
  $g.FillPath((Brush '#58C08A'), $leafR)

  # body
  $g.FillEllipse((Brush '#FF6F61'), [single](256 - 172), [single](302 - 150), [single]344, [single]300)

  # highlight arc
  $hl = New-Object System.Drawing.Drawing2D.GraphicsPath
  $hl.AddBezier([single]168, [single]252, [single]180, [single]216, [single]206, [single]190, [single]240, [single]180)
  $g.DrawPath((InkPen '#FF9E92' 24), $hl)

  # cheeks
  $g.FillEllipse((Brush '#FFB3A8'), [single](154 - 24), [single](340 - 24), [single]48, [single]48)
  $g.FillEllipse((Brush '#FFB3A8'), [single](358 - 24), [single](340 - 24), [single]48, [single]48)

  # eyes and highlights
  $dark = Brush '#4A3630'
  $g.FillEllipse($dark, [single](198 - 19), [single](300 - 19), [single]38, [single]38)
  $g.FillEllipse($dark, [single](314 - 19), [single](300 - 19), [single]38, [single]38)
  $white = Brush '#FFFFFF'
  $g.FillEllipse($white, [single](204 - 6), [single](294 - 6), [single]12, [single]12)
  $g.FillEllipse($white, [single](320 - 6), [single](294 - 6), [single]12, [single]12)

  # mouth
  $mouth = New-Object System.Drawing.Drawing2D.GraphicsPath
  $mouth.AddBezier([single]224, [single]342, [single]245.3, [single]366, [single]266.7, [single]366, [single]288, [single]342)
  $g.DrawPath((InkPen '#4A3630' 14), $mouth)

  $g.Dispose()
  $bmp.Save($file, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
  Write-Output ("rendered " + $file + " (" + $size + " px)")
}

Draw-Icon 512 (Join-Path $out 'icon-512.png') $false
Draw-Icon 512 (Join-Path $out 'icon-512-maskable.png') $true
Draw-Icon 192 (Join-Path $out 'icon-192.png') $false
Draw-Icon 180 (Join-Path $out 'apple-touch-icon.png') $false
