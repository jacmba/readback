import { App, AppBootMode, AppInstallProps, AppSuspendMode, AppView, AppViewProps, Efb, RequiredProps, TVNode } from "@efb/efb-api";
import { FSComponent, Subject, VNode } from "@microsoft/msfs-sdk";

import "./Readback.scss";

/** Folder of the app in the EFB, defined by build.js */
declare const BASE_URL: string;

type Tab = "messages" | "cpdlc" | "settings";

const TABS: ReadonlyArray<{ id: Tab; label: string }> = [
  { id: "messages", label: "Messages" },
  { id: "cpdlc", label: "CPDLC" },
  { id: "settings", label: "Settings" },
];

/**
 * Shell of the app: header with the connection status, tab bar and one page per tab. The pages are placeholders
 * until the protocol client (milestone 2) exists.
 */
class ReadbackView extends AppView<RequiredProps<AppViewProps, "bus">> {
  private readonly activeTab = Subject.create<Tab>("messages");
  private readonly status = Subject.create("OFFLINE");

  public render(): VNode {
    return (
      <div class="rb-app">
        <div class="rb-header">
          <img class="rb-logo" src={`${BASE_URL}/Assets/readback-symbol.svg`} />
          <div class="rb-title">READBACK</div>
          <div class="rb-status">{this.status}</div>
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
          {this.page("messages", "ACARS messages", "Telex, departure clearance, ATIS, METAR and TAF will appear here.")}
          {this.page("cpdlc", "CPDLC", "Log on to a station to exchange clearances and requests.")}
          {this.page("settings", "Settings", "Network (Hoppie or SayIntentions), logon code and callsign.")}
        </div>
      </div>
    );
  }

  private page(id: Tab, title: string, text: string): VNode {
    return (
      <div class={this.activeTab.map((active) => (active === id ? "rb-page" : "rb-page rb-hidden"))}>
        <div class="rb-page-title">{title}</div>
        <div class="rb-placeholder">{text}</div>
      </div>
    );
  }
}

class Readback extends App {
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
    return <ReadbackView bus={this.bus} />;
  }
}

Efb.use(Readback);
