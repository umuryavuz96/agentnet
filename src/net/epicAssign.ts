// AGENT-1159 (works-projects flows F3, F6, F7; spec 3): an epic goes to a team lead. One function for root (`agentnet goal assign
// G<n> [lead]`) and the user (the Works panel). Assign opens a job on a live lead (the job_open path), else starts a lead with the epic as
// its goal (the director's spawn path). When another lead holds the epic, the epic moves: that lead's job on it closes as "moved". The
// holder of an epic is the boss of each agent with an open job on one of its tickets (the map's boss change, with its messages).
// No ticket changes.
import type { Context } from "hono";
import { db } from "../core/db";
import { problem } from "../core/http";
import { audit } from "../core/logger";
import { jobsOf } from "./jobs";
import { holdersOf, leadTypeFor, refusal } from "./leads";
import { connect, NOTICE_FROM } from "./mapPanel";
import { ancestorsOf, goalById, jobClosed, levelOf, linksOf, syncLinked } from "./ownerAsks";
import { planSpawn } from "./placement";
import { repoFolderOf } from "./projects";
import { isLead } from "./roles";
import { byName, enqueueMessage, launchRoute, openJobRoute, planInput, type AgentRow } from "./routes";
import { emit, flush, get } from "./store";

type Err = { status: 403 | 404 | 409 | 422 | 429; error: string; rule?: string };
export type AssignPlan = { open: string } | { start: { lead_type: string; folder: string | null } };
const str = (x: unknown) => (typeof x === "string" && x.trim() ? x.trim() : null);
const isLive = (r: AgentRow | null): r is AgentRow => { const life = r ? get(r.id)?.life : undefined; return !!r && life !== "gone" && life !== "failed"; };
/** The project above an epic, or null. */
const projectOf = (epic: number) => ancestorsOf(epic).find((p) => goalById(p)?.kind === "project") ?? null;

/** Who gets epic `epic`: a live lead named `lead` (open a job on it), or a new lead (start one). Refused: a project, a ticket, a named
 *  agent that is live but no lead, a name no agent ever had, and no name while a live lead holds the epic (nothing to do). */
export function assignPlan(epic: number, lead: string | null): AssignPlan | Err {
  const g = goalById(epic); if (!g) return { status: 404, error: `no goal G${epic}` };
  const level = levelOf(g);
  if (level === "project") return refusal("lead-goal-narrow", `G${epic} is a project`, "assign one of its epics", 422, "assign");
  if (level === "ticket") return refusal("lead-goal-narrow", `G${epic} is a ticket of G${g.parent_id}`, `assign G${g.parent_id}`, 422, "assign");
  if (lead) {
    const r = byName(lead);
    if (isLive(r)) return isLead(r) ? { open: r.name } : { status: 422, error: `${lead} is not a live lead: name a lead, or none to start one` };
    if (!db().query("SELECT 1 FROM agents WHERE name = ?").get(lead)) return { status: 404, error: `no agent named ${lead}` };
  } else {
    const h = holdersOf(epic);
    if (h.length) return { status: 409, rule: "epic-has-lead", error: `agentnet: assign refused (epic-has-lead): G${epic} has lead ${h[0]}. Do: name another lead to move it.` };
  }
  const p = projectOf(epic), folder = p ? repoFolderOf(p) : null; // the project's repo folder; its lead type comes from hierarchy.json products, else the director's first
  return { start: { lead_type: leadTypeFor(folder), folder } };
}

/** The other leads' open jobs on `epic` close as "moved" (not scored: the work goes on with `to`). Answers their names. */
export function moveEpic(epic: number, to: string, now = Date.now()): string[] {
  const from: string[] = [];
  for (const l of linksOf(epic)) {
    const r = byName(l.agent), s = r && r.id === l.agent_id && r.lead && r.name !== to ? get(r.id) : null, job = s ? jobsOf(s).find((j) => j.id === l.job_id && j.closedAt == null) : null;
    if (!r || !job) continue;
    emit({ agent: r.id, type: "JobClosed", data: { outcome: "moved", reason: `G${epic} moved to ${to}`, job: job.id }, source: "service", ts: now });
    flush(); jobClosed(r.id, job.id, "moved", now); syncLinked(r.id, job.id, now);
    enqueueMessage(NOTICE_FROM, r, `G${epic} moved to ${to}. Your job ${job.id} on it closed as moved. Its tickets stay; their agents now report to ${to}.`, "info", null, `G${epic} moved to ${to}`, now);
    flush(); if (!from.includes(r.name)) from.push(r.name);
  }
  return from;
}

/** Each agent with an open job on a ticket of `epic` gets `to` as boss (mapPanel connect: the boss field, the team, one message each). */
export function bossTickets(epic: number, to: string): { bossed: string[]; refused: { agent: string; error: string }[] } {
  const out = { bossed: [] as string[], refused: [] as { agent: string; error: string }[] }, seen = new Set<string>();
  for (const { id } of db().query("SELECT id FROM owner_goals WHERE parent_id = ? AND dup_of IS NULL ORDER BY id").all(epic) as { id: number }[]) {
    for (const l of linksOf(id)) {
      const r = byName(l.agent), s = r && r.id === l.agent_id ? get(r.id) : null;
      if (!r || !s || seen.has(r.name) || r.name === to || !jobsOf(s).some((j) => j.id === l.job_id && j.closedAt == null)) continue;
      seen.add(r.name);
      if (r.boss === to) continue;
      const x = connect(r.name, to);
      if ("error" in x) out.refused.push({ agent: r.name, error: x.error }); else out.bossed.push(r.name);
    }
  }
  return out;
}

/** Assign or move epic `epic` for actor `a` (root, or the owner from the panel). Body: `lead` (optional), `brief` (optional). */
export async function assignEpic(c: Context, a: AgentRow, epic: number, b: Record<string, unknown>): Promise<Response> {
  const p = assignPlan(epic, str(b.lead));
  if ("error" in p) return problem(c, p.status, p.status === 404 ? "Not Found" : "Can't do that", p.error, p.rule ? { rule: p.rule } : undefined);
  const g = goalById(epic)!, title = g.title || g.text.split("\n")[0]!, brief = str(b.brief);
  const work = { goal: `G${epic} ${title}: split it into tickets with ticket_split, build them, report one result to root`, goal_id: `G${epic}`, job: `Work G${epic}: ${title}`.slice(0, 200), ...(brief ? { brief } : {}) };
  let to: string, res: Response;
  if ("open" in p) { to = p.open; res = await openJobRoute(c, { agent: to, ...work }, a); }
  else {
    const f = p.start.folder, spawn = { role: p.start.lead_type, lead: true, lead_type: p.start.lead_type, ...(f ? { project: f, product: f } : {}), ...work };
    try { to = (await planSpawn(planInput(spawn))).name; } catch (e) { return problem(c, 422, "Can't do that", (e as Error).message); }
    res = await launchRoute(c, { ...spawn, name: to }, a);
  }
  if (!res.ok) return res;
  const out = await res.json() as Record<string, unknown>, from = moveEpic(epic, to), boss = bossTickets(epic, to);
  audit(c.get("actor") ?? `agent:${a.name}`, "agentnet.epic-assign", `G${epic}`, "ok", c.get("trace"), { lead: to, moved_from: from.join(","), bossed: boss.bossed.join(",") });
  return c.json({ ...out, lead: to, goal: `G${epic}`, ...("start" in p ? { started_lead: true } : {}), ...(from.length ? { moved_from: from } : {}),
    ...(boss.bossed.length ? { bossed: boss.bossed } : {}), ...(boss.refused.length ? { not_bossed: boss.refused } : {}) }, res.status as 200 | 201);
}
