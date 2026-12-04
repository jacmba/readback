import { Emitter } from "../datalink";

/**
 * - telex: free text between stations
 * - info: METAR / TAF / ATIS request and answer
 * - pdc: departure clearance request and the station's answer (telex or CPDLC uplink)
 * - cpdlc: any other CPDLC uplink (shown here, with its response buttons, so that none is lost)
 * - system: other network messages (progress, position, unknown types)
 */
export type LogKind = "telex" | "info" | "pdc" | "cpdlc" | "system";

export interface LogEntry {
  id: string;
  kind: LogKind;
  direction: "in" | "out";
  /** Sender (in) or addressee (out) */
  peer: string;
  text: string;
  /** Epoch milliseconds */
  time: number;
  read: boolean;
  /** CPDLC uplink of the session this entry shows (a clearance that may need WILCO / UNABLE) */
  cpdlcId?: string;
}

export const MAX_LOG_ENTRIES = 200;

const KIND_LABEL: { [K in LogKind]: string } = { telex: "TELEX", info: "INFO", pdc: "CLEARANCE", cpdlc: "CPDLC", system: "SYSTEM" };

/** Heading of an entry: "FROM TST456 · TELEX", "TO EGKK · CLEARANCE" */
export function entryHeading(entry: LogEntry): string {
  return `${entry.direction === "in" ? "FROM" : "TO"} ${entry.peer} · ${KIND_LABEL[entry.kind]}`;
}

/** The ACARS traffic of the flight, newest first. Kept in memory only. */
export class MessageLog {
  /** The whole list after every change */
  public readonly changed = new Emitter<ReadonlyArray<LogEntry>>();
  /** Each new entry, and each entry updated with a new part of a multi-part message (see {@link update}) */
  public readonly added = new Emitter<LogEntry>();

  private list: LogEntry[] = [];
  private counter = 0;
  private readonly max: number;

  constructor(max: number = MAX_LOG_ENTRIES) {
    this.max = Math.max(1, max);
  }

  public get entries(): ReadonlyArray<LogEntry> {
    return this.list;
  }

  public get unreadCount(): number {
    return this.list.filter((e) => !e.read).length;
  }

  /** Adds an entry; outgoing entries are read already */
  public add(entry: Omit<LogEntry, "id" | "read">): LogEntry {
    this.counter++;
    const full: LogEntry = { ...entry, id: `l${this.counter}`, read: entry.direction === "out" };
    this.list = [full, ...this.list].slice(0, this.max);
    this.added.emit(full);
    this.changed.emit(this.list);
    return full;
  }

  /**
   * Replaces fields of an entry (a further part of a multi-part message arrived). The entry moves to the top like a new
   * one and an incoming entry becomes unread again. Returns the new entry, or null when it is unknown (dropped by the
   * limit, or cleared).
   */
  public update(id: string, changes: Partial<Pick<LogEntry, "text" | "time" | "cpdlcId">>): LogEntry | null {
    const old = this.list.find((e) => e.id === id);
    if (old === undefined) return null;
    const full: LogEntry = { ...old, ...changes, read: old.direction === "out" };
    this.list = [full, ...this.list.filter((e) => e.id !== id)];
    this.added.emit(full);
    this.changed.emit(this.list);
    return full;
  }

  /** Marks one entry read (the pilot clicked it). Returns false when it was read already or is unknown. */
  public markRead(id: string): boolean {
    const index = this.list.findIndex((e) => e.id === id);
    if (index < 0 || this.list[index].read) return false;
    this.list = this.list.map((e, i) => (i === index ? { ...e, read: true } : e));
    this.changed.emit(this.list);
    return true;
  }

  public markAllRead(): void {
    if (this.list.every((e) => e.read)) return;
    this.list = this.list.map((e) => (e.read ? e : { ...e, read: true }));
    this.changed.emit(this.list);
  }

  public clear(): void {
    this.list = [];
    this.changed.emit(this.list);
  }
}
