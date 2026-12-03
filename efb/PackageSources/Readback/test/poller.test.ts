import { describe, expect, it } from "vitest";
import { Poller } from "../src/datalink/poller";
import { FakeTimer, flush } from "./helpers";

function setup(results: Array<"ok" | "fail"> = [], random = 0.5): { poller: Poller; timer: FakeTimer; calls: number[]; setRandom: (r: number) => void } {
  const timer = new FakeTimer();
  const calls: number[] = [];
  let r = random;
  const poller = new Poller({
    timer,
    random: () => r,
    poll: async () => {
      calls.push(timer.now);
      if (results.shift() === "fail") throw new Error("boom");
    },
  });
  return { poller, timer, calls, setRandom: (v) => (r = v) };
}

describe("Poller", () => {
  it("polls at once and then every 45-75 s", async () => {
    const { poller, timer, calls } = setup();
    poller.start();
    await flush();
    expect(calls).toEqual([0]);
    expect(timer.delays).toEqual([60000]); // random 0.5 -> middle of 45..75 s
    await timer.advance(60000);
    expect(calls).toEqual([0, 60000]);
  });

  it("keeps every delay inside the interval for any random value", () => {
    const { poller, setRandom } = setup();
    for (const r of [0, 0.25, 0.999999]) {
      setRandom(r);
      const d = poller.nextDelay();
      expect(d).toBeGreaterThanOrEqual(45000);
      expect(d).toBeLessThanOrEqual(75000);
    }
  });

  it("can start with a delay instead of an immediate poll", async () => {
    const { poller, timer, calls } = setup();
    poller.start(false);
    await timer.advance(44000);
    expect(calls).toEqual([]);
    await timer.advance(16000);
    expect(calls).toEqual([60000]);
  });

  it("stops and does not poll again", async () => {
    const { poller, timer, calls } = setup();
    poller.start();
    await flush();
    poller.stop();
    expect(timer.count).toBe(0);
    await timer.advance(200000);
    expect(calls).toEqual([0]);
    expect(poller.isRunning).toBe(false);
  });

  it("backs off after errors and never retries at once", async () => {
    const { poller, timer, calls } = setup(["fail", "fail", "ok"]);
    poller.start();
    await flush();
    expect(poller.consecutiveFailures).toBe(1);
    expect(timer.delays).toEqual([120000]); // 60 s x 2
    await timer.advance(119999);
    expect(calls).toEqual([0]);
    await timer.advance(1);
    expect(poller.consecutiveFailures).toBe(2);
    expect(timer.delays).toEqual([240000]); // x 4
    await timer.advance(240000);
    expect(poller.consecutiveFailures).toBe(0);
    expect(timer.delays).toEqual([60000]); // back to normal after a success
  });

  it("caps the backoff", async () => {
    const { poller, timer } = setup(Array(10).fill("fail"));
    poller.start();
    for (let i = 0; i < 8; i++) await timer.advance(300000);
    expect(Math.max(...timer.delays)).toBeLessThanOrEqual(300000);
  });

  it("polls faster for a few polls after expectReply", async () => {
    const { poller, timer, calls } = setup();
    poller.start();
    await flush();
    poller.expectReply();
    expect(timer.delays).toEqual([20000]);
    await timer.advance(20000);
    await timer.advance(20000);
    await timer.advance(20000);
    expect(calls).toEqual([0, 20000, 40000, 60000]);
    expect(timer.delays).toEqual([60000]); // fast polls used up
  });

  it("does not overlap polls", async () => {
    const timer = new FakeTimer();
    let active = 0;
    let max = 0;
    let release: () => void = () => undefined;
    const poller = new Poller({
      timer,
      random: () => 0,
      poll: () =>
        new Promise<void>((resolve) => {
          active++;
          max = Math.max(max, active);
          release = (): void => {
            active--;
            resolve();
          };
        }),
    });
    poller.start();
    await flush();
    await timer.advance(100000); // nothing is scheduled while the poll is in flight
    expect(max).toBe(1);
    expect(timer.count).toBe(0);
    release();
    await flush();
    expect(timer.count).toBe(1);
  });

  it("reports results to onResult", async () => {
    const timer = new FakeTimer();
    const results: unknown[] = [];
    const poller = new Poller({ timer, random: () => 0, poll: () => Promise.reject(new Error("x")), onResult: (e) => results.push(e) });
    poller.start();
    await flush();
    expect(results).toHaveLength(1);
    expect(results[0]).toBeInstanceOf(Error);
  });
});
