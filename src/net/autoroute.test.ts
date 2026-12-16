import { afterAll, afterEach, beforeEach, expect, setSystemTime, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Database } from "bun:sqlite";

const d = mkdtempSync(join(tmpdir(), "autoroute-"));
beforeEach(() => {
  rmSync(d, { recursive: true, force: true }); mkdirSync(d, { recursive: true });
  setSystemTime(new Date("2026-12-15T12:00:00Z"));
  process.env.AGENTNET_HOME = d;
  process.env.AGENTNET_USAGE_FILE = join(d, "usage.json"); process.env.USAGE_GUARD_FILE = join(d, "none"); process.env.USAGE_OVERRIDE_FILE = join(d, "none2");
  process.env.AGENTNET_USAGE_LIMIT_FILE = join(d, "none3");
});
afterEach(() => { setSystemTime(); process.env.AGENTNET_CLAUDE_BIN = NO_READER; for (const k of ["AGENTNET_HOME", "AGENTNET_USAGE_FILE", "USAGE_GUARD_FILE", "USAGE_OVERRIDE_FILE", "AGENTNET_USAGE_LIMIT_FILE"]) delete process.env[k]; rmSync(d, { recursive: true, force: true }); mkdirSync(d, { recursive: true }); });
afterAll(() => rmSync(d, { recursive: true, force: true }));
const usage = (pct: number) => writeFileSync(join(d, "usage.json"), JSON.stringify({ last: { fetchedAt: Date.now() / 1000, windows: [{ key: "five_hour", pct, resetsAt: Date.now() / 1000 + 2.5 * 3600, hours: 5 }] } }));
const { routeSpawn, RouteBlocked, roleCandidates } = await import("./autoroute");
// No test calls the real reader (test/preload.ts): without reader() it fails and the config's default tier runs.
const NO_READER = process.env.AGENTNET_CLAUDE_BIN!;
/** A stub reader: every piece of the job takes `minutes` (the shipped weights turn 10 into about 0.1 h and 5000 into about 7 h). */
const reader = (minutes: number, pieces = 1) => {
  const bin = join(d, "claude");
  writeFileSync(bin, `#!/bin/sh\ncat > /dev/null\necho '${JSON.stringify({ structured_output: { pieces: Array.from({ length: pieces }, (_, i) => ({ n: i + 1, minutes, new_ground: 1, ambiguity: 1 })), check: 1 }, usage: {}, total_cost_usd: 0 })}'\n`);
  chmodSync(bin, 0o755); process.env.AGENTNET_CLAUDE_BIN = bin;
};
// A brain names its routing role in its own frontmatter (`role:`); the brains folder is the test's own.
const brains = (roles: Record<string, string>) => {
  const b = join(d, "brains"); mkdirSync(b, { recursive: true });
  for (const [n, r] of Object.entries(roles)) writeFileSync(join(b, `${n}.md`), `---\nname: ${n}\nversion: 1\nrole: ${r}\n---\nbody\n`);
  process.env.AGENTNET_BRAINS_DIR = b;
};

test("a spawn gets a model, an effort and an audit line with the hours", async () => {
  usage(10); reader(10);
  const r = await routeSpawn({ name: "backend-1", job: "check a typo", goal: "the typo is gone" });
  expect(r.model).toBe("haiku"); expect(r.effort).toBe("low"); expect(r.audit).not.toMatch(/(?:^|\s)model=/);
  const row = JSON.parse(readFileSync(join(d, "logs", "model-routing.jsonl"), "utf8").trim());
  expect(row.id).toBe(r.pickId); expect(r.pickId).toBeTruthy();
  expect(r.audit).toMatch(/^mode=normal tier=small effort=low hours=0\.\d+ pct=\d+ usage=10 pace=five_hour:1\.79 reason=0\.\d+h in 1 piece, priority balance; risk1 backend$/);
});

test("the hours change the pick; the risk sets a floor under it", async () => {
  usage(10); reader(10);
  const lo = await routeSpawn({ name: "backend-1", job: "a small thing", risk: 0 });
  const floor = await routeSpawn({ name: "backend-1", job: "a small thing", risk: 3 });
  reader(5000);
  const hi = await routeSpawn({ name: "backend-1", job: "a large thing", risk: 0 });
  expect([lo.model, hi.model, floor.model]).toEqual(["haiku", "opus", "opus"]); expect(floor.audit).toContain("floor:risk3>=opus");
});

test("quality priority routes a medium job to terra and a four-hour job to big", async () => {
  const config = join(d, "routing.json");
  writeFileSync(config, JSON.stringify({ complexity: { priority: { value: "quality" } } }));
  process.env.MODEL_ROUTING_FILE = config;
  try {
    usage(85); reader(500);
    const medium = await routeSpawn({ name: "backend-1", job: "medium job", risk: 1 });
    expect(medium.audit).toContain("hours=1.52");
    expect(medium.tier).toBe("big");
    expect(medium.standardTier).toBe("medium");
    const { rankModels } = await import("./rankModels");
    const snapshot = { at: Date.now(), providers: [{ kind: "codex", routingPriority: "balance" as const, connected: true, accounts: [{ id: "main", plan: null, readAt: null, stopped: null, windows: [] }], models: [
      { id: "gpt-6.1-terra", size: "medium" as const, efforts: ["medium"], price: null, slot: 1 },
      { id: "gpt-6.2-sol", size: "big" as const, efforts: ["medium"], price: null, slot: 4 },
    ] }] };
    expect(rankModels({ tier: medium.tier!, standardTier: medium.standardTier, effort: medium.effort ?? null, snapshot, modes: {} })[0]!.model).toBe("gpt-6.1-terra");
    reader(2150);
    const big = await routeSpawn({ name: "backend-1", job: "larger job", risk: 2 });
    expect(big.audit).toContain("hours=4");
    expect(big.standardTier).toBe("big");
  } finally { delete process.env.MODEL_ROUTING_FILE; }
});

test("the reader fails: the default tier runs and the audit line says so", async () => {
  usage(10);
  const r = await routeSpawn({ name: "backend-1", job: "check a typo" });
  expect([r.model, r.effort]).toEqual(["sonnet", "medium"]); expect(r.audit).toMatch(/hours=n\/a pct=n\/a .*reason=reader failed: default; risk1 backend$/);
});

test("explicit model and effort win, and the audit says so", async () => {
  usage(10);
  const r = await routeSpawn({ name: "backend-1", model: "opus", effort: "max" });
  expect(r.model).toBe("opus"); expect(r.effort).toBe("max"); expect(r.audit).toContain("explicit:opus");
});

test("an explicit full model id is kept untouched", async () => {
  usage(10);
  expect((await routeSpawn({ name: "backend-1", model: "claude-opus-5-5" })).model).toBe("claude-opus-5-5");
});

test("explicit soul is kept; the soul line is skipped", async () => {
  usage(10);
  const r = await routeSpawn({ name: "backend-1", soul: "my/soul" });
  expect(r.soul).toBe("my/soul"); expect(r.audit).not.toContain("soul=");
});

test("the default provider at its stop line: a named model is refused, any other spawn keeps its tier and says why", async () => {
  usage(95);
  const r = await routeSpawn({ name: "backend-1" });
  expect(r.reserved).toMatch(/usage reserve: BLOCKED/); expect(r.tier).toBeTruthy(); expect(r.warnings.join()).toContain("usage reserve");
  await expect(routeSpawn({ name: "backend-1", model: "opus" })).rejects.toBeInstanceOf(RouteBlocked);
  await expect(routeSpawn({ name: "backend-1", model: "opus" })).rejects.toThrow(/reserve/);
});

test("each window meets its own stop line: a high week stops a spawn although the 5-hour window is low", async () => {
  writeFileSync(join(d, "usage.json"), JSON.stringify({ last: { fetchedAt: Date.now() / 1000, windows: [{ key: "five_hour", pct: 10, resetsAt: null, hours: 5 }, { key: "seven_day", pct: 96, resetsAt: null, hours: 168 }] } }));
  expect((await routeSpawn({ name: "backend-1" })).reserved).toMatch(/weekly window 96% >= its stop line 95/);
});

test("role candidates: name, trailing dash parts dropped, the brain's role, the job's role, then the default", () => {
  expect(roleCandidates("web-dev-brains-1", "web-dev")).toEqual(["web-dev-brains-1", "web-dev", "web", "backend"]);
  expect(roleCandidates("house-mcp-1", "backend")).toEqual(["house-mcp-1", "house", "backend"]);
  brains({ "ios-dev": "mobile-dev" });
  expect(roleCandidates("merge-color-3", "ios-dev")).toEqual(["merge-color-3", "merge", "mobile-dev", "backend"]);
  expect(roleCandidates("zzz-1", undefined, "map the card")).toEqual(["zzz-1", "web-dev", "backend"]);
  expect(roleCandidates("backend-1")).toEqual(["backend-1", "backend"]); // pick-model.sh drops the -1 itself
});

test("a name that is no role is routed by its stripped name, else its brain, else the default role (never left on the default model)", async () => {
  usage(85); // eco (H 0.21)
  const stripped = await routeSpawn({ name: "web-dev-brains-1", brainName: "web-dev" });
  expect(stripped.audit).toMatch(/^mode=eco tier=medium .* risk1 web-dev(;|$)/);
  const byBrain = await routeSpawn({ name: "house-mcp-1", brainName: "backend" });
  expect(byBrain.audit).toMatch(/^mode=eco tier=medium .* risk1 backend(;|$)/);
  brains({ motion: "designer" });
  const mapped = await routeSpawn({ name: "merge-color-3", brainName: "motion" });
  expect(mapped.audit).toContain("risk1 designer");
  const dflt = await routeSpawn({ name: "zzz-1" });
  expect(dflt.audit).toContain("risk1 backend"); expect(dflt.model).toBeTruthy();
});

test("the default brain adds no role before the job's role: an unknown name with brain generalist routes to a writing role, which eco does not cap to the light model", async () => {
  usage(85); // eco
  brains({ generalist: "researcher" });
  writeFileSync(join(process.env.AGENTNET_BRAINS_DIR!, "index.json"), JSON.stringify({ version: 1, default: "generalist", roles: {} }));
  const job = "Fix director Open after /exit and the empty 2D map";
  expect(roleCandidates("web-director-fix", "generalist", job)).toEqual(["web-director-fix", "web-director", "web", "web-dev", "backend"]);
  const r = await routeSpawn({ name: "web-director-fix", brainName: "generalist", job });
  expect(r.audit).toMatch(/risk1 (web-dev|backend)/); expect(r.model).not.toBe("haiku");
  // a brain that is not the default still names its role
  expect(roleCandidates("zzz-1", "researcher", "check a typo")).toContain("researcher");
});

// ---------- no role floor, brief-derived facts, override warning ----------
const brief = (md: string) => { const f = join(d, `BRIEF-${Math.random().toString(36).slice(2)}.md`); writeFileSync(f, md); return f; };

test("no role sets a model: a small job is a small job for a designer, a creative and a backend", async () => {
  usage(10); reader(10);
  for (const name of ["designer-1", "creative-1", "backend-1"]) {
    const r = await routeSpawn({ name, job: "a small thing", risk: 0 });
    expect(r.model).toBe("haiku"); expect(r.audit).toContain(`risk0 ${name.slice(0, -2)}`); expect(r.audit).not.toContain("role:");
  }
});

test("the model the owner names in the ask wins over the hours", async () => {
  usage(10); reader(10);
  const r = await routeSpawn({ name: "designer-1", job: "a small thing", ask: "do it on opus please" });
  expect(r.model).toBe("opus"); expect(r.audit).toContain("explicit:opus");
});

test("the brief is what the reader reads; without risk and ask the brief gives them, and the decision says which facts it used", async () => {
  usage(10); reader(10, 4);
  const f = brief(`# Brief: fix the payment webhook\n\nOwner (Telegram 1, 2026-12-02): "do this properly".\n\nFiles: src/pay.ts, src/hook.ts, src/db.ts, src/a.ts, test/pay.test.ts.\n\n## Steps\n1. a\n2. b\n3. c\n4. d\n`);
  const r = await routeSpawn({ name: "backend-1", brief: f });
  expect(r.audit).toMatch(/hours=0\.\d+ .*h in 4 pieces, priority balance; risk2 backend/); // "payment" -> risk 2
  expect(r.audit).toContain("floor:risk>=sonnet"); expect(r.model).toBe("sonnet"); // the hours gave haiku; the risk floor lifts it
  expect(r.audit).toMatch(/brief: steps 4, words payment, owner quote/);
  expect(r.audit).not.toContain("expect:"); // the owner's words can name a model; they move no score
});

test("an explicit risk beats the brief's words", async () => {
  usage(10);
  const f = brief(`# Brief\n\nDelete the money table.\n\n## Steps\n1. a\n`);
  const r = await routeSpawn({ name: "backend-1", brief: f, risk: 0 });
  expect(r.audit).toContain("risk0 backend");
});

test("an explicit model that differs from the routed one is logged with a warning", async () => {
  usage(10); reader(10);
  const r = await routeSpawn({ name: "designer-1", job: "a small thing", model: "claude-sonnet-5-5" });
  expect(r.model).toBe("claude-sonnet-5-5");
  expect(r.warnings).toContain("explicit model overrode routing: haiku -> sonnet");
  const same = await routeSpawn({ name: "designer-1", job: "a small thing", model: "haiku" });
  expect(same.warnings.join("\n")).not.toContain("overrode");
});

// A job that no role keyword matches, spawned under a name that is no role, must land on a writing role, never a light one.
const CODE_BRIEF = "# Brief: fix director Open\n\n## Steps\n1. Test first.\n2. Fix the open path.\n3. Fix the empty map.\n4. Run the full suite.\n";
const briefFile = (md: string) => { const p = join(d, "BRIEF.md"); writeFileSync(p, md); return p; };

test("an unmatched code job under a non-role name routes to a writing role, never haiku in eco", async () => {
  usage(85); // eco
  const r = await routeSpawn({ name: "web-director-fix", job: "Fix director Open after /exit and the empty 2D map", brief: briefFile(CODE_BRIEF), noLog: true });
  expect(r.audit).toContain("mode=eco");
  expect(r.audit).not.toContain("researcher");
  expect(r.model).not.toBe("haiku");
});

test("a model word inside a complaint is not an explicit model", async () => {
  usage(85);
  const md = `${CODE_BRIEF}\nOwner ask (owner, chat): "you run it with haiku ?really ?what is our triage hook doing ?"\n`;
  const r = await routeSpawn({ name: "backend-1", job: "fix it", brief: briefFile(md), noLog: true });
  expect(r.audit).not.toContain("explicit:");
  const req = await routeSpawn({ name: "backend-1", job: "fix it", ask: "please use opus for this", noLog: true });
  expect(req.audit).toContain("explicit:opus");
});

test("a question about a running agent names no model, also with a version number in it", async () => {
  usage(10);
  const md = `${CODE_BRIEF}\nOwner (agentnet chat): "why is there a lead-agentnet with haiku 5.5 ?"\n`;
  const r = await routeSpawn({ name: "backend-1", job: "fix it", brief: briefFile(md), noLog: true });
  expect(r.audit).not.toContain("explicit:");
  for (const ask of ["please use opus 5.5 for this", "run it with opus 5.5.", "opus for this"])
    expect((await routeSpawn({ name: "backend-1", job: "fix it", ask, noLog: true })).audit).toContain("explicit:opus");
});

// ---------- unlike: a model other than a named agent's ----------
const { useDatabase, db } = await import("../core/db");
const st = await import("./store");
const agents = (...rows: [name: string, model: string | null, gen?: number][]) => {
  useDatabase(new Database(":memory:")); st._reset(); st.ensureSchema();
  rows.forEach(([name, model, gen = 1], n) => db().run("INSERT INTO agents (id, name, gen, model, spawned_at, archived_at) VALUES (?, ?, ?, ?, 1, 2)", [`a${n}`, name, gen, model]));
};

test("unlike: a pick equal to that agent's model is changed, by alias, for a finished agent too, newest run first", async () => {
  usage(10); // the reader fails: sonnet
  agents(["builder-1", "haiku", 1], ["builder-1", "claude-sonnet-5-5", 2]);
  const r = await routeSpawn({ name: "backend-1", job: "check it", unlike: "builder-1" });
  expect(r.model).toBe("opus"); expect(r.effort).toBe("medium");
  expect(r.audit).toContain("unlike builder-1 (sonnet): model sonnet -> opus");
  expect(r.warnings.join("\n")).not.toContain("eco cap"); // normal mode: no cap to win over
});

test("unlike: haiku goes to sonnet, opus goes to sonnet, a stronger pick stays", async () => {
  usage(10); reader(10);
  agents(["small", "haiku"], ["big", "opus"]);
  const job = { name: "backend-1", job: "a small thing", risk: 0 };
  expect((await routeSpawn({ ...job, unlike: "small" })).model).toBe("sonnet");
  expect((await routeSpawn({ ...job, unlike: "big" })).model).toBe("sonnet"); // haiku is weaker than opus
  reader(5000);
  const stronger = await routeSpawn({ ...job, job: "a large thing", unlike: "small" });
  expect(stronger.model).toBe("opus"); expect(stronger.audit).not.toContain("->");
  expect((await routeSpawn({ ...job, job: "a large thing", unlike: "big" })).model).toBe("sonnet");
});

test("unlike wins over the eco cap and says so", async () => {
  usage(85);
  agents(["builder-1", "sonnet"]);
  const r = await routeSpawn({ name: "backend-1", job: "check it", unlike: "builder-1" });
  expect(r.audit).toContain("mode=eco"); expect(r.model).toBe("opus");
  expect(r.warnings.join("\n")).toContain("wins over the eco cap");
});

test("unlike refuses: an explicit or asked-for model equal to that agent's, an unknown agent, an agent with no model", async () => {
  usage(10);
  agents(["builder-1", "sonnet"], ["bare", null]);
  await expect(routeSpawn({ name: "backend-1", model: "claude-sonnet-5-5", unlike: "builder-1" })).rejects.toThrow(/sonnet is the model of builder-1/);
  await expect(routeSpawn({ name: "backend-1", ask: "please use sonnet for this", unlike: "builder-1" })).rejects.toThrow(/sonnet is the model of builder-1/);
  await expect(routeSpawn({ name: "backend-1", unlike: "nobody" })).rejects.toThrow(/no agent named nobody/);
  await expect(routeSpawn({ name: "backend-1", unlike: "bare" })).rejects.toThrow(/bare has no model/);
  expect((await routeSpawn({ name: "backend-1", model: "opus", unlike: "builder-1" })).model).toBe("opus");
});

test("unlike refuses when no model is routed (a default model could be the same one)", async () => {
  usage(10);
  agents(["builder-1", "sonnet"]);
  process.env.AGENTNET_SCRIPTS_DIR = d;
  try { await expect(routeSpawn({ name: "backend-1", unlike: "builder-1" })).rejects.toThrow(/no model was routed/); }
  finally { delete process.env.AGENTNET_SCRIPTS_DIR; }
});

test("unlike: a pick weaker than that agent's model is raised, also over the eco cap", async () => {
  usage(85); reader(10); // eco: a small job picks haiku
  agents(["builder-1", "sonnet"], ["big", "opus"], ["top", "fable"]);
  const job = { name: "backend-1", job: "a small thing", risk: 0 };
  expect((await routeSpawn(job)).model).toBe("haiku");
  const r = await routeSpawn({ ...job, unlike: "builder-1" });
  expect(r.model).toBe("opus");
  expect(r.audit).toContain("unlike builder-1 (sonnet): model haiku -> opus");
  expect(r.warnings.join("\n")).toContain("wins over the eco cap");
  expect((await routeSpawn({ ...job, unlike: "big" })).model).toBe("sonnet");
  expect((await routeSpawn({ ...job, unlike: "top" })).model).toBe("opus");
});

test("unlike: a named model that is weaker than that agent's stays, with a warning", async () => {
  usage(10);
  agents(["builder-1", "sonnet"]);
  for (const named of [{ model: "haiku" }, { ask: "please use haiku for this" }]) {
    const r = await routeSpawn({ name: "backend-1", ...named, unlike: "builder-1" });
    expect(r.model).toBe("haiku");
    expect(r.warnings).toContain("unlike builder-1: haiku is weaker than its model (sonnet); the named model stays");
  }
  const stronger = await routeSpawn({ name: "backend-1", model: "opus", unlike: "builder-1" });
  expect(stronger.warnings.join("\n")).not.toContain("weaker");
});

test("unlike an agent on another provider's model does not refuse (the spawn route skips that model among the suggestions)", async () => {
  usage(10);
  agents(["cx-builder", "gpt-6.1-terra"]);
  await expect(routeSpawn({ name: "verifier-1", unlike: "cx-builder" })).resolves.toBeTruthy();
});
