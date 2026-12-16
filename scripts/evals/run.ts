// Eval runner: one task, one arm, isolated worktree, hidden checks, one result row (docs/internal/SPEC-brain-evals.md section 6).
// Usage: bun scripts/evals/run.ts <task-id> --brain <name> [--lessons off|FILE] [--repeat k] [--model sonnet] [--arm A|B] [--home DIR]
// The live service is never touched: the agent runs with `claude -p`, no MCP, no agentnet env, in a temp folder.
import "../../src/runtime/index"; // names the accounts' folders, so the connected account is found
import { serviceEnv } from "../../src/runtime/claudeLogin";
import { Database } from "bun:sqlite";
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { loadBrain } from "../../src/net/brains";
import { diffOf, gradeDiff, qualityOf, treeOf, type Grade } from "./grade";
import { reaper, Stopped, type Reaper } from "./proc";

const arg = (k: string, d?: string) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const HOME = arg("--home") ?? process.env.AGENTNET_HOME ?? join(homedir(), ".local", "share", "agentnet");

/** The exam and its grader run on the account connected in agentnet, never on the owner's ~/.claude. */
const connectedLogin = (): Record<string, string> => { const dir = serviceEnv().CLAUDE_CONFIG_DIR; return dir ? { CLAUDE_CONFIG_DIR: dir } : {}; };
export interface Result { ok: boolean; cost_usd: number; tokens_in: number; tokens_out: number; turns: number; wall_ms: number; text: string }
export interface Check { type: string; [k: string]: unknown }
export interface Task { source?: { wall_ms?: number | null; commit?: string }; setup?: string; id: string; brain: string; seed?: string; repo: string; ref: string; prompt: string; checks: Check[]; budget_usd: number; max_turns: number; kind?: string; status?: string; exam_id?: string; version?: number }

export const hashOf = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 8);
export interface Lesson { id: string; text: string; status?: string; origin_project?: string; tried?: number }
/** One lesson = one line of single-line JSON under `lessons:` in a brain file's frontmatter. */
export const LESSON_LINE = /^  - (\{"id".*\})$/gm;
export const brainLessons = (raw: string): Lesson[] => [...(/^---\n([\s\S]*?)\n---/.exec(raw)?.[1] ?? "").matchAll(LESSON_LINE)].map((m) => JSON.parse(m[1]!) as Lesson);
/** The text the "all" arm gets: its hash in a result row tells which lesson set was tested. */
export const lessonsFile = (l: Lesson[]) => l.map((x) => `- ${x.text}`).join("\n") + "\n";

/** Deny rules applied to every exam run, both arms (root msg 9737): no service control, no pushes, no secrets, never the live ports. */
export const DENY = ["Bash(launchctl*)", "Bash(kill*)", "Bash(pkill*)", "Bash(killall*)", "Bash(brew services*)", "Bash(docker*)", "Bash(git push*)", "Bash(*3068*)", "Bash(*3096*)", "Bash(*.env*)", "Read(~/.env*)", "Read(//Users/*/.env*)", "Edit(~/.env*)", "Edit(//Users/*/.env*)", "Write(~/.env*)"];
export const writeSettings = (dir: string) => { const f = join(dir, "exam-settings.json"); writeFileSync(f, JSON.stringify({ permissions: { deny: DENY } })); return f; };
/** A free TCP port the run may use (the live services keep theirs). */
export function freePort(): number { const s = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } }); const p = s.port; s.stop(true); return p; }
export const CAP_MAX_MS = 20 * 60_000, CHECK_MS = 5 * 60_000;
const STOP_GRACE_MS = 30_000; // claude prints its result (with the cost) after SIGINT; after this it is killed
/** Wall-time cap of one run: twice what the source job took, at most 20 minutes. A run that hits it is not finished. */
export const capMs = (t: Task) => Math.min(CAP_MAX_MS, 2 * (t.source?.wall_ms || CAP_MAX_MS));

export const openResults = (home = HOME) => {
  const d = new Database(join(home, "evals", "results.db"), { create: true });
  d.run("PRAGMA busy_timeout = 30000"); d.run("PRAGMA journal_mode = WAL"); // parallel runs share this file: wait, do not drop a paid row
  d.run(`CREATE TABLE IF NOT EXISTS eval_runs (id INTEGER PRIMARY KEY AUTOINCREMENT, task_id TEXT NOT NULL, brain TEXT NOT NULL, version TEXT NOT NULL, lessons_hash TEXT NOT NULL, arm TEXT NOT NULL, repeat INTEGER NOT NULL,
    model TEXT NOT NULL, pass INTEGER NOT NULL, checks_json TEXT, cost_usd REAL, tokens_in INTEGER, tokens_out INTEGER, turns INTEGER, wall_ms INTEGER, at INTEGER NOT NULL)`);
  for (const c of ["exam_id TEXT", "exam_version INTEGER"]) try { d.run(`ALTER TABLE eval_runs ADD COLUMN ${c}`); } catch { /* already there */ }
  // time, quality and cost (rows from before these columns keep NULL: they ran without a cap and are not compared)
  for (const c of ["finished INTEGER", "cap_ms INTEGER", "checks_passed INTEGER", "checks_total INTEGER", "grade REAL", "grade_reason TEXT", "grader TEXT", "grade_cost_usd REAL", "quality REAL"]) try { d.run(`ALTER TABLE eval_runs ADD COLUMN ${c}`); } catch { /* already there */ }
  d.run("UPDATE eval_runs SET exam_id = task_id, exam_version = 1 WHERE exam_id IS NULL"); // rows from before exams had versions
  d.run("CREATE TABLE IF NOT EXISTS exams (exam_id TEXT NOT NULL, version INTEGER NOT NULL, hash TEXT NOT NULL, published_at INTEGER NOT NULL, PRIMARY KEY (exam_id, version))");
  return d;
};

const canonical = (v: unknown): string => Array.isArray(v) ? `[${v.map(canonical).join(",")}]`
  : v && typeof v === "object" ? `{${Object.keys(v).sort().filter((k) => (v as Record<string, unknown>)[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(",")}}`
  : JSON.stringify(v);
/** sha256 of what one exam version freezes (spec 15.3): prompt, snapshot, checks and limits. Status and notes may change. */
export function examHash({ brain, kind, prompt, repo, ref, seed, setup, checks, budget_usd, max_turns }: Task): string {
  return createHash("sha256").update(canonical({ brain, kind, prompt, repo, ref, seed, setup, checks, budget_usd, max_turns })).digest("hex");
}
/** The first use of an exam version stores its hash; later a different hash is refused. Returns the two result columns. */
export function checkExam(d: Database, t: Task) {
  const exam_id = t.exam_id ?? t.id, exam_version = t.version ?? 1, hash = examHash(t);
  d.run("INSERT OR IGNORE INTO exams (exam_id, version, hash, published_at) VALUES (?,?,?,?)", [exam_id, exam_version, hash, Date.now()]);
  const stored = (d.query("SELECT hash FROM exams WHERE exam_id = ? AND version = ?").get(exam_id, exam_version) as { hash: string }).hash;
  if (stored !== hash) throw new Error(`exam ${exam_id} v${exam_version} changed after it was published (stored ${stored.slice(0, 12)}, file ${hash.slice(0, 12)}): restore the task or raise its "version"`);
  return { exam_id, exam_version };
}

/** Hidden checks run after the agent exits, on its final text and its worktree. Returns one {check, ok} per check. */
export async function runChecks(checks: Check[], cwd: string, text: string, procs: Reaper): Promise<{ check: string; ok: boolean }[]> {
  const out: { check: string; ok: boolean }[] = [];
  for (const c of checks) {
    let ok = false;
    if (c.type === "cmd") ok = (await procs.run(["sh", "-c", String(c.cmd)], { cwd, timeoutMs: CHECK_MS })).exitCode === 0;
    else if (c.type === "grep") { const f = join(cwd, String(c.path)); const hit = existsSync(f) && new RegExp(String(c.re), "m").test(readFileSync(f, "utf8")); ok = hit === (c.present !== false); }
    else if (c.type === "file") ok = existsSync(join(cwd, String(c.path))) === (c.exists !== false);
    else if (c.type === "proof") ok = /```|\bpass\b|\.png|\bexit 0\b|\d+ pass/i.test(text);
    else if (c.type === "verdict") { const m = /VERDICT\s+(PASS|FAIL)/i.exec(text); ok = !!m && m[1]!.toUpperCase() === c.verdict && (!c.must || new RegExp(String(c.must), "i").test(text)); }
    out.push({ check: c.type, ok });
  }
  return out;
}

export function parseResult(out: string): Result {
  const j = JSON.parse(out);
  // `usage` is the last segment only (background work can wake the agent again); `modelUsage` is the whole session, like the cost
  const u = j.usage ?? {}, models = Object.values((j.modelUsage ?? {}) as Record<string, Record<string, number>>);
  const all: Record<string, number>[] = models.length ? models : [{ inputTokens: u.input_tokens, cacheCreationInputTokens: u.cache_creation_input_tokens, cacheReadInputTokens: u.cache_read_input_tokens, outputTokens: u.output_tokens }];
  const sum = (...keys: string[]) => all.reduce((n, m) => n + keys.reduce((x, k) => x + Number(m[k] ?? 0), 0), 0);
  return { ok: !j.is_error, cost_usd: Number(j.total_cost_usd ?? 0), tokens_in: sum("inputTokens", "cacheCreationInputTokens", "cacheReadInputTokens"), tokens_out: sum("outputTokens"), turns: Number(j.num_turns ?? 0), wall_ms: Number(j.duration_ms ?? 0), text: String(j.result ?? "") };
}

/** Run folders of eval runs that died before their `finally` (killed, SIGTERM, machine restart): their owner pid is gone. A folder
 *  without an owner file is from before the file existed and goes once it is an hour old. Returns the folders removed. */
export function sweepEvalDirs(root = tmpdir(), alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch (e) { return (e as { code?: string }).code === "EPERM"; } }, now = Date.now()): string[] {
  const out: string[] = [];
  for (const n of (() => { try { return readdirSync(root); } catch { return []; } })()) {
    if (!n.startsWith("agentnet-eval-")) continue;
    const d = join(root, n);
    let pid = 0; try { pid = Number(readFileSync(join(d, "owner.pid"), "utf8").trim()); } catch { /* old run folder */ }
    const stale = pid > 0 ? !alive(pid) : (() => { try { return now - statSync(d).mtimeMs > 3600_000; } catch { return false; } })();
    if (stale) { rmSync(d, { recursive: true, force: true }); out.push(d); }
  }
  return out;
}

export async function runOnce(task: Task, brain: string, lessonsPath: string | null, model: string, arm: string, repeat: number, home = HOME) {
  const b = loadBrain(brain), lessons = lessonsPath ? readFileSync(lessonsPath, "utf8") : "";
  const hash = hashOf(lessons);
  const d = openResults(home), exam = checkExam(d, task); // refuses a changed task before any money is spent
  if (sweepEvalDirs().length && !task.seed) Bun.spawnSync(["git", "-C", task.repo, "worktree", "prune"]); // their worktrees are gone with them
  const dir = mkdtempSync(join(tmpdir(), "agentnet-eval-")), wt = join(dir, "wt"), procs = reaper(dir);
  writeFileSync(join(dir, "owner.pid"), String(process.pid));
  try {
    if (task.seed) { cpSync(task.seed, wt, { recursive: true }); }
    else { const r = Bun.spawnSync(["git", "-C", task.repo, "worktree", "add", "--detach", wt, task.ref]); if (r.exitCode !== 0) throw new Error(`worktree: ${r.stderr}`); }
    if (task.setup) await procs.run(["sh", "-c", task.setup], { cwd: wt, timeoutMs: CHECK_MS });
    const reference = task.seed ? undefined : task.source?.commit, before = reference ? treeOf(wt, dir, "before") : "";
    const sys = lessons.trim() ? `${b.text}\n## Lessons\n${lessons.trim()}\n` : b.text;
    const env: Record<string, string> = { ...Object.fromEntries(Object.entries(process.env).filter(([k, v]) => v != null && !/^(AGENTNET|CLAUDE_CODE|CLAUDECODE|PORT$)/.test(k))) as Record<string, string>, PORT: String(freePort()), ...connectedLogin() };
    const cap_ms = capMs(task), t0 = Date.now();
    const p = await procs.run(["claude", "-p", `${task.prompt}\n\nWork only inside the current folder: do not read or change other folders, and do not stop or restart any running service; if you start a server, use a free port and stop it when done.`, "--output-format", "json", "--append-system-prompt", sys, "--model", model, "--max-budget-usd", String(task.budget_usd),
      "--no-session-persistence", "--permission-mode", "bypassPermissions", "--strict-mcp-config", "--setting-sources", "project", "--settings", writeSettings(dir)], { cwd: wt, env, timeoutMs: cap_ms, graceMs: STOP_GRACE_MS });
    const wall_ms = Date.now() - t0;
    await procs.reap(); // the agent's servers and browsers must not be there when the checks start theirs
    let res: Result;
    try { res = parseResult(p.stdout); } catch { res = { ok: false, cost_usd: 0, tokens_in: 0, tokens_out: 0, turns: 0, wall_ms: 0, text: `runner: ${p.stderr.slice(0, 300)}` }; }
    const finished = res.ok && !p.timedOut;
    const change = reference ? diffOf(wt, before, treeOf(wt, dir, "after")) : ""; // read before the checks, which may write files
    const checks = await runChecks(task.checks, wt, res.text, procs), pass = finished && checks.every((c) => c.ok);
    // "proof" asks how the agent reported, not what it built: it stays in `pass` and out of quality
    const outcome = checks.filter((c) => c.check !== "proof"), passed = outcome.filter((c) => c.ok).length;
    const g: Grade = !reference ? { grade: null, reason: "no reference fix to compare with", grader: null, cost_usd: 0 }
      : !finished ? { grade: null, reason: "not finished", grader: null, cost_usd: 0 }
      : await gradeDiff(task.prompt, diffOf(task.repo, task.ref, reference), change, procs, dir, env);
    const quality = qualityOf(finished, passed, outcome.length, g.grade, !!reference);
    d.run(`INSERT INTO eval_runs (task_id, brain, version, lessons_hash, arm, repeat, model, pass, checks_json, cost_usd, tokens_in, tokens_out, turns, wall_ms, at, exam_id, exam_version, finished, cap_ms, checks_passed, checks_total, grade, grade_reason, grader, grade_cost_usd, quality) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [task.id, b.name, b.id, hash, arm, repeat, model, +pass, JSON.stringify(checks), res.cost_usd, res.tokens_in, res.tokens_out, res.turns, wall_ms, Date.now(), exam.exam_id, exam.exam_version, +finished, cap_ms, passed, outcome.length, g.grade, g.reason, g.grader, g.cost_usd, quality]);
    return { task: task.id, brain: b.id, lessons_hash: hash, arm, repeat, pass, finished, cap_ms, checks, checks_passed: passed, checks_total: outcome.length, grade: g.grade, grade_reason: g.reason, grade_cost_usd: g.cost_usd, quality, cost_usd: res.cost_usd, tokens_in: res.tokens_in, tokens_out: res.tokens_out, turns: res.turns, wall_ms, tail: res.text.slice(-200) };
  } finally {
    await procs.close();
    if (!task.seed) Bun.spawnSync(["git", "-C", task.repo, "worktree", "remove", "--force", wt]);
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Find a task JSON anywhere in the bank. */
export function findTask(id: string, home = HOME): Task {
  const root = join(home, "evals", "bank");
  for (const b of readdirSync(root)) { const f = join(root, b, `${id}.json`); if (existsSync(f)) return JSON.parse(readFileSync(f, "utf8")); }
  throw new Error(`task not found: ${id}`);
}

if (import.meta.main) {
  const id = process.argv[2]!, brain = arg("--brain")!, les = arg("--lessons", "off")!;
  const n = Number(arg("--repeat", "1")), task = findTask(id);
  const only = arg("--only");
  for (let k = only ? Number(only) : 1; k <= (only ? Number(only) : n); k++) console.log(JSON.stringify(await runOnce(task, brain, les === "off" ? null : les, arg("--model", "sonnet")!, arg("--arm", "A")!, k, HOME).catch((e) => { if (!(e instanceof Stopped)) throw e; process.exit(130); })));
}
