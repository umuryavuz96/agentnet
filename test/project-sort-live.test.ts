// project-sort.ts --live: the live file on purpose, with a checked backup first and one transaction.
// Every test points AGENTNET_LIVE_DB at a made-up file under a temp folder; the real live file is never opened.
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, realpathSync, rmSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const KEEP = ["AGENTNET_HOME", "AGENTNET_OWNER_ASKS", "AGENTNET_LIVE_DB"] as const, was = Object.fromEntries(KEEP.map((k) => [k, process.env[k]]));
process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-psort-live-"));
process.env.AGENTNET_OWNER_ASKS = "1";
const { Database } = await import("bun:sqlite");
const { useDatabase, db } = await import("../src/core/db");
const dbBefore = db(); // the shared database this file found: given back in afterAll
const st = await import("../src/net/store");
const rt = await import("../src/net/routes");
const oa = await import("../src/net/ownerAsks");
const pj = await import("../src/net/projects");

const F = "/srv/made-up/garden", G = "/srv/made-up/kites";
const base = realpathSync(mkdtempSync(join(tmpdir(), "an-psort-live-home-")));
const home = join(base, "home"), liveFile = join(home, "data", "agentnet.db");
mkdirSync(join(home, "data"), { recursive: true });
// the made-up live file for this whole file; a run without it stops before the script starts (see run)
process.env.AGENTNET_LIVE_DB = liveFile;
const depsBefore = { ...pj.projectDeps };
afterAll(() => { // give back what this file changed: the shared database, the module state, projectDeps and the env
  useDatabase(dbBefore); st._reset(); oa._resetSchema();
  Object.assign(pj.projectDeps, depsBefore);
  for (const k of KEEP) { if (was[k] === undefined) delete process.env[k]; else process.env[k] = was[k]; }
  rmSync(base, { recursive: true, force: true });
});

// seed the made-up live file: 3 top goals, two worked only in F
useDatabase(new Database(liveFile, { create: true })); st._reset(); oa._resetSchema(); oa.ensureSchema();
pj.projectDeps.exists = () => true; pj.projectDeps.top = (p) => /^\/srv\/made-up\/[^/]+/.exec(p)?.[0] ?? null;
let job = 0;
const goal = (t: string) => (oa.rootGoal(t) as { id: number }).id;
const worked = (g: number, name: string, folder: string) => { const m = rt.createAgent({ name, job: "t", goal: "g", by: "root", boss: "root", project: folder }); oa.link(g, m.id, name, ++job, "cited"); };
const a = goal("live garden goal one"), b = goal("live garden goal two"), c = goal("live garden and kites goal");
worked(a, "lv-1", F); worked(b, "lv-2", F); worked(c, "lv-3", F); worked(c, "lv-4", G);
useDatabase(new Database(":memory:"));

const run = async (args: string[], file = liveFile) => {
  // never the real live file: the script runs only with AGENTNET_LIVE_DB set to a file under this test's temp folder
  const env = { ...process.env, AGENTNET_HOME: join(base, "scratch-home"), AGENTNET_LIVE_DB: file };
  if (!process.env.AGENTNET_LIVE_DB || !env.AGENTNET_LIVE_DB || !resolve(env.AGENTNET_LIVE_DB).startsWith(base + "/")) throw new Error(`stopped: AGENTNET_LIVE_DB (${env.AGENTNET_LIVE_DB ?? "unset"}) is not a made-up file under ${base}`);
  const p = Bun.spawn(["bun", join(import.meta.dir, "..", "scripts", "project-sort.ts"), ...args], { env, stdout: "pipe", stderr: "pipe" });
  return { out: await new Response(p.stdout).text(), err: await new Response(p.stderr).text(), code: await p.exited };
};
const dump = (f = liveFile) => { const d = new Database(f, { readonly: true }); try { return JSON.stringify(["owner_goals", "project_folders", "project_moves"].map((t) => d.query(`SELECT * FROM ${t} ORDER BY rowid`).all())); } finally { d.close(); } };
const backups = () => existsSync(join(home, "backups")) ? readdirSync(join(home, "backups")) : [];
const LIST = JSON.stringify([{ name: "garden", folders: [F] }, { name: "kites", folders: [G] }]);
type Out = { backup: string; restart: string; moved?: number; undone?: number[] };

describe("project-sort --live", () => {
  test("--db on the live file is refused, --live with --db is a usage error; nothing is written", async () => {
    const before = dump();
    const r1 = await run(["--db", liveFile, "--projects", LIST]);
    expect(r1.code).toBe(2); expect(r1.err).toContain("live"); expect(r1.err).toContain("--live");
    const r2 = await run(["--live", "--db", liveFile, "--projects", LIST]);
    expect(r2.code).toBe(2); expect(r2.err).toContain("--live and --db");
    expect(dump()).toBe(before); expect(backups()).toEqual([]);
  });
  test("--live --propose reads only: no backup, no write", async () => {
    const before = dump();
    const r = await run(["--live", "--propose"]);
    expect(r.err).toBe(""); expect(r.code).toBe(0); expect(JSON.parse(r.out)).toMatchObject({ live: true, wrote: false });
    expect(dump()).toBe(before); expect(backups()).toEqual([]);
  });
  test("a failure half way rolls back: rows equal to before; the backup stays", async () => {
    const before = dump();
    const d = new Database(liveFile); d.run("CREATE TRIGGER stop_move BEFORE UPDATE OF parent_id ON owner_goals BEGIN SELECT RAISE(ABORT, 'made-up stop'); END"); d.close();
    const trig = dump();
    const r = await run(["--live", "--projects", LIST]);
    expect(r.code).toBe(2); expect(r.err).toContain("rolled back");
    expect(dump()).toBe(trig); expect(trig).toBe(before);
    expect(backups().length).toBe(1);
    const e = new Database(liveFile); e.run("DROP TRIGGER stop_move"); e.close();
  });
  test("sort: backup checked and printed, one transaction, restart answer; a second run moves 0", async () => {
    const r = await run(["--live", "--projects", LIST]);
    expect(r.err).toContain("checked"); expect(r.code).toBe(0);
    const j = JSON.parse(r.out) as Out;
    expect(j.moved).toBe(2);
    expect(j.backup.startsWith(join(home, "backups", "project-sort-"))).toBe(true); expect(j.backup.endsWith("/agentnet.db")).toBe(true);
    expect(existsSync(j.backup)).toBe(true); expect(j.restart).toContain("no restart");
    const bk = new Database(j.backup, { readonly: true }); // the backup holds the state from before this sort
    expect((bk.query("SELECT COUNT(*) AS n FROM owner_goals WHERE parent_id IS NOT NULL").get() as { n: number }).n).toBe(0); bk.close();
    const l = new Database(liveFile, { readonly: true });
    expect((l.query("SELECT COUNT(*) AS n FROM owner_goals WHERE parent_id IS NOT NULL").get() as { n: number }).n).toBe(2); l.close();
    const again = await run(["--live", "--projects", LIST]);
    expect(again.code).toBe(0); expect((JSON.parse(again.out) as Out).moved).toBe(0);
  });
  test("undo: goals back on top, in one transaction with its own backup", async () => {
    const n = backups().length;
    const r = await run(["--live", "--undo"]);
    expect(r.code).toBe(0); const j = JSON.parse(r.out) as Out;
    expect(j.undone?.sort()).toEqual([a, b].sort()); expect(backups().length).toBe(n + 1);
    const l = new Database(liveFile, { readonly: true });
    expect((l.query("SELECT COUNT(*) AS n FROM owner_goals WHERE parent_id IS NOT NULL").get() as { n: number }).n).toBe(0); l.close();
  });
  test("no live file: stops with nothing made", async () => {
    const r = await run(["--live", "--undo"], join(base, "none", "data", "agentnet.db"));
    expect(r.code).toBe(2); expect(existsSync(join(base, "none"))).toBe(false);
  });
});
