param(
    [Parameter(Mandatory = $true)][string]$ManifestPath
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

if (-not (Test-Path -LiteralPath $ManifestPath)) { throw "Manifest not found: $ManifestPath" }
$cfg = Get-Content -LiteralPath $ManifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
$images = @($cfg.images)
if ($images.Count -eq 0) { throw 'No page images in manifest' }

Add-Type -AssemblyName System.Drawing

$ppt = $null
$pres = $null

try {
    $ppt = New-Object -ComObject PowerPoint.Application
    try { $ppt.Visible = -1 } catch { }
    try { $ppt.DisplayAlerts = 0 } catch { }

    $pres = $ppt.Presentations.Add()
    $first = [System.Drawing.Image]::FromFile($images[0])
    $ratio = $first.Height / $first.Width
    $widthPt = 720
    $heightPt = [Math]::Round($widthPt * $ratio)
    $first.Dispose()

    $pres.PageSetup.SlideWidth = $widthPt
    $pres.PageSetup.SlideHeight = $heightPt

    foreach ($img in $images) {
        if (-not (Test-Path -LiteralPath $img)) { throw "Page image not found: $img" }
        $index = $pres.Slides.Count + 1
        $slide = $pres.Slides.Add($index, 12)
        $slide.Shapes.AddPicture($img, $false, $true, 0, 0, $widthPt, $heightPt) | Out-Null
    }

    $format = if ($cfg.output -like '*.ppt') { 1 } else { 24 }
    $pres.SaveAs($cfg.output, $format)
    Write-Output $cfg.output
}
finally {
    if ($null -ne $pres) {
        try { $pres.Close() } catch { }
        [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($pres)
    }
    if ($null -ne $ppt) {
        try { $ppt.Quit() } catch { }
        [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($ppt)
    }
    [GC]::Collect()
    [GC]::WaitForPendingFinalizers()
}
