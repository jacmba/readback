// Message model and network configuration of the datalink client. Pure TypeScript: no EFB API, no msfs-sdk, no SimVar,
// no Coherent, so everything in this folder also runs in Node (unit tests).

/** Message types of the Hoppie connect.html protocol (parameter "type") */
export type PacketType =
  | "progress"
  | "cpdlc"
  | "telex"
  | "ping"
  | "posreq"
  | "position"
  | "datareq"
  | "poll"
  | "peek"
  | "inforeq";

/** Hoppie's connect URL. The docs say "subject to change"; the scope notes checked CORS (*) on the https URL. */
export const HOPPIE_BASE_URL = "https://www.hoppie.nl/acars/system/connect.html";

/**
 * SayIntentions' Hoppie-compatible endpoint (support article 154000189168: same protocol, the API key goes in "logon").
 * Checked 2026-12-03: it answers CORS with Access-Control-Allow-Origin: *. A request with missing fields gets a JSON
 * error ({"error":"Missing fields"}), not Hoppie's "error {...}": the parser reports it as an invalid response.
 */
export const SAYINTENTIONS_BASE_URL = "https://acars.sayintentions.ai/acars/system/connect.html";

/** Network = endpoint + secret. Hoppie's logon code and SayIntentions' API key go in the same "logon" field. */
export interface NetworkConfig {
  /** Short identifier ("hoppie", "sayintentions") */
  id: string;
  /** Name for the user interface */
  name: string;
  /** Full URL of the connect endpoint */
  baseUrl: string;
  /** Logon code (Hoppie) or API key (SayIntentions) */
  logon: string;
}

export function hoppieNetwork(logon: string, baseUrl: string = HOPPIE_BASE_URL): NetworkConfig {
  return { id: "hoppie", name: "Hoppie", baseUrl, logon };
}

export function sayIntentionsNetwork(apiKey: string, baseUrl: string = SAYINTENTIONS_BASE_URL): NetworkConfig {
  return { id: "sayintentions", name: "SayIntentions", baseUrl, logon: apiKey };
}

/** True when the network has an endpoint and a secret */
export function isNetworkConfigured(network: NetworkConfig): boolean {
  return network.baseUrl.length > 0 && network.logon.length > 0;
}

/** One message of a poll/peek response, before interpretation. */
export interface RawMessage {
  /** Server message number: present in peek responses */
  serverId?: number;
  /** Callsign of the sender */
  from: string;
  /** Message type as sent by the server ("telex", "cpdlc", ...) */
  type: string;
  /** Payload without the enclosing braces */
  packet: string;
}

/** Response attribute of a CPDLC message: which response the message requires. */
export type ResponseAttribute = "WU" | "AN" | "R" | "NE" | "Y" | "N";

/** Standard pilot responses */
export type StandardResponse = "WILCO" | "UNABLE" | "STANDBY" | "ROGER" | "AFFIRM" | "NEGATIVE";

/** Parsed "/data2/MIN/MRN/RA/text" packet */
export interface CpdlcPacket {
  /** Message identification number, set by the sender */
  min: number;
  /** Message reference number: the MIN of the message this one answers (null when it answers none) */
  mrn: number | null;
  ra: ResponseAttribute;
  /** Message text as on the wire: "@" marks line feeds / variable fields */
  text: string;
}

export type CpdlcDirection = "uplink" | "downlink";

/**
 * State of a CPDLC message:
 * - open: waits for a response (our response to an uplink, or ATC's to our downlink)
 * - answered: the response was sent / received
 * - timed-out: no response in time
 * - closed: requires no response
 */
export type CpdlcState = "open" | "answered" | "timed-out" | "closed";

export interface CpdlcMessage {
  /** Local unique id */
  id: string;
  direction: CpdlcDirection;
  /** The ATC station (sender of an uplink, addressee of a downlink) */
  station: string;
  min: number;
  mrn: number | null;
  ra: ResponseAttribute;
  text: string;
  /** Epoch milliseconds when sent / received */
  time: number;
  state: CpdlcState;
  /** Standard response given (uplinks) or text of the answering uplink (downlinks) */
  answer?: string;
  /** True after STANDBY was sent: the message stays open */
  standby?: boolean;
}

export interface TelexMessage {
  id: string;
  direction: "in" | "out";
  /** Sender (incoming) or addressee (outgoing) */
  peer: string;
  text: string;
  time: number;
  serverId?: number;
}

export type InfoKind = "metar" | "taf" | "shorttaf" | "vatatis" | "peatis" | "ivaoatis";

export interface InfoResult {
  kind: InfoKind;
  icao: string;
  text: string;
  time: number;
}

/** An incoming message after interpretation */
export type IncomingMessage =
  | { kind: "telex"; message: TelexMessage }
  | { kind: "cpdlc"; from: string; packet: CpdlcPacket; raw: RawMessage; time: number }
  | { kind: "progress" | "position" | "other"; from: string; type: string; text: string; time: number };

/** Connection status for the user interface */
export interface ConnectionStatus {
  /** Epoch ms of the last successful poll, null when none yet */
  lastPollSuccess: number | null;
  /** Epoch ms of the last successful request of any type */
  lastSuccess: number | null;
  /** Text of the last error, null after a success */
  lastError: string | null;
  /** Failures in a row (poll or send) */
  consecutiveFailures: number;
  polling: boolean;
}
