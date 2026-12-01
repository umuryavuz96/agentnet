import { expect, test } from "bun:test";
import type { AgentRow, Job } from "../../net";
import { activeStep, contextLine, elapsed, family, modelText, planOf, runningBg, stateColor, stateWord, stepMinutes, stepWindow, tokensText, usd } from "./agent";

const job = (steps: [number, string, string][]) => ({ id: 3, goal: "", brief: null, openedAt: 0, closedAt: null, outcome: null, plan: null, steps: steps.map(([n, text, status]) => ({ n, text, status, evidence: [] })) }) as unknown as Job;

test("state words and colours", () => {
  expect(stateWord({ life: "starting", state: "idle" })).toBe("Starting");
  expect(stateWord({ life: "stopping", state: "working" })).toBe("Stopping");
  expect(stateWord({ life: "live", state: "waiting" })).toBe("Needs you");
  expect(stateColor({ life: "live", state: "blocked" })).toBe("var(--an-bad)");
  expect(stateColor({ life: "gone", state: "working" })).toBe("var(--an-muted)");
});

test("an agent waiting on background work says so in the working tone", () => {
  const a = { life: "live", state: "working", waitingOn: "Waiting on 1 shell" } as const;
  expect(stateWord(a)).toBe("Waiting on 1 shell");
  expect(stateColor(a)).toBe("var(--an-on)");
});

test("the plan counts the current job without dropped steps, and names the active step", () => {
  const a = { jobs: [job([[1, "a", "done"]]), job([[1, "a", "done"], [2, "b", "active"], [3, "c", "dropped"], [4, "d", "pending"]])] };
  expect(planOf(a)).toEqual({ done: 1, total: 3 });
  expect(activeStep(a)).toMatchObject({ id: "3.2", text: "b" });
  expect(planOf({ jobs: [] })).toBeNull();
  expect(activeStep({})).toBeNull();
});

test("figures", () => {
  expect(tokensText(812)).toBe("812");
  expect(tokensText(299_600)).toBe("300k");
  expect(tokensText(1_000_000)).toBe("1.0M");
  expect(tokensText(1_250_000)).toBe("1.25M");
  expect(contextLine({ context: { tokens: 114_000, window: 1_000_000, pct: 11.4 }, compactWindow: 300_000 })).toBe("38% of 300k");
  expect(contextLine({ context: null })).toBeNull();
  expect(family("claude-opus-5-5")).toBe("opus");
  expect(modelText("claude-opus-5-5")).toBe("opus 5.5");
  expect(modelText("gpt")).toBe("gpt");
  expect(usd(3.456)).toBe("$3.46"); expect(usd(1234.4)).toBe("$1,234");
  expect(elapsed(0, 45_000)).toBe("45s");
  expect(elapsed(0, 191_000)).toBe("3m 11s");
  expect(elapsed(0, 12_540_000)).toBe("3h 29m");
  expect(runningBg({ bg: [{ id: "1", kind: "shell", label: "x", state: "done", startedAt: 0 }, { id: "2", kind: "subagent", label: "y", state: "running", startedAt: 0 }] })?.id).toBe("2");
});

test("the popover shows the steps around the active one", () => {
  const a = { jobs: [job([[1, "a", "done"], [2, "b", "done"], [3, "x", "dropped"], [4, "c", "active"], [5, "d", "pending"], [6, "e", "pending"]])] };
  const w = stepWindow(a)!;
  expect([w.before, w.steps.map((s) => s.n), w.after]).toEqual([1, [2, 4, 5], 1]);
  expect(stepWindow({ jobs: [job([[1, "a", "done"]])] })!.steps.map((s) => s.n)).toEqual([1]);
  expect(stepWindow({})).toBeNull();
  expect(stepMinutes({ n: 1, text: "", status: "done", evidence: [], activatedAt: 0, closedAt: 20_000 })).toBe(1);
  expect(stepMinutes({ n: 1, text: "", status: "active", evidence: [], activatedAt: 0 })).toBeNull();
});
