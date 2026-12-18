param(
    [Parameter(Mandatory = $true)][string]$ManifestPath
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

if (-not (Test-Path -LiteralPath $ManifestPath)) { throw "Manifest not found: $ManifestPath" }
$cfg = Get-Content -LiteralPath $ManifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
$images = @($cfg.images)
if ($images.Count -eq 0) { throw 'No page images in manifest' }

$word = $null
$doc = $null

try {
    $word = New-Object -ComObject Word.Application
    try { $word.Visible = 0 } catch { }
    try { $word.DisplayAlerts = 0 } catch { }

    $doc = $word.Documents.Add()
    $ps = $doc.Sections.Item(1).PageSetup
    $ps.PageWidth = $word.CentimetersToPoints(21)
    $ps.PageHeight = $word.CentimetersToPoints(29.7)
    $ps.TopMargin = 0
    $ps.BottomMargin = 0
    $ps.LeftMargin = 0
    $ps.RightMargin = 0
    $usableW = $ps.PageWidth
    $usableH = $ps.PageHeight

    $sel = $word.Selection
    $first = $true
    foreach ($img in $images) {
        if (-not (Test-Path -LiteralPath $img)) { throw "Page image not found: $img" }
        if (-not $first) { $sel.InsertBreak(7) }
        $first = $false
        $shape = $sel.InlineShapes.AddPicture($img, $false, $true)
        try { $shape.LockAspectRatio = -1 } catch { }
        if ($shape.Width -gt $usableW) {
            $r = $usableW / $shape.Width
            $shape.Width = $usableW
            $shape.Height = $shape.Height * $r
        }
        if ($shape.Height -gt $usableH) {
            $r = $usableH / $shape.Height
            $shape.Height = $usableH
            $shape.Width = $shape.Width * $r
        }
        $sel.EndKey(6) | Out-Null
    }

    $format = if ($cfg.output -like '*.doc') { 0 } else { 16 }
    $doc.SaveAs([ref]$cfg.output, [ref]$format)
    Write-Output $cfg.output
}
finally {
    if ($null -ne $doc) {
        try { $doc.Close([ref]0) } catch { }
        [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($doc)
    }
    if ($null -ne $word) {
        try { $word.Quit() } catch { }
        [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($word)
    }
    [GC]::Collect()
    [GC]::WaitForPendingFinalizers()
}
