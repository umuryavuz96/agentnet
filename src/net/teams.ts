// Teams v1: a real team record on top of the implicit "same boss" grouping. Data only (no routes): routes.ts imports sameTeam for the
// message rule, teamRoutes.ts builds the HTTP surface. Members are agent NAMES, and only LIVE ones: a despawn moves the name to `past`
// (team_members.left_at), so a later agent that reuses the name never inherits the seat. The lead is a member while it is live.
import { basename } from "node:path";
import { db } from "../core/db";
import { emit, ensureSchema, flush } from "./store";
import { hierarchyConfig } from "./hierarchy";

export const TEAM_ID = /^[a-z0-9][a-z0-9-]{1,39}$/;
export const NAME_RE = /^[a-z0-9][a-z0-9-]{1,39}$/;
export interface Team { id: string; name: string; goal: string | null; lead: string | null; project: string | null; created: number; state: "active" | "archived"; /** the product team of a sub-team (hierarchy doc 5) */ parent_id: string | null; /** each member is standing, later joiners too */ standing: boolean; members: string[]; /** names that left (despawned): history only, never counted */ past: string[] }
export interface TeamTask { id: number; team: string; text: string; owner: string | null; status: "pending" | "in_progress" | "done"; created: number; updated: number }
interface TRow { id: string; name: string; goal: string | null; lead: string | null; project: string | null; created_at: number; state: string; parent_id?: string | null; standing?: number }

export const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
const names = (id: string, left: boolean) => (db().query(`SELECT agent FROM team_members WHERE team_id = ? AND left_at IS ${left ? "NOT " : ""}NULL ORDER BY added_at, agent`).all(id) as { agent: string }[]).map((r) => r.agent);
const members = (id: string) => names(id, false);
const toTeam = (r: TRow): Team => ({ id: r.id, name: r.name, goal: r.goal, lead: r.lead, project: r.project, created: r.created_at, state: r.state === "archived" ? "archived" : "active", parent_id: r.parent_id ?? null, standing: !!r.standing, members: members(r.id), past: names(r.id, true) });

/** Last known boss of each member, from its newest agents row (despawned rows keep their boss), so a retired member stays under its boss in the crew tree. */
export function memberBosses(id: string): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const n of [...members(id), ...names(id, true)]) { const r = db().query("SELECT boss FROM agents WHERE name = ? ORDER BY gen DESC LIMIT 1").get(n) as { boss: string | null } | null; if (r) out[n] = r.boss; }
  return out;
}
export function getTeam(id: string): Team | null { ensureSchema(); const r = db().query("SELECT * FROM teams WHERE id = ?").get(id) as TRow | null; return r ? toTeam(r) : null; }
export function listTeams(all = false): Team[] { ensureSchema(); return (db().query(`SELECT * FROM teams ${all ? "" : "WHERE state = 'active'"} ORDER BY created_at, id`).all() as TRow[]).map(toTeam); }

/** "Lead" is one fact (goal-handover spec 3): `teams.lead` of an active team. `agents.lead` is its stored copy, and this is its writer
 *  after the spawn: 1 when the agent (or the original of this copy) leads an active team, else 0. A top product team also sets the lead's
 *  product; no other team does. `onlySet` (the boot migration) clears nothing. A 0 to 1 change is told to `onPromoted`. */
let promoted: (name: string, team: string) => void = () => {};
export const onPromoted = (fn: typeof promoted) => { promoted = fn; };
export function projectLead(name: string | null | undefined, onlySet = false): void {
  if (!name) return;
  type R = { id: string; name: string; lead: number | null; copy_of: string | null; director: number | null };
  const a = db().query("SELECT id, name, lead, copy_of, director FROM agents WHERE name = ? AND archived_at IS NULL").get(name) as R | null;
  if (!a || a.director) return;
  const origin = a.copy_of ? (db().query("SELECT name FROM agents WHERE id = ?").get(a.copy_of) as { name: string } | null)?.name ?? a.name : a.name;
  const led = db().query("SELECT * FROM teams WHERE lead = ? AND state = 'active' ORDER BY parent_id IS NOT NULL, created_at").all(origin) as TRow[];
  if (!led.length && onlySet) return;
  if (!!a.lead !== !!led.length) db().run("UPDATE agents SET lead = ? WHERE id = ?", [led.length ? 1 : 0, a.id]);
  const top = led.find((t) => !t.parent_id && t.project && t.id === slug(basename(t.project)));
  if (top && !a.copy_of) db().run("UPDATE agents SET product = ? WHERE id = ?", [top.project, a.id]);
  if (!a.lead && led.length) promoted(a.name, led[0]!.id);
  if (!a.copy_of) for (const c of db().query("SELECT name FROM agents WHERE copy_of = ? AND archived_at IS NULL").all(a.id) as { name: string }[]) projectLead(c.name, onlySet);
}
/** Boot, safe to run again: each lead of an active team gets its flag. It clears none. */
export function migrateLeads(): void {
  ensureSchema();
  for (const r of db().query("SELECT DISTINCT lead FROM teams WHERE state = 'active' AND lead IS NOT NULL").all() as { lead: string }[]) projectLead(r.lead, true);
}

/** Every new agent and team needs a goal: the outcome that means it is done (not what it does). AGENTNET_REQUIRE_GOAL=0 turns the rule off for old callers. */
export const GOAL_MIN = 8, GOAL_MSG = "goal is required: what does done look like?";
export const goalRequired = () => process.env.AGENTNET_REQUIRE_GOAL !== "0";
/** Null when fine, else the 422 detail. */
export const goalError = (g: unknown): string | null => (!goalRequired() || (typeof g === "string" && g.trim().length >= GOAL_MIN) ? null : GOAL_MSG);
/** A team always has a lead: the one agent that hangs from the team's boss, while the members report to it. */
export const LEAD_MSG = "a team needs a lead: give the name of a live agent as lead";
export interface TeamInput { name: string; goal?: string; lead?: string; project?: string; members?: string[]; id?: string; /** the product team this sub-team belongs to */ parent?: string }
export function createTeam(i: TeamInput, now = Date.now()): Team {
  ensureSchema();
  const name = i.name.trim(); if (!name || name.length > 60) throw new Error("name is required (max 60 characters)");
  const id = i.id ?? slug(name); if (!TEAM_ID.test(id)) throw new Error("team id must match ^[a-z0-9][a-z0-9-]{1,39}$");
  if (getTeam(id)) throw new Error(`team ${id} exists already`);
  if (!i.lead) throw new Error(LEAD_MSG);
  if (!NAME_RE.test(i.lead)) throw new Error("lead must be an agent name");
  if (i.parent) { // the depth rule: a team may hold many sub-teams; the chain of parents never passes max_team_depth
    let p = getTeam(i.parent), depth = 2; if (!p) throw new Error(`no parent team ${i.parent}`);
    while (p.parent_id && depth <= 9) { const up = getTeam(p.parent_id); if (!up) break; p = up; depth++; }
    const max = hierarchyConfig().max_team_depth;
    if (depth > max) throw new Error(`max_team_depth ${max}: ${i.parent} is a sub-team, and a sub-team holds no team`);
  }
  db().run("INSERT INTO teams (id, name, goal, lead, project, created_at, parent_id) VALUES (?, ?, ?, ?, ?, ?, ?)", [id, name, i.goal?.slice(0, 500) ?? null, i.lead ?? null, i.project ?? null, now, i.parent ?? null]);
  for (const m of new Set([...(i.lead ? [i.lead] : []), ...(i.members ?? [])])) if (NAME_RE.test(m)) addMember(id, m, now);
  projectLead(i.lead);
  return getTeam(id)!;
}
export function updateTeam(id: string, p: { name?: string; goal?: string | null; lead?: string | null; project?: string | null }): Team | null {
  const t = getTeam(id); if (!t) return null;
  const name = p.name?.trim() || t.name, goal = p.goal === undefined ? t.goal : p.goal?.slice(0, 500) ?? null, lead = p.lead === undefined ? t.lead : p.lead, project = p.project === undefined ? t.project : p.project;
  if (lead && !NAME_RE.test(lead)) throw new Error("lead must be an agent name");
  if (!lead && t.members.length) throw new Error(LEAD_MSG); // a lead is replaced, never cleared, while members remain
  db().run("UPDATE teams SET name = ?, goal = ?, lead = ?, project = ? WHERE id = ?", [name, goal, lead, project, id]);
  if (lead) addMember(id, lead);
  if (t.lead !== lead) projectLead(t.lead);
  projectLead(lead);
  return getTeam(id);
}
/** An archived team has no members: whoever sat in it moves to `past`, so a name that is reused later never shows as a member of a finished team. */
export function archiveTeam(id: string, now = Date.now()): Team | null {
  const t = getTeam(id); if (!t) return null;
  db().run("UPDATE teams SET state = 'archived' WHERE id = ?", [id]);
  db().run("UPDATE team_members SET left_at = ? WHERE team_id = ? AND left_at IS NULL", [now, id]);
  projectLead(t.lead);
  return getTeam(id);
}
// ---------- standing ----------
// The agents row's `standing` is the one fact the rules read (finish.ts, sleep.ts, ageout.ts, the restart after a server start).
/** The rows the owner may switch: agents that agentnet itself runs. The director and the scan are standing by their role; a channel member and a terminal session are not agentnet's to restart. */
const SWITCHABLE = "archived_at IS NULL AND kind = 'agent' AND origin = 'spawned' AND director = 0 AND scan = 0";
/** Set the flag of the live agent of this name. False: there is none that may be switched. */
export function markStanding(name: string, on: boolean, now = Date.now()): boolean {
  const r = db().query(`SELECT id FROM agents WHERE name = ? AND ${SWITCHABLE}`).get(name) as { id: string } | null;
  if (!r) return false;
  if (db().run("UPDATE agents SET standing = ? WHERE id = ? AND standing != ?", [on ? 1 : 0, r.id, on ? 1 : 0]).changes) { emit({ agent: r.id, type: "AgentStanding", data: { standing: on }, source: "service", ts: now }); flush(); } // the page redraws the row
  return true;
}
/** What the page draws: the flag, and whether the owner may switch it. */
export function standingOf(id: string): { standing: boolean; standingSwitch: boolean } {
  const r = db().query(`SELECT standing, (${SWITCHABLE}) AS sw FROM agents WHERE id = ?`).get(id) as { standing: number; sw: number } | null;
  return { standing: !!r?.standing, standingSwitch: !!r?.sw };
}
export const inStandingTeam = (name: string) => teamsOf(name).some((t) => t.standing);
/** On: the team and each member. Off: each member that no other standing team holds. */
export function setTeamStanding(id: string, on: boolean): Team | null {
  const t = getTeam(id); if (!t) return null;
  db().run("UPDATE teams SET standing = ? WHERE id = ?", [on ? 1 : 0, id]);
  for (const m of t.members) markStanding(m, on || inStandingTeam(m));
  return getTeam(id);
}

/** An agent joining an archived team brings it back (a finished team that gets new work is active again). */
export function addMember(id: string, agent: string, now = Date.now()) {
  db().run("INSERT INTO team_members (team_id, agent, added_at) VALUES (?, ?, ?) ON CONFLICT (team_id, agent) DO UPDATE SET left_at = NULL, added_at = excluded.added_at WHERE left_at IS NOT NULL", [id, agent, now]); // a name that left and comes back is a new seat
  if (db().run("UPDATE teams SET state = 'active' WHERE id = ? AND state = 'archived'", [id]).changes) projectLead(getTeam(id)?.lead); // a team that comes back has its lead again
  if (getTeam(id)?.standing) markStanding(agent, true);
}
/** A team never stays without a lead: when its lead is removed, the team is archived (a new spawn of a lead brings it back). */
export function removeMember(id: string, agent: string) { db().run("DELETE FROM team_members WHERE team_id = ? AND agent = ?", [id, agent]); const t = getTeam(id); if (t?.lead === agent) archiveTeam(id); }
/** Active teams an agent sits in. */
export function teamsOf(agent: string): Team[] { ensureSchema(); return (db().query("SELECT t.* FROM teams t JOIN team_members m ON m.team_id = t.id WHERE m.agent = ? AND m.left_at IS NULL AND t.state = 'active' ORDER BY t.created_at").all(agent) as TRow[]).map(toTeam); }
/** The message rule: two agents may talk, whoever their boss is, when they share an active team (the lead is a member). */
export function sameTeam(a: string, b: string): boolean {
  ensureSchema();
  return !!db().query("SELECT 1 FROM team_members x JOIN team_members y ON y.team_id = x.team_id JOIN teams t ON t.id = x.team_id WHERE x.agent = ? AND y.agent = ? AND x.left_at IS NULL AND y.left_at IS NULL AND t.state = 'active' LIMIT 1").get(a, b);
}
export const liveAgent = (name: string) => !!db().query("SELECT 1 FROM agents WHERE name = ? AND archived_at IS NULL").get(name);
const everAgent = (name: string) => !!db().query("SELECT 1 FROM agents WHERE name = ?").get(name);
/** A name that had an agent and has none live now. A name never spawned is not gone. */
export const goneAgent = (name: string) => everAgent(name) && !liveAgent(name);
type Director = (name: string) => boolean;
/** Archive the active team when its lead has left for good (no team without a lead) or no live member is left (an unarchived agent row counts as live, so channel bots keep their team open;
 *  `isDirector` names the director, which is always live and so never keeps a team open alone). Returns whether it was archived. */
function closeIfDead(t: Team, isDirector: Director): boolean {
  const leadGone = !t.lead || !t.members.includes(t.lead) || goneAgent(t.lead);
  if (t.state !== "active" || (!leadGone && t.members.some((m) => !isDirector(m) && liveAgent(m)))) return false;
  archiveTeam(t.id); return true;
}
/** After `agent` was despawned: it leaves every active team it sat in (the name moves to `past`, so an agent that reuses the name starts
 *  clean), and each of those teams with no live member left is archived. Only called on a despawn, so a team that never had an agent is
 *  never touched. Returns the archived ids. */
export function leaveTeams(agent: string, isDirector: Director = () => false, now = Date.now()): string[] {
  const done: string[] = [];
  for (const t of teamsOf(agent)) {
    db().run("UPDATE team_members SET left_at = ? WHERE team_id = ? AND agent = ? AND left_at IS NULL", [now, t.id, agent]);
    if (closeIfDead(getTeam(t.id)!, isDirector)) done.push(t.id);
  }
  return done;
}
export interface StaleChange { team: string; left: string[]; archived: boolean; /** the team was archived already: only its member list is cleaned */ was?: "archived" }
/** One sweep for data from before members left on despawn: a member that has an agents row but no live one is gone, so it moves to `past`,
 *  and a team left with no live member is archived. An archived team that still lists members gets them moved to `past`. A name with no agents row at all (planned, not spawned yet) stays. `dry` only lists. */
export function closeStaleTeams(isDirector: Director = () => false, opts: { dry?: boolean; now?: number } = {}): StaleChange[] {
  ensureSchema();
  const out: StaleChange[] = [], now = opts.now ?? Date.now();
  for (const t of listTeams(true)) {
    if (t.state === "archived") { // a finished team lists nobody: before this rule a despawn left the names in
      if (t.members.length) { if (!opts.dry) archiveTeam(t.id, now); out.push({ team: t.id, left: t.members, archived: true, was: "archived" }); }
      continue;
    }
    const gone = t.members.filter((m) => everAgent(m) && !liveAgent(m)), leadless = !t.lead || gone.includes(t.lead); // no team without a lead
    if (!gone.length && !leadless) continue;
    const rest = t.members.filter((m) => !gone.includes(m));
    const archived = leadless || !rest.some((m) => !isDirector(m) && liveAgent(m));
    if (!opts.dry) {
      for (const m of gone) db().run("UPDATE team_members SET left_at = ? WHERE team_id = ? AND agent = ? AND left_at IS NULL", [now, t.id, m]);
      if (archived) archiveTeam(t.id);
    }
    out.push({ team: t.id, left: gone, archived });
  }
  return out;
}
/** Teams where `agent` is a non-lead member of a team that has a live lead: the lead is the only door into them for outsiders.
 *  A lead that was despawned (no live agent row) opens no door, so the gate lifts and the boss chain and root reach the members. */
const gatedTeams = (agent: string) => teamsOf(agent).filter((t) => t.lead && t.lead !== agent && t.members.includes(t.lead) && liveAgent(t.lead));
/** The lead of the active team `to` belongs to, when `to` is not that lead; else null. */
export const leadGate = (to: string): string | null => gatedTeams(to)[0]?.lead ?? null;
/** Does the lead gate let `from` reach `to`? Yes when `to` is gated by no team, or `from` sits in one of the teams that gate it. */
export function gatePasses(from: string, to: string): boolean {
  const g = gatedTeams(to);
  return !g.length || g.some((t) => t.members.includes(from));
}
export const isMember = (id: string, agent: string) => !!db().query("SELECT 1 FROM team_members WHERE team_id = ? AND agent = ? AND left_at IS NULL").get(id, agent);

// ---------- board ----------
const toTask = (r: { id: number; team_id: string; text: string; owner: string | null; status: string; created_at: number; updated_at: number }): TeamTask =>
  ({ id: r.id, team: r.team_id, text: r.text, owner: r.owner, status: r.status === "done" ? "done" : r.status === "in_progress" ? "in_progress" : "pending", created: r.created_at, updated: r.updated_at });
export const teamTasks = (id: string): TeamTask[] => (db().query("SELECT * FROM team_tasks WHERE team_id = ? ORDER BY id").all(id) as never[]).map(toTask);
export function addTeamTask(id: string, text: string, owner: string | null, now = Date.now()): TeamTask {
  const r = db().run("INSERT INTO team_tasks (team_id, text, owner, created_at, updated_at) VALUES (?, ?, ?, ?, ?)", [id, text.trim().slice(0, 300), owner, now, now]);
  return teamTasks(id).find((t) => t.id === Number(r.lastInsertRowid))!;
}
export const getTeamTask = (tid: number): TeamTask | null => { const r = db().query("SELECT * FROM team_tasks WHERE id = ?").get(tid) as never; return r ? toTask(r) : null; };
export function setTeamTask(tid: number, p: { status?: TeamTask["status"]; owner?: string | null }, now = Date.now()): TeamTask | null {
  const t = getTeamTask(tid); if (!t) return null;
  db().run("UPDATE team_tasks SET status = ?, owner = ?, updated_at = ? WHERE id = ?", [p.status ?? t.status, p.owner === undefined ? t.owner : p.owner, now, tid]);
  return getTeamTask(tid);
}
