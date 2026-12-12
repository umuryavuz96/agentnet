import { describe, expect, test } from "bun:test";
import type { BgRow } from "../../net";
import { shelfPins } from "./shelf";
import { applyJob, atEnd, follows, ENDED_MAX, KEEP, latestLine, logLines, shelfRows, shown, type JobEvent, type ShellJob } from "./tail";

const ev = (over: Partial<JobEvent> = {}): JobEvent => ({ id: "bg:a", label: "serve", startedAt: 1000, state: "running", exit: null, endedAt: null, ...over });
const out = (lines: string[], partial = "", reset = false) => ({ output: { reset, lines, partial } });
const row = (id: string, startedAt: number, over: Partial<BgRow> = {}): BgRow => ({ id, kind: "shell", label: id, state: "running", startedAt, endedAt: null, ...over });
const jobs = (...j: ShellJob[]) => new Map(j.map((x) => [x.id, x]));

describe("a job's lines", () => {
  test("appended with keys that stay; the open line takes the next key and keeps it once it ends", () => {
    let j = applyJob(undefined, ev(out(["one"], "tw", true)));
    expect(logLines(j)).toEqual([{ n: 0, text: "one" }, { n: 1, text: "tw" }]);
    j = applyJob(j, ev(out(["two", "three"])));
    expect(logLines(j)).toEqual([{ n: 0, text: "one" }, { n: 1, text: "two" }, { n: 2, text: "three" }]);
  });
  test("a state-only event keeps the lines; a reset drops them; only the newest are kept", () => {
    let j = applyJob(undefined, ev(out(Array.from({ length: KEEP + 5 }, (_, i) => `l${i}`), "", true)));
    expect([j.lines.length, j.lines[0]!.text]).toEqual([KEEP, "l5"]);
    j = applyJob(j, ev({ state: "done", exit: 0, endedAt: 2000 }));
    expect([j.state, j.lines.length]).toEqual(["done", KEEP]);
    j = applyJob(j, ev(out(["fresh"], "", true)));
    expect(j.lines.map((l) => l.text)).toEqual(["fresh"]);
  });
  test("the latest line skips blank ones and prefers the open line", () => {
    expect(latestLine(undefined)).toBe("");
    expect(latestLine(applyJob(undefined, ev(out(["a", "b", "  "]))))).toBe("b");
    expect(latestLine(applyJob(undefined, ev(out(["a"], "42 %"))))).toBe("42 %");
  });
});

describe("what a card says", () => {
  const of = (e: Partial<JobEvent>, over: Partial<BgRow> = {}) => shown(row("bg:a", 1000, over), applyJob(undefined, ev(e)));
  test("running counts; every ended state does not", () => {
    expect(of({})).toEqual({ state: "running", word: "", tone: "run", ticking: true, ranMs: null });
    expect(of({ state: "done", exit: 0, endedAt: 5000 })).toEqual({ state: "done", word: "exit 0", tone: "ok", ticking: false, ranMs: 4000 });
    expect(of({ state: "failed", exit: 2, endedAt: 2000 })).toMatchObject({ word: "exit 2", tone: "bad", ranMs: 1000 });
    expect(of({ state: "killed", endedAt: 2000 })).toMatchObject({ word: "stopped", ticking: false });
    expect(of({ state: "stopped", endedAt: 2000 })).toEqual({ state: "stopped", word: "stopped", tone: "off", ticking: false, ranMs: null });
    expect(of({ state: "orphaned" })).toEqual({ state: "orphaned", word: "orphaned", tone: "warn", ticking: false, ranMs: null });
  });
  test("a row first heard of at its end shows no time, not 0 ms", () => {
    expect(of({ state: "done", exit: 0, endedAt: 1000 }).ranMs).toBeNull();
  });
  test("before the feed speaks the row decides; a lost row is stopped", () => {
    expect(shown(row("bg:a", 1), undefined).state).toBe("running");
    expect(shown(row("bg:a", 1, { state: "killed", lost: true, endedAt: 9 }), undefined)).toMatchObject({ state: "stopped", ticking: false });
  });
});

describe("shell cards on the shelf", () => {
  const ended = (id: string, at: number) => row(id, at - 1, { state: "done", endedAt: at });
  test("an ended shell job stays until the owner speaks; unknown until the thread is loaded", () => {
    const rows = [ended("bg:a", 100)];
    expect(shelfRows(rows, new Map(), undefined)).toEqual([]);
    expect(shelfRows(rows, new Map(), null).map((r) => r.id)).toEqual(["bg:a"]);
    expect(shelfRows(rows, new Map(), 99).map((r) => r.id)).toEqual(["bg:a"]);
    expect(shelfRows(rows, new Map(), 101)).toEqual([]);
  });
  test("other background kinds leave when they end", () => {
    expect(shelfRows([row("sa:1", 1, { kind: "subagent", state: "done", endedAt: 2 }), row("bg:m", 3, { kind: "monitor" })], new Map(), null).map((r) => r.id)).toEqual(["bg:m"]);
  });
  test("the feed's state wins over a row still marked running", () => {
    const j = applyJob(undefined, ev({ state: "stopped", endedAt: 50 }));
    expect(shelfRows([row("bg:a", 1)], jobs(j), 60)).toEqual([]);
    expect(shelfRows([row("bg:a", 1)], jobs(j), 40)).toHaveLength(1);
  });
  test("a job whose row is gone still has its card, and an orphaned one counts as live", () => {
    const j = applyJob(undefined, ev({ state: "orphaned" }));
    expect(shelfRows([], jobs(j), 10_000)).toEqual([{ id: "bg:a", kind: "shell", label: "serve", state: "killed", startedAt: 1000, endedAt: null }]);
    expect(shelfPins("web", [], [], null, { jobs: jobs(j), ownerAt: null })).toMatchObject([{ key: "run:bg:a", kind: "run", job: { state: "orphaned" } }]);
  });
  test("only the newest ended ones are kept; order is by start", () => {
    const rows = [row("bg:live", 5), ...[1, 2, 3, 4, 5].map((n) => ended(`bg:${n}`, n * 100))];
    expect(shelfRows(rows, new Map(), null).map((r) => r.id)).toEqual(["bg:5", "bg:4", "bg:3", "bg:live"]);
    expect(ENDED_MAX).toBe(3);
  });
});

test("the log follows only from its end", () => {
  expect(atEnd({ scrollTop: 768, scrollHeight: 1000, clientHeight: 232 })).toBe(true);
  expect(atEnd({ scrollTop: 700, scrollHeight: 1000, clientHeight: 232 })).toBe(false);
});

test("following survives lines and a smaller box; only the reader's own scroll changes it", () => {
  const box = (scrollTop: number, clientHeight = 232) => ({ scrollTop, scrollHeight: 1000, clientHeight });
  expect(follows(true, box(750), 750)).toBe(true); // not touched, though no longer at the end
  expect(follows(true, box(768, 180), 768)).toBe(true); // the window shrank
  expect(follows(false, box(0), 0)).toBe(false);
  expect(follows(true, box(400), 768)).toBe(false); // scrolled up
  expect(follows(false, box(768), 0)).toBe(true); // back at the end
});
