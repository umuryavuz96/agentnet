import { describe, expect, test, beforeEach } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-goalcost-"));
await import("./director"); // load order: director first
const { Database } = await import("bun:sqlite");
const { useDatabase, db } = await import("../core/db");
const st = await import("./store");
const sc = await import("./scores");
const oa = await import("./ownerAsks");
const gc = await import("./goalCost");

beforeEach(() => { useDatabase(new Database(":memory:")); st._reset(); st.ensureSchema(); oa._resetSchema(); oa.ensureSchema(); sc.useScoreDb(new Database(":memory:")); });

const goal = (id: number) => db().run("INSERT INTO owner_goals (id, source, msg_id, text, created_at, updated_at) VALUES (?, 't', ?, 'x', 1, 1)", [id, `m${id}`]);
const job = (agent: string, n: number, cost: number | null) => sc.scoreDb().run(
  "INSERT INTO job_scores (agent, agent_id, gen, role, job_id, opened_at, closed_at, outcome, cost_usd) VALUES (?, ?, 1, 'r', ?, 1, 2, 'done', ?)", [agent, `${agent}#1`, n, cost]);
const link = (g: number, agent: string, n: number) => db().run("INSERT INTO owner_links (goal_id, agent_id, agent, job_id, how, at) VALUES (?, ?, ?, ?, 'x', 1)", [g, `${agent}#1`, agent, n]);

describe("cost per owner goal", () => {
  test("sums the cost of the jobs linked to a goal", () => {
    goal(1); goal(2); job("a", 1, 1.5); job("a", 2, 2.25); job("b", 1, 4); link(1, "a", 1); link(1, "a", 2); link(2, "b", 1);
    const r = gc.goalCosts();
    expect(r.byGoal.get(1)).toEqual({ usd: 3.75, jobs: 2, unsettled: 0 });
    expect(r.byGoal.get(2)).toEqual({ usd: 4, jobs: 1, unsettled: 0 });
  });
  test("a job with no link is listed as unlinked and counts in no goal", () => {
    goal(1); job("a", 1, 1); job("c", 7, 2.5); link(1, "a", 1);
    const r = gc.goalCosts();
    expect(r.unlinked.usd).toBe(2.5);
    expect(r.unlinked.jobs).toEqual([{ agent: "c", job: 7, usd: 2.5 }]);
    expect(r.byGoal.get(1)!.usd).toBe(1);
  });
  test("a job linked to 2 goals splits its cost in equal shares; the parts add up", () => {
    goal(1); goal(2); job("a", 1, 3); link(1, "a", 1); link(2, "a", 1);
    const r = gc.goalCosts();
    expect(r.byGoal.get(1)!.usd).toBe(1.5);
    expect(r.byGoal.get(2)!.usd).toBe(1.5);
    expect(r.total).toBe(3);
    expect(r.byGoal.get(1)!.usd + r.byGoal.get(2)!.usd + r.unlinked.usd).toBeCloseTo(r.total, 9);
  });
  test("a job with no cost yet counts as unsettled and adds nothing", () => {
    goal(1); job("a", 1, null); job("a", 2, 2); link(1, "a", 1); link(1, "a", 2);
    expect(gc.goalCosts().byGoal.get(1)).toEqual({ usd: 2, jobs: 2, unsettled: 1 });
  });
  test("a goal with no link has no entry", () => { goal(1); expect(gc.goalCosts().byGoal.has(1)).toBe(false); });
  test("a goal whose linked jobs all lack a cost shows null, not $0", () => {
    goal(1); job("a", 1, null); link(1, "a", 1);
    expect(require("./ownerContext").goalSummaries().goals[0].cost_usd).toBeNull();
  });
  test("cost_total_usd adds the tickets below an epic", () => {
    goal(1); goal(2); db().run("UPDATE owner_goals SET parent_id = 1 WHERE id = 2"); job("a", 1, 1); job("b", 1, 2); link(1, "a", 1); link(2, "b", 1);
    const g = require("./ownerContext").goalSummaries().goals as { id: number; cost_usd: number; cost_total_usd: number }[];
    expect(g.find((x) => x.id === 1)).toMatchObject({ cost_usd: 1, cost_total_usd: 3 });
  });
  test("the goal list carries cost_usd (null with no linked job)", () => {
    goal(1); goal(2); job("a", 1, 2); link(1, "a", 1);
    const { goals } = require("./ownerContext").goalSummaries();
    expect(goals.find((g: { id: number }) => g.id === 1).cost_usd).toBe(2);
    expect(goals.find((g: { id: number }) => g.id === 2).cost_usd).toBeNull();
  });
});
