import { CpdlcPacket, ResponseAttribute, StandardResponse } from "./types";

// CPDLC packets of the Hoppie network: "/data2/<MIN>/<MRN>/<RA>/<text>", e.g. "/data2/15//WU/CONTACT @WIEN SOUTH CTR@
// @133.80" (uplink) or "/data2/1/15/N/WILCO" (downlink). The text may contain "/" itself, so only the first four
// slashes after "data2" are separators. Hoppie's tech.html only says that "@" are line feeds; the field layout is
// taken from real network traffic and open source clients (see docs in the repository notes).

const PACKET_RE = /^\/data2\/(\d+)\/(\d*)\/([A-Za-z]*)\/([\s\S]*)$/;

const KNOWN_RA: ReadonlySet<string> = new Set(["WU", "AN", "R", "NE", "Y", "N"]);

/** Builds the packet string of a CPDLC message. Line breaks in the text become "@". */
export function encodeCpdlc(packet: CpdlcPacket): string {
  const text = packet.text.replace(/\r?\n/g, "@");
  return `/data2/${packet.min}/${packet.mrn === null ? "" : packet.mrn}/${packet.ra}/${text}`;
}

/**
 * Parses a CPDLC packet. Returns null when it is not a "/data2/" packet or MIN is missing. An empty or unknown response
 * attribute is read as "NE" (no response required), as other clients do.
 */
export function decodeCpdlc(packet: string): CpdlcPacket | null {
  const m = PACKET_RE.exec(packet.trim());
  if (!m) return null;
  const ra = m[3].toUpperCase();
  return {
    min: parseInt(m[1], 10),
    mrn: m[2] === "" ? null : parseInt(m[2], 10),
    ra: (KNOWN_RA.has(ra) ? ra : "NE") as ResponseAttribute,
    text: m[4],
  };
}

/**
 * Text for display. Real line breaks (some stations send multi-line texts, e.g. DCL answers) are kept; inside a line
 * "@" marks are inline variable fields: they are removed, empty fields and "_" placeholders dropped (as in
 * "CURRENT ATC UNIT@_@LKAA@_@PRAHA CONTROL"), whitespace collapsed and the fields joined with a space
 * ("CONTACT @WIEN CTR@ @133.80" -> "CONTACT WIEN CTR 133.80"). Lines left empty are dropped; lines are joined with "\n".
 */
export function cpdlcDisplayText(text: string): string {
  return text
    .split(/\r?\n/)
    .map((line) => fields(line).join(" "))
    .filter((line) => line.length > 0)
    .join("\n");
}

/** The fields of a text: the parts between "@" marks or real line breaks, without empty ones and "_" placeholders */
export function cpdlcLines(text: string): string[] {
  return fields(text.replace(/\r?\n/g, "@"));
}

function fields(text: string): string[] {
  return text
    .split("@")
    .map((field) => field.replace(/\s+/g, " ").trim())
    .filter((field) => field.length > 0 && field !== "_");
}

/** Wraps a value as a variable field of a request ("FL350" -> "@FL350@"). "@" inside the value is removed. */
export function cpdlcField(value: string): string {
  return `@${value.replace(/@/g, "")}@`;
}

/** True when an uplink with this attribute needs a response from the pilot */
export function requiresResponse(ra: ResponseAttribute): boolean {
  return allowedResponses(ra).length > 0;
}

/**
 * Standard responses the pilot may send to an uplink, by response attribute (ICAO GOLD):
 * WU = WILCO/UNABLE, AN = AFFIRM/NEGATIVE, R = ROGER/UNABLE, Y = any response (ROGER/UNABLE offered), NE/N = none.
 * STANDBY is always allowed while a response is required.
 */
export function allowedResponses(ra: ResponseAttribute): StandardResponse[] {
  switch (ra) {
    case "WU":
      return ["WILCO", "UNABLE", "STANDBY"];
    case "AN":
      return ["AFFIRM", "NEGATIVE", "STANDBY"];
    case "R":
      return ["ROGER", "UNABLE", "STANDBY"];
    case "Y":
      return ["ROGER", "UNABLE", "STANDBY"];
    default:
      return [];
  }
}
