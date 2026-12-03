---
name: build-and-verify
description: Build, test and package Readback on Windows (EFB app in Docker, installer with CMake/GoogleTest, setup exe). Use after any code change, before saying a task is done, or when the maintainer asks for an installer.
---

# Build and verify Readback

Script execution is disabled on this machine: always call scripts as
`powershell -ExecutionPolicy Bypass -File <script>`. Node.js is not installed on the host; the EFB app builds in
Docker (Docker Desktop is started by the script if needed, up to 3 minutes).

## EFB app (any change under `efb/`)

1. Unit tests: `powershell -ExecutionPolicy Bypass -File efb\build.ps1 -Test`
   - Expect `Test Files N passed` and `Tests M passed`. Any `FAIL` must be fixed.
2. Bundle + type check + Community package: `powershell -ExecutionPolicy Bypass -File efb\build.ps1`
   - Expect `✔ Typecheck passed` and `EFB package: ...\efb\Packages\jacinsoft-readback`.
   - `No matching export in ... efb_api/dist/index.js` means a component is not exported at runtime (e.g. `Input`:
     use `TextBox`).
   - `Property 'props' does not exist on type '<View>'` in an `AppView`: take props from the constructor argument.

Both steps must pass. The type check covers `src/` and `test/`.

## Installer (any change under `installer/` or `scripts/`)

`powershell -ExecutionPolicy Bypass -File installer\build.ps1` → expect `100% tests passed`.
For visual changes, run the built `build\installer\ReadbackSetup.exe /preview=<temp folder>` and look at the PNGs.

## Full setup exe

`powershell -ExecutionPolicy Bypass -File scripts\package.ps1` (add `-SkipEfb` to reuse the last EFB package).
Output: `dist\ReadbackSetup-<version>-<git short sha>.exe`. Run it from the repo root path explicitly; a relative
`.\scripts\package.ps1` typed in another repo's folder runs that repo's script.

## What to report

State the test counts, whether the type check and package passed, and list what needs the simulator to be checked
(nothing in the EFB UI can be seen outside MSFS 2024). Never claim something works in the sim without the maintainer's
confirmation.
