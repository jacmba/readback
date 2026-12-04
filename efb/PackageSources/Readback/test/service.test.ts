import { describe, expect, it } from "vitest";
import { DatalinkService, LinkStatus, MIN_SEND_GAP_MS, PDC_REPLY_WINDOW_MS } from "../src/app/DatalinkService";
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
    const { service, transport, timer } = setup();
    await service.connect(SETTINGS);
    await service.session.logon("EDDF");
    const done = service.disconnect();
    await timer.advance(MIN_SEND_GAP_MS);
    await done;
    const last = transport.requests[transport.requests.length - 1].fields;
    expect(last).toMatchObject({ type: "cpdlc", to: "EDDF" });
    expect(last.packet).toContain("LOGOFF");
  });
});

const PDC = { station: "egkk", aircraftType: "A320", departure: "EGKK", destination: "LEPA", stand: "49", atis: "Y" };

describe("DatalinkService ACARS", () => {
  it("refuses to send while offline, without a request", async () => {
    const { service, transport } = setup();
    expect(await service.sendTelex("TST456", "HELLO")).toEqual({ ok: false, error: "Connect first (see Settings)." });
    expect((await service.requestInfo("metar", "EDDF")).ok).toBe(false);
    expect((await service.requestDepartureClearance(PDC)).ok).toBe(false);
    expect(transport.requests).toHaveLength(0);
  });

  it("sends a telex, logs it and polls sooner for the answer", async () => {
    const { service, transport, timer } = setup();
    await service.connect(SETTINGS);
    const result = await service.sendTelex("tst456", "  hello   there ");
    expect(result).toEqual({ ok: true });
    expect(transport.requests[1].fields).toMatchObject({ from: "TST123", to: "TST456", type: "telex", packet: "HELLO THERE" });
    expect(service.log.entries[0]).toMatchObject({ kind: "telex", direction: "out", peer: "TST456", text: "HELLO THERE" });
    expect(timer.delays).toEqual([20000]);
  });

  it("refuses an invalid telex without sending", async () => {
    const { service, transport } = setup();
    await service.connect(SETTINGS);
    const result = await service.sendTelex("TST456", "");
    expect(result.ok).toBe(false);
    expect(transport.requests).toHaveLength(1);
  });

  it("keeps 2 s between sends", async () => {
    const { service, transport, timer } = setup();
    await service.connect(SETTINGS);
    await service.sendTelex("TST456", "ONE");
    const second = service.sendTelex("TST456", "TWO");
    await timer.advance(MIN_SEND_GAP_MS - 1);
    expect(transport.requests).toHaveLength(2);
    await timer.advance(1);
    expect(await second).toEqual({ ok: true });
    expect(transport.requests).toHaveLength(3);
  });

  it("refuses a second form send while one is under way", async () => {
    const { service, timer } = setup();
    await service.connect(SETTINGS);
    await service.sendTelex("TST456", "ONE");
    const second = service.sendTelex("TST456", "TWO");
    expect(await service.sendTelex("TST456", "THREE")).toEqual({ ok: false, error: "Another message is being sent." });
    await timer.advance(MIN_SEND_GAP_MS);
    expect((await second).ok).toBe(true);
  });

  it("turns a server refusal into a text", async () => {
    const { service, transport } = setup();
    await service.connect(SETTINGS);
    transport.queue.push("error {unknown station}");
    const result = await service.sendTelex("TST456", "HELLO");
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error).toContain("unknown station");
    expect(service.log.entries).toHaveLength(0);
  });

  it("logs incoming telexes as unread and other types as system", async () => {
    const { service, transport } = setup();
    transport.queue.push("ok {TST456 telex {HELLO}} {OPS progress {OUT 1200}}");
    await service.connect(SETTINGS);
    expect(service.log.entries.map((e) => [e.kind, e.peer, e.read])).toEqual([
      ["system", "OPS", false],
      ["telex", "TST456", false],
    ]);
    expect(service.log.unreadCount).toBe(2);
  });

  describe("info requests", () => {
    it("requests a METAR and logs request and answer", async () => {
      const { service, transport } = setup();
      await service.connect(SETTINGS);
      transport.queue.push("ok {EDDF 031320Z 25010KT CAVOK 08/02 Q1015}");
      expect(await service.requestInfo("metar", "eddf")).toEqual({ ok: true });
      expect(transport.requests[1].fields).toMatchObject({ to: "SERVER", type: "inforeq", packet: "metar EDDF" });
      expect(service.log.entries.map((e) => [e.kind, e.direction, e.text])).toEqual([
        ["info", "in", "EDDF 031320Z 25010KT CAVOK 08/02 Q1015"],
        ["info", "out", "METAR EDDF"],
      ]);
    });

    it("asks for the ATIS of the ATC network", async () => {
      const { service, transport } = setup();
      await service.connect({ ...SETTINGS, atcNetwork: "ivao" });
      await service.requestInfo("atis", "LEMD");
      expect(transport.requests[1].fields.packet).toBe("ivaoatis LEMD");
    });

    it("takes the first ATIS when the airport has several (TWR, GND)", async () => {
      const { service, transport, timer } = setup();
      await service.connect({ ...SETTINGS, atcNetwork: "ivao" });
      // live answer, 2026-12-03
      transport.queue.push("ok {acars info {IVAOATIS EDDN\nAVAILABLE ATIS FOR EDDN\nEDDN-TWR\nEDDN-GND}}");
      transport.queue.push("ok {acars info {EDDN ATIS INFO B 1350Z RWY 28 IN USE}}");
      const pending = service.requestInfo("atis", "EDDN");
      await timer.advance(MIN_SEND_GAP_MS * 2);
      expect(await pending).toEqual({ ok: true });
      expect(transport.requests.slice(1).map((r) => r.fields.packet)).toEqual(["ivaoatis EDDN", "ivaoatis EDDN-TWR"]);
      expect(service.log.entries.map((e) => [e.direction, e.text])).toEqual([
        ["in", "EDDN ATIS INFO B 1350Z RWY 28 IN USE"],
        ["out", "ATIS EDDN"],
      ]);
    });

    it("shows the list when the chosen ATIS gives nothing", async () => {
      const { service, transport, timer } = setup();
      await service.connect({ ...SETTINGS, atcNetwork: "ivao" });
      transport.queue.push("ok {acars info {IVAOATIS EDDN\nAVAILABLE ATIS FOR EDDN\nEDDN-TWR\nEDDN-GND}}");
      transport.queue.push("ok");
      const pending = service.requestInfo("atis", "EDDN");
      await timer.advance(MIN_SEND_GAP_MS * 2);
      await pending;
      expect(service.log.entries[0].text).toContain("AVAILABLE ATIS FOR EDDN");
    });

    it("refuses the ATIS without an ATC network", async () => {
      const { service, transport } = setup();
      await service.connect({ ...SETTINGS, atcNetwork: "none" });
      const result = await service.requestInfo("atis", "LEMD");
      expect(!result.ok && result.error).toContain("VATSIM or IVAO");
      expect(transport.requests).toHaveLength(1);
    });

    it("says so when there is no report", async () => {
      const { service, transport } = setup();
      await service.connect(SETTINGS);
      transport.queue.push("ok");
      await service.requestInfo("taf", "LEMD");
      expect(service.log.entries[0].text).toBe("NO TAF AVAILABLE FOR LEMD");
    });
  });

  describe("departure clearance", () => {
    it("sends the predep clearance telex to the station", async () => {
      const { service, transport } = setup();
      await service.connect(SETTINGS);
      expect(await service.requestDepartureClearance(PDC)).toEqual({ ok: true });
      expect(transport.requests[1].fields).toMatchObject({
        to: "EGKK",
        type: "telex",
        packet: "REQUEST PREDEP CLEARANCE TST123 A320 TO LEPA AT EGKK STAND 49 ATIS Y",
      });
      expect(service.log.entries[0]).toMatchObject({ kind: "pdc", direction: "out", peer: "EGKK" });
    });

    it("logs the station's telex and CPDLC answers as clearance", async () => {
      const { service, transport, timer } = setup();
      await service.connect(SETTINGS);
      await service.requestDepartureClearance(PDC);
      transport.queue.push(
        "ok {EGKK telex {RCD RECEIVED STANDBY}} {EGKK cpdlc {/data2/1//R/@TST123@ CLRD TO @LEPA@ OFF @26L@}} " +
          "{TST456 telex {HELLO}}",
      );
      await timer.advance(20000);
      expect(service.log.entries.slice(0, 3).map((e) => [e.kind, e.text])).toEqual([
        ["telex", "HELLO"],
        ["pdc", "TST123 CLRD TO LEPA OFF 26L"],
        ["pdc", "RCD RECEIVED STANDBY"],
      ]);
    });

    it("answers a CPDLC clearance with WILCO", async () => {
      const { service, transport, timer } = setup();
      await service.connect(SETTINGS);
      await service.requestDepartureClearance(PDC);
      transport.queue.push("ok {EGKK cpdlc {/data2/1//WU/CLEARED TO @ZZZZ@ VIA @SID1A@ SQUAWK @1234@}}");
      await timer.advance(20000);
      const entry = service.log.entries[0];
      expect(entry).toMatchObject({ kind: "pdc", text: "CLEARED TO ZZZZ VIA SID1A SQUAWK 1234" });
      const id = entry.cpdlcId!;
      expect(service.session.availableResponses(id)).toEqual(["WILCO", "UNABLE", "STANDBY"]);
      expect((await service.respondCpdlc(id, "ROGER")).ok).toBe(false);
      const answer = service.respondCpdlc(id, "WILCO");
      await timer.advance(MIN_SEND_GAP_MS);
      expect(await answer).toEqual({ ok: true });
      const last = transport.requests[transport.requests.length - 1].fields;
      expect(last).toMatchObject({ to: "EGKK", type: "cpdlc" });
      expect(last.packet).toMatch(/^\/data2\/\d+\/1\/N\/WILCO$/);
      expect(service.session.availableResponses(id)).toEqual([]);
    });

    it("logs an info answer delivered by poll", async () => {
      const { service, transport } = setup();
      transport.queue.push("ok {server info {GCLP 031530Z 08005KT 9999 FEW030 23/16 Q1024}}");
      await service.connect(SETTINGS);
      expect(service.log.entries[0]).toMatchObject({ kind: "info", direction: "in", text: "GCLP 031530Z 08005KT 9999 FEW030 23/16 Q1024" });
    });

    it("stops matching the station's messages after the reply window", async () => {
      const { service, transport, timer } = setup();
      await service.connect(SETTINGS);
      await service.requestDepartureClearance(PDC);
      await timer.advance(PDC_REPLY_WINDOW_MS);
      transport.queue.push("ok {EGKK telex {LATE}}");
      await timer.advance(75000);
      expect(service.log.entries[0]).toMatchObject({ kind: "telex", text: "LATE" });
    });

    it("logs a CPDLC uplink that answers no request, with its response buttons", async () => {
      const { service, transport, timer } = setup();
      await service.connect(SETTINGS);
      await service.requestDepartureClearance(PDC);
      await timer.advance(PDC_REPLY_WINDOW_MS);
      // re-sent clearance after the reply window (seen live 2026-12-03)
      transport.queue.push("ok {EGKK cpdlc {/data2/2//WU/CLEARED TO ZZZZ VIA SID1A CLIMB TO 5000 SQUAWK 1234}}");
      await timer.advance(75000);
      const entry = service.log.entries[0];
      expect(entry).toMatchObject({ kind: "cpdlc", direction: "in", peer: "EGKK", text: "CLEARED TO ZZZZ VIA SID1A CLIMB TO 5000 SQUAWK 1234" });
      expect(service.session.availableResponses(entry.cpdlcId!)).toEqual(["WILCO", "UNABLE", "STANDBY"]);
    });
  });
});

describe("DatalinkService CPDLC", () => {
  async function loggedOn(): Promise<ReturnType<typeof setup>> {
    const context = setup();
    const { service, transport, timer } = context;
    await service.connect(SETTINGS);
    expect(await service.cpdlcLogon("eddf")).toEqual({ ok: true });
    const logon = transport.requests[transport.requests.length - 1].fields;
    expect(logon).toMatchObject({ type: "cpdlc", to: "EDDF", packet: "/data2/1//Y/REQUEST LOGON" });
    // as seen live on Hoppie: the answer to MIN 1, then the name of the unit
    transport.queue.push("ok {EDDF cpdlc {/data2/3/1/NE/LOGON ACCEPTED}} {EDDF cpdlc {/data2/4//NE/CURRENT ATC UNIT@_@EDDF@_@LANGEN RADAR}}");
    await timer.advance(20000);
    expect(service.session.snapshot).toMatchObject({ logon: "logged-on", currentAuthority: "EDDF", unitName: "LANGEN RADAR" });
    return context;
  }

  it("refuses a wrong station and a logon while offline", async () => {
    const { service, transport } = setup();
    expect((await service.cpdlcLogon("E D")).ok).toBe(false);
    expect(await service.cpdlcLogon("EDDF")).toEqual({ ok: false, error: "Connect first (see Settings)." });
    expect(transport.requests).toHaveLength(0);
  });

  it("logs on, and shows the station's uplinks on the CPDLC page, not in Messages", async () => {
    const { service, transport, timer } = await loggedOn();
    const alerts: string[] = [];
    service.cpdlcUplink.subscribe((m) => alerts.push(m.text));
    expect(service.cpdlcUnreadCount).toBe(2);
    transport.queue.push("ok {EDDF cpdlc {/data2/6//WU/CLIMB TO @FL350@}}");
    await timer.advance(75000);
    expect(alerts).toEqual(["CLIMB TO @FL350@"]);
    expect(service.cpdlcUnreadCount).toBe(3);
    expect(service.log.entries.filter((e) => e.kind === "cpdlc")).toHaveLength(0);
    const uplink = service.session.messages[service.session.messages.length - 1];
    expect(service.isCpdlcUnread(uplink.id)).toBe(true);
    service.markCpdlcRead(uplink.id);
    expect(service.isCpdlcUnread(uplink.id)).toBe(false);
    expect(service.cpdlcUnreadCount).toBe(2);
    service.markAllCpdlcRead();
    expect(service.cpdlcUnreadCount).toBe(0);
  });

  it("still logs in Messages the uplinks of other stations", async () => {
    const { service, transport, timer } = await loggedOn();
    transport.queue.push("ok {EGKK cpdlc {/data2/1//WU/CLEARED TO ZZZZ}}");
    await timer.advance(75000);
    expect(service.log.entries[0]).toMatchObject({ kind: "cpdlc", peer: "EGKK" });
    expect(service.cpdlcUnreadCount).toBe(2);
  });

  it("sends requests to the current data authority, and the answer closes them", async () => {
    const { service, transport, timer } = await loggedOn();
    const sent = service.cpdlcRequest("climb", "350");
    await timer.advance(MIN_SEND_GAP_MS);
    expect(await sent).toEqual({ ok: true });
    const last = transport.requests[transport.requests.length - 1].fields;
    expect(last).toMatchObject({ type: "cpdlc", to: "EDDF", packet: "/data2/2//Y/REQUEST CLIMB TO FL350" });
    transport.queue.push("ok {EDDF cpdlc {/data2/7/2/WU/CLIMB TO @FL350@}}");
    await timer.advance(20000);
    const request = service.session.messages.find((m) => m.text === "REQUEST CLIMB TO FL350")!;
    expect(request).toMatchObject({ state: "answered", answer: "CLIMB TO FL350" });
    expect((await service.cpdlcRequest("climb", "x")).ok).toBe(false);
  });

  it("refuses requests before the logon", async () => {
    const { service } = setup();
    await service.connect(SETTINGS);
    expect(await service.cpdlcRequest("direct", "LAM")).toEqual({ ok: false, error: "Log on to an ATC station first." });
  });

  it("logs off", async () => {
    const { service, transport, timer } = await loggedOn();
    const done = service.cpdlcLogoff();
    await timer.advance(MIN_SEND_GAP_MS);
    expect(await done).toEqual({ ok: true });
    expect(transport.requests[transport.requests.length - 1].fields.packet).toMatch(/\/N\/LOGOFF$/);
    expect(service.session.snapshot.logon).toBe("none");
    expect((await service.cpdlcLogoff()).ok).toBe(false);
  });

  it("times out unanswered messages while polling", async () => {
    const { service, timer } = await loggedOn();
    const sent = service.cpdlcRequest("direct", "LAM");
    await timer.advance(MIN_SEND_GAP_MS);
    await sent;
    await timer.advance(11 * 60 * 1000);
    const request = service.session.messages.find((m) => m.text === "REQUEST DIRECT TO LAM")!;
    expect(request.state).toBe("timed-out");
  });
});
