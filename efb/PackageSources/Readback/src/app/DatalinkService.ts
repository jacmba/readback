import {
  CpdlcSession,
  DatalinkError,
  Emitter,
  HoppieClient,
  HttpTransport,
  IncomingMessage,
  Poller,
  Timer,
} from "../datalink";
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

  public readonly client: HoppieClient;
  public readonly session: CpdlcSession;
  private readonly poller: Poller;
  private current: LinkStatus = { state: "offline", network: null, callsign: null, lastPoll: null, error: null };
  /** Bumped on every connect/disconnect, so that a late answer of an old attempt is ignored */
  private generation = 0;

  constructor(options: DatalinkServiceOptions) {
    const now = options.now ?? ((): number => Date.now());
    this.client = new HoppieClient({
      network: { id: "none", name: "", baseUrl: "", logon: "" },
      callsign: "",
      transport: options.transport,
      now,
    });
    this.session = new CpdlcSession({
      send: async (to, packet): Promise<void> => {
        await this.client.sendCpdlc(to, packet);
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
      if (message.kind === "cpdlc") this.session.handleUplink(message.from, message.packet);
    }
    this.incoming.emit(messages);
  }

  private update(change: Partial<LinkStatus>): void {
    this.current = { ...this.current, ...change };
    this.status.emit(this.snapshot);
  }
}

/** A short explanation of a failed request for the user */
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
