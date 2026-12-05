// Placement: where a new agent lands (name, boss, team) plus its routing (model, effort, soul). One deterministic function, no AI call.
// plan_spawn returns the plan with no side effects; /spawn calls the same function for every field the caller left out, then applies the team part.
import { readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { homedir } from "node:os";
import { db } from "../core/db";
import { dir } from "../core/config";
import { ensureSchema, live } from "./store";
import { directorName, isDirector } from "./roles";
import { listTeams, getTeam, TEAM_ID, NAME_RE } from "./teams";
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

/** The project's own archived lead-less team, reopened instead of a numbered new one (agentnet-dev-60, 2026-12-05). The one with the plain id first, else the newest. */
function archivedOf(project: string, base: string) {
  const old = listTeams(true).filter((t) => t.state === "archived" && !t.lead && t.project && normPath(t.project) === project);
  return old.find((t) => t.id === base) ?? old.sort((a, b) => b.created - a.created)[0] ?? null;
}

function placeTeam(name: string, project: string | null, cfg: PlacementConfig, reasons: string[]): { boss: string; team: TeamPlan | null } {
  if (!project) { reasons.push("no team: no project given; boss root"); return { boss: "root", team: null }; }
  if (!cfg.team_by_project) { reasons.push("no team: team-by-project is off; boss root"); return { boss: "root", team: null }; }
  // A team with a lead was formed on purpose (council, root) for one job: only an explicit --team joins it. Auto-join and
  // auto-create use the lead-less project teams only, and leave members of led teams alone (designer-1 landed in the hooks
  // gallery council for an unrelated logo job, 2026-11-09).
  const teams = listTeams(), led = new Set(teams.filter((t) => t.lead).flatMap((t) => t.members));
  const joined = teams.find((t) => !t.lead && t.project && normPath(t.project) === project);
  if (joined) {
    reasons.push(joined.lead ? `joins team ${joined.id} (same project); boss is its lead ${joined.lead}` : `joins team ${joined.id} (same project); it has no lead, boss root`);
    return { boss: joined.lead ?? "root", team: { id: joined.id, action: "join", lead: joined.lead, members: [...joined.members, name] } };
  }
  const other = live().find((s) => s.name !== name && !isDirector(s) && !led.has(s.name) && s.project && normPath(s.project) === project);
  if (other) {
    const base = (basename(project).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") + cfg.team_suffix).slice(0, 40);
    const old = archivedOf(project, base);
    if (old) { reasons.push(`reopens team ${old.id}: its archived lead-less team on this project; ${other.name} already works here, no lead, boss root`); return { boss: "root", team: { id: old.id, action: "join", lead: null, members: [other.name, name] } }; }
    let id = base, k = 2; while (!TEAM_ID.test(id) || getTeam(id)) id = `${base.slice(0, 36)}-${k++}`;
    // No lead: whoever came first is not automatically fit to lead (a QA audit ended up leading a release job). Both keep
    // their own boss and share the board; a lead exists only when someone names one (council spawn, root).
    reasons.push(`new team ${id}: ${other.name} already works on this project; no lead, boss root`);
    return { boss: "root", team: { id, action: "create", lead: null, members: [other.name, name] } };
  }
  // Every agent on a project is in that project's team, even alone: the first one creates it, lead-less.
  const base = (basename(project).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") + cfg.team_suffix).slice(0, 40);
  const old = archivedOf(project, base);
  if (old) { reasons.push(`reopens team ${old.id}: its archived lead-less team on this project; no lead, boss root`); return { boss: "root", team: { id: old.id, action: "join", lead: null, members: [name] } }; }
  let id = base, k = 2; while (!TEAM_ID.test(id) || getTeam(id)) id = `${base.slice(0, 36)}-${k++}`;
  reasons.push(`new team ${id}: first agent on this project; no lead, boss root`);
  return { boss: "root", team: { id, action: "create", lead: null, members: [name] } };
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
    const t = getTeam(i.team), lead = t?.lead && t.members.includes(t.lead) ? t.lead : null; // a lead that left (despawned) leads nobody
    if (t) team = { id: t.id, action: "join", lead, members: [...t.members, name] };
    else if (TEAM_ID.test(i.team)) {
      // An explicit team that does not exist yet is created by this spawn (council and job teams are named at spawn time). A boss that is not
      // root leads it; with root as boss it stays lead-less. An id that cannot be a team id (an old agmsg team name) is still ignored.
      const bossName = i.boss && i.boss !== directorName() && NAME_RE.test(i.boss) ? i.boss : null;
      team = { id: i.team, action: "create", lead: bossName, members: [...(bossName ? [bossName] : []), name] };
    } else team = null;
    boss = i.boss ?? lead ?? "root";
    reasons.push(`team ${i.team}: explicit${t ? "" : team ? `; new team, ${team.lead ? `lead ${team.lead}` : "no lead"}` : " (not a valid team id, ignored)"}`);
    if (i.boss) reasons.push(`boss ${i.boss}: explicit`);
  } else {
    const p = placeTeam(name, project, cfg, reasons);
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
