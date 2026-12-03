# Readback: scope

**Readback — ACARS & CPDLC for every aircraft.** An app of the native EFB of Microsoft Flight Simulator 2024 that gives
any aircraft (default or add-on) ACARS and CPDLC over the Hoppie or SayIntentions networks.

## Decisions

| Topic | Decision |
| --- | --- |
| Platform | PC only (MSFS 2024). Xbox is not a target. |
| Distribution | Free. |
| Installer | Self-contained Windows installer with Jacinsoft branding, like Virtual Crew's (copies the Community package; no exe, no `exe.xml`). |
| License | GPL v3 or later (see `NOTICE.txt`): forks stay open and cannot be resold as closed payware. The names and logos are not covered. |
| Networks | Hoppie and SayIntentions from the first version: SayIntentions offers a Hoppie-compatible endpoint, so one client serves both (base URL + logon code or API key). |
| Aircraft integration | None: Readback works on its own in the EFB, it does not drive any aircraft's MCDU/DCDU. |

## Architecture (summary)

A pure EFB app (TypeScript + the EFB API of the SDK, bundled with esbuild), with no external program:

- The EFB runs in Coherent GT, which can `fetch` remote URLs. Hoppie's `connect.html` answers with
  `Access-Control-Allow-Origin: *` (checked 2026-12-03), so the app talks to the network directly.
- `AppSuspendMode.SLEEP` keeps the app alive when the user switches to another EFB app, so polling goes on in the
  background. Incoming messages raise EFB notifications (`NotificationManager`).
- No custom sound: Coherent GT has no audio. The alert is visual only.
- Text fields capture the keyboard with `Coherent.trigger("FOCUS_INPUT_FIELD", …)` so keystrokes do not reach the sim
  bindings (as in the Virtual Crew EFB app).
- Polling follows the network's guidance (Hoppie: one poll every 45–75 s, randomised; to be confirmed against the
  current Hoppie documentation before release).

## MVP (v1.0)

**Settings**
- Network (Hoppie / SayIntentions), logon code or API key, callsign.
- Connection status (last successful poll, last error).

**ACARS**
- Telex: send and receive, inbox and history.
- Departure clearance (PDC/DCL) request with prefilled fields (callsign, aircraft type, departure, destination, stand,
  ATIS letter).
- ATIS, METAR and TAF requests (`inforeq`).

**CPDLC**
- Logon / logoff to a station; current and next data authority (CDA/NDA).
- Uplinks with the standard responses: WILCO, UNABLE, STANDBY, ROGER, AFFIRM, NEGATIVE (as the uplink allows).
- Requests: level, direct to, speed, heading, offset, and free text.
- History with the state of each message (open, answered, timed out).

**EFB notifications** for every incoming message.

## v1.x

- SimBrief import (callsign, departure, destination, alternate).
- Prefill from the sim (position, level, estimated times).
- Position reports and oceanic clearance requests.
- Reminders for conditional clearances ("AT FL350 CLIMB TO …"), watching the actual level.
- Company messages and OOOI reports (out, off, on, in).

## Out of scope

- Integration with each aircraft's MCDU/DCDU (it would break "works on every aircraft").
- Voice.
- A network of our own.

## Milestones

1. ✅ Repository, EFB app shell, build.
2. ✅ Hoppie/SayIntentions protocol client (pure TypeScript, unit-tested): send, poll, parse ACARS and CPDLC packets.
3. ✅ Settings page and connection status (settings in the sim's DataStore; polling starts on Connect). To check in
   the sim.
4. ✅ ACARS: telex, PDC/DCL, ATIS/METAR/TAF (Messages tab, message log, EFB notifications). To check in the sim.
5. CPDLC: logon/logoff, uplinks and responses, requests.
6. Notifications and keyboard capture checked in the sim.
7. ✅ Installer with Jacinsoft branding, Readback icon and branding.
8. User manual and release 1.0.
