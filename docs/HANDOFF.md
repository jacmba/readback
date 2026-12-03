# Handoff — state on 2026-12-03 and next steps

Development so far was done with Claude Code; it continues in Cursor from here. Read [AGENTS.md](../AGENTS.md) first.

## Where we are

| Milestone (docs/SCOPE.md) | State |
| --- | --- |
| 1. Repo, EFB app shell, build | Done |
| 2. Hoppie/SayIntentions protocol client | Done: `src/datalink/`, unit-tested |
| 3. Settings page and connection status | Done. **Checked in the sim**: Connect with a Hoppie code goes ONLINE |
| 4. ACARS: telex, PDC/DCL, ATIS/METAR/TAF | **Next** |
| 5. CPDLC: logon/logoff, uplinks and responses, requests | To do |
| 6. Notifications and keyboard capture checked in the sim | To do |
| 7. Installer, icon, branding | Done (`installer/`, `branding/`) |
| 8. User manual and release 1.0 | To do |

Last commit at handoff: `89fcb51` (settings: ATC network, scrolling page, masked secret). 88 unit tests, installer 23
tests, all green.

### Not yet checked in the simulator (from the last commit)

- The Settings page scrolls with the mouse wheel inside the EFB (`overflow-y: auto` on `.rb-page`).
- While connected, the fields become read-only values and the secret is masked.
- The new `.rb-button` buttons and the ATC network selector look right.

### Protocol facts not confirmed against live traffic

The official Hoppie docs do not cover these; the client follows open-source clients (FlyByWire, hoppie-standalone,
magknight docs). Confirm with a real controller (VATSIM/IVAO) before closing milestone 5:

- CPDLC packet layout `/data2/<MIN>/<MRN>/<RA>/<text>`, RA values `WU AN R NE Y N`, `@` as line feed/field marker.
- Station texts: `LOGON ACCEPTED`, `NEXT DATA AUTHORITY`, `HANDOVER`, `SERVICE TERMINATED`.
- Our responses: RA `N`, MRN = the uplink's MIN; MIN counter 1..63 reset on each logon.
- Shape of the `inforeq` answer (`ok {text}` assumed; `ok {SERVER inforeq {text}}` tolerated).
- SayIntentions returns some errors as JSON (`{"error":"Missing fields"}`), parsed as an invalid response.

## Architecture in one minute

- `Readback` (App, `AppBootMode.HOT`, `SLEEP`) creates one `DatalinkService` for the flight and passes it to
  `ReadbackView` (header badge + tabs Messages / CPDLC / Settings).
- `DatalinkService` (`src/app/`) owns `HoppieClient`, `Poller` and `CpdlcSession`; it emits `status` (`LinkStatus`:
  offline / connecting / online / error) and `incoming` (every polled message). CPDLC uplinks are already fed to
  `session.handleUplink`. Polling starts on `connect(settings)`; a server refusal stops it; network errors back off.
- Settings (`src/app/settings.ts`): network (hoppie / sayintentions), atcNetwork (vatsim / ivao / none), Hoppie logon
  code, SayIntentions key, callsign; stored in `DataStore`. `atisRequest(settings)` gives `vatatis` / `ivaoatis` / null.
- Hoppie filters messages by the **network of the Hoppie account** (set on hoppie.nl, "My ACARS Account"); the client
  cannot choose it. The ATC network setting only picks the ATIS request and reminds the user.

## Milestone 4 — ACARS (next)

Goal: the **Messages** tab shows every ACARS exchange and lets the pilot send telex, request a departure clearance and
request ATIS / METAR / TAF.

1. **Message log (pure, tested)** — `src/app/MessageLog.ts`: entries `{ id, kind: "telex" | "info" | "pdc" | "system",
   direction: "in" | "out", peer, text, time, read }`, newest first, capped (e.g. 200), unread count, emitter for
   changes. Fed by `DatalinkService.incoming` (telex, progress, other) and by our sends. Kept for the flight only.
2. **Service API** — add to `DatalinkService` (keep it EFB-free, test with `FakeTransport`/`FakeTimer`):
   - keep the last settings passed to `connect` (needed for `atisRequest`);
   - `sendTelex(to, text)`: upper-case, trimmed, length limit (~220 characters: ACARS is short), logged as out,
     then `poller.expectReply()`;
   - `requestInfo("metar" | "taf" | "atis", icao)`: maps atis to `atisRequest(settings)` (error message when the ATC
     network is None), logs request and answer (the answer comes back in the same HTTP response);
   - `requestDepartureClearance({ station, aircraftType, departure, destination, stand, atis })`: sends a telex to the
     ATC station. Format used on VATSIM via Hoppie: `REQUEST PREDEP CLEARANCE <CALLSIGN> <TYPE> TO <DEST> AT <DEP>
     STAND <STAND> ATIS <X>` — **verify** against the FlyByWire A32NX source (their ATSU/datalink code) before
     relying on it. The clearance may come back as telex or as a CPDLC uplink: show both.
   - Never send while offline; return a user-facing error instead.
3. **UI** — `components/MessagesPage.tsx`: action row at the top (New telex, Departure clearance, Weather/ATIS), then
   the log (newest first, unread highlighted, monospaced upper-case text, UTC times via `formatUtc`). Forms as panels
   inside the page (TextBox for fields). Prefill: callsign from settings; departure / destination / type could come
   from SimVars later (SimBrief is v1.x). Unread count on the Messages tab label.
4. **Notifications** — on incoming telex/clearance, post an EFB notification. `AppView` receives
   `notificationManager` in its props (see `efb_api/dist/AppView/AppView.d.ts` and `types/Notification.d.ts` in the
   SDK sample). Take it from the constructor argument (see AGENTS.md gotcha).
5. Tests for log, service API (request fields: `type`, `to`, `packet`), info mapping per ATC network.

Done when: tests + build green, and in the sim a METAR request shows the METAR and a telex to your own callsign comes
back in the log.

## Milestone 5 — CPDLC

`components/CpdlcPage.tsx` on top of `service.session` (`CpdlcSession`, already tested):

- Logon box: station ICAO (4 letters) + LOGON / LOGOFF; state (none / requested / logged-on / rejected), current and
  next data authority.
- Message list: uplinks with open state highlighted, response buttons from `session.availableResponses(id)`
  (WILCO / UNABLE / STANDBY / ROGER / AFFIRM / NEGATIVE), answer shown when answered, timed-out greyed.
- Request builder: level (`REQUEST CLIMB TO @FL350@`, `REQUEST DESCENT TO @FL240@`), `REQUEST DIRECT TO @WPT@`,
  speed, heading, offset, free text; sent with `session.request(text)` (RA `Y`).
- Call `session.checkTimeouts()` every ~30 s while logged on.
- EFB notification for every uplink that needs a response; badge on the CPDLC tab.
- Verify the open protocol facts above with a live controller.

## Milestone 6 — In-sim checks

Keyboard capture in every TextBox (no sim shortcuts fire while typing), notifications while another EFB app is open,
polling continues in the background, behaviour when the network drops (badge NO LINK, recovery), long messages wrap.

## Milestone 8 — Manual and release

- User manual like Virtual Crew's: see the read-only reference `D:\projects\virtualcrew\docs\manual\` (HTML + CSS +
  `build_manual.py` → PDF). The installer already offers a Start-menu shortcut when the payload contains
  `Readback\Readback-Manual.pdf`: add the PDF to the staging in `scripts\package.ps1`.
- Version in `efb/PackageSources/Readback/package.json` (read by `package.ps1`).

## v1.x backlog

SimBrief import, prefill from SimVars (position, level, ETA), position reports and oceanic clearance, reminders for
conditional clearances, company messages / OOOI reports. Out of scope: per-aircraft MCDU integration, voice, own
network.

## Useful references

- Hoppie API: https://www.hoppie.nl/acars/system/tech.html · FAQ: https://www.hoppie.nl/acars/system/faq.html
- SayIntentions Hoppie-compatible endpoint: https://sayintentionsai.freshdesk.com/support/solutions/articles/154000189168
- EFB API typings: `C:\MSFS 2024 SDK\Samples\DevmodeProjects\EFB\PackageSources\efb_api\dist` (copied to `efb\sdk\`
  by the build)
- msfs-sdk typings: inside `efb\sdk\vendor\microsoft-msfs-sdk-2.1.1.tgz` (`msfssdk.d.ts`)
