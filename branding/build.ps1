# Builds the brand tool (build\branding) and regenerates every file in branding\out.
# The installer images are made only when the source image exists (source\installer-source.png).
# Usage: powershell -ExecutionPolicy Bypass -File branding\build.ps1
$ErrorActionPreference = "Stop"
$branding = $PSScriptRoot
$root = Split-Path -Parent $branding
$installer = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer"
$env:PATH = "$installer;$env:PATH"
$vs = & (Join-Path $installer "vswhere.exe") -latest -products * -property installationPath
$vcvars = Join-Path $vs "VC\Auxiliary\Build\vcvars64.bat"
$env:PATH = "C:\Qt\Tools\CMake_64\bin;C:\Qt\Tools\Ninja;C:\Qt\6.8.1\msvc2022_64\bin;$env:PATH"

$bdir = Join-Path $root "build\branding"
$cmd = "cd /d `"$root`" && cmake -S branding/tools -B `"$bdir`" -G Ninja -DCMAKE_BUILD_TYPE=Release -DCMAKE_CXX_COMPILER=cl -DCMAKE_PREFIX_PATH=C:/Qt/6.8.1/msvc2022_64 && cmake --build `"$bdir`""
cmd /c "`"$vcvars`" >nul && $cmd"
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

$tool = Join-Path $bdir "brandtool.exe"
$out = Join-Path $branding "out"
New-Item -ItemType Directory -Force $out | Out-Null
function Run { & $tool @args; if ($LASTEXITCODE -ne 0) { throw "brandtool failed: $args" } }

$full = "$branding\readback-icon.svg"; $small = "$branding\readback-icon-small.svg"
Run ico "$out\readback.ico" $small $full
Run png $full "$out\readback-256.png" 256
Run png $full "$out\readback-64.png" 64
Run png $small "$out\readback-32.png" 32
Run png $small "$out\readback-16.png" 16
Run png "$branding\readback-mono.svg" "$out\readback-mono-64.png" 64
Run png "$branding\jacinsoft-symbol.svg" "$out\jacinsoft-256.png" 256
Run png "$branding\jacinsoft-symbol-white.svg" "$out\jacinsoft-white-256.png" 256

$photo = "$branding\source\installer-source.png"
if (Test-Path $photo) {
    # 1376x768 source. 1280x840 (640x420 @2x): 1170x768 crop keeping the globe, aircraft and satellite on the right
    Run image $photo "$out\installer-background.png" crop=206:0:1170:768 resize=1280x840 gradient=45:85
    # 1280x160 strip across the aircraft and its data link, darkened
    Run image $photo "$out\installer-banner.png" crop=206:385:1170:146 resize=1280x160 darken=0.25 gradient=45:70
} else {
    Write-Host "No $photo yet: installer images skipped"
}
Write-Host "Brand assets regenerated in $out"
