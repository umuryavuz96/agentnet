// A service stops only processes of its own home (G769): a second home on a copy of the DB holds the same agent names, and
// must close its rows without touching the real process, session, worktree or scratchpad.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { tagOf } from "../src/net/finish";

const base = mkdtempSync(join(tmpdir(), "an-foreign-"));
const A = join(base, "a"), B1 = join(base, "b1"), B2 = join(base, "b2"), repo = join(base, "repo"), wt = join(base, "wt"), claudeTmp = join(base, "claude"), scratch = join(claudeTmp, "p", "s1");
const NAME = "fh-agent";
let sleeper: ReturnType<typeof Bun.spawn>;

function child(home: string, ...args: string[]): any {
  const env: Record<string, string | undefined> = { ...process.env, NODE_ENV: "test", AGENTNET_HOME: home, AGENTNET_CLAUDE_TMP: claudeTmp };
  for (const k of ["AGENTNET_SWEEP", "AGENTNET_AGENT", "AGENTNET_TOKEN_FILE", "AGENTNET_URL", "AGENTNET_ROOT_SESSION"]) delete env[k];
  const p = Bun.spawnSync([process.execPath, join(import.meta.dir, "helpers", "foreignHomeChild.ts"), ...args], { env, cwd: join(import.meta.dir, "..") });
  if (p.exitCode !== 0) throw new Error(p.stderr.toString() || p.stdout.toString());
  return JSON.parse(p.stdout.toString().trim().split("\n").at(-1)!);
}
const dead = async () => (await Promise.race([sleeper.exited.then(() => true), Bun.sleep(500).then(() => false)]));
const git = (...a: string[]) => { const r = Bun.spawnSync(["git", "-c", "user.email=t@t", "-c", "user.name=t", "-C", repo, ...a]); if (r.exitCode !== 0) throw new Error(r.stderr.toString()); };

beforeAll(() => {
  for (const d of [A, join(B1, "data"), join(B2, "data"), repo, scratch]) mkdirSync(d, { recursive: true });
  git("init", "-q", "-b", "main"); git("commit", "-q", "--allow-empty", "-m", "x"); git("worktree", "add", "-q", wt, "-b", "w");
  sleeper = Bun.spawn(["/bin/sleep", "60"], { env: { AGENTNET_AGENT: NAME, AGENTNET_TOKEN_FILE: join(A, "agents", NAME, "token") } });
  child(A, "setup", String(sleeper.pid), wt, B1, B2);
});
afterAll(() => { sleeper.kill("SIGKILL"); rmSync(base, { recursive: true, force: true }); });

test("a second home on a DB copy closes the row and leaves the process alive", async () => {
  const r = child(B1, "stop", String(sleeper.pid), scratch);
  expect(r.ROOT).toBe(B1);
  expect(await dead()).toBe(false);
  expect(r).toMatchObject({ archived: true, stopped: 0, signals: 0, kills: 0, recorded: 0, removed: 0 });
});

test("a foreign row: no restart, no keys, no reaper or boot sweep kill", () => {
  const r = child(B2, "guards", String(sleeper.pid));
  expect(r).toMatchObject({ move: false, stops: 0, reload: false, restart: false, director: false, forced: 0, keys: 0, reaperKills: 0, swept: 0, kills: 0 });
  expect(r.delayed).toBe(1);
});

test("an own row never reaches a session that another home marked", async () => {
  expect(child(A, "marked", String(sleeper.pid))).toEqual({ signals: 0, kills: 0, swept: 0 });
  expect(await dead()).toBe(false);
});

test("after A's boot, a same-name agent of another home stops nothing of A's older session", async () => {
  const marks = join(base, "marks.json");
  const a = child(A, "boot", String(sleeper.pid), marks, String(sleeper.pid));
  expect(a.marks).toEqual({ [`agentnet-${NAME}`]: a.own, "agentnet-root": a.director });
  expect(child(join(base, "b3"), "samename", String(sleeper.pid), marks)).toMatchObject({ signals: 0, kills: 0 });
  expect(await dead()).toBe(false);
});

test("the boot mark needs the row's pid in the session and never replaces a mark", () => {
  const away = join(base, "marks-away.json"), kept = join(base, "marks-kept.json");
  expect(child(A, "boot", String(sleeper.pid), away, "999999997").marks[`agentnet-${NAME}`]).toBeUndefined();
  writeFileSync(kept, JSON.stringify({ [`agentnet-${NAME}`]: "/other/home/token" }));
  expect(child(A, "boot", String(sleeper.pid), kept, String(sleeper.pid)).marks[`agentnet-${NAME}`]).toBe("/other/home/token");
});

test("a process tag counts only with the row's token file", () => {
  expect(tagOf("A=1 AGENTNET_TOKEN_FILE=/x y/agents/a/token AGENTNET_AGENT=a PATH=/bin").tokenFile).toBe("/x y/agents/a/token");
  expect(tagOf("AGENTNET_AGENT=a\0AGENTNET_TOKEN_FILE=/x/token\0").tokenFile).toBe("/x/token");
  expect(tagOf("AGENTNET_ROOT_TOKEN_FILE=/r AGENTNET_AGENT=a").tokenFile).toBeNull();
});

test("control: the same path in the row's own home stops the process", async () => {
  const r = child(A, "stop", String(sleeper.pid), scratch);
  expect(r.archived).toBe(true);
  expect(r.stopped).toBe(1);
  expect(r.signals).toBeGreaterThan(0);
  expect(r.kills).toBeGreaterThan(0);
  expect(r.recorded).toBe(1);
  expect(r.removed).toBe(1);
  expect(await dead()).toBe(true);
});
