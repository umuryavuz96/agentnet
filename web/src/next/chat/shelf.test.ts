import { describe, expect, test } from "bun:test";
import type { BgRow, Check, Job, Step } from "../../net";
import { depth, foldPins, jobPin, moreLine, shelfPins } from "./shelf";

const check = (id: number, createdAt: number, over: Partial<Check> = {}): Check => ({
  id, agent: "web", team: null, project: null, question: "?", detail: null, createdBy: "web", createdAt,
  state: "pending", options: [], answer: null, answerTone: null, note: null, resolvedAt: null, ...over,
});
const run = (id: string, startedAt: number, over: Partial<BgRow> = {}): BgRow => ({ id, kind: "shell", label: id, state: "running", startedAt, endedAt: null, ...over });
const step = (n: number, status: Step["status"], over: Partial<Step> = {}): Step => ({
  n, text: `step ${n}`, origin: "brief", originMsg: null, status, evidence: [], addedAt: 1, ...over,
});
const job = (steps: Step[], over: Partial<Job> = {}): Job => ({
  id: 1, goal: null, brief: null, openedBy: "root", openedAt: 100, closedAt: null, outcome: null, plan: steps.length, steps, ...over,
});

describe("job pin", () => {
  const steps = [step(1, "done"), step(2, "active", { activatedAt: 150 }), step(3, "pending")];
  test("the step in work, half a step of fill", () => {
    const p = jobPin(job(steps), 0, true, null)!;
    expect([p.state, p.title, p.number, p.total, p.fill]).toEqual(["working", "step 2", 2, 3, 0.5]);
    expect(p.openedAt).toBe(100);
  });
  test("waiting with an ask, idle when not working", () => {
    expect(jobPin(job(steps), 1, true, null)!.state).toBe("waiting");
    expect(jobPin(job(steps), 0, false, null)!.state).toBe("idle");
  });
  test("a done job is full and says Done", () => {
    const p = jobPin(job([step(1, "done"), step(2, "done")], { closedAt: 200, outcome: "done" }), 0, false, null)!;
    expect([p.state, p.title, p.number, p.fill]).toEqual(["done", "Done", 2, 1]);
  });
  test("a blocked job names the step it stopped in and why", () => {
    const p = jobPin(job([step(1, "done"), step(2, "dropped", { unfinished: true, activatedAt: 150, reason: "no key" })], { closedAt: 200, outcome: "blocked" }), 0, false, null)!;
    expect([p.state, p.title, p.number, p.fill]).toEqual(["stopped", "Step 2 stopped: no key", 2, 0.75]);
  });
  test("gone once the owner speaks after the close", () => {
    const j = job([step(1, "done")], { closedAt: 200, outcome: "done" });
    expect(jobPin(j, 0, false, 201)).toBeNull();
    expect(jobPin(j, 0, false, 199)).not.toBeNull();
  });
  test("no pin without a plan, for an old task list, or a dropped job", () => {
    expect(jobPin(null, 0, true, null)).toBeNull();
    expect(jobPin(job([step(1, "active")], { legacy: true }), 0, true, null)).toBeNull();
    expect(jobPin(job([step(1, "dropped")]), 0, true, null)).toBeNull();
    expect(jobPin(job([step(1, "done")], { closedAt: 2, outcome: "dropped" }), 0, true, null)).toBeNull();
  });
});

describe("shelf order", () => {
  test("asks newest first, then running work newest first, then the plan", () => {
    const pin = jobPin(job([step(1, "active")]), 0, true, null);
    const pins = shelfPins("web", [check(1, 10), check(2, 20), check(3, 30, { agent: "other" }), check(4, 40, { state: "answered" })],
      [run("old", 1), run("new", 5), run("ended", 9, { state: "done", endedAt: 10 })], pin);
    expect(pins.map((p) => p.key)).toEqual(["ask:2", "ask:1", "run:new", "run:old", "job"]);
  });
  test("over three pins, the running ones fold; asks and plan stay", () => {
    const pin = jobPin(job([step(1, "active")]), 0, true, null);
    const pins = shelfPins("web", [check(1, 10)], [run("a", 3), run("b", 2), run("c", 1)], pin);
    const f = foldPins(pins, false);
    expect(f.shown.map((p) => p.key)).toEqual(["ask:1", "run:a", "job"]);
    expect(moreLine(f.more)).toBe("2 more pins · b, c");
    expect(foldPins(pins, true).more).toEqual([]);
    expect(foldPins(pins.slice(0, 3), false).more).toEqual([]);
  });
});

describe("shelf depth", () => {
  test("the top sheet is narrowest, the front one full width and darkest", () => {
    expect([0, 1, 2].map((i) => depth(i, 3, false).inset)).toEqual([10, 5, 0]);
    expect([0, 1, 2].map((i) => Number(depth(i, 3, false).darken.toFixed(2)))).toEqual([0, 0.14, 0.28]);
    expect([0, 1, 2].map((i) => depth(i, 3, false).z)).toEqual([1, 2, 3]);
  });
  test("an open sheet is full width", () => {
    expect(depth(0, 3, true).inset).toBe(0);
  });
});

describe("light shelf", () => {
  test("light sheets stay lighter than the page, dark keeps the full step", async () => {
    const css = await Bun.file(`${import.meta.dir}/../tokens.css`).text();
    const [dark, light] = css.split(':root[data-theme="light"]{') as [string, string];
    const num = (block: string, name: string) => Number(block.match(new RegExp(`${name}:([.\\d]+)`))![1]);
    const level = (block: string, token: string) => parseInt(block.match(new RegExp(`${token}:#([0-9a-f]{2})`))![1]!, 16);
    expect(num(dark, "--an-sheet-veil")).toBe(1);
    const front = level(light, "--an-card") * (1 - depth(2, 3, false).darken * num(light, "--an-sheet-veil"));
    expect(front).toBeGreaterThan(level(light, "--an-bg"));
  });
});

test("a sign-in it needs stands after the questions and before the work that runs (AGENT-1084)", () => {
  const need = { kind: "mcp-sign-in", what: "docs", why: "", action: "", button: "open-terminal", at: 1, by: "check" } as const;
  const pins = shelfPins("web", [check(1, 10)], [run("a", 3)], null, undefined, [], [need]);
  expect(pins.map((p) => p.key)).toEqual(["ask:1", "need:mcp-sign-in docs", "run:a"]);
  expect(foldPins([...pins, ...shelfPins("web", [], [run("b", 2)], null)], false).shown.map((p) => p.key)).toContain("need:mcp-sign-in docs");
});
