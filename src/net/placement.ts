// Placement: where a new agent lands (name, boss, team) plus its routing (model, effort, soul). One deterministic function, no AI call.
// plan_spawn returns the plan with no side effects; /spawn calls the same function for every field the caller left out, then applies the team part.
import { readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { homedir } from "node:os";
import { db } from "../core/db";
import { dir } from "../core/config";
import { ensureSchema, live } from "./store";
import { directorName, isDirector } from "./roles";
import { getTeam, liveAgent, TEAM_ID, NAME_RE } from "./teams";
import { compactFor, windowTokens } from "./compact";
import { routeSpawn, type RouteInput, type Routed } from "./autoroute";
import { wsRoleSoul } from "./workspace";
import { pickBrain, type Brain } from "./brains";

/** Keywords per role for inferring the role from a job. Key order = tie-break order. */
export const ROLE_KEYWORDS: Record<string, string[]> = {
  doc: ["readme", "docs", "doc", "documentation", "typo", "copy", "changelog"],
  qa: ["test", "tests", "screenshot", "verify", "check"],
  "web-dev": ["ui", "page", "css", "vue", "frontend", "map", "card"],
  backend: ["api", "server", "db", "route", "endpoint", "fix", "bug", "build", "add"],
  designer: ["logo", "icon", "design"],
  researcher: ["research", "find", "compare", "list"],
  "mobile-dev": ["ios", "swift", "iphone"],
  devops: ["deploy", "launchd", "caddy", "dns", "docker"],
  architect: ["architecture", "plan", "tradeoff"],
  reviewer: ["review", "audit", "diff"],
  lookup: ["locate", "grep", "where"],
};
export interface PlacementConfig { team_by_project: boolean; naming: string; default_role: string; team_suffix: string; role_keywords: Record<string, string[]> }
export const PLACEMENT_DEFAULTS: PlacementConfig = { team_by_project: true, naming: "{role}-{n}", default_role: "backend", team_suffix: "-dev", role_keywords: ROLE_KEYWORDS };
/** $AGENTNET_HOME/config/placement.json; missing keys or a broken file fall back to the defaults. */
export function placementConfig(): PlacementConfig {
  try {
    const f = JSON.parse(readFileSync(process.env.AGENTNET_PLACEMENT_FILE ?? join(dir("config"), "placement.json"), "utf8"));
    const c = { ...PLACEMENT_DEFAULTS };
    if (typeof f.team_by_project === "boolean") c.team_by_project = f.team_by_project;
    if (typeof f.naming === "string" && f.naming.includes("{role}") && f.naming.includes("{n}")) c.naming = f.naming;
    if (typeof f.default_role === "string" && f.default_role) c.default_role = f.default_role;
    if (typeof f.team_suffix === "string" && /^[a-z0-9-]*$/.test(f.team_suffix)) c.team_suffix = f.team_suffix;
    if (f.role_keywords && typeof f.role_keywords === "object") {
      // A role listed in the file replaces its default list; unlisted roles keep theirs. New roles go after the defaults in the tie order.
      const rk: Record<string, string[]> = { ...ROLE_KEYWORDS };
      for (const [r, l] of Object.entries(f.role_keywords)) if (/^[a-z0-9-]+$/.test(r) && Array.isArray(l)) rk[r] = l.filter((w): w is string => typeof w === "string" && !!w.trim()).map((w) => w.trim().toLowerCase());
      c.role_keywords = rk;
    }
    return c;
  } catch { return { ...PLACEMENT_DEFAULTS }; }
}

export interface PlanInput extends Omit<RouteInput, "name"> { name?: string; role?: string; /** explicit brain name (brains.ts); else from the role */ brain?: string; project?: string; /** the project is only the caller's cwd fallback, a workspace soul may replace it */ projectDefault?: boolean; boss?: string; team?: string }
export interface TeamPlan { id: string; action: "join" | "create"; lead: string | null; members: string[] }
export interface Plan extends Routed {
  name: string; role: string; boss: string; project: string | null; team: TeamPlan | null; reasons: string[];
  /** Auto-compact window in tokens (the panel setting, per-role override). */
  compactWindow: number;
  /** true when a workspace soul chose the project (its repo) */
  workspaceProject?: true;
  /** The brain this agent starts from (null: brains are off on this machine). */
  brain: Brain | null;
}

const normPath = (p?: string) => (p ? resolve(p.replace(/^~(?=$|\/)/, homedir())).replace(/\/+$/, "") : null);
const tokens = (t: string) => new Set(t.toLowerCase().match(/[a-z0-9]+/g) ?? []);

/** Role from the job: whole-word matches against each role's keyword list. Most distinct matches wins; a tie goes to the earlier role in the list; no match = the default role. */
export function inferRole(job: string, cfg: PlacementConfig): { role: string; why: string } {
  const jw = tokens(job);
  let best: { role: string; hits: string[] } | null = null;
  for (const [role, kws] of Object.entries(cfg.role_keywords)) {
    const hits = [...new Set(kws)].filter((k) => jw.has(k));
    if (hits.length && (!best || hits.length > best.hits.length)) best = { role, hits };
  }
  return best ? { role: best.role, why: `role ${best.role}: job word${best.hits.length > 1 ? "s" : ""} ${best.hits.map((h) => `"${h}"`).join(", ")}` }
    : { role: cfg.default_role, why: `role ${cfg.default_role}: no job word matched a role keyword; the default` };
}

/** Next free `<role>-N`: the lowest N no live (unarchived) agent holds. A despawned agent frees its number, and the member lists of teams
 *  are not read: they keep names of agents that left long ago, which made the numbers only go up (mobile-dev-20 in a new team, 2026-11-12). */
export function nextName(role: string, pattern: string): string {
  ensureSchema();
  const taken = new Set((db().query("SELECT name FROM agents WHERE archived_at IS NULL").all() as { name: string }[]).map((r) => r.name));
  for (let n = 1; ; n++) { const name = pattern.replace("{role}", role).replace("{n}", String(n)); if (!taken.has(name)) return name; }
}

/** No team is made or joined by project: a team always has a lead, and a project's agents have none to name. Every agent without an
 *  explicit team hangs from root. A lead-less team of old data is left as it is and no new agent joins it. */
function placeTeam(project: string | null, reasons: string[]): { boss: string; team: TeamPlan | null } {
  reasons.push(project ? "no team: a team needs a lead, and none was named; boss root" : "no team: no project given; boss root");
  return { boss: "root", team: null };
}

/** The plan. No side effects: nothing is created and the pick scripts do not log. Explicit inputs win and say so in `reasons`. */
export async function planSpawn(i: PlanInput, opts: { log?: boolean } = {}): Promise<Plan> {
  const cfg = placementConfig(), reasons: string[] = [];
  let project = normPath(i.project);
  let name = i.name, role: string;
  if (name) { role = name.replace(/-\d+$/, ""); reasons.push(`name ${name}: explicit`); }
  else {
    if (i.role) { role = i.role; reasons.push(`role ${role}: explicit`); }
    else { const r = inferRole(i.job ?? "", cfg); role = r.role; reasons.push(r.why); }
    name = nextName(role, cfg.naming); reasons.push(`name ${name}: lowest ${role} number no live agent holds`);
  }
  // Brains replace the soul catalog: a catalog soul (explicit or picked) is no longer used. Only a workspace soul (ws/..., a repo's own
  // agent registered by an adopt run) still loads, after the brain, and starts the agent in its repo.
  const brain = pickBrain(role, i.brain);
  if (brain) reasons.push(brain.why);
  const warnings: string[] = [];
  let soul = i.soul?.startsWith("ws/") ? i.soul : undefined;
  if (i.soul && !soul) warnings.push(`soul ${i.soul} ignored: the soul catalog is switched off, use a brain`);
  const ws = !soul && (!i.project || i.projectDefault) ? wsRoleSoul(role) : null;
  if (ws) { soul = ws.id; project = normPath(ws.project); reasons.push(`soul ${ws.id}: workspace soul from run ${ws.run}`, `project ${project}: the soul's repo`); }
  let boss: string, team: TeamPlan | null;
  if (i.team) {
    const t = getTeam(i.team);
    // A team is joined only through a lead that is live (or is this agent: a lead joins its own team as it starts). A lead that left (despawned) leads nobody.
    const lead = t?.lead && t.members.includes(t.lead) && (t.lead === name || liveAgent(t.lead)) ? t.lead : null;
    // An explicit team that does not exist yet is created by this spawn (council and job teams are named at spawn time) when a boss that is not
    // root can lead it. With root as boss nobody can lead it, so no team is made. An id that cannot be a team id (an old agmsg team name) is ignored.
    const bossName = i.boss && i.boss !== directorName() && NAME_RE.test(i.boss) ? i.boss : null;
    let why = "";
    if (t) { team = lead ? { id: t.id, action: "join", lead, members: [...t.members, name] } : null; if (!lead) why = `; ignored: it has no live lead`; }
    else if (!TEAM_ID.test(i.team)) { team = null; why = " (not a valid team id, ignored)"; }
    else if (bossName) { team = { id: i.team, action: "create", lead: bossName, members: [bossName, name] }; why = `; new team, lead ${bossName}`; }
    else { team = null; why = "; not made: a team needs a lead and boss root cannot lead it"; }
    boss = i.boss ?? lead ?? "root";
    reasons.push(`team ${i.team}: explicit${why}`);
    if (i.boss) reasons.push(`boss ${i.boss}: explicit`);
  } else {
    const p = placeTeam(project, reasons);
    team = p.team; boss = i.boss ?? p.boss;
    if (i.boss) reasons.push(`boss ${i.boss}: explicit`);
  }
  // A member of a team with a lead reports to that lead, whatever boss was asked for (the lead itself keeps its own boss).
  if (team?.lead && team.lead !== name && boss !== team.lead) { reasons.push(`boss ${team.lead}: lead of team ${team.id}${i.boss ? ` (overrides explicit ${i.boss})` : ""}`); boss = team.lead; }
  const routed = await routeSpawn({ ...i, soul, name, brainName: brain?.name, noLog: !(opts.log ?? false) });
  if (i.model) reasons.push(`model ${i.model}: explicit`); else if (routed.model) reasons.push(`model ${routed.model}, effort ${routed.effort}: routed`);
  if (soul && !ws) reasons.push(`soul ${soul}: explicit`);
  return { ...routed, warnings: [...warnings, ...routed.warnings], brain, ...(ws ? { workspaceProject: true as const } : {}), name, role, boss, project, team, reasons: [...reasons, `compact window ${compactFor(name)}`], compactWindow: windowTokens(compactFor(name)) };
}
