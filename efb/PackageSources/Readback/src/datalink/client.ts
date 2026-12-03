import { decodeCpdlc, encodeCpdlc } from "./cpdlc";
import { Emitter } from "./events";
import { parseResponse, ParsedResponse } from "./response";
import { DEFAULT_TIMEOUT_MS, HttpTransport, TransportError } from "./transport";
import {
  ConnectionStatus,
  CpdlcPacket,
  IncomingMessage,
  InfoKind,
  InfoResult,
  NetworkConfig,
  PacketType,
  RawMessage,
  TelexMessage,
} from "./types";

/** Why a request failed */
export type DatalinkErrorKind = "network" | "timeout" | "server" | "protocol" | "config";

export class DatalinkError extends Error {
  constructor(
    public readonly kind: DatalinkErrorKind,
    message: string,
  ) {
    super(message);
    this.name = "DatalinkError";
  }

  /** The server refused because another station holds the callsign (an operational, not a technical, failure) */
  public get callsignInUse(): boolean {
    return this.kind === "server" && /callsign already in use/i.test(this.message);
  }
}

export interface HoppieClientOptions {
  network: NetworkConfig;
  callsign: string;
  transport: HttpTransport;
  /** Epoch milliseconds; injectable for tests */
  now?: () => number;
  timeoutMs?: number;
}

/** Addressee of messages that are for the server itself (inforeq, poll, ping): the field must be filled */
const SERVER = "SERVER";

/**
 * Client of the Hoppie protocol (also SayIntentions' compatible endpoint: only the NetworkConfig differs). Sends
 * requests, interprets responses and keeps the connection status. Polling schedule lives in {@link Poller}.
 */
export class HoppieClient {
  /** Incoming messages (from poll) */
  public readonly messages = new Emitter<IncomingMessage[]>();
  /** Connection status changes */
  public readonly statusChanged = new Emitter<ConnectionStatus>();

  private network: NetworkConfig;
  private callsign: string;
  private readonly transport: HttpTransport;
  private readonly now: () => number;
  private readonly timeoutMs: number;
  private idCounter = 0;
  private readonly state: ConnectionStatus = {
    lastPollSuccess: null,
    lastSuccess: null,
    lastError: null,
    consecutiveFailures: 0,
    polling: false,
  };

  constructor(options: HoppieClientOptions) {
    this.network = options.network;
    this.callsign = options.callsign;
    this.transport = options.transport;
    this.now = options.now ?? ((): number => Date.now());
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  public setNetwork(network: NetworkConfig): void {
    this.network = network;
  }

  public setCallsign(callsign: string): void {
    this.callsign = callsign;
  }

  public getCallsign(): string {
    return this.callsign;
  }

  public get status(): ConnectionStatus {
    return { ...this.state };
  }

  /** Marks the polling flag in the status (set by whoever runs the poller) */
  public setPolling(polling: boolean): void {
    if (this.state.polling === polling) return;
    this.state.polling = polling;
    this.statusChanged.emit(this.status);
  }

  /** Sends one request and returns the parsed "ok" response. Rejects with a {@link DatalinkError}. */
  public async send(type: PacketType, to: string, packet: string): Promise<Extract<ParsedResponse, { kind: "ok" }>> {
    if (this.network.baseUrl === "" || this.network.logon === "") {
      throw this.fail(new DatalinkError("config", "network is not configured (endpoint or logon missing)"));
    }
    if (this.callsign === "") {
      throw this.fail(new DatalinkError("config", "callsign is empty"));
    }
    let text: string;
    try {
      text = await this.transport.post(
        this.network.baseUrl,
        { logon: this.network.logon, from: this.callsign, to, type, packet },
        this.timeoutMs,
      );
    } catch (e) {
      const timeout = e instanceof TransportError && e.timeout;
      const message = e instanceof Error ? e.message : String(e);
      throw this.fail(new DatalinkError(timeout ? "timeout" : "network", message));
    }
    const response = parseResponse(text);
    if (response.kind === "error") throw this.fail(new DatalinkError("server", response.reason));
    if (response.kind === "invalid") {
      throw this.fail(new DatalinkError("protocol", `unexpected response: ${response.text.substring(0, 80)}`));
    }
    this.succeed(type === "poll");
    return response;
  }

  /** Link test: does not register the station as online */
  public async ping(): Promise<void> {
    await this.send("ping", SERVER, "");
  }

  public async sendTelex(to: string, text: string): Promise<void> {
    await this.send("telex", to, text);
  }

  public async sendProgress(to: string, text: string): Promise<void> {
    await this.send("progress", to, text);
  }

  public async sendCpdlc(to: string, packet: CpdlcPacket): Promise<void> {
    await this.send("cpdlc", to, encodeCpdlc(packet));
  }

  /** Requests METAR, TAF or an ATIS ("metar EDDF"); the result comes back in the same response. */
  public async requestInfo(kind: InfoKind, icao: string): Promise<InfoResult> {
    const code = icao.trim().toUpperCase();
    const response = await this.send("inforeq", SERVER, `${kind} ${code}`);
    // Live answers are "ok {acars info {text}}" (also seen as "ok {server info {text}}"). METAR, TAF and ATIS share this.
    const fromMessage = response.messages.length > 0 ? response.messages[0] : undefined;
    const text = fromMessage ? fromMessage.packet : response.groups.join("\n");
    return { kind, icao: code, text: text.trim(), time: this.now() };
  }

  /**
   * Polls for pending messages, notifies the subscribers when there are any and returns them. The server removes the
   * messages from its queue, so call this only from one place (the poller).
   */
  public async poll(): Promise<IncomingMessage[]> {
    const response = await this.send("poll", SERVER, "");
    const incoming = response.messages.map((raw) => this.interpret(raw));
    if (incoming.length > 0) this.messages.emit(incoming);
    return incoming;
  }

  /** Interprets a raw message of a poll response */
  public interpret(raw: RawMessage): IncomingMessage {
    const time = this.now();
    if (raw.type === "telex") {
      const message: TelexMessage = {
        id: this.nextId(),
        direction: "in",
        peer: raw.from,
        text: raw.packet,
        time,
      };
      if (raw.serverId !== undefined) message.serverId = raw.serverId;
      return { kind: "telex", message };
    }
    if (raw.type === "cpdlc") {
      const packet = decodeCpdlc(raw.packet);
      if (packet) return { kind: "cpdlc", from: raw.from, packet, raw, time };
      return { kind: "other", from: raw.from, type: raw.type, text: raw.packet, time };
    }
    const kind = raw.type === "progress" || raw.type === "position" ? raw.type : "other";
    return { kind, from: raw.from, type: raw.type, text: raw.packet, time };
  }

  /** Local unique id for messages */
  public nextId(): string {
    this.idCounter++;
    return `m${this.idCounter}`;
  }

  private succeed(isPoll: boolean): void {
    const t = this.now();
    this.state.lastSuccess = t;
    if (isPoll) this.state.lastPollSuccess = t;
    this.state.lastError = null;
    this.state.consecutiveFailures = 0;
    this.statusChanged.emit(this.status);
  }

  private fail(error: DatalinkError): DatalinkError {
    this.state.lastError = error.message;
    this.state.consecutiveFailures++;
    this.statusChanged.emit(this.status);
    return error;
  }
}
