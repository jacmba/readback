import { CpdlcMessage, ResponseAttribute } from "../datalink";
import { MAX_TELEX, normalizeTelex } from "./acars";

/** Messages the pilot can build on the CPDLC page */
export type CpdlcRequestKind =
  | "level"
  | "climb"
  | "descent"
  | "direct"
  | "speed"
  | "heading"
  | "expectHigher"
  | "expectLower"
  | "voice"
  | "weatherDeviation"
  | "presentLevel"
  | "leaving"
  | "maintaining"
  | "backOnRoute"
  | "clearOfWeather"
  | "panPan"
  | "mayday"
  | "cancelEmergency"
  | "free";

/** Group of the CPDLC page a message is shown in */
export type CpdlcRequestGroup = "request" | "report" | "emergency" | "free";

/** Placeholder "" means the message needs no value */
export const CPDLC_REQUESTS: ReadonlyArray<{
  id: CpdlcRequestKind;
  label: string;
  placeholder: string;
  group: CpdlcRequestGroup;
}> = [
  { id: "level", label: "Level", placeholder: "Level, e.g. FL330", group: "request" },
  { id: "climb", label: "Climb", placeholder: "Level, e.g. FL350 or 6000", group: "request" },
  { id: "descent", label: "Descent", placeholder: "Level, e.g. FL240 or 5000", group: "request" },
  { id: "direct", label: "Direct", placeholder: "Waypoint, e.g. LAM", group: "request" },
  { id: "speed", label: "Speed", placeholder: "e.g. 250 or M.78", group: "request" },
  { id: "heading", label: "Heading", placeholder: "e.g. 270", group: "request" },
  { id: "expectHigher", label: "Expect higher", placeholder: "", group: "request" },
  { id: "expectLower", label: "Expect lower", placeholder: "", group: "request" },
  { id: "voice", label: "Voice contact", placeholder: "", group: "request" },
  { id: "weatherDeviation", label: "Weather deviation", placeholder: "Distance in NM, e.g. 20", group: "request" },
  { id: "presentLevel", label: "Present level", placeholder: "Level, e.g. FL350 or 6000", group: "report" },
  { id: "leaving", label: "Leaving", placeholder: "Level, e.g. FL350 or 6000", group: "report" },
  { id: "maintaining", label: "Maintaining", placeholder: "Level, e.g. FL350 or 6000", group: "report" },
  { id: "backOnRoute", label: "Back on route", placeholder: "", group: "report" },
  { id: "clearOfWeather", label: "Clear of weather", placeholder: "", group: "report" },
  { id: "panPan", label: "PAN PAN", placeholder: "", group: "emergency" },
  { id: "mayday", label: "MAYDAY", placeholder: "", group: "emergency" },
  { id: "cancelEmergency", label: "Cancel emergency", placeholder: "", group: "emergency" },
  { id: "free", label: "Free text", placeholder: "Message to the controller", group: "free" },
];

/** Groups in display order */
export const CPDLC_GROUPS: ReadonlyArray<{ id: CpdlcRequestGroup; label: string }> = [
  { id: "request", label: "Requests" },
  { id: "report", label: "Reports" },
  { id: "emergency", label: "Emergency" },
  { id: "free", label: "Free text" },
];

/** Side of the route for a weather deviation request */
export type CpdlcDirection = "left" | "right" | "either";

export const CPDLC_DIRECTIONS: ReadonlyArray<{ id: CpdlcDirection; label: string; text: string }> = [
  { id: "left", label: "Left", text: "LEFT OF ROUTE" },
  { id: "right", label: "Right", text: "RIGHT OF ROUTE" },
  { id: "either", label: "Either side", text: "EITHER SIDE OF ROUTE" },
];

/** Kinds that accept a "DUE TO ..." reason */
export const REASON_KINDS: ReadonlyArray<CpdlcRequestKind> = ["level", "climb", "descent", "direct", "speed", "heading"];

/** Reason added to a request (ICAO "DUE TO ...") */
export type CpdlcReason = "none" | "weather" | "performance";

export const CPDLC_REASONS: ReadonlyArray<{ id: CpdlcReason; label: string; text: string }> = [
  { id: "none", label: "No reason", text: "" },
  { id: "weather", label: "Due to weather", text: "DUE TO WEATHER" },
  { id: "performance", label: "Due to A/C performance", text: "DUE TO A/C PERFORMANCE" },
];

/** A request ready to send: text (with "@" around the variable fields) and response attribute */
export interface CpdlcRequestText {
  text: string;
  ra: ResponseAttribute;
}

/** "350", "F350", "FL350" -> "FL350"; "6000", "6000FT" -> "6000 FT"; null when it is not a level */
export function normalizeLevel(value: string): string | null {
  const v = value.trim().toUpperCase().replace(/\s+/g, "");
  const fl = /^(?:FL|F)?(\d{2,3})$/.exec(v);
  if (fl !== null) {
    const n = parseInt(fl[1], 10);
    return n >= 10 && n <= 600 ? `FL${n < 100 ? `0${n}` : n}` : null;
  }
  const ft = /^(\d{4,5})(?:FT)?$/.exec(v);
  if (ft !== null) {
    const n = parseInt(ft[1], 10);
    return n >= 1000 && n <= 60000 ? `${n} FT` : null;
  }
  return null;
}

/** "250", "250KT" -> "250 KT"; "M78", ".78", "M.78", "0.78" -> "M.78"; null otherwise */
export function normalizeSpeed(value: string): string | null {
  const v = value.trim().toUpperCase().replace(/\s+/g, "");
  const mach = /^(?:M\.?|0?\.|M0\.)(\d{2})$/.exec(v);
  if (mach !== null) return `M.${mach[1]}`;
  const kt = /^(\d{2,3})(?:KTS?|K)?$/.exec(v);
  if (kt !== null) {
    const n = parseInt(kt[1], 10);
    return n >= 60 && n <= 400 ? `${n} KT` : null;
  }
  return null;
}

/** "5", "270" -> "005", "270"; 1..360; null otherwise */
export function normalizeHeading(value: string): string | null {
  const v = value.trim();
  if (!/^\d{1,3}$/.test(v)) return null;
  const n = parseInt(v, 10);
  if (n < 1 || n > 360) return null;
  return n < 10 ? `00${n}` : n < 100 ? `0${n}` : `${n}`;
}

/** Waypoint or navaid name: 2 to 7 letters and digits */
export function normalizeWaypoint(value: string): string | null {
  const v = value.trim().toUpperCase();
  return /^[A-Z][A-Z0-9]{1,6}$/.test(v) ? v : null;
}

/** Station of a CPDLC logon: 3 to 8 letters and digits, starting with a letter (usually a 4-letter ICAO code) */
export function normalizeStation(value: string): string | null {
  const v = value.trim().toUpperCase();
  return /^[A-Z][A-Z0-9]{2,7}$/.test(v) ? v : null;
}

/**
 * Builds a request, or the problem with the value as a text for the user. The text is plain, as other clients send it
 * on Hoppie (seen live: "/data2/2//Y/REQUEST FL330 DUE TO A/C PERFORMANCE"), with the reason at the end.
 */
export function buildCpdlcRequest(
  kind: CpdlcRequestKind,
  value: string,
  reason: CpdlcReason = "none",
  direction: CpdlcDirection = "either",
): CpdlcRequestText | { error: string } {
  const request = requestText(kind, value, direction);
  if ("error" in request || !REASON_KINDS.includes(kind)) return request;
  const due = CPDLC_REASONS.find((r) => r.id === reason)?.text ?? "";
  return due === "" ? request : { ...request, text: `${request.text} ${due}` };
}

function requestText(kind: CpdlcRequestKind, value: string, direction: CpdlcDirection): CpdlcRequestText | { error: string } {
  switch (kind) {
    case "level":
    case "climb":
    case "descent": {
      const level = normalizeLevel(value);
      if (level === null) return { error: "Enter a level, e.g. FL350 or 6000." };
      const verb = kind === "level" ? "" : kind === "climb" ? "CLIMB TO " : "DESCENT TO ";
      return { text: `REQUEST ${verb}${level}`, ra: "Y" };
    }
    case "direct": {
      const waypoint = normalizeWaypoint(value);
      if (waypoint === null) return { error: "Enter a waypoint name, e.g. LAM." };
      return { text: `REQUEST DIRECT TO ${waypoint}`, ra: "Y" };
    }
    case "speed": {
      const speed = normalizeSpeed(value);
      if (speed === null) return { error: "Enter a speed, e.g. 250 or M.78." };
      return { text: `REQUEST ${speed}`, ra: "Y" };
    }
    case "heading": {
      const heading = normalizeHeading(value);
      if (heading === null) return { error: "Enter a heading from 1 to 360." };
      return { text: `REQUEST HEADING ${heading}`, ra: "Y" };
    }
    case "expectHigher":
      return { text: "WHEN CAN WE EXPECT HIGHER LEVEL", ra: "Y" };
    case "expectLower":
      return { text: "WHEN CAN WE EXPECT LOWER LEVEL", ra: "Y" };
    case "voice":
      return { text: "REQUEST VOICE CONTACT", ra: "Y" };
    case "weatherDeviation": {
      const v = value.trim();
      const nm = /^\d{1,2}$/.test(v) ? parseInt(v, 10) : 0;
      if (nm < 1) return { error: "Enter a distance from 1 to 99 NM." };
      const side = CPDLC_DIRECTIONS.find((d) => d.id === direction)?.text ?? "EITHER SIDE OF ROUTE";
      return { text: `REQUEST WEATHER DEVIATION UP TO ${nm} NM ${side}`, ra: "Y" };
    }
    case "presentLevel":
    case "leaving":
    case "maintaining": {
      const level = normalizeLevel(value);
      if (level === null) return { error: "Enter a level, e.g. FL350 or 6000." };
      const verb = kind === "presentLevel" ? "PRESENT LEVEL" : kind === "leaving" ? "LEAVING" : "MAINTAINING";
      return { text: `${verb} ${level}`, ra: "N" };
    }
    case "backOnRoute":
      return { text: "BACK ON ROUTE", ra: "N" };
    case "clearOfWeather":
      return { text: "CLEAR OF WEATHER", ra: "N" };
    case "panPan":
      return { text: "PAN PAN PAN", ra: "Y" };
    case "mayday":
      return { text: "MAYDAY MAYDAY MAYDAY", ra: "Y" };
    case "cancelEmergency":
      return { text: "CANCEL EMERGENCY", ra: "Y" };
    case "free": {
      const text = normalizeTelex(value.replace(/@/g, " ").replace(/\r?\n/g, " "));
      if (text === "") return { error: "Enter the message." };
      if (text.length > MAX_TELEX) return { error: `The message is too long (${text.length}/${MAX_TELEX}).` };
      return { text, ra: "N" };
    }
  }
}

/** State line under a downlink of the CPDLC page, or null when there is nothing to say */
export function downlinkStatus(message: CpdlcMessage): string | null {
  switch (message.state) {
    case "open":
      return message.standby === true ? "STANDBY RECEIVED" : "AWAITING ANSWER";
    case "answered":
      return message.answer !== undefined ? `ANSWERED: ${message.answer}` : "ANSWERED";
    case "timed-out":
      return "NO ANSWER";
    default:
      return null;
  }
}
