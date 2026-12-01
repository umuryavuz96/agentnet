import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { apply, decide, table } from "./decide";
import { brainLessons, hashOf, lessonsFile, openResults } from "./run";

const lesson = (id: string, o: object = {}) => `  - ${JSON.stringify({ id, text: `lesson ${id}`, status: "candidate", ...o })}`;
const brainText = (lessons: string[]) => `---\nname: b\nversion: 1\nlessons:\n${lessons.join("\n")}\n---\nbody\n`;

/** A throwaway home (bank + results) and brains git repo. */
function setup(lessons = [lesson("l1")], hard = 8) {
  const home = mkdtempSync(join(tmpdir(), "evals-home-")), brains = mkdtempSync(join(tmpdir(), "evals-brains-"));
  mkdirSync(join(home, "evals", "bank", "b"), { recursive: true });
  for (let i = 0; i < 8; i++) writeFileSync(join(home, "evals", "bank", "b", `t${i}.json`), JSON.stringify({ id: `t${i}`, brain: "b", status: "ready", kind: i < hard ? "hard" : "efficiency", repo: `/r/p${i % 2}`, checks: [] }));
  writeFileSync(join(brains, "b.md"), brainText(lessons));
  const git = (...a: string[]) => Bun.spawnSync(["git", "-C", brains, ...a]).stdout.toString();
  git("init", "-q"); git("config", "user.name", "t"); git("config", "user.email", "t@example.com"); git("add", "."); git("commit", "-qm", "first");
  const db = openResults(home);
  /** One batch: each arm is [quality, cost] on all 8 tasks, for the lesson set now in the brain file. */
  const batch = (arms: Record<string, [number, number]>, version = 1) => {
    const hash = hashOf(lessonsFile(brainLessons(readFileSync(join(brains, "b.md"), "utf8"))));
    for (const [arm, [quality, cost]] of Object.entries(arms)) for (let i = 0; i < 8; i++)
      db.run("INSERT INTO eval_runs (task_id, brain, version, lessons_hash, arm, repeat, model, pass, cost_usd, at, exam_id, exam_version, wall_ms, finished, cap_ms, quality) VALUES (?,'b','b@v1',?,?,1,'m',1,?,1,?,?,60000,1,120000,?)", [`t${i}`, arm === "all" ? hash : "e3b0c442", arm, cost, `t${i}`, version, quality]);
  };
  return { home, brains, batch, git, file: () => readFileSync(join(brains, "b.md"), "utf8") };
}
const noise = { base: [0, 1], AA: [1, 0.5], all: [1, 0.5] } as Record<string, [number, number]>;
const gain = { base: [0, 1], AA: [0, 1], all: [1, 1] } as Record<string, [number, number]>;
const loss = { base: [1, 1], AA: [1, 1], all: [0, 1] } as Record<string, [number, number]>;
const only = (s: ReturnType<typeof setup>) => decide(s.home, s.brains)[0]!;

test("beats the floor: keep; worse: remove", () => {
  const a = setup(); a.batch(gain); expect(only(a).verdict).toBe("keep");
  const b = setup(); b.batch(loss); expect(only(b).verdict).toBe("remove");
});

test("no runs, a small exam, an old exam version or a changed lesson set give no verdict", () => {
  expect(only(setup()).verdict).toBe("none");
  const small = setup([lesson("l1")], 5); small.batch(gain);
  expect(only(small)).toMatchObject({ verdict: "none", why: "not enough hard tasks (5 of 8); paired test: better" });
  const old = setup(); old.batch(gain, 2); expect(only(old).verdict).toBe("none");
  const changed = setup(); changed.batch(gain); writeFileSync(join(changed.brains, "b.md"), brainText([lesson("l1"), lesson("l2")]));
  expect(only(changed).verdict).toBe("none");
});

test("a lesson is not tested on tasks of the project it came from", () => {
  const s = setup([lesson("l1", { origin_project: "p0" })]); s.batch(gain);
  expect(only(s).compared!.tasks).toEqual(["t1", "t3", "t5", "t7"]);
  expect(only(s).verdict).toBe("none");
});

test("a candidate next to a kept lesson is not judged: base lacks the kept one", () => {
  const s = setup([lesson("l1", { status: "kept" }), lesson("l2")]); s.batch(gain);
  expect(decide(s.home, s.brains)).toMatchObject([{ id: "l2", verdict: "none" }]);
});

test("runs from before time and quality were measured decide nothing", () => {
  const s = setup(); s.batch(gain); openResults(s.home).run("UPDATE eval_runs SET finished = NULL, quality = NULL, cap_ms = NULL");
  expect(only(s)).toMatchObject({ verdict: "none", why: "no exam runs of this lesson set" });
});

test("the table shows the time, cost and quality effects", () => {
  const s = setup(); s.batch(gain);
  const [head, row] = table(decide(s.home, s.brains)).split("\n");
  expect(head).toContain("time effect"); expect(head).toContain("cost effect"); expect(head).toContain("quality effect");
  expect(row).toContain("+100.0 pts"); expect(row!.split("\t")).toHaveLength(head!.split("\t").length);
});

test("dry run writes nothing", () => {
  const s = setup(); s.batch(gain); const before = s.file();
  decide(s.home, s.brains);
  expect(s.file()).toBe(before); expect(s.git("log", "--oneline").trim().split("\n")).toHaveLength(1);
});

test("apply keeps a winner with one commit that carries the table", () => {
  const s = setup([lesson("l1"), lesson("l2")]); s.batch(gain);
  expect(apply(s.brains, decide(s.home, s.brains))).toHaveLength(1);
  expect(brainLessons(s.file()).map((l) => l.status)).toEqual(["kept", "kept"]);
  expect(s.file()).toEndWith("---\nbody\n");
  const msg = s.git("log", "-1", "--format=%B");
  expect(msg).toStartWith("brain(b): "); expect(msg).toContain("l2"); expect(msg).toContain("keep");
  expect(s.git("status", "--porcelain")).toBe("");
});

test("inside the noise gets one more batch, then is removed; the same data never counts twice", () => {
  const s = setup(); s.batch(noise);
  expect(only(s).verdict).toBe("one more batch");
  expect(apply(s.brains, decide(s.home, s.brains))).toHaveLength(1);
  expect(brainLessons(s.file())[0]).toMatchObject({ status: "candidate", tried: 24 });
  expect(only(s).verdict).toBe("one more batch");
  expect(apply(s.brains, decide(s.home, s.brains))).toEqual([]);
  s.batch(noise);
  expect(only(s).verdict).toBe("remove");
  apply(s.brains, decide(s.home, s.brains));
  expect(s.file()).toBe("---\nname: b\nversion: 1\n---\nbody\n");
});

test("apply refuses a brain file with uncommitted edits", () => {
  const s = setup(); s.batch(gain); writeFileSync(join(s.brains, "b.md"), s.file() + "an edit\n");
  expect(() => apply(s.brains, decide(s.home, s.brains))).toThrow(/uncommitted/);
  expect(s.file()).toContain('"status":"candidate"');
});
