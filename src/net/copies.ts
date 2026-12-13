// Copies (lead-layer spec 3.4, 6 job 3; hierarchy doc rule 6 and its `copies` block): any agent runs as copies `<name>-c<k>` on other
// tasks. A copy keeps the original's brain, line, product, lead_type and boss; `copy_of` names the original row. The copy rule is the
// spawn rule: whoever may manage the original (root, or the lead it reports to) may start a copy, and maySpawn still checks the type.
// Isolation only on conflict: a copy that edits code in a repo where another member of its family (the original or a copy) edits code
// gets `git worktree add <repo>-wt-<copy> -b work/G<m>`; otherwise it shares the checkout. owned.ts removes the worktree after retire.
import { existsSync, readFileSync } from "node:fs";
import { typeOf } from "./agentName";
import { isAgentFile, startFields } from "./agentEnv";
import type { EnvDef } from "./agentStart";
import { get } from "./store";
import { db } from "../core/db";
import { loadBrain } from "./brains";
import { hierarchyConfig, memberFacts } from "./hierarchy";
import { mayManage } from "./leads";
import { gitRun, linkedWorktree, type Git } from "./owned";
import type { AgentRow } from "./routes";

const NAME_MAX = 40;
/** The original row a copy serves: copy_of holds its row id (`<name>#<gen>`). */
const originName = (copyOf: string) => copyOf.split("#")[0]!;
/** The line an agent belongs to: a copy keeps its original's line. */
export const lineName = (a: { name: string; copy_of?: string | null }) => (a.copy_of ? originName(a.copy_of) : a.name);
/** The hierarchy type of a row: its lead_type, else the brain id `<type>@v<n>` of its soul. */
export { typeOf } from "./agentName"; // moved to agentName.ts: agentHome.ts needs it and must not import this module (an import cycle through finish.ts crashed the boot)
/** Does row `a` edit code? Its own edits_code when the spawn said so, else its type's `builds` in hierarchy.json. */
export function editsCode(a: { edits_code?: number | null; lead_type?: string | null; soul?: string | null }): boolean {
  if (a.edits_code === 0 || a.edits_code === 1) return a.edits_code === 1;
  const t = typeOf(a); return !!(t && memberFacts(t)?.builds);
}
/** `<orig>-c<k>` with the lowest k no live agent holds. */
export function copyName(orig: string): string {
  const live = new Set((db().query("SELECT name FROM agents WHERE archived_at IS NULL AND name LIKE ?").all(`${orig}-c%`) as { name: string }[]).map((r) => r.name));
  let k = 1; while (live.has(`${orig}-c${k}`)) k++;
  const n = `${orig}-c${k}`; if (n.length > NAME_MAX) throw new Error(`copy name ${n} is over ${NAME_MAX} characters`);
  return n;
}

export interface CopyPlan { orig: AgentRow; type: string | null; /** a standing agent with a file: the copy starts from that file, without the channel */ env?: EnvDef }
/** Turn a spawn body with `copy_of` into the copy's body (in place): name, boss, brain, soul, lead fields, not standing.
 *  Answers the original and its type for maySpawn, or the refusal. The launcher's second pass (name given) keeps that name. */
export function applyCopy(a: AgentRow, b: Record<string, unknown>): CopyPlan | { status: 403 | 404 | 409; error: string } {
  const asked = typeof b.copy_of === "string" ? originName(b.copy_of.trim()) : "";
  const orig = asked ? db().query("SELECT * FROM agents WHERE name = ? AND archived_at IS NULL").get(asked) as AgentRow | null : null;
  if (!orig) return { status: 404, error: `copy_of: no live agent ${asked}` };
  const src = orig.copy_of ? db().query("SELECT * FROM agents WHERE id = ?").get(orig.copy_of) as AgentRow | null ?? orig : orig; // a copy of a copy is a copy of the original
  if (!mayManage(a, src)) return { status: 403, error: `copy_of: only the caller that may spawn ${src.name} (root, or the lead it reports to) starts a copy of it` };
  const fromFile = fileCopies(src); if (fromFile && "error" in fromFile) return fromFile;
  const h = hierarchyConfig();
  if (typeof b.name !== "string" || !b.name.startsWith(`${src.name}-c`)) b.name = copyName(src.name);
  if (h.copies?.same_boss !== false) b.boss = src.boss ?? undefined;
  const type = typeOf(src);
  const brain = (src.soul ?? "").split("@")[0];
  if (!b.brain && brain) try { loadBrain(brain); b.brain = brain; } catch { /* brains off or no such brain: the plan picks one */ }
  b.soul ??= src.soul ?? undefined;
  b.project ??= src.project ?? undefined;
  if (src.lead) { b.lead = true; b.product = src.product ?? undefined; b.lead_type = src.lead_type ?? undefined; }
  b.standing = false; // a copy ends when its work closes
  b.copy_of = src.name;
  if (fromFile) { const f = startFields(fromFile.env.def) ?? {}; if (f.model) b.model = f.model; if (f.effort) b.effort = f.effort; }
  return { orig: src, type, ...(fromFile ? { env: fromFile.env } : {}) };
}
/** A standing agent with a file: its `copies` setting decides, for every caller (root and the owner too). Null for any other agent. */
export function fileCopies(src: AgentRow): { env: EnvDef } | { status: 403 | 409; error: string } | null {
  let e: Partial<EnvDef> = {}; try { e = JSON.parse(src.env_def ?? "{}") as Partial<EnvDef>; } catch { return null; }
  if (!e.def || !isAgentFile(e.def)) return null;
  let c: { allowed?: unknown; max?: unknown } = {}; try { c = (JSON.parse(readFileSync(e.def, "utf8")) as { copies?: typeof c }).copies ?? {}; } catch { /* no file: no copies */ }
  if (c.allowed !== true) return { status: 403, error: `copy_of: ${src.name} allows no copies (copies.allowed in ${e.def})` };
  const max = typeof c.max === "number" ? c.max : 1, live = (db().query("SELECT id FROM agents WHERE copy_of = ? AND archived_at IS NULL").all(src.id) as { id: string }[]).filter((r) => !["gone", "failed"].includes(get(r.id)?.life ?? "starting"));
  if (live.length >= max) return { status: 409, error: `copy_of: ${src.name} has ${live.length} copies running, its limit is ${max} (copies.max in ${e.def})` };
  return { env: { def: e.def, ...(e.env_file ? { env_file: e.env_file } : {}) } };
}

/** The main checkout of the repo `p` is in (a linked worktree's main checkout, else its top level), or null. */
export function repoOf(p: string | null | undefined, git: Git = gitRun): string | null {
  if (!p || !existsSync(p)) return null;
  return linkedWorktree(p, git)?.repo ?? git(["rev-parse", "--show-toplevel"], p)?.trim() ?? null;
}
/** A worktree for a copy that edits code where another live member of its family edits code in the same repo; null = share the checkout. */
export function copyWorktree(copy: string, orig: AgentRow, project: string | null | undefined, edits: boolean, goalId: number | null, git: Git = gitRun): { path: string; branch: string } | null {
  const repo = edits ? repoOf(project, git) : null; if (!repo) return null;
  const family = db().query("SELECT * FROM agents WHERE archived_at IS NULL AND (id = ? OR copy_of = ?)").all(orig.id, orig.id) as AgentRow[];
  if (!family.some((r) => r.name !== copy && editsCode(r) && repoOf(r.project, git) === repo)) return null;
  let path = `${repo}-wt-${copy}`; for (let i = 2; existsSync(path); i++) path = `${repo}-wt-${copy}-${i}`;
  const free = (b: string) => git(["rev-parse", "--verify", "--quiet", `refs/heads/${b}`], repo) == null;
  const branch = [goalId ? `work/G${goalId}` : null, `work/${copy}`].find((b): b is string => !!b && free(b)) ?? `work/${copy}-${Date.now()}`;
  if (git(["worktree", "add", path, "-b", branch], repo) == null) throw new Error(`git worktree add ${path} -b ${branch} failed in ${repo}`);
  return { path, branch };
}
