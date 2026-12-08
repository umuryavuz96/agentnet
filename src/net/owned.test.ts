import { afterAll, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { db } from "../core/db";
import { createAgent } from "./routes";
import { DAY_MS, gcOwned, gitRun, recordOwned, scratchDirOf, type OwnedDeps } from "./owned";

const base = realpathSync(mkdtempSync(join(tmpdir(), "an-owned-"))); // lsof reports real paths
process.env.AGENTNET_CLAUDE_TMP = join(base, "claude-tmp");
afterAll(() => { delete process.env.AGENTNET_CLAUDE_TMP; rmSync(base, { recursive: true, force: true }); });
const sh = (cwd: string, ...a: string[]) => { const p = Bun.spawnSync(["git", "-C", cwd, ...a], { stderr: "pipe" }); if (p.exitCode !== 0) throw new Error(new TextDecoder().decode(p.stderr)); };
let n = 0, repo = "";
const deps = (o: Partial<OwnedDeps> = {}): OwnedDeps => ({ git: gitRun, openPaths: () => [], rm: (p) => rmSync(p, { recursive: true, force: true }), liveSessions: () => new Set(), ...o });
/** A repo with main checked out and one linked worktree on a new branch; `commit` adds an unmerged commit there. */
function worktree(commit = false) {
  const wt = join(base, `wt-${++n}`), br = `job-${n}`;
  sh(repo, "worktree", "add", "-q", "-b", br, wt);
  if (commit) { writeFileSync(join(wt, "f.txt"), "x"); sh(wt, "add", "."); sh(wt, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "work"); }
  return { wt, br };
}
/** A row of this home: only its own rows are collected (owns.ts). */
const agent = (project: string | null) => { const name = `dev-${++n}`; return { id: createAgent({ name, job: "t", by: "test" }).id, name, project }; };
beforeEach(() => {
  db().run("DELETE FROM owned");
  if (!repo) { repo = join(base, "repo"); mkdirSync(repo); sh(repo, "init", "-q", "-b", "main"); writeFileSync(join(repo, "r.txt"), "r"); sh(repo, "add", "."); sh(repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "init"); }
});

test("a retiring agent in a linked worktree records it; the main checkout is never recorded", () => {
  const { wt } = worktree();
  expect(recordOwned(agent(wt), null).map((x) => x.kind)).toEqual(["worktree"]);
  expect(recordOwned(agent(repo), null)).toEqual([]); // the main checkout itself
});

test("gc removes a clean worktree whose branch is merged; keeps an unmerged one", () => {
  const merged = worktree(), open = worktree(true);
  recordOwned(agent(merged.wt), null); recordOwned(agent(open.wt), null);
  const r = gcOwned(deps());
  expect(r.removed.map((x) => x.path)).toEqual([merged.wt]);
  expect([existsSync(merged.wt), existsSync(open.wt)]).toEqual([false, true]);
  expect(r.listed).toEqual([]); // under 7 days: kept quietly
});

test("an unmerged worktree older than 7 days is listed once and never removed", () => {
  const { wt } = worktree(true);
  recordOwned(agent(wt), null, gitRun, Date.now() - 8 * DAY_MS);
  const a = gcOwned(deps()), b = gcOwned(deps());
  expect([a.listed.length, a.listed[0]?.first, b.listed[0]?.first, a.removed.length]).toEqual([1, true, false, 0]);
  expect(existsSync(wt)).toBe(true);
});

test("a worktree with uncommitted files or a process holding it stays", () => {
  const dirty = worktree(), held = worktree();
  writeFileSync(join(dirty.wt, "new.txt"), "unsaved");
  recordOwned(agent(dirty.wt), null); recordOwned(agent(held.wt), null);
  const r = gcOwned(deps({ openPaths: () => [join(held.wt, "node_modules", "x.js")] }));
  expect([r.removed.length, existsSync(dirty.wt), existsSync(held.wt)]).toEqual([0, true, true]);
});

test("a scratchpad goes 3 days after its agent, never while its session is live again", () => {
  const proj = join(base, "proj"); mkdirSync(proj, { recursive: true });
  const mk = (s: string) => { const d = scratchDirOf(proj, s); mkdirSync(join(d, "scratchpad"), { recursive: true }); return d; };
  const old = mk("s-old"), fresh = mk("s-fresh"), back = mk("s-back");
  recordOwned(agent(proj), "s-old", gitRun, Date.now() - 4 * DAY_MS);
  recordOwned(agent(proj), "s-fresh");
  recordOwned(agent(proj), "s-back", gitRun, Date.now() - 4 * DAY_MS);
  const r = gcOwned(deps({ liveSessions: () => new Set(["s-back"]) }));
  expect(r.removed.map((x) => x.path)).toEqual([old]);
  expect([existsSync(old), existsSync(fresh), existsSync(back)]).toEqual([false, true, true]);
});

test("a path already gone is closed, not retried", () => {
  const { wt } = worktree();
  recordOwned(agent(wt), null); sh(repo, "worktree", "remove", "--force", wt);
  gcOwned(deps());
  expect((db().query("SELECT note FROM owned").get() as { note: string }).note).toBe("already gone");
});
