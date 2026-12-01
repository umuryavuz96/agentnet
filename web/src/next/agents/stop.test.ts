import { describe, expect, test } from "bun:test";
import { isStopKey, stopTarget } from "./stop";

describe("stop key", () => {
  const none = { window: null, inspected: null, chat: null, last: null };
  test("a chat window stops its own agent", () => {
    expect(stopTarget({ ...none, window: "reef", inspected: "atlas", last: "mole" })).toBe("reef");
  });
  test("the inspector goes before the chat, the open chat before the last one", () => {
    expect(stopTarget({ ...none, inspected: "atlas", chat: "mole" })).toBe("atlas");
    expect(stopTarget({ ...none, chat: "mole", last: "reef" })).toBe("mole");
    expect(stopTarget({ ...none, last: "reef" })).toBe("reef");
    expect(stopTarget(none)).toBeNull();
  });
  test("only ⌘. or Ctrl-. once", () => {
    expect(isStopKey({ key: ".", metaKey: true })).toBe(true);
    expect(isStopKey({ key: ".", ctrlKey: true })).toBe(true);
    expect(isStopKey({ key: "." })).toBe(false);
    expect(isStopKey({ key: ".", metaKey: true, shiftKey: true })).toBe(false);
    expect(isStopKey({ key: ".", metaKey: true, repeat: true })).toBe(false);
  });
});
