// Things a job owns on disk, and the one path that removes them. The tmux session is not here: finish.ts and sweep.ts own it.
// When an agent retires, its git worktree (the project it ran in, when that is a linked worktree) and its Claude Code scratchpad
// folder are recorded here. `gcOwned` then decides per row with the
// entry of its kind in OWNED_KINDS: a clean worktree whose branch is merged (or deleted) is removed, an unmerged or dirty one older
// than 7 days is listed once to root and never removed; a scratchpad is removed 3 days after its agent is gone. Nothing is removed
// while a process holds a file in it. Every git call, file listing and delete goes through `OwnedDeps`, so tests never touch real ones.
import { held } from "../core/slowLog";
import { existsSync, readdirSync, realpathSync, rmSync, statSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { db, schema } from "../core/db";
import { runLater } from "../core/run";
import { logEvent } from "../core/logger";
import { isWorktree, unsaved } from "./agentHome";
import { ownsRow } from "./owns";

schema(`CREATE TABLE IF NOT EXISTS owned (
  id INTEGER PRIMARY KEY AUTOINCREMENT, agent_id TEXT NOT NULL, agent TEXT NOT NULL, kind TEXT NOT NULL, path TEXT NOT NULL,
  repo TEXT, branch TEXT, recorded_at INTEGER NOT NULL, gone_at INTEGER NOT NULL, removed_at INTEGER, listed_at INTEGER, note TEXT,
  UNIQUE(kind, path))`);

export interface OwnedRow { id: number; agent_id: string; agent: string; kind: OwnedKind; path: string; repo: string | null; branch: string | null; recorded_at: number; gone_at: number; removed_at: number | null; listed_at: number | null; note: string | null }
export type Git = (args: string[], cwd: string) => string | null;
/** A git that may answer later: the finishing report waits for it off the loop. */
export type GitLater = (args: string[], cwd: string) => string | null | Promise<string | null>;
export interface OwnedDeps {
  git: Git;
  /** Paths some process holds open (files and cwds), read once per gc run. */
  openPaths(): string[];
  /** Remove a folder (not a worktree: those go through git). */
  rm(path: string): void;
  /** Session ids of agents that are not gone: their scratchpads are never touched. */
  liveSessions(): Set<string>;
}

export const DAY_MS = 86_400_000;
/** The age after which an unmerged or dirty worktree is listed to root (never removed). */
export const LIST_UNMERGED_AFTER_MS = 7 * DAY_MS;
/** How long a gone agent's scratchpad is kept. */
export const SCRATCH_KEEP_MS = 3 * DAY_MS;

export const gitRun: Git = (args, cwd) => { try { const p = Bun.spawnSync(["git", "-C", cwd, ...args], { stderr: "ignore" }); return p.exitCode === 0 ? new TextDecoder().decode(p.stdout) : null; } catch { return null; } };
export const gitLater: GitLater = async (args, cwd) => { const r = await runLater(["git", "-C", cwd, ...args]); return r.code === 0 ? r.out : null; };
const real = (p: string) => { try { return realpathSync(p); } catch { return resolve(p); } };
/** Claude Code's per-user temp root: <tmp>/claude-<uid>, where scratchpads live as <root>/<project slug>/<session>/. */
export const claudeTmpRoot = (env = process.env) => env.AGENTNET_CLAUDE_TMP ?? join(real("/tmp"), `claude-${process.getuid?.() ?? 0}`);
/** Claude Code's folder name for a project path: every character other than a letter or digit becomes "-". */
export const projectSlug = (p: string) => p.replace(/[^a-zA-Z0-9]/g, "-");
export const scratchDirOf = (project: string, session: string, root = claudeTmpRoot()) => join(root, projectSlug(project), session);

/** The main checkout of the repo `p` is in, when `p` is a linked worktree of it; null for a main checkout or no repo. */
export function linkedWorktree(p: string, git: Git): { repo: string; branch: string | null } | null {
  const out = git(["rev-parse", "--git-dir", "--git-common-dir", "--abbrev-ref", "HEAD"], p); if (!out) return null;
  const [gitDir, common, head] = out.trim().split("\n"); if (!gitDir || !common) return null;
  const abs = (x: string) => real(resolve(p, x));
  if (abs(gitDir) === abs(common)) return null;
  return { repo: dirname(abs(common)), branch: head && head !== "HEAD" ? head : null };
}
/** Linked worktrees of `project`'s repo made at or after `since` (their folder's birth time). */
export async function worktreesAfter(project: string | null, since: number, git: GitLater): Promise<string[]> {
  if (!project) return [];
  const paths = (await git(["worktree", "list", "--porcelain"], project) ?? "").split("\n").filter((l) => l.startsWith("worktree ")).map((l) => l.slice(9)).slice(1);
  return paths.filter((p) => { try { const st = statSync(p); return (st.birthtimeMs || st.ctimeMs) >= since; } catch { return false; } });
}

const insert = (r: Omit<OwnedRow, "id" | "removed_at" | "listed_at" | "note">) =>
  db().run(`INSERT INTO owned (agent_id, agent, kind, path, repo, branch, recorded_at, gone_at) VALUES (?,?,?,?,?,?,?,?)
    ON CONFLICT(kind, path) DO UPDATE SET agent_id = excluded.agent_id, agent = excluded.agent, repo = excluded.repo, branch = excluded.branch, gone_at = excluded.gone_at, removed_at = NULL, listed_at = NULL`,
    [r.agent_id, r.agent, r.kind, r.path, r.repo, r.branch, r.recorded_at, r.gone_at]);

/** A started agent has this folder: the row of an earlier agent of its name must not remove it. */
export const inUse = (path: string) => { db().run("UPDATE owned SET removed_at = ?, note = 'in use again' WHERE path = ? AND removed_at IS NULL", [Date.now(), path]); };

/** Record what a retiring agent leaves on disk. Called once from retireAgent; never throws. Returns the rows recorded. */
export function recordOwned(a: { id: string; name: string; project: string | null; env_def?: string | null }, session: string | null, git: Git = gitRun, now = Date.now()): { kind: OwnedKind; path: string }[] {
  const out: { kind: OwnedKind; path: string }[] = [];
  try {
    // Only the worktree the agent was spawned in: one made later by someone may belong to another live agent of the same repo.
    const e = JSON.parse(a.env_def ?? "{}") as { work?: string; from?: string }, cwd = e.work ?? a.project;
    if (e.work && e.work !== e.from) { const kind = "home"; insert({ agent_id: a.id, agent: a.name, kind, path: e.work, repo: e.from ?? null, branch: null, recorded_at: now, gone_at: now }); out.push({ kind, path: e.work }); }
    const w = a.project && existsSync(a.project) ? linkedWorktree(a.project, git) : null;
    if (w) { const path = real(a.project!); insert({ agent_id: a.id, agent: a.name, kind: "worktree", path, repo: w.repo, branch: w.branch, recorded_at: now, gone_at: now }); out.push({ kind: "worktree", path }); }
    if (cwd && session) {
      const s = scratchDirOf(cwd, session);
      if (existsSync(s)) { insert({ agent_id: a.id, agent: a.name, kind: "scratch", path: s, repo: null, branch: null, recorded_at: now, gone_at: now }); out.push({ kind: "scratch", path: s }); }
    }
  } catch (e) { logEvent("warn", "owned: record failed", { agent: a.name, error: String(e) }); }
  return out;
}

// ---------- the registry: one entry per kind, read by the one cleanup path ----------
export type Verdict = { remove: true } | { keep: string } | { list: string } | { gone: true };
interface KindEntry { decide(r: OwnedRow, d: OwnedDeps, now: number): Verdict; remove(r: OwnedRow, d: OwnedDeps): void }
const defaultBranch = (repo: string, git: Git) => git(["symbolic-ref", "--short", "refs/remotes/origin/HEAD"], repo)?.trim().replace(/^origin\//, "") || (git(["rev-parse", "--verify", "--quiet", "refs/heads/main"], repo) != null ? "main" : "master");
export const OWNED_KINDS = {
  worktree: {
    decide(r, d, now) {
      if (!existsSync(r.path)) return { gone: true };
      const here = linkedWorktree(r.path, d.git); if (!here || !r.repo) return { keep: "not a linked worktree any more" };
      if ((d.git(["status", "--porcelain"], r.path) ?? "x").trim()) return now - r.gone_at > LIST_UNMERGED_AFTER_MS ? { list: "uncommitted files" } : { keep: "uncommitted files" };
      const branch = here.branch, base = defaultBranch(r.repo, d.git);
      if (branch && branch !== base) {
        const merged = (d.git(["branch", "--merged", base, "--format=%(refname:short)"], r.repo) ?? "").split("\n").map((x) => x.trim());
        if (!merged.includes(branch)) return now - r.gone_at > LIST_UNMERGED_AFTER_MS ? { list: `branch ${branch} not merged into ${base}` } : { keep: `branch ${branch} not merged` };
      }
      return { remove: true };
    },
    remove(r, d) { if (d.git(["worktree", "remove", "--force", r.path], r.repo!) == null) throw new Error("git worktree remove failed"); },
  },
  home: { // the folder an agent with a setup of its own started in (agentHome.ts): a worktree, whose branch stays, or a plain folder
    decide(r, _d, now) {
      if (!existsSync(r.path)) return { gone: true };
      const left = (isWorktree(r.path) ? unsaved(r.path) : readdirSync(r.path)).join(", "); if (!left) return { remove: true };
      return now - r.gone_at > LIST_UNMERGED_AFTER_MS ? { list: left } : { keep: left };
    },
    remove(r, d) { if (!isWorktree(r.path)) d.rm(r.path); else if (d.git(["worktree", "remove", r.path], r.repo!) == null) throw new Error("git worktree remove failed"); },
  },
  scratch: {
    decide(r, d, now) {
      if (!existsSync(r.path)) return { gone: true };
      const root = real(claudeTmpRoot()); if (!real(r.path).startsWith(root + sep)) return { keep: "outside the Claude temp root" };
      if (d.liveSessions().has(r.path.split(sep).at(-1)!)) return { keep: "its session is live again" };
      return now - r.gone_at > SCRATCH_KEEP_MS ? { remove: true } : { keep: "agent gone less than 3 days" };
    },
    remove(r, d) { d.rm(r.path); },
  },
} satisfies Record<string, KindEntry>;
export type OwnedKind = keyof typeof OWNED_KINDS;

const busy = (p: string, open: string[]) => { const r = real(p); return open.some((o) => o === r || o.startsWith(r + sep) || o === p || o.startsWith(p + sep)); };
export interface GcResult { removed: { kind: OwnedKind; path: string; agent: string }[]; listed: { kind: OwnedKind; path: string; agent: string; why: string; first: boolean }[]; kept: number; failed: { path: string; error: string }[] }
/** The one cleanup path: every row not yet removed, decided by its kind's entry. A path some process holds is never removed. */
/** `dry`: decide and report only; nothing is removed and no row changes. */
export function gcOwned(d: OwnedDeps, now = Date.now(), dry = false): GcResult {
  const rows = db().query("SELECT * FROM owned WHERE removed_at IS NULL ORDER BY id").all() as OwnedRow[];
  const res: GcResult = { removed: [], listed: [], kept: 0, failed: [] };
  const write = (sql: string, params: (string | number)[]) => { if (!dry) db().run(sql, params); };
  let open: string[] | null = null;
  for (const r of rows) {
    const k = OWNED_KINDS[r.kind]; if (!k || !ownsRow(r.agent_id)) { res.kept++; continue; } // a copy must not remove real worktrees or scratchpads
    const v = k.decide(r, d, now);
    if ("gone" in v) { write("UPDATE owned SET removed_at = ?, note = ? WHERE id = ?", [now, "already gone", r.id]); continue; }
    if ("keep" in v) { res.kept++; continue; }
    if ("list" in v) { res.listed.push({ kind: r.kind, path: r.path, agent: r.agent, why: v.list, first: r.listed_at == null }); if (r.listed_at == null) write("UPDATE owned SET listed_at = ? WHERE id = ?", [now, r.id]); continue; }
    open ??= d.openPaths();
    if (busy(r.path, open)) { res.kept++; continue; }
    if (dry) { res.removed.push({ kind: r.kind, path: r.path, agent: r.agent }); continue; }
    try { k.remove(r, d); write("UPDATE owned SET removed_at = ?, note = ? WHERE id = ?", [now, "removed", r.id]); res.removed.push({ kind: r.kind, path: r.path, agent: r.agent }); }
    catch (e) { res.failed.push({ path: r.path, error: (e as Error).message }); }
  }
  if (!dry && (res.removed.length || res.failed.length)) logEvent("info", "owned gc", { removed: res.removed.length, listed: res.listed.length, failed: res.failed.length });
  return res;
}

/** Every path some process holds, by lsof, with nothing held on the loop (a whole-machine lsof takes over 100 ms). */
export async function openPathsNow(underTest: () => boolean): Promise<string[]> {
  if (underTest()) return ["/"];
  const r = await runLater(["lsof", "-n", "-F", "n"]);
  if (r.code === 127) return ["/"]; // lsof missing: treat everything as held
  return r.out.split("\n").filter((l) => l.startsWith("n/")).map((l) => l.slice(1));
}
/** The real machine: the open paths read before the run, rm -rf for folders, the store for live sessions. */
export function realOwnedDeps(liveSessions: () => Set<string>, open: string[]): OwnedDeps {
  return { git: gitRun, openPaths: () => open, rm: (p) => rmSync(p, { recursive: true, force: true }), liveSessions };
}

/** One gc run on the real machine; a worktree listed for the first time is told to root once (`tell`). */
export async function runOwnedGc(now = Date.now(), dry = false): Promise<GcResult> {
  const { all } = await import("./store"), { underTest } = await import("./windows");
  const live = () => new Set(all().filter((s) => s.life !== "gone" && s.life !== "failed" && s.session).map((s) => s.session!));
  const res = gcOwned(realOwnedDeps(live, await openPathsNow(underTest)), now, dry);
  const fresh = res.listed.filter((l) => l.first);
  if (fresh.length && !dry) {
    const { toRoot } = await import("./finish");
    toRoot(`Left by finished agents and not removed (owned.ts lists, never deletes these):\n${fresh.map((l) => `- ${l.path} (${l.agent}): ${l.why}`).join("\n")}`, `${fresh.length} old worktree${fresh.length > 1 ? "s" : ""} to look at`);
  }
  return res;
}
let gcTimer: ReturnType<typeof setInterval> | null = null;
/** Every 6 hours, first run 2 minutes after start. AGENTNET_GC=0 turns it off. */
export function startOwnedGc() {
  if (gcTimer || process.env.AGENTNET_GC === "0") return;
  const tick = () => { held("tick owned-gc", () => runOwnedGc()).catch((e) => logEvent("warn", "owned gc failed", { error: String(e) })); };
  setTimeout(tick, 120_000).unref?.(); gcTimer = setInterval(tick, 6 * 3600_000); gcTimer.unref?.();
}
