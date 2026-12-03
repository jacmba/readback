# Readback EFB app

The Readback app of the MSFS 2024 EFB, available in every aircraft. Built like the EFB template of the MSFS 2024 SDK
(`Samples\DevmodeProjects\EFB`): TypeScript + the EFB API, bundled with esbuild; the MSFS SDK is the `msfssdk` global of
the EFB.

## Layout

```
efb/
├─ build.ps1                            # builds the app (in Docker) and the Community package
├─ docker-compose.yml                   # Node.js container of the build and of the tests
├─ Readback.xml                         # project for the package tool of the SDK (optional, build.ps1 does not need it)
├─ PackageDefinitions/jacinsoft-readback.xml
├─ PackageSources/Readback/             # app sources (src/), package.json, build.js, tsconfig.json
├─ sdk/                                 # EFB API and MSFS SDK copied from the SDK sample (git-ignored)
└─ Packages/jacinsoft-readback/         # result (git-ignored)
```

The datalink client (Hoppie / SayIntentions protocol, CPDLC dialogue tracker, poller) is pure TypeScript in
`PackageSources/Readback/src/datalink/`, with no EFB, SimVar or Coherent dependency. Its Vitest tests are in
`PackageSources/Readback/test/` (not part of the bundle).

## Tests

```powershell
powershell -ExecutionPolicy Bypass -File efb\build.ps1 -Test
# or directly: docker compose -f efb\docker-compose.yml run --rm test
```

Runs `npm test` (Vitest) in the same `node:20` container as the build. The tests use fake values and a fake HTTP
transport: they never contact a network.

## Build

Requires Docker Desktop (the script starts it if its engine is not running) and the MSFS 2024 SDK. Node.js is not needed
on the host: `docker-compose.yml` runs `npm install` and `npm run build` in a `node:20` container.

```powershell
powershell -ExecutionPolicy Bypass -File efb\build.ps1
```

`build.ps1` writes `manifest.json` and `layout.json` itself, so the package tool of the SDK (which starts the simulator)
is not needed. Copy `efb\Packages\jacinsoft-readback` to the Community folder.
