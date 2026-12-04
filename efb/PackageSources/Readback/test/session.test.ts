import { describe, expect, it } from "vitest";
import { CpdlcSession } from "../src/datalink/session";
import { CpdlcPacket } from "../src/datalink/types";

interface Setup {
  session: CpdlcSession;
  sent: Array<{ to: string; packet: CpdlcPacket }>;
  clock: { t: number };
  fail: { on: boolean };
}

function setup(timeoutMs?: number): Setup {
  const sent: Array<{ to: string; packet: CpdlcPacket }> = [];
  const clock = { t: 0 };
  const fail = { on: false };
  const session = new CpdlcSession({
    now: () => clock.t,
    timeoutMs,
    send: async (to, packet) => {
      if (fail.on) throw new Error("send failed");
      sent.push({ to, packet });
    },
  });
  return { session, sent, clock, fail };
}

async function loggedOn(station = "EDGG"): Promise<Setup> {
  const s = setup();
  await s.session.logon(station);
  s.session.handleUplink(station, { min: 1, mrn: 1, ra: "NE", text: "LOGON ACCEPTED" });
  return s;
}

describe("logon and logoff", () => {
  it("sends REQUEST LOGON with MIN 1 and waits", async () => {
    const { session, sent } = setup();
    await session.logon("edgg");
    expect(sent).toEqual([{ to: "EDGG", packet: { min: 1, mrn: null, ra: "Y", text: "REQUEST LOGON" } }]);
    expect(session.snapshot).toMatchObject({ logon: "requested", station: "EDGG", currentAuthority: null });
  });

  it("becomes logged on when the station accepts (MRN = logon MIN)", async () => {
    const { session } = await loggedOn();
    expect(session.snapshot).toEqual({ logon: "logged-on", station: "EDGG", currentAuthority: "EDGG", nextAuthority: null, unitName: null });
    expect(session.messages[0]).toMatchObject({ text: "REQUEST LOGON", state: "answered", answer: "LOGON ACCEPTED" });
  });

  it("ignores an answer with another MRN", async () => {
    const { session } = setup();
    await session.logon("EDGG");
    session.handleUplink("EDGG", { min: 1, mrn: 9, ra: "NE", text: "LOGON ACCEPTED" });
    expect(session.snapshot.logon).toBe("requested");
  });

  it("is rejected when the station answers UNABLE", async () => {
    const { session } = setup();
    await session.logon("EDGG");
    session.handleUplink("EDGG", { min: 1, mrn: 1, ra: "NE", text: "UNABLE" });
    expect(session.snapshot.logon).toBe("rejected");
    expect(session.snapshot.currentAuthority).toBeNull();
  });

  it("keeps waiting on STANDBY", async () => {
    const { session } = setup();
    await session.logon("EDGG");
    session.handleUplink("EDGG", { min: 1, mrn: 1, ra: "NE", text: "STANDBY" });
    expect(session.snapshot.logon).toBe("requested");
    session.handleUplink("EDGG", { min: 2, mrn: 1, ra: "NE", text: "LOGON ACCEPTED" });
    expect(session.snapshot.logon).toBe("logged-on");
  });

  it("returns to none when the logon cannot be sent", async () => {
    const { session, fail } = setup();
    fail.on = true;
    await expect(session.logon("EDGG")).rejects.toThrow("send failed");
    expect(session.snapshot.logon).toBe("none");
  });

  it("logs off with LOGOFF and clears the authorities", async () => {
    const { session, sent } = await loggedOn();
    await session.logoff();
    expect(sent[sent.length - 1]).toEqual({ to: "EDGG", packet: { min: 2, mrn: null, ra: "N", text: "LOGOFF" } });
    expect(session.snapshot).toEqual({ logon: "none", station: null, currentAuthority: null, nextAuthority: null, unitName: null });
  });

  it("restarts the MIN counter at a new logon", async () => {
    const { session, sent } = await loggedOn();
    await session.logoff();
    await session.logon("EDMM");
    expect(sent[sent.length - 1].packet.min).toBe(1);
  });

  it("ends the connection when the station terminates the service", async () => {
    const { session } = await loggedOn();
    session.handleUplink("EDGG", { min: 5, mrn: null, ra: "NE", text: "SERVICE TERMINATED" });
    expect(session.snapshot.logon).toBe("none");
  });
});

describe("data authority", () => {
  it("takes the next data authority from the uplink", async () => {
    const { session } = await loggedOn();
    session.handleUplink("EDGG", { min: 2, mrn: null, ra: "NE", text: "NEXT DATA AUTHORITY @EDMM@" });
    expect(session.snapshot).toMatchObject({ currentAuthority: "EDGG", nextAuthority: "EDMM" });
  });

  it("reads the next authority and the unit name in the @_@ field format of Hoppie", async () => {
    const { session } = await loggedOn();
    session.handleUplink("EDGG", { min: 2, mrn: null, ra: "NE", text: "CURRENT ATC UNIT@_@EDGG@_@LANGEN RADAR" });
    expect(session.snapshot).toMatchObject({ currentAuthority: "EDGG", unitName: "LANGEN RADAR" });
    session.handleUplink("EDGG", { min: 3, mrn: null, ra: "NE", text: "NEXT DATA AUTHORITY@_@EDMM@_@MUENCHEN RADAR" });
    expect(session.snapshot).toMatchObject({ currentAuthority: "EDGG", nextAuthority: "EDMM" });
  });

  it("changes the current authority when the logon to the next one is accepted", async () => {
    const { session } = await loggedOn();
    session.handleUplink("EDGG", { min: 2, mrn: null, ra: "NE", text: "NEXT DATA AUTHORITY @EDMM@" });
    await session.logon("EDMM");
    session.handleUplink("EDMM", { min: 1, mrn: 1, ra: "NE", text: "LOGON ACCEPTED" });
    expect(session.snapshot).toEqual({ logon: "logged-on", station: "EDMM", currentAuthority: "EDMM", nextAuthority: null, unitName: null });
  });
});

describe("uplinks and responses", () => {
  it("answers a WU uplink with WILCO: MRN = uplink MIN, own MIN", async () => {
    const { session, sent } = await loggedOn();
    const up = session.handleUplink("EDGG", { min: 7, mrn: null, ra: "WU", text: "CLIMB TO @FL350@" });
    expect(up.state).toBe("open");
    expect(session.availableResponses(up.id)).toEqual(["WILCO", "UNABLE", "STANDBY"]);
    await session.respond(up.id, "WILCO");
    expect(sent[sent.length - 1]).toEqual({ to: "EDGG", packet: { min: 2, mrn: 7, ra: "N", text: "WILCO" } });
    expect(session.messages.find((m) => m.id === up.id)).toMatchObject({ state: "answered", answer: "WILCO" });
    expect(session.availableResponses(up.id)).toEqual([]);
  });

  it("rejects a response the attribute does not allow", async () => {
    const { session, sent } = await loggedOn();
    const up = session.handleUplink("EDGG", { min: 7, mrn: null, ra: "AN", text: "CONFIRM SQUAWK" });
    const before = sent.length;
    await expect(session.respond(up.id, "WILCO")).rejects.toThrow(/not allowed/);
    expect(sent.length).toBe(before);
    await session.respond(up.id, "AFFIRM");
    expect(sent.length).toBe(before + 1);
  });

  it("keeps the uplink open after STANDBY", async () => {
    const { session } = await loggedOn();
    const up = session.handleUplink("EDGG", { min: 7, mrn: null, ra: "WU", text: "DESCEND TO @FL200@" });
    await session.respond(up.id, "STANDBY");
    expect(session.messages.find((m) => m.id === up.id)).toMatchObject({ state: "open", standby: true });
    await session.respond(up.id, "UNABLE");
    expect(session.messages.find((m) => m.id === up.id)?.state).toBe("answered");
  });

  it("closes uplinks that need no response", async () => {
    const { session } = await loggedOn();
    const up = session.handleUplink("EDGG", { min: 7, mrn: null, ra: "NE", text: "CONTACT @EDGG@ @127.1" });
    expect(up.state).toBe("closed");
    await expect(session.respond(up.id, "ROGER")).rejects.toThrow();
  });

  it("refuses to answer twice", async () => {
    const { session } = await loggedOn();
    const up = session.handleUplink("EDGG", { min: 7, mrn: null, ra: "R", text: "REPORT PASSING @TN@" });
    await session.respond(up.id, "ROGER");
    await expect(session.respond(up.id, "ROGER")).rejects.toThrow();
  });

  it("uses increasing MINs and wraps at 63", () => {
    const { session } = setup();
    for (let i = 1; i <= 63; i++) expect(session.nextMin()).toBe(i);
    expect(session.nextMin()).toBe(1);
  });
});

describe("requests and linkage by MRN", () => {
  it("sends a request to the current authority and closes it when the answer carries its MIN", async () => {
    const { session, sent } = await loggedOn();
    const req = await session.request("REQUEST CLIMB TO @FL370@");
    expect(sent[sent.length - 1]).toEqual({ to: "EDGG", packet: { min: 2, mrn: null, ra: "Y", text: "REQUEST CLIMB TO @FL370@" } });
    expect(req.state).toBe("open");
    const answer = session.handleUplink("EDGG", { min: 8, mrn: 2, ra: "WU", text: "CLIMB TO @FL370@" });
    expect(session.messages.find((m) => m.id === req.id)).toMatchObject({ state: "answered", answer: "CLIMB TO FL370" });
    expect(answer.state).toBe("open"); // the new uplink itself needs WILCO
  });

  it("keeps the request open on STANDBY from ATC", async () => {
    const { session } = await loggedOn();
    const req = await session.request("REQUEST DIRECT TO @TN@");
    session.handleUplink("EDGG", { min: 8, mrn: 2, ra: "NE", text: "STANDBY" });
    expect(session.messages.find((m) => m.id === req.id)).toMatchObject({ state: "open", standby: true });
  });

  it("does not link an answer from another station", async () => {
    const { session } = await loggedOn();
    const req = await session.request("REQUEST X");
    session.handleUplink("EDMM", { min: 8, mrn: 2, ra: "NE", text: "UNABLE" });
    expect(session.messages.find((m) => m.id === req.id)?.state).toBe("open");
  });

  it("refuses requests when not logged on", async () => {
    const { session } = setup();
    await expect(session.request("REQUEST X")).rejects.toThrow(/not logged on/);
  });
});

describe("timeouts", () => {
  it("times out open messages after the limit", async () => {
    const s = setup(60000);
    await s.session.logon("EDGG");
    s.session.handleUplink("EDGG", { min: 1, mrn: 1, ra: "NE", text: "LOGON ACCEPTED" });
    const up = s.session.handleUplink("EDGG", { min: 7, mrn: null, ra: "WU", text: "CLIMB" });
    s.clock.t = 59999;
    expect(s.session.checkTimeouts()).toBe(0);
    s.clock.t = 60000;
    expect(s.session.checkTimeouts()).toBe(1);
    expect(s.session.messages.find((m) => m.id === up.id)?.state).toBe("timed-out");
    expect(s.session.availableResponses(up.id)).toEqual([]);
  });

  it("drops an unanswered logon request", async () => {
    const s = setup(60000);
    await s.session.logon("EDGG");
    s.clock.t = 61000;
    s.session.checkTimeouts();
    expect(s.session.snapshot.logon).toBe("none");
  });

  it("notifies on changes", async () => {
    const { session } = setup();
    let n = 0;
    session.changed.subscribe(() => n++);
    await session.logon("EDGG");
    expect(n).toBeGreaterThan(0);
  });
});
