# AGENTS.md — Readback

Instructions for AI coding agents (Cursor, Claude Code, …) working on this repository. Read this file, then
[docs/HANDOFF.md](docs/HANDOFF.md) (current state and next steps) and [docs/SCOPE.md](docs/SCOPE.md) (product scope).

## Product

**Readback — ACARS & CPDLC for every aircraft.** A free (GPL v3+) app of the native EFB of Microsoft Flight Simulator
2024, PC only, by Jacinsoft. It talks to the Hoppie ACARS network or SayIntentions' Hoppie-compatible endpoint, so any
aircraft gets telex, PDC/DCL, ATIS/METAR/TAF and CPDLC. It never drives an aircraft's own MCDU/DCDU.

## Working with the maintainer

- The maintainer writes in **Spanish**: answer in Spanish. Code, comments, commit messages and repository docs are in
  **English**.
- Commit only when asked (or at the end of a milestone the maintainer approved). One commit per coherent change, message
  in the style of `git log` (summary line, blank line, bullet list).
- Say plainly what was verified (tests, build) and what was not (anything that needs the simulator).

## Layout

```
efb/                    EFB app (TypeScript + EFB API), Docker build, Community package jacinsoft-readback
  PackageSources/Readback/src/
    Readback.tsx        App + root view (header badge, tabs); creates the DatalinkService
    app/                pure app logic: settings.ts, DatalinkService.ts (no EFB API: unit-tested)
    components/         EFB views (SettingsPage.tsx …)
    datalink/           pure protocol client: Hoppie/SayIntentions, CPDLC, poller, session (unit-tested)
    Assets/             app-icon.svg (mono, EFB grid), readback-symbol.svg (colour, header)
  PackageSources/Readback/test/   Vitest tests (fake transport / fake timer in helpers.ts)
installer/              Windows installer: C++20 + Win32, no Qt, GoogleTest
scripts/package.ps1     builds EFB app + installer -> dist/ReadbackSetup-<version>-<sha>.exe
branding/               SVG sources, brandtool (Qt), generated PNG/ICO in branding/out (committed)
docs/                   SCOPE.md (scope, decisions, milestones), HANDOFF.md (state, next steps)
```

## Commands (Windows, PowerShell)

Node.js is **not** installed on the host: the EFB app builds and tests in Docker (`node:20`, compose project
`readback-efb`). Scripts must be run with `-ExecutionPolicy Bypass` (script execution is disabled on this machine).

```powershell
powershell -ExecutionPolicy Bypass -File efb\build.ps1 -Test     # unit tests (Vitest)
powershell -ExecutionPolicy Bypass -File efb\build.ps1           # bundle + typecheck + Community package
powershell -ExecutionPolicy Bypass -File installer\build.ps1     # installer dev build + GoogleTest
powershell -ExecutionPolicy Bypass -File scripts\package.ps1     # full setup exe in dist\
powershell -ExecutionPolicy Bypass -File branding\build.ps1      # regenerate branding\out (needs Qt 6.8.1 at C:\Qt)
```

A change to the EFB app is done when **both** `build.ps1 -Test` and `build.ps1` pass (the bundle step runs `tsc`
type checking over `src/` and `test/`).

## Hard rules

- **Secrets**: never put a real Hoppie logon code or SayIntentions API key in code, tests, docs, logs or commits. Tests
  use fakes (`TESTCODE`, `TST123`, `ABCDE1234567890`). Never send real network requests from tests or scripts.
- **Hoppie etiquette** (https://www.hoppie.nl/acars/system/tech.html): poll every 45–75 s at random, ~20 s only for a
  short while after sending something that expects a reply, never retry a failed poll at once, no bursts (keep > 2 s
  between sends), and do not poll before the crew does something (polling starts on Connect).
- **Pure core**: `src/datalink/` and `src/app/` must not import `@efb/efb-api`, `@microsoft/msfs-sdk`, `SimVar` or
  `Coherent`; that keeps them testable in Node. EFB-specific code lives in `Readback.tsx` and `components/`.
- **Every aircraft**: no aircraft-specific code paths; `compatibleAircraftModels` stays `undefined`.
- Do not touch `D:\projects\virtualcrew` (sibling product, read-only reference for patterns).
- Branding: names "Readback" and "Jacinsoft" and the logos are not covered by the GPL (see NOTICE.txt); do not use
  third-party trademarks (Airbus/Boeing screens, airline logos) in UI or images.

## EFB / Coherent GT gotchas (learned the hard way)

- HTTP: use `XMLHttpRequest` (`XhrTransport`), not `fetch`. Hoppie and SayIntentions both answer CORS with `*`.
- `Input` is **not exported** by `@efb/efb-api` at runtime: use `TextBox` (same props: `model`, `placeholder`). It
  captures the keyboard so keystrokes do not reach the sim bindings.
- **FSComponent does not bind event props**: `<div onClick={fn}>` becomes `setAttribute("onClick", fn)` and never
  runs. Clickable elements are `Pressable` (`components/Pressable.tsx`, adds the listener after render).
- In `AppView` subclasses `this.props` is not visible to the type checker: take what you need from the constructor
  argument and keep it in a field. Plain `DisplayComponent`s can use `this.props`.
- `TTButton` renders tiny; the app uses its own `.rb-button` divs.
- Persist settings with msfs-sdk `DataStore` (keys prefixed `jacinsoft.readback.`).
- No audio is possible in Coherent GT: alerts are visual (EFB `NotificationManager`).
- The app is `AppBootMode.HOT` + `AppSuspendMode.SLEEP`: it lives for the whole flight and keeps polling in the
  background. The `DatalinkService` is created once in the `App`, not in a view.
- Styles are scoped by build.js (`.efb-view.Readback` prefix); class names use the `rb-` prefix. Colours: bg `#0B0F14`,
  panel `#121A24`, line `#22303F`, text `#E6EDF3`, muted `#8B9BB0`, accent cyan `#22D3EE`, ok green `#34D399`,
  amber `#F5A623`, error `#F87171`.
- Pages scroll (`.rb-page { overflow-y: auto }`): keep the important controls at the top.
