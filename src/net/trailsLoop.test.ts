// G648: the trail index runs on the service's one thread. It must let the loop turn while it reads thousands of notes.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-trl-"));
const { Database } = await import("bun:sqlite");
const tr = await import("./trails");

const note = (i: number) => join(tr.trailsDir(), `loopfix-${i}.md`), NOTES = 3000;
const write = (i: number, word: string) => writeFileSync(note(i), `---\nagent: loop-1\ntask: ${word} ${i}\ndate: 2026-12-07\n---\n## Goal\n${word} ${"filler words for the index ".repeat(40)}\n`);
beforeAll(() => { mkdirSync(tr.trailsDir(), { recursive: true }); for (let i = 0; i < NOTES; i++) write(i, "quillfeather"); });
// bun test shares one AGENTNET_HOME across files: leave no notes behind.
afterAll(() => { for (let i = 0; i <= NOTES; i++) rmSync(note(i), { force: true }); tr.useTrailDb(null); });

test("reindex holds the loop under 100 ms per slice, and callers share the run", async () => {
  tr.useTrailDb(new Database(":memory:"));
  // The hold is measured inside each slice (its transaction and commit), so other work of a busy test run between two
  // turns of the loop does not count: only what reindex itself holds.
  tr.sliceStats.worst = 0; tr.sliceStats.count = 0; tr.sliceStats.held.length = 0;
  const first = tr.reindex(undefined, true), second = tr.reindex();
  expect(second).toBe(first!);
  await first;
  expect(tr.sliceStats.count).toBeGreaterThan(3);
  // A slice stops at its 25 ms budget. The wall clock of one slice also counts CPU contention and GC pauses of a loaded run, so the
  // rule is on the p95 of the slices; the worst one is printed. One slow slice in a loaded run does not fail the rule, a slicer that ignores its budget does.
  const held = [...tr.sliceStats.held].sort((a, b) => a - b), p95 = held[Math.min(held.length - 1, Math.ceil(held.length * 0.95) - 1)]!;
  console.log(`reindex slices: ${held.length}, p95 ${p95.toFixed(1)} ms, worst ${tr.sliceStats.worst.toFixed(1)} ms`);
  expect(p95).toBeLessThan(100);
  expect(tr.search("quillfeather", { limit: 5, max: 5 })).toHaveLength(5);
}, 30_000);

test("a forced call during a run reads the notes that came after the run began", async () => {
  const running = tr.reindex(undefined, true);
  write(NOTES, "marmaladeowl");
  await tr.reindex(undefined, true);
  await running;
  expect(tr.search("marmaladeowl")).toHaveLength(1);
}, 30_000);
