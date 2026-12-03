import { TextBox, TTButton } from "@efb/efb-api";
import { ComponentProps, DisplayComponent, FSComponent, MappedSubject, Subject, VNode } from "@microsoft/msfs-sdk";

import { DatalinkService, LinkStatus } from "../app/DatalinkService";
import { KeyValueStore, loadSettings, NetworkId, ReadbackSettings, saveSettings } from "../app/settings";

interface SettingsPageProps extends ComponentProps {
  service: DatalinkService;
  store: KeyValueStore;
}

/** UTC time as "12:03:41Z" */
export function formatUtc(epochMs: number): string {
  const d = new Date(epochMs);
  const pad = (n: number): string => (n < 10 ? `0${n}` : `${n}`);
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}Z`;
}

/** Text of the connection line under the buttons */
export function describeStatus(status: LinkStatus): string {
  switch (status.state) {
    case "offline":
      return "Not connected.";
    case "connecting":
      return `Connecting to ${status.network} as ${status.callsign}…`;
    case "online":
      return `Connected to ${status.network} as ${status.callsign}.` +
        (status.lastPoll !== null ? ` Last check ${formatUtc(status.lastPoll)}.` : "");
    case "error":
      return `Connection problem with ${status.network}.` +
        (status.lastPoll !== null ? ` Last good check ${formatUtc(status.lastPoll)}.` : "");
  }
}

/**
 * Network, logon code / API key and callsign; Connect / Disconnect and the connection status. The settings are saved
 * in the sim's data store when the user connects.
 */
export class SettingsPage extends DisplayComponent<SettingsPageProps> {
  private readonly network: Subject<NetworkId>;
  private readonly hoppieLogon: Subject<string>;
  private readonly sayIntentionsKey: Subject<string>;
  private readonly callsign: Subject<string>;
  private readonly status: Subject<LinkStatus>;
  private readonly busy = Subject.create(false);

  constructor(props: SettingsPageProps) {
    super(props);
    const s = loadSettings(props.store);
    this.network = Subject.create<NetworkId>(s.network);
    this.hoppieLogon = Subject.create(s.hoppieLogon);
    this.sayIntentionsKey = Subject.create(s.sayIntentionsKey);
    this.callsign = Subject.create(s.callsign);
    this.status = Subject.create(props.service.snapshot);
    props.service.status.subscribe((status) => this.status.set(status));
  }

  private current(): ReadbackSettings {
    return {
      network: this.network.get(),
      hoppieLogon: this.hoppieLogon.get(),
      sayIntentionsKey: this.sayIntentionsKey.get(),
      callsign: this.callsign.get(),
    };
  }

  private async connect(): Promise<void> {
    if (this.busy.get()) return;
    this.busy.set(true);
    try {
      const settings = this.current();
      saveSettings(this.props.store, settings);
      const status = await this.props.service.connect(settings);
      if (status.callsign !== null) this.callsign.set(status.callsign);
    } finally {
      this.busy.set(false);
    }
  }

  private async disconnect(): Promise<void> {
    if (this.busy.get()) return;
    this.busy.set(true);
    try {
      await this.props.service.disconnect();
    } finally {
      this.busy.set(false);
    }
  }

  private networkButton(id: NetworkId, label: string): VNode {
    return (
      <div
        class={this.network.map((n) => (n === id ? "rb-choice rb-choice-active" : "rb-choice"))}
        onClick={(): void => {
          if (!this.props.service.connected) this.network.set(id);
        }}
      >
        {label}
      </div>
    );
  }

  public render(): VNode {
    const connected = this.status.map((s) => s.state !== "offline");
    const connectDisabled = MappedSubject.create(([c, b]) => c || b, connected, this.busy);
    const disconnectDisabled = MappedSubject.create(([c, b]) => !c || b, connected, this.busy);
    return (
      <div class="rb-settings">
        <div class="rb-field">
          <div class="rb-label">Network</div>
          <div class="rb-choices">
            {this.networkButton("hoppie", "Hoppie")}
            {this.networkButton("sayintentions", "SayIntentions")}
          </div>
        </div>

        <div class={this.network.map((n) => (n === "hoppie" ? "rb-field" : "rb-field rb-hidden"))}>
          <div class="rb-label">Hoppie logon code</div>
          <TextBox model={this.hoppieLogon} placeholder="Your personal logon code" disabled={connected} />
          <div class="rb-hint">Free: register at www.hoppie.nl/acars</div>
        </div>

        <div class={this.network.map((n) => (n === "sayintentions" ? "rb-field" : "rb-field rb-hidden"))}>
          <div class="rb-label">SayIntentions API key</div>
          <TextBox model={this.sayIntentionsKey} placeholder="Your SayIntentions API key" disabled={connected} />
          <div class="rb-hint">Shown in your SayIntentions.AI account.</div>
        </div>

        <div class="rb-field">
          <div class="rb-label">Callsign</div>
          <TextBox model={this.callsign} placeholder="e.g. IBE3456" disabled={connected} />
        </div>

        <div class="rb-actions">
          <TTButton key="Connect" type="primary" callback={(): void => void this.connect()} disabled={connectDisabled} />
          <TTButton key="Disconnect" type="secondary" callback={(): void => void this.disconnect()} disabled={disconnectDisabled} />
        </div>

        <div class={this.status.map((s) => `rb-status-line rb-status-${s.state}`)}>{this.status.map(describeStatus)}</div>
        <div class={this.status.map((s) => (s.error ? "rb-error" : "rb-error rb-hidden"))}>
          {this.status.map((s) => s.error ?? "")}
        </div>
      </div>
    );
  }
}
