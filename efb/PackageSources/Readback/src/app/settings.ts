import { hoppieNetwork, NetworkConfig, sayIntentionsNetwork } from "../datalink";

/** Networks the user can choose */
export type NetworkId = "hoppie" | "sayintentions";

export interface ReadbackSettings {
  network: NetworkId;
  /** Hoppie personal logon code */
  hoppieLogon: string;
  /** SayIntentions API key (goes in the same "logon" field of the protocol) */
  sayIntentionsKey: string;
  /** Callsign of the flight (ATC flight ID) */
  callsign: string;
}

/** Persistent string store: the sim's DataStore in the EFB, a map in tests */
export interface KeyValueStore {
  get(key: string): string | undefined;
  set(key: string, value: string): void;
}

const PREFIX = "jacinsoft.readback.";
const KEYS: { [K in keyof ReadbackSettings]: string } = {
  network: `${PREFIX}network`,
  hoppieLogon: `${PREFIX}hoppieLogon`,
  sayIntentionsKey: `${PREFIX}sayIntentionsKey`,
  callsign: `${PREFIX}callsign`,
};

/** Longest callsign accepted (ICAO flight IDs have up to 7 characters; Hoppie stations up to 8) */
export const MAX_CALLSIGN = 8;

export function defaultSettings(): ReadbackSettings {
  return { network: "hoppie", hoppieLogon: "", sayIntentionsKey: "", callsign: "" };
}

export function loadSettings(store: KeyValueStore): ReadbackSettings {
  const s = defaultSettings();
  const network = store.get(KEYS.network);
  if (network === "hoppie" || network === "sayintentions") s.network = network;
  s.hoppieLogon = (store.get(KEYS.hoppieLogon) ?? "").trim();
  s.sayIntentionsKey = (store.get(KEYS.sayIntentionsKey) ?? "").trim();
  s.callsign = normalizeCallsign(store.get(KEYS.callsign) ?? "");
  return s;
}

export function saveSettings(store: KeyValueStore, settings: ReadbackSettings): void {
  store.set(KEYS.network, settings.network);
  store.set(KEYS.hoppieLogon, settings.hoppieLogon.trim());
  store.set(KEYS.sayIntentionsKey, settings.sayIntentionsKey.trim());
  store.set(KEYS.callsign, normalizeCallsign(settings.callsign));
}

/** Upper case letters and digits only, at most {@link MAX_CALLSIGN} ("ibe 3456" -> "IBE3456") */
export function normalizeCallsign(text: string): string {
  return text
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .substring(0, MAX_CALLSIGN);
}

/** The secret of the chosen network */
export function activeSecret(settings: ReadbackSettings): string {
  return settings.network === "hoppie" ? settings.hoppieLogon.trim() : settings.sayIntentionsKey.trim();
}

/** Problems that prevent connecting, as texts for the user (empty when the settings are usable) */
export function validateSettings(settings: ReadbackSettings): string[] {
  const problems: string[] = [];
  if (activeSecret(settings) === "") {
    problems.push(settings.network === "hoppie" ? "Enter your Hoppie logon code." : "Enter your SayIntentions API key.");
  }
  const callsign = normalizeCallsign(settings.callsign);
  if (callsign.length < 3) {
    problems.push("Enter a callsign of 3 to 8 letters and digits.");
  } else if (!/^[A-Z]/.test(callsign)) {
    problems.push("The callsign must start with a letter.");
  }
  return problems;
}

export function networkConfig(settings: ReadbackSettings): NetworkConfig {
  return settings.network === "hoppie"
    ? hoppieNetwork(activeSecret(settings))
    : sayIntentionsNetwork(activeSecret(settings));
}
