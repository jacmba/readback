import { describe, expect, it } from "vitest";
import { DatalinkError, HoppieClient } from "../src/datalink/client";
import { encodeForm, TransportError } from "../src/datalink/transport";
import { ConnectionStatus, hoppieNetwork, IncomingMessage, isNetworkConfigured, sayIntentionsNetwork } from "../src/datalink/types";
import { FakeTransport } from "./helpers";

function setup(): { client: HoppieClient; transport: FakeTransport; clock: { t: number } } {
  const transport = new FakeTransport();
  const clock = { t: 1000 };
  const client = new HoppieClient({
    network: hoppieNetwork("TESTCODE", "https://example.test/connect.html"),
    callsign: "TST123",
    transport,
    now: () => clock.t,
  });
  return { client, transport, clock };
}

describe("HoppieClient requests", () => {
  it("posts logon, from, to, type and packet", async () => {
    const { client, transport } = setup();
    await client.sendTelex("EDDF", "HELLO");
    expect(transport.requests[0].url).toBe("https://example.test/connect.html");
    expect(transport.requests[0].fields).toEqual({ logon: "TESTCODE", from: "TST123", to: "EDDF", type: "telex", packet: "HELLO" });
    expect(transport.requests[0].timeoutMs).toBe(15000);
  });

  it("encodes a CPDLC packet", async () => {
    const { client, transport } = setup();
    await client.sendCpdlc("EDGG", { min: 1, mrn: null, ra: "Y", text: "REQUEST LOGON" });
    expect(transport.requests[0].fields.type).toBe("cpdlc");
    expect(transport.requests[0].fields.packet).toBe("/data2/1//Y/REQUEST LOGON");
  });

  it("sends inforeq to SERVER with the keyword and ICAO", async () => {
    const { client, transport } = setup();
    transport.queue.push("ok {EDDF 011150Z 24010KT CAVOK 12/05 Q1015}");
    const result = await client.requestInfo("metar", "eddf");
    expect(transport.requests[0].fields).toMatchObject({ to: "SERVER", type: "inforeq", packet: "metar EDDF" });
    expect(result).toMatchObject({ kind: "metar", icao: "EDDF", text: "EDDF 011150Z 24010KT CAVOK 12/05 Q1015", time: 1000 });
  });

  it("reads Hoppie's 'server info' answer", async () => {
    const { client, transport } = setup();
    transport.queue.push("ok {server info {GCLP 031530Z 08005KT 030V110 9999 FEW030 23/16 Q1024 NOSIG}}");
    const result = await client.requestInfo("metar", "GCLP");
    expect(result.text).toBe("GCLP 031530Z 08005KT 030V110 9999 FEW030 23/16 Q1024 NOSIG");
  });

  it("reads an ATIS and a TAF from the live 'acars info' answer", async () => {
    const { client, transport } = setup();
    const atis =
      "NÜRNBERG INFORMATION INFORMATION FOXTROT RECORDED AT 1537Z EDDN 031520Z AUTO 01004KT 9999 OVC016 OVC028 03/01 Q1036 NOSIG ARR RWY 28 DEP RWY 28 TL FL60 RMK DEPARTURE FREQUENCY 122.800 CONFIRM ATIS INFO FOXTROT ON INITIAL CONTACT";
    transport.queue.push(`ok {acars info {${atis}}}`);
    const atisResult = await client.requestInfo("ivaoatis", "EDDN");
    expect(atisResult.text).toBe(atis);
    transport.queue.push("ok {acars info {TAF EDDN 031100Z 0312/0412 01005KT 9999 OVC016}}");
    const taf = await client.requestInfo("taf", "EDDN");
    expect(taf.text).toBe("TAF EDDN 031100Z 0312/0412 01005KT 9999 OVC016");
  });

  it("reads an inforeq answer in message form", async () => {
    const { client, transport } = setup();
    transport.queue.push("ok {SERVER inforeq {TAF EDDF 011100Z 0112/0218 24010KT}}");
    const result = await client.requestInfo("taf", "EDDF");
    expect(result.text).toBe("TAF EDDF 011100Z 0112/0218 24010KT");
  });

  it("pings and posts vatatis requests", async () => {
    const { client, transport } = setup();
    await client.ping();
    await client.requestInfo("vatatis", "EDDF");
    expect(transport.requests[0].fields).toMatchObject({ type: "ping", to: "SERVER", packet: "" });
    expect(transport.requests[1].fields.packet).toBe("vatatis EDDF");
  });

  it("works with a SayIntentions-style network (same client, other config)", async () => {
    const transport = new FakeTransport();
    const client = new HoppieClient({ network: sayIntentionsNetwork("KEY", "https://si.example.test/acars"), callsign: "TST123", transport });
    await client.ping();
    expect(transport.requests[0].url).toBe("https://si.example.test/acars");
    expect(transport.requests[0].fields.logon).toBe("KEY");
  });

  it("reports an unconfigured network without sending", async () => {
    const transport = new FakeTransport();
    const net = sayIntentionsNetwork("");
    expect(isNetworkConfigured(net)).toBe(false);
    expect(isNetworkConfigured(sayIntentionsNetwork("KEY"))).toBe(true);
    const client = new HoppieClient({ network: net, callsign: "TST123", transport });
    await expect(client.ping()).rejects.toMatchObject({ kind: "config" });
    expect(transport.requests).toHaveLength(0);
  });
});

describe("HoppieClient poll and status", () => {
  it("interprets telex, cpdlc, progress and unknown messages and notifies", async () => {
    const { client, transport } = setup();
    const received: IncomingMessage[][] = [];
    client.messages.subscribe((m) => received.push(m));
    transport.queue.push(
      "ok {EDDF telex {HELLO}} {EDGG cpdlc {/data2/3//WU/CLIMB TO @FL350@}} {OPS progress {ETA 1200}} {EDGG cpdlc {garbage}}",
    );
    const incoming = await client.poll();
    expect(incoming.map((m) => m.kind)).toEqual(["telex", "cpdlc", "progress", "other"]);
    const cpdlc = incoming[1];
    if (cpdlc.kind === "cpdlc") expect(cpdlc.packet).toEqual({ min: 3, mrn: null, ra: "WU", text: "CLIMB TO @FL350@" });
    const telex = incoming[0];
    if (telex.kind === "telex") expect(telex.message).toMatchObject({ direction: "in", peer: "EDDF", text: "HELLO" });
    expect(received).toHaveLength(1);
    expect(transport.requests[0].fields).toMatchObject({ type: "poll", to: "SERVER" });
  });

  it("does not notify on an empty poll", async () => {
    const { client, transport } = setup();
    let calls = 0;
    client.messages.subscribe(() => calls++);
    transport.queue.push("ok ");
    expect(await client.poll()).toEqual([]);
    expect(calls).toBe(0);
  });

  it("tracks last successful poll and last error", async () => {
    const { client, transport, clock } = setup();
    const seen: ConnectionStatus[] = [];
    client.statusChanged.subscribe((s) => seen.push(s));
    transport.queue.push("ok ");
    await client.poll();
    expect(client.status.lastPollSuccess).toBe(1000);
    clock.t = 2000;
    transport.queue.push(new TransportError("network error"));
    await expect(client.poll()).rejects.toBeInstanceOf(DatalinkError);
    expect(client.status).toMatchObject({ lastPollSuccess: 1000, lastError: "network error", consecutiveFailures: 1 });
    clock.t = 3000;
    transport.queue.push("ok ");
    await client.poll();
    expect(client.status).toMatchObject({ lastPollSuccess: 3000, lastError: null, consecutiveFailures: 0 });
    expect(seen.length).toBe(3);
  });

  it("does not count a ping as a poll", async () => {
    const { client } = setup();
    await client.ping();
    expect(client.status.lastPollSuccess).toBeNull();
    expect(client.status.lastSuccess).toBe(1000);
  });

  it("classifies errors", async () => {
    const { client, transport } = setup();
    transport.queue.push(new TransportError("timeout", 0, true));
    await expect(client.poll()).rejects.toMatchObject({ kind: "timeout" });
    transport.queue.push(new TransportError("HTTP 502", 502));
    await expect(client.poll()).rejects.toMatchObject({ kind: "network" });
    transport.queue.push("error {illegal logon code}");
    await expect(client.poll()).rejects.toMatchObject({ kind: "server", message: "illegal logon code" });
    transport.queue.push("<html>");
    await expect(client.poll()).rejects.toMatchObject({ kind: "protocol" });
  });

  it("recognises the callsign-in-use error", async () => {
    const { client, transport } = setup();
    transport.queue.push("error {callsign already in use}");
    const error = (await client.sendTelex("EDDF", "X").catch((e) => e)) as DatalinkError;
    expect(error.callsignInUse).toBe(true);
  });
});

describe("encodeForm", () => {
  it("url-encodes with + for spaces", () => {
    expect(encodeForm({ a: "b c", d: "x&y={}/" })).toBe("a=b+c&d=x%26y%3D%7B%7D%2F");
  });
});
