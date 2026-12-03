/** Timer functions, injectable so tests control time. */
export interface Timer {
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

/** Timer of the host (window / globalThis) */
export const systemTimer: Timer = {
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clearTimeout: (handle) => clearTimeout(handle as number),
};

export interface PollerOptions {
  /** One poll; a rejection counts as a failure */
  poll: () => Promise<unknown>;
  timer?: Timer;
  /** Random numbers in [0, 1) */
  random?: () => number;
  /** Lower bound of the normal interval (Hoppie: 45 s) */
  minMs?: number;
  /** Upper bound of the normal interval (Hoppie: 75 s) */
  maxMs?: number;
  /** Interval after expectReply (Hoppie: about 20 s for a short time) */
  fastMs?: number;
  /** How many fast polls expectReply grants */
  fastPolls?: number;
  /** Ceiling of the interval after failures */
  maxBackoffMs?: number;
  /** Called after each attempt with the error (null on success) */
  onResult?: (error: unknown | null) => void;
}

export const POLL_MIN_MS = 45000;
export const POLL_MAX_MS = 75000;
export const POLL_FAST_MS = 20000;

/**
 * Runs poll() at the randomized interval Hoppie asks for (45-75 s). After an error it waits longer (the normal random
 * interval doubled per consecutive failure, up to a ceiling) and never retries at once. Polls never overlap: the next
 * one is scheduled when the previous one has finished.
 */
export class Poller {
  private readonly pollFn: () => Promise<unknown>;
  private readonly timer: Timer;
  private readonly random: () => number;
  private readonly minMs: number;
  private readonly maxMs: number;
  private readonly fastMs: number;
  private readonly fastPolls: number;
  private readonly maxBackoffMs: number;
  private readonly onResult?: (error: unknown | null) => void;
  private handle: unknown = null;
  private running = false;
  private inFlight = false;
  private failures = 0;
  private fastLeft = 0;

  constructor(options: PollerOptions) {
    this.pollFn = options.poll;
    this.timer = options.timer ?? systemTimer;
    this.random = options.random ?? Math.random;
    this.minMs = Math.max(options.minMs ?? POLL_MIN_MS, 1000);
    this.maxMs = Math.max(options.maxMs ?? POLL_MAX_MS, this.minMs);
    this.fastMs = Math.max(options.fastMs ?? POLL_FAST_MS, 5000);
    this.fastPolls = options.fastPolls ?? 3;
    this.maxBackoffMs = options.maxBackoffMs ?? 300000;
    this.onResult = options.onResult;
  }

  public get isRunning(): boolean {
    return this.running;
  }

  public get consecutiveFailures(): number {
    return this.failures;
  }

  /**
   * Starts polling. With `immediate` (default) the first poll runs now (it also tells the network the station is
   * online); otherwise after one random interval. Call it only after the crew did something that shows they are
   * ready for messages (Hoppie's rule for aircraft clients).
   */
  public start(immediate: boolean = true): void {
    if (this.running) return;
    this.running = true;
    this.failures = 0;
    if (immediate) void this.run();
    else this.schedule();
  }

  public stop(): void {
    this.running = false;
    this.fastLeft = 0;
    this.clear();
  }

  /** The user sent a request and waits for the answer: the next few polls come every ~20 s instead of ~60 s. */
  public expectReply(): void {
    if (!this.running) return;
    this.fastLeft = this.fastPolls;
    if (!this.inFlight && this.failures === 0) {
      this.clear();
      this.schedule();
    }
  }

  /** Delay before the next poll */
  public nextDelay(): number {
    const normal = this.minMs + this.random() * (this.maxMs - this.minMs);
    if (this.failures > 0) {
      return Math.min(normal * Math.pow(2, Math.min(this.failures, 6)), this.maxBackoffMs);
    }
    if (this.fastLeft > 0) return this.fastMs;
    return normal;
  }

  private schedule(): void {
    if (!this.running) return;
    this.clear();
    this.handle = this.timer.setTimeout(() => {
      this.handle = null;
      void this.run();
    }, this.nextDelay());
  }

  private clear(): void {
    if (this.handle !== null) {
      this.timer.clearTimeout(this.handle);
      this.handle = null;
    }
  }

  private async run(): Promise<void> {
    if (!this.running || this.inFlight) return;
    this.inFlight = true;
    let error: unknown | null = null;
    try {
      await this.pollFn();
      this.failures = 0;
    } catch (e) {
      error = e;
      this.failures++;
    }
    this.inFlight = false;
    if (this.fastLeft > 0) this.fastLeft--;
    if (this.onResult) {
      try {
        this.onResult(error);
      } catch (e) {
        // ignore
      }
    }
    this.schedule();
  }
}
