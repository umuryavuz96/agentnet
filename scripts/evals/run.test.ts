import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { capMs, checkExam, examHash, openResults, parseResult, runOnce, sweepEvalDirs, type Task } from "./run";

const home = () => { const h = mkdtempSync(join(tmpdir(), "evals-run-")); mkdirSync(join(h, "evals")); return h; };
const task: Task = { id: "t1", brain: "b", kind: "hard", repo: "/r", ref: "abc", prompt: "do it", checks: [{ type: "cmd", cmd: "true" }], budget_usd: 2, max_turns: 60 };

test("old result rows get exam_id and exam_version 1, once", () => {
  const h = home(), old = new Database(join(h, "evals", "results.db"), { create: true });
  old.run(`CREATE TABLE eval_runs (id INTEGER PRIMARY KEY AUTOINCREMENT, task_id TEXT NOT NULL, brain TEXT NOT NULL, version TEXT NOT NULL, lessons_hash TEXT NOT NULL, arm TEXT NOT NULL, repeat INTEGER NOT NULL,
    model TEXT NOT NULL, pass INTEGER NOT NULL, checks_json TEXT, cost_usd REAL, tokens_in INTEGER, tokens_out INTEGER, turns INTEGER, wall_ms INTEGER, at INTEGER NOT NULL)`);
  for (const id of ["t1", "t2"]) old.run("INSERT INTO eval_runs (task_id, brain, version, lessons_hash, arm, repeat, model, pass, at) VALUES (?,'b','b@v1','x','base',1,'m',1,1)", [id]);
  old.close();
  openResults(h).close();
  const d = openResults(h);
  expect(d.query("SELECT exam_id, exam_version FROM eval_runs ORDER BY id").all()).toEqual([{ exam_id: "t1", exam_version: 1 }, { exam_id: "t2", exam_version: 1 }]);
});

test("the hash covers what an exam freezes, not its status or notes, whatever the key order", () => {
  const h = examHash(task);
  expect(examHash(Object.fromEntries(Object.entries({ ...task, status: "retired", what: "x" }).reverse()) as unknown as Task)).toBe(h);
  for (const o of [{ prompt: "other" }, { ref: "def" }, { checks: [{ type: "cmd", cmd: "false" }] }, { budget_usd: 3 }, { max_turns: 9 }, { setup: "true" }]) expect(examHash({ ...task, ...o })).not.toBe(h);
});

test("a changed task is refused until its version is raised", () => {
  const d = openResults(home());
  expect(checkExam(d, task)).toEqual({ exam_id: "t1", exam_version: 1 });
  expect(checkExam(d, task).exam_version).toBe(1);
  expect(() => checkExam(d, { ...task, prompt: "other" })).toThrow(/t1 v1 changed/);
  expect(checkExam(d, { ...task, prompt: "other", version: 2 })).toEqual({ exam_id: "t1", exam_version: 2 });
});

test("the runner refuses a changed task before it starts anything", async () => {
  const h = home(), brains = mkdtempSync(join(tmpdir(), "evals-brains-"));
  writeFileSync(join(brains, "b.md"), "---\nname: b\nversion: 1\n---\nbody\n");
  const before = process.env.AGENTNET_BRAINS_DIR; process.env.AGENTNET_BRAINS_DIR = brains;
  try {
    const d = openResults(h); checkExam(d, task);
    await expect(runOnce({ ...task, prompt: "other" }, "b", null, "sonnet", "base", 1, h)).rejects.toThrow(/changed after it was published/);
    expect(d.query("SELECT count(*) n FROM eval_runs").get()).toEqual({ n: 0 });
  } finally { if (before === undefined) delete process.env.AGENTNET_BRAINS_DIR; else process.env.AGENTNET_BRAINS_DIR = before; }
});

test("the cap is twice the source job's wall time, at most 20 minutes", () => {
  expect(capMs({ ...task, source: { wall_ms: 60_000 } })).toBe(120_000);
  expect(capMs({ ...task, source: { wall_ms: 3_600_000 } })).toBe(1_200_000);
  expect(capMs(task)).toBe(1_200_000);
});

test("tokens count the whole session: the last segment alone is smaller when background work woke the agent again", () => {
  const out = JSON.stringify({ is_error: false, total_cost_usd: 1.2, num_turns: 1, usage: { input_tokens: 1, output_tokens: 2 }, result: "x",
    modelUsage: { a: { inputTokens: 5, cacheReadInputTokens: 100, cacheCreationInputTokens: 10, outputTokens: 40 }, b: { inputTokens: 1, outputTokens: 3 } } });
  expect(parseResult(out)).toMatchObject({ cost_usd: 1.2, tokens_in: 116, tokens_out: 43 });
});

// A stand-in for the claude CLI: starts servers the hard-to-find ways, then exits or hangs until it is interrupted.
const FAKE = `#!/usr/bin/env bun
import { appendFileSync } from "node:fs";
const pids = process.env.FAKE_PIDS, prompt = process.argv[3];
const note = (p) => { appendFileSync(pids, p.pid + "\\n"); p.unref(); };
const server = ["bun", "-e", "Bun.serve({ port: 0, fetch: () => new Response('ok') })"];
const quiet = { stdin: "ignore", stdout: "ignore", stderr: "ignore" };
note(Bun.spawn(server, quiet));                                       // plain child, cwd in the worktree
note(Bun.spawn(server, { ...quiet, cwd: "/", detached: true }));      // own session and another folder
Bun.spawnSync(["sh", "-c", "cd /; nohup /bin/sleep 60 >/dev/null 2>&1 & echo $! >> " + pids]); // orphaned system binary
const done = (err) => { console.log(JSON.stringify({ is_error: err, total_cost_usd: 0.5, num_turns: 3, usage: { input_tokens: 10, output_tokens: 20 }, result: "done" })); process.exit(0); };
if (prompt.startsWith("quick")) done(false);
process.on("SIGINT", () => done(true));
setInterval(() => {}, 1000);
`;
function fake() {
  const bin = mkdtempSync(join(tmpdir(), "evals-bin-")), brains = mkdtempSync(join(tmpdir(), "evals-brains-")), seed = mkdtempSync(join(tmpdir(), "evals-seed-"));
  writeFileSync(join(bin, "claude"), FAKE, { mode: 0o755 });
  writeFileSync(join(brains, "b.md"), "---\nname: b\nversion: 1\n---\nbody\n");
  const pids = join(bin, "pids");
  const env = { PATH: `${bin}:${process.env.PATH}`, AGENTNET_BRAINS_DIR: brains, FAKE_PIDS: pids };
  const check = `nohup bun -e 'setInterval(() => {}, 1000)' >/dev/null 2>&1 & echo $! >> ${pids}`; // a hidden check that leaves a probe running
  const t: Task = { ...task, seed, checks: [{ type: "cmd", cmd: check }] };
  return { env, pids, t, listed: () => (existsSync(pids) ? readFileSync(pids, "utf8").split("\n").filter(Boolean).map(Number) : []) };
}
/** A throwaway git repo with one commit. */
function repo() {
  const r = mkdtempSync(join(tmpdir(), "evals-repo-")), git = (...a: string[]) => Bun.spawnSync(["git", "-C", r, "-c", "user.name=t", "-c", "user.email=t@example.com", ...a]);
  git("init", "-q"); writeFileSync(join(r, "a.txt"), "one\n"); git("add", "."); git("commit", "-qm", "first");
  return r;
}
const alive = (pid: number) => { const s = Bun.spawnSync(["ps", "-o", "stat=", "-p", String(pid)]).stdout.toString().trim(); return !!s && !s.startsWith("Z"); };
async function withEnv<T>(env: Record<string, string>, fn: () => Promise<T>) {
  const before = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]])); Object.assign(process.env, env);
  try { return await fn(); } finally { for (const [k, v] of Object.entries(before)) if (v === undefined) delete process.env[k]; else process.env[k] = v; }
}

test("a run that hits the cap ends there, counts as not finished and leaves no process", async () => {
  const f = fake(), h = home(), t0 = Date.now();
  const r = await withEnv(f.env, () => runOnce({ ...f.t, prompt: "hang", source: { wall_ms: 1500 } }, "b", null, "sonnet", "base", 1, h));
  expect(Date.now() - t0).toBeLessThan(20_000);
  expect(r).toMatchObject({ finished: false, cap_ms: 3000, cost_usd: 0.5, tokens_out: 20 });
  expect(r.wall_ms).toBeGreaterThanOrEqual(3000);
  expect(f.listed()).toHaveLength(4);
  expect(f.listed().filter(alive)).toEqual([]);
  expect(openResults(h).query("SELECT finished, cap_ms, cost_usd FROM eval_runs").get()).toEqual({ finished: 0, cap_ms: 3000, cost_usd: 0.5 });
}, 30_000);

test("a run that ends on its own leaves no process either", async () => {
  const f = fake();
  const r = await withEnv(f.env, () => runOnce({ ...f.t, prompt: "quick" }, "b", null, "sonnet", "base", 1, home()));
  expect(r.finished).toBe(true);
  expect(f.listed()).toHaveLength(4);
  expect(f.listed().filter(alive)).toEqual([]);
}, 30_000);

test("stopping the runner stops everything the run started", async () => {
  const f = fake(), h = home();
  mkdirSync(join(h, "evals", "bank", "b"), { recursive: true });
  writeFileSync(join(h, "evals", "bank", "b", "t1.json"), JSON.stringify({ ...f.t, prompt: "hang" }));
  const p = Bun.spawn(["bun", join(import.meta.dir, "run.ts"), "t1", "--brain", "b", "--home", h], { env: { ...process.env, ...f.env }, stdout: "ignore", stderr: "ignore" });
  for (let i = 0; i < 100 && f.listed().length < 3; i++) await Bun.sleep(100);
  expect(f.listed()).toHaveLength(3);
  p.kill("SIGTERM"); await p.exited;
  expect(f.listed().filter(alive)).toEqual([]);
  expect(openResults(h).query("SELECT count(*) n FROM eval_runs").get()).toEqual({ n: 0 }); // a stopped run is not a result
}, 30_000);

test("stopping a batch stops its runs and everything they started", async () => {
  const f = fake(), h = home();
  mkdirSync(join(h, "evals", "bank", "b"), { recursive: true });
  writeFileSync(join(h, "evals", "bank", "b", "t1.json"), JSON.stringify({ ...f.t, seed: undefined, repo: repo(), ref: "HEAD", status: "ready", prompt: "hang" }));
  const p = Bun.spawn(["bun", join(import.meta.dir, "batch.ts"), "--brain", "b", "--brains-copy", f.env.AGENTNET_BRAINS_DIR, "--arms", "base", "--repeat", "1", "--usage-stop", "101", "--home", h], { env: { ...process.env, ...f.env }, stdout: "ignore", stderr: "ignore" });
  for (let i = 0; i < 100 && f.listed().length < 3; i++) await Bun.sleep(100);
  expect(f.listed()).toHaveLength(3);
  p.kill("SIGTERM"); await p.exited;
  expect(f.listed().filter(alive)).toEqual([]);
}, 30_000);

test("a batch leaves out skipped tasks, runs base and lessons and base again, and redoes rows that were never measured", async () => {
  const f = fake(), h = home(), bank = join(h, "evals", "bank", "b"), r = repo();
  mkdirSync(bank, { recursive: true });
  for (const id of ["t1", "t2"]) writeFileSync(join(bank, `${id}.json`), JSON.stringify({ ...f.t, id, seed: undefined, repo: r, ref: "HEAD", status: "ready", prompt: "quick", checks: [] }));
  openResults(h).run("INSERT INTO eval_runs (task_id, brain, version, lessons_hash, arm, repeat, model, pass, at, exam_id, exam_version) VALUES ('t1','b','b@v1','x','base',1,'m',1,1,'t1',1)"); // from before runs were capped
  const p = Bun.spawn(["bun", join(import.meta.dir, "batch.ts"), "--brain", "b", "--brains-copy", f.env.AGENTNET_BRAINS_DIR, "--skip", "t2", "--repeat", "1", "--usage-stop", "101", "--home", h], { env: { ...process.env, ...f.env }, stdout: "pipe", stderr: "ignore" });
  const out = await new Response(p.stdout).text(); await p.exited;
  expect(out).toContain("1 tasks, 3 runs to do");
  expect(openResults(h).query("SELECT task_id, arm FROM eval_runs WHERE finished = 1 ORDER BY arm").all()).toEqual([{ task_id: "t1", arm: "AA" }, { task_id: "t1", arm: "all" }, { task_id: "t1", arm: "base" }]);
  expect(out).toMatch(/done 3\/3 t1 \S+ #1: finished=true quality=\S+ wall=\S+ cost_usd=0\.5/);
  const typo = Bun.spawnSync(["bun", join(import.meta.dir, "batch.ts"), "--brain", "b", "--brains-copy", f.env.AGENTNET_BRAINS_DIR, "--skip", "t9", "--home", h]);
  expect([typo.exitCode !== 0, typo.stderr.toString()]).toEqual([true, expect.stringContaining("no ready task t9")]);
}, 30_000);

test("a run waits for another run's database write instead of losing its row", async () => {
  const h = home();
  openResults(h).close();
  const holder = Bun.spawn(["bun", "-e", `const { Database } = require("bun:sqlite"); const d = new Database(process.argv[1]); d.run("BEGIN IMMEDIATE"); console.log("locked"); await Bun.sleep(700); d.run("COMMIT")`, join(h, "evals", "results.db")], { stdout: "pipe" });
  await holder.stdout.getReader().read();
  expect(() => openResults(h).close()).not.toThrow();
  await holder.exited;
});

test("run folders of dead eval runs are swept; a live run's and a fresh unowned one stay", () => {
  const root = mkdtempSync(join(tmpdir(), "an-evsweep-")), mk = (n: string, pid?: number) => { const d = join(root, `agentnet-eval-${n}`); mkdirSync(join(d, "wt"), { recursive: true }); if (pid) writeFileSync(join(d, "owner.pid"), String(pid)); return d; };
  const dead = mk("dead", 999_001), live = mk("live", 999_002), oldNoPid = mk("old"), freshNoPid = mk("fresh"), other = join(root, "keep-me"); mkdirSync(other);
  const t = (Date.now() - 2 * 3600_000) / 1000; utimesSync(oldNoPid, t, t);
  expect(sweepEvalDirs(root, (pid) => pid === 999_002).sort()).toEqual([dead, oldNoPid].sort());
  expect([live, freshNoPid, other].map(existsSync)).toEqual([true, true, true]);
});
