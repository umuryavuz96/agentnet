// Lead layer, scoped spawn (docs/plans/lead-layer-spec-2026-12-06.md 3.3, 3.5, 5; docs/plans/hierarchy-2026-12-06.md 4.1). One rule set read from rows, never from names:
// the director spawns as before, except on a product that has a live lead; a lead spawns members only for a ticket (a child goal)
// of the work its open job holds, with itself as boss; every other caller is refused.
import { basename, resolve } from "node:path";
import { db } from "../core/db";
import { ancestorsOf, bossGoals, briefGoals, ensureSchema, goalById, goalFor, goalNum, heldGoals, levelOf } from "./ownerAsks";
import { teamsOf } from "./teams";
import { isDirector, isLead } from "./roles";
import { freeGb, hierarchyConfig, memberFacts, spawnRule } from "./hierarchy";
import { ownAgents } from "./ownAgents";
import { usageModeLater } from "./routing";
import { get, live } from "./store";
import type { AgentRow } from "./routes";

export interface Refusal { status: 403 | 409 | 422 | 429; error: string; rule?: string }
/** The one refusal shape (goal-handover spec 4): the rule, what is true now, and one action. */
export const refusal = (rule: string, fact: string, fix: string, status: Refusal["status"] = 403, what = "spawn"): Refusal => ({ status, rule, error: `agentnet: ${what} refused (${rule}): ${fact}. Do: ${fix}.` });
const gs = (ids: number[]) => ids.map((x) => `G${x}`).join(", ");
/** The live leads that hold `goal`, oldest first. More than one only while an epic moves (epicAssign.ts). */
export const leadHolds = (): { name: string; goals: number[] }[] => live().filter((s) => !s.director && (db().query("SELECT lead FROM agents WHERE id = ?").get(s.id) as { lead: number | null } | null)?.lead).map((s) => ({ name: s.name, goals: heldGoals(s.name) }));
export const holdersOf = (goal: number): string[] => leadHolds().filter((l) => l.goals.includes(goal)).map((l) => l.name);
/** The live lead that holds `goal`, or null. */
const holderOf = (goal: number): string | null => holdersOf(goal)[0] ?? null;
/** The live lead of a work: the holder of the goal itself or of the nearest goal above it (its epic), with that goal (works-projects spec 3).
 *  Two epics of one repo each have their own lead; the repo folder decides nothing. */
export function epicHolder(goal: number): { lead: string; goal: number } | null {
  for (const g of goal ? [goal, ...ancestorsOf(goal)] : []) { const h = holderOf(g); if (h) return { lead: h, goal: g }; }
  return null;
}
/** `goal`: the child agent works on it (0: none named). `under`: the server makes a child goal under it for the new member. */
export type ChildGoal = { goal: number } | { under: number } | Refusal;
/** The spawner sets the goal (goal-handover spec 2). One function for /spawn and /jobs: `a` is the caller, `b` the body (`lead`, `goal_id`),
 *  `childType` the planned type (unknown before the placement plan: the root checks that need it wait). It reads rows, writes nothing. */
export function goalForChild(a: AgentRow, b: Record<string, unknown>, brief: string, childType?: string): ChildGoal {
  ensureSchema();
  const asked = goalNum(b.goal_id), named = asked || (goalFor(brief, b.goal_id)?.id ?? 0), lead = b.lead === true;
  const verifier = !!childType && !!memberFacts(childType)?.checks_result;
  const cited = briefGoals(brief);
  if (!lead && cited.length > 1) return refusal("one-goal", `the brief names ${gs(cited)}; a member holds one goal`, "name one goal in the brief", 422);
  if (isDirector(a)) {
    if (!named || childType === undefined) return { goal: named };
    const above = ancestorsOf(named);
    if (lead) { const g = goalById(named); // a lead holds an epic (on top or under a project), never a ticket or a project (works-projects spec 2)
      if (g?.kind === "project") return refusal("lead-goal-narrow", `G${named} is a project`, `give the lead an epic of G${named}`, 422);
      return g && levelOf(g) === "ticket" ? refusal("lead-goal-narrow", `G${named} is a ticket of G${above[0]}`, `give the lead G${above[0]}`, 422) : { goal: named }; }
    if (!verifier) for (const p of above) { const h = holderOf(p); if (h) return refusal("goal-has-lead", `G${p} has lead ${h}`, `send the work to ${h}`, 422); }
    return { goal: named };
  }
  const held = heldGoals(a.name), g = named || bossGoals(a.name)[0] || 0; // no goal_id: the active goal
  if (!g) return refusal("no-active-goal", "your open job holds no goal", "ask your boss for job_open with goal_id");
  if (held.includes(g)) return lead || verifier ? { goal: g } : { under: g }; // a verifier checks the goal itself (verifyHolds)
  const parent = goalById(g)?.parent_id;
  if (parent && held.includes(parent)) return { goal: g };
  return refusal("goal-not-held", held.length ? `G${g} is not under ${gs(held)}` : `G${g} is not yours: your open job holds no goal`, "use a held goal, or leave goal_id out");
}
const path = (p: string | null | undefined) => (p ? resolve(p).replace(/\/+$/, "") : "");
/** May `a` manage row `t` (its launch record, pane, handover, config, grade)? The director may; a lead may for its own members. */
export const mayManage = (a: AgentRow, t: { boss?: string | null } | null | undefined): boolean => isDirector(a) || (isLead(a) && !!t && t.boss === a.name);
/** The one grade permission check (a hierarchy table plugs in here later): root, or a lead for its own members. */
export const mayGrade = (a: AgentRow, t: { boss?: string | null } | null | undefined): boolean => mayManage(a, t);

/** AGENT-1164: does the work need more than one agent? The signal text, or null. Read from the body, the brief and rows, never from the
 *  job's words: `team: true` on the spawn, a `## Tickets` section in the brief, or a named goal that has tickets (child goals). */
export const teamTrue = (v: unknown): boolean => v === true || (typeof v === "string" && v.trim().toLowerCase() === "true"); // plugin sessions of before AGENT-1164 send team as text; a team id stays a team id
export function teamSignal(b: Record<string, unknown>, brief: string): string | null {
  if (teamTrue(b.team)) return "team: true";
  if (/^##\s+Tickets\s*$/im.test(brief)) return "the brief has a ## Tickets section";
  const g = goalFor(brief, b.goal_id)?.id ?? 0;
  const kids = g ? db().query("SELECT 1 FROM owner_goals WHERE parent_id = ? AND status != 'dropped' AND dup_of IS NULL LIMIT 1").get(g) : null;
  return kids ? `G${g} has tickets` : null;
}
/** The owner's lead that fits the job (AGENT-1167 ownAgents pick) when the pick is sure and that agent is a lead row of the same product
 *  (or of none). The match only chooses among leads: the team signal alone decides that the work goes to a lead. */
function fittingLead(job: string, project: string): { name: string; why: string } | null {
  const pick = job ? ownAgents(job).pick : null; if (!pick?.sure) return null; // one matching word is never sure
  const r = db().query("SELECT lead, copy_of, product FROM agents WHERE name = ? AND archived_at IS NULL").get(pick.name) as { lead: number; copy_of: string | null; product: string | null } | null;
  return r?.lead && !r.copy_of && (!r.product || !project || path(r.product) === project) ? { name: pick.name, why: pick.why } : null;
}
/** The lead type a new top lead of a product gets: its `products` entry in hierarchy.json, else the director's first lead type. */
export function leadTypeFor(project: string | null | undefined): string {
  const h = hierarchyConfig(), base = project ? basename(path(project)).toLowerCase() : "";
  return h.products.find((x) => (x.product ?? "").toLowerCase() === base && h.director.spawns_leads.includes(x.lead))?.lead ?? h.director.spawns_leads[0]!;
}

export interface RootRule { case: 0 | 1 | 2 | 3 | 4; rule: string; /** AGENT-1164: the reason in one plain sentence for the owner (no case, number or path) */ say: string; lead: string | null; /** AGENT-1164: the multi-agent signal */ team?: string; /** AGENT-1165: no lead fits: the lead to start */ start?: { lead_type: string; goal_id: string | null } }
const SOLO = /^.*\broute=solo\b.*$/m;
/** Root's direct spawn rule (lead-layer spec 5), read from rows and the brief: the case 1-4 that lets root spawn this itself, or case 0
 *  with the lead to assign the work to. Case 3 is a lead or lead copy; 1 no live lead holds the work or its epic; 2 no product, or a
 *  planned brain or role of an ops member type (release, deploy, server work: `ops` in hierarchy.json); 4 a brief triage line with
 *  route=solo and risk=0. The lead is the epic holder (epicHolder), never the lead of the folder: two epics of one repo have two leads.
 *  Work that needs a team (teamSignal) has no direct case: it goes to the owner's fitting lead, else the epic's lead, else a new lead. */
export function rootRule(b: Record<string, unknown>, project: string | null | undefined, brief: string, types: (string | null | undefined)[] = []): RootRule {
  const p = path(project), x = (c: RootRule["case"], rule: string, say: string, lead: string | null = null): RootRule => ({ case: c, rule: `case ${c}: ${rule}`, say, lead });
  if (b.lead === true) return x(3, "the spawn is a lead or a lead copy", "A lead for this project");
  const mt = hierarchyConfig().member_types, ops = types.find((t) => t && (mt[t] ?? mt[t.split("-")[0]!])?.ops); // a brain or role (devops, devops-release)
  const g = goalFor(brief, b.goal_id)?.id ?? 0, held = epicHolder(g), gid = held ? `G${held.goal}` : g ? `G${g}` : null;
  // a verifier checks one result; ops work of an epic is one agent of the director, unless the spawn says team: true (AGENT-1164)
  const team = types.some((t) => t && memberFacts(t)?.checks_result) || (ops && !teamTrue(b.team)) ? null : teamSignal(b, brief);
  if (team) {
    const head = `no direct case: the work needs a team (${team})`;
    const fit = fittingLead(typeof b.job === "string" ? b.job : "", p), lead = fit?.name ?? held?.lead ?? null;
    if (lead) return { case: 0, rule: `${head}; ${fit ? `the owner's lead ${lead} fits (${fit.why})` : `${gid} has a lead, ${lead}`}. Root does not spawn builders for team work: assign ${gid ?? "the work"} to ${lead}`, say: `Started past the lead ${lead}`, lead, team };
    const lt = leadTypeFor(p);
    return { case: 0, rule: `${head} and no lead fits${p ? ` on ${p}` : ""}: start one: spawn lead_type ${lt} goal_id ${gid ?? "G<n> (the epic)"}`, say: "The work needs a team, and no lead was started", lead: null, team, start: { lead_type: lt, goal_id: gid } };
  }
  if (!p) return x(2, "the work has no product", "The work belongs to no project");
  if (!held) return x(1, `${gid ?? "the work"} has no live lead`, "The work has no lead running");
  if (ops) return x(2, `${ops} is ops work (release, deploy, server)`, "Release and server work is one agent's job");
  const tri = SOLO.exec(brief)?.[0];
  if (tri && /\brisk=0\b/.test(tri)) return x(4, "the brief's triage says route=solo and risk 0", "A small job for one agent");
  return { case: 0, rule: `no direct case: ${gid} has a lead, ${held.lead}. Root does not spawn on a led work: assign ${gid} to ${held.lead}`, say: `Started past the lead ${held.lead}`, lead: held.lead };
}

/** The one spawn permission check: why caller `a` may not spawn with body `b` into `project`, or null. Called before any row is made.
 *  The matrix (who may spawn which type) is hierarchy.json, read by spawnRule (hierarchy.ts); this function adds what only rows know:
 *  the led product, the work the lead holds, the boss. `childType` is the asked lead_type, else the planned brain or role; before the plan
 *  is made it is unknown and only the row checks run. */
export function maySpawn(a: AgentRow, b: Record<string, unknown>, project: string | null | undefined, brief: string, childType?: string, role?: string): Refusal | null {
  const h = hierarchyConfig();
  const leadType = typeof b.lead_type === "string" && b.lead_type ? b.lead_type : null, type = leadType ?? childType;
  if (b.lead === true && leadType && h.lead_types[leadType] == null) return { status: 422, error: `lead_type ${leadType} is not a lead type of hierarchy.json` };
  const goal = (): Refusal | null => { const x = goalForChild(a, b, brief, childType); return "error" in x ? x : null; };
  if (isDirector(a)) {
    if (b.kind === "member") return null; // channel bots
    const no = goal(); if (no) return no;
    if (b.lead === true) { // a top lead (or a lead copy without a type: job 1 rows)
      const v = leadType ? spawnRule(h, { kind: "director" }, leadType) : null;
      return v && !v.ok ? refusal("spawn-matrix", v.rule, "spawn a lead type the director may spawn") : null;
    }
    if (childType === undefined) return null; // before the plan: the type is unknown, so case 2 is unknown; the planned call decides
    const r = rootRule(b, project, brief, [childType, role]);
    return r.case === 0 && h.leads.root_rule === "refuse" ? { status: 422, error: `agentnet: ${r.rule} (leads.root_rule refuse, lead-layer spec 5).` } : null;
  }
  const mine = teamsOf(a.name);
  if (!isLead(a)) return refusal("not-lead", `you lead no active team${mine.length ? ` (${mine.map((t) => `team ${t.id} has lead ${t.lead}`).join(", ")})` : ""}`, "ask your boss to make you lead of a team");
  if (b.kind === "member") return { status: 403, error: "a lead spawns members and sub-team leads, not channel members" };
  if (b.lead === true && !leadType) return { status: 403, error: "a lead spawns a sub-team lead with lead_type <type>" };
  if (b.permissionMode === "bypassPermissions") return { status: 403, error: "bypassPermissions is for the owner only" };
  if (typeof b.boss === "string" && b.boss && b.boss !== a.name) return { status: 403, error: `a lead's member reports to the lead: boss must be ${a.name}` };
  const no = goal(); if (no) return no;
  if (!type) return null;
  const v = spawnRule(h, { kind: "lead", type: a.lead_type ?? h.director.spawns_leads[0]!, holdsWork: true }, type);
  if (!v.ok) return refusal("spawn-matrix", v.rule, "spawn a type your lead type allows");
  const led = mine.filter((t) => t.lead === a.name);
  return b.lead === true && led.length && led.every((t) => t.parent_id) ? refusal("max_team_depth", `you lead a sub-team, and max_team_depth is ${h.max_team_depth}`, "spawn a member") : null;
}

/** Does row `a` check results (a member type with checks_result in hierarchy.json, read from the brain id `<type>@v<n>` in its soul)? */
export const checksResult = (a: AgentRow): boolean => !!memberFacts((a.soul ?? "").split("@")[0]!)?.checks_result;

/** What the limits read from the machine. Read it first, then call spawnLimit with no await before the agent is stored:
 *  the count and the insert then happen in one turn of the loop, so 2 spawns cannot both take the last place. */
export interface SpawnReading { freeGb: number; mode: string }
export const spawnReading = async (): Promise<SpawnReading> => { const [gb, m] = await Promise.all([freeGb(), usageModeLater()]); return { freeGb: gb, mode: m.mode }; };

/** The lead layer limits (lead-layer spec 3.5), run after maySpawn allows: the name of the limit that refuses a new agent, or null.
 *  max_agents counts every live spawned agent; max_parallel counts the live agents a lead is boss of (sub-team leads and member copies too), halved in eco.
 *  Live: not archived and the snapshot is not gone or failed (a starting, stopping or snapshot-less row holds its place).
 *  A lead copy (lead and copy_of set) counts under neither limit: it is a lead with its own limit. */
export function spawnLimit(a: AgentRow, now: SpawnReading): Refusal | null {
  const L = hierarchyConfig().leads;
  const n = (where: string, ...p: string[]) => (db().query(`SELECT id FROM agents WHERE archived_at IS NULL AND kind = 'agent' AND director = 0 AND NOT (lead = 1 AND copy_of IS NOT NULL) AND ${where}`).all(...p) as { id: string }[])
    .filter((r) => { const life = get(r.id)?.life; return life !== "gone" && life !== "failed"; }).length;
  const all = n("1 = 1");
  if (all >= L.max_agents) return refusal("max_agents", `limit max_agents: ${all} live agents, the limit is ${L.max_agents}`, "queue the ticket or do it yourself", 429);
  if (isLead(a)) {
    const eco = now.mode === "eco", max = eco ? Math.max(1, Math.floor(L.max_parallel / 2)) : L.max_parallel, mine = n("boss = ?", a.name);
    if (mine >= max) return refusal("max_parallel", `limit max_parallel: ${a.name} has ${mine} live members, the limit is ${max}${eco ? " (halved in eco)" : ""}`, "queue the ticket or do it yourself", 429);
  }
  if (L.min_free_gb > 0) { const gb = now.freeGb; if (gb < L.min_free_gb) return refusal("min_free_gb", `limit min_free_gb: only ${gb.toFixed(1)} GB of free memory (RAM, not disk), the limit is ${L.min_free_gb} GB`, "queue the ticket or wait for memory; set leads.min_free_gb in config/hierarchy.json to change it", 429); }
  return null;
}

/** What the agents row adds to a status row (get_status, list_agents, the Home row): why the director spawned it directly (AGENT-1164),
 *  and for a lead its type and member types (AGENT-1165). */
export function rowFacts(id: string): { spawn_reason?: string; lead_type?: string | null; member_types?: string[] } {
  const r = db().query("SELECT spawn_reason, lead, lead_type, member_types FROM agents WHERE id = ?").get(id) as { spawn_reason: string | null; lead: number; lead_type: string | null; member_types: string | null } | null;
  if (!r) return {};
  let members: string[] = []; try { members = JSON.parse(r.member_types ?? "[]"); } catch { /* none */ }
  return { ...(r.spawn_reason ? { spawn_reason: r.spawn_reason } : {}), ...(r.lead ? { lead_type: r.lead_type, member_types: members } : {}) };
}
