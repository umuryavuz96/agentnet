// Lead layer job 3 (docs/plans/lead-layer-spec-2026-12-06.md 3.4, 6 job 3; hierarchy doc rule 6): any agent runs as copies <name>-c<k> on
// other tasks. A copy that edits code in a repo where another member of its family edits code gets its own worktree and branch work/G<m>;
// a research copy shares the checkout. After merge and retire, owned.ts removes the worktrees. The repo here is a real temp git repo.
import { beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { keepEnv } from "./env-keep"; keepEnv(); // the agents folder the file sets goes back at its end

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-copies-"));
process.env.AGENTNET_OWNER_ASKS = "1";
const { Database } = await import("bun:sqlite");
const { Hono } = await import("hono");
const { db, useDatabase } = await import("../src/core/db");
const { tracing } = await import("../src/core/http");
type Env = import("../src/core/http").Env;
type AgentRow = import("../src/net/routes").AgentRow;
type SpawnInput = import("../src/net/routes").SpawnInput;
const st = await import("../src/net/store");
const rt = await import("../src/net/routes");
const sc = await import("../src/net/scores");
const oa = await import("../src/net/ownerAsks");
const ow = await import("../src/net/owned");
const { launchArgs } = await import("../src/net/spawnLaunch");
const { spawnLimit } = await import("../src/net/leads");
const { hierarchyConfig } = await import("../src/net/hierarchy");

const app = new Hono<Env>(); app.use("*", tracing); const api = new Hono<Env>(); rt.agentnetRoutes(api); app.route("/api/v1", api);
const tok: Record<string, string> = {};
const post = (who: string, path: string, body: unknown) =>
  app.request(`/api/v1/agentnet${path}`, { method: "POST", headers: { authorization: `Bearer ${tok[who]}`, "content-type": "application/json" }, body: JSON.stringify(body) });
const home = process.env.AGENTNET_HOME!;
const git = (cwd: string, ...a: string[]) => { const p = Bun.spawnSync(["git", "-C", cwd, ...a]); if (p.exitCode !== 0) throw new Error(`git ${a.join(" ")}: ${p.stderr}`); return p.stdout.toString().trim(); };
const repo = realpathSync(mkdtempSync(join(tmpdir(), "an-copies-repo-")));
const row = (name: string) => db().query("SELECT * FROM agents WHERE name = ? AND archived_at IS NULL").get(name) as AgentRow;
const goal = (text: string, parent?: number) => { const g = oa.rootGoal(text) as { id: number }; if (parent) db().run("UPDATE owner_goals SET parent_id = ? WHERE id = ?", [parent, g.id]); return g.id; };
const worktrees = () => git(repo, "worktree", "list", "--porcelain").split("\n").filter((l) => l.startsWith("worktree ")).map((l) => l.slice(9));

let work = 0; const t: number[] = [];
async function join_(name: string, i: Partial<SpawnInput>, goalId?: number) {
  const made = rt.createAgent({ name, boss: "root", job: "t", goal: "g", by: "root", ...i });
  tok[name] = made.token;
  await app.request("/api/v1/agentnet/hello", { method: "POST", headers: { authorization: `Bearer ${made.token}` } });
  if (goalId) { const bp = join(home, `brief-${name}.md`); writeFileSync(bp, `Goal: G${goalId}\n`); rt.startJob(made.id, { by: "root", goal: "fixture job", brief: bp, steps: ["x"] }); }
  return made;
}
const copyBody = (of: string, g: number, more: Record<string, unknown> = {}) => ({ copy_of: of, job: `ticket G${g}`, goal: "the ticket check passes", goal_id: `G${g}`, project: repo, ...more });

beforeAll(async () => {
  // the copies run in the shared setup here: a scratch base says the shipped default is off
  process.env.AGENTNET_AGENTS_DIR = join(mkdtempSync(join(tmpdir(), "an-copies-agents-")), "agents"); mkdirSync(join(process.env.AGENTNET_AGENTS_DIR, "base"), { recursive: true }); writeFileSync(join(process.env.AGENTNET_AGENTS_DIR, "base", "setup.json"), '{"default":false}');
  useDatabase(new Database(":memory:")); st._reset(); sc.useScoreDb(new Database(":memory:"));
  oa.ensureSchema();
  git(repo, "init", "-q", "-b", "main"); git(repo, "config", "user.email", "t@t"); git(repo, "config", "user.name", "t");
  writeFileSync(join(repo, "a.txt"), "a\n"); git(repo, "add", "."); git(repo, "commit", "-qm", "init");
  work = goal("copies work for the temp repo");
  for (const x of ["first ticket", "second ticket", "third ticket", "research ticket", "fifth ticket"]) t.push(goal(x, work));
  await join_("root", { director: true, boss: undefined });
  await join_("lead-a", { lead: true, product: repo, standing: true, lead_type: "product-lead" }, work);
  await join_("backend-61", { boss: "lead-a", by: "lead-a", project: repo, soul: "backend@v1" }, t[0]);
  await join_("researcher-1", { boss: "lead-a", by: "lead-a", project: repo, soul: "researcher@v1" }, t[0]);
});

describe("copy spawn", () => {
  test("a lead runs 3 copies of its member on 3 tickets: two code-editing copies get two worktrees and branches, a research copy none", async () => {
    const r1 = await post("lead-a", "/spawn", copyBody("backend-61", t[1]!));
    expect(r1.status).toBe(201);
    const j1 = await r1.json() as { name: string; worktree: string | null };
    expect(j1.name).toBe("backend-61-c1");
    expect(j1.worktree).toBe(`${repo}-wt-backend-61-c1`);
    expect(row("backend-61-c1")).toMatchObject({ copy_of: "backend-61#1", boss: "lead-a", spawned_by: "lead-a", soul: "backend@v1", project: `${repo}-wt-backend-61-c1` });
    expect(git(`${repo}-wt-backend-61-c1`, "rev-parse", "--abbrev-ref", "HEAD")).toBe(`work/G${t[1]}`);

    const j2 = await (await post("lead-a", "/spawn", copyBody("backend-61", t[2]!))).json() as { name: string; worktree: string | null };
    expect(j2).toMatchObject({ name: "backend-61-c2", worktree: `${repo}-wt-backend-61-c2` });
    expect(git(`${repo}-wt-backend-61-c2`, "rev-parse", "--abbrev-ref", "HEAD")).toBe(`work/G${t[2]}`);

    const j3 = await (await post("lead-a", "/spawn", copyBody("backend-61", t[3]!, { edits_code: false }))).json() as { name: string; worktree: string | null };
    expect(j3).toMatchObject({ name: "backend-61-c3", worktree: null });
    expect(row("backend-61-c3").project).toBe(repo);
    expect(worktrees()).toEqual([repo, `${repo}-wt-backend-61-c1`, `${repo}-wt-backend-61-c2`]);
  });
  test("a copy that edits code shares the checkout when no other member of its family edits code there", async () => {
    const j = await (await post("lead-a", "/spawn", copyBody("researcher-1", t[4]!, { edits_code: true }))).json() as { name: string; worktree: string | null };
    expect(j).toMatchObject({ name: "researcher-1-c1", worktree: null });
    expect(row("researcher-1-c1").project).toBe(repo);
  });
  test("the copy rule: a member copies nobody; a lead copies only its own members", async () => {
    expect((await post("backend-61", "/spawn", copyBody("backend-61", t[4]!))).status).toBe(403);
    await join_("other-lead", { lead: true, product: join(repo, "x"), standing: true });
    expect((await post("other-lead", "/spawn", copyBody("backend-61", t[4]!))).status).toBe(403);
    expect((await post("lead-a", "/spawn", copyBody("nobody-9", t[4]!))).status).toBe(404);
  });
  test("root copies a lead: same line, lead_type and product, the lead as boss; not standing; lowest free k", async () => {
    const r = await post("root", "/spawn", { copy_of: "lead-a", job: "second work", goal: "the second work is done", project: repo });
    expect(r.status).toBe(201);
    expect(row("lead-a-c1")).toMatchObject({ copy_of: "lead-a#1", lead: 1, lead_type: "product-lead", product: repo, boss: "lead-a" });
    expect(row("lead-a-c1").standing ?? 0).toBe(0);
  });
  test("root opens a second work on a busy lead: the lead holds it as a paused job, no copy (goal-handover spec 2)", async () => {
    const first = await post("root", "/jobs", { agent: "lead-a", goal: "the third work is done", goal_id: `G${work}` });
    expect([200, 201]).toContain(first.status);
    const r = await post("root", "/jobs", { agent: "lead-a", goal: "a fourth work is done", goal_id: `G${(oa.rootGoal("a fourth work for the lead") as { id: number }).id}` });
    expect(r.status).toBe(201);
    expect(await r.json()).toMatchObject({ agent: "lead-a", paused: true });
    expect(row("lead-a-c2")).toBeFalsy();
  });
  test("launchArgs forwards goal_id, lead, lead_type, copy_of and edits_code; old fields stay", () => {
    const a = launchArgs({ name: "x-1", job: "j", goal_id: "G7", lead: true, lead_type: "web-lead", copy_of: "x", edits_code: false, product: "/r" });
    expect(a.slice(0, 2)).toEqual(["x-1", "--no-wait"]);
    for (const [f, v] of [["--goal-id", "G7"], ["--lead-type", "web-lead"], ["--copy-of", "x"], ["--edits-code", "no"], ["--product", "/r"], ["--job", "j"]]) expect(a[a.indexOf(f!) + 1]).toBe(v!);
    expect(a).toContain("--lead");
    expect(launchArgs({ name: "y-1", add_mcp: "cronitor", add_skill: "motion", shared: "why" })).toEqual(["y-1", "--no-wait", "--add-mcp", "cronitor", "--add-skill", "motion", "--shared", "why"]);
    expect(launchArgs({ name: "y-1", goal_id: 9 })).toContain("G9");
    expect(launchArgs({ name: "y-1" })).not.toContain("--lead");
  });
});

describe("merge and retire", () => {
  test("after merge and retire the worktrees are gone; the research copy left none", () => {
    for (const n of ["backend-61-c1", "backend-61-c2"]) {
      const wt = `${repo}-wt-${n}`;
      writeFileSync(join(wt, `${n}.txt`), "x\n"); git(wt, "add", "."); git(wt, "commit", "-qm", n);
      git(repo, "merge", "-q", "--no-edit", git(wt, "rev-parse", "--abbrev-ref", "HEAD"));
    }
    for (const n of ["backend-61-c1", "backend-61-c2", "backend-61-c3"]) rt.retireAgent(row(n), "despawn", Date.now(), () => {});
    const res = ow.gcOwned({ git: ow.gitRun, openPaths: () => [], rm: (p) => rmSync(p, { recursive: true, force: true }), liveSessions: () => new Set() });
    expect(res.removed.map((x) => x.path).sort()).toEqual([`${repo}-wt-backend-61-c1`, `${repo}-wt-backend-61-c2`]);
    expect(worktrees()).toEqual([repo]);
    expect(existsSync(`${repo}-wt-backend-61-c1`)).toBe(false);
  });
  test("the next copy takes the lowest free k again", async () => {
    const j = await (await post("lead-a", "/spawn", copyBody("backend-61", t[4]!, { edits_code: false }))).json() as { name: string };
    expect(j.name).toBe("backend-61-c1");
  });
});

describe("max_parallel", () => {
  test("lead copies are not members: 9 copies + 3 builders leave room for a 4th member at 4; member copies count", () => {
    const file = join(home, "hierarchy-g682.json"), old = process.env.AGENTNET_HIERARCHY_FILE;
    writeFileSync(file, JSON.stringify({ ...hierarchyConfig(), leads: { max_parallel: 4, max_agents: 100, min_free_gb: 0 } }));
    process.env.AGENTNET_HIERARCHY_FILE = file;
    try {
      const add = (name: string, i: Partial<SpawnInput> = {}) => rt.createAgent({ name, boss: "lead-b", job: "t", goal: "g", by: "root", ...i });
      add("lead-b", { boss: "root", lead: true, product: join(repo, "b"), standing: true });
      const limit = (mode = "normal") => spawnLimit(row("lead-b"), { freeGb: 100, mode })?.error ?? null;
      for (let k = 1; k <= 9; k++) add(`lead-b-c${k}`, { lead: true, product: join(repo, "b"), copy_of: row("lead-b").id });
      add("builder-1");
      expect(limit("eco")).toBeNull(); // eco halves 4 to 2: 1 member
      add("builder-2");
      expect(limit("eco")).toContain("has 2 live members, the limit is 2 (halved in eco)");
      add("builder-3");
      expect(limit()).toBeNull(); // the 4th member passes
      add("builder-1-c1", { copy_of: row("builder-1").id }); // a member copy has no limit of its own: it is a member
      expect(limit()).toContain("has 4 live members, the limit is 4"); // the 5th is refused
    } finally {
      if (old == null) delete process.env.AGENTNET_HIERARCHY_FILE; else process.env.AGENTNET_HIERARCHY_FILE = old;
    }
  });
});

describe("limits count live agents only", () => {
  test("gone, failed and lead copy rows do not count; a new row with no hello counts", () => {
    useDatabase(new Database(":memory:")); st._reset(); oa.ensureSchema();
    const file = join(home, "hierarchy-g785.json"), old = process.env.AGENTNET_HIERARCHY_FILE;
    writeFileSync(file, JSON.stringify({ ...hierarchyConfig(), leads: { max_parallel: 100, max_agents: 15, min_free_gb: 0 } }));
    process.env.AGENTNET_HIERARCHY_FILE = file;
    try {
      const add = (name: string, i: Partial<SpawnInput> = {}) => rt.createAgent({ name, boss: "lead-c", job: "t", goal: "g", by: "root", ...i }).id;
      const emit = (id: string, type: "AgentConnected" | "AgentGone" | "AgentFailed" | "AgentStopping") => { st.emit({ agent: id, type, data: {}, source: "service", ts: Date.now() }); st.flush(); };
      const up = (name: string, i: Partial<SpawnInput> = {}) => { const id = add(name, i); emit(id, "AgentConnected"); return id; };
      const lead = up("lead-c", { boss: "root", lead: true, product: join(repo, "c"), standing: true }); // a live standing row counts
      for (let k = 1; k <= 13; k++) up(`live-${k}`); // 14 live agents with lead-c
      for (let k = 1; k <= 3; k++) emit(up(`gone-${k}`), "AgentGone");
      for (let k = 1; k <= 3; k++) emit(add(`failed-${k}`), "AgentFailed");
      for (let k = 1; k <= 3; k++) up(`lead-c-c${k}`, { lead: true, product: join(repo, "c"), copy_of: lead });
      const limit = () => spawnLimit(row("lead-c"), { freeGb: 100, mode: "normal" })?.error ?? null;
      expect(limit()).toBeNull();
      const fresh = add("starting-1"); // no hello yet: it holds its place
      expect(limit()).toContain("limit max_agents: 15 live agents");
      emit(fresh, "AgentStopping"); // still a process
      expect(limit()).toContain("limit max_agents: 15 live agents");
      writeFileSync(file, JSON.stringify({ ...hierarchyConfig(), leads: { max_parallel: 14, max_agents: 100, min_free_gb: 0 } }));
      expect(limit()).toContain("has 14 live members"); // 13 live + 1 stopping; the 6 gone and failed members do not count
      db().run("DELETE FROM agent_status WHERE agent_id = ?", [fresh]); st._reset();
      expect(limit()).toContain("has 14 live members"); // a row with no snapshot counts
    } finally {
      if (old == null) delete process.env.AGENTNET_HIERARCHY_FILE; else process.env.AGENTNET_HIERARCHY_FILE = old;
    }
  });
});
