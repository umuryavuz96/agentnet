// AGENT-1083: the home of an agent with a setup of its own: a worktree of the project to start in, or an empty folder.
import { afterAll, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-home-"));
const h = await import("../src/net/agentHome");
const owned = await import("../src/net/owned"), { db } = await import("../src/core/db"); const { createAgent } = await import("../src/net/routes");

const was = process.env.AGENTNET_HOMES, ID = { GIT_AUTHOR_NAME: "a", GIT_AUTHOR_EMAIL: "a@b", GIT_COMMITTER_NAME: "a", GIT_COMMITTER_EMAIL: "a@b" };
let t = "", repo = "", work = "", at = "";
const git = (cwd: string, ...a: string[]) => { const r = Bun.spawnSync(["git", ...a], { cwd, env: { ...process.env, ...ID }, stderr: "pipe" }); return { ok: r.success, out: r.stdout.toString().trim(), err: r.stderr.toString() }; };
const commit = (cwd: string, f: string) => { writeFileSync(join(cwd, f), f); git(cwd, "add", "-A"); git(cwd, "commit", "-qm", f); return git(cwd, "rev-parse", "HEAD").out; };
const put = (f: string, x = "x") => { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, x); };
beforeEach(() => {
  t = realpathSync(mkdtempSync(join(tmpdir(), "an-home-m-"))); repo = join(t, "owner", "app"); process.env.AGENTNET_HOMES = join(t, "homes"); work = join(t, "homes", "be-1", "work"); at = join(t, "homes", "be-1", "repo");
  mkdirSync(repo, { recursive: true }); git(repo, "init", "-q", "-b", "main"); commit(repo, "one");
});
afterAll(() => { if (was === undefined) delete process.env.AGENTNET_HOMES; else process.env.AGENTNET_HOMES = was; });

test("the agent starts in a worktree of the repo, on its own branch", async () => {
  put(join(repo, ".claude", "settings.local.json")); mkdirSync(join(repo, "sub"));
  expect(await h.makePlace("be-1", join(repo, "sub"))).toEqual({ work: at, branch: "agent/be-1" });
  expect(existsSync(join(at, "one"))).toBe(true); expect(existsSync(join(at, ".claude"))).toBe(false); expect(existsSync(work)).toBe(false); expect(statSync(dirname(at)).mode & 0o777).toBe(0o700);
  const sha = commit(at, "two"); expect(git(repo, "rev-parse", "agent/be-1").out).toBe(sha); expect(git(repo, "rev-parse", "--abbrev-ref", "HEAD").out).toBe("main"); // in the owner's repo at once, whose own branch does not move
});
test("a project without git gives only the folder; a folder in the homes (a bot) is used as it is", async () => {
  mkdirSync(join(t, "plain")); expect(await h.makePlace("be-1", join(t, "plain"))).toEqual({ work });
  const bot = join(t, "homes", "bot-1", "work"); mkdirSync(bot, { recursive: true }); put(join(bot, "CLAUDE.md")); expect(await h.makePlace("bot-1", bot)).toEqual({ work: bot }); expect(existsSync(join(bot, "CLAUDE.md"))).toBe(true);
});
test("a start is refused when Claude Code would read something above the home", async () => {
  for (const n of ["CLAUDE.md", "CLAUDE.local.md", ".claude/rules/x.md", ".mcp.json"]) { const f = join(t, "homes", n); put(f); expect(() => h.checkPlace("be-1", repo)).toThrow(join(t, "homes", n.split("/")[0]!)); rmSync(join(t, "homes"), { recursive: true }); }
  put(join(t, "CLAUDE.md")); expect(() => h.checkPlace("be-1", repo)).toThrow(join(t, "CLAUDE.md")); rmSync(join(t, "CLAUDE.md")); h.checkPlace("be-1", repo);
});
test("homes of another agentnet are not used", async () => {
  await h.makePlace("be-1", repo); put(join(t, "homes", ".agentnet"), "/other/home\n"); await expect(h.makePlace("be-2", repo)).rejects.toThrow("AGENTNET_HOMES"); expect(h.homeNames()).toEqual([]);
});
test("a new agent of the name starts fresh; what the last one left is never lost", async () => {
  await h.makePlace("be-1", repo); put(join(at, "x")); await expect(h.makePlace("be-1", repo)).rejects.toThrow("uncommitted changes"); expect(existsSync(join(at, "x"))).toBe(true);
  const sha = commit(at, "x"); expect((await h.makePlace("be-1", repo)).branch).toBe("agent/be-1-2"); // the branch with its commit stays
  expect(existsSync(join(at, "x"))).toBe(false); expect(git(repo, "rev-parse", "agent/be-1").out).toBe(sha);
  git(at, "switch", "-q", "--detach"); const loose = commit(at, "loose"); await expect(h.makePlace("be-1", repo)).rejects.toThrow(`${loose.slice(0, 7)} on no branch`);
  git(at, "switch", "-qc", "kept"); git(repo, "merge", "-q", "agent/be-1"); expect((await h.makePlace("be-1", repo)).branch).toBe("agent/be-1"); // merged: the name is free again
  const plain = join(t, "plain"); mkdirSync(plain); await h.makePlace("be-1", plain); put(join(work, "note")); await h.makePlace("be-1", plain); expect(readdirSync(work)).toEqual([]);
  expect(readdirSync(dirname(work)).filter((n) => n.startsWith("work-")).map((n) => readdirSync(join(dirname(work), n)))).toEqual([["note"]]);
});
const gcDeps = { git: owned.gitRun, openPaths: () => [], rm: (p: string) => rmSync(p, { recursive: true }), liveSessions: () => new Set<string>() }, late = () => Date.now() + 8 * owned.DAY_MS;
const gone = (name: string, work: string, from: string) => ({ id: createAgent({ name, job: "t", by: "t" }).id, name, project: from, env_def: JSON.stringify({ def: "/d", work, from }) });
test("the cleanup removes the worktree of a finished agent, never unsaved work; the branch stays", async () => {
  db().run("DELETE FROM owned"); await h.makePlace("be-1", repo); const sha = commit(at, "two"); put(join(at, "dirty")); const a = gone("be-1", at, repo);
  expect(owned.recordOwned(a, null)).toEqual([{ kind: "home", path: at }]); expect(owned.gcOwned(gcDeps).kept).toBe(1); expect(owned.gcOwned(gcDeps, late()).listed.map((x) => x.why)).toEqual(["uncommitted changes"]);
  rmSync(join(at, "dirty")); owned.inUse(at); expect(owned.gcOwned(gcDeps).removed).toEqual([]); // a new agent of the name has it now
  owned.recordOwned(a, null); expect(owned.gcOwned(gcDeps).removed.map((r) => r.kind)).toEqual(["home"]); expect(existsSync(at)).toBe(false); expect(git(repo, "rev-parse", "agent/be-1").out).toBe(sha);
});
test("it removes an empty work folder, lists one with files, and never touches a bot's folder", async () => {
  db().run("DELETE FROM owned"); const plain = join(t, "plain"); mkdirSync(plain); await h.makePlace("be-2", plain); const w = join(t, "homes", "be-2", "work"), a = gone("be-2", w, plain); put(join(w, "note"));
  owned.recordOwned(a, null); expect(owned.gcOwned(gcDeps, late()).listed.map((x) => x.why)).toEqual(["note"]); rmSync(join(w, "note")); expect(owned.gcOwned(gcDeps).removed.map((r) => r.kind)).toEqual(["home"]);
  const bot = join(t, "homes", "bot-1", "work"); mkdirSync(bot, { recursive: true }); expect(owned.recordOwned(gone("bot-1", bot, bot), null)).toEqual([]);
});
