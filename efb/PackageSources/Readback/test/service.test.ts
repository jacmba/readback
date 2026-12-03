import { describe, expect, it } from "vitest";
import { DatalinkService, LinkStatus } from "../src/app/DatalinkService";
import { ReadbackSettings } from "../src/app/settings";
import { TransportError } from "../src/datalink";
import { FakeTimer, FakeTransport } from "./helpers";

const SETTINGS: ReadbackSettings = { network: "hoppie", atcNetwork: "vatsim", hoppieLogon: "TESTCODE", sayIntentionsKey: "", callsign: "tst123" };

function setup(): { service: DatalinkService; transport: FakeTransport; timer: FakeTimer; states: LinkStatus[] } {
  const transport = new FakeTransport();
  const timer = new FakeTimer();
  const service = new DatalinkService({ transport, timer, random: () => 0.5, now: () => timer.now });
  const states: LinkStatus[] = [];
  service.status.subscribe((s) => states.push(s));
  return { service, transport, timer, states };
}

describe("DatalinkService", () => {
  it("does not poll before connect", async () => {
    const { transport, timer } = setup();
    await timer.advance(600000);
    expect(transport.requests).toHaveLength(0);
  });

  it("refuses incomplete settings without sending", async () => {
    const { service, transport } = setup();
    const status = await service.connect({ ...SETTINGS, hoppieLogon: "" });
    expect(status.state).toBe("offline");
    expect(status.error).toContain("Hoppie logon code");
    expect(transport.requests).toHaveLength(0);
  });

  it("connects with a first poll, then polls every 45-75 s", async () => {
    const { service, transport, timer, states } = setup();
    const status = await service.connect(SETTINGS);
    expect(states.map((s) => s.state)).toEqual(["connecting", "online"]);
    expect(status).toMatchObject({ state: "online", network: "Hoppie", callsign: "TST123", error: null });
    expect(transport.requests[0].fields).toMatchObject({ logon: "TESTCODE", from: "TST123", type: "poll" });
    expect(timer.delays).toEqual([60000]);
    await timer.advance(60000);
    expect(transport.requests).toHaveLength(2);
  });

  it("stays offline when the server refuses (wrong code, callsign in use)", async () => {
    const { service, transport, timer } = setup();
    transport.queue.push("error {callsign already in use}");
    const status = await service.connect(SETTINGS);
    expect(status.state).toBe("offline");
    expect(status.error).toContain("already in use");
    await timer.advance(600000);
    expect(transport.requests).toHaveLength(1);
  });

  it("keeps trying with backoff on network errors and recovers", async () => {
    const { service, transport, timer } = setup();
    transport.queue.push(new TransportError("network error"));
    const status = await service.connect(SETTINGS);
    expect(status.state).toBe("error");
    expect(status.error).toContain("No connection");
    expect(timer.count).toBe(1);
    await timer.advance(300000);
    expect(service.snapshot.state).toBe("online");
    expect(service.snapshot.error).toBeNull();
  });

  it("goes offline when the server refuses a later poll", async () => {
    const { service, transport, timer } = setup();
    await service.connect(SETTINGS);
    transport.queue.push("error {illegal logon code}");
    await timer.advance(75000);
    expect(service.snapshot.state).toBe("offline");
    expect(timer.count).toBe(0);
  });

  it("disconnect stops polling", async () => {
    const { service, transport, timer } = setup();
    await service.connect(SETTINGS);
    await service.disconnect();
    expect(service.snapshot.state).toBe("offline");
    await timer.advance(600000);
    expect(transport.requests).toHaveLength(1);
  });

  it("feeds CPDLC uplinks to the session and forwards every message", async () => {
    const { service, transport } = setup();
    const received: unknown[] = [];
    service.incoming.subscribe((m) => received.push(...m));
    transport.queue.push("ok {EDDF cpdlc {/data2/7//WU/CLIMB TO @FL350@}} {OPS telex {HELLO}}");
    await service.connect(SETTINGS);
    expect(received).toHaveLength(2);
    const messages = service.session.messages;
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({ direction: "uplink", station: "EDDF", min: 7, state: "open" });
  });

  it("logs off CPDLC on disconnect", async () => {
    const { service, transport } = setup();
    await service.connect(SETTINGS);
    await service.session.logon("EDDF");
    await service.disconnect();
    const last = transport.requests[transport.requests.length - 1].fields;
    expect(last).toMatchObject({ type: "cpdlc", to: "EDDF" });
    expect(last.packet).toContain("LOGOFF");
  });
});
