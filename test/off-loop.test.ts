// G647: a request path waits for no subprocess on the service loop. A spy on Bun.spawnSync pins it; the processes a finish
// stops stay the same ones. Scratch home, in-memory DB, stubbed procs: no real process is signalled.
import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-offloop-"));
const { agentTokenFile } = await import("../src/core/layout");
const { Database } = await import("bun:sqlite");
const { Hono } = await import("hono");
const { db, useDatabase } = await import("../src/core/db");
const { dir } = await import("../src/core/config");
const { tracing } = await import("../src/core/http");
type Env = import("../src/core/http").Env;
const st = await import("../src/net/store");
const rt = await import("../src/net/routes");
const sc = await import("../src/net/scores");
const fin = await import("../src/net/finish");
const owned = await import("../src/net/owned");
const { freeGb } = await import("../src/net/hierarchy");
const { detectMode, listenerPidLater } = await import("../src/update/service");
const { updateRoutes } = await import("../src/net/update");
const { makeFixture, sh } = await import("./updateFixture");
const { LOOP, rootToken } = await import("./helpers");

const app = new Hono<Env>(); app.use("*", tracing); const api = new Hono<Env>(); rt.agentnetRoutes(api); app.route("/api/v1", api);
const tok: Record<string, string> = {};
const call = (who: string, method: string, path: string, body?: unknown) =>
  app.request(`/api/v1/agentnet${path}`, { method, headers: { authorization: `Bearer ${tok[who]}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });

afterAll(() => { rmSync(join(dir("config"), "despawn.json"), { force: true }); });
beforeAll(() => {
  mkdirSync(dir("config"), { recursive: true }); writeFileSync(join(dir("config"), "despawn.json"), JSON.stringify({ reachable_min: 0 })); // the finish in the report request (reachable wait: finish-reachable.test.ts)
  useDatabase(new Database(":memory:")); st._reset(); sc.useScoreDb(new Database(":memory:"));
  tok.root = rt.createAgent({ name: "root", job: "t", by: "test", standing: true }).token;
});

/** The commands Bun.spawnSync ran while `fn` ran. */
async function syncRuns(fn: () => unknown): Promise<string[]> {
  const spy = spyOn(Bun, "spawnSync");
  try { await fn(); return spy.mock.calls.map((c) => (c[0] as unknown as string[]).join(" ")); } finally { spy.mockRestore(); }
}

describe("spawn", () => {
  test("free memory is a promise", async () => {
    const p = freeGb();
    expect(p).toBeInstanceOf(Promise);
    expect(await p).toBeGreaterThan(0);
  });

  test("2 spawn requests at the same time cannot both pass a limit with room for 1", async () => {
    const old = process.env.AGENTNET_HIERARCHY_FILE!, file = join(mkdtempSync(join(tmpdir(), "an-limit-")), "hierarchy.json");
    const live = (db().query("SELECT COUNT(*) AS n FROM agents WHERE archived_at IS NULL AND kind = 'agent' AND director = 0").get() as { n: number }).n;
    const cfg = JSON.parse(readFileSync(old, "utf8"));
    writeFileSync(file, JSON.stringify({ ...cfg, leads: { ...cfg.leads, max_agents: live + 1, min_free_gb: 0.001 } }));
    process.env.AGENTNET_HIERARCHY_FILE = file;
    try {
      let both: Response[] = [];
      const sync = await syncRuns(async () => { both = await Promise.all(["race-a", "race-b"].map((name) => call("root", "POST", "/spawn", { name, job: "t", goal: "g" }))); });
      expect(both.map((r) => r.status).sort()).toEqual([201, 429]);
      expect(sync.filter((c) => /pick-model|vm_stat/.test(c))).toEqual([]);
    } finally { process.env.AGENTNET_HIERARCHY_FILE = old; }
  });
});

describe("agent-update", () => {
  test("the mode and the listener pid are read with no synchronous process", async () => {
    const dir = mkdtempSync(join(tmpdir(), "an-mode-"));
    expect(await syncRuns(async () => { await listenerPidLater(59_991); await detectMode({ repo: dir, host: "127.0.0.1", port: 59_991, home: dir }); })).toEqual([]);
  });

  test("the status checks the checkout with no synchronous git, and still names why it is blocked", async () => {
    const f = makeFixture(), routes = new Hono();
    updateRoutes(routes as never, { repo: f.work, home: f.home, allowLocalOrigin: true, launchOk: () => true, mode: async () => "launchd" });
    const web = new Hono(); web.route("/api/v1", routes);
    const token = await rootToken(), status = async () => (await (await web.request("/api/v1/agent-update", { headers: { authorization: `Bearer ${token}` } }, LOOP as never)).json()) as any;
    let s: any;
    expect(await syncRuns(async () => { s = await status(); })).toEqual([]);
    expect(s.web.blocked).toBeNull();
    sh(f.work, "checkout", "-q", "-b", "side");
    expect((await status()).web.blocked.code).toBe("branch");
  });
});

describe("the finishing report", () => {
  test("it stops and keeps the same processes when the machine answers later", async () => {
    const signals: number[] = [], later = <T>(v: T) => Bun.sleep(5).then(() => v);
    const row = (pid: number, ppid: number, agent: string | null = null, keep = false) => ({ pid, ppid, command: `cmd-${pid}`, agent, tokenFile: agent && agentTokenFile(agent), keep }); // a tagged process also carries its row's token file
    const real = fin.finishDeps.procs;
    const made = rt.createAgent({ name: "off-a", boss: "root", job: "t", goal: "g", by: "test" }), other = rt.createAgent({ name: "off-b", boss: "root", job: "t", goal: "g", by: "test" });
    tok["off-a"] = made.token; tok["off-b"] = other.token;
    fin.finishDeps.procs = {
      table: () => later([row(100, 1), row(101, 100), row(200, 1, "off-a"), row(201, 1, "off-a", true), row(300, 1), row(301, 300, "off-a"), row(400, 1, "off-a")]),
      panePids: (s) => later(s === "agentnet-off-a" ? [100] : s === "agentnet-off-b" ? [300] : []), portPids: () => later([400]),
      signal: (pid) => { signals.push(pid); }, alive: () => false, later: (fn) => fn(), killSession: () => {},
    };
    try {
      await call("off-a", "POST", "/hello", { session: "s-off-a" });
      db().run("UPDATE agents SET keep_list = ? WHERE id = ?", [JSON.stringify([{ port: 5999, reason: "preview" }]), made.id]);
      rt.startJob(made.id, { by: "root", goal: "g", steps: ["one"] });
      await call("off-a", "POST", "/steps/done", { evidence: ["check: bun test 1 pass 0 fail"] });
      const r = (await (await call("off-a", "POST", "/report", { summary: "done", state: "done" })).json()) as any;
      expect(r.finished.stopped.map((p: any) => p.pid).sort()).toEqual([100, 101, 200]); // not 300/301: another agent's pane tree
      expect(r.finished.kept.map((p: any) => p.pid).sort()).toEqual([201, 400]);
      expect(signals.sort()).toEqual([100, 101, 200]);
      expect(rt.byName("off-a")).toBeNull();
    } finally { fin.finishDeps.procs = real; }
  });

  test("an agent despawned while the machine is read is not finished a second time", async () => {
    const real = fin.finishDeps.procs;
    const made = rt.createAgent({ name: "off-c", boss: "root", job: "t", goal: "g", by: "test" });
    tok["off-c"] = made.token;
    fin.finishDeps.procs = { table: async () => { rt.retireAgent(rt.byName("off-c")!, "despawn", Date.now(), () => {}); return []; }, panePids: () => [], portPids: () => [], signal: () => {}, alive: () => false, later: (fn) => fn(), killSession: () => {} };
    try {
      await call("off-c", "POST", "/hello", { session: "s-off-c" });
      rt.startJob(made.id, { by: "root", goal: "g", steps: ["one"] });
      await call("off-c", "POST", "/steps/done", { evidence: ["check: bun test 1 pass 0 fail"] });
      const r = (await (await call("off-c", "POST", "/report", { summary: "done", state: "done" })).json()) as any;
      expect(r.finished).toBeUndefined();
      expect(sc.jobScoreRow(made.id, 1)?.grade_source).not.toBe("auto");
    } finally { fin.finishDeps.procs = real; }
  });

  test("the warnings and worktrees come from git with no synchronous status or list", async () => {
    const f = makeFixture();
    writeFileSync(join(f.work, "dirty.txt"), "x");
    const made = rt.createAgent({ name: "off-d", boss: "root", job: "t", goal: "g", by: "test", project: f.work });
    tok["off-d"] = made.token;
    await call("off-d", "POST", "/hello", { session: "s-off-d" });
    rt.startJob(made.id, { by: "root", goal: "g", steps: ["one"] });
    await call("off-d", "POST", "/steps/done", { evidence: ["check: bun test 1 pass 0 fail"] });
    let r: any;
    const sync = await syncRuns(async () => { r = await (await call("off-d", "POST", "/report", { summary: "done", state: "done" })).json(); });
    expect(r.finished.warnings.join("\n")).toContain("1 uncommitted file");
    expect(sync.filter((c) => /status --porcelain|worktree list|(^|\/)(ps|lsof) /.test(c))).toEqual([]);
  });

  test("the real process table and port list start no synchronous process (read only)", async () => {
    const procs = fin.realProcs(() => false);
    expect(await syncRuns(async () => { expect((await procs.table()).some((r) => r.pid === process.pid)).toBe(true); await procs.portPids(59_992); })).toEqual([]);
  });

  test("the open-path list of the cleanup starts no synchronous process (read only)", async () => {
    expect(await syncRuns(async () => { expect((await owned.openPathsNow(() => false)).length).toBeGreaterThan(0); })).toEqual([]);
  });
});
