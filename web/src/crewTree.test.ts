import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { beforeAll, afterAll } from "bun:test";
import { claudeRuntime } from "../../src/runtime/claude";
import { modelCatalog } from "../../src/runtime/modelInfo";
import { setCatalog } from "./next/agents/agent";
import { buildCrew, crewState, modelName, flatCount, splitCrew } from "./crewTree";
import type { AgentRow } from "./net";

const CM = claudeRuntime().mark!; // the mark the runtime declares: the web only passes it on
beforeAll(() => setCatalog(modelCatalog(claudeRuntime()))); afterAll(() => setCatalog([]));

const row = (name: string, boss: string | null, o: Partial<AgentRow> = {}) => ({ id: name, name, boss, life: "live", state: "idle", ...o }) as unknown as AgentRow;
const R: Record<string, AgentRow> = { lead: row("lead", "root"), a: row("a", "lead"), b: row("b", "a"), c: row("c", "root"), z: row("z", "z") };
const of = (n: string) => R[n] ?? null;

test("lead on top, members by boss link, orphans under the lead", () => {
  const t = buildCrew(["b", "a", "c", "lead"], "lead", of);
  expect(t.length).toBe(1); expect(t[0].name).toBe("lead");
  expect(t[0].kids.map((k) => k.name)).toEqual(["a", "c"]);
  expect(t[0].kids[0].kids.map((k) => k.name)).toEqual(["b"]);
  expect(flatCount(t)).toBe(4);
});
test("boss loop and self boss do not hang or drop a member", () => {
  const L = { x: row("x", "y"), y: row("y", "x"), z: R.z };
  const t = buildCrew(["x", "y", "z"], null, (n) => (L as Record<string, AgentRow>)[n] ?? null);
  expect(flatCount(t)).toBe(3);
});
test("no lead: forest by name; member without a row is off", () => {
  const t = buildCrew(["q", "c"], null, of);
  expect(t.map((n) => n.name)).toEqual(["c", "q"]); expect(t[1].state).toBe("off");
});
test("state and model names", () => {
  expect(crewState(row("a", null, { state: "working" }))).toBe("working");
  expect(crewState(row("a", null, { life: "gone" }))).toBe("done");
  expect(crewState(row("a", null, { reported: { blockedOn: "x" } as AgentRow["reported"] }))).toBe("blocked");
});
test("retired member (no row) keeps its last known boss", () => {
  const t = buildCrew(["lead", "a", "w"], "lead", (n) => (n === "w" ? null : of(n)), { w: "a" });
  expect(t[0].name).toBe("lead"); expect(t[0].kids.map((k) => k.name)).toEqual(["a"]); expect(t[0].kids[0].kids.map((k) => k.name)).toEqual(["w"]);
});

test("modelName: a versioned Anthropic model shows family and version, with the mark of its runtime", () => {
  expect(modelName("claude-opus-5-5")).toEqual({ text: "Opus 5.5", mark: CM });
  expect(modelName("claude-sonnet-5-5")).toEqual({ text: "Sonnet 5.5", mark: CM });
  expect(modelName("claude-haiku-5-5")).toEqual({ text: "Haiku 5.5", mark: CM });
});

test("modelName: fable is a family, a trailing date is not a version", () => {
  expect(modelName("claude-fable-5-2")).toEqual({ text: "Fable 5.2", mark: CM });
  expect(modelName("claude-haiku-4-5-20251001")).toEqual({ text: "Haiku 4.5", mark: CM });
  expect(modelName("claude-haiku-4-5-20251001[1m]")).toEqual({ text: "Haiku 4.5", mark: CM });
  expect(modelName("fable")).toEqual({ text: "Fable", mark: CM });
});

test("modelName: an alias shows the family only, no invented number", () => {
  expect(modelName("sonnet")).toEqual({ text: "Sonnet", mark: CM });
  expect(modelName("opus")).toEqual({ text: "Opus", mark: CM });
});

test("modelName: the context suffix is dropped, an unknown model has no mark", () => {
  expect(modelName("claude-opus-5-5[1m]")).toEqual({ text: "Opus 5.5", mark: CM });
  expect(modelName("gpt-5")).toEqual({ text: "gpt-5", mark: null });
  expect(modelName("")).toBeNull();
  expect(modelName(null)).toBeNull();
});

test("splitCrew: live reports of a retired boss move up, so every live person stays in the tree", () => {
  const { live, off } = splitCrew(buildCrew(["lead", "a", "b"], "lead", (n) => (n === "a" ? null : of(n)), { a: "lead" }));
  expect(live.map((n) => n.name)).toEqual(["lead"]);
  expect(live[0]!.kids.map((n) => n.name)).toEqual(["b"]);
  expect(off.map((n) => n.name)).toEqual(["a"]);
});

test("one tree component draws the connector lines; People and Plans have no copy", () => {
  const src = (f: string) => readFileSync(new URL(`./components/${f}`, import.meta.url), "utf8");
  for (const f of ["AgentnetCrewRows.vue", "AgentnetTeamPanel.vue"]) {
    expect(src(f)).toContain("<TreeList");
    expect(src(f)).not.toContain("li.sub::before");
  }
  // a line down to the next sibling, and an elbow that reaches up over the row gap to the boss
  expect(src("TreeList.vue")).toContain("li:not(:last-child)::after");
  expect(src("TreeList.vue")).toContain("top:calc(-1 * var(--tl-gap))");
});

test("modelName: the mark comes from the row or the catalog, not from the id text", () => {
  expect(modelName("claude-opus-5-5", { id: "claude-opus-5-5", label: "opus 5.5", family: "opus", vendor: "acme" })?.mark).toBeNull();
  expect(modelName("zed-1", { id: "zed-1", label: "zed 1", family: "zed", vendor: "anthropic", mark: CM })?.mark).toEqual(CM);
  setCatalog([]);
  try { expect(modelName("claude-opus-5-5")).toEqual({ text: "claude-opus-5-5", mark: null }); } finally { setCatalog(modelCatalog(claudeRuntime())); }
});
