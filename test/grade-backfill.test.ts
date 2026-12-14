// G1043 fix: the backfill fills est_* on rows that have none and never overwrites a stored estimate. Never touches `grade`.
import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { backfill, fillEstimates } from "../scripts/grade-backfill";

function fixture() {
  const d = new Database(":memory:");
  d.run(`CREATE TABLE job_scores (id INTEGER PRIMARY KEY, agent_id TEXT, job_id INTEGER, role TEXT, model TEXT, soul TEXT, outcome TEXT, done INTEGER, verified INTEGER, rework INTEGER, grade INTEGER, note TEXT,
    cost_usd REAL, wall_ms INTEGER, tokens INTEGER, closed_at INTEGER, auto_grade INTEGER, points INTEGER, parts TEXT,
    est_wall_ms INTEGER, est_tokens INTEGER, est_cost_usd REAL, est_n INTEGER, est_class TEXT, est_router_min INTEGER)`);
  for (let i = 1; i <= 7; i++) d.run("INSERT INTO job_scores (id, agent_id, job_id, role, model, outcome, done, verified, rework, grade, cost_usd, wall_ms, tokens, closed_at) VALUES (?, ?, 1, 'backend', 'm', 'done', 3, 3, 0, 4, ?, ?, ?, ?)",
    [i, `a${i}`, i, i * 1000, i * 10, i * 100]);
  return d;
}
test("est_* is filled where NULL (no look-ahead), kept where stored, grade untouched", () => {
  const d = fixture();
  d.run("UPDATE job_scores SET est_wall_ms = 9, est_tokens = 9, est_cost_usd = 9, est_n = 9, est_class = 'all' WHERE id = 7"); // a stored estimate
  const n = fillEstimates(d, backfill(d, null));
  const r = (id: number) => d.query("SELECT * FROM job_scores WHERE id = ?").get(id) as any;
  expect(r(1).est_n).toBeNull(); // fewer than 5 earlier rows: no estimate
  expect(r(5).est_n).toBeNull();
  expect(r(6)).toMatchObject({ est_wall_ms: 3000, est_tokens: 30, est_cost_usd: 3, est_n: 5, est_class: "role+model", est_router_min: null }); // median of rows 1-5
  expect(r(7)).toMatchObject({ est_wall_ms: 9, est_tokens: 9, est_cost_usd: 9, est_n: 9, est_class: "all" });
  expect(n).toBe(1);
  expect(d.query("SELECT COUNT(*) c FROM job_scores WHERE grade = 4").get()).toEqual({ c: 7 });
});
test("a stored est_cost_usd gives parts.cost_ratio; the reference class is the fallback only", () => {
  const d = fixture();
  d.run("UPDATE job_scores SET est_cost_usd = 2, est_n = 9, est_class = 'all' WHERE id = 7"); // row 7 costs 7; the reference class (median 3.5) would say 2
  const out = backfill(d, null), o = (id: number) => out.find((x) => x.row.id === id)!;
  expect(o(7).parts.cost_ratio).toBe(3.5); expect(o(7).parts.estimate).toBe(0);
  expect(o(6).parts.cost_ratio).toBe(2); // no stored estimate: median of rows 1-5 is 3, 6 / 3
});
