import { CpdlcMessage, InfoKind } from "../datalink";
import { atisRequest, normalizeCallsign, ReadbackSettings } from "./settings";

/** ACARS messages are short: longer telexes are refused before sending */
export const MAX_TELEX = 220;

/** Upper case, trimmed, runs of spaces collapsed (line breaks kept) */
export function normalizeTelex(text: string): string {
  return text
    .toUpperCase()
    .split(/\r?\n/)
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .join("\n")
    .trim();
}

/** Problems that prevent sending a telex, as texts for the user (empty when it can be sent) */
export function validateTelex(to: string, text: string): string[] {
  const problems: string[] = [];
  if (normalizeCallsign(to).length < 3) problems.push("Enter the addressee (3 to 8 letters and digits).");
  const body = normalizeTelex(text);
  if (body === "") problems.push("Enter the message.");
  else if (body.length > MAX_TELEX) problems.push(`The message is too long (at most ${MAX_TELEX} characters).`);
  return problems;
}

export function normalizeIcao(text: string): string {
  return text.trim().toUpperCase();
}

/** Four letters, as an ICAO airport code */
export function isIcao(text: string): boolean {
  return /^[A-Z]{4}$/.test(normalizeIcao(text));
}

/** What the pilot asks for on the weather form */
export type InfoRequest = "metar" | "taf" | "atis";

/** The inforeq type of a request, or the reason it cannot be sent (ATIS needs a VATSIM or IVAO account) */
export function infoKindFor(request: InfoRequest, settings: ReadbackSettings): { kind: InfoKind } | { error: string } {
  if (request !== "atis") return { kind: request };
  const kind = atisRequest(settings);
  return kind !== null ? { kind } : { error: "ATIS needs the ATC network VATSIM or IVAO (see Settings)." };
}

export interface DepartureClearanceRequest {
  /** ATC station that gives the clearance (usually the departure ICAO) */
  station: string;
  aircraftType: string;
  departure: string;
  destination: string;
  stand: string;
  /** ATIS letter */
  atis: string;
}

/**
 * Departure clearance request as a telex to the station, as sent by FlyByWire, EasyCPDLC and the 787 of magknight and
 * as parsed by EuroScope's TopSky (seen in a VATSIM Hoppie log 2026-12-03). Stations answer by telex or by a CPDLC
 * uplink.
 */
export const PDC_FORMAT =
  "REQUEST PREDEP CLEARANCE {callsign} {type} TO {destination} AT {departure} STAND {stand} ATIS {atis}";

/** Problems of the clearance form, as texts for the user (empty when it can be sent) */
export function validateDepartureClearance(request: DepartureClearanceRequest): string[] {
  const problems: string[] = [];
  if (normalizeCallsign(request.station).length < 3) problems.push("Enter the ATC station (e.g. the departure ICAO).");
  if (!/^[A-Z0-9]{2,4}$/.test(request.aircraftType.trim().toUpperCase())) {
    problems.push("Enter the aircraft type (ICAO code, e.g. A320).");
  }
  if (!isIcao(request.departure)) problems.push("Enter the departure airport (4 letters).");
  if (!isIcao(request.destination)) problems.push("Enter the destination airport (4 letters).");
  if (!/^[A-Z0-9]{1,6}$/.test(request.stand.trim().toUpperCase())) {
    problems.push("Enter the stand (up to 6 letters and digits).");
  }
  if (!/^[A-Z]$/.test(request.atis.trim().toUpperCase())) problems.push("Enter the ATIS letter.");
  return problems;
}

/** State line under a CPDLC uplink in the log: what was answered, or null while it waits / needs nothing */
export function uplinkStatus(message: CpdlcMessage): string | null {
  switch (message.state) {
    case "answered":
      return message.answer !== undefined ? `${message.answer} SENT` : "ANSWERED";
    case "timed-out":
      return "NO RESPONSE (TIMED OUT)";
    case "open":
      return message.standby === true ? "STANDBY SENT" : null;
    default:
      return null;
  }
}

export function buildPdcRequest(callsign: string, request: DepartureClearanceRequest): string {
  return PDC_FORMAT.replace("{callsign}", normalizeCallsign(callsign))
    .replace("{type}", request.aircraftType.trim().toUpperCase())
    .replace("{destination}", normalizeIcao(request.destination))
    .replace("{departure}", normalizeIcao(request.departure))
    .replace("{stand}", request.stand.trim().toUpperCase())
    .replace("{atis}", request.atis.trim().toUpperCase());
}
