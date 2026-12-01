import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { capDiff, qualityOf } from "./grade";
import { openResults, runOnce, type Task } from "./run";

test("quality is the mean of the checks fraction and the grade; a run that did not finish scores 0", () => {
  expect(qualityOf(true, 1, 2, 5 / 6, true)).toBeCloseTo((0.5 + 5 / 6) / 2);
  expect(qualityOf(false, 2, 2, 1, true)).toBe(0);
  expect(qualityOf(true, 1, 4, null, false)).toBe(0.25); // no reference fix: checks only
  expect(qualityOf(true, 0, 0, 0.5, true)).toBe(0.5);    // no outcome check: grade only
  expect(qualityOf(true, 2, 2, null, true)).toBeNull();  // a grade was due and is missing: never one scale for another
});

test("a long diff is cut per file, so one big file cannot hide the others, and docs come last", () => {
  const file = (name: string, n: number) => `diff --git a/${name} b/${name}\n${"+x\n".repeat(n)}`;
  const cut = capDiff(file("docs/big.md", 40_000) + file("src/a.ts", 40_000) + file("src/b.ts", 2));
  expect(cut.length).toBeLessThan(60_000);
  expect(cut.indexOf("src/a.ts")).toBeLessThan(cut.indexOf("docs/big.md"));
  expect(cut).toContain("b/src/b.ts"); expect(cut).toContain("[cut]");
});

// A stand-in for the claude CLI: as the agent it edits a file (unless told not to), as the grader it records its prompt.
const FAKE = `#!/usr/bin/env bun
import { writeFileSync } from "node:fs";
const a = process.argv.slice(2), prompt = a[1];
if (a.includes("--json-schema")) {
  writeFileSync(process.env.FAKE_SEEN, prompt);
  const out = process.env.FAKE_GRADE === "broken" ? {} : { structured_output: { reason: "does the task", asked: 2, unbroken: 2, scope: 1 } };
  console.log(JSON.stringify({ is_error: false, total_cost_usd: 0.01, modelUsage: { "grader-model": {} }, result: "", ...out }));
} else {
  if (!prompt.startsWith("idle")) writeFileSync("a.txt", "agent change\\n");
  console.log(JSON.stringify({ is_error: false, total_cost_usd: 0.2, num_turns: 2, usage: {}, result: "done" }));
}
`;
function setup() {
  const bin = mkdtempSync(join(tmpdir(), "evals-bin-")), brains = mkdtempSync(join(tmpdir(), "evals-brains-")), repo = mkdtempSync(join(tmpdir(), "evals-repo-")), home = mkdtempSync(join(tmpdir(), "evals-home-"));
  mkdirSync(join(home, "evals"));
  writeFileSync(join(bin, "claude"), FAKE, { mode: 0o755 });
  writeFileSync(join(brains, "b.md"), "---\nname: b\nversion: 1\n---\nbody\n");
  const git = (...a: string[]) => Bun.spawnSync(["git", "-C", repo, "-c", "user.name=t", "-c", "user.email=t@example.com", ...a]).stdout.toString().trim();
  git("init", "-q"); writeFileSync(join(repo, "a.txt"), "one\n"); git("add", "."); git("commit", "-qm", "first"); const ref = git("rev-parse", "HEAD");
  writeFileSync(join(repo, "a.txt"), "reference fix\n"); git("add", "."); git("commit", "-qm", "fix"); const commit = git("rev-parse", "HEAD");
  const seen = join(bin, "seen");
  const t: Task = { id: "t1", brain: "b", kind: "hard", repo, ref, prompt: "change a.txt", setup: "echo setup-artifact > setup.txt", budget_usd: 2, max_turns: 60, source: { commit },
    checks: [{ type: "cmd", cmd: "grep -q agent a.txt" }, { type: "file", path: "missing.txt" }, { type: "proof" }] };
  const run = async (o: Partial<Task> = {}, env: Record<string, string> = {}) => {
    const all: Record<string, string> = { PATH: `${bin}:${process.env.PATH}`, AGENTNET_BRAINS_DIR: brains, FAKE_SEEN: seen, FAKE_GRADE: "ok", ...env };
    const before = Object.fromEntries(Object.keys(all).map((k) => [k, process.env[k]])); Object.assign(process.env, all);
    try { return await runOnce({ ...t, ...o }, "b", null, "sonnet", "base", 1, home); }
    finally { for (const [k, v] of Object.entries(before)) if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  };
  return { run, seen, row: () => openResults(home).query("SELECT finished, cost_usd, checks_passed, checks_total, grade, grade_reason, grader, grade_cost_usd, quality, wall_ms FROM eval_runs ORDER BY id DESC").get() as Record<string, number | string | null> };
}

test("a run stores time, cost, the checks fraction and a grade of its diff against the reference fix", async () => {
  const s = setup(); await s.run();
  const row = s.row();
  expect(row).toMatchObject({ finished: 1, cost_usd: 0.2, checks_passed: 1, checks_total: 2, grade_reason: "asked 2/2, unbroken 2/2, scope 1/2: does the task", grader: "grader-model", grade_cost_usd: 0.01 });
  expect(row.grade).toBeCloseTo(5 / 6); expect(row.quality).toBeCloseTo((0.5 + 5 / 6) / 2); expect(row.wall_ms).toBeGreaterThan(0);
  const seen = readFileSync(s.seen, "utf8");
  expect(seen).toContain("change a.txt"); expect(seen).toContain("+agent change"); expect(seen).toContain("+reference fix");
  expect(seen).not.toContain("setup-artifact"); // what the setup made is not the agent's work
}, 30_000);

test("no change grades 0 without a grader call", async () => {
  const s = setup(); await s.run({ prompt: "idle" });
  expect(s.row()).toMatchObject({ grade: 0, grade_reason: "no change in the worktree", quality: 0, grade_cost_usd: 0 });
  expect(existsSync(s.seen)).toBe(false);
}, 30_000);

test("a grader that gives no grade leaves grade and quality empty, with the reason", async () => {
  const s = setup(); await s.run({}, { FAKE_GRADE: "broken" });
  expect(s.row()).toMatchObject({ grade: null, quality: null, checks_passed: 1, grade_cost_usd: 0.02 }); // two tries
  expect(String(s.row().grade_reason)).toStartWith("no grade");
}, 30_000);
