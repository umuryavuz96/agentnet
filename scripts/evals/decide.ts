// Keep or remove brain lessons from exam results (docs/internal/SPEC-brain-evals.md 15.4 and 15.9). The "all" arm is compared with
// base on time, cost and quality, each against its A/A noise floor. A candidate is KEPT when it beats the floor on one number and
// is not worse on the others, REMOVED when it is worse than the floor, and otherwise gets one more batch at most, then is removed.
// No verdict when the exam cannot judge (no runs of this lesson set, too few tasks, no A/A runs, or kept lessons that base does
// not have): the lesson stays as it is. The only lesson arm batch.ts runs is "all", so lessons of one brain are judged as a group.
// --dry-run (default) only prints the table. --apply writes the brain files and makes one commit per brain batch in the brains repo.
// Usage: bun scripts/evals/decide.ts [--apply] [--home DIR] [--brains DIR]
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { userBrains } from "../../src/net/brains";
import { compare, TASKS_NEEDED, type Compared, type Effect, type EvalRun } from "../../src/net/evals";
import { brainLessons, hashOf, LESSON_LINE, lessonsFile, openResults, type Lesson, type Task } from "./run";

export const HARD_NEEDED = 8; // spec 14.2: a brain with fewer ready hard tasks gets no verdict
type Row = EvalRun & { id: number; exam_id: string; exam_version: number };
export interface Decision { brain: string; id: string; arm: string; compared: Compared | null; verdict: "keep" | "remove" | "one more batch" | "none"; why: string; upTo: number; tried?: number }

function verdictOf(c: Compared | null, hard: number, kept: number, tried: number | undefined, fresh: boolean): [Decision["verdict"], string] {
  if (!c) return ["none", "no exam runs of this lesson set"];
  if (kept) return ["none", `the "all" arm also carries ${kept} kept lessons and base does not`];
  if (hard < HARD_NEEDED) return ["none", `not enough hard tasks (${hard} of ${HARD_NEEDED}); paired test: ${c.verdict}`];
  if (c.verdict === "underpowered") return ["none", `underpowered: ${c.tasks.length} paired tasks, needs ${TASKS_NEEDED}`];
  if (c.verdict === "no noise floor") return ["none", "no A/A runs to measure the noise"];
  if (c.verdict === "better") return ["keep", "beats the noise floor"];
  if (c.verdict === "worse") return ["remove", "worse than the noise floor"];
  if (tried === undefined) return ["one more batch", "inside the noise"];
  return fresh ? ["remove", "no effect after a second batch"] : ["one more batch", "waiting for the second batch"];
}

/** One decision per candidate lesson, from the current exam: ready tasks of the brain, at their current exam version. */
export function decide(home: string, brains?: string): Decision[] {
  const db = openResults(home);
  // only runs with a time cap and a quality score: older rows cannot be compared on the three numbers
  const rows = db.query("SELECT * FROM eval_runs WHERE finished IS NOT NULL ORDER BY id").all() as Row[];
  db.close();
  return userBrains(brains).flatMap(({ name: brain, file }) => {
    const raw = readFileSync(file, "utf8"), lessons = brainLessons(raw);
    const front = /^---\n([\s\S]*?)\n---/.exec(raw)?.[1];
    const declared = front ? ((Bun.YAML.parse(front) as { lessons?: unknown[] } | null)?.lessons?.length ?? 0) : 0;
    if (declared !== lessons.length) throw new Error(`${file}: ${declared} lessons declared, ${lessons.length} readable: each lesson must be one line of JSON starting with "id"`);
    const bank = join(home, "evals", "bank", brain);
    const tasks = (existsSync(bank) ? readdirSync(bank) : []).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(readFileSync(join(bank, f), "utf8")) as Task & { seed?: string }).filter((t) => t.status === "ready" && !t.seed);
    const exam = new Map(tasks.map((t) => [t.id, t]));
    const mine = rows.filter((r) => { const t = exam.get(r.task_id); return r.brain === brain && !!t && r.exam_id === (t.exam_id ?? t.id) && r.exam_version === (t.version ?? 1); });
    // the newest brain version that ran exactly this lesson set and has base runs next to it
    const hash = hashOf(lessonsFile(lessons)), withSet = mine.filter((r) => r.arm === "all" && r.lessons_hash === hash);
    const version = withSet.findLast((r) => mine.some((x) => x.arm === "base" && x.version === r.version))?.version;
    return lessons.filter((l) => l.status !== "kept").map((l): Decision => {
      const used = mine.filter((r) => r.version === version && (!l.origin_project || basename(exam.get(r.task_id)!.repo) !== l.origin_project));
      const base = used.filter((r) => r.arm === "base"), arm = used.filter((r) => r.arm === "all" && r.lessons_hash === hash), aa = used.filter((r) => r.arm === "AA");
      const compared = version ? compare(base, arm, aa, (t) => basename(exam.get(t)!.repo)) : null;
      // a second batch = every paired task ran again, on both sides, after the runs that were judged last time
      const again = (rs: Row[], t: string) => rs.some((r) => r.task_id === t && r.id > l.tried!);
      const fresh = l.tried !== undefined && !!compared && compared.tasks.every((t) => again(base, t) && again(arm, t));
      const [verdict, why] = verdictOf(compared, tasks.filter((t) => t.kind === "hard").length, lessons.filter((x) => x.status === "kept").length, l.tried, fresh);
      return { brain, id: l.id, arm: version ? `all (${version})` : "-", compared, verdict, why, upTo: Math.max(0, ...[...base, ...arm, ...aa].map((r) => r.id)), tried: l.tried };
    });
  });
}

const signed = (n: number) => `${n > 0 ? "+" : ""}${n.toFixed(1)}`;
const show = (e: Effect | null | undefined, f: (n: number) => number, unit: string) =>
  e ? `${signed(f(e.mean))}${unit} [${signed(f(e.lo))}, ${signed(f(e.hi))}] floor ${e.floor == null ? "none" : Math.abs(f(e.floor)).toFixed(1)}` : "-";
const ratio = (e: Effect | null | undefined) => show(e, (n) => Math.expm1(n) * 100, " %"), points = (e: Effect | null | undefined) => show(e, (n) => n * 100, " pts");
export const table = (ds: Decision[]) => ["brain\tlesson\tarm\ttasks\ttime effect [95 % interval]\tcost effect [95 % interval]\tquality effect [95 % interval]\tpass effect (not judged)\tverdict\twhy",
  ...ds.map((d) => [d.brain, d.id, d.arm, d.compared?.tasks.length ?? 0, ratio(d.compared?.time), ratio(d.compared?.cost), points(d.compared?.quality), points(d.compared?.pass), d.verdict, d.why].join("\t"))].join("\n");

/** Writes keep and remove, and marks the first "one more batch" with the last run judged. Returns one commit hash per brain changed. */
export function apply(brains: string | undefined, ds: Decision[]): string[] {
  const changes = ds.filter((d) => d.verdict === "keep" || d.verdict === "remove" || (d.verdict === "one more batch" && d.tried === undefined));
  const names = [...new Set(changes.map((d) => d.brain))];
  if (!names.length) return [];
  const files = userBrains(brains).filter((b) => names.includes(b.name));
  const git = (file: string, ...a: string[]) => {
    const p = Bun.spawnSync(["git", "-C", dirname(file), ...a]);
    if (p.exitCode !== 0) throw new Error(`git ${a[0]}: ${p.stderr.toString().trim()}`);
    return p.stdout.toString().trim();
  };
  const dirty = files.map((b) => git(b.file, "status", "--porcelain", "--", b.file)).filter(Boolean).join("\n");
  if (dirty) throw new Error(`uncommitted changes in the brains repo, commit or restore them first:\n${dirty}`);
  return files.map(({ name: brain, file }) => {
    const raw = readFileSync(file, "utf8");
    const end = raw.indexOf("\n---", 4) + 1; // lessons live in the frontmatter only; the body is never touched
    let front = raw.slice(0, end).replace(new RegExp(`${LESSON_LINE.source}\\n`, "gm"), (line, json: string) => {
      const { tried, ...l } = JSON.parse(json) as Lesson, d = changes.find((x) => x.brain === brain && x.id === l.id);
      if (!d) return line;
      if (d.verdict === "remove") return "";
      return `  - ${JSON.stringify(d.verdict === "keep" ? { ...l, status: "kept" } : { ...l, tried: d.upTo })}\n`;
    });
    if (!brainLessons(`${front}---`).length) front = front.replace(/^lessons:\n/m, "");
    writeFileSync(file, front + raw.slice(end));
    const mine = ds.filter((d) => d.brain === brain);
    git(file, "commit", "-q", "-m", `brain(${brain}): lesson verdicts from the exam, runs up to #${Math.max(...mine.map((d) => d.upTo))}\n\n${table(mine)}`, "--", file);
    return git(file, "rev-parse", "--short", "HEAD");
  });
}

if (import.meta.main) {
  const arg = (k: string) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };
  const home = arg("--home") ?? process.env.AGENTNET_HOME ?? join(homedir(), ".local", "share", "agentnet"), brains = arg("--brains") ?? undefined, where = brains ?? "your brains";
  const ds = decide(home, brains);
  console.log(table(ds));
  if (process.argv.includes("--apply") && !process.argv.includes("--dry-run")) {
    const commits = apply(brains, ds);
    console.log(commits.length ? `applied to ${where}: commits ${commits.join(" ")}` : `nothing to change in ${where}`);
  } else console.log(`dry run: nothing written in ${where} (--apply writes)`);
}
