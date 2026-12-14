// Cost per owner goal: the sum of cost_usd of the jobs linked to the goal (owner_links, db) read in job_scores (agent-scores.db).
// A job linked to N goals splits its cost in N equal shares. A job with no link is listed apart in `unlinked`.
import { db } from "../core/db";
import { scoreDb } from "./scores";
import { ensureSchema } from "./ownerAsks";

export interface GoalCost { usd: number; jobs: number; /** linked jobs with no settled cost yet */ unsettled: number }
export interface GoalCosts { byGoal: Map<number, GoalCost>; unlinked: { usd: number; jobs: { agent: string; job: number; usd: number }[] }; /** all settled job cost */ total: number }

export function goalCosts(): GoalCosts {
  ensureSchema();
  const links = db().query("SELECT goal_id, agent_id, job_id FROM owner_links").all() as { goal_id: number; agent_id: string; job_id: number }[];
  const jobs = scoreDb().query("SELECT agent, agent_id, job_id, cost_usd FROM job_scores").all() as { agent: string; agent_id: string; job_id: number; cost_usd: number | null }[];
  const goalsOf = new Map<string, Set<number>>();
  for (const l of links) { const k = `${l.agent_id}\n${l.job_id}`; (goalsOf.get(k) ?? goalsOf.set(k, new Set()).get(k)!).add(l.goal_id); }
  const byGoal = new Map<number, GoalCost>(), unlinked: GoalCosts["unlinked"] = { usd: 0, jobs: [] };
  let total = 0;
  for (const j of jobs) {
    const gs = goalsOf.get(`${j.agent_id}\n${j.job_id}`);
    total += j.cost_usd ?? 0;
    if (!gs?.size) { if (j.cost_usd != null) { unlinked.usd += j.cost_usd; unlinked.jobs.push({ agent: j.agent, job: j.job_id, usd: j.cost_usd }); } continue; }
    for (const g of gs) {
      const c = byGoal.get(g) ?? byGoal.set(g, { usd: 0, jobs: 0, unsettled: 0 }).get(g)!;
      c.jobs++; if (j.cost_usd == null) c.unsettled++; else c.usd += j.cost_usd / gs.size;
    }
  }
  return { byGoal, unlinked, total };
}
