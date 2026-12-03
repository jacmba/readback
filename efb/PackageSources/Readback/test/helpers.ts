import { HttpTransport } from "../src/datalink/transport";
import { Timer } from "../src/datalink/poller";

/** Records requests and answers from a queue (a string is a response, an Error is thrown). */
export class FakeTransport implements HttpTransport {
  public readonly requests: Array<{ url: string; fields: Record<string, string>; timeoutMs: number }> = [];
  public readonly queue: Array<string | Error> = [];

  public post(url: string, fields: Record<string, string>, timeoutMs: number): Promise<string> {
    this.requests.push({ url, fields, timeoutMs });
    const next = this.queue.length > 0 ? this.queue.shift()! : "ok";
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
  }
}

interface Pending {
  at: number;
  callback: () => void;
}

/** Manual timer: time moves only with advance(). */
export class FakeTimer implements Timer {
  public now = 0;
  private nextHandle = 1;
  private readonly pending = new Map<number, Pending>();

  public setTimeout(callback: () => void, ms: number): unknown {
    const handle = this.nextHandle++;
    this.pending.set(handle, { at: this.now + ms, callback });
    return handle;
  }

  public clearTimeout(handle: unknown): void {
    this.pending.delete(handle as number);
  }

  /** Delays of the timers that are waiting */
  public get delays(): number[] {
    return Array.from(this.pending.values()).map((p) => p.at - this.now);
  }

  public get count(): number {
    return this.pending.size;
  }

  /** Runs the due timers while moving the time forward by ms; lets promises settle in between. */
  public async advance(ms: number): Promise<void> {
    const end = this.now + ms;
    for (;;) {
      await flush();
      let dueHandle = -1;
      let due: Pending | undefined;
      this.pending.forEach((p, h) => {
        if (p.at <= end && (due === undefined || p.at < due.at)) {
          due = p;
          dueHandle = h;
        }
      });
      if (due === undefined) break;
      this.pending.delete(dueHandle);
      this.now = Math.max(this.now, due.at);
      due.callback();
    }
    this.now = end;
    await flush();
  }
}

/** Lets pending promise callbacks run */
export async function flush(): Promise<void> {
  for (let i = 0; i < 10; i++) await Promise.resolve();
}
