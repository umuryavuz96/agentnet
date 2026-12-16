import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import type { Env } from "../core/http";
import { LAN, LOOP, asRoot } from "../../test/helpers";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-routing-home-"));
const int = (value: number, min: number, max: number) => ({ value, type: "int", min, max, description: "x" });
const cfg = {
  version: 1,
  points: { scope_step: int(1, 0, 5) },
  usage: { window: { value: "max", type: "enum", options: ["max", "five_hour", "seven_day"], description: "x" }, modes: { careful: { min_pct: int(60, 1, 89) }, eco: { min_pct: int(80, 1, 89) }, reserve: { min_pct: int(90, 90, 100) } } },
};
let d = "";
beforeEach(() => {
  d = mkdtempSync(join(tmpdir(), "routing-"));
  process.env.AGENTNET_ROUTING_FILE = join(d, "model-routing.json"); process.env.AGENTNET_USAGE_FILE = join(d, "none.json");
  process.env.USAGE_GUARD_FILE = join(d, "none2.json"); process.env.USAGE_OVERRIDE_FILE = join(d, "none3"); process.env.AGENTNET_ROUTING_LOG = join(d, "log.jsonl");
  process.env.AGENTNET_USAGE_LIMIT_FILE = join(d, "usage-limit.json"); process.env.AGENTNET_SETTINGS_LOG = join(d, "settings.jsonl");
  writeFileSync(process.env.AGENTNET_ROUTING_FILE, JSON.stringify(cfg, null, 2));
});
afterEach(() => {
  for (const k of ["AGENTNET_ROUTING_FILE", "AGENTNET_USAGE_FILE", "USAGE_GUARD_FILE", "USAGE_OVERRIDE_FILE", "AGENTNET_ROUTING_LOG", "AGENTNET_USAGE_LIMIT_FILE", "AGENTNET_SETTINGS_LOG"]) delete process.env[k];
  rmSync(d, { recursive: true, force: true });
});

/** raw: no token (the loopback-guard checks, run with AGENTNET_PANEL_LOGIN=off); else every call carries root.token. */
async function app(raw = false) {
  const { routingRoutes } = await import("./routing");
  const api = new Hono<Env>(); routingRoutes(api); const a = new Hono<Env>(); a.route("/api/v1", api); return raw ? a : asRoot(a);
}
const put = (changes: unknown, headers: Record<string, string> = {}) => ({ method: "PUT", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify({ changes }) });

test("read: fields, mode normal, usage unknown without a usage file", async () => {
  const j = await (await (await app()).request("/api/v1/agent-routing", {}, LAN)).json() as { fields: { path: string }[]; mode: { mode: string; windows: unknown[] }; error: string | null };
  expect(j.error).toBeNull();
  expect(j.fields.map((f) => f.path)).toContain("usage.modes.eco.below_h");
  expect(j.fields.map((f) => f.path)).not.toContain("usage.modes.eco.min_pct");
  expect(j.mode.mode).toBe("normal"); expect(j.mode.windows).toEqual([]);
});
test("write: needs root, validates, backs up", async () => {
  process.env.AGENTNET_PANEL_LOGIN = "off"; // the loopback guard under test now exists only behind this house flag
  const a = await app(true);
  expect((await a.request("/api/v1/agent-routing", put({}, { "X-Forwarded-For": "10.0.0.5" }), LOOP)).status).toBe(403);
  expect((await a.request("/api/v1/agent-routing", put({ "usage.modes.eco.below_h": 0.7 }), LAN)).status).toBe(403);
  expect((await a.request("/api/v1/agent-routing", put({ "usage.modes.reserve.min_pct": 85 }), LOOP)).status).toBe(400);
  expect((await a.request("/api/v1/agent-routing", put({ "usage.modes.eco.below_h": 1.2 }), LOOP)).status).toBe(400); // eco cut must stay under the careful cut
  expect((await a.request("/api/v1/agent-routing", put({ "usage.modes.eco.below_h": 0.7 }), LOOP)).status).toBe(200);
  expect(JSON.parse(readFileSync(process.env.AGENTNET_ROUTING_FILE!, "utf8")).usage.modes.eco.below_h.value).toBe(0.7);
  expect(readdirSync(d).some((n) => n.includes(".bak-agentnet-"))).toBe(true);
});
test("a missing config answers with an error field, not a crash", async () => {
  rmSync(process.env.AGENTNET_ROUTING_FILE!);
  const j = await (await (await app()).request("/api/v1/agent-routing", {}, LAN)).json() as { error: string | null; fields: unknown[] };
  expect(j.error).not.toBeNull(); expect(j.fields).toEqual([]);
});

// ---------- per-window stop lines ----------
const now = () => Date.now() / 1000;
const usage = (five: number, week: number) => writeFileSync(process.env.AGENTNET_USAGE_FILE!, JSON.stringify({ last: { fetchedAt: now(), windows: [
  { key: "five_hour", pct: five, resetsAt: now() + 3600, hours: 5 }, { key: "seven_day", pct: week, resetsAt: now() + 86400, hours: 168 }] } }));
const lines = (five: number, week: number) => { const c = structuredClone(cfg) as any; delete c.usage.modes.reserve.min_pct; c.usage.modes.reserve.five_hour = int(five, 50, 99); c.usage.modes.reserve.seven_day = int(week, 50, 99); writeFileSync(process.env.AGENTNET_ROUTING_FILE!, JSON.stringify(c)); };
const putLines = (b: unknown) => ({ method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) });

test("migration: an old single reserve.min_pct becomes both window lines, and no field is locked", async () => {
  const { readConfig, stopLines, fieldsOf } = await import("./routing");
  const c = readConfig()!;
  expect(c.usage.modes.reserve.min_pct).toBeUndefined();
  expect(stopLines(c)).toMatchObject({ five_hour: 90, seven_day: 90, source: "config", override: null });
  const f = fieldsOf(c).filter((x) => x.path.startsWith("usage.modes.reserve."));
  expect(f.map((x) => [x.path, x.value, x.min, x.max, x.locked])).toEqual([["usage.modes.reserve.five_hour", 90, 50, 99, undefined], ["usage.modes.reserve.seven_day", 90, 50, 99, undefined]]);
  const none = structuredClone(cfg) as any; delete none.usage.modes.reserve; writeFileSync(process.env.AGENTNET_ROUTING_FILE!, JSON.stringify(none));
  expect(stopLines(readConfig())).toMatchObject({ five_hour: 95, seven_day: 95 }); // default
});
test("each window stops at its own line", async () => {
  const { usageModeLater } = await import("./routing");
  lines(95, 97);
  usage(96, 10); expect(await usageModeLater()).toMatchObject({ mode: "reserve", stoppedBy: "five_hour" });
  usage(60, 96); expect(await usageModeLater()).toMatchObject({ mode: "eco", stoppedBy: null }); // 96 is under the weekly 97 (little room left, so eco)
  usage(60, 97); expect(await usageModeLater()).toMatchObject({ mode: "reserve", stoppedBy: "seven_day" });
  lines(50, 99); usage(50, 10); expect(await usageModeLater()).toMatchObject({ mode: "reserve", stoppedBy: "five_hour" }); // no 90 floor any more
});
test("stop-lines: a stale or partial source shows no old percentage and gives the reason and the age", async () => {
  process.env.AGENTNET_PANEL_LOGIN = "off";
  const a = await app(), get = async () => await (await a.request("/api/v1/usage/stop-lines", {}, LAN)).json() as any;
  usage(41, 12);
  expect(await get()).toMatchObject({ accountError: null, planWindows: ["five_hour", "seven_day"] });
  expect((await get()).windows.map((w: any) => w.pct)).toEqual([41, 12]);
  const read = Math.floor(now()) - 5 * 3600; // floor: rounding up would make the age just under 5 h
  writeFileSync(process.env.AGENTNET_USAGE_FILE!, JSON.stringify({ last: { fetchedAt: read, windows: [{ key: "five_hour", pct: 41, resetsAt: now() + 3600 }] } }));
  let g = await get();
  expect([g.windows, g.readAt, g.stoppedBy]).toEqual([[], read, null]);
  expect(g.accountError).toContain("5 h ago");
  writeFileSync(process.env.AGENTNET_USAGE_FILE!, JSON.stringify({ last: { fetchedAt: now(), windows: [{ key: "seven_day", pct: 12, resetsAt: now() + 3600 }] } }));
  g = await get();
  expect(g.windows.map((w: any) => w.key)).toEqual(["seven_day"]);
  expect(g.accountError).toContain("5-hour");
  delete process.env.AGENTNET_PANEL_LOGIN;
});
test("usage-limit.json overrides both lines until it expires, clamped 50-99", async () => {
  const { usageModeLater, stopLines } = await import("./routing");
  lines(95, 95); usage(70, 10);
  writeFileSync(process.env.AGENTNET_USAGE_LIMIT_FILE!, JSON.stringify({ limit: 60, until: now() + 3600, why: "test" }));
  expect(await usageModeLater()).toMatchObject({ mode: "reserve", stoppedBy: "five_hour", stop: { five_hour: 60, seven_day: 60, source: "override", override: { limit: 60, why: "test" } } });
  writeFileSync(process.env.AGENTNET_USAGE_LIMIT_FILE!, JSON.stringify({ limit: 20, until: now() + 3600 }));
  expect(stopLines().five_hour).toBe(50);
  writeFileSync(process.env.AGENTNET_USAGE_LIMIT_FILE!, JSON.stringify({ limit: 60, until: now() - 1 }));
  expect(await usageModeLater()).toMatchObject({ mode: "normal", stop: { five_hour: 95, source: "config", override: null } }); // 70% with 1 h of 5 left: H 1.3
});
test("stop-lines API: root only, validates 50-99, backs up, writes the new shape, logs the change", async () => {
  process.env.AGENTNET_PANEL_LOGIN = "off";
  const raw = await app(true), a = await app();
  expect((await raw.request("/api/v1/usage/stop-lines", {}, LAN)).status).toBe(403);
  expect((await raw.request("/api/v1/usage/stop-lines", putLines({ five_hour: 70 }), LAN)).status).toBe(403);
  for (const bad of [{ five_hour: 49 }, { seven_day: 100 }, { five_hour: 70.5 }, { weekly: 70 }, {}, { five_hour: "70" }]) expect((await a.request("/api/v1/usage/stop-lines", putLines(bad), LAN)).status).toBe(400);
  const r = await a.request("/api/v1/usage/stop-lines", putLines({ five_hour: 70 }), LAN);
  expect(r.status).toBe(200);
  expect(await r.json()).toMatchObject({ saved: { five_hour: 70, seven_day: 90 }, lines: { five_hour: 70, seven_day: 90, source: "config" }, min: 50, max: 99 });
  const file = JSON.parse(readFileSync(process.env.AGENTNET_ROUTING_FILE!, "utf8"));
  expect(file.usage.modes.reserve.min_pct).toBeUndefined();
  expect([file.usage.modes.reserve.five_hour.value, file.usage.modes.reserve.seven_day.value]).toEqual([70, 90]);
  expect(readdirSync(d).some((n) => n.includes(".bak-agentnet-"))).toBe(true);
  const log = JSON.parse(readFileSync(process.env.AGENTNET_SETTINGS_LOG!, "utf8").trim().split("\n").pop()!);
  expect(log.changes).toEqual({ "usage.modes.reserve.five_hour": { from: 90, to: 70 } });
  writeFileSync(process.env.AGENTNET_USAGE_LIMIT_FILE!, JSON.stringify({ limit: 99, until: now() + 60, why: "x" }));
  const g = await (await a.request("/api/v1/usage/stop-lines", {}, LAN)).json() as any;
  expect([g.saved.five_hour, g.lines.five_hour, g.lines.source]).toEqual([70, 99, "override"]);
  delete process.env.AGENTNET_PANEL_LOGIN;
});

test("a file of the old score system: the hours settings come from the shipped file, the user's values and own roles stay, a save writes only what differs", async () => {
  const c0 = structuredClone(cfg) as any, file = process.env.AGENTNET_ROUTING_FILE!;
  c0.bands = { value: [{ max_score: null, model: "fable", effort: "high" }] };
  c0.roles = { designer: { points: 4, writes: true, light: true, description: "mine", min_model: "fable" }, mine: { points: 1, writes: true, light: true, description: "my own role" } };
  c0.usage.modes.careful.opus_min_score = { value: 10 }; c0.usage.modes.eco = { below_h: { value: 0.7 } };
  writeFileSync(file, JSON.stringify(c0));
  const { readConfig, fieldsOf, saveChanges, shippedRouting } = await import("./routing");
  const c = readConfig()!, paths = fieldsOf(c).map((f) => f.path);
  expect(c.complexity).toEqual(shippedRouting().complexity); // the new system needs no line in the user's file
  expect([c.points, c.bands, c.usage.modes.careful.opus_min_score]).toEqual([undefined, undefined, undefined]);
  expect(c.usage.modes.eco.below_h.value).toBe(0.7); // the user's own value stays
  expect(c.roles.designer).toEqual({ light: true, description: "mine" }); // the shipped designer is not light: the user's value stays
  expect(c.roles.mine).toEqual({ light: true, description: "my own role" });
  expect(paths).toContain("complexity.priority"); expect(paths.filter((x) => /points|min_model|bands|score|expect/.test(x))).toEqual([]);
  expect(() => saveChanges({ "complexity.priority": "fast" })).toThrow(/one of cost, balance, quality/);
  saveChanges({ "complexity.priority": "quality" });
  const saved = JSON.parse(readFileSync(file, "utf8"));
  expect(saved.complexity).toEqual({ priority: { value: "quality" } }); // not a copy of the shipped block: a later default reaches every key the user did not change
  expect([saved.points, saved.bands]).toEqual([undefined, undefined]);
  expect(saved.usage.modes.eco.below_h).toEqual({ value: 0.7 }); expect(saved.roles.designer.light).toBe(true); expect(saved.roles.mine).toEqual(c.roles.mine);
  const again = readConfig()!;
  expect(again.complexity.priority.value).toBe("quality"); expect(again.complexity.weights).toEqual(shippedRouting().complexity.weights); expect(again.roles.mine).toEqual(c.roles.mine);
});

test("tiers (AGENT-1289): migrate() maps an old user file keyed by Claude alias to tiers; the shipped file is keyed by tier and has provider_order", async () => {
  const { migrate, readConfig, shippedRouting, TIERS } = await import("./routing");
  expect(TIERS).toEqual(["small", "medium", "big", "top"]);
  const m = migrate({ complexity: { cost: { value: { haiku: 0.5, opus: 2 } }, fail_rate: { haiku: 0.9, opus: 0.6 }, default: { value: { model: "opus", effort: "low" } } },
    usage: { modes: { eco: { builder_max_model: { value: "opus" }, light_model: "fable" } } } });
  expect(m.complexity.cost.value).toEqual({ small: 0.5, big: 2 }); expect(m.complexity.fail_rate).toEqual({ small: 0.9, big: 0.6 });
  expect(m.complexity.default.value).toEqual({ tier: "big", effort: "low" });
  expect(m.usage.modes.eco.builder_max_model.value).toBe("big"); expect(m.usage.modes.eco.light_model).toBe("top");
  const s = shippedRouting();
  for (const k of ["cost", "fail_rate"]) for (const t of Object.keys(s.complexity[k].value)) expect(TIERS as readonly string[]).toContain(t);
  expect(TIERS).toContain(s.complexity.default.value.tier); expect(s.usage.modes.eco.builder_max_model.options).toEqual(TIERS);
  expect(Array.isArray(s.provider_order.value)).toBe(true);
  const c0 = structuredClone(cfg) as any; c0.usage.modes.eco = { builder_max_model: { value: "opus" } }; c0.complexity = { cost: { value: { haiku: 0.4, sonnet: 1, opus: 3 } } };
  writeFileSync(process.env.AGENTNET_ROUTING_FILE!, JSON.stringify(c0));
  const c = readConfig()!;
  expect(c.usage.modes.eco.builder_max_model.value).toBe("big"); expect(c.complexity.cost.value).toEqual({ small: 0.4, medium: 1, big: 3 });
});

test("decisions carry the routed model and flag an explicit override", async () => {
  writeFileSync(process.env.AGENTNET_ROUTING_LOG!, [
    { ts: "t1", agent: "designer-1", model: "sonnet", routed: "fable", warnings: ["explicit model overrode routing: fable -> sonnet"], reason: "x" },
    { ts: "t2", agent: "backend-1", model: "sonnet", routed: "sonnet", warnings: [], reason: "y" },
  ].map((x) => JSON.stringify(x)).join("\n") + "\n");
  const { decisions } = await import("./routing");
  const [b, a] = decisions();
  expect(a).toMatchObject({ routed: "fable", override: "fable -> sonnet" });
  expect(b).toMatchObject({ routed: "sonnet", override: null });
});

// ---------- usage modes from the pace ratio H = (stop - used) / (stop x hours_left / window_hours) ----------
const week = (pct: number, hoursLeft: number | null) => writeFileSync(process.env.AGENTNET_USAGE_FILE!, JSON.stringify({ last: { fetchedAt: now(), windows: [
  { key: "seven_day", pct, resetsAt: hoursLeft === null ? null : now() + hoursLeft * 3600, hours: 168 }] } }));
const hOf = (m: any, key = "seven_day") => m.paces.find((p: any) => p.key === key);
const CHECKS: [string, number, number, number, string][] = [
  ["67% with 20.15 h left", 67, 20.15, 2.46, "normal"], ["day 1, 10%", 10, 144, 1.04, "normal"], ["day 3, 60%", 60, 96, 0.64, "eco"],
  ["day 5, 60%", 60, 48, 1.29, "normal"], ["day 6, 80%", 80, 24, 1.11, "normal"], ["day 6.5, 92%", 92, 12, 0.44, "eco"],
];
for (const [name, pct, left, h, mode] of CHECKS) test(`pace ratio (week, stop 95): ${name} -> H ${h} ${mode}`, async () => {
  const { usageModeLater } = await import("./routing");
  lines(95, 95); week(pct, left);
  const m = await usageModeLater(); expect(m.mode as string).toBe(mode); expect(hOf(m).h).toBeCloseTo(h, 2); expect(hOf(m).hoursLeft).toBeCloseTo(left, 1);
  expect(m.cuts).toEqual({ careful: 1, eco: 0.8 });
});
test("pace ratio: careful between the cuts, the strictest window wins, the stop line is reserve", async () => {
  const { usageModeLater } = await import("./routing");
  lines(95, 95); week(50, 84); // 45 / 47.5 = 0.947
  expect(await usageModeLater()).toMatchObject({ mode: "careful" });
  writeFileSync(process.env.AGENTNET_USAGE_FILE!, JSON.stringify({ last: { fetchedAt: now(), windows: [
    { key: "five_hour", pct: 80, resetsAt: now() + 3600, hours: 5 }, { key: "seven_day", pct: 10, resetsAt: now() + 86400 * 5, hours: 168 }] } }));
  const m = await usageModeLater(); expect(m.mode).toBe("eco"); expect(hOf(m, "five_hour").mode).toBe("eco"); expect(hOf(m).mode).toBe("normal"); // 5 h: 15 / 19 = 0.79
  week(95, 100); expect(await usageModeLater()).toMatchObject({ mode: "reserve", stoppedBy: "seven_day" });
});
test("pace ratio edges: no reset time or no hours left never divide by zero", async () => {
  const { usageModeLater } = await import("./routing");
  lines(95, 95);
  week(80, null); let m = await usageModeLater(); expect(m.mode).toBe("normal"); expect(hOf(m).h).toBeNull(); // no reset time: no pace to judge, the stop line still applies
  week(94, 0.001); m = await usageModeLater(); expect(m.mode).toBe("normal"); expect(Number.isFinite(hOf(m).h)).toBe(true); // a minute from the reset
  week(96, 0.001); expect((await usageModeLater()).mode).toBe("reserve");
  rmSync(process.env.AGENTNET_USAGE_FILE!, { force: true }); expect(await usageModeLater()).toMatchObject({ mode: "normal", windows: [], paces: [] }); // stale or missing usage: normal
});
test("migration: the fixed careful/eco % lines and the pace block become the two H cuts", async () => {
  const { readConfig } = await import("./routing");
  const old = structuredClone(cfg) as any; old.usage.pace = { enabled: { value: true, type: "bool", description: "x" } };
  writeFileSync(process.env.AGENTNET_ROUTING_FILE!, JSON.stringify(old));
  const c = readConfig()!;
  expect(c.usage.modes.careful.min_pct).toBeUndefined(); expect(c.usage.modes.eco.min_pct).toBeUndefined(); expect(c.usage.pace).toBeUndefined();
  expect([c.usage.modes.careful.below_h.value, c.usage.modes.eco.below_h.value]).toEqual([1, 0.8]);
  const kept = structuredClone(old); kept.usage.modes.careful.below_h = { value: 1.1, type: "float", min: 0.1, max: 5, description: "x" };
  writeFileSync(process.env.AGENTNET_ROUTING_FILE!, JSON.stringify(kept));
  expect(readConfig()!.usage.modes.careful.below_h.value).toBe(1.1); // a saved cut stays
});

// G647: the usage mode is one reading that holds no loop. Callers share a run; a change of config or lines shows at once.
test("the usage mode: callers share one picker run, no route runs it synchronously, a new line shows at once", async () => {
  process.env.AGENTNET_PANEL_LOGIN = "off";
  const { usageModeLater } = await import("./routing");
  const a = await app();
  lines(95, 95); usage(60, 10);
  const sync = spyOn(Bun, "spawnSync"), later = spyOn(Bun, "spawn");
  const picks = (s: { mock: { calls: unknown[] } }) => s.mock.calls.filter((c) => JSON.stringify(c).includes("--mode-json")).length;
  try {
    const [x, y] = await Promise.all([usageModeLater(), usageModeLater()]);
    expect([x.mode, y.mode]).toEqual([x.mode, x.mode]);
    expect(picks(later)).toBe(1);
    expect((await usageModeLater()).mode).toBe(x.mode);
    expect(picks(later)).toBe(1); // inside the short cache
    expect((await a.request("/api/v1/agent-routing", {}, LOOP)).status).toBe(200);
    expect((await a.request("/api/v1/usage/stop-lines", {}, LOOP)).status).toBe(200);
    expect(picks(sync)).toBe(0);
    lines(50, 99);
    expect(await usageModeLater()).toMatchObject({ mode: "reserve", stoppedBy: "five_hour" });
    writeFileSync(process.env.AGENTNET_USAGE_LIMIT_FILE!, JSON.stringify({ limit: 99, until: now() + 3600 }));
    expect((await usageModeLater()).stoppedBy).toBeNull();
  } finally { sync.mockRestore(); later.mockRestore(); delete process.env.AGENTNET_PANEL_LOGIN; }
});

test("hour bands carry tiers without deprecated model aliases", async () => {
  const { usageModeLater, readConfig } = await import("./routing");
  const m = await usageModeLater(readConfig(), 1e9);
  expect(m.bands.map((b) => b.tier)).toEqual(["small", "medium", "medium", "big", "big"]);
  for (const bs of Object.values(m.limits)) for (const b of bs) expect(b).not.toHaveProperty("model");
});

test("decision log joins the final provider and model to the matching pick", async () => {
  writeFileSync(process.env.AGENTNET_ROUTING_LOG!, [
    { id: "one", ts: "t1", tier: "medium", model: "sonnet", agent: "one" },
    { id: "two", ts: "t2", tier: "big", model: "opus", agent: "two" },
  ].map((x) => JSON.stringify(x)).join("\n") + "\n");
  writeFileSync(process.env.AGENTNET_ROUTING_LOG! + ".final", JSON.stringify({ pick_id: "one", final: { provider: "other", model: "real-model", account: "main", from: "router", tier: "big" } }) + "\n");
  const { decisions } = await import("./routing");
  expect(decisions()).toHaveLength(2);
  expect(decisions()[1]).toMatchObject({ tier: "big", provider: "other", model: "real-model", from: "router" });
  expect(decisions()[0]).toMatchObject({ tier: "big", provider: null, model: "" });
});
