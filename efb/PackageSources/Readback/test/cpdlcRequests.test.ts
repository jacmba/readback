import { describe, expect, it } from "vitest";
import {
  buildCpdlcRequest,
  downlinkStatus,
  normalizeHeading,
  normalizeLevel,
  normalizeSpeed,
  normalizeStation,
  normalizeWaypoint,
} from "../src/app/cpdlcRequests";
import { CpdlcMessage } from "../src/datalink";

describe("CPDLC request values", () => {
  it("reads levels as flight levels or feet", () => {
    expect(normalizeLevel("350")).toBe("FL350");
    expect(normalizeLevel(" fl 240 ")).toBe("FL240");
    expect(normalizeLevel("F80")).toBe("FL080");
    expect(normalizeLevel("6000")).toBe("6000 FT");
    expect(normalizeLevel("6000ft")).toBe("6000 FT");
    expect(normalizeLevel("FL700")).toBeNull();
    expect(normalizeLevel("abc")).toBeNull();
  });

  it("reads speeds as knots or Mach", () => {
    expect(normalizeSpeed("250")).toBe("250 KT");
    expect(normalizeSpeed("250kt")).toBe("250 KT");
    expect(normalizeSpeed("M78")).toBe("M.78");
    expect(normalizeSpeed(".78")).toBe("M.78");
    expect(normalizeSpeed("0.78")).toBe("M.78");
    expect(normalizeSpeed("m.82")).toBe("M.82");
    expect(normalizeSpeed("900")).toBeNull();
  });

  it("reads headings, waypoints and stations", () => {
    expect(normalizeHeading("5")).toBe("005");
    expect(normalizeHeading("270")).toBe("270");
    expect(normalizeHeading("0")).toBeNull();
    expect(normalizeHeading("361")).toBeNull();
    expect(normalizeWaypoint(" lam ")).toBe("LAM");
    expect(normalizeWaypoint("1AB")).toBeNull();
    expect(normalizeStation("eddf")).toBe("EDDF");
    expect(normalizeStation("EDYY")).toBe("EDYY");
    expect(normalizeStation("ED")).toBeNull();
    expect(normalizeStation("ED DF")).toBeNull();
  });
});

describe("buildCpdlcRequest", () => {
  it("builds plain requests, as other clients send them on Hoppie", () => {
    expect(buildCpdlcRequest("level", "330")).toEqual({ text: "REQUEST FL330", ra: "Y" });
    expect(buildCpdlcRequest("climb", "350")).toEqual({ text: "REQUEST CLIMB TO FL350", ra: "Y" });
    expect(buildCpdlcRequest("descent", "5000")).toEqual({ text: "REQUEST DESCENT TO 5000 FT", ra: "Y" });
    expect(buildCpdlcRequest("direct", "lam")).toEqual({ text: "REQUEST DIRECT TO LAM", ra: "Y" });
    expect(buildCpdlcRequest("speed", "M78")).toEqual({ text: "REQUEST M.78", ra: "Y" });
    expect(buildCpdlcRequest("heading", "90")).toEqual({ text: "REQUEST HEADING 090", ra: "Y" });
  });

  it("adds the reason at the end (seen live: REQUEST FL330 DUE TO A/C PERFORMANCE)", () => {
    expect(buildCpdlcRequest("level", "FL330", "performance")).toEqual({ text: "REQUEST FL330 DUE TO A/C PERFORMANCE", ra: "Y" });
    expect(buildCpdlcRequest("direct", "LAM", "weather")).toEqual({ text: "REQUEST DIRECT TO LAM DUE TO WEATHER", ra: "Y" });
    expect(buildCpdlcRequest("free", "hello", "weather")).toEqual({ text: "HELLO", ra: "N" });
  });

  it("sends free text upper case, on one line, without @ and needing no answer", () => {
    expect(buildCpdlcRequest("free", "due to\nweather @ ok")).toEqual({ text: "DUE TO WEATHER OK", ra: "N" });
  });

  it("explains a wrong value", () => {
    expect(buildCpdlcRequest("climb", "high")).toEqual({ error: "Enter a level, e.g. FL350 or 6000." });
    expect(buildCpdlcRequest("free", "  ")).toEqual({ error: "Enter the message." });
    expect("error" in buildCpdlcRequest("free", "A".repeat(300))).toBe(true);
  });
});

describe("downlinkStatus", () => {
  it("tells whether a request was answered", () => {
    const base: CpdlcMessage = {
      id: "c1", direction: "downlink", station: "EDDF", min: 2, mrn: null, ra: "Y", text: "REQUEST", time: 0, state: "open",
    };
    expect(downlinkStatus(base)).toBe("AWAITING ANSWER");
    expect(downlinkStatus({ ...base, standby: true })).toBe("STANDBY RECEIVED");
    expect(downlinkStatus({ ...base, state: "answered", answer: "CLIMB TO FL350" })).toBe("ANSWERED: CLIMB TO FL350");
    expect(downlinkStatus({ ...base, state: "timed-out" })).toBe("NO ANSWER");
    expect(downlinkStatus({ ...base, state: "closed" })).toBeNull();
  });
});
