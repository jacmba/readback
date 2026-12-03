import { describe, expect, it } from "vitest";
import {
  atisRequest,
  defaultSettings,
  maskSecret,
  KeyValueStore,
  loadSettings,
  networkConfig,
  normalizeCallsign,
  saveSettings,
  validateSettings,
} from "../src/app/settings";
import { HOPPIE_BASE_URL, SAYINTENTIONS_BASE_URL } from "../src/datalink";

class MapStore implements KeyValueStore {
  public readonly map = new Map<string, string>();
  public get(key: string): string | undefined {
    return this.map.get(key);
  }
  public set(key: string, value: string): void {
    this.map.set(key, value);
  }
}

describe("settings", () => {
  it("loads defaults from an empty store", () => {
    expect(loadSettings(new MapStore())).toEqual(defaultSettings());
  });

  it("saves and loads back, trimmed and normalized", () => {
    const store = new MapStore();
    saveSettings(store, { network: "sayintentions", atcNetwork: "ivao", hoppieLogon: " CODE ", sayIntentionsKey: " KEY ", callsign: "tst 123" });
    expect(loadSettings(store)).toEqual({
      network: "sayintentions",
      atcNetwork: "ivao",
      hoppieLogon: "CODE",
      sayIntentionsKey: "KEY",
      callsign: "TST123",
    });
    expect(Array.from(store.map.keys()).every((k) => k.startsWith("jacinsoft.readback."))).toBe(true);
  });

  it("ignores an unknown stored network", () => {
    const store = new MapStore();
    store.set("jacinsoft.readback.network", "other");
    expect(loadSettings(store).network).toBe("hoppie");
  });

  it("normalizes callsigns", () => {
    expect(normalizeCallsign("ibe-3456")).toBe("IBE3456");
    expect(normalizeCallsign("abcdefghijk")).toBe("ABCDEFGH");
  });

  it("validates the secret of the chosen network and the callsign", () => {
    const s = { ...defaultSettings(), callsign: "TST123" };
    expect(validateSettings(s)).toEqual(["Enter your Hoppie logon code."]);
    expect(validateSettings({ ...s, network: "sayintentions", hoppieLogon: "CODE" })).toEqual([
      "Enter your SayIntentions API key.",
    ]);
    expect(validateSettings({ ...s, hoppieLogon: "CODE" })).toEqual([]);
    expect(validateSettings({ ...s, hoppieLogon: "CODE", callsign: "AB" })).toHaveLength(1);
    expect(validateSettings({ ...s, hoppieLogon: "CODE", callsign: "123ABC" })).toEqual([
      "The callsign must start with a letter.",
    ]);
  });

  it("builds the network config of the chosen network", () => {
    const s = { network: "hoppie" as const, atcNetwork: "vatsim" as const, hoppieLogon: "CODE", sayIntentionsKey: "KEY", callsign: "TST123" };
    expect(networkConfig(s)).toMatchObject({ baseUrl: HOPPIE_BASE_URL, logon: "CODE" });
    expect(networkConfig({ ...s, network: "sayintentions" })).toMatchObject({ baseUrl: SAYINTENTIONS_BASE_URL, logon: "KEY" });
  });

  it("ATIS request of the ATC network", () => {
    expect(atisRequest({ ...defaultSettings(), atcNetwork: "vatsim" })).toBe("vatatis");
    expect(atisRequest({ ...defaultSettings(), atcNetwork: "ivao" })).toBe("ivaoatis");
    expect(atisRequest({ ...defaultSettings(), atcNetwork: "none" })).toBeNull();
  });

  it("masks secrets", () => {
    expect(maskSecret("ABCDE1234567890")).toBe("ABCD***********");
    expect(maskSecret("abc")).toBe("***");
    expect(maskSecret("")).toBe("");
  });
});
