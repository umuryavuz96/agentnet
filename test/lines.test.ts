// Step 8a: the line store and the boot section (docs/internal/one-folder/SPEC-step8-lines.md, job 8a). The upgrade gate and keep/revert are gone (test/no-upgrade.test.ts).
// Scratch home, in-memory DBs, stubbed processes (no real process is listed or signalled). Fixture names are made up.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-lines-"));
const { Database } = await import("bun:sqlite");
const { Hono } = await import("hono");
const { db, useDatabase } = await import("../src/core/db");
const { tracing } = await import("../src/core/http");
type Env = import("../src/core/http").Env;
const st = await import("../src/net/store");
const rt = await import("../src/net/routes");
const sc = await import("../src/net/scores");
const fin = await import("../src/net/finish");
const ln = await import("../src/net/lines");
const { denyRules } = await import("../src/net/agent-config");
const { soulsDir } = await import("../src/core/layout");
const tr = await import("./helpers/transcript");
type FixtureCall = import("./helpers/transcript").FixtureCall;

const app = new Hono<Env>(); app.use("*", tracing); const api = new Hono<Env>(); rt.agentnetRoutes(api); app.route("/api/v1", api);
const tok: Record<string, string> = {};
const call = (who: string, method: string, path: string, body?: unknown) =>
  app.request(`/api/v1/agentnet${path}`, { method, headers: { authorization: `Bearer ${tok[who] ?? who}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
const j = async (p: Response | Promise<Response>) => { const r = await p; return { status: r.status, body: await r.json().catch(() => null) as any }; };
fin.finishDeps.procs = { table: () => [], panePids: () => [], portPids: () => [], signal: () => {}, alive: () => true, later: (fn) => fn(), killSession: () => {} };

const on = () => { process.env.AGENTNET_LINES = "1"; };
const off = () => { delete process.env.AGENTNET_LINES; };
beforeAll(async () => {
  useDatabase(new Database(":memory:")); st._reset(); sc.useScoreDb(new Database(":memory:"));
  tok.root = rt.createAgent({ name: "root", job: "t", by: "test", standing: true }).token;
  await ln.registerLineHandlers();
});
const CH = tr.scratchClaudeHome(), CWD = "/fixture/lines-work";
afterAll(() => { off(); CH.restore(); });
const sessionOf: Record<string, string> = {};
const fileOf = (name: string) => tr.transcriptPath(CH.home, CWD, sessionOf[name]!);

/** A live gen of `name` with a job of `steps` steps. */
async function spawn(name: string, steps = 2, soul?: string) {
  const made = rt.createAgent({ name, boss: "root", job: "t", goal: "g", by: "test", soul, project: CWD }, Date.now() - 60_000);
  tok[name] = made.token; sessionOf[name] = `s-${made.id}`;
  await call(name, "POST", "/hello", { session: `s-${made.id}`, pid: 50_000 + made.id.length });
  rt.startJob(made.id, { by: "root", goal: "fixture job", steps: Array.from({ length: steps }, (_, i) => `outcome ${i + 1}`) });
  return made.id;
}

test("lines: first spawn creates line v1 from the soul and a picks row with prob", () => {
  const souls = soulsDir(); mkdirSync(souls, { recursive: true }); // config's ROOT, which an earlier test file in the same run may have fixed
  writeFileSync(join(souls, "agentnet-alpha-1.md"), "# Persona: fixture\n\nYou test things.\n");
  rt.createAgent({ name: "alpha-1", boss: "root", job: "t", goal: "g", by: "test", model: "sonnet", audit: "mode=normal model=sonnet" });
  const l = ln.readLine("alpha-1")!;
  expect(l).toMatchObject({ current: 1, baseline: null, status: "active", parent: null, role: "alpha" });
  expect(readFileSync(join(ln.selfDir("alpha-1", 1), "soul.md"), "utf8")).toContain("You test things.");
  expect(readFileSync(join(ln.selfDir("alpha-1", 1), "rules.md"), "utf8")).toBe("");
  expect(existsSync(join(ln.selfDir("alpha-1", 1), "skills"))).toBe(true);
  const picks = sc.scoreDb().query("SELECT kind, role, chosen, prob, context_json FROM picks WHERE role = 'alpha' ORDER BY id").all() as any[];
  expect(picks.map((p) => [p.kind, p.chosen, p.prob])).toEqual([["line", "alpha-1", 1], ["model", "sonnet", 1], ["soul", null, 1]]);
  expect(JSON.parse(picks[0].context_json).audit).toContain("mode=normal");
});

test("lines: import dry run writes nothing, apply creates a line per name", () => {
  rt.createAgent({ name: "beta-1", boss: "root", job: "t", goal: "g", by: "test" });
  rmSync(ln.lineDir("beta-1"), { recursive: true, force: true }); // as if spawned before 8a landed
  const dry = ln.importLines(false);
  expect(dry.find((r) => r.name === "beta-1")).toMatchObject({ exists: false });
  expect(existsSync(ln.lineDir("beta-1"))).toBe(false);
  ln.importLines(true);
  expect(ln.readLine("beta-1")?.current).toBe(1);
  expect(ln.readLine("root")?.current).toBe(1); // root gets a line too, never the gate
});

test("lines: agent settings deny writes to lines/", () => {
  const d = denyRules();
  expect(d.some((x) => x.startsWith("Edit(") && x.endsWith("/lines/**)"))).toBe(true);
  expect(d.some((x) => x.startsWith("Read(") && x.includes("/lines/"))).toBe(false);
});


test("boot prompt: aim, parent grade, rules and lessons, and no ask for an upgrade; none with lines off", async () => {
  on();
  await spawn("zeta-1");
  sc.scoreDb().run("INSERT INTO job_scores (agent, agent_id, gen, role, job_id, opened_at, closed_at, outcome, steps, done, verified, grade, provisional) VALUES ('zeta-1', 'old', 0, 'x', 1, 1, 2, 'done', 2, 2, 2, 5, 0)");
  const self = ln.selfDir("zeta-1", ln.readLine("zeta-1")!.current);
  writeFileSync(join(self, "rules.md"), "Run ui-check on every page I touch.");
  expect(ln.addLesson("zeta-1", "Paste the test run in the report.")).toBe(true);
  const r = await j(call("root", "GET", "/agents/zeta-1/handover"));
  expect(r.status).toBe(200);
  const b: string = r.body.lines;
  expect(b).toContain("Aim: the highest grade for this job.");
  expect(b).toMatch(/Parent generation's grade: 5\/5/);
  expect(b).toContain("- Run ui-check on every page I touch."); // rules
  expect(b).toContain("Lessons (last 1):"); expect(b).toContain("- Paste the test run in the report.");
  expect(b).not.toMatch(/upgrade/i);
  off();
  expect((await j(call("root", "GET", "/agents/zeta-1/handover"))).body?.lines).toBeUndefined();
});

// G730: a line.json that did not change is not read again.
test("lines: an unchanged line.json is read once; a write is seen; a removed one is gone", () => {
  const name = "cache-1", file = join(ln.lineDir(name), "line.json"), at = new Date("2026-12-01T00:00:00Z");
  const json = { current: 1, baseline: null, status: "active" as const, parent: null, role: "cache-a", created: 1 };
  const role = () => ln.allLines().find((l) => l.line === name)?.json.role;
  ln.writeLine(name, json); utimesSync(file, at, at);
  expect(role()).toBe("cache-a");
  // same size and same mtime: only a second read of the file could see the new text
  writeFileSync(file, readFileSync(file, "utf8").replace("cache-a", "cache-b")); utimesSync(file, at, at);
  expect(role()).toBe("cache-a");
  ln.readLine(name)!.role = "changed by a caller";
  expect(role()).toBe("cache-a");
  ln.writeLine(name, { ...json, role: "cache-c" });
  expect(role()).toBe("cache-c");
  rmSync(file);
  expect(ln.readLine(name)).toBeNull();
});
