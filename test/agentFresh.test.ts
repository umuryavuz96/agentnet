// G1000 J3: fresh restart. The agent writes its own handoff; the watcher waits for it; the server rotates current/ and starts a new session.
import { afterAll, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-fr-"));
const h = await import("../src/net/agentHome"), f = await import("../src/net/agentFresh");
const was = process.env.AGENTNET_HOMES, ID = { GIT_AUTHOR_NAME: "a", GIT_AUTHOR_EMAIL: "a@b", GIT_COMMITTER_NAME: "a", GIT_COMMITTER_EMAIL: "a@b" };
const git = (cwd: string, ...a: string[]) => { const r = Bun.spawnSync(["git", ...a], { cwd, env: { ...process.env, ...ID }, stderr: "pipe" }); return { ok: r.success, out: r.stdout.toString().trim() }; };
let t = "", repo = "", clock = 0, asked: string[] = [], starts: { prompt: string; cwd: string }[] = [];
type D = import("../src/net/agentFresh").FreshDeps;
const deps = (o: Partial<D> = {}): D => ({
  now: () => clock, sleep: async (ms) => { clock += ms; }, waitMs: 90_000, stableMs: 3_000, pollMs: 500,
  agent: () => ({ project: repo, turn: false, awake: true, unsaved: [] }),
  ask: (_n, text) => { asked.push(text); return true; }, stop: async () => true,
  start: async (_n, s) => { starts.push(s); return { state: "done" as const }; },
  auto: () => "# auto\nthe job\n", rotate: h.rotate, placed: () => {},
  ...o,
});
const cur = (n: string) => h.agentHome(n);
beforeEach(async () => {
  t = realpathSync(mkdtempSync(join(tmpdir(), "an-fr-m-"))); process.env.AGENTNET_HOMES = join(t, "homes"); clock = Date.parse("2026-12-13T14:22:00"); asked = []; starts = []; f._reset();
  repo = join(t, "owner", "app"); mkdirSync(repo, { recursive: true }); git(repo, "init", "-q", "-b", "main"); writeFileSync(join(repo, "a"), "a"); git(repo, "add", "-A"); git(repo, "commit", "-qm", "one");
  await h.makePlace("web-dev-9", repo); await h.makePlace("web-dev-8", repo);
});
afterAll(() => { if (was === undefined) delete process.env.AGENTNET_HOMES; else process.env.AGENTNET_HOMES = was; });
const write = (name: string, text: string) => writeFileSync(join(cur(name), "handoff.md"), text);
/** The agent writes its file `after` ms after the ask. */
const writer = (name: string, after: number, text = "# mine\nopen: x\n"): Partial<D> => { let at = -1; return { ask: (_n, x) => { asked.push(x); at = clock + after; return true; }, sleep: async (ms) => { clock += ms; if (at >= 0 && clock >= at && !existsSync(join(cur(name), "handoff.md"))) write(name, text); } }; };

test("the ask is sent; the watcher fires only after the file is stable", async () => {
  const r = f.runFresh("web-dev-9", "t", deps(writer("web-dev-9", 4_000)));
  if (!r.ok) throw new Error(r.detail);
  const s = await r.done; expect(s.state).toBe("done"); expect(s.wrote).toBe("agent"); expect(asked[0]).toContain(join(cur("web-dev-9"), "handoff.md"));
  expect(clock - Date.parse("2026-12-13T14:22:00")).toBeLessThan(90_000); expect(clock - Date.parse("2026-12-13T14:22:00")).toBeGreaterThanOrEqual(4_000 + 3_000);
});
test("a handoff.md that predates the ask does not fire; it is moved aside", async () => {
  write("web-dev-9", "# old\n");
  const r = f.runFresh("web-dev-9", "t", deps()); if (!r.ok) throw new Error(r.detail);
  const s = await r.done; expect(s.wrote).toBe("agentnet"); expect(clock - Date.parse("2026-12-13T14:22:00")).toBeGreaterThanOrEqual(90_000);
  const old = readdirSync(join(h.agentRoot("web-dev-9"))).filter((n) => /^\d{4}-/.test(n)); expect(old.length).toBe(1);
  expect(readFileSync(join(h.agentRoot("web-dev-9"), old[0]!, "handoff.old.md"), "utf8")).toBe("# old\n");
});
test("90 s with no file writes handoff.auto.md and not handoff.md; the new session reads it", async () => {
  const r = f.runFresh("web-dev-9", "t", deps()); if (!r.ok) throw new Error(r.detail);
  const s = await r.done, old = readdirSync(h.agentRoot("web-dev-9")).find((n) => /^\d{4}-/.test(n))!;
  expect(s.wrote).toBe("agentnet"); expect(existsSync(join(h.agentRoot("web-dev-9"), old, "handoff.auto.md"))).toBe(true); expect(existsSync(join(h.agentRoot("web-dev-9"), old, "handoff.md"))).toBe(false);
  expect(readFileSync(join(cur("web-dev-9"), "handoff-in.md"), "utf8")).toBe("# auto\nthe job\n");
});
test("writeAuto refuses when handoff.md exists", () => {
  write("web-dev-9", "# mine\n"); expect(f.writeAuto(cur("web-dev-9"), "auto")).toBe(false); expect(existsSync(join(cur("web-dev-9"), "handoff.auto.md"))).toBe(false);
  require("node:fs").rmSync(join(cur("web-dev-9"), "handoff.md")); expect(f.writeAuto(cur("web-dev-9"), "auto")).toBe(true);
});
test("success: the old folder is its stamp, the new current has handoff-in.md equal to the handoff, the prompt names it", async () => {
  const before = JSON.parse(readFileSync(join(cur("web-dev-9"), ".session.json"), "utf8")).startedAt as string, old = cur("web-dev-9");
  const r = f.runFresh("web-dev-9", "t", deps(writer("web-dev-9", 1_000, "# mine\nopen: y\n"))); if (!r.ok) throw new Error(r.detail);
  const s = await r.done; expect(s.state).toBe("done");
  const names = readdirSync(h.agentRoot("web-dev-9")).sort(); expect(names).toContain("current"); expect(names.filter((n) => /^\d{4}-\d\d-\d\d-\d{4}$/.test(n)).length).toBe(1);
  expect(readFileSync(join(cur("web-dev-9"), "handoff-in.md"), "utf8")).toBe("# mine\nopen: y\n"); expect(existsSync(join(cur("web-dev-9"), "handoff.md"))).toBe(false);
  expect(starts.length).toBe(1); expect(starts[0]!.prompt).toContain(join(cur("web-dev-9"), "handoff-in.md")); expect(starts[0]!.cwd).toBe(join(cur("web-dev-9"), "repo"));
  expect(JSON.parse(readFileSync(join(cur("web-dev-9"), ".session.json"), "utf8")).startedAt).not.toBe(before); expect(old).toBe(cur("web-dev-9"));
  expect(f.freshState("web-dev-9").state).toBe("done");
});
test("stop failure: nothing is renamed, the watcher is closed, the state is failed", async () => {
  let closed = 0; const w = (d: string) => ({ sleep: async (ms: number) => { clock += ms; }, close: () => { closed++; void d; } });
  const r = f.runFresh("web-dev-9", "t", deps({ ...writer("web-dev-9", 500), stop: async () => false, watch: w })); if (!r.ok) throw new Error(r.detail);
  const s = await r.done; expect(s.state).toBe("failed"); expect(closed).toBe(1); expect(readdirSync(h.agentRoot("web-dev-9"))).toEqual(["current"]); expect(starts).toEqual([]);
  expect(r.ok && f.runFresh("web-dev-9", "t", deps()).ok).toBe(true); // failed is not busy
});
test("a place that fails after the rename is rolled back", async () => {
  const before = readdirSync(cur("web-dev-9")).sort();
  const r = f.runFresh("web-dev-9", "t", deps({ ...writer("web-dev-9", 500), rotate: (n, p, o) => h.rotate(n, p, { ...o, place: async () => { throw new h.DefError("no place"); } }) })); if (!r.ok) throw new Error(r.detail);
  const s = await r.done; expect(s.state).toBe("failed"); expect(s.detail).toContain("no place");
  expect(readdirSync(h.agentRoot("web-dev-9"))).toEqual(["current"]); expect(readdirSync(cur("web-dev-9")).sort()).toEqual([...before, "handoff.md"].sort()); expect(git(join(cur("web-dev-9"), "repo"), "status", "--short").ok).toBe(true);
});
test("a second fresh restart during the run is fresh-busy", async () => {
  const a = f.runFresh("web-dev-9", "t", deps(writer("web-dev-9", 500))); if (!a.ok) throw new Error(a.detail);
  const b = f.runFresh("web-dev-9", "t", deps()); expect(b.ok).toBe(false); expect(!b.ok && b.code).toBe("fresh-busy"); await a.done;
});
test("the watcher is per agent: a file in another agent's current fires nothing", async () => {
  const other: Partial<D> = { ask: (_n, x) => { asked.push(x); write("web-dev-8", "# other\n"); return true; } };
  const r = f.runFresh("web-dev-9", "t", deps(other)); if (!r.ok) throw new Error(r.detail);
  const s = await r.done; expect(s.wrote).toBe("agentnet"); expect(clock - Date.parse("2026-12-13T14:22:00")).toBeGreaterThanOrEqual(90_000); expect(existsSync(join(cur("web-dev-8"), "handoff.md"))).toBe(true);
});
test("refusals: a turn without force, unsaved work without force; asleep goes straight to the auto handoff", async () => {
  const w = f.runFresh("web-dev-9", "t", deps({ agent: () => ({ project: repo, turn: true, awake: true, unsaved: [] }) })); expect(!w.ok && w.code).toBe("working");
  const u = f.runFresh("web-dev-9", "t", deps({ agent: () => ({ project: repo, turn: false, awake: true, unsaved: ["uncommitted changes"] }) })); expect(!u.ok && u.code).toBe("unsaved");
  const z = f.runFresh("web-dev-9", "t", deps({ agent: () => ({ project: repo, turn: false, awake: false, unsaved: [] }) })); if (!z.ok) throw new Error(z.detail);
  const s = await z.done; expect(s.state).toBe("done"); expect(asked).toEqual([]); expect(s.wrote).toBe("agentnet");
});
test("rotate: a dated name from startedAt, a collision gets -2, and the worktree works after", async () => {
  const sf = join(cur("web-dev-9"), ".session.json"), j = JSON.parse(readFileSync(sf, "utf8")); writeFileSync(sf, JSON.stringify({ ...j, startedAt: new Date("2026-12-12T09:05:00").toISOString() }));
  const a = await h.rotate("web-dev-9", repo, { now: clock }); expect(a.old.endsWith("2026-12-12-0905")).toBe(true);
  expect(git(join(a.old, "repo"), "status", "--short").ok).toBe(true); expect(git(repo, "worktree", "list", "--porcelain").out).toContain(join(a.old, "repo")); expect(git(repo, "worktree", "list", "--porcelain").out).toContain(join(cur("web-dev-9"), "repo"));
  writeFileSync(sf, JSON.stringify({ ...j, startedAt: new Date("2026-12-12T09:05:30").toISOString() }));
  const b = await h.rotate("web-dev-9", repo, { now: clock }); expect(b.old.endsWith("2026-12-12-0905-2")).toBe(true); expect(h.sessionsOf("web-dev-9")).toEqual(["2026-12-12-0905", "2026-12-12-0905-2"]);
});
