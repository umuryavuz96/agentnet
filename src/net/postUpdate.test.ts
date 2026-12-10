import { beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ROOT } from "../core/config";
import { registerSouls, wsDir } from "./workspace";
import { locationBrainsDir } from "./locations";
import { baseDir } from "./agent-config";
import { dismissPostUpdate, moveDirectorHome, postUpdateNotice, postUpdatePlan, runPostUpdate } from "./postUpdate";

const marker = () => join(ROOT, "data", "post-update-workspace-brains.json");
const inHome = (cwd: string | null) => ({ director: () => (cwd ? { pid: 4242, cwd } : null) });
let repo: string;
const soul = (name: string, text = `You are ${name}.`) => {
  mkdirSync(join(repo, ".claude/agents"), { recursive: true });
  writeFileSync(join(repo, ".claude/agents", `${name}.md`), `---\nname: ${name}\ndescription: ${name} agent\n---\n${text}\n`);
  registerSouls([{ repo, name, source: "agent-def", defFile: join(repo, ".claude/agents", `${name}.md`) }], { runId: "run1" });
};
beforeEach(() => {
  rmSync(wsDir(), { recursive: true, force: true }); rmSync(join(ROOT, "claude"), { recursive: true, force: true }); rmSync(join(ROOT, "data"), { recursive: true, force: true });
  repo = join(mkdtempSync(join(tmpdir(), "an-pu-")), "shop"); mkdirSync(repo, { recursive: true });
});

test("old workspace souls become brains of the location they came from; the soul stays; a brain that exists stays", () => {
  soul("api-agent", "You build the API."); soul("ui-agent");
  mkdirSync(locationBrainsDir(repo), { recursive: true }); writeFileSync(join(locationBrainsDir(repo), "ui-agent.md"), "MINE");
  const r = runPostUpdate({ deps: inHome(null) });
  expect(r.ran).toBe(true); expect(r.changes).toEqual([`Workspace soul api-agent is now the brain api-agent of ${repo}.`]);
  const t = readFileSync(join(locationBrainsDir(repo), "api-agent.md"), "utf8");
  expect(t).toStartWith("---\nname: api-agent\n"); expect(t).toContain("version: 1"); expect(t).toContain("You build the API."); expect(t).toContain("workspace soul ws/api-agent");
  expect(readFileSync(join(locationBrainsDir(repo), "ui-agent.md"), "utf8")).toBe("MINE");
  expect(existsSync(join(wsDir(), "souls", "api-agent.md"))).toBe(true); expect(existsSync(join(wsDir(), "catalog.json"))).toBe(true);
});

test("claude/base/.complete is renamed, the base folder and its files stay", () => {
  mkdirSync(baseDir(), { recursive: true }); writeFileSync(join(baseDir(), ".complete"), "{}"); writeFileSync(join(baseDir(), "settings.json"), "{}");
  const r = runPostUpdate({ deps: inHome(null) });
  expect(r.changes).toEqual(["Agents use your own ~/.claude again. The copy in claude/base is kept on disk."]);
  expect(existsSync(join(baseDir(), ".complete"))).toBe(false); expect(existsSync(join(baseDir(), ".complete.off"))).toBe(true);
  expect(readFileSync(join(baseDir(), "settings.json"), "utf8")).toBe("{}");
});

test("a director outside its own folder is not stopped: one notice with the folder and a button", () => {
  const out = join(tmpdir(), "elsewhere");
  const r = runPostUpdate({ deps: inHome(out) });
  expect(r.changes).toEqual([]); expect(r.directorDir).toBe(out);
  const n = postUpdateNotice(inHome(out))!;
  expect(n.director).toEqual({ dir: out, text: `The director still runs in ${out}. Stop and start it to move it to its own folder.`, button: "Stop and start director" });
  expect(postUpdateNotice(inHome(join(ROOT, "director")))).toBeNull(); // it moved: the notice goes by itself
  expect(postUpdateNotice(inHome(null))).toBeNull();
});

test("nothing to change: no notice, but the step is marked done", () => {
  const r = runPostUpdate({ deps: inHome(join(ROOT, "director")) });
  expect(r).toMatchObject({ ran: true, changes: [], directorDir: null });
  expect(existsSync(marker())).toBe(true); expect(postUpdateNotice(inHome(null))).toBeNull();
});

test("a second start does nothing, even with new souls and a new base", () => {
  runPostUpdate({ deps: inHome(null) });
  soul("late"); mkdirSync(baseDir(), { recursive: true }); writeFileSync(join(baseDir(), ".complete"), "{}");
  const r = runPostUpdate({ deps: inHome(join(tmpdir(), "x")) });
  expect(r).toEqual({ ran: false, changes: [], directorDir: null });
  expect(existsSync(join(locationBrainsDir(repo), "late.md"))).toBe(false); expect(existsSync(join(baseDir(), ".complete"))).toBe(true);
});

test("the plan lists the changes and writes nothing", () => {
  soul("api-agent"); mkdirSync(baseDir(), { recursive: true }); writeFileSync(join(baseDir(), ".complete"), "{}");
  const p = postUpdatePlan(inHome(join(tmpdir(), "x")));
  expect(p.changes.length).toBe(2); expect(p.directorDir).toBe(join(tmpdir(), "x"));
  expect(existsSync(marker())).toBe(false); expect(existsSync(join(locationBrainsDir(repo), "api-agent.md"))).toBe(false); expect(existsSync(join(baseDir(), ".complete"))).toBe(true);
});

test("the summary shows until dismissed", () => {
  soul("api-agent"); runPostUpdate({ deps: inHome(null) });
  expect(postUpdateNotice(inHome(null))!.changes.length).toBe(1);
  dismissPostUpdate(); expect(postUpdateNotice(inHome(null))).toBeNull();
});

test("the button restarts the director fresh into its own folder, handoff first", () => {
  const got: { by?: string; cwd?: string | null } = {};
  const r = moveDirectorHome(((by: string, deps: { cwd?: (p: number) => string | null }) => { got.by = by; got.cwd = deps.cwd?.(1) ?? null; return { ok: true, session: "s", handoff: "h", done: Promise.resolve({}) }; }) as never);
  expect(r.ok).toBe(true); expect(got).toEqual({ by: "post-update", cwd: join(ROOT, "director") }); expect(existsSync(join(ROOT, "director"))).toBe(true);
});
