import { allowedResponses, cpdlcDisplayText, cpdlcLines, requiresResponse } from "./cpdlc";
import { Emitter } from "./events";
import { CpdlcMessage, CpdlcPacket, ResponseAttribute, StandardResponse } from "./types";

/** Logon state of the CPDLC connection */
export type LogonState = "none" | "requested" | "logged-on" | "rejected";

export interface SessionSnapshot {
  logon: LogonState;
  /** Station the logon was requested to (or is logged on to) */
  station: string | null;
  /** Current data authority: the station that accepted our logon, null when not logged on */
  currentAuthority: string | null;
  /** Next data authority, announced by the current one before a handover */
  nextAuthority: string | null;
  /** Name of the current ATC unit, from "CURRENT ATC UNIT@_@LKAA@_@PRAHA CONTROL" ("PRAHA CONTROL"), null if unknown */
  unitName: string | null;
}

export interface CpdlcSessionOptions {
  /** Sends a CPDLC packet to a station */
  send: (to: string, packet: CpdlcPacket) => Promise<void>;
  /** Epoch milliseconds; injectable for tests */
  now?: () => number;
  /** How long a message may stay open before it counts as timed out (local policy: Hoppie defines none) */
  timeoutMs?: number;
}

export const DEFAULT_CPDLC_TIMEOUT_MS = 10 * 60 * 1000;

/** Largest MIN: numbers are 1..63 (6 bits) and wrap */
const MAX_MIN = 63;

/** What a response is sent as, by the standard response */
const RESPONSE_TEXT: Record<StandardResponse, string> = {
  WILCO: "WILCO",
  UNABLE: "UNABLE",
  STANDBY: "STANDBY",
  ROGER: "ROGER",
  AFFIRM: "AFFIRM",
  NEGATIVE: "NEGATIVE",
};

/**
 * One CPDLC dialogue set: logon state, data authority, message history and the MIN/MRN linkage. Pure logic: the sending
 * goes through the injected `send`, the uplinks come in through {@link handleUplink} (the application feeds it from the
 * client's poll events).
 *
 * Message identification: the aircraft picks the MIN of its downlinks (counter 1..63, reset on every logon request); a
 * station answers with an uplink whose MRN is that MIN. Our responses carry the MIN of their own and the MRN of the
 * uplink they answer.
 */
export class CpdlcSession {
  /** Fires after every change: the history array and the snapshot are new objects */
  public readonly changed = new Emitter<void>();

  private readonly send: (to: string, packet: CpdlcPacket) => Promise<void>;
  private readonly now: () => number;
  private readonly timeoutMs: number;
  private minCounter = 0;
  private idCounter = 0;
  private logonMin: number | null = null;
  private state: SessionSnapshot = { logon: "none", station: null, currentAuthority: null, nextAuthority: null, unitName: null };
  private history: CpdlcMessage[] = [];

  constructor(options: CpdlcSessionOptions) {
    this.send = options.send;
    this.now = options.now ?? ((): number => Date.now());
    this.timeoutMs = options.timeoutMs ?? DEFAULT_CPDLC_TIMEOUT_MS;
  }

  public get snapshot(): SessionSnapshot {
    return { ...this.state };
  }

  /** Messages in order of arrival (copies) */
  public get messages(): CpdlcMessage[] {
    return this.history.map((m) => ({ ...m }));
  }

  /** Next MIN of the session */
  public nextMin(): number {
    this.minCounter = this.minCounter >= MAX_MIN ? 1 : this.minCounter + 1;
    return this.minCounter;
  }

  /** Sends REQUEST LOGON to a station (starts a new dialogue: the MIN counter restarts). */
  public async logon(station: string): Promise<CpdlcMessage> {
    const target = station.trim().toUpperCase();
    this.minCounter = 0;
    const message = this.record("downlink", target, { min: this.nextMin(), mrn: null, ra: "Y", text: "REQUEST LOGON" });
    this.logonMin = message.min;
    this.state = { logon: "requested", station: target, currentAuthority: null, nextAuthority: null, unitName: null };
    this.changed.emit();
    try {
      await this.send(target, this.packetOf(message));
    } catch (e) {
      this.state = { ...this.state, logon: "none", station: null };
      message.state = "timed-out";
      this.logonMin = null;
      this.changed.emit();
      throw e;
    }
    return { ...message };
  }

  /** Sends LOGOFF to the current (or requested) station and forgets the connection. */
  public async logoff(): Promise<void> {
    const station = this.state.currentAuthority ?? this.state.station;
    this.state = { logon: "none", station: null, currentAuthority: null, nextAuthority: null, unitName: null };
    this.logonMin = null;
    this.closeOpen();
    this.changed.emit();
    if (station === null) return;
    const message = this.record("downlink", station, { min: this.nextMin(), mrn: null, ra: "N", text: "LOGOFF" });
    message.state = "closed";
    this.changed.emit();
    await this.send(station, this.packetOf(message));
  }

  /** Sends a free request or report to the current authority (ra "Y": ATC has to answer). */
  public async request(text: string, ra: ResponseAttribute = "Y"): Promise<CpdlcMessage> {
    const station = this.state.currentAuthority;
    if (this.state.logon !== "logged-on" || station === null) throw new Error("not logged on to a station");
    const message = this.record("downlink", station, { min: this.nextMin(), mrn: null, ra, text });
    if (!requiresResponse(ra)) message.state = "closed";
    this.changed.emit();
    await this.send(station, this.packetOf(message));
    return { ...message };
  }

  /** Responses the pilot may give to an uplink now (empty when it is not open or needs none). */
  public availableResponses(id: string): StandardResponse[] {
    const message = this.history.find((m) => m.id === id);
    if (!message || message.direction !== "uplink") return [];
    if (message.state !== "open") return [];
    return allowedResponses(message.ra);
  }

  /**
   * Answers an uplink. The response must be one the uplink's response attribute allows. STANDBY keeps the uplink open;
   * any other response closes it as answered.
   */
  public async respond(id: string, response: StandardResponse): Promise<void> {
    const uplink = this.history.find((m) => m.id === id && m.direction === "uplink");
    if (!uplink) throw new Error("unknown uplink");
    if (uplink.state !== "open") throw new Error(`uplink is ${uplink.state}`);
    if (allowedResponses(uplink.ra).indexOf(response) < 0) {
      throw new Error(`${response} is not allowed for an uplink with response attribute ${uplink.ra}`);
    }
    const downlink = this.record("downlink", uplink.station, {
      min: this.nextMin(),
      mrn: uplink.min,
      ra: "N",
      text: RESPONSE_TEXT[response],
    });
    downlink.state = "closed";
    if (response === "STANDBY") {
      uplink.standby = true;
    } else {
      uplink.state = "answered";
      uplink.answer = response;
      uplink.standby = false;
    }
    this.changed.emit();
    await this.send(uplink.station, this.packetOf(downlink));
  }

  /** Feeds an uplink received from the network. */
  public handleUplink(from: string, packet: CpdlcPacket): CpdlcMessage {
    const station = from.toUpperCase();
    const message = this.record("uplink", station, packet);
    message.state = requiresResponse(packet.ra) ? "open" : "closed";
    const text = cpdlcDisplayText(packet.text).toUpperCase();

    // an uplink that answers one of our downlinks closes it
    if (packet.mrn !== null) {
      const request = this.history.find(
        (m) => m.direction === "downlink" && m.min === packet.mrn && m.station === station && m.state === "open",
      );
      if (request) {
        // STANDBY from ATC only acknowledges: the request stays open
        if (/^STANDBY\b/.test(text)) {
          request.standby = true;
        } else {
          request.state = "answered";
          request.answer = text;
        }
      }
      if (request && this.logonMin === request.min && request.text === "REQUEST LOGON") {
        this.applyLogonAnswer(station, text, request);
      }
    }

    if (/^(SERVICE TERMINATED|LOGOFF)\b/.test(text)) {
      this.endConnection(station);
    } else if (/^CURRENT ATC UNIT\b/.test(text)) {
      // "CURRENT ATC UNIT@_@LKAA@_@PRAHA CONTROL" (seen live on Hoppie after LOGON ACCEPTED): station and unit name
      const fields = cpdlcLines(packet.text).slice(1);
      if (this.state.logon === "logged-on" && this.state.currentAuthority === station && fields.length > 1) {
        this.state = { ...this.state, unitName: fields.slice(1).join(" ").toUpperCase() };
      }
    } else {
      const next = /^(NEXT DATA AUTHORITY|HANDOVER)\b/.test(text) ? cpdlcLines(packet.text.replace(/^[^@\r\n]*/, ""))[0] : undefined;
      if (next) this.state = { ...this.state, nextAuthority: next.toUpperCase() };
    }
    this.changed.emit();
    return { ...message };
  }

  /** Marks open messages older than the timeout as timed out. Returns how many changed. Call it now and then. */
  public checkTimeouts(): number {
    const limit = this.now() - this.timeoutMs;
    let count = 0;
    for (const m of this.history) {
      if (m.state === "open" && m.time <= limit) {
        m.state = "timed-out";
        count++;
      }
    }
    // a logon that nobody answered is over
    if (this.state.logon === "requested" && this.logonMin !== null) {
      const logon = this.history.find((m) => m.direction === "downlink" && m.min === this.logonMin && m.text === "REQUEST LOGON");
      if (logon && logon.state === "timed-out") {
        this.state = { ...this.state, logon: "none", station: null };
        this.logonMin = null;
      }
    }
    if (count > 0) this.changed.emit();
    return count;
  }

  private applyLogonAnswer(station: string, text: string, request: CpdlcMessage): void {
    if (/^LOGON ACCEPTED\b/.test(text) || /^ACCEPTED\b/.test(text)) {
      this.state = { logon: "logged-on", station, currentAuthority: station, nextAuthority: null, unitName: null };
      this.logonMin = null;
    } else if (/^STANDBY\b/.test(text)) {
      // keep waiting
    } else {
      // UNABLE, LOGON REJECTED, ... (anything else answering the logon request)
      this.state = { logon: "rejected", station: null, currentAuthority: null, nextAuthority: null, unitName: null };
      this.logonMin = null;
      request.state = "answered";
    }
  }

  private endConnection(station: string): void {
    if (this.state.currentAuthority === station || this.state.station === station) {
      this.state = { logon: "none", station: null, currentAuthority: null, nextAuthority: null, unitName: null };
      this.logonMin = null;
      this.closeOpen();
    }
  }

  /** The connection is gone: nothing answers open messages any more */
  private closeOpen(): void {
    for (const m of this.history) if (m.state === "open") m.state = "timed-out";
  }

  private record(direction: CpdlcMessage["direction"], station: string, packet: CpdlcPacket): CpdlcMessage {
    this.idCounter++;
    const message: CpdlcMessage = {
      id: `c${this.idCounter}`,
      direction,
      station,
      min: packet.min,
      mrn: packet.mrn,
      ra: packet.ra,
      text: packet.text,
      time: this.now(),
      state: direction === "downlink" && requiresResponse(packet.ra) ? "open" : "closed",
    };
    this.history.push(message);
    return message;
  }

  private packetOf(message: CpdlcMessage): CpdlcPacket {
    return { min: message.min, mrn: message.mrn, ra: message.ra, text: message.text };
  }
}
