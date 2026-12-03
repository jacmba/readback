# Builds the Readback EFB package and writes a single installer: efb\build.ps1 makes the Community package, then
# docs\manual\build_manual.py prints the user manual (Python 3 and Edge or Chrome), then installer\ embeds it all
# (with the license documents and the manual) as dist\ReadbackSetup-<version>-<commit>.exe.
# Usage: powershell -ExecutionPolicy Bypass -File scripts\package.ps1 [-SkipEfb] [-Sign]
#   -SkipEfb  do not run efb\build.ps1: use the efb\Packages\jacinsoft-readback that is already built
#   -Sign     sign the setup exe with signtool (SHA-256, DigiCert timestamp, certificate from the store)
# The version is the one of efb\PackageSources\Readback\package.json.
param(
    [switch]$SkipEfb,
    [switch]$Sign
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot

function Find-SignTool {
    $kits = "${env:ProgramFiles(x86)}\Windows Kits\10\bin"
    if (-not (Test-Path $kits)) { return $null }
    Get-ChildItem $kits -Recurse -Filter signtool.exe -ErrorAction SilentlyContinue |
        Where-Object { $_.FullName -like "*\x64\signtool.exe" } |
        Sort-Object FullName -Descending |
        Select-Object -First 1
}

function Sign-File([string]$path, $tool) {
    if (-not $tool) { return }
    & $tool.FullName sign /fd sha256 /tr http://timestamp.digicert.com /td sha256 /a $path
    if ($LASTEXITCODE -ne 0) { Write-Error "signtool failed: $path"; exit 1 }
}

if (-not $SkipEfb) {
    & powershell -ExecutionPolicy Bypass -File (Join-Path $root "efb\build.ps1")
    if ($LASTEXITCODE -ne 0) { Write-Error "EFB package build failed"; exit 1 }
}
$package = Join-Path $root "efb\Packages\jacinsoft-readback"
if (-not (Test-Path (Join-Path $package "manifest.json"))) { Write-Error "EFB package not found in $package"; exit 1 }

$version = (Get-Content -Raw (Join-Path $root "efb\PackageSources\Readback\package.json") | ConvertFrom-Json).version
if (-not $version) { Write-Error "version not found in efb\PackageSources\Readback\package.json"; exit 1 }
$commit = (git -C $root rev-parse --short HEAD).Trim()
$work = Join-Path ([System.IO.Path]::GetTempPath()) ("readback-package-" + [guid]::NewGuid().ToString("N"))
$stage = Join-Path $work "stage"
$zip = Join-Path $work "payload.zip"
New-Item -ItemType Directory -Force $stage | Out-Null

try {
    # Community package
    Copy-Item -Recurse $package (Join-Path $stage "Community\jacinsoft-readback")

    # License and notices: the installer puts the Readback folder in its install folder
    $docs = Join-Path $stage "Readback"
    New-Item -ItemType Directory -Force $docs | Out-Null
    Copy-Item (Join-Path $root "LICENSE") (Join-Path $docs "LICENSE.txt")
    Copy-Item (Join-Path $root "NOTICE.txt"), (Join-Path $root "THIRD-PARTY-NOTICES.txt") $docs
    Copy-Item (Join-Path $root "installer\INSTALL.txt") $stage

    # User manual: the installer offers a Start menu shortcut when Readback\Readback-Manual.pdf is in the payload
    & python (Join-Path $root "docs\manual\build_manual.py") --version $version --output (Join-Path $docs "Readback-Manual.pdf")
    if ($LASTEXITCODE -ne 0) { Write-Error "User manual build failed"; exit 1 }

    Compress-Archive -Path (Join-Path $stage "*") -DestinationPath $zip

    & powershell -ExecutionPolicy Bypass -File (Join-Path $root "installer\build.ps1") -Payload $zip -Version $version
    if ($LASTEXITCODE -ne 0) { Write-Error "Installer build or tests failed"; exit 1 }

    $dist = Join-Path $root "dist"
    New-Item -ItemType Directory -Force $dist | Out-Null
    $setup = Join-Path $dist "ReadbackSetup-$version-$commit.exe"
    Copy-Item (Join-Path $root "build\installer\ReadbackSetup.exe") $setup -Force
    if ($Sign) {
        $signtool = Find-SignTool
        if (-not $signtool) { Write-Warning "signtool.exe not found (Windows SDK): the setup is not signed" }
        else { Sign-File $setup $signtool }
    }
    Write-Host "Installer: $setup"
} finally {
    if (Test-Path $work) { Remove-Item -Recurse -Force $work }
}
