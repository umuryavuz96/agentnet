// AGENT-1083: where an agent with a setup of its own lives. Claude Code reads CLAUDE.md, .claude and .mcp.json in every folder above the one
// it starts in, and nearly every project lies under the owner's home, where the owner's own setup is. So each such agent has a home outside of it:
// G1000: a NEW agent lives at <homes>/agents/<type>/<name>/current (older sessions beside it, dated); an agent that has the old <homes>/<name> keeps it, read first.
//   <homes>/<name>/config   its CLAUDE_CONFIG_DIR, built from the setup (agent-config.ts)
//   <homes>/<name>/repo     where it starts: a git worktree of the project on its own branch. Claude Code reads the repo's own CLAUDE.md, .claude and .mcp.json there
//   <homes>/<name>/work     where it starts without a repo: an empty folder. (A bot starts in the bot's folder.)
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import { ROOT } from "../core/config";
import { db } from "../core/db";
import { runLater } from "../core/run";
import { NAME_RE, roleOfName } from "./agentName";
import { typeOf } from "./copies";

/** A setup that cannot be used, or no place to run it: the start is refused with this text. */
export class DefError extends Error {}

export const homesDir = (): string => process.env.AGENTNET_HOMES || "/Users/Shared/agentnet";
const agentsDir = () => join(homesDir(), "agents");
type TypeRow = { lead_type?: string | null; soul?: string | null; env_def?: string | null; standing?: number | null; protected?: number | null; director?: number | null };
const rowOf = (name: string, row?: TypeRow | null): TypeRow | null => {
  if (row) return row;
  try { return db().query("SELECT lead_type, soul, env_def, standing, protected, director FROM agents WHERE name = ? ORDER BY rowid DESC LIMIT 1").get(name) as TypeRow | null; } catch { return null; }
};
const kept = (r: TypeRow | null | undefined): { type?: string; temporary?: boolean } => { try { return JSON.parse(r?.env_def ?? "{}") as { type?: string; temporary?: boolean }; } catch { return {}; } };
/** The folder type of an agent: the one kept in env_def at its first placement, else its lead_type or soul, else the role in its name; `misc` when that is no name (or `temp`, the folder of the temporary ones). */
export function typeOfAgent(name: string, row?: TypeRow | null): string {
  const r = rowOf(name, row), t = kept(r).type || (r ? typeOf(r) : null) || roleOfName(name);
  return NAME_RE.test(t) && t !== TEMP ? t : "misc";
}
/** A temporary agent: one the director spawned on demand from an identity. A standing, protected or director row is never temporary. The kept `temporary` of env_def wins. */
export function isTemporary(name: string, row?: TypeRow | null): boolean {
  const r = rowOf(name, row), k = kept(r).temporary; if (typeof k === "boolean") return k;
  return !!r && !(r.standing || r.protected || r.director); // no row known: not temporary
}
const TEMP = "temp";
/** The new-layout folder of `name` when one exists on disk (temporary or not, whatever type it was made under). */
function placed(name: string): string | null {
  try {
    for (const t of readdirSync(agentsDir())) { if (t === TEMP) continue; const d = join(agentsDir(), t, name); if (existsSync(d)) return d; }
    for (const t of readdirSync(join(agentsDir(), TEMP))) { const d = join(agentsDir(), TEMP, t, name); if (existsSync(d)) return d; }
  } catch { /* no agents folder yet */ }
  return null;
}
const oldHome = (name: string) => join(homesDir(), name);
/** The folder of `name` that holds its sessions and what outlives one (memory): new layout, else the old folder, else where a new agent goes. */
export const agentRoot = (name: string, row?: TypeRow | null): string => placed(name) ?? (existsSync(oldHome(name)) || rowOf(name, row)?.director ? oldHome(name) : join(agentsDir(), ...(isTemporary(name, row) ? [TEMP] : []), typeOfAgent(name, row), name));
/** The live session of `name`: agents/<type>/<name>/current when it exists, else the old home, else where a new agent goes. */
export const agentHome = (name: string, row?: TypeRow | null): string => { const p = placed(name); return p && existsSync(join(p, "current")) ? join(p, "current") : existsSync(oldHome(name)) || rowOf(name, row)?.director ? oldHome(name) : join(agentRoot(name, row), "current"); }; // the director keeps its own folder (rootRestart.ts), never the new layout
const ownerFile = () => join(homesDir(), ".agentnet");
/** The homes belong to one agentnet home: a scratch service may not build in the folders of the live one. */
const ours = (): boolean => { try { return readFileSync(ownerFile(), "utf8").split("\n")[0]!.trim() === ROOT; } catch { return !existsSync(homesDir()) || !readdirSync(homesDir()).length; } };
/** Names with a home here. */
export const homeNames = (): string[] => {
  try {
    if (!ours()) return [];
    const kids = (d: string) => { try { return readdirSync(d); } catch { return []; } };
    const fresh = kids(agentsDir()).flatMap((t) => (t === TEMP ? kids(join(agentsDir(), TEMP)).flatMap((u) => kids(join(agentsDir(), TEMP, u))) : kids(join(agentsDir(), t))));
    return [...new Set([...readdirSync(homesDir()).filter((n) => !n.startsWith(".") && n !== "agents"), ...fresh.filter((n) => !n.startsWith("."))])];
  } catch { return []; }
};
/** Make the private home of `name`. */
export function makeHome(name: string, row?: TypeRow | null): string {
  const home = agentHome(name, row), fresh = !existsSync(oldHome(name)) && home.endsWith(`${sep}current`);
  mkdirSync(homesDir(), { recursive: true, mode: 0o700 });
  const was = checkedAt(); if (!was || Math.floor(statSync(homesDir()).mtimeMs) > was) checkRoot(); // once: the mark says when; a change of the folder asks again
  for (const d of [homesDir(), ...(fresh ? [agentsDir(), ...(isTemporary(name, row) ? [join(agentsDir(), TEMP)] : []), dirname(dirname(home)), dirname(home)] : []), home]) { mkdirSync(d, { recursive: true, mode: 0o700 }); chmodSync(d, 0o700); }
  const mark = (at: number) => writeFileSync(ownerFile(), `${ROOT}\nchecked: ${new Date(at).toISOString()}\n`, { mode: 0o600 });
  mark(Date.now()); mark(Math.max(Date.now(), Math.ceil(statSync(homesDir()).mtimeMs))); // the second write is of an old file: the folder's own date stays below the mark
  const sf = join(home, ".session.json"); if (fresh && !existsSync(sf)) writeFileSync(sf, `${JSON.stringify({ startedAt: new Date().toISOString(), conversation: null, branch: null, type: typeOfAgent(name, row), temporary: isTemporary(name, row) })}\n`, { mode: 0o600 });
  return home;
}
/** Claude Code reads CLAUDE.md, .claude and .mcp.json in every folder above the start folder. Refuse when something of that lies above the agent homes. Run once, at home creation (makeHome). */
export function checkRoot(): void {
  for (let d = homesDir(); ; d = dirname(d)) {
    for (const n of ["CLAUDE.md", "CLAUDE.local.md", ".claude", ".mcp.json"]) if (existsSync(join(d, n))) throw new DefError(`${join(d, n)} lies above the agent homes in ${homesDir()}, and Claude Code would load it: move it, or set AGENTNET_HOMES to a folder outside your home folder`);
    if (d === dirname(d)) return;
  }
}
/** The date the last check of the root passed, from the second line of the mark file. */
const checkedAt = (): number => { try { return Date.parse(/^checked: (.+)$/m.exec(readFileSync(ownerFile(), "utf8"))?.[1] ?? "") || 0; } catch { return 0; } };

const run = (cwd: string, ...a: string[]) => { const r = Bun.spawnSync(["git", "-C", cwd, ...a], { stderr: "pipe" }); return { ok: r.success, out: r.stdout.toString().trim(), err: r.stderr.toString().trim() }; };
/** The folder an agent with a setup of its own starts in; null for any other agent. */
export function workOf(a: { env_def?: string | null } | null | undefined): string | null {
  try { return (JSON.parse(a?.env_def ?? "{}") as { work?: string }).work ?? null; } catch { return null; }
}
export const isWorktree = (p: string) => existsSync(join(p, ".git"));
/** What would be lost with this worktree. Its branches stay in the owner's repo. */
export function unsaved(repo: string): string[] {
  const sha = run(repo, "rev-parse", "HEAD").out, loose = !run(repo, "symbolic-ref", "-q", "HEAD").ok && !run(repo, "for-each-ref", "--count=1", `--contains=${sha}`).out;
  return [...(run(repo, "status", "--porcelain").out ? ["uncommitted changes"] : []), ...(loose ? [`${sha.slice(0, 7)} on no branch`] : [])];
}
/** Work of an earlier agent of this name that is nowhere else. */
export const leftWork = (name: string): string[] => { const repo = join(agentHome(name), "repo"); return existsSync(repo) ? unsaved(repo) : []; };

const inHomes = (p: string) => p.startsWith(homesDir() + sep);
/** Why `name` cannot get a place for `project`: thrown. Makes nothing. Answers the repo to make a worktree of, or null: a project without git, or a folder in the homes (the agent starts in it). */
export function checkPlace(name: string, project: string): string | null {
  if (inHomes(project)) return null;
  if (!ours()) throw new DefError(`${homesDir()} belongs to another agentnet: set AGENTNET_HOMES to a folder of its own, outside your home folder`);
  const left = leftWork(name); if (left.length) throw new DefError(`the last ${name} left work in ${join(agentHome(name), "repo")} that is nowhere else: ${left.join(", ")}. Commit or remove it first`);
  const top = run(project, "rev-parse", "--show-toplevel"); return top.ok ? top.out : null;
}
/** agent/<name>, or the first agent/<name>-N that no worktree has and that holds no commit the project does not have. */
function branchFor(name: string, top: string): string {
  const used = run(top, "worktree", "list", "--porcelain").out.split("\n");
  for (let n = 1; ; n++) {
    const b = `agent/${name}${n > 1 ? `-${n}` : ""}`, ref = `refs/heads/${b}`;
    if (!used.includes(`branch ${ref}`) && (!run(top, "rev-parse", "-q", "--verify", ref).ok || run(top, "merge-base", "--is-ancestor", ref, "HEAD").ok)) return b;
  }
}
/** `branch`: that of the worktree `work`. */
export interface Place { work: string; branch?: string }
/** The place for a first start: a fresh worktree of the repo that `project` is in, or an empty folder. */
export async function makePlace(name: string, project: string): Promise<Place> {
  const top = checkPlace(name, project); if (inHomes(project)) return { work: project };
  const home = makeHome(name), work = join(home, "work"), repo = join(home, "repo");
  const last = existsSync(repo) ? run(repo, "rev-parse", "--path-format=absolute", "--git-common-dir").out : ""; if (last) run(last, "worktree", "remove", repo); // without force: checkPlace found nothing to lose
  if (top) {
    const branch = branchFor(name, top), made = await runLater(["git", "-C", top, "worktree", "add", "-q", "-B", branch, repo, "HEAD"]);
    if (made.code !== 0) throw new DefError(`cannot make a worktree of ${top}: ${made.err.trim()}`);
    return { work: repo, branch };
  }
  if (existsSync(work) && readdirSync(work).length) renameSync(work, `${work}-${Date.now()}`); // files of an earlier agent of the name are kept beside it
  mkdirSync(work, { recursive: true, mode: 0o700 }); return { work };
}

// ---------- sessions: the current folder becomes an older one, a new current opens (G1000) ----------
const pad = (n: number) => String(n).padStart(2, "0");
/** The dated name of a session folder: its start, local time, YYYY-MM-DD-HHMM. */
export const sessionStamp = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
const DATED = /^\d{4}-\d\d-\d\d-\d{4}(-\d+)?$/;
/** The older sessions of `name`, oldest first. */
export const sessionsOf = (name: string): string[] => { try { return readdirSync(agentRoot(name)).filter((n) => DATED.test(n)).sort(); } catch { return []; } };
/** Does `name` live in the new layout, with a current folder to rotate? */
export const rotatable = (name: string): boolean => { const p = placed(name); return !!p && existsSync(join(p, "current")); };
const sessionFile = (dir: string) => join(dir, ".session.json");
const readSession = (dir: string): Record<string, unknown> => { try { return JSON.parse(readFileSync(sessionFile(dir), "utf8")) as Record<string, unknown>; } catch { return {}; } };
const repair = (repo: string) => { if (existsSync(join(repo, ".git"))) run(repo, "worktree", "repair", repo); };
/** `current` becomes the folder of its start time, and a new `current` opens for `project` (makePlace). The handoff file is copied into the new one as handoff-in.md.
 *  A failure to make the new one gives the old name back. */
export async function rotate(name: string, project: string, o: { now?: number; /** the file of the old session to copy: handoff.md or handoff.auto.md */ handoff?: string; place?: typeof makePlace } = {}): Promise<{ old: string; current: string; place: Place }> {
  const root = placed(name), cur = root && join(root, "current");
  if (!root || !cur || !existsSync(cur)) throw new DefError(`${name} has no current folder to rotate`);
  const started = Date.parse(String(readSession(cur).startedAt ?? "")) || statSync(cur).birthtimeMs || o.now || Date.now(), stamp = sessionStamp(new Date(started));
  let old = join(root, stamp); for (let k = 2; existsSync(old); k++) old = join(root, `${stamp}-${k}`);
  renameSync(cur, old); repair(join(old, "repo"));
  let place: Place;
  try { place = await (o.place ?? makePlace)(name, project); } catch (e) {
    if (existsSync(cur)) { try { rmSync(cur, { recursive: true }); } catch { /* a half made folder */ } }
    renameSync(old, cur); repair(join(cur, "repo")); throw e;
  }
  const now = agentHome(name);
  try { writeFileSync(sessionFile(old), `${JSON.stringify({ ...readSession(old), endedAt: new Date(o.now ?? Date.now()).toISOString() })}\n`, { mode: 0o600 }); } catch { /* a record only */ }
  if (o.handoff && existsSync(join(old, o.handoff))) copyFileSync(join(old, o.handoff), join(now, "handoff-in.md"));
  return { old, current: now, place };
}
