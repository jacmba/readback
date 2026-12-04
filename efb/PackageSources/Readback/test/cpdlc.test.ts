import { describe, expect, it } from "vitest";
import { allowedResponses, cpdlcDisplayText, cpdlcField, cpdlcLines, decodeCpdlc, encodeCpdlc, requiresResponse } from "../src/datalink/cpdlc";

describe("decodeCpdlc", () => {
  it("decodes an uplink with empty MRN and variable fields", () => {
    expect(decodeCpdlc("/data2/15//WU/CONTACT @WIEN SOUTH CTR@ @133.80")).toEqual({
      min: 15,
      mrn: null,
      ra: "WU",
      text: "CONTACT @WIEN SOUTH CTR@ @133.80",
    });
  });

  it("decodes MRN and all response attributes", () => {
    for (const ra of ["WU", "AN", "R", "NE", "Y", "N"]) {
      expect(decodeCpdlc(`/data2/3/2/${ra}/X`)).toEqual({ min: 3, mrn: 2, ra, text: "X" });
    }
  });

  it("keeps slashes in the text", () => {
    expect(decodeCpdlc("/data2/4//Y/REQUEST DIRECT TO @AB/CD@")?.text).toBe("REQUEST DIRECT TO @AB/CD@");
  });

  it("reads an empty or unknown attribute as no response required", () => {
    expect(decodeCpdlc("/data2/4///TEXT")?.ra).toBe("NE");
    expect(decodeCpdlc("/data2/4//ZZ/TEXT")?.ra).toBe("NE");
  });

  it("rejects what is not a data2 packet", () => {
    expect(decodeCpdlc("hello")).toBeNull();
    expect(decodeCpdlc("/data2//1/Y/NO MIN")).toBeNull();
    expect(decodeCpdlc("/data/1//Y/X")).toBeNull();
  });
});

describe("encodeCpdlc", () => {
  it("encodes with and without MRN", () => {
    expect(encodeCpdlc({ min: 1, mrn: null, ra: "Y", text: "REQUEST LOGON" })).toBe("/data2/1//Y/REQUEST LOGON");
    expect(encodeCpdlc({ min: 2, mrn: 15, ra: "N", text: "WILCO" })).toBe("/data2/2/15/N/WILCO");
  });

  it("turns line breaks into @", () => {
    expect(encodeCpdlc({ min: 1, mrn: null, ra: "Y", text: "A\nB" })).toBe("/data2/1//Y/A@B");
  });

  it("round-trips", () => {
    const p = { min: 7, mrn: 5, ra: "AN" as const, text: "CLEARED @EDDF@ @250" };
    expect(decodeCpdlc(encodeCpdlc(p))).toEqual(p);
  });
});

describe("text helpers", () => {
  it("makes a display text", () => {
    expect(cpdlcDisplayText("CONTACT @WIEN SOUTH CTR@ @133.80")).toBe("CONTACT WIEN SOUTH CTR 133.80");
  });
  it("splits lines", () => {
    expect(cpdlcLines("LINE ONE@LINE TWO@@ LINE 3")).toEqual(["LINE ONE", "LINE TWO", "LINE 3"]);
    // empty fields "_" (Hoppie, seen live)
    expect(cpdlcLines("CURRENT ATC UNIT@_@LKAA@_@PRAHA CONTROL")).toEqual(["CURRENT ATC UNIT", "LKAA", "PRAHA CONTROL"]);
    expect(cpdlcDisplayText("CURRENT ATC UNIT@_@LKAA@_@PRAHA CONTROL")).toBe("CURRENT ATC UNIT LKAA PRAHA CONTROL");
  });
  it("wraps a variable field", () => {
    expect(cpdlcField("FL350")).toBe("@FL350@");
    expect(cpdlcField("F@L")).toBe("@FL@");
  });
});

describe("response availability per RA", () => {
  it("lists the allowed responses", () => {
    expect(allowedResponses("WU")).toEqual(["WILCO", "UNABLE", "STANDBY"]);
    expect(allowedResponses("AN")).toEqual(["AFFIRM", "NEGATIVE", "STANDBY"]);
    expect(allowedResponses("R")).toEqual(["ROGER", "UNABLE", "STANDBY"]);
    expect(allowedResponses("Y")).toContain("UNABLE");
    expect(allowedResponses("NE")).toEqual([]);
    expect(allowedResponses("N")).toEqual([]);
  });
  it("tells whether a response is needed", () => {
    expect(requiresResponse("WU")).toBe(true);
    expect(requiresResponse("NE")).toBe(false);
  });
});

describe("real DCL answers (Hoppie log)", () => {
  const ONE = "/data2/10258//R/@BLY68B@ CLRD TO @EGPH@ OFF @08R@ VIA @LAM1Z@ INIT CLB @5000FT@ SQUAWK @7603@ NEXT FREQ @124.230@";
  const THREE = "/data2/10//NE/(3/3) DCT\nINITIAL CLIMB FL370\nSQUAWK 3156\nNEXT FREQ AS PUBLISHED\nREAD BACK SQUAWK ONLY. DCL END";

  it("decodes and displays the single-line clearance", () => {
    const packet = decodeCpdlc(ONE)!;
    expect(packet).toMatchObject({ min: 10258, mrn: null, ra: "R" });
    expect(cpdlcDisplayText(packet.text)).toBe("BLY68B CLRD TO EGPH OFF 08R VIA LAM1Z INIT CLB 5000FT SQUAWK 7603 NEXT FREQ 124.230");
    expect(requiresResponse(packet.ra)).toBe(true);
  });

  it("keeps the real line breaks of part 3/3", () => {
    const packet = decodeCpdlc(THREE)!;
    expect(packet).toMatchObject({ min: 10, mrn: null, ra: "NE" });
    expect(cpdlcDisplayText(packet.text)).toBe(
      "(3/3) DCT\nINITIAL CLIMB FL370\nSQUAWK 3156\nNEXT FREQ AS PUBLISHED\nREAD BACK SQUAWK ONLY. DCL END",
    );
    expect(requiresResponse(packet.ra)).toBe(false);
  });

  it("handles \\r\\n, blank lines and \"@\" inside a line", () => {
    expect(cpdlcDisplayText("(3/3) DCT\r\nINITIAL CLIMB @FL370@\r\n\r\n  \r\nSQUAWK 3156\r\n")).toBe("(3/3) DCT\nINITIAL CLIMB FL370\nSQUAWK 3156");
    expect(cpdlcDisplayText("A\n_\n@_@\nB")).toBe("A\nB");
  });

  it("treats real line breaks as separators in cpdlcLines", () => {
    expect(cpdlcLines("CURRENT ATC UNIT\n_\nLKAA@PRAHA  CONTROL\r\nX")).toEqual(["CURRENT ATC UNIT", "LKAA", "PRAHA CONTROL", "X"]);
  });
});
