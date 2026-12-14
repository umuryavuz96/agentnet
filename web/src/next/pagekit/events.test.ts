import { describe, expect, test } from "bun:test";
import { EVENT_SOURCES } from "../../../../src/net/eventRules";
(globalThis as { location?: URL }).location ??= new URL("http://page.test/"); // the store imports the page api, which reads the page address
const { filtersOf, freeFields, hitsWord, kindChoices, newRule, routeWhy, rulesOf, sampleOf, sourcesOf, startedBy, withField, withFilters, withSource, eventsOf, pollWhile } = await import("./events");
import type { EventSource } from "./events";
import { timeLabel } from "./eventTime";

const SRC: EventSource[] = sourcesOf({ sources: Object.entries(EVENT_SOURCES).map(([id, s]) => ({ id, ...s })) });
const plane = SRC.find((s) => s.id === "plane")!;

describe("events", () => {
  test("sourcesOf reads the server answer and drops bad rows", () => {
    expect(SRC.map((s) => s.id)).toEqual(Object.keys(EVENT_SOURCES));
    expect(sourcesOf({ sources: [{ id: "x", kinds: ["a", 3] }, { label: "no id" }, null] })).toEqual([{ id: "x", label: "x", kinds: ["a"], where: [] }]);
    expect(sourcesOf(null)).toEqual([]);
  });
  test("a new rule starts at the first source and kind", () => {
    expect(newRule(SRC)).toEqual({ source: "plane", kind: "issue.created" });
    expect(newRule([])).toEqual({ source: "", kind: "" });
  });
  test("kind menu: any, prefix choices, kinds, and the rule's own odd kind", () => {
    const c = kindChoices(plane, "");
    expect(c[0]).toEqual({ value: "*", label: "Any event" });
    expect(c.map((k) => k.value)).toContain("issue.*");
    expect(c.map((k) => k.value)).toContain("comment.*");
    expect(c.map((k) => k.value)).toContain("issue.updated");
    expect(kindChoices(plane, "foo.bar").at(-1)).toEqual({ value: "foo.bar", label: "foo.bar" });
    expect(kindChoices(plane, "issue.*").filter((k) => k.value === "issue.*")).toHaveLength(1);
  });
  test("a new source resets kind and filters", () => {
    const r = withSource({ source: "plane", kind: "issue.*", where: { project: "AGENT" }, prompt: "x" }, SRC.find((s) => s.id === "github")!);
    expect(r).toEqual({ source: "github", kind: "issue.opened", prompt: "x" });
  });
  test("filters: add, change, drop; an empty list drops where", () => {
    let r = withFilters({ source: "plane", kind: "*" }, [["project", "AGENT"]]);
    expect(filtersOf(r)).toEqual([["project", "AGENT"]]);
    expect(freeFields(plane, r)).not.toContain("project");
    expect(freeFields(plane, r)).toContain("state");
    r = withFilters(r, []);
    expect("where" in r).toBe(false);
  });
  test("optional fields leave the rule when empty", () => {
    let r = withField({ source: "plane", kind: "*" }, "perHour", 10);
    expect(r.perHour).toBe(10);
    r = withField(r, "perHour", undefined);
    expect("perHour" in r).toBe(false);
    expect("prompt" in withField({ source: "a", kind: "b", prompt: "x" }, "prompt", "")).toBe(false);
  });
  test("rulesOf copies and ignores a bad value", () => {
    expect(rulesOf(undefined)).toEqual([]);
    expect(rulesOf("x")).toEqual([]);
    expect(rulesOf([{ source: "plane", kind: "a" }, 3])).toEqual([{ source: "plane", kind: "a" }]);
  });
  test("a sample event: a prefix kind becomes a real kind, filters become fields", () => {
    const s = sampleOf({ source: "plane", kind: "issue.*", where: { project: "AGENT" } }, plane);
    expect(s).toMatchObject({ source: "plane", kind: "issue.created", fields: { project: "AGENT" } });
    expect(sampleOf({ source: "plane", kind: "*" }, plane).kind).toBe("issue.created");
    expect(sampleOf({ source: "plane", kind: "issue.updated" }, plane).kind).toBe("issue.updated");
  });
  test("words", () => {
    expect(hitsWord(["a", "b"])).toBe("This hits: a, b");
    expect(hitsWord([])).toBe("This hits no agent");
    expect(hitsWord(["a"], [{ agent: "m", reason: "events[1].where.foo: bad" }])).toBe("This hits: a. m is not checked: events[1].where.foo: bad");
    expect(hitsWord([], [{ agent: "m", reason: "r" }])).toBe("m is not checked: r");
    expect(routeWhy({ agent: "a", state: "skipped", detail: "Hourly limit 6 reached." })).toBe("Hourly limit 6 reached.");
    expect(routeWhy({ agent: "a", state: "ran", detail: "done" })).toBe("");
  });
  test("eventsOf reads rows with routes", () => {
    const e = eventsOf({ events: [{ id: 3, source: "plane", kind: "k", subject: "S", title: "T", url: "", at: 5, routes: [{ agent: "a", state: "queued", detail: "" }] }, { id: "bad" }] });
    expect(e).toHaveLength(1);
    expect(e[0]!.routes[0]!.state).toBe("queued");
  });
  test("Started by event: only while the event is newer than the owner's last message", () => {
    const ev = { event: 412, source: "plane", subject: "AGENT-1141", at: 100 };
    expect(startedBy(ev, 50)).toBe("Started by event 412 (plane AGENT-1141)");
    expect(startedBy(ev, null)).toBe("Started by event 412 (plane AGENT-1141)");
    expect(startedBy(ev, 100)).toBe("");
    expect(startedBy(ev, 200)).toBe("");
    expect(startedBy(ev, undefined)).toBe("");
    expect(startedBy(null, null)).toBe("");
  });
  test("time label: clock today, date and clock before", () => {
    const now = new Date(2026, 11, 13, 12, 0).getTime();
    expect(timeLabel(new Date(2026, 11, 13, 9, 5).getTime(), now)).toBe("09:05");
    expect(timeLabel(new Date(2026, 11, 12, 9, 5).getTime(), now)).toContain("09:05");
    expect(timeLabel(new Date(2026, 11, 12, 9, 5).getTime(), now).length).toBeGreaterThan(5);
  });
});

describe("pollWhile", () => {
  const fake = () => { let f: (() => void) | null = null; let cleared = false; return { timers: { set: (fn: () => void) => { f = fn; return 1; }, clear: () => { cleared = true; f = null; } }, tick: () => f?.(), get cleared() { return cleared; } }; };
  test("loads on each tick while visible", async () => {
    const t = fake(); let n = 0;
    pollWhile(async () => { n++; }, 5000, () => true, t.timers);
    t.tick(); await Promise.resolve(); await Promise.resolve(); t.tick();
    expect(n).toBe(2);
  });
  test("skips a tick while hidden", () => {
    const t = fake(); let n = 0;
    pollWhile(async () => { n++; }, 5000, () => false, t.timers);
    t.tick();
    expect(n).toBe(0);
  });
  test("does not start a second load while one runs", () => {
    const t = fake(); let n = 0;
    pollWhile(() => { n++; return new Promise(() => {}); }, 5000, () => true, t.timers);
    t.tick(); t.tick();
    expect(n).toBe(1);
  });
  test("stop clears the timer", () => {
    const t = fake();
    pollWhile(async () => {}, 5000, () => true, t.timers)();
    expect(t.cleared).toBe(true);
  });
});
