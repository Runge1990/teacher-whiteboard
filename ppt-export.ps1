param(
    [Parameter(Mandatory = $true)][string]$PptPath,
    [Parameter(Mandatory = $true)][string]$OutDir,
    [int]$MaxWidth = 1600,
    [int]$MaxHeight = 900
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

if (-not (Test-Path -LiteralPath $PptPath)) {
    throw "PPT 文件不存在：$PptPath"
}
if (-not (Test-Path -LiteralPath $OutDir)) {
    New-Item -ItemType Directory -Path $OutDir -Force | Out-Null
}

$ppt = $null
$pres = $null

try {
    $ppt = New-Object -ComObject PowerPoint.Application
    try { $ppt.Visible = 0 } catch { }
    try { $ppt.DisplayAlerts = 0 } catch { }

    $pres = $ppt.Presentations.Open($PptPath, $true, $false, $false)
    $slideW = [double]$pres.PageSetup.SlideWidth
    $slideH = [double]$pres.PageSetup.SlideHeight
    $scale = [Math]::Min($MaxWidth / $slideW, $MaxHeight / $slideH)
    $outW = [int][Math]::Round($slideW * $scale)
    $outH = [int][Math]::Round($slideH * $scale)

    $names = @()
    $index = 0
    foreach ($slide in $pres.Slides) {
        $index++
        $name = 'slide-{0:D3}.png' -f $index
        $target = Join-Path -Path $OutDir -ChildPath $name
        $slide.Export($target, 'PNG', $outW, $outH)
        $names += $name
    }

    $manifest = @{
        source = $PptPath
        width  = $outW
        height = $outH
        count  = $index
        slides = $names
    } | ConvertTo-Json -Compress

    Write-Output $manifest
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
