import { describe, expect, it } from "vitest";
import { entryHeading, LogEntry, MessageLog } from "../src/app/MessageLog";

function entry(direction: "in" | "out", text: string): Omit<LogEntry, "id" | "read"> {
  return { kind: "telex", direction, peer: "TST123", text, time: 0 };
}

describe("MessageLog", () => {
  it("keeps the newest first and counts unread incoming entries", () => {
    const log = new MessageLog();
    log.add(entry("in", "ONE"));
    log.add(entry("out", "TWO"));
    log.add(entry("in", "THREE"));
    expect(log.entries.map((e) => e.text)).toEqual(["THREE", "TWO", "ONE"]);
    expect(log.unreadCount).toBe(2);
    expect(log.entries[1].read).toBe(true);
  });

  it("caps the list", () => {
    const log = new MessageLog(3);
    for (let i = 1; i <= 5; i++) log.add(entry("in", `M${i}`));
    expect(log.entries.map((e) => e.text)).toEqual(["M5", "M4", "M3"]);
  });

  it("marks everything read and notifies only on a change", () => {
    const log = new MessageLog();
    const changes: number[] = [];
    log.changed.subscribe((list) => changes.push(list.length));
    log.add(entry("in", "ONE"));
    log.markAllRead();
    log.markAllRead();
    expect(log.unreadCount).toBe(0);
    expect(changes).toEqual([1, 1]);
  });

  it("marks one entry read when the pilot clicks it", () => {
    const log = new MessageLog();
    const changes: number[] = [];
    const one = log.add(entry("in", "ONE"));
    log.add(entry("in", "TWO"));
    log.changed.subscribe(() => changes.push(log.unreadCount));
    expect(log.markRead(one.id)).toBe(true);
    expect(log.markRead(one.id)).toBe(false);
    expect(log.markRead("unknown")).toBe(false);
    expect(log.unreadCount).toBe(1);
    expect(log.entries.map((e) => e.read)).toEqual([false, true]);
    expect(changes).toEqual([1]);
  });

  it("emits each added entry with a unique id", () => {
    const log = new MessageLog();
    const added: LogEntry[] = [];
    log.added.subscribe((e) => added.push(e));
    log.add(entry("in", "ONE"));
    log.add(entry("in", "TWO"));
    expect(added.map((e) => e.text)).toEqual(["ONE", "TWO"]);
    expect(added[0].id).not.toBe(added[1].id);
  });

  it("describes direction, peer and kind", () => {
    const log = new MessageLog();
    expect(entryHeading(log.add(entry("in", "ONE")))).toBe("FROM TST123 · TELEX");
    expect(entryHeading(log.add({ ...entry("out", "TWO"), kind: "pdc", peer: "EGKK" }))).toBe("TO EGKK · CLEARANCE");
  });

  it("updates an entry: moves it to the top, unread again, keeps the rest", () => {
    const log = new MessageLog();
    const one = log.add(entry("in", "ONE"));
    log.add(entry("in", "TWO"));
    log.markAllRead();
    const added: string[] = [];
    log.added.subscribe((e) => added.push(e.text));
    const updated = log.update(one.id, { text: "ONE+", time: 5, cpdlcId: "c1" });
    expect(updated).toMatchObject({ id: one.id, text: "ONE+", time: 5, cpdlcId: "c1", peer: "TST123", read: false });
    expect(log.entries.map((e) => e.text)).toEqual(["ONE+", "TWO"]);
    expect(log.unreadCount).toBe(1);
    expect(added).toEqual(["ONE+"]);
  });

  it("does not update an unknown entry", () => {
    const log = new MessageLog(1);
    const one = log.add(entry("in", "ONE"));
    log.add(entry("in", "TWO"));
    expect(log.update(one.id, { text: "X" })).toBeNull();
    expect(log.entries.map((e) => e.text)).toEqual(["TWO"]);
  });
});
