import { describe, expect, test } from "bun:test";
import { notifyView, testWords, type NotifyState } from "./notify";

const on: NotifyState = { supported: true, running: true, lastLook: { at: 1, http: 200 }, shown: 0, lastShownAt: null, lastError: null };
describe("notification state row", () => {
  test("working: On", () => expect(notifyView(on)).toMatchObject({ tone: "ok", word: "On" }));
  test("each way it can be silent has its own word", () => {
    expect(notifyView(null).word).toBe("Unknown");
    expect(notifyView({ ...on, supported: false }).word).toBe("Not supported");
    expect(notifyView({ ...on, lastError: "denied" })).toMatchObject({ tone: "bad", word: "Blocked" });
    expect(notifyView({ ...on, running: false }).word).toBe("Not watching");
    expect(notifyView({ ...on, lastLook: null }).word).toBe("Starting");
    expect(notifyView({ ...on, lastLook: { at: 1, http: null } }).word).toBe("Server not answering");
    expect(notifyView({ ...on, lastLook: { at: 1, http: 401 } }).word).toBe("Signed out");
    expect(notifyView({ ...on, lastLook: { at: 1, http: 500 } }).word).toBe("Server error");
  });
  test("a system refusal wins over a healthy look", () => expect(notifyView({ ...on, lastError: "x" }).word).toBe("Blocked"));
  test("the test button's words", () => {
    expect(testWords({ ok: true })).toContain("Sent");
    expect(testWords({ ok: false, error: "nope" })).toBe("nope");
  });
});
