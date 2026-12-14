// Reference-class estimate at job open (docs/research/grading.md section 2): estimateFor, the router minutes of the spawn audit,
// the job_estimates row written at JobOpened, its copy into job_scores at close, and the fields in the score API.
import { beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-estimate-"));
const { Database } = await import("bun:sqlite");
const { Hono } = await import("hono");
const { db, useDatabase } = await import("../core/db");
const { tracing } = await import("../core/http");
type Env = import("../core/http").Env;
const st = await import("./store");
const rt = await import("./routes");
const sc = await import("./scores");
const oa = await import("./ownerAsks");
const es = await import("./estimate");

const api = new Hono<Env>(); rt.agentnetRoutes(api); sc.agentnetScoreRoutes(api);
const app = new Hono<Env>(); app.use("*", tracing); app.route("/api/v1", api);
const panel = async (path: string) => (await app.request(`/api/v1/agentnet${path}`)).json() as Promise<any>;

beforeEach(() => { useDatabase(new Database(":memory:")); st._reset(); st.ensureSchema(); oa._resetSchema(); oa.ensureSchema(); sc.useScoreDb(new Database(":memory:")); });

let seq = 0;
/** A closed job row. wall in ms, tokens, cost; `at` is closed_at. */
function row(o: { role?: string; model?: string | null; outcome?: string; at?: number; wall?: number | null; tokens?: number | null; cost?: number | null } = {}) {
  const n = ++seq;
  sc.scoreDb().run("INSERT INTO job_scores (agent, agent_id, gen, role, model, job_id, opened_at, closed_at, outcome, wall_ms, tokens, cost_usd) VALUES (?, ?, 1, ?, ?, ?, 1, ?, ?, ?, ?, ?)",
    [`${o.role ?? "backend"}-${n}`, `${o.role ?? "backend"}-${n}#1`, o.role ?? "backend", o.model === undefined ? "sonnet" : o.model, n, o.at ?? n * 10, o.outcome ?? "done", o.wall === undefined ? 1000 : o.wall, o.tokens === undefined ? 500 : o.tokens, o.cost === undefined ? 2 : o.cost]);
}
const rows = (n: number, o: Parameters<typeof row>[0] = {}) => { for (let i = 0; i < n; i++) row({ ...o, wall: 1000 * (i + 1), tokens: 100 * (i + 1), cost: i + 1, at: (o.at ?? 10) + i }); };

describe("estimateFor", () => {
  test("role and model with 5 rows: the median of each metric, class role+model", () => {
    rows(5); // wall 1000..5000, tokens 100..500, cost 1..5
    expect(es.estimateFor("backend", "sonnet", 1_000)).toEqual({ est_wall_ms: 3000, est_tokens: 300, est_cost_usd: 3, est_n: 5, est_class: "role+model" });
  });
  test("fewer than 5 rows of the role and model: the role alone", () => {
    rows(4, { model: "sonnet" }); rows(3, { model: "opus" }, ); // 7 rows of the role
    const e = es.estimateFor("backend", "sonnet", 1_000)!;
    expect(e.est_class).toBe("role"); expect(e.est_n).toBe(7);
  });
  test("fewer than 5 rows of the role: all rows", () => {
    rows(3, { role: "backend" }); rows(4, { role: "web-dev" });
    const e = es.estimateFor("backend", "sonnet", 1_000)!;
    expect(e.est_class).toBe("all"); expect(e.est_n).toBe(7);
  });
  test("fewer than 5 rows in all: null", () => {
    rows(4);
    expect(es.estimateFor("backend", "sonnet", 1_000)).toBeNull();
  });
  test("an empty table gives null", () => { expect(es.estimateFor("backend", "sonnet", 1_000)).toBeNull(); });
  test("only the last 30 rows count", () => {
    for (let i = 0; i < 10; i++) row({ at: 100 + i, wall: 999_000, tokens: 1, cost: 1 }); // old and big
    for (let i = 0; i < 30; i++) row({ at: 1000 + i, wall: 10, tokens: 20, cost: 3 });
    const e = es.estimateFor("backend", "sonnet", 5_000)!;
    expect(e).toMatchObject({ est_wall_ms: 10, est_tokens: 20, est_cost_usd: 3, est_n: 30 });
  });
  test("only outcome done counts", () => {
    rows(5, { outcome: "failed" });
    expect(es.estimateFor("backend", "sonnet", 1_000)).toBeNull();
    rows(5);
    expect(es.estimateFor("backend", "sonnet", 1_000)!.est_n).toBe(5);
  });
  test("only rows closed before `before` count (no look-ahead; the boundary is excluded)", () => {
    rows(5, { at: 100 }); // closed at 100..104
    expect(es.estimateFor("backend", "sonnet", 100)).toBeNull();
    expect(es.estimateFor("backend", "sonnet", 103)).toBeNull(); // 3 rows before 103: not enough
    expect(es.estimateFor("backend", "sonnet", 105)!.est_n).toBe(5);
  });
  test("a metric that is null in a row is left out of that median; a row with no metric at all is not counted", () => {
    rows(5); row({ wall: null, tokens: null, cost: null });
    row({ wall: null, tokens: 700, cost: null }); // wall and cost are null
    const e = es.estimateFor("backend", "sonnet", 1_000)!;
    expect(e.est_n).toBe(6); // 5 full rows + the one with tokens
    expect(e.est_wall_ms).toBe(3000); expect(e.est_cost_usd).toBe(3);
    expect(e.est_tokens).toBe(350); // median of 100..500 and 700
  });
  test("a null model matches the role, never role+model", () => {
    rows(5, { model: "sonnet" });
    expect(es.estimateFor("backend", null, 1_000)!.est_class).toBe("role");
  });
});

describe("routerMinutes", () => {
  test("hours= of the audit text, times 60", () => {
    expect(es.routerMinutes("mode=careful model=sonnet effort=high hours=2.05 pct=99 usage=52")).toBe(123);
    expect(es.routerMinutes("mode=eco model=haiku effort=low hours=0.5 pct=10")).toBe(30);
  });
  test("n/a, no hours= or no audit gives null", () => {
    expect(es.routerMinutes("mode=eco model=haiku hours=n/a pct=n/a")).toBeNull();
    expect(es.routerMinutes("mode=eco model=haiku")).toBeNull();
    expect(es.routerMinutes(null)).toBeNull();
    expect(es.routerMinutes(undefined)).toBeNull();
  });
});

/** An agent that has a job open now. */
function agent(name: string, o: { model?: string; audit?: string } = {}) {
  const made = rt.createAgent({ name, boss: "root", job: "t", by: "test", model: o.model ?? "sonnet", audit: o.audit }, 1_000);
  rt.startJob(made.id, { by: "root", goal: "g", steps: ["one"] }, 2_000_000);
  return { id: made.id, name };
}

describe("job open writes the estimate", () => {
  test("JobOpened stores the reference class and the router minutes of the audit", () => {
    rows(5, { at: 10 });
    const a = agent("backend-90", { audit: "mode=careful model=sonnet hours=2.05 pct=99" });
    const r = sc.scoreDb().query("SELECT * FROM job_estimates WHERE agent_id = ? AND job_id = 1").get(a.id) as Record<string, unknown>;
    expect(r).toMatchObject({ est_wall_ms: 3000, est_tokens: 300, est_cost_usd: 3, est_n: 5, est_class: "role+model", est_router_min: 123, at: 2_000_000 });
  });
  test("no reference rows and hours=n/a: no row; the router minutes alone still make a row", () => {
    const a = agent("backend-91", { audit: "mode=eco hours=n/a" });
    expect(sc.scoreDb().query("SELECT * FROM job_estimates WHERE agent_id = ?").get(a.id)).toBeNull();
    const b = agent("backend-92", { audit: "mode=eco hours=1" });
    expect(sc.scoreDb().query("SELECT est_n, est_class, est_router_min FROM job_estimates WHERE agent_id = ?").get(b.id)).toEqual({ est_n: 0, est_class: null, est_router_min: 60 });
  });
  test("a new brief for the job in hand does not write a second estimate", () => {
    rows(5, { at: 10 });
    const a = agent("backend-93");
    rt.startJob(a.id, { by: "root", goal: "g2", replace: true, steps: ["two"] }, 3_000_000);
    expect(sc.scoreDb().query("SELECT at FROM job_estimates WHERE agent_id = ?").all(a.id)).toEqual([{ at: 2_000_000 }]);
  });
});

describe("close copies the estimate into job_scores", () => {
  const close = (a: { id: string; name: string }, jobId = 1, at = 5_000_000) => {
    const s = st.get(a.id)!, job = { ...s.jobs![jobId - 1]!, closedAt: at, outcome: "done" as const };
    return sc.recordJob({ id: a.id, name: a.name, model: "sonnet" }, job);
  };
  test("est_* columns, est_router_min and the goal id of the owner link", () => {
    rows(5, { at: 10 });
    const a = agent("backend-94", { audit: "mode=careful hours=1.5" });
    db().run("INSERT INTO owner_goals (id, source, msg_id, text, created_at, updated_at) VALUES (7, 't', 'm7', 'x', 1, 1)");
    db().run("INSERT INTO owner_links (goal_id, agent_id, agent, job_id, how, at) VALUES (7, ?, ?, 1, 'x', 1)", [a.id, a.name]);
    expect(close(a)).not.toBeNull();
    const r = sc.jobScoreRow(a.id, 1) as unknown as Record<string, unknown>;
    expect(r).toMatchObject({ est_wall_ms: 3000, est_tokens: 300, est_cost_usd: 3, est_n: 5, est_class: "role+model", est_router_min: 90, goal_id: 7 });
  });
  test("a job with no estimate and no link has null columns", () => {
    const a = agent("backend-95");
    close(a);
    expect(sc.jobScoreRow(a.id, 1)).toMatchObject({ est_wall_ms: null, est_n: null, est_class: null, est_router_min: null, goal_id: null });
  });
  test("a second close of the same job changes nothing", () => {
    rows(5, { at: 10 });
    const a = agent("backend-96");
    expect(close(a)).not.toBeNull(); expect(close(a)).toBeNull();
  });
});

describe("the score API", () => {
  test("the tasks list carries est_* and goal_id of a closed job", async () => {
    rows(5, { at: 10 });
    const a = agent("backend-97", { audit: "hours=1" });
    sc.recordJob({ id: a.id, name: a.name, model: "sonnet" }, { ...st.get(a.id)!.jobs![0]!, closedAt: 5_000_000, outcome: "done" });
    const j = (await panel("/agents/backend-97/tasks")).jobs[0];
    expect(j).toMatchObject({ est_wall_ms: 3000, est_tokens: 300, est_cost_usd: 3, est_n: 5, est_class: "role+model", est_router_min: 60, goal_id: null });
  });
  test("the score of an agent with a job open carries estimate, null when there is none", async () => {
    rows(5, { at: 10 });
    agent("backend-98", { audit: "hours=2" }); agent("web-dev-98"); // the second has a role with no reference rows
    expect((await panel("/agents/backend-98/score")).estimate).toEqual({ est_wall_ms: 3000, est_tokens: 300, est_cost_usd: 3, est_n: 5, est_class: "role+model", est_router_min: 120 });
    expect((await panel("/agents/web-dev-98/score")).estimate).toMatchObject({ est_class: "all", est_n: 5 }); // falls back to all rows
    expect((await panel("/agents/nobody-1/score")).estimate).toBeNull();
  });
});
