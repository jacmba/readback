---
name: sim-test
description: Prepare a Readback build for the maintainer to try in Microsoft Flight Simulator 2024 and give them a precise checklist. Use when a change affects what the pilot sees or does in the EFB, or when the maintainer asks to test in the sim.
---

# Testing Readback in the simulator

The agent cannot run or see MSFS 2024: the maintainer tests, the agent prepares the build and the checklist.

## Prepare

1. Run the `build-and-verify` steps (tests + EFB build).
2. Offer one of these to the maintainer (do not copy into the Community folder without asking):
   - setup exe: `powershell -ExecutionPolicy Bypass -File D:\projects\readback\scripts\package.ps1`, then run
     `dist\ReadbackSetup-<version>-<sha>.exe` (refuses while the sim runs);
   - or copy `efb\Packages\jacinsoft-readback` into the Community folder (the maintainer's is
     `D:\MSFS\2024\Community`; the installer detects it from `UserCfg.opt`).
   The sim must be restarted to load a changed package.

## Checklist to hand over

Write a short numbered list, specific to the change, for example:

- The Readback app appears in the EFB app grid with the white icon; it opens with the header badge.
- Settings: typing in every field does not trigger sim shortcuts; Connect → badge `CONNECTING` then `ONLINE · <CALLSIGN>`.
- Pages longer than the tablet scroll with the mouse wheel.
- (Milestone 4+) Request a METAR → it appears in Messages; send a telex to your own callsign → it comes back within
  ~1–2 minutes.
- (Milestone 5+) Logon to a staffed CPDLC station → `LOGON ACCEPTED`; an uplink shows response buttons; the answer is
  sent.
- Switch to another EFB app and back: polling went on (last check time advanced); notifications appeared.

## Privacy

Screenshots from the maintainer may show their Hoppie logon code or API key: never copy those values into code, tests,
docs or commits.
