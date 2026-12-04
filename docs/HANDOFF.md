# Handoff — state on 2026-12-03 and next steps

Development so far was done with Claude Code; it continues in Cursor from here. Read [AGENTS.md](../AGENTS.md) first.

## Where we are

| Milestone (docs/SCOPE.md) | State |
| --- | --- |
| 1. Repo, EFB app shell, build | Done |
| 2. Hoppie/SayIntentions protocol client | Done: `src/datalink/`, unit-tested |
| 3. Settings page and connection status | Done. **Checked in the sim**: Connect with a Hoppie code goes ONLINE |
| 4. ACARS: telex, PDC/DCL, ATIS/METAR/TAF | Done in code, unit-tested. **To check in the sim** (list below) |
| 5. CPDLC: logon/logoff, uplinks and responses, requests | Done in code (v0.2.0), unit-tested. **To check with a live controller** |
| 6. Notifications and keyboard capture checked in the sim | To do |
| 7. Installer, icon, branding | Done (`installer/`, `branding/`) |
| 8. User manual and release 1.0 | Manual done (`docs/manual/`, in the installer); release pending the code-signing certificate |

Milestone 4 was written on top of `6a76be8` (handoff to Cursor). 113 unit tests, installer 23 tests, all green.

### Not yet checked in the simulator

- The Settings page scrolls with the mouse wheel inside the EFB (`overflow-y: auto` on `.rb-page`).
- While connected, the fields become read-only values and the secret is masked.
- The new `.rb-button` buttons and the ATC network selector look right.
- Buttons, choices and tabs respond (they never did since `89fcb51`: FSComponent ignores `onClick`, now `Pressable`). A METAR /
  TAF / ATIS request shows request and answer in Messages; a telex to your own callsign comes back in the log; the
  unread count shows on the tab and the entries are highlighted until the tab is left; an EFB notification appears
  for an incoming telex (also while another EFB app is open); the forms' TextBoxes capture the keyboard; a departure
  clearance request reaches a staffed station (VATSIM, TopSky) and its answer is logged as CLEARANCE.

### Protocol facts not confirmed against live traffic

The official Hoppie docs do not cover these; the client follows open-source clients (FlyByWire, hoppie-standalone,
magknight docs). Confirm with a real controller (VATSIM/IVAO) before closing milestone 5:

- CPDLC packet layout `/data2/<MIN>/<MRN>/<RA>/<text>`, RA values `WU AN R NE Y N`, `@` as line feed/field marker.
- Station texts: `LOGON ACCEPTED`, `NEXT DATA AUTHORITY`, `HANDOVER`, `SERVICE TERMINATED`.
- Our responses: RA `N`, MRN = the uplink's MIN; MIN counter 1..63 reset on each logon.
- SayIntentions returns some errors as JSON (`{"error":"Missing fields"}`), parsed as an invalid response.

## Architecture in one minute

- `Readback` (App, `AppBootMode.HOT`, `SLEEP`) creates one `DatalinkService` for the flight and passes it to
  `ReadbackView` (header badge + tabs Messages / CPDLC / Settings).
- `DatalinkService` (`src/app/`) owns `HoppieClient`, `Poller` and `CpdlcSession`; it emits `status` (`LinkStatus`:
  offline / connecting / online / error) and `incoming` (every polled message). CPDLC uplinks are already fed to
  `session.handleUplink`. Polling starts on `connect(settings)`; a server refusal stops it; network errors back off.
- ACARS (milestone 4): `service.log` (`MessageLog`, newest first, 200 entries, flight only) holds telex / info / pdc /
  system entries. `sendTelex`, `requestInfo`, `requestDepartureClearance` return a `SendResult` (never reject), refuse
  while offline, allow one form send at a time, and every send (CPDLC too) goes through `spaced()`, which keeps
  `MIN_SEND_GAP_MS` (2 s) between sends. Texts and formats live in `src/app/acars.ts`. The `App` turns incoming
  telex / clearance entries into EFB notifications (`install` props `notificationManager`).
- Settings (`src/app/settings.ts`): network (hoppie / sayintentions), atcNetwork (vatsim / ivao / none), Hoppie logon
  code, SayIntentions key, callsign; stored in `DataStore`. `atisRequest(settings)` gives `vatatis` / `ivaoatis` / null.
- Hoppie filters messages by the **network of the Hoppie account** (set on hoppie.nl, "My ACARS Account"); the client
  cannot choose it. The ATC network setting only picks the ATIS request and reminds the user.

## Milestone 4 — ACARS (done in code, sim check pending)

- **Messages** tab (`components/MessagesPage.tsx`): action row (New telex, Departure clearance, Weather / ATIS), one
  form open at a time, then the log (UTC time, FROM/TO peer, kind, monospaced text; unread entries amber). Entries are
  marked read when the pilot leaves the tab (or the app); the tab label shows `Messages (n)`.
- **PDC format verified** (2026-12-03): `REQUEST PREDEP CLEARANCE <CALLSIGN> <TYPE> TO <DEST> AT <DEP> STAND <STAND>
  ATIS <X>`, one line, telex to the station (usually the departure ICAO). Same in EasyCPDLC, magknight's 787 docs, the
  TopSky DCL manual and a VATSIM Hoppie log, where EGLL answered with a CPDLC uplink (RA `R`). Telexes and uplinks
  of the station within 30 min of the request are logged as CLEARANCE; a clearance uplink shows its response buttons
  (WILCO / UNABLE / STANDBY, ROGER …) in the log entry (`service.respondCpdlc`, no logon needed), then the answer sent.
- **`inforeq` answer confirmed** (IVAO, 2026-12-03, METAR GCLP and ATIS EDDN): `ok {acars info {<text>}}`. METAR, TAF and
  ATIS share `client.requestInfo`, which takes the packet of the first message whatever its type (`acars info`,
  `server info`, …) or the bare group (`ok {text}`).
- **Several ATIS for one airport** (IVAO, EDDN with TWR and GND, 2026-12-03): Hoppie answers with a list
  (`AVAILABLE ATIS FOR EDDN` / `EDDN-TWR` / `EDDN-GND`). `requestInfo` takes the first station listed and asks again
  (`ivaoatis EDDN-TWR`); if that gives nothing, the list is shown (`atisStations` in `acars.ts`).
- **Every CPDLC uplink is logged in Messages** (kind `cpdlc`, label CPDLC, amber, with its response buttons and an EFB
  notification), not only those within 30 min of a clearance request (those stay CLEARANCE). A DCL re-sent by the
  controller after the window was lost before (seen live 2026-12-03). Revisit when the CPDLC page exists (milestone 5).
- **Departure clearance answers seen live** (Hoppie log, 2026-12-04): (a) one CPDLC uplink, RA `R`, `@` marks inline fields: `/data2/10258//R/@BLY68B@ CLRD TO @EGPH@ OFF @08R@ VIA @LAM1Z@ INIT CLB @5000FT@ SQUAWK @7603@ NEXT FREQ @124.230@`; (b) a multi-part DCL: each part is its own uplink (RA `NE`) whose text starts with `(n/m)` and contains REAL line feeds (`/data2/10//NE/(3/3) DCT<LF>INITIAL CLIMB FL370<LF>SQUAWK 3156<LF>NEXT FREQ AS PUBLISHED<LF>READ BACK SQUAWK ONLY. DCL END`). `cpdlcDisplayText` keeps real line breaks (per line: `@` marks removed, empty and `_` fields dropped, whitespace collapsed; lines joined with `
`; `.rb-mono` is `pre-wrap`); `cpdlcLines` treats them as separators like `@`.
- **Multi-part messages are merged in the Messages log** (`DatalinkService.logIncoming`, `app/multipart.ts`): an incoming telex or CPDLC uplink (not CPDLC-page uplinks) whose text starts with `(n/m)` (m >= 2) joins the entry of the same peer (case-insensitive), kind and m, if it arrives within 10 min of the first part and n is not there yet (a repeated n, or a new `(1/m)` after the group is complete, starts a new group). The entry text is the parts ordered by n without markers, joined with `
`, plus `(PART 2 OF 3 MISSING)` / `(PARTS 1, 2 OF 3 MISSING)` while incomplete; its time is the latest part, it becomes unread, moves to the top and re-fires `log.added` (notification) via `MessageLog.update`. Its `cpdlcId` is the latest part that requires a response (else the latest part), so the response buttons keep working.
- Text inputs are forced to upper case (`components/upperCase.ts`), except the Hoppie logon code and the
  SayIntentions key, which are case-sensitive.
- Not done (v1.x): prefill of departure / destination / type from SimVars or SimBrief.

Done when: tests + build green (yes), and in the sim a METAR request shows the METAR and a telex to your own callsign
comes back in the log (pending).

## Milestone 5 — CPDLC (v0.2.0, done in code)

- **CPDLC tab** (`components/CpdlcPage.tsx`): logon card (ATC station, Logon / Logoff, state line, next data
  authority), request card while logged on (Climb, Descent, Direct, Speed, Heading, Free text; texts and value checks in
  `app/cpdlcRequests.ts`), then the dialogue of the flight, newest first: uplinks with response buttons, downlinks with
  their state (AWAITING ANSWER, ANSWERED: ..., STANDBY RECEIVED, NO ANSWER).
- `DatalinkService`: `cpdlcLogon`, `cpdlcLogoff`, `cpdlcRequest` (all through `formSend`). Uplinks of the session station
  (requested, current or next authority) go to the CPDLC page (`cpdlcUplink`, `cpdlcUnread*`, EFB notification);
  others (and clearance answers) stay in Messages as before. `session.checkTimeouts()` runs on every poll result (10 min).
- Request formats: plain text, as seen live on Hoppie (`/data2/2//Y/REQUEST FL330 DUE TO A/C PERFORMANCE`):
  `REQUEST FL330`, `REQUEST CLIMB TO FL350`, `REQUEST DESCENT TO 5000 FT`, `REQUEST DIRECT TO LAM`, `REQUEST M.78` /
  `REQUEST 250 KT`, `REQUEST HEADING 090` (RA `Y`), optional `DUE TO WEATHER` / `DUE TO A/C PERFORMANCE`; free text RA `N`.
- **CPDLC message menu** (`CPDLC_REQUESTS` with `group`, placeholder `""` = no value): besides the requests above, EXPECT HIGHER/LOWER LEVEL, VOICE CONTACT, WEATHER DEVIATION UP TO n NM LEFT/RIGHT OF/EITHER SIDE OF ROUTE (RA `Y`), reports PRESENT LEVEL / LEAVING / MAINTAINING `<level>`, BACK ON ROUTE, CLEAR OF WEATHER (RA `N`) and emergency PAN PAN PAN / MAYDAY MAYDAY MAYDAY / CANCEL EMERGENCY (RA `Y`). "Fill and confirm": selecting only prepares the message and a "Will send: ..." preview shows the exact text; only Send transmits. Reasons apply only to level/climb/descent/direct/speed/heading. **Not verified live**: the response attributes of the emergency downlinks (`Y`) and the report texts were chosen from the ICAO Doc 4444 message set, not yet checked against real Hoppie controllers.
- **Seen live** (2026-12-04, Hoppie log): logon answer `/data2/3/1/NE/LOGON ACCEPTED` (MRN = our logon MIN), then
  `/data2/4//NE/CURRENT ATC UNIT@_@LKAA@_@PRAHA CONTROL`. `@_@` separates fields, `_` is an empty field: `cpdlcLines`
  drops it; the unit name is shown on the logon card (`SessionSnapshot.unitName`). The NEXT DATA AUTHORITY format is
  not seen yet: parsed as `NEXT DATA AUTHORITY@_@EDMM@...` or `NEXT DATA AUTHORITY @EDMM@` (first field = station).
- Unread: a click on an entry marks it read (Messages: `log.markRead`; CPDLC: `markCpdlcRead`); leaving the tab marks all.
- **To check live**: logon accepted / rejected texts, handover (NEXT DATA AUTHORITY, then the next station's uplinks),
  answers to requests linked by MRN, the open protocol facts above.

## Milestone 6 — In-sim checks

Keyboard capture in every TextBox (no sim shortcuts fire while typing), notifications while another EFB app is open,
polling continues in the background, behaviour when the network drops (badge NO LINK, recovery), long messages wrap.

## Milestone 8 — Manual and release

- User manual in `docs/manual/` (see its README): `python docs\manual\build_manual.py` → `build\manual\Readback-Manual.pdf`.
  `scripts\package.ps1` builds it into the payload (`Readback\Readback-Manual.pdf`), so the installer offers the Start
  menu shortcut. Update the manual with every user-visible change (CPDLC tab in milestone 5).
- Release: `package.ps1 -Sign` once the Certum certificate is installed. Version in
  `efb/PackageSources/Readback/package.json`.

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
