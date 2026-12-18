param(
    [Parameter(Mandatory = $true)][string]$WordPath,
    [Parameter(Mandatory = $true)][string]$OutDir
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

if (-not (Test-Path -LiteralPath $WordPath)) {
    throw "Word 文件不存在：$WordPath"
}
if (-not (Test-Path -LiteralPath $OutDir)) {
    New-Item -ItemType Directory -Path $OutDir -Force | Out-Null
}

$pdfPath = Join-Path -Path $OutDir -ChildPath 'document.pdf'
$word = $null
$doc = $null

try {
    $word = New-Object -ComObject Word.Application
    try { $word.Visible = 0 } catch { }
    try { $word.DisplayAlerts = 0 } catch { }

    $doc = $word.Documents.Open($WordPath, $false, $true)
    $doc.ExportAsFixedFormat($pdfPath, 17)
    Write-Output $pdfPath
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
