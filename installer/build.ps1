# Configures, builds and tests the installer on its own (Release, Ninja, MSVC x64) into build\installer.
# Usage:
#   installer\build.ps1                                   dev installer with an empty payload (for the unit tests)
#   installer\build.ps1 -Payload <payload.zip> -Version 0.1.0
#   installer\build.ps1 -Config Debug -NoTest
# The result is build\installer\ReadbackSetup.exe
param(
    [string]$Payload = "",
    [string]$Version = "0.0.0",
    [string]$BuildDir = "",
    [string]$Config = "Release",
    [switch]$NoTest
)

$root = Split-Path -Parent $PSScriptRoot
if ($BuildDir -eq "") { $BuildDir = Join-Path $root "build\installer" }
$source = Join-Path $root "installer"
$installer = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer"
$env:PATH = "$installer;$env:PATH"
$vswhere = Join-Path $installer "vswhere.exe"
$vs = & $vswhere -latest -products * -property installationPath
$vcvars = Join-Path $vs "VC\Auxiliary\Build\vcvars64.bat"
# cmd expands %PATH% when parsing the whole line, before vcvars runs: the tools are added here
$env:PATH = "C:\Qt\Tools\CMake_64\bin;C:\Qt\Tools\Ninja;$env:PATH"

$payloadArg = ""
if ($Payload -ne "") { $payloadArg = " -DRB_PAYLOAD_ZIP=`"$((Resolve-Path $Payload).Path)`"" }
else { $payloadArg = " -DRB_PAYLOAD_ZIP=" }

$configure = "cmake -S `"$source`" -B `"$BuildDir`" -G Ninja -DCMAKE_BUILD_TYPE=$Config -DCMAKE_C_COMPILER=cl -DCMAKE_CXX_COMPILER=cl -DRB_VERSION=$Version$payloadArg"
$commands = "$configure && cmake --build `"$BuildDir`""
if (-not $NoTest) {
    $commands += " && ctest --test-dir `"$BuildDir`" --output-on-failure"
}
cmd /c "`"$vcvars`" >nul && $commands"
exit $LASTEXITCODE
