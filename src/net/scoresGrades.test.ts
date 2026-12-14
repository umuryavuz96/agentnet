import { beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "sd-grades-"));
const { Database } = await import("bun:sqlite");
const { Hono } = await import("hono");
const sc = await import("./scores");
type Env = import("../core/http").Env;

const DAY = 86_400_000, NOW = Date.now();
const api = new Hono<Env>(); sc.agentnetScoreRoutes(api);
const get = async (q = "") => { const r = await api.request(`/agentnet/scores/grades${q}`); return { status: r.status, body: await r.json().catch(() => null) as any }; };

interface Seed { role: string; grade: number | null; source: "root" | "root-confirmed" | "auto"; auto: number | null; ago: number; cost?: number; est?: number; parts?: object }
let n = 0;
function seed(s: Seed) {
  n++;
  sc.scoreDb().run(`INSERT INTO job_scores (agent, agent_id, gen, role, job_id, opened_at, closed_at, outcome, grade, grade_source, auto_grade, cost_usd, est_cost_usd, parts)
    VALUES (?, ?, 1, ?, 1, 1, ?, 'done', ?, ?, ?, ?, ?, ?)`, [`a${n}`, `a${n}#1`, s.role, NOW - s.ago * DAY, s.grade, s.source, s.auto, s.cost ?? null, s.est ?? null, s.parts ? JSON.stringify(s.parts) : null]);
}

beforeAll(() => {
  const d = new Database(":memory:"); sc.useScoreDb(d);
  // the backend branch adds these columns in init(); here they are added when init has not yet
  for (const col of ["auto_grade INTEGER", "est_cost_usd REAL", "parts TEXT"]) try { d.run(`ALTER TABLE job_scores ADD COLUMN ${col}`); } catch { /* there already */ }
  seed({ role: "web-dev", grade: 5, source: "root", auto: 4, ago: 1.2, cost: 4, est: 2 });                // ratio 2.0 over
  seed({ role: "web-dev", grade: 4, source: "root-confirmed", auto: 4, ago: 2, cost: 2, est: 2 });       // ratio 1.0
  seed({ role: "web-dev", grade: 3, source: "root", auto: 5, ago: 3, cost: 6, est: 2, parts: { cost_ratio: 0.1 } }); // ratio 3 over; a stale parts.cost_ratio is ignored
  seed({ role: "backend", grade: 4, source: "root", auto: 3, ago: 4, cost: 1, est: 2 });                // ratio 0.5
  seed({ role: "backend", grade: 2, source: "auto", auto: 2, ago: 5 });                                  // auto grade only
  seed({ role: "backend", grade: 5, source: "root", auto: 5, ago: 40, cost: 9, est: 1 });                // outside 30 days
  seed({ role: "backend", grade: null, source: "root", auto: null, ago: 1.2 });                            // open grade: counted nowhere
});

describe("GET /agentnet/scores/grades", () => {
  test("spread counts root grades, auto_spread counts auto grades, last 30 days", async () => {
    const r = await get(``);
    expect(r.status).toBe(200);
    expect(r.body.spread).toEqual({ 1: 0, 2: 0, 3: 1, 4: 2, 5: 1 });          // auto-sourced rows are not root grades
    expect(r.body.auto_spread).toEqual({ 1: 0, 2: 1, 3: 1, 4: 2, 5: 1 });
    expect(r.body.days).toBe(30);
  });
  test("agree: exact and within 1 over rows root graded and the rubric graded", async () => {
    const { agree } = (await get(``)).body;
    expect(agree).toEqual({ exact: 1, within1: 3, n: 4 });                      // (5,4) (4,4) (3,5) (4,3)
  });
  test("roles: median cost ratio and the share over 1.5, from cost / estimate of the row", async () => {
    const { roles } = (await get(``)).body;
    expect(roles).toEqual([
      { role: "web-dev", median_cost_ratio: 2, over_share: 2 / 3, n: 3 },
      { role: "backend", median_cost_ratio: 0.5, over_share: 0, n: 1 },
    ]);
  });
  test("days widens the window; a bad days value is 422", async () => {
    const r = (await get(`?days=60`)).body;
    expect(r.spread[5]).toBe(2); expect(r.agree.n).toBe(5);
    expect((await get("?days=0")).status).toBe(422);
    expect((await get("?days=x")).status).toBe(422);
  });
  test("an empty window answers zeros and no NaN", async () => {
    const r = (await get("?days=1")).body;
    expect(r.spread).toEqual({ 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 }); expect(r.agree).toEqual({ exact: 0, within1: 0, n: 0 }); expect(r.roles).toEqual([]);
  });
});
