// AGENT-1260: each runtime's catalog says which efforts each model supports; the launch passes the pick only where the model has levels.
import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-effort-"));
const { Database } = await import("bun:sqlite");
const { useDatabase } = await import("../core/db");
const { EFFORTS } = await import("../net/routing");
const { runtimes, resolveRuntime, runtimeViews } = await import("./index");
const { effortError, effortFor, modelEfforts } = await import("./modelInfo");
const { startFirst } = await import("../net/providerStart");
useDatabase(new Database(":memory:"));
(await import("../net/store"))._reset(); // the launch record table, as the full run has it

const kind = (k: string) => resolveRuntime({ provider: k });
describe("the catalog: efforts per model", () => {
  test("every listed value comes from EFFORTS, on every runtime", () => {
    for (const rt of runtimes()) for (const m of rt.models()) { for (const e of m.efforts ?? []) expect(EFFORTS).toContain(e); if (m.effortTop) expect(EFFORTS).toContain(m.effortTop); }
  });
  test("claude: opus has levels, haiku has none", () => {
    const rt = kind("claude-code");
    expect(modelEfforts(rt, "claude-opus-5-5")!.length).toBeGreaterThan(2);
    expect(modelEfforts(rt, "claude-sonnet-5-5")!.length).toBeGreaterThan(0);
    expect(modelEfforts(rt, "claude-haiku-5-5")).toEqual([]);
  });
  test("codex: every listed model has levels", () => {
    const rt = kind("codex"), ids = rt.models().filter((m) => m.id);
    expect(ids.length).toBeGreaterThan(0);
    for (const m of ids) expect(modelEfforts(rt, m.id!)!.length).toBeGreaterThan(0);
  });
  test("antigravity: model variants allow the session's thought-level effort", () => {
    const rt = kind("antigravity");
    for (const m of rt.models().filter((x) => x.id)) expect(modelEfforts(rt, m.id!)).toEqual(["low", "medium", "high", "xhigh", "max"]);
  });
  test("an unknown model or no model is null: the router decides", () => {
    expect(modelEfforts(kind("claude-code"), "")).toBeNull(); expect(modelEfforts(kind("claude-code"), "gpt-9")).toBeNull();
  });
  test("the registry view carries the list of each model", () => {
    for (const v of runtimeViews()) for (const m of v.models) expect(Array.isArray(m.efforts)).toBe(true);
  });
});
describe("effortError and effortFor", () => {
  const rt = kind("antigravity"), cl = kind("claude-code");
  test("Antigravity exposes effort values for the ACP thought-level option", () => {
    expect(effortError(rt, "gemini-4-hydrogen-high", "high")).toBeNull();
    expect(effortFor(rt, "gemini-4-hydrogen-high", "high")).toBe("high");
    expect(modelEfforts(rt, "gemini-4-hydrogen-high")).toEqual(["low", "medium", "high", "xhigh", "max"]);
  });
  test("a level the model lacks is refused with the list; a listed level and no effort pass", () => {
    const own = { ...cl, models: () => [{ match: "m", id: "m", efforts: ["low", "high"] }] };
    expect(effortError(own, "m", "max")).toContain("low, high");
    expect(effortError(own, "m", "high")).toBeNull(); expect(effortError(own, "m", "")).toBeNull(); expect(effortError(own, "", "max")).toBeNull();
  });
  test("the router's pick is clamped to the nearest listed level at or below it, else the lowest", () => {
    const own = { ...cl, models: () => [{ match: "m", id: "m", efforts: ["low", "medium", "high"] }] };
    expect(effortFor(own, "m", "max")).toBe("high"); expect(effortFor(own, "m", "xhigh")).toBe("high"); expect(effortFor(own, "m", "medium")).toBe("medium");
    const up = { ...cl, models: () => [{ match: "m", id: "m", efforts: ["high", "max"] }] };
    expect(effortFor(up, "m", "low")).toBe("high");
    expect(effortFor(own, "zzz", "max")).toBe("max");
  });
});
describe("the launch line", () => {
  const plan = (model: string, effort: string) => ({ name: "a", job: "j", boss: "root", url: "http://x", tokenFile: "/t", mod: "", soulFile: "", model, effort, permissionMode: "", settings: "", leanFile: "", leanChrome: "", channel: "", channelFlag: "", extraArgs: [], compactWindow: "", configDir: "/c", project: "/p", firstPrompt: "hi", session: "s", lang: "" });
  test("claude passes --effort, codex passes -c model_reasoning_effort", () => {
    const c = kind("claude-code").launch(plan("claude-opus-5-5", "high")).argv, x = kind("codex").launch(plan("gpt-6-luna", "high")).argv;
    expect(c[c.indexOf("--effort") + 1]).toBe("high");
    expect(x).toContain("model_reasoning_effort=high");
  });
  test("startFirst passes the picked effort for codex", async () => {
    let got = "";
    const rt = { ...kind("codex"), prepareConfig: async () => ({ dir: "/c", own: true, enabled: [], mcpServers: [] }), launch: (p: { effort: string }) => { got = p.effort; return { argv: ["codex"], env: {} }; }, start: async () => ({ state: "done" as const }) };
    const r = await startFirst({ id: "a#1", name: "a", tokenFile: "/t", job: "j", boss: "root", model: "gpt-6-luna", effort: "xhigh", cwd: "/p", by: "t" }, rt as never);
    expect(r).toEqual({ state: "done" }); expect(got).toBe("xhigh");
  });
  test("startFirst passes the picked effort for Antigravity's thought-level setting", async () => {
    let got = "x";
    const rt = { ...kind("antigravity"), prepareConfig: async () => ({ dir: "/c", own: true, enabled: [], mcpServers: [] }), launch: (p: { effort: string }) => { got = p.effort; return { argv: ["agy"], env: {} }; }, start: async () => ({ state: "done" as const }) };
    await startFirst({ id: "b#1", name: "b", tokenFile: "/t", job: "j", boss: "root", model: "gemini-4-hydrogen-high", effort: "high", cwd: "/p", by: "t" }, rt as never);
    expect(got).toBe("high");
  });
});
