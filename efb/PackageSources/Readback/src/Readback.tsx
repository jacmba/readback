import {
  App,
  AppBootMode,
  AppInstallProps,
  AppSuspendMode,
  AppView,
  AppViewProps,
  Efb,
  EfbTemporaryNotification,
  NotificationManager,
  RequiredProps,
  TVNode,
} from "@efb/efb-api";
import { DataStore, FSComponent, Subject, VNode } from "@microsoft/msfs-sdk";

import { DatalinkService, LinkStatus } from "./app/DatalinkService";
import { LogEntry } from "./app/MessageLog";
import { KeyValueStore } from "./app/settings";
import { MessagesPage } from "./components/MessagesPage";
import { Pressable } from "./components/Pressable";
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

/** How long an incoming-message notification stays on screen */
const NOTIFICATION_MS = 8000;

/** Text of the EFB notification for an incoming entry, or null when it does not deserve one */
function notificationText(entry: LogEntry): string | null {
  if (entry.direction !== "in") return null;
  switch (entry.kind) {
    case "telex":
      return `Readback: telex from ${entry.peer}`;
    case "pdc":
      return `Readback: clearance message from ${entry.peer}`;
    case "cpdlc":
      return `Readback: CPDLC message from ${entry.peer}`;
    default:
      return null;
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
  private readonly unread: Subject<number>;
  private readonly messagesHost = FSComponent.createRef<HTMLDivElement>();
  private messagesView: VNode | null = null;
  private previousTab: Tab;

  constructor(props: ReadbackViewProps) {
    super(props);
    this.service = props.service;
    this.status = Subject.create<LinkStatus>(props.service.snapshot);
    this.activeTab = Subject.create<Tab>(props.service.connected ? "messages" : "settings");
    this.previousTab = this.activeTab.get();
    this.unread = Subject.create(props.service.log.unreadCount);
    props.service.status.subscribe((s) => this.status.set(s));
    props.service.log.changed.subscribe(() => this.unread.set(this.service.log.unreadCount));
  }

  public onAfterRender(node: VNode): void {
    super.onAfterRender(node);
    this.activeTab.sub((tab) => {
      if (tab === "messages") this.mountMessages();
      else this.unmountMessages();
      if (this.previousTab === "messages" && tab !== "messages") this.service.log.markAllRead();
      this.previousTab = tab;
    }, true);
  }

  public onPause(): void {
    super.onPause();
    if (this.activeTab.get() === "messages") this.service.log.markAllRead();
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
            <Pressable
              class={this.activeTab.map((active) => (active === tab.id ? "rb-tab rb-tab-active" : "rb-tab"))}
              onPress={(): void => this.activeTab.set(tab.id)}
            >
              <span>{tab.label}</span>
              {tab.id === "messages" ? (
                <span class={this.unread.map((n) => (n > 0 ? "rb-tab-count" : "rb-tab-count rb-hidden"))}>
                  {this.unread.map((n) => (n > 99 ? "99+" : `${n}`))}
                </span>
              ) : null}
            </Pressable>
          ))}
        </div>
        <div class="rb-content">
          {this.page("messages", <div class="rb-messages-host" ref={this.messagesHost} />)}
          {this.page("cpdlc", <div class="rb-placeholder">Log on to a station to exchange clearances and requests.</div>)}
          {this.page("settings", <SettingsPage service={this.service} store={simStore} />)}
        </div>
      </div>
    );
  }

  private page(id: Tab, content: VNode): VNode {
    return <div class={this.activeTab.map((active) => (active === id ? "rb-page" : "rb-page rb-hidden"))}>{content}</div>;
  }

  private mountMessages(): void {
    if (this.messagesView !== null) return;
    const host = this.messagesHost.getOrDefault();
    if (host === null) return;
    const view: VNode = <MessagesPage service={this.service} />;
    this.messagesView = view;
    FSComponent.render(view, host);
  }

  private unmountMessages(): void {
    if (this.messagesView === null) return;
    FSComponent.shallowDestroy(this.messagesView);
    const host = this.messagesHost.getOrDefault();
    if (host !== null) host.innerHTML = "";
    this.messagesView = null;
  }
}

class Readback extends App {
  /** One datalink for the whole flight: it outlives the view */
  private readonly service = new DatalinkService({ transport: new XhrTransport() });
  private notificationCounter = 0;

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

  public async install(props: AppInstallProps): Promise<void> {
    Efb.loadCss(`${BASE_URL}/Readback.css`);
    const fromProps = props.notificationManager;
    this.service.log.added.subscribe((entry) => this.notify(fromProps ?? this.notificationManager, entry));
  }

  /** Every aircraft */
  public get compatibleAircraftModels(): string[] | undefined {
    return undefined;
  }

  public render(): TVNode<ReadbackView> {
    return <ReadbackView bus={this.bus} service={this.service} />;
  }

  /** No sound exists in the EFB: an incoming message is announced by a notification */
  private notify(manager: NotificationManager, entry: LogEntry): void {
    const description = notificationText(entry);
    if (description === null) return;
    this.notificationCounter++;
    const notification: EfbTemporaryNotification = {
      uuid: `jacinsoft-readback-${Date.now()}-${this.notificationCounter}`,
      type: "temporary",
      createdAt: new Date(),
      delayMs: NOTIFICATION_MS,
      description,
      style: "info",
      hide: Subject.create(false),
    };
    manager.addNotification(notification);
  }
}

Efb.use(Readback);
