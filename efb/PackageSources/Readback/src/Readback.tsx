import { App, AppBootMode, AppInstallProps, AppSuspendMode, AppView, AppViewProps, Efb, RequiredProps, TVNode } from "@efb/efb-api";
import { DataStore, FSComponent, Subject, VNode } from "@microsoft/msfs-sdk";

import { DatalinkService, LinkStatus } from "./app/DatalinkService";
import { KeyValueStore } from "./app/settings";
import { SettingsPage } from "./components/SettingsPage";
import { XhrTransport } from "./datalink";

import "./Readback.scss";

/** Folder of the app in the EFB, defined by build.js */
declare const BASE_URL: string;

type Tab = "messages" | "cpdlc" | "settings";

const TABS: ReadonlyArray<{ id: Tab; label: string }> = [
  { id: "messages", label: "Messages" },
  { id: "cpdlc", label: "CPDLC" },
  { id: "settings", label: "Settings" },
];

/** Settings persist in the sim's data store (kept across flights) */
const simStore: KeyValueStore = {
  get: (key) => {
    const value = DataStore.get<string>(key);
    return typeof value === "string" ? value : undefined;
  },
  set: (key, value) => DataStore.set(key, value),
};

/** Header badge: state and callsign */
function badgeText(status: LinkStatus): string {
  switch (status.state) {
    case "offline":
      return "OFFLINE";
    case "connecting":
      return "CONNECTING";
    case "online":
      return `ONLINE · ${status.callsign}`;
    case "error":
      return "NO LINK";
  }
}

interface ReadbackViewProps extends RequiredProps<AppViewProps, "bus"> {
  service: DatalinkService;
}

/** Header with the connection status, tab bar and one page per tab. */
class ReadbackView extends AppView<ReadbackViewProps> {
  private readonly service: DatalinkService;
  private readonly status: Subject<LinkStatus>;
  /** Settings first while not connected */
  private readonly activeTab: Subject<Tab>;

  constructor(props: ReadbackViewProps) {
    super(props);
    this.service = props.service;
    this.status = Subject.create<LinkStatus>(props.service.snapshot);
    this.activeTab = Subject.create<Tab>(props.service.connected ? "messages" : "settings");
    props.service.status.subscribe((s) => this.status.set(s));
  }

  public render(): VNode {
    return (
      <div class="rb-app">
        <div class="rb-header">
          <img class="rb-logo" src={`${BASE_URL}/Assets/readback-symbol.svg`} />
          <div class="rb-title">READBACK</div>
          <div class={this.status.map((s) => `rb-badge rb-badge-${s.state}`)}>{this.status.map(badgeText)}</div>
        </div>
        <div class="rb-tabs">
          {TABS.map((tab) => (
            <div
              class={this.activeTab.map((active) => (active === tab.id ? "rb-tab rb-tab-active" : "rb-tab"))}
              onClick={(): void => this.activeTab.set(tab.id)}
            >
              {tab.label}
            </div>
          ))}
        </div>
        <div class="rb-content">
          {this.page("messages", <div class="rb-placeholder">Telex, departure clearance, ATIS, METAR and TAF will appear here.</div>)}
          {this.page("cpdlc", <div class="rb-placeholder">Log on to a station to exchange clearances and requests.</div>)}
          {this.page("settings", <SettingsPage service={this.service} store={simStore} />)}
        </div>
      </div>
    );
  }

  private page(id: Tab, content: VNode): VNode {
    return <div class={this.activeTab.map((active) => (active === id ? "rb-page" : "rb-page rb-hidden"))}>{content}</div>;
  }
}

class Readback extends App {
  /** One datalink for the whole flight: it outlives the view */
  private readonly service = new DatalinkService({ transport: new XhrTransport() });

  public get name(): string {
    return "Readback";
  }

  public get icon(): string {
    return `${BASE_URL}/Assets/app-icon.svg`;
  }

  /** Created at boot so that polling and notifications work before the user opens the app */
  public BootMode = AppBootMode.HOT;

  /** Kept alive in the background when the user switches to another app */
  public SuspendMode = AppSuspendMode.SLEEP;

  public async install(_props: AppInstallProps): Promise<void> {
    Efb.loadCss(`${BASE_URL}/Readback.css`);
  }

  /** Every aircraft */
  public get compatibleAircraftModels(): string[] | undefined {
    return undefined;
  }

  public render(): TVNode<ReadbackView> {
    return <ReadbackView bus={this.bus} service={this.service} />;
  }
}

Efb.use(Readback);
