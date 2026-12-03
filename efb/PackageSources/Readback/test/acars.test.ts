import { describe, expect, it } from "vitest";
import {
  atisStations,
  buildPdcRequest,
  DepartureClearanceRequest,
  infoKindFor,
  isIcao,
  MAX_TELEX,
  normalizeTelex,
  uplinkStatus,
  validateDepartureClearance,
  validateTelex,
} from "../src/app/acars";
import { CpdlcMessage } from "../src/datalink";
import { defaultSettings } from "../src/app/settings";

const PDC: DepartureClearanceRequest = {
  station: "EGKK",
  aircraftType: "a320",
  departure: "egkk",
  destination: " lepa ",
  stand: "49",
  atis: "y",
};

describe("telex", () => {
  it("normalizes to upper case and collapses spaces, keeping line breaks", () => {
    expect(normalizeTelex("  hello   world \n  second\tline  ")).toBe("HELLO WORLD\nSECOND LINE");
  });

  it("validates addressee, empty text and length", () => {
    expect(validateTelex("TST123", "hello")).toEqual([]);
    expect(validateTelex("", "hello")[0]).toContain("addressee");
    expect(validateTelex("TST123", "   ")[0]).toContain("Enter the message");
    expect(validateTelex("TST123", "A".repeat(MAX_TELEX))).toEqual([]);
    expect(validateTelex("TST123", "A".repeat(MAX_TELEX + 1))[0]).toContain("too long");
  });
});

describe("ICAO codes", () => {
  it("accepts four letters only", () => {
    expect(isIcao(" eddf ")).toBe(true);
    expect(isIcao("EDD")).toBe(false);
    expect(isIcao("ED1F")).toBe(false);
  });
});

describe("info requests", () => {
  it("maps METAR and TAF directly and ATIS by ATC network", () => {
    const s = defaultSettings();
    expect(infoKindFor("metar", s)).toEqual({ kind: "metar" });
    expect(infoKindFor("taf", s)).toEqual({ kind: "taf" });
    expect(infoKindFor("atis", { ...s, atcNetwork: "vatsim" })).toEqual({ kind: "vatatis" });
    expect(infoKindFor("atis", { ...s, atcNetwork: "ivao" })).toEqual({ kind: "ivaoatis" });
    const none = infoKindFor("atis", { ...s, atcNetwork: "none" });
    expect("error" in none && none.error).toContain("VATSIM or IVAO");
  });
});

describe("departure clearance", () => {
  it("builds the predep clearance telex", () => {
    expect(buildPdcRequest("tst123", PDC)).toBe(
      "REQUEST PREDEP CLEARANCE TST123 A320 TO LEPA AT EGKK STAND 49 ATIS Y",
    );
  });

  it("describes the state of a CPDLC uplink", () => {
    const base: CpdlcMessage = {
      id: "c1", direction: "uplink", station: "EGKK", min: 1, mrn: null, ra: "WU", text: "CLEARED", time: 0, state: "open",
    };
    expect(uplinkStatus(base)).toBeNull();
    expect(uplinkStatus({ ...base, standby: true })).toBe("STANDBY SENT");
    expect(uplinkStatus({ ...base, state: "answered", answer: "WILCO" })).toBe("WILCO SENT");
    expect(uplinkStatus({ ...base, state: "timed-out" })).toContain("TIMED OUT");
  });

  it("validates the form", () => {
    expect(validateDepartureClearance(PDC)).toEqual([]);
    const problems = validateDepartureClearance({ ...PDC, departure: "EG", stand: "", atis: "YY" });
    expect(problems).toHaveLength(3);
  });
});

describe("atisStations", () => {
  it("reads the list of ATIS of an airport (IVAO via Hoppie)", () => {
    const text = "IVAOATIS EDDN\nAVAILABLE ATIS FOR EDDN\nEDDN-TWR\nEDDN-GND";
    expect(atisStations(text, "EDDN")).toEqual(["EDDN-TWR", "EDDN-GND"]);
    expect(atisStations(text.replace(/\n/g, " "), "eddn")).toEqual(["EDDN-TWR", "EDDN-GND"]);
  });

  it("is null for an ATIS itself or an empty list", () => {
    expect(atisStations("EDDN ATIS INFO B RWY 28", "EDDN")).toBeNull();
    expect(atisStations("AVAILABLE ATIS FOR EDDN", "EDDN")).toBeNull();
  });
});
