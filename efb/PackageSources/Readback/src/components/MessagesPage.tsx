import { TextBox } from "@efb/efb-api";
import {
  ComponentProps,
  DisplayComponent,
  FSComponent,
  MappedSubject,
  Subject,
  Subscribable,
  VNode,
} from "@microsoft/msfs-sdk";

import { DepartureClearanceRequest, InfoRequest, MAX_TELEX, normalizeTelex, uplinkStatus } from "../app/acars";
import { DatalinkService, LinkStatus, SendResult } from "../app/DatalinkService";
import { entryHeading, LogEntry } from "../app/MessageLog";
import { MountWhen } from "./MountWhen";
import { Pressable } from "./Pressable";
import { formatUtc } from "./SettingsPage";
import { upperCase } from "./upperCase";

interface MessagesPageProps extends ComponentProps {
  service: DatalinkService;
}

type Form = "none" | "telex" | "clearance" | "info";

const INFO_CHOICES: ReadonlyArray<{ id: InfoRequest; label: string }> = [
  { id: "metar", label: "METAR" },
  { id: "taf", label: "TAF" },
  { id: "atis", label: "ATIS" },
];

/**
 * Action row (New telex, Departure clearance, Weather / ATIS) with one form open at a time, then the ACARS log of the
 * flight, newest first, unread entries highlighted.
 */
export class MessagesPage extends DisplayComponent<MessagesPageProps> {
  private readonly status: Subject<LinkStatus>;
  private readonly online: Subscribable<boolean>;
  private readonly form = Subject.create<Form>("none");
  private readonly busy = Subject.create(false);
  private readonly error = Subject.create("");
  private readonly atisAvailable = Subject.create(true);
  private readonly listRef = FSComponent.createRef<HTMLDivElement>();
  /** Rendered log entries: destroyed before every re-render (their buttons hold listeners) */
  private logNodes: VNode[] = [];
  private readonly unsubscribers: Array<() => void> = [];

  private readonly telexTo = Subject.create("");
  private readonly telexText = Subject.create("");

  private readonly station = Subject.create("");
  private readonly aircraftType = Subject.create("");
  private readonly departure = Subject.create("");
  private readonly destination = Subject.create("");
  private readonly stand = Subject.create("");
  private readonly atis = Subject.create("");

  private readonly infoKind = Subject.create<InfoRequest>("metar");
  private readonly infoIcao = Subject.create("");

  constructor(props: MessagesPageProps) {
    super(props);
    this.status = Subject.create(props.service.snapshot);
    this.online = this.status.map((s) => s.state === "online" || s.state === "error");
    const onStatus = (s: LinkStatus): void => {
      this.status.set(s);
      const settings = props.service.connectedSettings;
      this.atisAvailable.set(settings === null || settings.atcNetwork !== "none");
    };
    onStatus(props.service.snapshot);
    this.unsubscribers.push(props.service.status.subscribe(onStatus));
    for (const model of [
      this.telexTo,
      this.telexText,
      this.station,
      this.aircraftType,
      this.departure,
      this.destination,
      this.stand,
      this.atis,
      this.infoIcao,
    ]) {
      upperCase(model);
    }
    // the station follows the departure airport until the pilot types another one
    let previousDeparture = "";
    this.departure.sub((departure) => {
      const icao = departure.trim().toUpperCase();
      if (this.station.get().trim().toUpperCase() === previousDeparture) this.station.set(icao);
      previousDeparture = icao;
    });
  }

  public onAfterRender(node: VNode): void {
    super.onAfterRender(node);
    const log = this.props.service.log;
    this.renderLog(log.entries);
    this.unsubscribers.push(
      log.changed.subscribe((entries) => this.renderLog(entries)),
      this.props.service.session.changed.subscribe(() => this.renderLog(log.entries)),
    );
  }

  public destroy(): void {
    this.unsubscribers.forEach((unsubscribe) => unsubscribe());
    super.destroy();
  }

  /** Response buttons of a CPDLC clearance, or the answer once given */
  private uplinkActions(id: string): VNode | null {
    const session = this.props.service.session;
    const message = session.messages.find((m) => m.id === id);
    if (message === undefined) return null;
    const status = uplinkStatus(message);
    const responses = session.availableResponses(id);
    return (
      <div class="rb-entry-actions">
        {status !== null ? <span class="rb-entry-status">{status}</span> : null}
        {responses.map((response) => (
          <Pressable
            class={response === "STANDBY" ? "rb-button rb-button-small" : "rb-button rb-button-primary rb-button-small"}
            onPress={(): void => {
              void this.submit(() => this.props.service.respondCpdlc(id, response), () => undefined, false);
            }}
          >
            {response}
          </Pressable>
        ))}
      </div>
    );
  }

  private renderLog(entries: ReadonlyArray<LogEntry>): void {
    const list = this.listRef.getOrDefault();
    if (list === null) return;
    this.logNodes.forEach((node) => FSComponent.shallowDestroy(node));
    this.logNodes = [];
    list.innerHTML = "";
    if (entries.length === 0) {
      FSComponent.render(<div class="rb-placeholder">No messages yet.</div>, list);
      return;
    }
    for (const entry of entries) {
      const cls = `rb-entry rb-entry-${entry.direction}${entry.read ? "" : " rb-entry-unread"}`;
      // a click on an unread entry marks it read (and takes it off the counter of the tab)
      const node: VNode = (
        <Pressable class={cls} onPress={(): void => void this.props.service.log.markRead(entry.id)}>
          <div class="rb-entry-head">
            <span class="rb-entry-time">{formatUtc(entry.time)}</span>
            <span class={`rb-entry-kind rb-kind-${entry.kind}`}>{entryHeading(entry)}</span>
          </div>
          <div class="rb-mono">{entry.text}</div>
          {entry.cpdlcId !== undefined ? this.uplinkActions(entry.cpdlcId) : null}
        </Pressable>
      );
      this.logNodes.push(node);
      FSComponent.render(node, list);
    }
  }

  private open(form: Form): void {
    this.error.set("");
    this.form.set(this.form.get() === form ? "none" : form);
  }

  private async submit(send: () => Promise<SendResult>, onSuccess: () => void, closeForm = true): Promise<void> {
    if (this.busy.get()) return;
    this.busy.set(true);
    this.error.set("");
    try {
      const result = await send();
      if (result.ok) {
        onSuccess();
        if (closeForm) this.form.set("none");
      } else {
        this.error.set(result.error);
      }
    } finally {
      this.busy.set(false);
    }
  }

  private sendTelex(): void {
    void this.submit(
      () => this.props.service.sendTelex(this.telexTo.get(), this.telexText.get()),
      () => this.telexText.set(""),
    );
  }

  private requestClearance(): void {
    const request: DepartureClearanceRequest = {
      station: this.station.get(),
      aircraftType: this.aircraftType.get(),
      departure: this.departure.get(),
      destination: this.destination.get(),
      stand: this.stand.get(),
      atis: this.atis.get(),
    };
    void this.submit(() => this.props.service.requestDepartureClearance(request), () => undefined);
  }

  private requestInfo(): void {
    void this.submit(() => this.props.service.requestInfo(this.infoKind.get(), this.infoIcao.get()), () => undefined);
  }

  private button(label: string, primary: boolean, enabled: Subscribable<boolean>, action: () => void): VNode {
    return (
      <Pressable
        class={enabled.map((e) => `rb-button${primary ? " rb-button-primary" : ""}${e ? "" : " rb-button-disabled"}`)}
        onPress={(): void => {
          if (enabled.get()) action();
        }}
      >
        {label}
      </Pressable>
    );
  }

  private action(form: Form, label: string): VNode {
    const cls = MappedSubject.create(
      ([active, online]) => `rb-button${active === form ? " rb-button-primary" : ""}${online ? "" : " rb-button-disabled"}`,
      this.form,
      this.online,
    );
    return (
      <Pressable
        class={cls}
        onPress={(): void => {
          if (this.online.get()) this.open(form);
        }}
      >
        {label}
      </Pressable>
    );
  }

  private field(label: string, model: Subject<string>, placeholder: string, extraClass: string = ""): VNode {
    return (
      <div class={`rb-field ${extraClass}`}>
        <div class="rb-label">{label}</div>
        <TextBox model={model} placeholder={placeholder} />
      </div>
    );
  }

  private infoChoice(id: InfoRequest, label: string): VNode {
    const cls = MappedSubject.create(
      ([kind, atis]) => {
        const disabled = id === "atis" && !atis;
        return `rb-choice${kind === id ? " rb-choice-active" : ""}${disabled ? " rb-locked" : ""}`;
      },
      this.infoKind,
      this.atisAvailable,
    );
    return (
      <Pressable
        class={cls}
        onPress={(): void => {
          if (id !== "atis" || this.atisAvailable.get()) this.infoKind.set(id);
        }}
      >
        {label}
      </Pressable>
    );
  }

  private panel(form: Form, content: () => VNode): VNode {
    const open = this.form.map((f) => f === form);
    return (
      <div class={open.map((on) => (on ? "rb-card" : "rb-hidden"))}>
        <MountWhen when={open} render={content} />
      </div>
    );
  }

  public render(): VNode {
    const canSend = MappedSubject.create(([online, busy]) => online && !busy, this.online, this.busy);
    const counter = this.telexText.map((t) => `${normalizeTelex(t).length}/${MAX_TELEX}`);
    const counterClass = this.telexText.map((t) =>
      normalizeTelex(t).length > MAX_TELEX ? "rb-counter rb-counter-over" : "rb-counter",
    );
    return (
      <div class="rb-messages">
        <div class={this.online.map((o) => (o ? "rb-hint rb-hidden" : "rb-hint rb-offline-hint"))}>
          Not connected: connect in Settings to send and receive messages.
        </div>
        <div class="rb-actions rb-action-row">
          {this.action("telex", "New telex")}
          {this.action("clearance", "Departure clearance")}
          {this.action("info", "Weather / ATIS")}
        </div>

        {this.panel("telex", () => (
          <div>
            {this.field("To", this.telexTo, "Callsign or station, e.g. EDDF")}
            <div class="rb-field">
              <div class="rb-label">Message</div>
              <TextBox model={this.telexText} placeholder="Free text" />
              <div class={counterClass}>{counter}</div>
            </div>
            <div class="rb-actions">{this.button("Send", true, canSend, () => this.sendTelex())}</div>
          </div>
        ))}

        {this.panel("clearance", () => (
          <div>
            <div class="rb-grid">
              {this.field("Departure", this.departure, "ICAO, e.g. EGKK")}
              {this.field("Destination", this.destination, "ICAO, e.g. LEPA")}
              {this.field("Aircraft type", this.aircraftType, "e.g. A320")}
              {this.field("Stand", this.stand, "e.g. 49")}
              {this.field("ATIS letter", this.atis, "e.g. Y")}
              {this.field("ATC station", this.station, "Usually the departure ICAO")}
            </div>
            <div class="rb-hint">
              The clearance comes back as a telex or as a CPDLC message, depending on the controller.
            </div>
            <div class="rb-actions">{this.button("Request", true, canSend, () => this.requestClearance())}</div>
          </div>
        ))}

        {this.panel("info", () => (
          <div>
            <div class="rb-field">
              <div class="rb-label">Report</div>
              <div class="rb-choices">{INFO_CHOICES.map((c) => this.infoChoice(c.id, c.label))}</div>
              <div class={this.atisAvailable.map((a) => (a ? "rb-hint rb-hidden" : "rb-hint"))}>
                ATIS needs the ATC network VATSIM or IVAO (see Settings).
              </div>
            </div>
            {this.field("Airport", this.infoIcao, "ICAO, e.g. EDDF")}
            <div class="rb-actions">{this.button("Request", true, canSend, () => this.requestInfo())}</div>
          </div>
        ))}

        <div class={this.error.map((e) => (e !== "" ? "rb-error rb-form-error" : "rb-error rb-hidden"))}>
          {this.error}
        </div>

        <div class="rb-log" ref={this.listRef} />
      </div>
    );
  }
}
