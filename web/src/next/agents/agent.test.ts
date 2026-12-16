import { expect, test } from "bun:test";
import { computed, reactive } from "vue";
import type { AgentRow, Job } from "../../net";
import { claudeRuntime } from "../../../../src/runtime/claude";
import { modelCatalog } from "../../../../src/runtime/modelInfo";
import { catalogFamilies, familySlot, modelInfoOf, setCatalog, activeStep, contextLine, runsNow, startWord, elapsed, family, liveCount, modelText, planOf, runningBg, stateColor, stateWord, stepMinutes, stepWindow, tokensText, usd } from "./agent";

const job = (steps: [number, string, string][]) => ({ id: 3, goal: "", brief: null, openedAt: 0, closedAt: null, outcome: null, plan: null, steps: steps.map(([n, text, status]) => ({ n, text, status, evidence: [] })) }) as unknown as Job;

test("state words and colours", () => {
  expect(stateWord({ life: "starting", state: "idle" })).toBe("Starting");
  expect(stateWord({ life: "stopping", state: "working" })).toBe("Stopping");
  expect(stateWord({ life: "gone", state: "idle" })).toBe("Closed"); // an ended session is not stopping
  expect(stateWord({ life: "failed", state: "idle" })).toBe("Failed");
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

const row = (name: string, life: string) => ({ name, life }) as Pick<AgentRow, "name" | "life">;

test("the live chip follows spawn, close and gone without a reload", () => {
  const agents = reactive<Record<string, Pick<AgentRow, "name" | "life">>>({ a: row("a", "live"), b: row("b", "live") });
  const chip = computed(() => liveCount(agents));
  expect(chip.value).toBe(2);
  agents.c = row("c", "starting"); // spawn
  expect(chip.value).toBe(3);
  agents.b.life = "gone"; // a patch: layoutKey does not change, the chip must
  expect(chip.value).toBe(2);
  agents.a.life = "failed";
  expect(chip.value).toBe(1);
  delete agents.c; // a gone frame
  expect(chip.value).toBe(0);
});

test("a sleeping agent reads Asleep, in the idle colour", () => {
  expect(stateWord({ life: "live", state: "idle", asleepAt: 1 })).toBe("Asleep");
  expect(stateWord({ life: "live", state: "idle", asleepAt: 1, presence: { state: "stopped" } as AgentRow["presence"] })).toBe("Stopped"); // no message wakes it
  expect(stateWord({ life: "gone", state: "idle", asleepAt: 1 })).toBe("Closed");
  expect(stateColor({ life: "live", state: "idle" })).toBe("var(--an-muted)");
});

test("AGENT-1176: a live row that sleeps or that the owner stopped does not run: its button is Start, not Restart", () => {
  expect(runsNow({ life: "live", asleepAt: null })).toBe(true);
  expect(runsNow({ life: "starting" })).toBe(true);
  expect(runsNow({ life: "live", asleepAt: 5 })).toBe(false);
  expect(runsNow({ life: "gone" })).toBe(false);
  expect(runsNow(undefined)).toBe(false);
  expect(startWord(true)).toBe("Restart"); expect(startWord(false)).toBe("Start");
});

test("modelInfoOf: the row's modelInfo wins; no modelInfo reads the id the same way as before", () => {
  const info = { id: "claude-opus-5-5", label: "opus 5.5", family: "opus" };
  expect(modelInfoOf("claude-opus-5-5", info)).toBe(info);
  expect(modelInfoOf("claude-opus-5-5", { ...info, id: "other" })).toEqual(info);
  expect(modelInfoOf("claude-opus-5-5", { id: "claude-opus-5-5", label: "Zed", family: "z" })?.label).toBe("Zed");
  const ID: [string, string, string][] = [
    ["claude-opus-5-5", "opus 5.5", "opus"], ["claude-sonnet-5", "sonnet 5", "sonnet"], ["claude-haiku-4-5-20251001", "haiku 4.5", "haiku"],
    ["claude-fable-5-2", "fable 5.2", "fable"], ["opus", "opus", "opus"], ["claude-opus-5-5[1m]", "opus 5.5", "opus"], ["gpt", "gpt", "gpt"], ["gpt-5", "gpt-5", "gpt"],
  ];
  for (const [id, label, fam] of ID) { expect(modelText(id)).toBe(label); expect(family(id)).toBe(fam); }
  expect(modelInfoOf(null)).toBeNull();
});

test("catalog: the adapter's rows give vendor, family and hue slot to an id with no row of its own", () => {
  setCatalog([]);
  expect(modelInfoOf("claude-opus-5-5")?.vendor).toBeUndefined();
  expect(catalogFamilies()).toEqual([]);
  setCatalog(modelCatalog(claudeRuntime()));
  try {
    expect(modelInfoOf("claude-opus-5-5")).toEqual({ id: "claude-opus-5-5", label: "opus 5.5", family: "opus", vendor: "anthropic", mark: claudeRuntime().mark });
    expect(modelInfoOf("fable")).toEqual({ id: "fable", label: "fable", family: "fable", vendor: "anthropic", mark: claudeRuntime().mark });
    expect(modelInfoOf("gpt-5")?.vendor).toBeUndefined();
    expect(catalogFamilies()).toEqual(["opus", "fable", "sonnet", "haiku"]);
    expect([familySlot("opus"), familySlot("fable"), familySlot("sonnet"), familySlot("haiku"), familySlot("mythos"), familySlot("gpt")]).toEqual([0, 1, 2, 3, null, null]);
  } finally { setCatalog([]); }
});

test("routed audit drops the picker alias while retaining tier and final result", async () => {
  const { auditText } = await import("./agent");
  expect(auditText("mode=eco tier=medium model=sonnet effort=medium\nfinal=other/actual tier=medium from=router")).toBe("mode=eco tier=medium effort=medium\nfinal=other/actual tier=medium from=router");
});
