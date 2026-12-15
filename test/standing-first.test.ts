// G903: at spawn, "standing or job" is settled first; a standing agent always gets its fixed folder; a live standing agent takes new work.
import { beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { keepEnv } from "./env-keep"; keepEnv(); // the agents folder the file sets goes back at its end

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-sfirst-"));
const { Database } = await import("bun:sqlite");
const { Hono } = await import("hono");
const { useDatabase } = await import("../src/core/db");
const { tracing } = await import("../src/core/http");
const { ROOT } = await import("../src/core/config");
type Env = import("../src/core/http").Env;
const st = await import("../src/net/store");
const rt = await import("../src/net/routes");
const sc = await import("../src/net/scores");
const tm = await import("../src/net/teams");
const rp = await import("../src/net/repos");

const app = new Hono<Env>(); app.use("*", tracing); const api = new Hono<Env>(); rt.agentnetRoutes(api); app.route("/api/v1", api);
let rootTok = "";
const spawn = (body: Record<string, unknown>) =>
  app.request("/api/v1/agentnet/spawn", { method: "POST", headers: { authorization: `Bearer ${rootTok}`, "content-type": "application/json" }, body: JSON.stringify({ job: "t", goal: "g", goal_id: undefined, ...body }) });
const git = (cwd: string, ...a: string[]) => spawnSync("git", ["-C", cwd, "-c", "user.email=t@t", "-c", "user.name=t", ...a], { encoding: "utf8" });
const mkRepo = (name: string) => { const d = join(realpathSync(mkdtempSync(join(tmpdir(), "sf-"))), name); mkdirSync(d); git(d, "init", "-q"); writeFileSync(join(d, "a.txt"), "x"); git(d, "add", "."); git(d, "commit", "-qm", "init"); return d; };
const plain = () => realpathSync(mkdtempSync(join(tmpdir(), "sf-plain-")));
const projectOf = (name: string) => rt.byName(name)?.project;

beforeAll(() => {
  // These tests are about the folders of the shared setup: a scratch base says it is not the default (the shipped base says it is)
  process.env.AGENTNET_AGENTS_DIR = join(mkdtempSync(join(tmpdir(), "sf-agents-")), "agents"); mkdirSync(join(process.env.AGENTNET_AGENTS_DIR, "base"), { recursive: true }); writeFileSync(join(process.env.AGENTNET_AGENTS_DIR, "base", "setup.json"), '{"default":false}');
  useDatabase(new Database(":memory:")); st._reset(); sc.useScoreDb(new Database(":memory:"));
  rootTok = rt.createAgent({ name: "root", director: true, by: "root" }).token;
});

describe("the one standing check", () => {
  test("flag, role and team make it true; a plain job name does not", () => {
    expect(rt.standingAtSpawn("job-x")).toBe(false);
    expect(rt.standingAtSpawn("job-x", { standing: true })).toBe(true); // flag
    expect(rt.standingAtSpawn("setup-scan")).toBe(true); // role (rolesAtStart default)
    const t = tm.createTeam({ name: "keepers", lead: "keeper-1", members: ["keeper-1", "keeper-2"] });
    expect(rt.standingAtSpawn("keeper-2")).toBe(false);
    tm.setTeamStanding(t.id, true);
    expect(rt.standingAtSpawn("keeper-2")).toBe(true); // team
  });
});

describe("folder by kind", () => {
  test("a standing agent in a connected repo gets its fixed worktree", async () => {
    const d = mkRepo("sf-repo"), c = rp.connectRepo(d); if (!c.ok) throw new Error("x");
    const r = await spawn({ name: "keep-a", standing: true, project: d });
    expect(r.status, await r.clone().text()).toBe(201);
    expect(projectOf("keep-a")).toBe(join(ROOT, "agents", "keep-a", "work"));
    expect(existsSync(join(projectOf("keep-a")!, "a.txt"))).toBe(true);
    expect(rt.byName("keep-a")?.standing).toBe(1);
  });
  test("a standing agent outside a repo gets its project folder itself, and edits_code false does not change that", async () => {
    const d = plain();
    const r = await spawn({ name: "keep-b", standing: true, project: d, edits_code: false });
    expect(r.status, await r.clone().text()).toBe(201);
    expect(projectOf("keep-b")).toBe(d);
  });
  test("a standing agent with no project gets a plain folder under agents/<name>/work", async () => {
    const r = await spawn({ name: "keep-c", standing: true });
    expect(r.status, await r.clone().text()).toBe(201);
    expect(projectOf("keep-c")).toBe(join(ROOT, "agents", "keep-c", "work"));
    expect(existsSync(projectOf("keep-c")!)).toBe(true);
  });
  test("an agent that is standing through its team gets the fixed folder, not a job worktree", async () => {
    const d = mkRepo("sf-team"), c = rp.connectRepo(d); if (!c.ok) throw new Error("x");
    const t = tm.createTeam({ name: "std-team", lead: "root", members: ["root", "keep-d"] });
    tm.setTeamStanding(t.id, true);
    const r = await spawn({ name: "keep-d", project: d });
    expect(r.status, await r.clone().text()).toBe(201);
    expect(projectOf("keep-d")).toBe(join(ROOT, "agents", "keep-d", "work"));
    expect(rt.byName("keep-d")?.standing).toBe(1);
  });
  test("a job agent keeps today's path: own worktree in a repo, the folder itself outside one", async () => {
    const d = mkRepo("sf-job"), c = rp.connectRepo(d); if (!c.ok) throw new Error("x");
    const r1 = await spawn({ name: "job-a", project: d });
    expect(r1.status, await r1.clone().text()).toBe(201);
    expect(projectOf("job-a")).toBe(join(ROOT, "worktrees", c.repo.id, "job-a"));
    const p = plain();
    const r2 = await spawn({ name: "job-b", project: p });
    expect(r2.status, await r2.clone().text()).toBe(201);
    expect(projectOf("job-b")).toBe(p);
    expect(rt.byName("job-b")?.standing).toBeFalsy();
  });
});

describe("an existing standing agent takes the work", () => {
  test("a spawn with its name opens a job on it; no new row", async () => {
    const before = rt.byName("keep-b")!.id;
    const r = await spawn({ name: "keep-b", job: "second job", goal: "do the second thing" });
    expect(r.status, await r.clone().text()).toBe(201);
    const j = (await r.json()) as { agent: string; job: number };
    expect(j.agent).toBe("keep-b");
    expect(rt.byName("keep-b")!.id).toBe(before);
  });
  test("a live job agent of that name is still refused, not reused", async () => {
    expect((await spawn({ name: "job-a", job: "again", goal: "again" })).status).toBe(422);
  });
});
