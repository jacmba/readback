import { LogKind } from "./MessageLog";

/** Parts of one message must arrive within this time after its first part */
export const MULTIPART_WINDOW_MS = 10 * 60 * 1000;

const MARKER_RE = /^\s*\((\d+)\/(\d+)\)\s*/;

/** A message text that starts with a part marker "(n/m)" */
export interface PartInfo {
  /** Part number, 1 <= part <= total */
  part: number;
  /** Number of parts, at least 2 */
  total: number;
  /** The text without the marker */
  body: string;
}

/** Reads the "(n/m)" marker of a displayed text (1 <= n <= m, m >= 2); null when the text is not a part */
export function parsePart(text: string): PartInfo | null {
  const m = MARKER_RE.exec(text);
  if (!m) return null;
  const part = parseInt(m[1], 10);
  const total = parseInt(m[2], 10);
  if (!(total >= 2 && part >= 1 && part <= total)) return null;
  return { part, total, body: text.slice(m[0].length) };
}

interface ReceivedPart {
  body: string;
  /** Arrival order inside the group */
  order: number;
  cpdlcId?: string;
  needsResponse: boolean;
}

/** What a group needs to know about a part that arrived */
export interface PartArrival {
  kind: LogKind;
  peer: string;
  time: number;
  info: PartInfo;
  cpdlcId?: string;
  needsResponse: boolean;
}

/** The parts received of one multi-part message, and the log entry that shows them */
export class PartGroup {
  public entryId: string;
  public readonly kind: LogKind;
  public readonly peer: string;
  public readonly total: number;
  public readonly firstTime: number;
  private readonly parts = new Map<number, ReceivedPart>();
  private arrivals = 0;

  constructor(entryId: string, first: PartArrival) {
    this.entryId = entryId;
    this.kind = first.kind;
    this.peer = first.peer.toUpperCase();
    this.total = first.info.total;
    this.firstTime = first.time;
  }

  /** True when the part belongs to this group: same peer, kind and size, in time, and its number is still missing */
  public accepts(arrival: PartArrival): boolean {
    return (
      this.kind === arrival.kind &&
      this.peer === arrival.peer.toUpperCase() &&
      this.total === arrival.info.total &&
      arrival.time - this.firstTime <= MULTIPART_WINDOW_MS &&
      !this.parts.has(arrival.info.part)
    );
  }

  public add(arrival: PartArrival): void {
    this.parts.set(arrival.info.part, {
      body: arrival.info.body,
      order: this.arrivals++,
      cpdlcId: arrival.cpdlcId,
      needsResponse: arrival.needsResponse,
    });
  }

  /** The received parts in order of their number, then a line naming the missing ones */
  public get text(): string {
    const lines: string[] = [];
    const missing: number[] = [];
    for (let n = 1; n <= this.total; n++) {
      const part = this.parts.get(n);
      if (part === undefined) missing.push(n);
      else lines.push(part.body);
    }
    if (missing.length > 0) {
      lines.push(`(PART${missing.length > 1 ? "S" : ""} ${missing.join(", ")} OF ${this.total} MISSING)`);
    }
    return lines.join("\n");
  }

  /** CPDLC uplink the entry answers: the latest part that needs a response, else the latest part */
  public get cpdlcId(): string | undefined {
    let latest: ReceivedPart | undefined;
    let latestNeeding: ReceivedPart | undefined;
    this.parts.forEach((part) => {
      if (part.cpdlcId === undefined) return;
      if (latest === undefined || part.order > latest.order) latest = part;
      if (part.needsResponse && (latestNeeding === undefined || part.order > latestNeeding.order)) latestNeeding = part;
    });
    const chosen = latestNeeding ?? latest;
    return chosen === undefined ? undefined : chosen.cpdlcId;
  }
}
