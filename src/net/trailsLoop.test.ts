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
  // A hold is counted as CPU time between two turns of the loop: a busy machine stretches the wall time, not this.
  let last = process.cpuUsage(), worst = 0, ticks = 0;
  const hold = () => { const c = process.cpuUsage(last); last = process.cpuUsage(); worst = Math.max(worst, (c.user + c.system) / 1000); };
  const t = setInterval(() => { hold(); ticks++; }, 1);
  const first = tr.reindex(undefined, true), second = tr.reindex();
  expect(second).toBe(first!);
  await first;
  hold();
  clearInterval(t);
  expect(ticks).toBeGreaterThan(3);
  expect(worst).toBeLessThan(100);
  expect(tr.search("quillfeather", { limit: 5, max: 5 })).toHaveLength(5);
}, 30_000);

test("a forced call during a run reads the notes that came after the run began", async () => {
  const running = tr.reindex(undefined, true);
  write(NOTES, "marmaladeowl");
  await tr.reindex(undefined, true);
  await running;
  expect(tr.search("marmaladeowl")).toHaveLength(1);
}, 30_000);
