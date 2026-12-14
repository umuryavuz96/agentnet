// Placement: where a new agent lands (name, boss, team) plus its routing (model, effort, soul). One deterministic function, no AI call.
// plan_spawn returns the plan with no side effects; /spawn calls the same function for every field the caller left out, then applies the team part.
import { readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { homedir } from "node:os";
import { db } from "../core/db";
import { dir } from "../core/config";
import { leftWork } from "./agentHome";
import { ensureSchema, live } from "./store";
import { directorName, isDirector } from "./roles";
import { getTeam, liveAgent, teamsOf, slug, TEAM_ID, NAME_RE } from "./teams";
import { hierarchyConfig } from "./hierarchy";
import { roleOfName } from "./agentName";
import { compactFor, windowTokens } from "./compact";
import { routeSpawn, type RouteInput, type Routed } from "./autoroute";
import { wsRoleSoul } from "./workspace";
import { brainNames, isDefaultBrain, pickBrain, type Brain } from "./brains";
import { pickTeam, teamLine } from "../packs/match";
import type { TeamPick } from "../packs/types";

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

export interface PlanInput extends Omit<RouteInput, "name"> { name?: string; role?: string; /** explicit brain name (brains.ts); else from the role */ brain?: string; project?: string; /** the project is only the caller's cwd fallback, a workspace soul may replace it */ projectDefault?: boolean; boss?: string; team?: string; /** a lead spawn (lead layer): its product and lead type; a copy names the agent it copies */ lead?: boolean; product?: string; leadType?: string; copyOf?: string }
export interface TeamPlan { id: string; action: "join" | "create"; lead: string | null; members: string[]; /** the product team of a new sub-team */ parent?: string }
export interface Plan extends Routed {
  name: string; role: string; boss: string; project: string | null; team: TeamPlan | null; reasons: string[];
  /** Auto-compact window in tokens (the panel setting, per-role override). */
  compactWindow: number;
  /** true when a workspace soul chose the project (its repo) */
  workspaceProject?: true;
  /** The brain this agent starts from (null: brains are off on this machine). */
  brain: Brain | null;
  /** The installed team pack that fits the job: a hint for the director, it changes nothing else in the plan. */
  pack: TeamPick | null;
  /** A lead spawn: its lead type (null: a lead copy or row without one) and the product it leads (default the project). Null: a member. */
  lead: { type: string | null; product: string | null } | null;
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
  for (let n = 1; ; n++) { const name = pattern.replace("{role}", role).replace("{n}", String(n)); if (!taken.has(name) && !leftWork(name).length) return name; } // the last agent of that number may have left work
}
/** The plan with a number that is free now: other starts of the role may have taken it while this one was planned. Call it with no await before createAgent. */
export function freshName(p: Plan): Plan {
  const name = nextName(p.role, placementConfig().naming), now = (n: string) => (n === p.name ? name : n); if (name === p.name) return p;
  return { ...p, name, team: p.team && { ...p.team, lead: p.team.lead && now(p.team.lead), members: p.team.members.map(now) }, reasons: [...p.reasons, `name ${name}: ${p.name} was taken meanwhile`] };
}

/** No team is made or joined by project: a team always has a lead, and a project's agents have none to name. Every agent without an
 *  explicit team hangs from root. A lead-less team of old data is left as it is and no new agent joins it. */
function placeTeam(project: string | null, reasons: string[]): { boss: string; team: TeamPlan | null } {
  reasons.push(project ? "no team: a team needs a lead, and none was named; boss root" : "no team: no project given; boss root");
  return { boss: "root", team: null };
}

type LeadRow = { name: string; lead: number | null; copy_of: string | null; product: string | null };
const liveRow = (name: string) => db().query("SELECT name, lead, copy_of, product FROM agents WHERE name = ? AND archived_at IS NULL").get(name) as LeadRow | null;
/** A lead's product team id: the product folder's name as a team id (agentnet for ~/projects/agentnet). */
const productTeam = (path: string | null | undefined) => { const id = path ? slug(basename(path)) : ""; return TEAM_ID.test(id) ? id : null; };
const joinOrCreate = (id: string, lead: string, name: string, parent?: string): TeamPlan => {
  const t = getTeam(id);
  return t ? { id, action: "join", lead, members: [...new Set([...t.members, lead, name])] } : { id, action: "create", lead, members: [...new Set([lead, name])], ...(parent ? { parent } : {}) };
};
/** Lead teams (hierarchy doc 5): a lead and its team go both ways. A top lead makes or joins its product team as lead; a sub-team lead makes
 *  or joins its sub-team under its boss's team; a copy of a lead joins the lead's team as a member and reports to the lead; an agent whose boss is a lead or a copy
 *  joins the team its boss sits in, and keeps that boss. Read from rows and hierarchy.json, never from names. Null = no lead team applies. */
function leadTeam(i: PlanInput, name: string, project: string | null, reasons: string[]): { team: TeamPlan; keepBoss: boolean } | null {
  if (i.lead && i.copyOf) {
    const orig = liveRow(i.copyOf), led = orig && teamsOf(orig.name).find((t) => t.lead === orig.name);
    const id = led?.id ?? productTeam(orig?.product ?? i.product ?? project);
    if (!orig || !id) return null;
    reasons.push(`team ${id}: a copy joins the team of ${orig.name}`);
    return { team: joinOrCreate(id, orig.name, name), keepBoss: false }; // AGENT-743: the copy sits under the lead
  }
  if (i.lead) {
    const level = (i.leadType && hierarchyConfig().lead_types[i.leadType]?.level) || "top"; // a lead row without a type acts as a top lead
    if (level === "top") {
      const base = productTeam(i.product ?? project); if (!base) return null;
      // One team has one lead, and a product can have many epic leads: a lead that finds the product team led by another live agent leads a team of its own.
      const held = getTeam(base), id = held?.state === "active" && held.lead && held.lead !== name && liveAgent(held.lead) ? slug(`${base}-${name}`) : base;
      reasons.push(id === base ? `team ${id}: a lead leads its product team` : `team ${id}: ${held!.lead} leads ${base}, so this lead leads a team of its own`);
      return { team: joinOrCreate(id, name, name), keepBoss: true };
    }
    const up = i.boss ? teamsOf(i.boss).find((t) => t.lead === i.boss) : undefined;
    const sub = hierarchyConfig().products.flatMap((p) => p.subteams ?? []).find((t) => t.lead === i.leadType)?.name ?? i.leadType!.replace(/-lead$/, "");
    const id = slug(`${up?.id ?? productTeam(i.product ?? project) ?? ""}-${sub}`); if (!TEAM_ID.test(id)) return null;
    reasons.push(`team ${id}: a sub-team lead leads its sub-team${up ? ` under ${up.id}` : ""}`);
    return { team: joinOrCreate(id, name, name, up?.id), keepBoss: true };
  }
  const b = i.boss ? liveRow(i.boss) : null;
  if (!b || !(b.lead || b.copy_of)) return null;
  const mine = teamsOf(b.name), t = mine.find((x) => x.lead === b.name) ?? mine[0];
  if (!t) { // a lead (or its copy) that started before lead teams has none: its next member makes or joins the lead's product team, with the copy
    const orig = b.copy_of ? db().query("SELECT name, lead, copy_of, product FROM agents WHERE id = ?").get(b.copy_of) as LeadRow | null : b;
    const led = orig && orig !== b ? teamsOf(orig.name).find((x) => x.lead === orig.name) : undefined;
    const id = led?.id ?? (orig?.lead ? productTeam(orig.product ?? b.product) : null); if (!orig || !id) return null;
    reasons.push(`team ${id}: the product team of boss ${b.name}`);
    const p = joinOrCreate(id, orig.name, name);
    return { team: { ...p, members: [...new Set([...p.members, b.name])] }, keepBoss: true };
  }
  reasons.push(`team ${t.id}: the team of boss ${b.name}`);
  return { team: { id: t.id, action: "join", lead: t.lead, members: [...new Set([...t.members, name])] }, keepBoss: true };
}

/** The brain of a lead of a type (AGENT-1169): its own text (a brain named like the type) wins over the `brain` of hierarchy.json. Null when
 *  neither file exists: the spawn then picks as for any other role. */
function leadBrain(i: PlanInput, role: string, project?: string | null): Brain | null {
  const type = i.lead ? i.leadType : undefined, t = type ? hierarchyConfig().lead_types[type] : undefined; if (!type || !t) return null;
  const names = brainNames(), own = names.includes(type), name = own ? type : t.brain;
  const b = own || names.includes(name) ? pickBrain(role, name, project) : null;
  return b && { ...b, why: `brain ${b.id}: ${own ? `the own text of lead type ${type}` : `lead type ${type} (brain ${name} in hierarchy.json)`}` };
}
/** The brain of a spawn: an explicit one, else a lead type's, else the passed role, else the passed need (each only past the default brain), else the plan's role. */
function spawnBrain(i: PlanInput, role: string, project?: string | null): Brain | null {
  if (i.brain) return pickBrain(role, i.brain, project);
  const lead = leadBrain(i, role, project); if (lead) return lead;
  for (const [from, value] of [["role", i.role], ["need", i.need]] as const) {
    const b = value ? pickBrain(value, undefined, project) : null;
    if (b && (b.source === "location" || !isDefaultBrain(b.name))) return { ...b, why: `${b.why} (from ${from})` };
  }
  const b = pickBrain(role, undefined, project);
  return b && { ...b, why: `${b.why} (from ${i.name ? "name" : i.role ? "role" : "job"})` };
}

/** The plan. No side effects: nothing is created and the pick scripts do not log. Explicit inputs win and say so in `reasons`. */
export async function planSpawn(i: PlanInput, opts: { log?: boolean } = {}): Promise<Plan> {
  const cfg = placementConfig(), reasons: string[] = [];
  let project = normPath(i.project);
  let name = i.name, role: string;
  if (name) { role = roleOfName(name); reasons.push(`name ${name}: explicit`); }
  else {
    if (i.role) { role = i.role; reasons.push(`role ${role}: explicit`); }
    else if (i.lead && i.leadType) { role = i.leadType; reasons.push(`role ${role}: the lead type`); }
    else { const r = inferRole(i.job ?? "", cfg); role = r.role; reasons.push(r.why); }
    name = nextName(role, cfg.naming); reasons.push(`name ${name}: lowest ${role} number no live agent holds`);
  }
  // Brains replace the soul catalog: a catalog soul (explicit or picked) is no longer used. Only a workspace soul (ws/..., a repo's own
  // agent registered by an adopt run) still loads, after the brain, and starts the agent in its repo.
  const brain = spawnBrain(i, role, project);
  if (brain) reasons.push(brain.why);
  const warnings: string[] = [];
  let soul = i.soul?.startsWith("ws/") ? i.soul : undefined;
  if (i.soul && !soul) warnings.push(`soul ${i.soul} ignored: the soul catalog is switched off, use a brain`);
  const ws = !soul && (!i.project || i.projectDefault) ? wsRoleSoul(role) : null;
  if (ws) { soul = ws.id; project = normPath(ws.project); reasons.push(`soul ${ws.id}: workspace soul from run ${ws.run}`, `project ${project}: the soul's repo`); }
  let boss: string, team: TeamPlan | null, keepBoss = false;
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
    const lt = leadTeam(i, name, project, reasons);
    const p = lt ? { team: lt.team, boss: "root" } : placeTeam(project, reasons);
    team = p.team; boss = i.boss ?? p.boss; keepBoss = !!lt?.keepBoss;
    if (i.boss) reasons.push(`boss ${i.boss}: explicit`);
  }
  // A member of a team with a lead reports to that lead, whatever boss was asked for (the lead itself keeps its own boss). A member a lead or copy spawns keeps that boss (a copy's member reports to the copy).
  if (!keepBoss && team?.lead && team.lead !== name && boss !== team.lead) { reasons.push(`boss ${team.lead}: lead of team ${team.id}${i.boss ? ` (overrides explicit ${i.boss})` : ""}`); boss = team.lead; }
  const routed = await routeSpawn({ ...i, soul, name, brainName: brain?.name, noLog: !(opts.log ?? false) });
  if (i.model) reasons.push(`model ${i.model}: explicit`); else if (routed.model) reasons.push(`model ${routed.model}, effort ${routed.effort}: routed${i.unlike ? `, unlike ${i.unlike}` : ""}`);
  if (soul && !ws) reasons.push(`soul ${soul}: explicit`);
  const lead = i.lead ? { type: i.leadType ?? null, product: normPath(i.product) ?? project } : null;
  if (lead) reasons.push(`lead ${lead.type ?? "(no type)"}: product ${lead.product ?? "(none)"}${i.product ? "" : ", the project"}`);
  const pack = i.brain || i.lead || i.copyOf ? null : pickTeam(i.job ?? "");
  if (pack) reasons.push(teamLine(pack));
  return { ...routed, warnings: [...warnings, ...routed.warnings], brain, pack, lead, ...(ws ? { workspaceProject: true as const } : {}), name, role, boss, project, team, reasons: [...reasons, `compact window ${compactFor(name)}`], compactWindow: windowTokens(compactFor(name)) };
}
