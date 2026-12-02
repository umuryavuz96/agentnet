import { beforeAll, describe, expect, test } from "bun:test";
import { takeLists } from "../../lists";
import { customBody, customErrors, failedText, failingList, failingText, groupHooks, hookSections, promptWait, tilde, timeText, type HookInfo } from "./hooks";

const h = (o: Partial<HookInfo>): HookInfo => ({ id: "1", source: "agentnet", plugin: null, readOnly: false, event: "Stop", matcher: null, command: "x", script: "x", timeout: 10, enabled: true, name: "a", about: "", log: null, runs: 0, failures: 0, avgMs: null, p95Ms: null, lastAt: null, recent: [], ...o });

// What the server sends as `events` and `matcherEvents` (src/net/hook-templates.ts).
beforeAll(() => takeLists({ events: ["SessionStart", "UserPromptSubmit", "PreToolUse", "PermissionRequest", "PostToolUse", "Notification", "Stop", "StopFailure", "SubagentStop", "PreCompact", "SessionEnd"], matcherEvents: ["PreToolUse", "PostToolUse", "PermissionRequest"] }));

describe("hooks", () => {
  test("one row per hook across events", () => {
    const g = groupHooks([h({ id: "1", event: "Stop", log: "l", runs: 2, avgMs: 100, p95Ms: 200 }), h({ id: "2", event: "SessionStart", enabled: false, log: "l", runs: 2, avgMs: 300, p95Ms: 400 })]);
    expect(g).toHaveLength(1);
    expect(g[0]!.events).toEqual(["SessionStart", "Stop"]);
    expect(g[0]!.enabled).toBe(false);
    expect(g[0]!.avgMs).toBe(200);
    expect(timeText(g[0]!)).toBe("400 ms · avg 200 ms of 10 s");
  });
  test("failing first, then logged, then by name", () => {
    const g = groupHooks([h({ name: "b" }), h({ name: "c", log: "l", runs: 1 }), h({ name: "d", log: "l", runs: 1, failures: 1 }), h({ name: "a" })]);
    expect(g.map((x) => x.name)).toEqual(["d", "c", "a", "b"]);
    expect(failedText(g[0]!)).toBe("1 of 1");
    expect(failedText(g[2]!)).toBe("none logged");
  });
  test("a prompt waits for the slowest", () => {
    const g = groupHooks([h({ name: "a", event: "UserPromptSubmit", p95Ms: 50 }), h({ name: "b", event: "UserPromptSubmit", p95Ms: 90, timeout: 5 })]);
    expect(promptWait(g).slow!.name).toBe("b");
    expect(promptWait(g).limit).toBe(5);
  });
  test("form checks and body", () => {
    expect(customErrors({ event: "PreToolUse", matcher: "(", command: "", timeout: 0 })).toHaveProperty("matcher");
    expect(customErrors({ event: "Stop", matcher: "(", command: "ls", timeout: 5 })).toEqual({});
    expect(customBody({ event: "Stop", matcher: "Bash", command: "ls", timeout: 5 }).custom.matcher).toBeNull();
    expect(tilde("/Users/someone/x.sh")).toBe("~/x.sh");
  });
  test("sections by moment, one hook once", () => {
    const g = groupHooks([h({ name: "all", event: "Stop" }), h({ name: "all", event: "PreToolUse" }), h({ name: "b.py", event: "UserPromptSubmit" }), h({ name: "p", source: "plugin", plugin: "p", event: "UserPromptSubmit" }), h({ name: "Zed", event: "UserPromptSubmit" }),
      h({ name: "after", event: "PostToolUse" }), h({ name: "before", event: "PreToolUse" }), h({ name: "end", event: "Stop" }), h({ name: "note", event: "Notification" })]);
    const s = hookSections(g);
    expect(s.map((x) => x.id)).toEqual(["prompt", "every", "tool", "session", "other"]);
    expect(s[0]!.rows.map((r) => r.name)).toEqual(["Zed", "b.py", "p"]);
    expect(s[2]!.rows.map((r) => [r.name, ...r.tags])).toEqual([["before", "Before"], ["after", "After"]]);
    expect(s[3]!.rows[0]!.tags).toEqual(["End"]);
    expect(s[4]!.rows[0]!.tags).toEqual(["Notification"]);
  });
  test("copies of a failing hook read as one line", () => {
    const f = failingList(groupHooks([h({ name: "t", runs: 400, failures: 30, log: "l" }), h({ name: "t", source: "user", runs: 400, failures: 30, log: "l" }), h({ name: "u", runs: 8, failures: 1 })]));
    expect(f.map((x) => [x.name, x.copies])).toEqual([["t", 2], ["u", 1]]);
    expect(failingText(f[0]!)).toBe("30 of 400 runs, 7.5%, in both copies");
  });
});
