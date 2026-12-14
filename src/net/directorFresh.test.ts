// Restart the running root fresh: the command it was started with (minus resume), a handoff file, then stop and start.
// Scratch AGENTNET_HOME, in-memory store, tmux is a stub: no real session is ever touched here.
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Tmux } from "./windows";

const { Database } = await import("bun:sqlite");
const { useDatabase } = await import("../core/db");
const store = await import("./store");
useDatabase(new Database(":memory:")); store._reset();
const routes = await import("./routes"); // before the rest: windows.ts and routes.ts import each other, as at service start
const rr = await import("./directorFresh");
const { freshPrompt, autoHandoff, _reset: resetFresh } = await import("./agentFresh");
const cs = await import("../runtime/claudeStart");
const { launchSettings } = await import("../runtime/statusLineSettings");
const qq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
const { createCheck } = await import("./checks");

describe("freshArgv: the same command, minus resume, with the handoff prompt", () => {
  const live = ["/u/.local/bin/claude", "--resume", "11111111-2222-3333", "--plugin-dir", "/p/plugin", "--channels", "plugin:telegram@x", "--model", "fable", "--permission-mode", "bypassPermissions", "--allowed-tools", "mcp__a__b", "--allowed-tools", "mcp__c__d"];
  test("model, flags, channels and plugin dir stay; the prompt goes first so no variadic flag swallows it", () => {
    expect(cs.freshArgv(live, "go")).toEqual(["/u/.local/bin/claude", "go", ...live.slice(3)]);
  });
  test("every way to resume is removed", () => {
    expect(cs.freshArgv(["claude", "-c", "--model", "x"], "go")).toEqual(["claude", "go", "--model", "x"]);
    expect(cs.freshArgv(["claude", "--continue", "-r", "abc", "--resume=def", "--fork-session", "--session-id", "u-1", "--session-id=u-2"], "go")).toEqual(["claude", "go"]);
    expect(cs.freshArgv(["claude", "--resume", "--model", "x"], "go")).toEqual(["claude", "go", "--model", "x"]); // bare --resume keeps the next flag
  });
  test("the prompt of an earlier restart is replaced, not repeated", () => {
    const once = cs.freshArgv(["claude", "--model", "x"], freshPrompt("/h/a"));
    expect(cs.freshArgv(once, freshPrompt("/h/b"))).toEqual(["claude", freshPrompt("/h/b"), "--model", "x"]);
    expect(freshPrompt("/h/b")).toContain("/h/b/handoff-in.md");
  });
  test("the prompt the old process was started with is dropped, whatever it says", () => {
    expect(cs.freshArgv(["claude", "--channels", "plugin:telegram@x", "--model", "opus", "You are the director. Boot now."], "go")).toEqual(["claude", "go", "--channels", "plugin:telegram@x", "--model", "opus"]);
  });
  test("a channel of the development flag stays, with its value", () => {
    expect(cs.freshArgv(["claude", "--dangerously-load-development-channels", "server:stub", "--model", "opus", "old words"], "go")).toEqual(["claude", "go", "--dangerously-load-development-channels", "server:stub", "--model", "opus"]);
  });
  test("run by an interpreter: the prompt goes after the script", () => {
    expect(cs.freshArgv(["/usr/local/bin/node", "/x/cli.js", "-c"], "go")).toEqual(["/usr/local/bin/node", "/x/cli.js", "go"]);
  });
});

describe("readProc and startScript (real processes)", () => {
  test("reads the exact argv and environment of a running process", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rr-")), f = join(dir, "wait.ts");
    writeFileSync(f, "console.log('up'); await Bun.sleep(20000);");
    const p = Bun.spawn([process.execPath, f, "a b", "", "c'd"], { env: { RR_MARK: "x y=z", PATH: process.env.PATH ?? "" }, stdout: "pipe" });
    try {
      await p.stdout.getReader().read();
      const r = rr.readProc(p.pid);
      expect(r?.argv.slice(1)).toEqual([f, "a b", "", "c'd"]);
      expect(r?.env.RR_MARK).toBe("x y=z");
    } finally { p.kill(); }
  });
  test("no such process reads as null", () => { expect(rr.readProc(999_999_99)).toBeNull(); });
  test("the script rebuilds env and argv, deletes itself, and drops the old terminal and session variables", () => {
    const dir = mkdtempSync(join(tmpdir(), "rr-")), f = join(dir, "start.sh");
    const env = { RR_A: "it's $HOME `x`", RR_B: "two\nlines", TMUX: "/old,1,0", TMUX_PANE: "%1", CLAUDECODE: "1", CLAUDE_CODE_ENTRYPOINT: "cli", CLAUDE_CODE_SESSION_ID: "s", CLAUDE_CODE_RELAUNCH_RESUME_HINT_FLAGS: "--resume s", CLAUDE_CONFIG_DIR: "/c", "BAD-NAME": "1", PATH: process.env.PATH ?? "" };
    writeFileSync(f, cs.startScript([process.execPath, "-e", "console.log(JSON.stringify({ env: process.env, argv: process.argv.slice(1) }))", "p q"], env));
    const r = Bun.spawnSync(["/usr/bin/env", "-i", "/bin/sh", f]);
    const out = JSON.parse(new TextDecoder().decode(r.stdout)) as { env: Record<string, string>; argv: string[] };
    expect(out.argv).toContain("p q");
    expect(out.env.RR_A).toBe("it's $HOME `x`");
    expect(out.env.RR_B).toBe("two\nlines");
    expect(out.env.CLAUDE_CONFIG_DIR).toBe("/c");
    for (const k of ["TMUX", "TMUX_PANE", "CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT", "CLAUDE_CODE_SESSION_ID", "CLAUDE_CODE_RELAUNCH_RESUME_HINT_FLAGS", "BAD-NAME"]) expect(out.env[k]).toBeUndefined();
    expect(existsSync(f)).toBe(false);
  });
});

test("fallback handoff names live agents, their steps, open asks, owner checks and goals", () => {
  routes.createAgent({ name: "root", job: "Director", by: "test" });
  const a = routes.createAgent({ name: "builder-one", job: "Builder", boss: "root", goal: "ship the parser", by: "root" });
  routes.startJob(a.id, { by: "root", goal: "ship the parser", steps: ["write the parser", "wire the route"] });
  store.emit({ agent: a.id, type: "AgentConnected", data: { session: "s1", pid: 4242 }, source: "mod" }); store.flush();
  routes.enqueueMessage(routes.ADMIN, routes.byName("builder-one")!, "also handle empty files", "task", null, "handle empty files"); store.flush();
  createCheck({ agent: "builder-one", question: "Does the upload work on the phone?", by: "builder-one" });
  const md = autoHandoff("root", Date.parse("2026-12-01T10:00:00Z"));
  for (const s of ["written by agentnet", "builder-one", "ship the parser", "write the parser", "wire the route", "handle empty files", "Does the upload work on the phone?", "## Owner goals"]) expect(md).toContain(s);
});

let worlds = 0;
/** A fake world: one tmux server with named sessions and pane pids, a root process, a clock that the sleeps advance. */
function world(o: { mark?: string; session?: string; inTmux?: boolean; writes?: string | null; dies?: boolean; silent?: boolean; paneDead?: boolean; gone?: boolean; startCode?: number } = {}) {
  const log: string[] = [], sessions = new Map<string, number>([[o.session ?? "agentnet-root", 500]]);
  let now = 1_000_000 + ++worlds * 10_000_000, alive = true, file = "";
  const tmux: Tmux = { run: (args) => {
    const s = (args[args.indexOf("-t") + 1] ?? "").replace(/^=|:$/g, "");
    if (args[0] === "list-panes") return { code: 0, out: [...sessions].map(([n, p]) => `${n} ${p}`).join("\n") };
    log.push(args[0]!);
    // the @agentnet_token mark of a session: `o.mark` is one that the new session already holds
    if (args[0] === "show-options") return { code: 0, out: w.started && o.mark ? `${o.mark}\n` : "" };
    if (args[0] === "set-option") { w.marks.push(args.slice(2)); return { code: 0, out: "" }; }
    if (args[0] === "kill-session") { sessions.delete(s); if (o.dies !== false) alive = false; return { code: 0, out: "" }; }
    if (args[0] === "new-session") { w.started = args; if (o.startCode) return { code: o.startCode, out: "" }; sessions.set(args[args.indexOf("-s") + 1]!, 900); return { code: 0, out: "" }; }
    if (args[0] === "display-message") return { code: 0, out: o.gone ? " \n" : o.paneDead ? "1 1\n" : "0 \n" };
    if (args[0] === "capture-pane") return { code: 0, out: "agentnet: not joined (no)\n" };
    return { code: 0, out: "" };
  } };
  const deps: Partial<import("./directorFresh").RestartDeps> = {
    tmux, pid: () => 501, ppid: (p) => (p === 501 && o.inTmux !== false ? 500 : null), alive: () => alive,
    proc: () => ({ argv: ["claude", "--resume", "old-session", "--model", "fable"], env: { AGENTNET_AGENT: "root" } }), cwd: () => "/tmp",
    ask: (t) => { file = /Write your handoff now to (\S+)/.exec(t)![1]!; log.push("ask"); return true; },
    sleep: async (ms) => { now += ms; if (o.writes && file && !existsSync(file)) writeFileSync(file, o.writes); }, now: () => now,
    force: () => { log.push("force"); }, launcher: () => null, hello: () => !o.silent, watch: undefined, // no real watcher: the fake clock and its sleeps drive the poll
  };
  const w = { log, sessions, deps, started: null as string[] | null, marks: [] as string[][], clock: () => now };
  return w;
}
afterAll(() => resetFresh());
beforeEach(() => resetFresh());

describe("restartDirector", () => {
  test("asks for the handoff, uses the root's file, stops the session, starts it fresh under the same name", async () => {
    const w = world({ writes: "# mine\njob A open\n" });
    const r = rr.restartDirector("root", w.deps);
    if (!r.ok) throw new Error(r.detail);
    const end = await r.done;
    expect(end).toMatchObject({ state: "done", wrote: "agent" });
    expect(w.log.filter((x) => ["ask", "kill-session", "new-session"].includes(x))).toEqual(["ask", "kill-session", "new-session"]);
    expect(readFileSync(r.handoff, "utf8")).toBe("# mine\njob A open\n");
    const a = w.started!;
    expect(a.slice(0, 4)).toEqual(["new-session", "-d", "-s", "agentnet-root"]);
    expect(a[a.indexOf("-c") + 1]).toBe("/tmp");
    const script = /'([^']+\.sh)'/.exec(a.join(" "))![1]!;
    expect(statSync(script).mode & 0o777).toBe(0o600);
    const text = readFileSync(script, "utf8");
    expect(text).toContain("export AGENTNET_AGENT='root'");
    expect(text).toContain(`exec 'claude' '${freshPrompt(dirname(r.handoff))}' '--model' 'fable'`);
    expect(text).not.toContain("--resume");
    expect(rr.restarting()).toBe(false);
  });
  test("the file is complete early: the watcher acts at once, and no text names a number of seconds", async () => {
    const w = world({ writes: "# mine\n" }), t0 = w.clock(), asked: string[] = [];
    const r = rr.restartDirector("root", { ...w.deps, ask: (t) => { asked.push(t); return w.deps.ask!(t); } });
    if (!r.ok) throw new Error(r.detail);
    expect((await r.done).state).toBe("done");
    expect(w.clock() - t0).toBeLessThan(15_000); // the settle and the hello poll, never a wait for a limit
    expect(asked.join("\n")).not.toMatch(/\b\d+ ?(s|sec|seconds|minutes?)\b/);
  });
  test("no file within the silent limit: agentnet writes handoff.auto.md itself, then restarts", async () => {
    const w = world(), t0 = w.clock();
    const r = rr.restartDirector("root", { ...w.deps, waitMs: 90_000 });
    if (!r.ok) throw new Error(r.detail);
    const end = await r.done;
    expect(end).toMatchObject({ state: "done", wrote: "agentnet" });
    expect(w.clock() - t0).toBeGreaterThanOrEqual(90_000);
    expect(readFileSync(join(dirname(r.handoff), "handoff.auto.md"), "utf8")).toContain("written by agentnet");
  });
  test("one at a time", async () => {
    const w = world();
    const first = rr.restartDirector("root", w.deps);
    expect(rr.restarting()).toBe(true);
    expect(rr.restartDirector("root", w.deps)).toMatchObject({ ok: false, code: "busy" });
    if (first.ok) await first.done;
  });
  test("refusals change nothing: no root, root outside tmux, root inside another agent's session, command unreadable", () => {
    const none = world(); expect(rr.restartDirector("root", { ...none.deps, pid: () => null })).toMatchObject({ ok: false, code: "not-running" });
    const dead = world(); expect(rr.restartDirector("root", { ...dead.deps, alive: () => false })).toMatchObject({ ok: false, code: "not-running" });
    const out = world({ inTmux: false }); expect(rr.restartDirector("root", out.deps)).toMatchObject({ ok: false, code: "not-in-tmux" });
    const other = world({ session: "agentnet-builder-one" }); expect(rr.restartDirector("root", other.deps)).toMatchObject({ ok: false, code: "not-in-tmux" });
    const blind = world(); expect(rr.restartDirector("root", { ...blind.deps, proc: () => null })).toMatchObject({ ok: false, code: "failed" });
    for (const w of [none, dead, out, other, blind]) expect(w.log).toEqual([]);
    expect(rr.restarting()).toBe(false);
  });
  test("a root that will not stop is forced once; if it still lives nothing new is started", async () => {
    const w = world({ writes: "h", dies: false });
    const r = rr.restartDirector("root", w.deps); if (!r.ok) throw new Error(r.detail);
    expect(await r.done).toMatchObject({ state: "failed" });
    expect(w.log).toContain("force");
    expect(w.log).not.toContain("new-session");
  });
  test("another root took over while waiting: nothing is stopped", async () => {
    const w = world(); let n = 0;
    const r = rr.restartDirector("root", { ...w.deps, pid: () => (n++ === 0 ? 501 : 777) }); if (!r.ok) throw new Error(r.detail);
    expect(await r.done).toMatchObject({ state: "failed" });
    expect(w.log).not.toContain("kill-session");
  });
  test("the director's row drops out of the registry while it writes the handoff (pid reads null): the same process still sits in the same session, so the restart goes on", async () => {
    const w = world({ writes: "h" }); let n = 0;
    const r = rr.restartDirector("root", { ...w.deps, pid: () => (n++ === 0 ? 501 : null) }); if (!r.ok) throw new Error(r.detail);
    expect(await r.done).toMatchObject({ state: "done" });
    expect(w.log).toContain("kill-session");
    expect(w.log).toContain("new-session");
  });
  test("tmux refuses the start: failed, and the script with the environment is removed", async () => {
    const w = world({ writes: "h", startCode: 1 });
    const r = rr.restartDirector("root", w.deps); if (!r.ok) throw new Error(r.detail);
    expect(await r.done).toMatchObject({ state: "failed" });
    expect(existsSync(/'([^']+\.sh)'/.exec(w.started!.join(" "))![1]!)).toBe(false);
  });
  test("claude exits at once: failed, with what it printed", async () => {
    const w = world({ writes: "h", paneDead: true });
    const r = rr.restartDirector("root", w.deps); if (!r.ok) throw new Error(r.detail);
    const end = await r.done;
    expect(end.state).toBe("failed");
    expect(end.detail).toContain("not joined");
  });
  // G1016: the log said "restarted fresh" while the new session sat at a question and never said hello
  test("the new session runs but says no hello: failed with what its screen shows, not done", async () => {
    const w = world({ writes: "h", silent: true });
    const r = rr.restartDirector("root", w.deps); if (!r.ok) throw new Error(r.detail);
    const end = await r.done;
    expect(end.state).toBe("failed");
    expect(end.detail).toContain("did not say hello");
    expect(end.detail).toContain("not joined"); // the capture-pane text of the stand-in tmux
  });
  test("it says hello late: done", async () => {
    const w = world({ writes: "h" }); let n = 0;
    const r = rr.restartDirector("root", { ...w.deps, hello: () => ++n > 5 }); if (!r.ok) throw new Error(r.detail);
    expect((await r.done).state).toBe("done");
  });
  // tmux answers a question about a session that is not there with empty fields and exit 0
  test("the new session is gone before the check: failed, not done", async () => {
    const w = world({ writes: "h", gone: true });
    const r = rr.restartDirector("root", w.deps); if (!r.ok) throw new Error(r.detail);
    expect((await r.done).state).toBe("failed");
  });
  test("the dead session watcher got there first: failed, with what it kept", async () => {
    const w = world({ writes: "h", gone: true });
    const { reapDead } = await import("./windows");
    const dead: Tmux = { run: (a) => ({ code: 0, out: a[0] === "display-message" ? "1 3\n" : a[0] === "capture-pane" ? "launcher: no token\n" : "" }) };
    const sleep = async (ms: number) => { await w.deps.sleep!(ms); if (w.started) reapDead("agentnet-root", dead); };
    const r = rr.restartDirector("root", { ...w.deps, tmux: { run: (a) => (a[0] === "capture-pane" ? { code: 1, out: "" } : w.deps.tmux!.run(a)) }, sleep }); if (!r.ok) throw new Error(r.detail);
    expect((await r.done).detail).toContain("no token");
  });
});

describe("restartDirector with a setup of its own (config/director.json def)", () => {
  const given = (w: ReturnType<typeof world>) => readFileSync(/sh '([^']+)'/.exec(w.started!.join(" "))![1]!, "utf8");
  const setup = { dir: "/homes/root/config", args: ["--new=1"], last: ["--old=1"], env: { HOME: "/h", CLAUDE_CONFIG_DIR: "/homes/root/config" }, work: "/homes/root/work", missing: [] };
  test("the new folder, flags and only the named variables; the rest of its command stays", async () => {
    const w = world({ writes: "# h\n" }), proc = () => ({ argv: ["claude", "--old=1", "--model", "fable"], env: { AGENTNET_AGENT: "root", OTHER_KEY: "no" } });
    const r = rr.restartDirector("root", { ...w.deps, proc, setup: () => setup }); if (!r.ok) throw new Error(r.detail); expect((await r.done).state).toBe("done");
    expect(w.started![w.started!.indexOf("-c") + 1]).toBe("/homes/root/work"); const s = given(w);
    expect(s).toContain(`'claude' '--new=1' '${freshPrompt(dirname(r.handoff))}' '--model' 'fable'`); expect(s).toContain("CLAUDE_CONFIG_DIR='/homes/root/config'"); expect(s).not.toContain("OTHER_KEY"); expect(s).not.toContain("--old=1");
  });
  test("a setup that cannot be used stops nothing", async () => {
    const w = world({ writes: "# h\n" }), r = rr.restartDirector("root", { ...w.deps, setup: () => { throw new Error("missing: skill tdd"); } });
    expect(r).toMatchObject({ ok: false, code: "failed", detail: expect.stringContaining("skill tdd") }); expect(w.log).not.toContain("kill-session");
  });
});

describe("restartDirector into a folder the director never ran in (the move to its own folder)", () => {
  test("trusts the new folder in the config dir of the old process, and lets the pane watcher answer for it", async () => {
    const cfg = mkdtempSync(join(tmpdir(), "rr-trust-")), fresh = join(cfg, "never-trusted");
    writeFileSync(join(cfg, ".claude.json"), JSON.stringify({ projects: { "/tmp": { hasTrustDialogAccepted: true } } }));
    const w = world({ writes: "# h\n" });
    const proc = () => ({ argv: ["claude", "--model", "fable"], env: { AGENTNET_AGENT: "root", CLAUDE_CONFIG_DIR: cfg } });
    const r = rr.restartDirector("root", { ...w.deps, proc, cwd: () => fresh });
    if (!r.ok) throw new Error(r.detail);
    await r.done;
    const j = JSON.parse(readFileSync(join(cfg, ".claude.json"), "utf8")) as { projects: Record<string, { hasTrustDialogAccepted?: boolean }> };
    expect(j.projects[fresh]?.hasTrustDialogAccepted).toBe(true);
    expect(j.projects["/tmp"]?.hasTrustDialogAccepted).toBe(true);
    expect(rr.restartState().state).toBe("done");
    expect((await import("./launch")).takeTrustNote(rr.restartState().at)).toContain(fresh); // markLaunch got the folder
  });
});

describe("restartDirector with a launcher configured: the owner's own command starts the director", () => {
  const cmdOf = (w: ReturnType<typeof world>) => w.started![w.started!.indexOf("-c", w.started!.indexOf("sh")) + 1]!;
  test("the launcher runs with the old model and the handoff prompt; nothing is rebuilt from the process", async () => {
    const w = world({ writes: "h" });
    const r = rr.restartDirector("root", { ...w.deps, launcher: () => "/o/my launch" }); if (!r.ok) throw new Error(r.detail);
    expect(await r.done).toMatchObject({ state: "done" });
    expect(cmdOf(w)).toBe(`exec '/o/my launch' '--model' 'fable' '--settings' ${qq(launchSettings())} '${freshPrompt(dirname(r.handoff))}'`);
    expect(w.started!.join(" ")).not.toContain("env -i");
  });
  test("no model on the old command, or the command unreadable: the prompt stands behind --", async () => {
    for (const proc of [() => ({ argv: ["claude"], env: {} }), () => null]) {
      resetFresh(); const w = world({ writes: "h" });
      const r = rr.restartDirector("root", { ...w.deps, launcher: () => "/o/l", proc, cwd: () => null }); if (!r.ok) throw new Error(r.detail);
      await r.done;
      expect(cmdOf(w)).toBe(`exec '/o/l' '--settings' ${qq(launchSettings())} '--' '${freshPrompt(dirname(r.handoff))}'`);
    }
  });
  test("--model=x is carried too", async () => {
    const w = world({ writes: "h" });
    const r = rr.restartDirector("root", { ...w.deps, launcher: () => "/o/l", proc: () => ({ argv: ["claude", "--model=opus"], env: {} }) }); if (!r.ok) throw new Error(r.detail);
    await r.done;
    expect(cmdOf(w)).toContain("'--model' 'opus'");
  });
});

describe("route", () => {
  test("mapped, root only", async () => {
    const { isPanelWrite, toLegacy, V1_PATHS } = await import("./mount");
    expect(toLegacy("/v1/panel/director/restart")).toBe("/api/v1/agent-director/restart");
    expect(V1_PATHS).toContain("/v1/panel/director/restart");
    expect(isPanelWrite("POST", "/api/v1/agent-director/restart")).toBe(true);
  });
  test("POST without a running root is a 422; the start routes are refused while a restart runs", async () => {
    const { Hono } = await import("hono");
    const { directorRoutes } = await import("./director");
    const app = new Hono(); directorRoutes(app as never);
    const w = world();
    let open!: () => void; const gate = new Promise<void>((res) => { open = res; });
    const r = rr.restartDirector("root", { ...w.deps, sleep: async (ms) => { await gate; await w.deps.sleep!(ms); } }); if (!r.ok) throw new Error(r.detail);
    for (const p of ["/agent-director/start", "/agent-director/move", "/agent-director/reset"]) expect((await app.request(p, { method: "POST" })).status).toBe(409);
    expect((await app.request("/agent-director/restart", { method: "POST" })).status).toBe(409);
    const get = await (await app.request("/agent-director")).json() as { restart: { state: string } };
    expect(get.restart.state).toBe("handoff");
    open(); await r.done;
  });
});

describe("@agentnet_token on a (re)started director session", () => {
  const tokenFile = () => (routes.byName("root") as { token_file: string }).token_file;
  const restart = async (o: { mark?: string } = {}) => {
    const w = world({ writes: "h", ...o });
    const r = rr.restartDirector("root", w.deps); if (!r.ok) throw new Error(r.detail);
    expect((await r.done).state).toBe("done");
    return w;
  };
  /** startDirector against a fake tmux that holds `mark` on the new session. */
  const start = async (mark: string, opts: { mode?: "scan"; status?: number } = {}) => {
    const { startDirector } = await import("./director");
    const { rootSession } = await import("./windows");
    const marks: string[][] = [], dir = mkdtempSync(join(tmpdir(), "rr-start-")), was = process.env.CLAUDE_CONFIG_DIR;
    const tmux: Tmux = { run: (a) => { if (a[0] === "set-option") marks.push(a.slice(1)); return { code: 0, out: a[0] === "show-options" ? mark : "" }; } };
    process.env.CLAUDE_CONFIG_DIR = dir;
    try {
      const r = startDirector(dir, () => ({ status: opts.status ?? 0 }), { bun: true, claude: true, tmux: true, python3: true }, () => false, { tmux, root: dir, ...(opts.mode ? { mode: opts.mode } : {}) });
      expect(r.ok).toBe(!opts.status && !opts.mode);
    } finally { if (was === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = was; }
    return marks.map(([t, at, ...rest]) => [t, at === `=${rootSession()}:` ? "root session" : at, ...rest]);
  };
  test("restart: the new session gets the director row's token file", async () => {
    const w = await restart();
    expect(w.marks).toEqual([["=agentnet-root:", "@agentnet_token", tokenFile()]]);
  });
  test("restart: a mark the new session already holds is kept", async () => {
    expect((await restart({ mark: "/other/home/root.token" })).marks).toEqual([]);
  });
  test("start: the director session gets the mark; an existing one is kept", async () => {
    expect(await start("")).toEqual([["-t", "root session", "@agentnet_token", tokenFile()]]);
    expect(await start("/other/home/root.token\n")).toEqual([]);
  });
  test("start: no mark for a failed start or the switched-off scan session", async () => {
    expect(await start("", { mode: "scan" })).toEqual([]);
    expect(await start("", { status: 1 })).toEqual([]);
  });
});
