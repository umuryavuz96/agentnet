// The default hierarchy as data (docs/plans/hierarchy-2026-12-06.md 4, 5, 7): lead types, member types, who spawns whom, team depth,
// plus the lead layer limits (docs/plans/lead-layer-spec-2026-12-06.md 3.5). One loader, like placementConfig(); the repo example file is
// the default. Code reads `level`, `members` and `subteam_leads`, never a type name. scripts/hierarchy-check.ts uses the same rule.
import { readFileSync } from "node:fs";
import { freemem, totalmem } from "node:os";
import { join } from "node:path";
import { dir } from "../core/config";
import { runLater } from "../core/run";
import { brainFacts, brainNames } from "./brains";
import { roleOfName } from "./agentName";

export type Level = "top" | "sub";
export interface LeadType { does: string; brain: string; level: Level; members: string[]; subteam_leads?: string[]; /** A top lead with any_brain also spawns every type that has a brain file (no config edit for a new brain). */ any_brain?: boolean; /** The model and effort of a standing lead of this type (unset: LEAD_PICK_DEFAULT). */ model?: string; effort?: string }
export interface Team { name?: string; product?: string; lead: string; members: string[]; subteams?: Team[] }
export interface Limits { max_parallel: number; max_agents: number; min_free_gb: number; fix_rounds: number; /** lead-layer spec 5: a root spawn outside cases 1-4 is named (warn) or refused (refuse) */ root_rule: RootRuleMode; /** AGENT-1166: minutes a lead may hold an epic with nobody on it before the director gets one notice; 0 = off */ idle_epic_min: number }
export type RootRuleMode = "warn" | "refuse";
export interface Hierarchy {
  version: number; max_team_depth: number;
  member_types: Record<string, { does: string; builds: boolean; checks_result?: boolean; spawns?: string[]; /** release, deploy and server work: root spawns it directly (lead-layer spec 5 case 2) */ ops?: boolean }>;
  lead_types: Record<string, LeadType>;
  director: { spawns_leads: string[]; spawns_members_directly_when: string[] };
  products: Team[];
  leads: Limits;
  /** Who starts a copy and where it hangs (copies.ts): same_boss false would let the caller be its boss. */
  copies?: { by: string; same_boss: boolean; adds_depth: boolean };
}
/** The caller of a spawn, as the server knows it from its row. */
export type Caller = { kind: "director" } | { kind: "lead"; type: string; holdsWork: boolean } | { kind: "member"; type: string };
export interface Verdict { ok: boolean; rule: string }

/** The default free-memory floor for a new agent: 15 % of this machine's RAM, at most 3 GB. An 8 GB Mac gets 1.2 GB, so it can start an agent;
 *  a 16 GB Mac or larger gets 2.4 to 3 GB. A value in hierarchy.json is used exactly as written. */
export const defaultMinFreeGb = (totalBytes: number = totalmem()): number => Math.min(3, Math.round((totalBytes / 2 ** 30) * 0.15 * 10) / 10);
export const LIMIT_DEFAULTS: Limits = { max_parallel: 3, max_agents: 14, min_free_gb: 3, fix_rounds: 2, root_rule: "warn", idle_epic_min: 15 };
export const EXAMPLE_FILE = join(import.meta.dir, "..", "..", "config", "hierarchy.example.json");
const read = (f: string) => JSON.parse(readFileSync(f, "utf8")) as Partial<Hierarchy>;
/** $AGENTNET_HOME/config/hierarchy.json (env AGENTNET_HIERARCHY_FILE); a missing or broken file falls back to the repo example. */
export function hierarchyConfig(): Hierarchy {
  let f: Partial<Hierarchy>;
  try { f = read(process.env.AGENTNET_HIERARCHY_FILE ?? join(dir("config"), "hierarchy.json")); } catch { f = read(EXAMPLE_FILE); }
  const l: Partial<Limits> = f.leads ?? {}, leads = { ...LIMIT_DEFAULTS, min_free_gb: defaultMinFreeGb() };
  for (const k of ["max_parallel", "max_agents", "min_free_gb", "fix_rounds", "idle_epic_min"] as const) if (typeof l[k] === "number" && l[k]! >= 0) leads[k] = l[k]!;
  if (l.root_rule === "warn" || l.root_rule === "refuse") leads.root_rule = l.root_rule;
  return { ...(f as Hierarchy), leads };
}

export const LEAD_PICK_DEFAULT = { model: "opus", effort: "medium" };
/** "model/effort" of a standing lead of this type; null for a type that is no lead type. */
export function leadPick(type: string): string | null {
  const t = hierarchyConfig().lead_types[type];
  return t ? `${t.model ?? LEAD_PICK_DEFAULT.model}/${t.effort ?? LEAD_PICK_DEFAULT.effort}` : null;
}

/** The one lead rule (AGENT-1169): the lead type a spawn body asks for, or null. A `lead_type` field asks for that type (a wrong one is
 *  refused by maySpawn); else a `role`, else the role of the `name`, that is a lead type of hierarchy.json and no member type. `lead: false`
 *  says no, and a copy keeps the fields of its original (copies.ts). The script, the spawn tool and plan_spawn all pass through it. */
export function leadAsked(b: Record<string, unknown>, h: Hierarchy = hierarchyConfig()): string | null {
  if (b.lead === false || b.copy_of != null) return null;
  const s = (x: unknown) => (typeof x === "string" ? x.trim() : "");
  if (s(b.lead_type)) return s(b.lead_type);
  const role = s(b.role) || (s(b.name) ? roleOfName(s(b.name)) : "");
  return role && h.lead_types[role] && !h.member_types[role] ? role : null;
}
/** Make the asked lead explicit in the body (lead and lead_type), so every later check and the launcher read it from fields. */
export function markLead<T extends Record<string, unknown>>(b: T): T {
  const type = leadAsked(b); if (type) Object.assign(b, { lead: true, lead_type: type });
  return b;
}

export interface MemberFacts { does: string; builds: boolean; checks_result?: boolean; ops?: boolean }
/** The facts of a member type: its member_types entry, else its brain's frontmatter (defaults: builds true, checks_result false), else undefined. */
export function memberFacts(type: string): MemberFacts | undefined {
  return hierarchyConfig().member_types[type] ?? brainFacts(type) ?? undefined;
}

/** The types lead type `type` may spawn: its members, every brain for a top lead with any_brain, its sub-team leads. A lead row stores
 *  this list at spawn (AGENT-1165). */
export function spawnableTypes(h: Hierarchy, type: string): string[] {
  const t = h.lead_types[type];
  return t ? [...new Set([...t.members, ...(t.level === "top" && t.any_brain ? brainNames().filter((n) => !h.lead_types[n]) : []), ...(t.level === "top" ? t.subteam_leads ?? [] : [])])] : [];
}
/** The types lead type `t` may spawn, and how to name them: a refusal carries this so the lead can retry with a valid name. */
export function spawnable(h: Hierarchy, type: string): string {
  const names = spawnableTypes(h, type);
  return `as ${type} you may spawn: ${names.join(", ")} (name an agent <type>-<n>, for example ${names[0] ?? "backend"}-1)`;
}

/** May `caller` spawn an agent of `child` type for this work? `directException`: one of director.spawns_members_directly_when holds. */
export function spawnRule(h: Hierarchy, caller: Caller, child: string, work: { directException?: boolean } = {}): Verdict {
  const lead = h.lead_types[child];
  const t0 = caller.kind === "lead" ? h.lead_types[caller.type] : undefined;
  const wide = t0?.level === "top" && !!t0.any_brain; // any_brain: every member type and every brain file
  const member = h.member_types[child] ?? (wide && !lead && brainFacts(child) ? { does: "", builds: true } : undefined);
  if (!lead && !member) return { ok: false, rule: `unknown type ${child}${caller.kind === "lead" && h.lead_types[caller.type] ? `; ${spawnable(h, caller.type)}` : ""}` };
  if (caller.kind === "member") return { ok: false, rule: "a member spawns nobody" };
  if (caller.kind === "director") {
    if (lead) return h.director.spawns_leads.includes(child) ? { ok: true, rule: "director spawns a top lead" } : { ok: false, rule: `a ${child} is spawned by its top lead, not the director` };
    return work.directException ? { ok: true, rule: "director spawns a member: no lead holds this work" } : { ok: false, rule: "assign the work to its lead" };
  }
  const t = h.lead_types[caller.type];
  if (!t) return { ok: false, rule: `unknown lead type ${caller.type}` };
  if (!caller.holdsWork) return { ok: false, rule: "a lead spawns only for a work it holds" };
  if (member) return t.members.includes(child) || wide ? { ok: true, rule: `${caller.type} spawns its member ${child}` } : { ok: false, rule: `${child} is not a member type of ${caller.type}; ${spawnable(h, caller.type)}` };
  if (t.level !== "top") return { ok: false, rule: "a sub-team lead spawns its members only (no third level)" };
  return (t.subteam_leads ?? []).includes(child) ? { ok: true, rule: `${caller.type} spawns sub-team lead ${child}` } : { ok: false, rule: `${child} is not a sub-team lead of ${caller.type}; ${spawnable(h, caller.type)}` };
}

/** Memory a new process can get, in GB. macOS: free + inactive + speculative + purgeable pages (os.freemem counts free pages only,
 *  about 0.5 GB on a busy 16 GB machine with 4.8 GB to give). Elsewhere os.freemem(). */
export async function freeGb(): Promise<number> {
  const r = process.platform === "darwin" ? await runLater(["vm_stat"], { timeout: 2000 }) : null;
  if (r?.code === 0) {
    const out = r.out, page = Number(/page size of (\d+)/.exec(out)?.[1] ?? 16384);
    const n = (k: string) => Number(new RegExp(`Pages ${k}:\\s+(\\d+)`).exec(out)?.[1] ?? 0);
    return ((n("free") + n("inactive") + n("speculative") + n("purgeable")) * page) / 2 ** 30;
  }
  return freemem() / 2 ** 30;
}
