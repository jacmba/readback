import { describe, expect, it } from "vitest";
import { parseResponse, splitBraceGroups } from "../src/datalink/response";

describe("parseResponse", () => {
  it("reads a bare ok", () => {
    expect(parseResponse("ok")).toEqual({ kind: "ok", messages: [], groups: [], body: "" });
  });

  it("reads an empty poll (ok with a trailing space)", () => {
    const r = parseResponse("ok ");
    expect(r.kind).toBe("ok");
    if (r.kind === "ok") expect(r.messages).toEqual([]);
  });

  it("reads one cpdlc message with nested packet text", () => {
    const r = parseResponse("ok {LOVV cpdlc {/data2/15//WU/CONTACT @WIEN SOUTH CTR@ @133.80}}");
    expect(r.kind).toBe("ok");
    if (r.kind === "ok") {
      expect(r.messages).toEqual([{ from: "LOVV", type: "cpdlc", packet: "/data2/15//WU/CONTACT @WIEN SOUTH CTR@ @133.80" }]);
    }
  });

  it("reads several messages", () => {
    const r = parseResponse("ok {EGLL telex {HELLO THERE}} {EGLL cpdlc {/data2/1//NE/LOGON ACCEPTED}} {KLM progress {x}}");
    expect(r.kind).toBe("ok");
    if (r.kind === "ok") {
      expect(r.messages.map((m) => [m.from, m.type, m.packet])).toEqual([
        ["EGLL", "telex", "HELLO THERE"],
        ["EGLL", "cpdlc", "/data2/1//NE/LOGON ACCEPTED"],
        ["KLM", "progress", "x"],
      ]);
    }
  });

  it("reads the message id of a peek response", () => {
    const r = parseResponse(
      "ok {10238495 ACA970 cpdlc {/data2/2//Y/REQUEST FL250}} {10238492 ACA224 telex {REQUEST PREDEP CLEARANCE ACA224 A20N TO KBOS}}",
    );
    expect(r.kind).toBe("ok");
    if (r.kind === "ok") {
      expect(r.messages[0]).toEqual({ serverId: 10238495, from: "ACA970", type: "cpdlc", packet: "/data2/2//Y/REQUEST FL250" });
      expect(r.messages[1].serverId).toBe(10238492);
    }
  });

  it("keeps nested braces and line breaks in the packet", () => {
    const r = parseResponse("ok {EDDF telex {WX {GUSTS 30KT}\nNEXT {A {B}}}} {EDDF telex {second}}");
    expect(r.kind).toBe("ok");
    if (r.kind === "ok") {
      expect(r.messages).toHaveLength(2);
      expect(r.messages[0].packet).toBe("WX {GUSTS 30KT}\nNEXT {A {B}}");
    }
  });

  it("keeps groups that are not messages (inforeq, ping)", () => {
    const r = parseResponse("ok {EDDF 011150Z 24010KT 9999 FEW040 12/05 Q1015}");
    expect(r.kind).toBe("ok");
    if (r.kind === "ok") {
      expect(r.messages).toEqual([]);
      expect(r.groups).toEqual(["EDDF 011150Z 24010KT 9999 FEW040 12/05 Q1015"]);
    }
  });

  it("reads an error with and without braces", () => {
    expect(parseResponse("error {illegal logon code}")).toEqual({ kind: "error", reason: "illegal logon code" });
    expect(parseResponse("error callsign already in use")).toEqual({ kind: "error", reason: "callsign already in use" });
    expect(parseResponse("error")).toEqual({ kind: "error", reason: "unknown error" });
  });

  it("flags unbalanced braces and unknown text as invalid", () => {
    expect(parseResponse("ok {EGLL telex {cut off").kind).toBe("invalid");
    expect(parseResponse("<html>502 Bad Gateway</html>").kind).toBe("invalid");
    expect(parseResponse("okay then").kind).toBe("invalid");
    expect(parseResponse("").kind).toBe("invalid");
  });

  it("does not take a word starting with ok for ok", () => {
    expect(parseResponse("oklahoma").kind).toBe("invalid");
  });
});

describe("splitBraceGroups", () => {
  it("returns null for a stray closing brace", () => {
    expect(splitBraceGroups("} {a}")).toBeNull();
  });
});
