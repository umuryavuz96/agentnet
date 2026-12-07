// Work id job 5 (docs/plans/work-id-spec-2026-12-06.md 5): every change of a work writes one work_events line next to the code that
// makes it, and workMetrics folds the log, the index and the job scores into per-work rows and a week roll-up. The numbers must match
// plain SQL on work_events.
import { beforeAll, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-wmet-"));
process.env.AGENTNET_OWNER_ASKS = "1";
const { Database } = await import("bun:sqlite");
const { Hono } = await import("hono");
const { db, useDatabase } = await import("../src/core/db");
const { tracing } = await import("../src/core/http");
type Env = import("../src/core/http").Env;
const st = await import("../src/net/store");
const rt = await import("../src/net/routes");
const sc = await import("../src/net/scores");
const oa = await import("../src/net/ownerAsks");
const bind = await import("../src/net/artifacts/bind");
const wm = await import("../src/net/artifacts/metrics");

const app = new Hono<Env>(); app.use("*", tracing); const api = new Hono<Env>(); rt.agentnetRoutes(api); wm.workMetricsRoutes(api); app.route("/api/v1", api);
const tok: Record<string, string> = {};
const post = (who: string, path: string, body: unknown) =>
  app.request(`/api/v1/${path}`, { method: "POST", headers: { authorization: `Bearer ${tok[who] ?? who}`, "content-type": "application/json" }, body: JSON.stringify(body) });

let reply = '{"kind":"goal","list":[],"about":null}';
oa.ownerDeps.model = async () => ({ text: reply, tokens: 10 });
oa.ownerDeps.notify = () => {};
const H = 3_600_000, T0 = Date.now() - 48 * H; // inside a 30d window
const cfg = { daily_token_cap: 250_000 };

let n = 0;
async function agent(goal: number, at: number) {
  const name = `wm-${++n}`, made = rt.createAgent({ name, boss: "root", job: "t", goal: "g", by: "test" }, at - 60_000);
  tok[name] = made.token;
  await app.request("/api/v1/agentnet/hello", { method: "POST", headers: { authorization: `Bearer ${made.token}` } });
  const bp = join(process.env.AGENTNET_HOME!, `brief-${name}.md`); writeFileSync(bp, `Goal: G${goal}\n`);
  rt.startJob(made.id, { by: "root", goal: "fixture job", brief: bp, steps: ["x"] }, at);
  return { name, id: made.id };
}
const sql = (q: string, ...a: (string | number)[]) => (db().query(q).get(...a) as { n: number }).n;

beforeAll(() => {
  useDatabase(new Database(":memory:")); st._reset(); sc.useScoreDb(new Database(":memory:"));
  tok.root = rt.createAgent({ name: "root", job: "t", by: "test", standing: true, director: true }).token;
});
beforeEach(() => { oa.ensureSchema(); bind.ensureArtifactSchema(); db().run("DELETE FROM work_events"); db().run("DELETE FROM work_artifacts"); });

test("a closed job writes job_closed with its outcome on each goal of the job", async () => {
  const g = (oa.rootGoal("close a job and log it on the work", T0) as { id: number }).id;
  const a = await agent(g, T0 + H);
  const r = await post(a.name, "agentnet/report", { summary: "It did not work.", state: "failed" });
  expect(r.status).toBeLessThan(300);
  const rows = db().query("SELECT agent_id, job_id, data_json FROM work_events WHERE goal_id = ? AND type = 'job_closed'").all(g) as { agent_id: string; job_id: number; data_json: string }[];
  expect(rows.map((x) => [x.agent_id, x.job_id, JSON.parse(x.data_json).outcome])).toEqual([[a.id, 1, "failed"]]);
});

test("the owner asking the same thing again writes repeat; on a done work it also writes reopened", async () => {
  const g = (await oa.ingest({ source: "tg", msgId: "r1", ts: T0, text: "make the boiler card show the real water temperature" }, cfg, T0))!;
  expect(await oa.ingest({ source: "tg", msgId: "r2", ts: T0 + 1000, text: "make the boiler card show the real water temperature please" }, cfg, T0 + 1000)).toBe(g);
  oa.rootDone(g, "shipped", T0 + 2000);
  expect(await oa.ingest({ source: "tg", msgId: "r3", ts: T0 + 3000, text: "make the boiler card show the real water temperature" }, cfg, T0 + 3000)).toBe(g);
  const types = (db().query("SELECT type FROM work_events WHERE goal_id = ? ORDER BY at, rowid").all(g) as { type: string }[]).map((r) => r.type);
  expect(types.filter((t) => t === "repeat").length).toBe(2);
  expect(types).toContain("reopened");
  expect(types.filter((t) => t === "done").length).toBe(1);
});

test("workMetrics per work matches SQL on work_events; the route and the CLI text give the same rows", async () => {
  const g = (oa.rootGoal("fold the work log into numbers per work", T0) as { id: number }).id;
  oa.chainAdd(g, "tg", "m1", "ask", T0 + 1000);                      // before the first job: not a round
  const a = await agent(g, T0 + 2 * H);                                // first job 2 h after the work was made
  oa.chainAdd(g, "tg", "m2", "detail", T0 + 3 * H);                   // a round
  oa.chainAdd(g, "tg", "m3", "correction", T0 + 4 * H);               // a round and a complaint
  await post(a.name, "agentnet/report", { summary: "Failed.", state: "failed" });
  const b = await agent(g, T0 + 5 * H);
  sc.scoreDb().run("UPDATE job_scores SET grade = 2, cost_usd = 1.5, provisional = 0 WHERE agent_id = ? AND job_id = 1", [a.id]);
  sc.scoreDb().run(`INSERT OR REPLACE INTO job_scores (agent, agent_id, gen, role, job_id, opened_at, closed_at, outcome, grade, cost_usd, provisional) VALUES (?, ?, 1, 'backend', 1, ?, ?, 'done', 5, 0.5, 0)`, [b.name, b.id, T0 + 5 * H, T0 + 6 * H]);
  bind.bindArtifact("test", { id: "t1", command: "bun test", text: "3 pass 1 fail" }, { goal: g }, "root", T0 + 5 * H);
  bind.bindArtifact("test", { id: "t2", command: "bun test", text: "4 pass 0 fail" }, { goal: g }, "root", T0 + 6 * H);
  oa.rootDone(g, "done", T0 + 10 * H);

  const rep = wm.worksReport(Date.now() - 30 * 86_400_000);
  const w = rep.works.find((x) => x.goal === g)!;
  expect(w.jobs).toBe(sql("SELECT count(*) AS n FROM work_events WHERE goal_id = ? AND type = 'job_linked'", g));
  expect(w.jobs).toBe(2);
  expect(w.agents).toBe(sql("SELECT count(DISTINCT agent_id) AS n FROM work_events WHERE goal_id = ? AND type = 'job_linked'", g));
  expect(w.rounds).toBe(sql(`SELECT count(*) AS n FROM work_events WHERE goal_id = ?1 AND type = 'owner_msg' AND json_extract(data_json, '$.role') IN ('detail', 'correction')
    AND at > (SELECT min(at) FROM work_events WHERE goal_id = ?1 AND type = 'job_linked')`, g));
  expect(w.rounds).toBe(2);
  expect(w.complaints).toBe(sql("SELECT count(*) AS n FROM work_events WHERE goal_id = ? AND type = 'owner_msg' AND json_extract(data_json, '$.role') = 'correction'", g));
  expect(w.lowGrades).toBe(1);                                         // job a graded 2
  expect(w.rework).toBe(w.reopened + w.complaints + w.lowGrades);
  expect(w.rework).toBe(2);
  expect(w.repeats).toBe(sql("SELECT count(*) AS n FROM work_events WHERE goal_id = ? AND type = 'repeat'", g));
  expect(w.firstJobMin).toBe(120);
  expect(w.doneHours).toBe(10);
  expect(w.done).toBe(true);
  expect(w.jobsClosed).toBe(sql("SELECT count(*) AS n FROM work_events WHERE goal_id = ? AND type = 'job_closed'", g));
  expect(w.proof).toEqual({ test: sql("SELECT count(*) AS n FROM work_events WHERE goal_id = ? AND type = 'artifact' AND json_extract(data_json, '$.kind') = 'test'", g) });
  expect(w.tests).toEqual([{ command: "bun test", pass: 4, fail: 0 }]);  // the last run per command
  expect(w.costUsd).toBe(2);
  expect(w.grade).toBe(3.5);

  const wk = rep.weeks.find((x) => x.works > 0)!;
  expect(wk.works).toBe(sql("SELECT count(DISTINCT goal_id) AS n FROM work_events WHERE type = 'created' AND at >= ?", Date.now() - 30 * 86_400_000));

  const r = await app.request("/api/v1/agentnet-panel/metrics/works?since=30d");
  expect(r.status).toBe(200);
  const j = await r.json() as { works: { goal: number; jobs: number }[] };
  expect(j.works.find((x) => x.goal === g)?.jobs).toBe(2);
  expect((await app.request("/api/v1/agentnet-panel/metrics/works?since=soon")).status).toBe(422);
  const text = wm.formatWorks(rep);
  expect(text).toContain(`G${g}`);
  expect(text).toContain("week");
});

test("since takes 30d, 12h, 2w or a date", () => {
  const now = Date.parse("2026-12-06T12:00:00Z");
  expect(wm.parseSince("30d", now)).toBe(now - 30 * 86_400_000);
  expect(wm.parseSince("12h", now)).toBe(now - 12 * H);
  expect(wm.parseSince("2w", now)).toBe(now - 14 * 86_400_000);
  expect(wm.parseSince("2026-12-02", now)).toBe(Date.parse("2026-12-02T00:00:00Z"));
  expect(wm.parseSince("soon", now)).toBeNull();
});
