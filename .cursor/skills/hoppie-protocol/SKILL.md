---
name: hoppie-protocol
description: Reference of the Hoppie ACARS / CPDLC protocol as Readback implements it (request fields, response format, CPDLC packets, polling rules, networks, SayIntentions endpoint). Use when adding or changing anything that talks to the datalink network or builds/parses messages.
---

# Hoppie protocol reference (as used by Readback)

Sources: https://www.hoppie.nl/acars/system/tech.html (official), https://www.hoppie.nl/acars/system/faq.html,
open-source clients (FlyByWire A32NX, hoppie-standalone, docs.magknight.org/hoppie). Items marked *de facto* are not
in the official docs: keep them in one place in the code and verify with live traffic.

## Endpoints

- Hoppie: `https://www.hoppie.nl/acars/system/connect.html` (`HOPPIE_BASE_URL`). CORS `*`.
- SayIntentions: `https://acars.sayintentions.ai/acars/system/connect.html` (`SAYINTENTIONS_BASE_URL`): same protocol,
  the API key goes in `logon`. CORS `*`. Some errors come back as JSON (`{"error":"..."}`).

## Request

POST `application/x-www-form-urlencoded`: `logon`, `from` (our callsign), `to`, `type`, `packet`. Types: `progress`,
`cpdlc`, `telex`, `ping`, `posreq`, `position`, `datareq`, `poll`, `peek`, `inforeq`. Server-bound types
(`poll`, `ping`, `inforeq`) use `to=SERVER`. HTTP timeout 15 s.

## Response

- `ok` — accepted, nothing to return.
- `ok {FROM type {packet}} {FROM type {packet}} …` — poll result (messages are removed from the server queue).
  `peek` adds a server id: `{12345 FROM type {packet}}` (peek is not for normal use).
- `error {reason}` — e.g. `callsign already in use`, illegal logon code.
- Parse with `parseResponse` (brace-aware, never throws).

## Polling rules

- Every 45–75 s at random; for a short while (~3 polls) every ~20 s after sending something that expects an answer.
- Do not poll before crew activity (Readback: Connect). Never retry a failed poll at once; back off.
- No bursts: keep > 2 s between sends.
- Callsign lock = logon code + network + callsign, TTL 100 s (any action except ping/peek renews it).

## Networks

Hoppie has one callsign namespace per network (VATSIM, IVAO, None). The network belongs to the **Hoppie account**
(hoppie.nl → My ACARS Account); the server only delivers between stations of the same network. The client cannot
choose it. METAR/TAF work on every network.

## inforeq

Packet `<request> <ICAO>` with request `metar`, `taf`, `shorttaf`, `vatatis`, `peatis`, `ivaoatis` (no generic
`atis`). The answer comes in the same HTTP response. Live shape (IVAO, 2026-12-03, METAR and ATIS):
`ok {acars info {<text>}}`; `ok {server info {<text>}}` and a bare `ok {<text>}` are tolerated. METAR, TAF and ATIS share it.

## CPDLC (*de facto*)

- Packet `/data2/<MIN>/<MRN>/<RA>/<text>`; MRN empty when the message answers nothing.
- RA: `WU` (WILCO/UNABLE), `AN` (AFFIRM/NEGATIVE), `R` (ROGER/UNABLE), `Y` (response required), `NE`/`N` (none).
  STANDBY is always allowed while a response is required.
- `@` in the text are line feeds / variable field markers: `CLIMB TO @FL350@`.
- Logon: downlink `/data2/<min>//Y/REQUEST LOGON` to the station; answer `LOGON ACCEPTED` (MRN = our MIN).
- Logoff: `/data2/<min>//N/LOGOFF`. Station may send `NEXT DATA AUTHORITY @XXXX@`, `HANDOVER @XXXX@`,
  `SERVICE TERMINATED`.
- Pilot responses: RA `N`, MRN = the uplink's MIN, text `WILCO`, `UNABLE`, …
- Readback's MIN counter: 1..63, reset at each logon (`CpdlcSession`).

## PDC / DCL (*to verify*)

Requested by telex to the ATC station, format used on VATSIM:
`REQUEST PREDEP CLEARANCE <CALLSIGN> <TYPE> TO <DEST> AT <DEP> STAND <STAND> ATIS <X>`.
Check against the FlyByWire A32NX datalink sources before relying on it; the clearance may arrive as telex or CPDLC.
