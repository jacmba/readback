# Builds the EFB app and its Community package, without the package tool of the SDK (an EFB app is only copied files):
#   1. copies the EFB API and the MSFS SDK of the MSFS 2024 SDK sample into efb\sdk (git-ignored)
#   2. npm install + npm run build in a Node.js container (docker-compose.yml; starts Docker Desktop if its engine is not running)
#      -> PackageSources\Readback\dist
#   3. Packages\jacinsoft-readback: html_ui\efb_ui\efb_apps\Readback + manifest.json + layout.json
# Usage: powershell -ExecutionPolicy Bypass -File efb\build.ps1 [-Sdk "C:\MSFS 2024 SDK"]
param(
    [string]$Sdk = "C:\MSFS 2024 SDK",
    # runs the unit tests (Vitest, in the Node.js container) instead of building the package
    [switch]$Test
)

$ErrorActionPreference = "Stop"
$root = $PSScriptRoot
$app = Join-Path $root "PackageSources\Readback"
$package = Join-Path $root "Packages\jacinsoft-readback"

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    Write-Error "Docker (Docker Desktop) is needed to build the EFB app"
    exit 1
}

# the Docker engine must be running: start Docker Desktop if it is not, and wait for it
function Test-DockerEngine {
    $ErrorActionPreference = "Continue"
    & docker info --format "{{.ServerVersion}}" 2>$null | Out-Null
    return $LASTEXITCODE -eq 0
}
if (-not (Test-DockerEngine)) {
    $desktop = Join-Path $env:ProgramFiles "Docker\Docker\Docker Desktop.exe"
    if (-not (Test-Path $desktop)) {
        Write-Error "The Docker engine is not running: start Docker Desktop and build again"
        exit 1
    }
    Write-Host "Starting Docker Desktop..."
    Start-Process $desktop
    $deadline = (Get-Date).AddSeconds(180)
    while (-not (Test-DockerEngine)) {
        if ((Get-Date) -gt $deadline) {
            Write-Error "The Docker engine did not start within 3 minutes: check Docker Desktop and build again"
            exit 1
        }
        Start-Sleep -Seconds 3
    }
    Write-Host "Docker engine ready"
}

# 1. dependencies of the SDK sample
$sample = Join-Path $Sdk "Samples\DevmodeProjects\EFB\PackageSources"
$sdkCopy = Join-Path $root "sdk"
if (-not (Test-Path (Join-Path $sdkCopy "efb_api"))) {
    if (-not (Test-Path $sample)) { Write-Error "EFB sample not found in $sample"; exit 1 }
    New-Item -ItemType Directory -Force $sdkCopy | Out-Null
    Copy-Item -Recurse (Join-Path $sample "efb_api") $sdkCopy
    Copy-Item -Recurse (Join-Path $sample "vendor") $sdkCopy
}

# -Test: unit tests only
if ($Test) {
    $ErrorActionPreference = "Continue"
    & docker compose -f (Join-Path $root "docker-compose.yml") run --rm test
    $code = $LASTEXITCODE
    $ErrorActionPreference = "Stop"
    if ($code -ne 0) { Write-Error "The unit tests failed"; exit 1 }
    exit 0
}

# 2. bundle in the Node.js container
$dist = Join-Path $app "dist"
if (Test-Path $dist) { Remove-Item -Recurse -Force $dist }
$ErrorActionPreference = "Continue"  # docker writes its progress to stderr
& docker compose -f (Join-Path $root "docker-compose.yml") run --rm build
$ErrorActionPreference = "Stop"
if ($LASTEXITCODE -ne 0 -or -not (Test-Path (Join-Path $dist "Readback.js"))) {
    Write-Error "The build of the EFB app failed"
    exit 1
}

# 3. Community package
if (Test-Path $package) { Remove-Item -Recurse -Force $package }
$target = Join-Path $package "html_ui\efb_ui\efb_apps\Readback"
New-Item -ItemType Directory -Force $target | Out-Null
Copy-Item -Recurse (Join-Path $app "dist\*") $target

$files = Get-ChildItem $package -Recurse -File
$content = foreach ($file in $files) {
    [ordered]@{
        path = $file.FullName.Substring($package.Length + 1).Replace("\", "/")
        size = $file.Length
        date = $file.LastWriteTimeUtc.ToFileTimeUtc()
    }
}
$layout = [ordered]@{ content = @($content) }
$utf8 = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText((Join-Path $package "layout.json"), ($layout | ConvertTo-Json -Depth 4), $utf8)

$size = [long]($files | Measure-Object -Property Length -Sum).Sum
# the version of the app is the one of package.json (also read by scripts\package.ps1)
$version = (Get-Content -Raw (Join-Path $app "package.json") | ConvertFrom-Json).version
$manifest = [ordered]@{
    dependencies         = @()
    content_type         = "MISC"
    title                = "Readback"
    manufacturer         = ""
    creator              = "Jacinsoft"
    package_version      = $version
    minimum_game_version = "1.0.0"
    release_notes        = [ordered]@{ neutral = [ordered]@{ LastUpdate = ""; OlderHistory = "" } }
    total_package_size   = "{0:D20}" -f $size
}
[System.IO.File]::WriteAllText((Join-Path $package "manifest.json"), ($manifest | ConvertTo-Json -Depth 4), $utf8)
Write-Host "EFB package: $package"
