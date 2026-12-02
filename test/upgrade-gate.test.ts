// The upgrade gate must never trap a job: a check that contradicts itself is refused at proposal, one replace is allowed while
// nothing used the upgrade, and an unmet upgrade is waived at the second refusal so the done report goes through. Scratch home, in-memory DBs.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-ugate-"));
const { Database } = await import("bun:sqlite");
const { Hono } = await import("hono");
const { useDatabase } = await import("../src/core/db");
const { tracing } = await import("../src/core/http");
type Env = import("../src/core/http").Env;
const st = await import("../src/net/store");
const rt = await import("../src/net/routes");
const sc = await import("../src/net/scores");
const fin = await import("../src/net/finish");
const ln = await import("../src/net/lines");
const tr = await import("./helpers/transcript");

const app = new Hono<Env>(); app.use("*", tracing); const api = new Hono<Env>(); rt.agentnetRoutes(api); app.route("/api/v1", api);
const tok: Record<string, string> = {};
const call = (who: string, method: string, path: string, body?: unknown) =>
  app.request(`/api/v1/agentnet${path}`, { method, headers: { authorization: `Bearer ${tok[who] ?? who}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
const j = async (p: Response | Promise<Response>) => { const r = await p; return { status: r.status, body: await r.json().catch(() => null) as any }; };
fin.finishDeps.procs = { table: () => [], panePids: () => [], portPids: () => [], signal: () => {}, alive: () => true, later: (fn) => fn(), killSession: () => {} };
const told: string[] = [];
beforeAll(async () => {
  process.env.AGENTNET_LINES = "1";
  useDatabase(new Database(":memory:")); st._reset(); sc.useScoreDb(new Database(":memory:"));
  tok.root = rt.createAgent({ name: "root", job: "t", by: "test", standing: true }).token;
  await ln.registerLineHandlers();
  ln.setLineTell((t) => { told.push(t); });
});
const CH = tr.scratchClaudeHome(), CWD = "/fixture/ugate-work";
afterAll(() => { delete process.env.AGENTNET_LINES; CH.restore(); });
async function spawn(name: string, steps = 2) {
  const made = rt.createAgent({ name, boss: "root", job: "t", goal: "g", by: "test", project: CWD }, Date.now() - 60_000);
  tok[name] = made.token;
  await call(name, "POST", "/hello", { session: `s-${made.id}`, pid: 50_000 + made.id.length });
  rt.startJob(made.id, { by: "root", goal: "fixture job", steps: Array.from({ length: steps }, (_, i) => `outcome ${i + 1}`) });
}
const TEXT = "Run the full suite once more after the last edit and quote the pass line.";
const upgrade = (name: string, check: unknown, text = TEXT, scope = "before_report") => j(call(name, "POST", "/self-upgrade", { text, scope, check }));
const step = (name: string) => call(name, "POST", "/steps/done", { evidence: ["check: bun test 1 pass 0 fail"] });
const report = (name: string) => j(call(name, "POST", "/report", { summary: `Done: ${name}.`, state: "done" }));

test("check that can never match is refused at proposal", async () => {
  await spawn("ug-1");
  // the command always contains its own output marker: the matcher requires the output to carry text the command does not
  for (const check of [
    { tool: "Bash", command_includes: "hook_", output_includes: "hook" },
    { tool: "Bash", command_includes: "bun test --pass", output_includes: "pass" },
    { tool: "Bash", command_includes: "bun test && bun run tsc" },
    { tool: "Bash", command_includes: "bun test | tail" },
    { tool: "Bash", command_includes: "bun test\nbun run tsc" },
    { tool: "Bash", command_includes: "FOO=1 bun test" },
  ]) {
    const r = await upgrade("ug-1", check);
    expect(r.status, JSON.stringify(check)).toBe(422);
    expect(r.body.detail).toContain("can never match");
  }
  expect(ln.upgradeOf("ug-1", 1)).toBeNull();
  expect((await upgrade("ug-1", { tool: "Bash", command_includes: "bun test", output_includes: "pass" })).status).toBe(201);
});

test("one replace while no step and no proof used the upgrade", async () => {
  await spawn("ug-2");
  expect((await upgrade("ug-2", { tool: "Bash", command_includes: "bun test", output_includes: "pass" })).status).toBe(201);
  const r = await upgrade("ug-2", { file_glob: "docs/**/*.md" }, "Write the decision note into docs before I close the job.");
  expect(r.status).toBe(201);
  expect(r.body.upgrade.check).toEqual({ file_glob: "docs/**/*.md" });
  expect(r.body.upgrade.replaced).toBe(true);
  expect((await j(call("ug-2", "GET", "/agent/upgrade"))).body.upgrade.text).toContain("decision note");
  const again = await upgrade("ug-2", { file_glob: "notes/*.md" }, "Write a different note into the notes folder before I begin.");
  expect(again.status).toBe(409); expect(again.body.detail).toContain("already replaced");
  expect(sc.scoreDb().query("SELECT COUNT(*) AS n FROM line_versions WHERE line = 'ug-2'").get()).toEqual({ n: 1 });
});

test("no replace once a step closed under the upgrade", async () => {
  await spawn("ug-3");
  expect((await upgrade("ug-3", { tool: "Bash", command_includes: "bun test", output_includes: "pass" })).status).toBe(201);
  expect((await step("ug-3")).status).toBe(200);
  const r = await upgrade("ug-3", { file_glob: "docs/**/*.md" }, "Write the decision note into docs before I close the job.");
  expect(r.status).toBe(409); expect(r.body.detail).toContain("one per generation");
});

test("an unmet before_report upgrade: first report refused, second goes through, upgrade waived and root told", async () => {
  await spawn("ug-4", 1);
  expect((await upgrade("ug-4", { tool: "Bash", command_includes: "bun test", output_includes: "pass" })).status).toBe(201);
  expect((await step("ug-4")).status).toBe(200);
  const first = await report("ug-4");
  expect(first.status).toBe(409); expect(first.body.detail).toContain("upgrade is not proven");
  expect(first.body.detail).toContain("next report goes through");
  const second = await report("ug-4");
  expect(second.status).toBe(200); expect(second.body.finished).toBeTruthy();
  expect(told.some((t) => t.includes("ug-4") && t.includes("not kept"))).toBe(true);
  const v = ln.upgradeOf("ug-4", 1)!;
  expect(v.status).toBe("reverted"); expect(v.adherence).toBe(0);
  expect(sc.scoreDb().query("SELECT waived_at FROM line_versions WHERE id = ?").get(v.id)).not.toEqual({ waived_at: null });
});

test("an unmet every_step upgrade is waived at the second refusal", async () => {
  await spawn("ug-5", 2);
  expect((await upgrade("ug-5", { tool: "Bash", command_includes: "bun test", output_includes: "pass" }, TEXT, "every_step")).status).toBe(201);
  expect((await step("ug-5")).status).toBe(409);
  expect((await step("ug-5")).status).toBe(200); // waived
  expect((await step("ug-5")).status).toBe(200); // stays waived
  expect((await report("ug-5")).status).toBe(200);
});
