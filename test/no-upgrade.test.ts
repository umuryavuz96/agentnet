// The self-upgrade gate is gone. A line agent closes its first step with no refusal, the boot prompt asks for no upgrade, the tool is not
// in the capability list, a grade writes no upgrade notice, and line lessons and rules still reach the boot prompt. Scratch home, in-memory DBs.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-noup-"));
const { Database } = await import("bun:sqlite");
const { Hono } = await import("hono");
const { useDatabase } = await import("../src/core/db");
const { dir } = await import("../src/core/config");
const { tracing } = await import("../src/core/http");
type Env = import("../src/core/http").Env;
const st = await import("../src/net/store");
const rt = await import("../src/net/routes");
const sc = await import("../src/net/scores");
const fin = await import("../src/net/finish");
const ln = await import("../src/net/lines");
const { ALL_CAPABILITIES } = await import("../src/core/capabilities");

const app = new Hono<Env>(); app.use("*", tracing); const api = new Hono<Env>(); rt.agentnetRoutes(api); app.route("/api/v1", api);
const tok: Record<string, string> = {};
const call = (who: string, method: string, path: string, body?: unknown) =>
  app.request(`/api/v1/agentnet${path}`, { method, headers: { authorization: `Bearer ${tok[who] ?? who}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
const j = async (p: Response | Promise<Response>) => { const r = await p; return { status: r.status, body: await r.json().catch(() => null) as any }; };
fin.finishDeps.procs = { table: () => [], panePids: () => [], portPids: () => [], signal: () => {}, alive: () => true, later: (fn) => fn(), killSession: () => {} };
const told: string[] = [];
beforeAll(async () => {
  process.env.AGENTNET_LINES = "1";
  mkdirSync(dir("config"), { recursive: true }); writeFileSync(join(dir("config"), "despawn.json"), JSON.stringify({ reachable_min: 0 })); // the finish in the report request (reachable wait: finish-reachable.test.ts)
  useDatabase(new Database(":memory:")); st._reset(); sc.useScoreDb(new Database(":memory:"));
  tok.root = rt.createAgent({ name: "root", job: "t", by: "test", standing: true }).token;
  await ln.registerLineHandlers();
  ln.setLineTell((t) => { told.push(t); });
});
afterAll(() => { delete process.env.AGENTNET_LINES; rmSync(join(dir("config"), "despawn.json"), { force: true }); });
async function spawn(name: string, steps = 2) {
  const made = rt.createAgent({ name, boss: "root", job: "t", goal: "g", by: "test", project: "/fixture/noup" }, Date.now() - 60_000);
  tok[name] = made.token;
  await call(name, "POST", "/hello", { session: `s-${made.id}`, pid: 50_000 + made.id.length });
  rt.startJob(made.id, { by: "root", goal: "fixture job", steps: Array.from({ length: steps }, (_, i) => `outcome ${i + 1}`) });
}
const step = (name: string) => call(name, "POST", "/steps/done", { evidence: ["check: bun test 1 pass 0 fail"] });

test("a line agent with no upgrade closes its first step and its done report", async () => {
  await spawn("nu-1", 2);
  expect((await step("nu-1")).status).toBe(200);
  expect((await step("nu-1")).status).toBe(200);
  const r = await j(call("nu-1", "POST", "/report", { summary: "Done: nu-1.", state: "done" }));
  expect(r.status).toBe(200); expect(r.body.finished).toBeTruthy();
});

test("the self-upgrade and upgrade-proof routes are gone", async () => {
  await spawn("nu-2");
  for (const p of ["/self-upgrade", "/upgrade-proof", "/upgrade-proof/agent"]) expect((await call("nu-2", "POST", p, { text: "x" })).status, p).toBe(404);
  expect((await call("nu-2", "GET", "/agent/upgrade")).status).toBe(404);
});

test("self_upgrade and upgrade_proof are not in the capability list", () => {
  const ids = ALL_CAPABILITIES.map((c) => c.id);
  expect(ids).not.toContain("self_upgrade"); expect(ids).not.toContain("upgrade_proof");
});

test("a grade writes no upgrade notice and no upgrade row", async () => {
  await spawn("nu-3", 1);
  expect((await step("nu-3")).status).toBe(200);
  expect((await j(call("nu-3", "POST", "/report", { summary: "Done: nu-3.", state: "done" }))).status).toBe(200);
  const g = await j(call("root", "POST", "/agents/nu-3/grade", { grade: 4, note: "ok" }));
  expect(g.status).toBeLessThan(300);
  expect(told.filter((t) => /upgrade/i.test(t))).toEqual([]);
  expect(sc.scoreDb().query("SELECT COUNT(*) AS n FROM line_versions WHERE line = 'nu-3'").get()).toEqual({ n: 0 });
});

test("the boot prompt asks for no upgrade; rules and lessons still reach it", async () => {
  await spawn("nu-4");
  expect(ln.addLesson("nu-4", "Quote the pass line of the test run in every report.")).toBe(true);
  const r = await j(call("root", "GET", "/agents/nu-4/handover"));
  expect(r.status).toBe(200);
  const b: string = r.body.lines;
  expect(b).toContain("## Your line (nu-4, self v1)");
  expect(b).toContain("Rules this line keeps:");
  expect(b).toContain("Lessons (last 1):"); expect(b).toContain("Quote the pass line of the test run");
  expect(b).not.toMatch(/upgrade/i);
});
