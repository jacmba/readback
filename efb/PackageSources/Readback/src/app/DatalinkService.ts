import {
  cpdlcDisplayText,
  CpdlcMessage,
  CpdlcSession,
  DatalinkError,
  Emitter,
  HoppieClient,
  HttpTransport,
  IncomingMessage,
  Poller,
  requiresResponse,
  SessionSnapshot,
  StandardResponse,
  systemTimer,
  Timer,
} from "../datalink";
import {
  atisStations,
  buildPdcRequest,
  DepartureClearanceRequest,
  infoKindFor,
  InfoRequest,
  isIcao,
  normalizeIcao,
  normalizeTelex,
  validateDepartureClearance,
  validateTelex,
} from "./acars";
import { buildCpdlcRequest, CpdlcDirection, CpdlcReason, CpdlcRequestKind, normalizeStation } from "./cpdlcRequests";
import { LogKind, MessageLog } from "./MessageLog";
import { PartGroup, parsePart } from "./multipart";
import { networkConfig, normalizeCallsign, ReadbackSettings, validateSettings } from "./settings";

/**
 * - offline: not connected (the user has not pressed Connect, or disconnected)
 * - connecting: the first poll is on its way
 * - online: the last poll succeeded
 * - error: the last request failed (polling goes on with backoff, unless the server refused the logon)
 */
export type LinkState = "offline" | "connecting" | "online" | "error";

export interface LinkStatus {
  state: LinkState;
  /** Network name and callsign while connected */
  network: string | null;
  callsign: string | null;
  /** Epoch ms of the last successful poll */
  lastPoll: number | null;
  /** Text for the user explaining the last error (null when there is none) */
  error: string | null;
}

/** Outcome of a send for the form that started it: never a rejection */
export type SendResult = { ok: true } | { ok: false; error: string };

/** Hoppie: no bursts, keep more than 2 s between sends */
export const MIN_SEND_GAP_MS = 2000;

/** Messages of the station within this time after a clearance request are its answer */
export const PDC_REPLY_WINDOW_MS = 30 * 60 * 1000;

export interface DatalinkServiceOptions {
  transport: HttpTransport;
  timer?: Timer;
  random?: () => number;
  now?: () => number;
}

/**
 * The datalink of the app: one client, one poller and one CPDLC session, connected by the user with the settings.
 * Pure logic (no EFB API), so it is unit-tested; the views subscribe to {@link status} and {@link incoming}.
 *
 * Hoppie asks aircraft clients not to poll before the crew shows activity: polling starts only on {@link connect}.
 */
export class DatalinkService {
  public readonly status = new Emitter<LinkStatus>();
  /** Every message received by a poll */
  public readonly incoming = new Emitter<IncomingMessage[]>();
  /** ACARS traffic of the flight (telex, info, clearance) for the Messages page */
  public readonly log = new MessageLog();
  /** Each uplink of the CPDLC connection (logged-on or requested station): shown on the CPDLC page, not in Messages */
  public readonly cpdlcUplink = new Emitter<CpdlcMessage>();
  /** Number of unread uplinks of the CPDLC page, after every change */
  public readonly cpdlcUnreadChanged = new Emitter<number>();

  public readonly client: HoppieClient;
  public readonly session: CpdlcSession;
  private readonly poller: Poller;
  private readonly now: () => number;
  private readonly timer: Timer;
  private current: LinkStatus = { state: "offline", network: null, callsign: null, lastPoll: null, error: null };
  /** Bumped on every connect/disconnect, so that a late answer of an old attempt is ignored */
  private generation = 0;
  /** Settings of the last connect (ATIS request type) */
  private settings: ReadbackSettings | null = null;
  /** A form send is under way: one at a time */
  private sending = false;
  private lastSend = Number.NEGATIVE_INFINITY;
  private sendQueue: Promise<void> = Promise.resolve();
  /** Station asked for a departure clearance, and when */
  private pendingPdc: { station: string; time: number } | null = null;
  /** Uplinks of the CPDLC page not seen yet */
  private readonly cpdlcUnread = new Set<string>();
  /** Multi-part messages being assembled in the log, newest first */
  private groups: PartGroup[] = [];

  constructor(options: DatalinkServiceOptions) {
    const now = options.now ?? ((): number => Date.now());
    this.now = now;
    this.timer = options.timer ?? systemTimer;
    this.client = new HoppieClient({
      network: { id: "none", name: "", baseUrl: "", logon: "" },
      callsign: "",
      transport: options.transport,
      now,
    });
    this.session = new CpdlcSession({
      send: async (to, packet): Promise<void> => {
        await this.spaced(() => this.client.sendCpdlc(to, packet));
        this.poller.expectReply();
      },
      now,
    });
    this.poller = new Poller({
      poll: () => this.client.poll(),
      timer: options.timer,
      random: options.random,
      onResult: (error) => this.onPollResult(error),
    });
    this.client.messages.subscribe((messages) => this.onMessages(messages));
  }

  public get snapshot(): LinkStatus {
    return { ...this.current };
  }

  /** Settings of the last connect (null before the first) */
  public get connectedSettings(): ReadbackSettings | null {
    return this.settings === null ? null : { ...this.settings };
  }

  public get connected(): boolean {
    return this.current.state !== "offline";
  }

  /**
   * Connects with the settings: checks them, polls once (which also tells the network the station is online) and
   * keeps polling. Resolves with the status; never rejects.
   */
  public async connect(settings: ReadbackSettings): Promise<LinkStatus> {
    const problems = validateSettings(settings);
    if (problems.length > 0) {
      this.stopPolling();
      this.update({ state: "offline", network: null, callsign: null, error: problems.join(" ") });
      return this.snapshot;
    }
    this.stopPolling();
    const generation = ++this.generation;
    this.settings = { ...settings };
    this.pendingPdc = null;
    const network = networkConfig(settings);
    const callsign = normalizeCallsign(settings.callsign);
    this.client.setNetwork(network);
    this.client.setCallsign(callsign);
    this.update({ state: "connecting", network: network.name, callsign, error: null });
    try {
      await this.client.poll();
    } catch (e) {
      if (generation !== this.generation) return this.snapshot;
      const refused = e instanceof DatalinkError && (e.kind === "server" || e.kind === "config");
      // a refusal (wrong code, callsign in use) will not fix itself: stay offline; network trouble: keep trying
      if (!refused) this.startPolling();
      this.update({ state: refused ? "offline" : "error", error: describeError(e) });
      return this.snapshot;
    }
    if (generation !== this.generation) return this.snapshot;
    this.startPolling();
    this.update({ state: "online", lastPoll: this.client.status.lastPollSuccess, error: null });
    return this.snapshot;
  }

  /** Stops polling. A CPDLC connection is logged off first (best effort). */
  public async disconnect(): Promise<void> {
    this.generation++;
    this.stopPolling();
    const state = this.session.snapshot.logon;
    this.update({ state: "offline", network: null, callsign: null, error: null });
    if (state === "logged-on" || state === "requested") {
      try {
        await this.session.logoff();
      } catch (e) {
        // the station will time the connection out
      }
    }
  }

  /** Sends a telex (upper case, at most MAX_TELEX characters); the next polls come sooner for the answer */
  public async sendTelex(to: string, text: string): Promise<SendResult> {
    const problems = validateTelex(to, text);
    if (problems.length > 0) return { ok: false, error: problems.join(" ") };
    const peer = normalizeCallsign(to);
    const body = normalizeTelex(text);
    return this.formSend(async () => {
      await this.spaced(() => this.client.sendTelex(peer, body));
      this.log.add({ kind: "telex", direction: "out", peer, text: body, time: this.now() });
      this.poller.expectReply();
    });
  }

  /** METAR, TAF or the ATIS of the ATC network; the answer comes back in the same request and goes to the log */
  public async requestInfo(request: InfoRequest, icao: string): Promise<SendResult> {
    const code = normalizeIcao(icao);
    if (!isIcao(code)) return { ok: false, error: "Enter an airport ICAO code (4 letters)." };
    if (this.settings === null) return { ok: false, error: "Connect first (see Settings)." };
    const mapped = infoKindFor(request, this.settings);
    if ("error" in mapped) return { ok: false, error: mapped.error };
    return this.formSend(async () => {
      const name = request.toUpperCase();
      const sent = this.now();
      let result = await this.spaced(() => this.client.requestInfo(mapped.kind, code));
      this.log.add({ kind: "info", direction: "out", peer: code, text: `${name} ${code}`, time: sent });
      // several ATIS for the airport (e.g. TWR and GND): take the first one listed instead of showing the list
      const stations = request === "atis" ? atisStations(result.text, code) : null;
      if (stations !== null) {
        const list = result.text;
        result = await this.spaced(() => this.client.requestInfo(mapped.kind, stations[0]));
        if (result.text === "" || atisStations(result.text, code) !== null) result = { ...result, text: list };
      }
      const text = result.text !== "" ? result.text : `NO ${name} AVAILABLE FOR ${code}`;
      this.log.add({ kind: "info", direction: "in", peer: code, text, time: result.time });
    });
  }

  /**
   * Asks the station for a departure clearance (a telex in the format of {@link buildPdcRequest}). Telexes and CPDLC
   * uplinks of that station in the next {@link PDC_REPLY_WINDOW_MS} are logged as its answer.
   */
  public async requestDepartureClearance(request: DepartureClearanceRequest): Promise<SendResult> {
    const problems = validateDepartureClearance(request);
    if (problems.length > 0) return { ok: false, error: problems.join(" ") };
    const station = normalizeCallsign(request.station);
    return this.formSend(async () => {
      const text = buildPdcRequest(this.client.getCallsign(), request);
      await this.spaced(() => this.client.sendTelex(station, text));
      this.pendingPdc = { station, time: this.now() };
      this.log.add({ kind: "pdc", direction: "out", peer: station, text, time: this.now() });
      this.poller.expectReply();
    });
  }

  /** Answers a CPDLC uplink (e.g. a departure clearance) with one of the responses its attribute allows */
  public async respondCpdlc(id: string, response: StandardResponse): Promise<SendResult> {
    if (this.session.availableResponses(id).indexOf(response) < 0) {
      return { ok: false, error: `${response} is not possible for this message.` };
    }
    return this.formSend(() => this.session.respond(id, response));
  }

  /** CPDLC logon request to a station (REQUEST LOGON); the answer comes as an uplink (LOGON ACCEPTED, UNABLE...) */
  public async cpdlcLogon(station: string): Promise<SendResult> {
    const target = normalizeStation(station);
    if (target === null) return { ok: false, error: "Enter the ATC station, e.g. EDDF (3 to 8 letters and digits)." };
    const state = this.session.snapshot.logon;
    if (state === "logged-on" || state === "requested") return { ok: false, error: "Log off first." };
    return this.formSend(async () => {
      await this.session.logon(target);
    });
  }

  /** Logs off the CPDLC connection (or cancels a logon request) */
  public async cpdlcLogoff(): Promise<SendResult> {
    const state = this.session.snapshot.logon;
    if (state !== "logged-on" && state !== "requested") return { ok: false, error: "Not logged on." };
    return this.formSend(() => this.session.logoff());
  }

  /** Sends a request, report, emergency message (climb, direct, PAN PAN...) or free text to the current data authority */
  public async cpdlcRequest(
    kind: CpdlcRequestKind,
    value: string,
    reason: CpdlcReason = "none",
    direction: CpdlcDirection = "either",
  ): Promise<SendResult> {
    if (this.session.snapshot.logon !== "logged-on") return { ok: false, error: "Log on to an ATC station first." };
    const request = buildCpdlcRequest(kind, value, reason, direction);
    if ("error" in request) return { ok: false, error: request.error };
    return this.formSend(async () => {
      await this.session.request(request.text, request.ra);
    });
  }

  public get cpdlcUnreadCount(): number {
    return this.cpdlcUnread.size;
  }

  public isCpdlcUnread(id: string): boolean {
    return this.cpdlcUnread.has(id);
  }

  /** The pilot clicked an uplink of the CPDLC page */
  public markCpdlcRead(id: string): void {
    if (this.cpdlcUnread.delete(id)) this.cpdlcUnreadChanged.emit(this.cpdlcUnread.size);
  }

  /** The pilot left the CPDLC page */
  public markAllCpdlcRead(): void {
    if (this.cpdlcUnread.size === 0) return;
    this.cpdlcUnread.clear();
    this.cpdlcUnreadChanged.emit(0);
  }

  /** Runs a send started by a form: only while connected and one at a time; errors become a text for the user */
  private async formSend(send: () => Promise<void>): Promise<SendResult> {
    const state = this.current.state;
    if (state === "offline" || state === "connecting") return { ok: false, error: "Connect first (see Settings)." };
    if (this.sending) return { ok: false, error: "Another message is being sent." };
    this.sending = true;
    try {
      await send();
      return { ok: true };
    } catch (e) {
      return { ok: false, error: describeError(e) };
    } finally {
      this.sending = false;
    }
  }

  /** Runs sends one after the other, at least {@link MIN_SEND_GAP_MS} apart (Hoppie: no bursts) */
  private spaced<T>(send: () => Promise<T>): Promise<T> {
    const run = async (): Promise<T> => {
      const wait = this.lastSend + MIN_SEND_GAP_MS - this.now();
      if (wait > 0) await new Promise<void>((resolve) => this.timer.setTimeout(resolve, wait));
      this.lastSend = this.now();
      return send();
    };
    const result = this.sendQueue.then(run, run);
    this.sendQueue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  /** True when a message of this station answers the pending clearance request */
  private isPdcReply(from: string): boolean {
    const pending = this.pendingPdc;
    if (pending === null || pending.station !== from.toUpperCase()) return false;
    return this.now() - pending.time <= PDC_REPLY_WINDOW_MS;
  }

  private startPolling(): void {
    this.poller.start(false);
    this.client.setPolling(true);
  }

  private stopPolling(): void {
    this.poller.stop();
    this.client.setPolling(false);
  }

  private onPollResult(error: unknown | null): void {
    if (this.current.state === "offline") return;
    // CPDLC messages nobody answered time out (checked with every poll: at least every 75 s)
    this.session.checkTimeouts();
    if (error === null) {
      this.update({ state: "online", lastPoll: this.client.status.lastPollSuccess, error: null });
      return;
    }
    if (error instanceof DatalinkError && error.kind === "server") {
      // the server refuses us now (e.g. another station took the callsign): polling would only repeat it
      this.stopPolling();
      this.update({ state: "offline", error: describeError(error) });
      return;
    }
    this.update({ state: "error", error: describeError(error) });
  }

  private onMessages(messages: IncomingMessage[]): void {
    for (const message of messages) {
      switch (message.kind) {
        case "cpdlc": {
          // uplinks of the CPDLC connection go to the CPDLC page; any other (a clearance answering a request in
          // Messages, a DCL re-sent long after it, a station we are not logged on to) is logged in Messages, with
          // its response buttons, so that none is lost
          const inSession = isSessionStation(this.session.snapshot, message.from);
          const pdc = this.isPdcReply(message.from);
          const uplink = this.session.handleUplink(message.from, message.packet);
          if (inSession && !pdc) {
            this.cpdlcUnread.add(uplink.id);
            this.cpdlcUnreadChanged.emit(this.cpdlcUnread.size);
            this.cpdlcUplink.emit(uplink);
            break;
          }
          this.logIncoming(
            pdc ? "pdc" : "cpdlc",
            message.from,
            cpdlcDisplayText(message.packet.text),
            message.time,
            uplink.id,
            requiresResponse(message.packet.ra),
          );
          break;
        }
        case "telex": {
          const m = message.message;
          const kind = this.isPdcReply(m.peer) ? "pdc" : "telex";
          this.logIncoming(kind, m.peer, m.text, m.time);
          break;
        }
        default:
          if (message.from.toUpperCase() === "SERVER" && /^info(req)?$/.test(message.type)) {
            this.log.add({ kind: "info", direction: "in", peer: "SERVER", text: message.text, time: message.time });
            break;
          }
          this.log.add({
            kind: "system",
            direction: "in",
            peer: message.from,
            text: `${message.type.toUpperCase()}: ${message.text}`,
            time: message.time,
          });
      }
    }
    this.incoming.emit(messages);
  }

  /**
   * Logs an incoming telex or CPDLC uplink. A text that starts with "(n/m)" is one part of a multi-part message: the
   * parts of the same message (same peer, kind and size, within {@link MULTIPART_WINDOW_MS} of the first part, part
   * number not seen yet) share one log entry, which is updated with every part.
   */
  private logIncoming(kind: LogKind, peer: string, text: string, time: number, cpdlcId?: string, needsResponse = false): void {
    const info = parsePart(text);
    if (info === null) {
      this.log.add({ kind, direction: "in", peer, text, time, cpdlcId });
      return;
    }
    const arrival = { kind, peer, time, info, cpdlcId, needsResponse };
    // groups whose entry fell out of the log are forgotten
    this.groups = this.groups.filter((g) => this.log.entries.some((e) => e.id === g.entryId));
    const group = this.groups.find((g) => g.accepts(arrival));
    if (group !== undefined) {
      group.add(arrival);
      const entry = this.log.update(group.entryId, { text: group.text, time, cpdlcId: group.cpdlcId });
      if (entry !== null) return;
      this.groups = this.groups.filter((g) => g !== group);
    }
    const fresh = new PartGroup("", arrival);
    fresh.add(arrival);
    const entry = this.log.add({ kind, direction: "in", peer, text: fresh.text, time, cpdlcId: fresh.cpdlcId });
    fresh.entryId = entry.id;
    this.groups = [fresh, ...this.groups];
  }

  private update(change: Partial<LinkStatus>): void {
    this.current = { ...this.current, ...change };
    this.status.emit(this.snapshot);
  }
}

/** A short explanation of a failed request for the user */
/** True when the station is the one of the CPDLC connection (requested, current or next data authority) */
function isSessionStation(snapshot: SessionSnapshot, from: string): boolean {
  const station = from.toUpperCase();
  return (
    (snapshot.logon === "requested" || snapshot.logon === "logged-on") &&
    (snapshot.station === station || snapshot.currentAuthority === station || snapshot.nextAuthority === station)
  );
}

export function describeError(error: unknown): string {
  if (error instanceof DatalinkError) {
    if (error.callsignInUse) return "The callsign is already in use on the network. Choose another one.";
    switch (error.kind) {
      case "timeout":
        return "The network did not answer in time. Retrying.";
      case "network":
        return "No connection to the network. Retrying.";
      case "server":
        return `The network refused the request: ${error.message}`;
      case "protocol":
        return "Unexpected answer from the network. Retrying.";
      case "config":
        return "The network is not configured.";
    }
  }
  return error instanceof Error ? error.message : String(error);
}
