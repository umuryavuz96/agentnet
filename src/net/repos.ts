// Connected repos (G901). The user connects a git repo; it shows on the map as a repo team, led by the director.
// A job agent the director spawns for that repo runs in its own git worktree of it; a standing agent runs in one fixed worktree
// in its own folder (agents/<name>/work). The repo is never edited by agentnet itself and nothing of the user's ~/.claude is read or written.
import { existsSync, mkdirSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, isAbsolute, join, resolve } from "node:path";
import type { Hono } from "hono";
import { ROOT } from "../core/config";
import { db, schema } from "../core/db";
import { problem, type Env } from "../core/http";
import { audit } from "../core/logger";
import { DIRECTOR_NAME } from "./roles";
import { gitRun, type Git } from "./owned";
import { addMember, archiveTeam, createTeam, getTeam, liveAgent, slug } from "./teams";
import { repoOf } from "./copies";

export interface Repo { id: string; path: string; name: string; team: string; connectedAt: number }
schema("CREATE TABLE IF NOT EXISTS repos (id TEXT PRIMARY KEY, path TEXT NOT NULL UNIQUE, name TEXT NOT NULL, team TEXT NOT NULL, connected_at INTEGER NOT NULL)"); // registered once: every database opened later gets the table
const ensure = () => {};
const toRepo = (r: { id: string; path: string; name: string; team: string; connected_at: number }): Repo => ({ id: r.id, path: r.path, name: r.name, team: r.team, connectedAt: r.connected_at });
export function listRepos(): Repo[] { ensure(); return (db().query("SELECT * FROM repos ORDER BY connected_at, id").all() as Parameters<typeof toRepo>[0][]).map(toRepo); }

const real = (p: string): string => { try { return realpathSync(p); } catch { return p; } };
const inside = (p: string, dir: string): boolean => p === dir || p.startsWith(dir + "/");

/** A folder that may be connected: a git repo, not the home folder, not agentnet's own data folder. Returns the repo's top folder or a plain reason. */
export function checkRepo(raw: unknown, git: Git = gitRun, home: string = homedir(), root: string = ROOT): { path: string } | { error: string } {
  if (typeof raw !== "string" || !raw.trim()) return { error: "Pick the folder of a git repo." };
  let d = raw.trim();
  if (d === "~" || d.startsWith("~/")) d = home + d.slice(1);
  if (!isAbsolute(d)) return { error: "Use a full path, like /Users/you/project." };
  d = resolve(d);
  try { if (!statSync(d).isDirectory()) return { error: `${d} is not a folder.` }; } catch { return { error: `${d} does not exist.` }; }
  const r = real(d);
  if (r === real(home)) return { error: "Your home folder cannot be connected. Pick the folder of one git repo." };
  if (inside(r, real(root))) return { error: "agentnet's own data folder cannot be connected. Pick the folder of one git repo." };
  const top = git(["rev-parse", "--show-toplevel"], d)?.trim();
  if (!top) return { error: `${d} is not a git repo. Pick a folder that has a .git folder, or run git init in it.` };
  if (real(top) === real(home)) return { error: "Your home folder is a git repo, but it cannot be connected. Pick the folder of one project." };
  return { path: real(top) };
}

/** Connect a repo: one row and one team (the repo's folder name as the id, led by the director). A repeat call answers the same repo. */
export function connectRepo(raw: unknown, now = Date.now(), git: Git = gitRun): { ok: true; repo: Repo; created: boolean } | { ok: false; error: string } {
  const c = checkRepo(raw, git);
  if ("error" in c) return { ok: false, error: c.error };
  ensure();
  const had = db().query("SELECT * FROM repos WHERE path = ?").get(c.path) as Parameters<typeof toRepo>[0] | null;
  if (had) return { ok: true, repo: toRepo(had), created: false };
  const name = basename(c.path), id = slug(name) || "repo";
  let teamId = id;
  const t = getTeam(id);
  if (t && t.project && real(t.project) !== c.path) { for (let i = 2; getTeam(teamId); i++) teamId = `${id}-${i}`.slice(0, 40); } // another project holds the id: a free one
  if (!getTeam(teamId)) createTeam({ id: teamId, name, goal: `Repo ${name}`, lead: DIRECTOR_NAME, project: c.path }, now);
  db().run("INSERT INTO repos (id, path, name, team, connected_at) VALUES (?, ?, ?, ?, ?)", [teamId, c.path, name, teamId, now]);
  return { ok: true, repo: { id: teamId, path: c.path, name, team: teamId, connectedAt: now }, created: true };
}

/** Disconnect: the row goes and the team is archived. The repo folder and its worktrees stay. */
export function disconnectRepo(id: string): boolean {
  ensure();
  const r = db().query("SELECT * FROM repos WHERE id = ?").get(id) as Parameters<typeof toRepo>[0] | null;
  if (!r) return false;
  db().run("DELETE FROM repos WHERE id = ?", [id]);
  archiveTeam(r.team);
  return true;
}

/** The connected repo a project folder belongs to (the folder itself, a subfolder, or a worktree of it), or null. */
export function connectedRepoOf(project: string | null | undefined, git: Git = gitRun): Repo | null {
  if (!project) return null;
  const top = repoOf(project, git); if (!top) return null;
  return listRepos().find((r) => real(r.path) === real(top)) ?? null;
}

/** A free folder and branch under the repo's worktrees. */
const freeBranch = (git: Git, repo: string, wanted: string[]): string => wanted.find((b) => git(["rev-parse", "--verify", "--quiet", `refs/heads/${b}`], repo) == null) ?? `${wanted[wanted.length - 1]}-${Date.now()}`;
/** The folder an agent for a connected repo runs in. A job agent: a new worktree (worktrees/<repo>/<agent>, branch work/G<n> or work/<agent>).
 *  A standing agent: one fixed worktree in its own folder (agents/<agent>/work, branch standing/<agent>), kept between jobs.
 *  Null when the project is in no connected repo. A failed `git worktree add` throws, as copyWorktree does. */
export function repoWorktree(agent: string, project: string | null | undefined, standing: boolean, goalId: number | null, git: Git = gitRun, root: string = ROOT): { path: string; branch: string; repo: Repo } | null {
  const repo = connectedRepoOf(project, git); if (!repo) return null;
  if (standing) {
    const path = join(root, "agents", agent, "work");
    if (existsSync(join(path, ".git"))) return { path, branch: git(["rev-parse", "--abbrev-ref", "HEAD"], path)?.trim() ?? `standing/${agent}`, repo };
    const branch = freeBranch(git, repo.path, [`standing/${agent}`]);
    if (git(["worktree", "add", path, "-b", branch], repo.path) == null) throw new Error(`git worktree add ${path} -b ${branch} failed in ${repo.path}`);
    return { path, branch, repo };
  }
  let path = join(root, "worktrees", repo.id, agent); for (let i = 2; existsSync(path); i++) path = join(root, "worktrees", repo.id, `${agent}-${i}`);
  const branch = freeBranch(git, repo.path, [...(goalId ? [`work/G${goalId}`] : []), `work/${agent}`]);
  if (git(["worktree", "add", path, "-b", branch], repo.path) == null) throw new Error(`git worktree add ${path} -b ${branch} failed in ${repo.path}`);
  return { path, branch, repo };
}

/** The fixed folder of a standing agent (G903), whatever its project is. In a connected repo: its worktree agents/<name>/work (repoWorktree).
 *  Outside one: the project folder itself, so its edits land in the user's project and a copy never hides them; with no project: a plain folder agents/<name>/work.
 *  The same answer on every start. */
export function standingFolder(agent: string, project: string | null | undefined, goalId: number | null, git: Git = gitRun, root: string = ROOT): { path: string; branch: string | null; repo: Repo | null } {
  const rw = repoWorktree(agent, project, true, goalId, git, root);
  if (rw) return rw;
  if (project) return { path: project, branch: null, repo: null };
  const path = join(root, "agents", agent, "work"); mkdirSync(path, { recursive: true });
  return { path, branch: null, repo: null };
}

/** The agent joins the repo team of its project's repo (the map shows it inside). A no-op for a project in no connected repo. */
export function joinRepoTeam(agent: string, project: string | null | undefined, git: Git = gitRun): string | null {
  const repo = connectedRepoOf(project, git);
  if (!repo || !getTeam(repo.team) || !liveAgent(agent)) return null;
  addMember(repo.team, agent);
  return repo.team;
}

export function repoRoutes(api: Hono<Env>): void {
  api.get("/agent-repos", (c) => c.json({ repos: listRepos() }));
  api.post("/agent-repos", async (c) => {
    const b = (await c.req.json().catch(() => ({}))) as { path?: unknown; remove?: unknown };
    if (typeof b.remove === "string") { const ok = disconnectRepo(b.remove); audit("panel", "agentnet.repo.disconnect", b.remove, ok ? "ok" : "failed"); return ok ? c.json({ ok: true }) : problem(c, 404, "Not Found", `no connected repo ${b.remove}`); }
    const r = connectRepo(b.path);
    if (!r.ok) return problem(c, 400, "Bad Request", r.error);
    audit("panel", "agentnet.repo.connect", r.repo.id, "ok");
    return c.json({ ...r.repo, created: r.created }, r.created ? 201 : 200);
  });
}
