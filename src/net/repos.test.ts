import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { ROOT } from "../core/config";
// the service loads routes.ts first; its modules import each other, so a test that enters at another file loads it first too
import "./routes";
import { getTeam } from "./teams";
import { checkRepo, connectRepo, connectedRepoOf, disconnectRepo, listRepos, repoWorktree } from "./repos";

const git = (cwd: string, ...a: string[]) => spawnSync("git", ["-C", cwd, "-c", "user.email=t@t", "-c", "user.name=t", ...a], { encoding: "utf8" });
const mkRepo = (name: string) => { const d = join(realpathSync(mkdtempSync(join(tmpdir(), "repos-"))), name); mkdirSync(d); git(d, "init", "-q"); writeFileSync(join(d, "a.txt"), "x"); git(d, "add", "."); git(d, "commit", "-qm", "init"); return d; };

test("the home folder, a non-repo and agentnet's own data folder are refused with a plain error", () => {
  expect(checkRepo(homedir())).toMatchObject({ error: expect.stringContaining("home folder") });
  expect(checkRepo("~")).toMatchObject({ error: expect.stringContaining("home folder") });
  const plain = mkdtempSync(join(tmpdir(), "plain-"));
  expect(checkRepo(plain)).toMatchObject({ error: expect.stringContaining("not a git repo") });
  expect(checkRepo(ROOT)).toMatchObject({ error: expect.stringContaining("data folder") });
  expect(checkRepo("rel/path")).toMatchObject({ error: expect.stringContaining("full path") });
  expect(checkRepo(join(plain, "none"))).toMatchObject({ error: expect.stringContaining("does not exist") });
});

test("connect a repo: one row, one repo team led by the director; a repeat is the same repo; disconnect archives it", () => {
  const d = mkRepo("my-proj");
  const r = connectRepo(d);
  expect(r).toMatchObject({ ok: true, created: true, repo: { name: "my-proj", path: d } });
  if (!r.ok) throw new Error("x");
  expect(getTeam(r.repo.team)).toMatchObject({ lead: "root", project: d, state: "active" });
  expect(connectRepo(d)).toMatchObject({ ok: true, created: false });
  expect(listRepos().map((x) => x.path)).toContain(d);
  expect(disconnectRepo(r.repo.id)).toBe(true);
  expect(listRepos().map((x) => x.path)).not.toContain(d);
  expect(getTeam(r.repo.team)?.state).toBe("archived");
});

test("a job agent for a connected repo gets its own worktree; a standing agent a fixed one in its own folder", () => {
  const d = mkRepo("wt-proj"), r = connectRepo(d);
  if (!r.ok) throw new Error("x");
  expect(connectedRepoOf(join(d, "sub"))).toBeNull(); // not a folder
  const job = repoWorktree("backend-1", d, false, 7);
  expect(job).toMatchObject({ branch: "work/G7" });
  expect(job!.path).toBe(join(ROOT, "worktrees", r.repo.id, "backend-1"));
  expect(existsSync(join(job!.path, "a.txt"))).toBe(true);
  expect(git(job!.path, "rev-parse", "--abbrev-ref", "HEAD").stdout.trim()).toBe("work/G7");
  const again = repoWorktree("backend-1", d, false, 7); // same name again: a new folder and branch, never the first one
  expect(again!.path).not.toBe(job!.path); expect(again!.branch).not.toBe("work/G7");
  const st = repoWorktree("keeper", d, true, null);
  expect(st!.path).toBe(join(ROOT, "agents", "keeper", "work"));
  expect(repoWorktree("keeper", d, true, null)!.path).toBe(st!.path); // kept between jobs
  expect(connectedRepoOf(job!.path)?.id).toBe(r.repo.id); // a worktree maps back to its repo
  expect(repoWorktree("x", mkdtempSync(join(tmpdir(), "other-")), false, null)).toBeNull(); // no connected repo: no worktree
});

test("the director's handoff file is outside every deny rule of its own permissions", async () => {
  const { denyRules } = await import("./agent-config");
  const { ensureDirectorHome } = await import("./director");
  const handoff = join(ensureDirectorHome(ROOT), "handoff", "root-x.md");
  const covered = denyRules().some((r) => { const p = r.slice(r.indexOf("(") + 1, -1); return new RegExp("^" + p.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*\*/g, ".*").replace(/\*/g, "[^/]*") + "$").test(handoff); });
  expect(covered).toBe(false);
  expect(handoff.startsWith(join(ROOT, "director") + "/")).toBe(true); // inside the director's own folder
});

test("default hooks are seeded even when the hooks page made an empty settings file first", async () => {
  const { ensureDirectorHome } = await import("./director");
  const { readFileSync, rmSync } = await import("node:fs");
  const h = join(ROOT, "director"); rmSync(h, { recursive: true, force: true });
  mkdirSync(join(h, ".claude"), { recursive: true }); writeFileSync(join(h, ".claude", "settings.json"), "{}\n");
  // Other test files in the same bun process point CLAUDE_SETTINGS_FILE and the parked-hooks folder elsewhere: pin both here.
  const keep = { PATH: process.env.PATH, CLAUDE_SETTINGS_FILE: process.env.CLAUDE_SETTINGS_FILE, AGENTNET_HOOKS_DATA: process.env.AGENTNET_HOOKS_DATA };
  process.env.CLAUDE_SETTINGS_FILE = join(h, ".claude", "settings.json");
  process.env.AGENTNET_HOOKS_DATA = mkdtempSync(join(ROOT, "hooks-data-"));
  try {
    process.env.PATH = join(ROOT, "no-tools"); // a machine without python3 or jq: nothing can be added
    try { ensureDirectorHome(ROOT); } finally { process.env.PATH = keep.PATH; }
    expect(existsSync(join(h, ".hooks-seeded"))).toBe(false); // not marked, so a later start seeds once the tools are there
    ensureDirectorHome(ROOT);
    const hooks = Object.keys(JSON.parse(readFileSync(join(h, ".claude", "settings.json"), "utf8")).hooks ?? {}).length;
    if (Bun.which("python3") && Bun.which("jq")) expect(hooks).toBeGreaterThan(0); // the starter hooks need these tools
  } finally {
    for (const [k, v] of Object.entries(keep)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
});
