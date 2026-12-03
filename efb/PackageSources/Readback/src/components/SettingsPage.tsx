import { TextBox } from "@efb/efb-api";
import { ComponentProps, DisplayComponent, FSComponent, MappedSubject, Subject, Subscribable, VNode } from "@microsoft/msfs-sdk";

import { DatalinkService, LinkStatus } from "../app/DatalinkService";
import {
  ATC_NETWORKS,
  AtcNetwork,
  KeyValueStore,
  loadSettings,
  maskSecret,
  NetworkId,
  ReadbackSettings,
  saveSettings,
} from "../app/settings";
import { Pressable } from "./Pressable";
import { upperCase } from "./upperCase";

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

/** Text of the connection line */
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
 * Connection card first (status, Connect / Disconnect), then the settings: network, ATC network (Hoppie), logon code
 * / API key and callsign. The settings are saved in the sim's data store when the user connects; while connected they
 * are read-only and the secret is masked.
 */
export class SettingsPage extends DisplayComponent<SettingsPageProps> {
  private readonly network: Subject<NetworkId>;
  private readonly atcNetwork: Subject<AtcNetwork>;
  private readonly hoppieLogon: Subject<string>;
  private readonly sayIntentionsKey: Subject<string>;
  private readonly callsign: Subject<string>;
  private readonly status: Subject<LinkStatus>;
  private readonly busy = Subject.create(false);
  private readonly connected: Subscribable<boolean>;

  constructor(props: SettingsPageProps) {
    super(props);
    const s = loadSettings(props.store);
    this.network = Subject.create<NetworkId>(s.network);
    this.atcNetwork = Subject.create<AtcNetwork>(s.atcNetwork);
    this.hoppieLogon = Subject.create(s.hoppieLogon);
    this.sayIntentionsKey = Subject.create(s.sayIntentionsKey);
    this.callsign = Subject.create(s.callsign);
    upperCase(this.callsign);
    this.status = Subject.create(props.service.snapshot);
    this.connected = this.status.map((st) => st.state !== "offline");
    props.service.status.subscribe((status) => this.status.set(status));
  }

  private current(): ReadbackSettings {
    return {
      network: this.network.get(),
      atcNetwork: this.atcNetwork.get(),
      hoppieLogon: this.hoppieLogon.get(),
      sayIntentionsKey: this.sayIntentionsKey.get(),
      callsign: this.callsign.get(),
    };
  }

  private async connect(): Promise<void> {
    if (this.busy.get() || this.connected.get()) return;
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
    if (this.busy.get() || !this.connected.get()) return;
    this.busy.set(true);
    try {
      await this.props.service.disconnect();
    } finally {
      this.busy.set(false);
    }
  }

  /** A choice of a segmented selector; it cannot change while connected */
  private choice<T>(subject: Subject<T>, id: T, label: string): VNode {
    const cls = MappedSubject.create(
      ([value, connected]) => `rb-choice${value === id ? " rb-choice-active" : ""}${connected ? " rb-locked" : ""}`,
      subject,
      this.connected,
    );
    return (
      <Pressable
        class={cls}
        onPress={(): void => {
          if (!this.connected.get()) subject.set(id);
        }}
      >
        {label}
      </Pressable>
    );
  }

  /** Text box while editable; the value (masked for secrets) while connected */
  private field(model: Subject<string>, placeholder: string, secret: boolean): VNode {
    const shown = model.map((v) => (secret ? maskSecret(v) : v));
    return (
      <div>
        <div class={this.connected.map((c) => (c ? "rb-hidden" : ""))}>
          <TextBox model={model} placeholder={placeholder} />
        </div>
        <div class={this.connected.map((c) => (c ? "rb-value" : "rb-value rb-hidden"))}>{shown}</div>
      </div>
    );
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

  public render(): VNode {
    const canConnect = MappedSubject.create(([c, b]) => !c && !b, this.connected, this.busy);
    const canDisconnect = MappedSubject.create(([c, b]) => c && !b, this.connected, this.busy);
    const isHoppie = this.network.map((n) => n === "hoppie");
    return (
      <div class="rb-settings">
        <div class="rb-card">
          <div class={this.status.map((s) => `rb-status-line rb-status-${s.state}`)}>{this.status.map(describeStatus)}</div>
          <div class={this.status.map((s) => (s.error ? "rb-error" : "rb-error rb-hidden"))}>
            {this.status.map((s) => s.error ?? "")}
          </div>
          <div class="rb-actions">
            {this.button("Connect", true, canConnect, () => void this.connect())}
            {this.button("Disconnect", false, canDisconnect, () => void this.disconnect())}
          </div>
        </div>

        <div class="rb-field">
          <div class="rb-label">Datalink network</div>
          <div class="rb-choices">
            {this.choice(this.network, "hoppie", "Hoppie")}
            {this.choice(this.network, "sayintentions", "SayIntentions")}
          </div>
        </div>

        <div class={isHoppie.map((h) => (h ? "rb-field" : "rb-field rb-hidden"))}>
          <div class="rb-label">ATC network</div>
          <div class="rb-choices">{ATC_NETWORKS.map((n) => this.choice(this.atcNetwork, n.id, n.label))}</div>
          <div class="rb-hint">
            Hoppie only delivers messages between stations of the same network, and the network belongs to your Hoppie
            account: choose the same one in "My ACARS Account" at www.hoppie.nl/acars. Readback uses it for the ATIS
            requests.
          </div>
        </div>

        <div class={isHoppie.map((h) => (h ? "rb-field" : "rb-field rb-hidden"))}>
          <div class="rb-label">Hoppie logon code</div>
          {this.field(this.hoppieLogon, "Your personal logon code", true)}
          <div class="rb-hint">Free: register at www.hoppie.nl/acars</div>
        </div>

        <div class={isHoppie.map((h) => (h ? "rb-field rb-hidden" : "rb-field"))}>
          <div class="rb-label">SayIntentions API key</div>
          {this.field(this.sayIntentionsKey, "Your SayIntentions API key", true)}
          <div class="rb-hint">Shown in your SayIntentions.AI account. SayIntentions provides its own AI controllers.</div>
        </div>

        <div class="rb-field">
          <div class="rb-label">Callsign</div>
          {this.field(this.callsign, "e.g. IBE3456", false)}
        </div>
      </div>
    );
  }
}
