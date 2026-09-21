<#
Packages the extension into a .zip ready for upload to the Chrome Web Store / Firefox
Add-ons. Includes only what manifest.json actually references (content scripts,
background worker, popup, icons, web-accessible resources) plus manifest.json itself.
Dev-only files (test *.md docs, README, .git, the broken katex/fonts.zip placeholder,
katex/README.md) are left out.
#>

$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $root

$manifest = Get-Content -Raw -Path (Join-Path $root 'manifest.json') | ConvertFrom-Json
$version  = $manifest.version

$distDir = Join-Path $root 'dist'
if (-not (Test-Path $distDir)) { New-Item -ItemType Directory -Path $distDir | Out-Null }

$zipName = "markdown-viewer-v$version.zip"
$zipPath = Join-Path $distDir $zipName
if (Test-Path $zipPath) { Remove-Item $zipPath -Force }

$stagingDir = Join-Path $env:TEMP "markdown-viewer-package-$([guid]::NewGuid())"
New-Item -ItemType Directory -Path $stagingDir | Out-Null

# Files/folders the store package needs, driven by manifest.json's
# content_scripts, background, action, icons, and web_accessible_resources.
$include = @(
    'manifest.json',
    'background.js',
    'bridge.js',
    'parser.js',
    'diagram-math.js',
    'lightbox.js',
    'editor.js',
    'content.js',
    'content.css',
    'popup.html',
    'popup.css',
    'popup.js',
    'mermaid.min.js',
    'icons',
    'katex'
)

# Files that ship inside an included folder but shouldn't be in the package.
$exclude = @(
    'katex\README.md'
)

try {
    foreach ($item in $include) {
        $src = Join-Path $root $item
        if (-not (Test-Path $src)) {
            Write-Warning "Missing expected file/folder: $item"
            continue
        }
        if ((Get-Item $src).PSIsContainer) {
            Copy-Item -Path $src -Destination $stagingDir -Recurse -Force
        } else {
            Copy-Item -Path $src -Destination $stagingDir -Force
        }
    }

    foreach ($rel in $exclude) {
        $path = Join-Path $stagingDir $rel
        if (Test-Path $path) { Remove-Item $path -Force }
    }

    # Build the zip by hand (rather than Compress-Archive) so entry paths use
    # forward slashes — Compress-Archive on Windows PowerShell 5.1 writes
    # backslash-separated entries, which violates the zip spec and can trip up
    # strict store validators / unzip tools on other platforms.
    Add-Type -AssemblyName System.IO.Compression
    $zipStream = [System.IO.File]::Open($zipPath, [System.IO.FileMode]::Create)
    $archive = New-Object System.IO.Compression.ZipArchive($zipStream, [System.IO.Compression.ZipArchiveMode]::Create)
    try {
        Get-ChildItem -Path $stagingDir -Recurse -File | ForEach-Object {
            $relPath = $_.FullName.Substring($stagingDir.Length + 1) -replace '\\', '/'
            $entry = $archive.CreateEntry($relPath, [System.IO.Compression.CompressionLevel]::Optimal)
            $entryStream = $entry.Open()
            try {
                $fileStream = [System.IO.File]::OpenRead($_.FullName)
                try { $fileStream.CopyTo($entryStream) } finally { $fileStream.Dispose() }
            } finally { $entryStream.Dispose() }
        }
    } finally {
        $archive.Dispose()
        $zipStream.Dispose()
    }
} finally {
    if (Test-Path $stagingDir) { Remove-Item -Path $stagingDir -Recurse -Force }
}

$sizeKB = [math]::Round((Get-Item $zipPath).Length / 1KB, 1)
Write-Host "Packaged extension -> $zipPath ($sizeKB KB)" -ForegroundColor Green
