// AGENT-1083: where an agent with a setup of its own lives. Claude Code reads CLAUDE.md, .claude and .mcp.json in every folder above the one
// it starts in, and nearly every project lies under the owner's home, where the owner's own setup is. So each such agent has a home outside of it:
//   <homes>/<name>/config   its CLAUDE_CONFIG_DIR, built from the setup (agent-config.ts)
//   <homes>/<name>/repo     where it starts: a git worktree of the project on its own branch. Claude Code reads the repo's own CLAUDE.md, .claude and .mcp.json there
//   <homes>/<name>/work     where it starts without a repo: an empty folder. (A bot starts in the bot's folder.)
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import { ROOT } from "../core/config";
import { runLater } from "../core/run";

/** A setup that cannot be used, or no place to run it: the start is refused with this text. */
export class DefError extends Error {}

export const homesDir = (): string => process.env.AGENTNET_HOMES || "/Users/Shared/agentnet";
export const agentHome = (name: string) => join(homesDir(), name);
const ownerFile = () => join(homesDir(), ".agentnet");
/** The homes belong to one agentnet home: a scratch service may not build in the folders of the live one. */
const ours = (): boolean => { try { return readFileSync(ownerFile(), "utf8").trim() === ROOT; } catch { return !existsSync(homesDir()) || !readdirSync(homesDir()).length; } };
/** Names with a home here. */
export const homeNames = (): string[] => { try { return ours() ? readdirSync(homesDir()).filter((n) => !n.startsWith(".")) : []; } catch { return []; } };
/** Make the private home of `name`. */
export function makeHome(name: string): string {
  for (const d of [homesDir(), agentHome(name)]) { mkdirSync(d, { recursive: true, mode: 0o700 }); chmodSync(d, 0o700); }
  writeFileSync(ownerFile(), `${ROOT}\n`, { mode: 0o600 });
  return agentHome(name);
}
/** Refuse a start when something lies above the work folder that Claude Code would read. */
export function checkAbove(name: string): void {
  for (let d = agentHome(name); ; d = dirname(d)) {
    for (const n of ["CLAUDE.md", "CLAUDE.local.md", ".claude", ".mcp.json"]) if (existsSync(join(d, n))) throw new DefError(`${join(d, n)} lies above the work folder of ${name}, and Claude Code would load it: move it`);
    if (d === dirname(d)) return;
  }
}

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
  checkAbove(name); if (inHomes(project)) return null;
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
