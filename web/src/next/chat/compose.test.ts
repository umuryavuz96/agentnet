import { describe, expect, test } from "bun:test";
import { LIMIT, byteCount, cutsTurn, keyAction, offLine, placeholder, recall, sendTitle, showsQueueHint, type Turn } from "./compose";

const box = { sendKey: "enter" as const, caretAtStart: true, caretAtEnd: true, empty: true, browsing: false };
const busy: Turn = { working: true, isRoot: false, mode: "you" };

describe("keys", () => {
  test("Return sends, Shift Return adds a line, ⌘Return sends now", () => {
    expect(keyAction({ key: "Enter" }, box)).toBe("send");
    expect(keyAction({ key: "Enter", shiftKey: true }, box)).toBeNull();
    expect(keyAction({ key: "Enter", metaKey: true }, box)).toBe("send-now");
  });
  test("with ⌘Return to send, Return adds a line and ⌘Return only sends", () => {
    expect(keyAction({ key: "Enter" }, { ...box, sendKey: "mod" })).toBeNull();
    expect(keyAction({ key: "Enter", metaKey: true }, { ...box, sendKey: "mod" })).toBe("send");
  });
  test("keys belong to an input method while it composes", () => {
    expect(keyAction({ key: "Enter", isComposing: true }, box)).toBeNull();
  });
  test("Up recalls from an empty box, Down walks back", () => {
    expect(keyAction({ key: "ArrowUp" }, box)).toBe("older");
    expect(keyAction({ key: "ArrowUp" }, { ...box, empty: false })).toBeNull();
    expect(keyAction({ key: "ArrowDown" }, { ...box, browsing: true })).toBe("newer");
    expect(keyAction({ key: "ArrowDown" }, box)).toBeNull();
  });
  test("recall walks and returns to the draft", () => {
    expect(recall(["b", "a"], -1, "d", true)).toEqual({ at: 0, text: "b" });
    expect(recall(["b", "a"], 1, "d", true)).toBeNull();
    expect(recall(["b", "a"], 0, "d", false)).toEqual({ at: -1, text: "d" });
    expect(recall(["b", "a"], -1, "d", false)).toBeNull();
  });
});

describe("sending", () => {
  test("Queue stops the turn only on send now; Interrupt always", () => {
    expect(cutsTurn(busy, "queue", false)).toBe(false);
    expect(cutsTurn(busy, "queue", true)).toBe(true);
    expect(cutsTurn(busy, "interrupt", false)).toBe(true);
  });
  test("never for root, a message or an idle agent", () => {
    expect(cutsTurn({ ...busy, isRoot: true }, "interrupt", true)).toBe(false);
    expect(cutsTurn({ ...busy, mode: "message" }, "interrupt", true)).toBe(false);
    expect(cutsTurn({ ...busy, working: false }, "interrupt", true)).toBe(false);
  });
  test("words", () => {
    expect(placeholder(null, "you", "web", busy, "queue")).toBe("Message web as you");
    expect(placeholder(null, "you", "web", busy, "interrupt")).toBe("Message web (stops the turn first)");
    expect(placeholder(null, "message", "web", busy, "queue")).toBe("Message web as root");
    expect(offLine("web", true)).toBe("web is closed");
    expect(offLine("web", false)).toBeNull();
    expect(sendTitle("you", "info", "enter", false)).toBe("Send it as you (Return)");
    expect(sendTitle("message", "task", "mod", false)).toBe("Send as a task message from root (⌘Return)");
    expect(sendTitle("you", "info", "enter", true)).toBe("Saving the picture");
  });
  test("queue hint", () => {
    expect(showsQueueHint(busy, "enter", "queue")).toBe(true);
    expect(showsQueueHint(busy, "mod", "queue")).toBe(false);
    expect(showsQueueHint(busy, "enter", "interrupt")).toBe(false);
  });
  test("the byte count shows only near the limit", () => {
    expect(byteCount("hi")).toBe(0);
    expect(byteCount("é".repeat(LIMIT / 2))).toBe(LIMIT);
  });
});
