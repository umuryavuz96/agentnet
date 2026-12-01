// Batch: one brain, arms run on the brain's exam (every ready non-smoke task, minus --skip), r repeats each (docs/internal/SPEC-brain-evals.md 15).
// Runs are shuffled (fixed seed) so time drift hits all arms alike, and 3 run at once. Safe to restart: measured runs in results.db are
// skipped. Stops launching at weekly usage >= 85 % (usage.json) and exits 3.
// Usage: bun scripts/evals/batch.ts --brain web-dev --brains-copy DIR [--repeat 1] [--par 3] [--arms base,all,AA] [--skip id,id] [--home DIR]
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { brainLessons, lessonsFile, openResults, type Task } from "./run";

const arg = (k: string, d?: string) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const HOME = arg("--home") ?? process.env.AGENTNET_HOME ?? join(homedir(), ".local", "share", "agentnet");
const brain = arg("--brain")!, copy = arg("--brains-copy")!, reps = Number(arg("--repeat", "1")), par = Number(arg("--par", "3")), arms = (arg("--arms", "base,all,AA")!).split(",");
const USAGE_STOP = Number(arg("--usage-stop", "85"));
const usage = () => { try { return Number(JSON.parse(readFileSync(join(homedir(), ".claude/hooks/state/usage.json"), "utf8")).windows.seven_day.used); } catch { return 100; } };

// the "all" arm carries the candidate lessons of the brain copy; base carries none
const lessons = join(tmpdir(), `lessons-${brain}.txt`);
writeFileSync(lessons, lessonsFile(brainLessons(readFileSync(join(copy, `${brain}.md`), "utf8"))));

const dir = join(HOME, "evals", "bank", brain);
const ready = readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")) as Task).filter((t) => t.status === "ready" && !t.seed);
const skip = (arg("--skip") ?? "").split(",").filter(Boolean), unknown = skip.find((id) => !ready.some((t) => t.id === id));
if (unknown) throw new Error(`--skip: no ready task ${unknown}`); // a typo would run, and pay for, the task meant to be left out
const tasks = ready.filter((t) => !skip.includes(t.id));
// rows from before the cap and the quality score (finished is NULL) are not compared, so they do not count as done
const done = new Set((openResults(HOME).query("SELECT task_id, exam_version v, arm, repeat FROM eval_runs WHERE brain=? AND finished IS NOT NULL").all(brain) as { task_id: string; v: number; arm: string; repeat: number }[]).map((r) => `${r.task_id}|${r.v}|${r.arm}|${r.repeat}`));
let jobs = tasks.flatMap((t) => arms.flatMap((a) => Array.from({ length: reps }, (_, k) => ({ id: t.id, v: t.version ?? 1, arm: a, k: k + 1 })))).filter((j) => !done.has(`${j.id}|${j.v}|${j.arm}|${j.k}`));
let seed = 7; const rnd = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
jobs = jobs.map((j) => ({ j, r: rnd() })).sort((a, b) => a.r - b.r).map((x) => x.j);
console.log(`${brain}: ${tasks.length} tasks, ${jobs.length} runs to do (${done.size} already measured), parallel ${par}`);

let running = 0, finished = 0, stop = false;
/** One run's three numbers from the row it printed. */
const summary = (out: string, err: string) => { try { const r = JSON.parse(out.trim().split("\n").at(-1)!); return `finished=${r.finished} quality=${r.quality?.toFixed(2) ?? "none"} wall=${Math.round(r.wall_ms / 1000)}s cost_usd=${r.cost_usd}`; } catch { return `no row (${err.split("\n").find((l) => /error/i.test(l))?.trim().slice(0, 200) ?? "no error text"})`; } };
// stopping the batch stops every run, and each run ends what it started (run.ts)
const children = new Set<Bun.Subprocess>();
for (const s of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(s, async () => { stop = true; for (const p of children) p.kill("SIGTERM"); await Promise.all([...children].map((p) => p.exited)); process.exit(130); });
const run = (j: { id: string; arm: string; k: number }) => new Promise<void>((res) => {
  running++;
  const p = Bun.spawn(["bun", join(import.meta.dir, "run.ts"), j.id, "--brain", brain, "--arm", j.arm, "--only", String(j.k), "--lessons", j.arm === "all" ? lessons : "off", "--home", HOME], { stdout: "pipe", stderr: "pipe", env: { ...process.env, AGENTNET_BRAINS_DIR: process.env.AGENTNET_BRAINS_DIR ?? join(homedir(), ".agents", "brains") } });
  children.add(p); p.exited.then(() => children.delete(p));
  Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]).then(([o, e]) => { finished++; running--; console.log(`done ${finished}/${jobs.length} ${j.id} ${j.arm} #${j.k}: ${summary(o, e)} usage ${usage()}`); res(); });
});
// memory pressure (16 GB box): below 25 % free memory drop to 2 parallel runs
const freePct = () => {
  if (process.platform !== "linux") return Number((/free percentage: (\d+)%/.exec(Bun.spawnSync(["memory_pressure"]).stdout.toString()) ?? [])[1] ?? 100);
  const m = /MemTotal:\s+(\d+)[\s\S]*MemAvailable:\s+(\d+)/.exec(readFileSync("/proc/meminfo", "utf8")); // Linux has no memory_pressure
  return m ? (100 * Number(m[2])) / Number(m[1]) : 100;
};
const live: Promise<void>[] = [];
for (const j of jobs) {
  while (running >= (freePct() < 25 ? Math.min(par, 2) : par)) await Promise.race(live);
  if (stop) break;
  if (usage() >= USAGE_STOP) { stop = true; console.log(`PAUSED: weekly usage ${usage()} >= ${USAGE_STOP}`); break; }
  const p = run(j); live.push(p); p.then(() => live.splice(live.indexOf(p), 1));
}
await Promise.all(live);
console.log(stop ? "paused" : "batch complete"); process.exit(stop ? 3 : 0);
