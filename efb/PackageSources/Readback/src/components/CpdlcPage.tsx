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

import { uplinkStatus } from "../app/acars";
import {
  buildCpdlcRequest,
  CPDLC_DIRECTIONS,
  CPDLC_GROUPS,
  CPDLC_REASONS,
  CPDLC_REQUESTS,
  CpdlcDirection,
  CpdlcReason,
  CpdlcRequestKind,
  downlinkStatus,
  REASON_KINDS,
} from "../app/cpdlcRequests";
import { DatalinkService, LinkStatus, SendResult } from "../app/DatalinkService";
import { CpdlcMessage, cpdlcDisplayText, SessionSnapshot } from "../datalink";
import { Pressable } from "./Pressable";
import { formatUtc } from "./SettingsPage";
import { upperCase } from "./upperCase";

interface CpdlcPageProps extends ComponentProps {
  service: DatalinkService;
}

/** Text of the logon card */
export function logonText(session: SessionSnapshot): string {
  switch (session.logon) {
    case "none":
      return "Not logged on to an ATC station.";
    case "requested":
      return `Logon requested to ${session.station ?? ""}: waiting for the answer.`;
    case "logged-on":
      return `Connected to ${session.currentAuthority ?? ""}${session.unitName !== null ? ` (${session.unitName})` : ""}`;
    case "rejected":
      return "The station rejected the logon.";
  }
}

/**
 * CPDLC page: logon card (station, LOGON / LOGOFF, current and next data authority), request builder while logged on,
 * then the CPDLC dialogue of the flight, newest first: uplinks with their response buttons (unread ones amber until
 * clicked or until the page is left), downlinks with their state.
 */
export class CpdlcPage extends DisplayComponent<CpdlcPageProps> {
  private readonly status: Subject<LinkStatus>;
  private readonly online: Subscribable<boolean>;
  private readonly session: Subject<SessionSnapshot>;
  private readonly busy = Subject.create(false);
  private readonly error = Subject.create("");
  private readonly station = Subject.create("");
  private readonly requestKind = Subject.create<CpdlcRequestKind>("level");
  private readonly reason = Subject.create<CpdlcReason>("none");
  private readonly direction = Subject.create<CpdlcDirection>("either");
  private readonly requestValue = Subject.create("");
  private readonly listRef = FSComponent.createRef<HTMLDivElement>();
  private listNodes: VNode[] = [];
  private readonly unsubscribers: Array<() => void> = [];

  constructor(props: CpdlcPageProps) {
    super(props);
    this.status = Subject.create(props.service.snapshot);
    this.online = this.status.map((s) => s.state === "online" || s.state === "error");
    this.session = Subject.create(props.service.session.snapshot);
    this.unsubscribers.push(props.service.status.subscribe((s) => this.status.set(s)));
    upperCase(this.station);
    upperCase(this.requestValue);
  }

  public onAfterRender(node: VNode): void {
    super.onAfterRender(node);
    const service = this.props.service;
    this.renderList();
    this.unsubscribers.push(
      service.session.changed.subscribe(() => {
        this.session.set(service.session.snapshot);
        this.renderList();
      }),
      service.cpdlcUnreadChanged.subscribe(() => this.renderList()),
    );
  }

  public destroy(): void {
    this.unsubscribers.forEach((unsubscribe) => unsubscribe());
    this.listNodes.forEach((node) => FSComponent.shallowDestroy(node));
    super.destroy();
  }

  private renderList(): void {
    const list = this.listRef.getOrDefault();
    if (list === null) return;
    this.listNodes.forEach((node) => FSComponent.shallowDestroy(node));
    this.listNodes = [];
    list.innerHTML = "";
    const messages = this.props.service.session.messages.reverse();
    if (messages.length === 0) {
      FSComponent.render(<div class="rb-placeholder">No CPDLC messages yet.</div>, list);
      return;
    }
    for (const message of messages) {
      const node = this.entry(message);
      this.listNodes.push(node);
      FSComponent.render(node, list);
    }
  }

  private entry(message: CpdlcMessage): VNode {
    const service = this.props.service;
    const uplink = message.direction === "uplink";
    const unread = uplink && service.isCpdlcUnread(message.id);
    const cls = `rb-entry rb-entry-${uplink ? "in" : "out"}${unread ? " rb-entry-unread" : ""}`;
    const heading = `${uplink ? "FROM" : "TO"} ${message.station} · CPDLC`;
    const status = uplink ? uplinkStatus(message) : downlinkStatus(message);
    const responses = uplink ? service.session.availableResponses(message.id) : [];
    return (
      <Pressable class={cls} onPress={(): void => service.markCpdlcRead(message.id)}>
        <div class="rb-entry-head">
          <span class="rb-entry-time">{formatUtc(message.time)}</span>
          <span class="rb-entry-kind rb-kind-cpdlc">{heading}</span>
        </div>
        <div class="rb-mono">{cpdlcDisplayText(message.text)}</div>
        {status !== null || responses.length > 0 ? (
          <div class="rb-entry-actions">
            {status !== null ? <span class="rb-entry-status">{status}</span> : null}
            {responses.map((response) => (
              <Pressable
                class={response === "STANDBY" ? "rb-button rb-button-small" : "rb-button rb-button-primary rb-button-small"}
                onPress={(): void => {
                  void this.submit(() => service.respondCpdlc(message.id, response));
                }}
              >
                {response}
              </Pressable>
            ))}
          </div>
        ) : null}
      </Pressable>
    );
  }

  private async submit(send: () => Promise<SendResult>, onSuccess: () => void = (): void => undefined): Promise<void> {
    if (this.busy.get()) return;
    this.busy.set(true);
    this.error.set("");
    try {
      const result = await send();
      if (result.ok) onSuccess();
      else this.error.set(result.error);
    } finally {
      this.busy.set(false);
    }
  }

  private button(label: string, primary: boolean, enabled: Subscribable<boolean>, action: () => void, hidden?: Subscribable<boolean>): VNode {
    const isHidden = hidden ?? Subject.create(false);
    return (
      <Pressable
        class={MappedSubject.create(
          ([e, h]) => `rb-button${primary ? " rb-button-primary" : ""}${e ? "" : " rb-button-disabled"}${h ? " rb-hidden" : ""}`,
          enabled,
          isHidden,
        )}
        onPress={(): void => {
          if (enabled.get()) action();
        }}
      >
        {label}
      </Pressable>
    );
  }

  public render(): VNode {
    const service = this.props.service;
    const canLogon = MappedSubject.create(
      ([online, busy, s]) => online && !busy && s.logon !== "logged-on" && s.logon !== "requested",
      this.online,
      this.busy,
      this.session,
    );
    const canLogoff = MappedSubject.create(
      ([online, busy, s]) => online && !busy && (s.logon === "logged-on" || s.logon === "requested"),
      this.online,
      this.busy,
      this.session,
    );
    const loggedOn = this.session.map((s) => s.logon === "logged-on");
    const canSend = MappedSubject.create(([online, busy, on]) => online && !busy && on, this.online, this.busy, loggedOn);
    const placeholder = this.requestKind.map((kind) => CPDLC_REQUESTS.find((r) => r.id === kind)?.placeholder ?? "");
    const needsValue = this.requestKind.map((kind) => (CPDLC_REQUESTS.find((r) => r.id === kind)?.placeholder ?? "") !== "");
    // exactly what Send will transmit; empty while the value is not valid
    const preview = MappedSubject.create(
      ([kind, value, reason, direction]) => {
        const request = buildCpdlcRequest(kind, value, reason, direction);
        return "error" in request ? "" : `Will send: ${request.text}`;
      },
      this.requestKind,
      this.requestValue,
      this.reason,
      this.direction,
    );
    return (
      <div class="rb-messages">
        <div class={this.online.map((o) => (o ? "rb-hint rb-hidden" : "rb-hint rb-offline-hint"))}>
          Not connected: connect in Settings to use CPDLC.
        </div>

        <div class="rb-card">
          <div class={this.session.map((s) => `rb-status-line rb-logon-${s.logon}`)}>{this.session.map(logonText)}</div>
          <div class={this.session.map((s) => (s.nextAuthority !== null ? "rb-hint" : "rb-hidden"))}>
            {this.session.map((s) => `Next data authority: ${s.nextAuthority ?? ""}`)}
          </div>
          <div class="rb-logon-row">
            <div class={loggedOn.map((on) => (on ? "rb-hidden" : "rb-field rb-logon-station"))}>
              <div class="rb-label">ATC station</div>
              <TextBox model={this.station} placeholder="e.g. EDDF or EDYY" />
            </div>
            <div class="rb-actions">
              {this.button("Logon", true, canLogon, () => void this.submit(() => service.cpdlcLogon(this.station.get())), loggedOn)}
              {this.button("Logoff", false, canLogoff, () => void this.submit(() => service.cpdlcLogoff()))}
            </div>
          </div>
        </div>

        <div class={loggedOn.map((on) => (on ? "rb-card" : "rb-hidden"))}>
          {CPDLC_GROUPS.map((g) => (
            <div>
              <div class="rb-label">{g.label}</div>
              <div class="rb-choices rb-choices-wrap">
                {CPDLC_REQUESTS.filter((r) => r.group === g.id).map((r) => (
                  <Pressable
                    class={this.requestKind.map((k) =>
                      `rb-choice${g.id === "emergency" ? " rb-choice-emergency" : ""}${k === r.id ? " rb-choice-active" : ""}`,
                    )}
                    onPress={(): void => this.requestKind.set(r.id)}
                  >
                    {r.label}
                  </Pressable>
                ))}
              </div>
            </div>
          ))}
          <div class={needsValue.map((n) => (n ? "rb-field" : "rb-hidden"))}>
            <TextBox model={this.requestValue} placeholder={placeholder} />
          </div>
          <div class={this.requestKind.map((k) => (k === "weatherDeviation" ? "rb-choices rb-reasons" : "rb-hidden"))}>
            {CPDLC_DIRECTIONS.map((d) => (
              <Pressable
                class={this.direction.map((v) => (v === d.id ? "rb-choice rb-choice-active" : "rb-choice"))}
                onPress={(): void => this.direction.set(d.id)}
              >
                {d.label}
              </Pressable>
            ))}
          </div>
          <div class={this.requestKind.map((k) => (REASON_KINDS.includes(k) ? "rb-choices rb-reasons" : "rb-hidden"))}>
            {CPDLC_REASONS.map((r) => (
              <Pressable
                class={this.reason.map((v) => (v === r.id ? "rb-choice rb-choice-active" : "rb-choice"))}
                onPress={(): void => this.reason.set(r.id)}
              >
                {r.label}
              </Pressable>
            ))}
          </div>
          <div class={preview.map((p) => (p !== "" ? "rb-hint rb-preview" : "rb-hidden"))}>{preview}</div>
          <div class="rb-actions">
            {this.button("Send", true, canSend, () =>
              void this.submit(
                () => service.cpdlcRequest(this.requestKind.get(), this.requestValue.get(), this.reason.get(), this.direction.get()),
                () => this.requestValue.set(""),
              ),
            )}
          </div>
        </div>

        <div class={this.error.map((e) => (e !== "" ? "rb-error rb-form-error" : "rb-error rb-hidden"))}>{this.error}</div>

        <div class="rb-log" ref={this.listRef} />
      </div>
    );
  }
}
