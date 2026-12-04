import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

let d = "";
beforeEach(() => {
  d = mkdtempSync(join(tmpdir(), "autoroute-"));
  process.env.AGENTNET_HOME = d;
  process.env.AGENTNET_USAGE_FILE = join(d, "usage.json"); process.env.USAGE_GUARD_FILE = join(d, "none"); process.env.USAGE_OVERRIDE_FILE = join(d, "none2");
  process.env.AGENTNET_USAGE_LIMIT_FILE = join(d, "none3");
});
afterEach(() => { for (const k of ["AGENTNET_HOME", "AGENTNET_USAGE_FILE", "USAGE_GUARD_FILE", "USAGE_OVERRIDE_FILE", "AGENTNET_USAGE_LIMIT_FILE"]) delete process.env[k]; rmSync(d, { recursive: true, force: true }); });
const usage = (pct: number) => writeFileSync(join(d, "usage.json"), JSON.stringify({ last: { fetchedAt: Date.now() / 1000, windows: [{ key: "five_hour", pct, resetsAt: Date.now() / 1000 + 2.5 * 3600, hours: 5 }] } }));
const { routeSpawn, RouteBlocked, roleCandidates } = await import("./autoroute");
// A brain names its routing role in its own frontmatter (`role:`); the brains folder is the test's own.
const brains = (roles: Record<string, string>) => {
  const b = join(d, "brains"); mkdirSync(b, { recursive: true });
  for (const [n, r] of Object.entries(roles)) writeFileSync(join(b, `${n}.md`), `---\nname: ${n}\nversion: 1\nrole: ${r}\n---\nbody\n`);
  process.env.AGENTNET_BRAINS_DIR = b;
};

test("defaults 2/2/1 pick model, effort and audit line", async () => {
  usage(10);
  const r = await routeSpawn({ name: "backend-1", job: "check a typo" });
  expect(r.model).toBeTruthy(); expect(r.effort).toBeTruthy();
  expect(r.audit).toMatch(/^mode=normal model=\w+ effort=\w+ score=\d+ usage=10 pace=five_hour:1\.79 reason=scope2 nov2 risk1 backend\+0/);
});

test("scope, novelty, risk and ask change the pick", async () => {
  usage(10);
  const lo = await routeSpawn({ name: "backend-1", scope: 1, novelty: 1, risk: 0, ask: "quick" });
  const hi = await routeSpawn({ name: "backend-1", scope: 5, novelty: 3, risk: 2, ask: "proper job" });
  expect(lo.audit).toContain("score=-2"); expect(hi.audit).toMatch(/score=\d{2}/);
  expect(lo.model).not.toBe(hi.model);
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

test("reserve mode refuses, even with an explicit model", async () => {
  usage(95);
  await expect(routeSpawn({ name: "backend-1" })).rejects.toBeInstanceOf(RouteBlocked);
  await expect(routeSpawn({ name: "backend-1", model: "opus" })).rejects.toThrow(/reserve/);
});

test("each window meets its own stop line: a high week stops a spawn although the 5-hour window is low", async () => {
  writeFileSync(join(d, "usage.json"), JSON.stringify({ last: { fetchedAt: Date.now() / 1000, windows: [{ key: "five_hour", pct: 10, resetsAt: null, hours: 5 }, { key: "seven_day", pct: 96, resetsAt: null, hours: 168 }] } }));
  await expect(routeSpawn({ name: "backend-1" })).rejects.toThrow(/weekly window 96% >= its stop line 95/);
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
  expect(stripped.audit).toMatch(/^mode=eco model=sonnet .* web-dev\+0/);
  const byBrain = await routeSpawn({ name: "house-mcp-1", brainName: "backend" });
  expect(byBrain.audit).toMatch(/^mode=eco model=sonnet .* backend\+0/);
  brains({ motion: "designer" });
  const mapped = await routeSpawn({ name: "merge-color-3", brainName: "motion" });
  expect(mapped.audit).toContain("designer+");
  const dflt = await routeSpawn({ name: "zzz-1" });
  expect(dflt.audit).toContain("backend+0"); expect(dflt.model).toBeTruthy();
});

test("the default brain adds no role before the job's role: an unknown name with brain generalist routes to a writing role, never haiku", async () => {
  usage(85); // eco
  brains({ generalist: "researcher" });
  writeFileSync(join(process.env.AGENTNET_BRAINS_DIR!, "index.json"), JSON.stringify({ version: 1, default: "generalist", roles: {} }));
  const job = "Fix director Open after /exit and the empty 2D map";
  expect(roleCandidates("web-director-fix", "generalist", job)).toEqual(["web-director-fix", "web-director", "web", "web-dev", "backend"]);
  const r = await routeSpawn({ name: "web-director-fix", brainName: "generalist", job });
  expect(r.audit).toMatch(/web-dev\+0|backend\+0/); expect(r.model).not.toBe("haiku");
  // a brain that is not the default still names its role
  expect(roleCandidates("zzz-1", "researcher", "check a typo")).toContain("researcher");
});

// ---------- role model floor, brief-derived facts, override warning ----------
const brief = (md: string) => { const f = join(d, `BRIEF-${Math.random().toString(36).slice(2)}.md`); writeFileSync(f, md); return f; };

test("a designer runs on Fable by the role floor, whatever its score", async () => {
  usage(10);
  const r = await routeSpawn({ name: "designer-1", scope: 1, novelty: 1, risk: 0 });
  expect(r.model).toBe("fable"); expect(r.audit).toContain("role:designer>=fable");
});

test("the new creative role (writing, naming, brand) also runs on Fable", async () => {
  usage(10);
  const r = await routeSpawn({ name: "creative-1" });
  expect(r.model).toBe("fable"); expect(r.audit).toContain("creative+");
});

test("the model the owner names beats the role floor", async () => {
  usage(10);
  const r = await routeSpawn({ name: "designer-1", ask: "do it on sonnet please" });
  expect(r.model).toBe("sonnet");
});

test("eco mode caps the role floor at the builder ceiling and warns", async () => {
  usage(85);
  const r = await routeSpawn({ name: "designer-1" });
  expect(r.model).toBe("sonnet"); expect(r.warnings.join("\n")).toMatch(/role floor fable.*eco/);
});

test("a backend keeps its scored model (no floor)", async () => {
  usage(10);
  const r = await routeSpawn({ name: "backend-1", scope: 1, novelty: 1, risk: 0 });
  expect(r.model).not.toBe("fable"); expect(r.audit).not.toContain("role:");
});

test("without scope/novelty/risk the brief gives them, and the decision says which facts it used", async () => {
  usage(10);
  const f = brief(`# Brief: fix the payment webhook\n\nOwner (Telegram 1, 2026-12-02): "do this properly".\n\nFiles: src/pay.ts, src/hook.ts, src/db.ts, src/a.ts, test/pay.test.ts.\n\n## Steps\n1. a\n2. b\n3. c\n4. d\n`);
  const r = await routeSpawn({ name: "backend-1", brief: f });
  expect(r.audit).toContain("scope3 nov1 risk2"); // 4 steps -> 3, 5 files -> 3; "fix" -> novelty 1; "payment" -> risk 2
  expect(r.audit).toContain("expect:high");       // the owner quote is the ask
  expect(r.audit).toMatch(/brief: steps 4, files 5, words fix\/payment, owner quote/);
});

test("explicit flags beat the brief's facts", async () => {
  usage(10);
  const f = brief(`# Brief\n\nDelete the money table.\n\n## Steps\n1. a\n`);
  const r = await routeSpawn({ name: "backend-1", brief: f, scope: 2, novelty: 2, risk: 0 });
  expect(r.audit).toContain("scope2 nov2 risk0");
});

test("an explicit model that differs from the routed one is logged with a warning", async () => {
  usage(10);
  const r = await routeSpawn({ name: "designer-1", model: "claude-sonnet-5-5" });
  expect(r.model).toBe("claude-sonnet-5-5");
  expect(r.warnings).toContain("explicit model overrode routing: fable -> sonnet");
  const same = await routeSpawn({ name: "designer-1", model: "fable" });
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
