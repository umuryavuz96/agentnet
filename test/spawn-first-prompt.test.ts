// Bug (bench r3): a worker started by the spawn tool (spawn-agent.sh --job --goal --brief, no --boot-prompt) saw no task in its first
// message. The first prompt must carry the job, the goal and the brief text.
import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fakeServer, json } from "./fake";

const REPO = resolve(import.meta.dir, "..");
const servers: { stop(): void }[] = [];
afterAll(() => servers.forEach((s) => s.stop()));
const boot = async (args: string[], briefText?: string, spawned: Record<string, unknown> = {}) => {
  const t = mkdtempSync(join(tmpdir(), "an-first-")), bin = join(t, "bin"); mkdirSync(bin);
  for (const n of ["tmux", "claude"]) { writeFileSync(join(bin, n), "#!/bin/sh\n"); chmodSync(join(bin, n), 0o755); }
  const brief = join(t, "BRIEF-x.md"); if (briefText) writeFileSync(brief, briefText);
  const s = fakeServer({ "POST /api/v1/agentnet/spawn": () => json({ token_file: join(t, "t-4.token"), agent: "t-4#1", state: "starting", ...spawned }, 201) });
  servers.push(s);
  const env = { PATH: `${bin}:${process.env.PATH}`, HOME: t, AGENTNET_HOME: join(t, "data"), ARSENAL_DIR: t, TMPDIR: t, AGENTNET_URL: `${s.url}/api/v1/agentnet` };
  const p = Bun.spawn([join(REPO, "scripts", "spawn-agent.sh"), "t-4", "--project", REPO, "--print-boot", ...args.map((a) => a === "@brief" ? brief : a)], { env, cwd: REPO, stdout: "pipe", stderr: "pipe" });
  return { soul: join(t, "data", "run", "souls", "agentnet-t-4.md"), out: await new Response(p.stdout).text(), err: await new Response(p.stderr).text(), code: await p.exited, brief };
};
describe("first prompt without --boot-prompt", () => {
  test("holds the job, the goal, the brief path and the brief text", async () => {
    const r = await boot(["--job", "JOBWORD1", "--goal", "GOALWORD2 done", "--brief", "@brief"], "# Brief\nDo ZEBRA7TASK now\n## Steps\n1. one\n");
    expect(r.code).toBe(0);
    for (const w of ["JOBWORD1", "GOALWORD2", "ZEBRA7TASK", "BRIEF-x.md"]) expect(r.out).toContain(w);
    expect(r.out).toContain("plan_set");
    expect(r.out).toContain("Before you start, query `agentnet context` (run it as `$AGENTNET_BIN context`)"); // the one line that points at the owner context
  });
  test("job and goal alone, no brief: still in the first prompt", async () => {
    const r = await boot(["--job", "JOBWORD1", "--goal", "GOALWORD2 done"]);
    expect(r.code).toBe(0); expect(r.out).toContain("JOBWORD1"); expect(r.out).toContain("GOALWORD2");
  });
  test("an explicit --boot-prompt is kept as it was", async () => {
    const r = await boot(["--boot-prompt", "PROMPTWORD9", "--job", "JOBWORD1"]);
    expect(r.out).toContain("PROMPTWORD9");
  });
});

describe("the goal context line", () => {
  const first = "run `agentnet context G516` (as `$AGENTNET_BIN context G516`)";
  test("a job with a goal starts with the context command, before the job text and before any code reading", async () => {
    const r = await boot(["--job", "JOBWORD1", "--goal", "GOALWORD2 done"], undefined, { goal_ids: [516] });
    expect(r.code).toBe(0); expect(r.out).toContain(first);
    expect(r.out.indexOf(first)).toBeLessThan(r.out.indexOf("Your job: JOBWORD1"));
    expect(r.out).toContain("tasks and reports.\\nYour first action: " + first); // the second line of the boot prompt, right after the intro (the script shows a newline as backslash n)
    expect(r.out).toContain("before you read any code");
  });
  test("several goals: one command each; an old service that sends no goal_ids still gets the --goal-id command", async () => {
    expect((await boot(["--job", "J"], undefined, { goal_ids: [7, 9] })).out).toMatch(/agentnet context G7`.*agentnet context G9`/s);
    const old = await boot(["--job", "J", "--goal-id", "G12"]);
    expect(old.out).toContain("run `agentnet context G12`");
  });
  test("no goal: no goal line, the general context line stays", async () => {
    const r = await boot(["--job", "JOBWORD1"]);
    expect(r.out).not.toContain("agentnet context G"); expect(r.out).toContain("query `agentnet context`");
  });
});

describe("the manual rule", () => {
  test("the first prompt and the appended instructions file both say read the manual, with a path that exists", async () => {
    const r = await boot(["--job", "JOBWORD1"]);
    const manual = join(REPO, "plugin", "AGENTNET-MANUAL.md");
    expect(existsSync(manual)).toBe(true);
    const soul = readFileSync(r.soul, "utf8");
    for (const text of [r.out, soul]) expect(text).toContain(`read ${manual} whole and follow it`);
    expect(soul).toContain("It overrides your guesses about agentnet tools.");
  });
});
