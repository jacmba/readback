import { RawMessage } from "./types";

/** Result of parsing a connect.html response body. */
export type ParsedResponse =
  | {
      kind: "ok";
      /** Messages with the structure {[id] FROM type {packet}} (poll, peek) */
      messages: RawMessage[];
      /** Top-level brace groups that are not messages (e.g. ping or inforeq payloads), braces removed */
      groups: string[];
      /** Everything after "ok", trimmed */
      body: string;
    }
  | { kind: "error"; reason: string }
  | { kind: "invalid"; text: string };

/**
 * Splits text into its top-level brace groups. Braces nest; text between groups is ignored. Returns null when the
 * braces do not balance (truncated response).
 */
export function splitBraceGroups(text: string): string[] | null {
  const groups: string[] = [];
  let depth = 0;
  let start = -1;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "{") {
      if (depth === 0) start = i + 1;
      depth++;
    } else if (c === "}") {
      if (depth === 0) return null;
      depth--;
      if (depth === 0) groups.push(text.substring(start, i));
    }
  }
  return depth === 0 ? groups : null;
}

/** Content of one message group: "[id] FROM type {packet}" */
const MESSAGE_RE = /^\s*(?:(\d+)\s+)?(\S+)\s+([A-Za-z]+)\s+\{([\s\S]*)\}\s*$/;

/**
 * Parses the response of connect.html: "ok", "ok {...} {...}" or "error {reason}". Packets may contain spaces and
 * nested braces. Never throws.
 */
export function parseResponse(text: string): ParsedResponse {
  const trimmed = text.trim();
  const lower = trimmed.toLowerCase();

  if (/^error(\s|$)/.test(lower)) {
    const rest = trimmed.substring(5).trim();
    const groups = splitBraceGroups(rest);
    const reason = groups && groups.length > 0 ? groups.join(" ").trim() : rest;
    return { kind: "error", reason: reason || "unknown error" };
  }

  if (/^ok(\s|$)/.test(lower)) {
    const body = trimmed.substring(2).trim();
    if (body === "") return { kind: "ok", messages: [], groups: [], body };
    const groups = splitBraceGroups(body);
    if (groups === null) return { kind: "invalid", text: trimmed };
    if (groups.length === 0) return { kind: "ok", messages: [], groups: [], body };
    const messages: RawMessage[] = [];
    const others: string[] = [];
    for (const group of groups) {
      const m = MESSAGE_RE.exec(group);
      if (m) {
        const message: RawMessage = { from: m[2], type: m[3].toLowerCase(), packet: m[4] };
        if (m[1] !== undefined) message.serverId = parseInt(m[1], 10);
        messages.push(message);
      } else {
        others.push(group);
      }
    }
    return { kind: "ok", messages, groups: others, body };
  }

  return { kind: "invalid", text: trimmed };
}
