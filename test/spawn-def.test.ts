// AGENT-1083: one start path. The real launcher talks to the real routes, and each start script (spawn, restart, wake) runs with a
// stand-in claude that writes down its words and its whole environment.
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { agentHome } from "../src/net/agentHome";
import type { Tmux } from "../src/net/windows";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "an-def-"));
const { Database } = await import("bun:sqlite");
const { Hono } = await import("hono");
const { db, useDatabase } = await import("../src/core/db");
const { tracing } = await import("../src/core/http");
type Env = import("../src/core/http").Env;
const { ROOT } = await import("../src/core/config");
const store = await import("../src/net/store");
useDatabase(new Database(":memory:")); store._reset();
const rt = await import("../src/net/routes");
const cfg = await import("../src/net/agent-config");
const sleep = await import("../src/net/sleep");
const { startSession, realDeps } = await import("../src/net/agentRestart");
const hold = await import("../src/net/restartHold");

const REPO = resolve(import.meta.dir, ".."), KEEP = ["AGENTNET_CLAUDE_HOME", "AGENTNET_BRAINS_DIR", "AGENTNET_AGENTS_DIR", "AGENTNET_HOMES", "AGENTNET_OWNER_ASKS"], keep = Object.fromEntries(KEEP.map((k) => [k, process.env[k]]));
const app = new Hono<Env>(); app.use("*", tracing); const api = new Hono<Env>(); rt.agentnetRoutes(api); app.route("/api/v1", api);
const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: (r) => app.fetch(r) });
const put = (f: string, x: unknown, mode?: number) => { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, typeof x === "string" ? x : JSON.stringify(x)); if (mode) chmodSync(f, mode); return f; };
const json = (f: string) => JSON.parse(readFileSync(f, "utf8"));
const row = (n: string) => db().query("SELECT * FROM agents WHERE name = ? ORDER BY gen DESC").get(n) as Record<string, any> | null;
const mail = () => (db().query("SELECT body FROM messages").all() as { body: string }[]).map((m) => m.body).join("\n");
let t = "", homes = "", project = "", state = "", envFile = "", rootToken = "";
const git = (cwd: string, ...a: string[]) => Bun.spawnSync(["git", "-c", "user.name=a", "-c", "user.email=a@b", ...a], { cwd }).stdout.toString().trim();
const repoAt = (name: string) => cfg.realPath(join(agentHome(name), "repo")); // a spawned agent is temporary: agents/temp/<type>/<name>/current
const lib = (...f: string[]) => join(t, "agents", "library", ...f);
/** The setup of a type, its fields written as YAML. */
const def = (name: string, fields = "") => put(join(t, "agents", "types", name, "setup.json"), Bun.YAML.parse(fields) ?? {});
const base = (more: object = {}) => put(join(t, "agents", "base", "setup.json"), { hooks: { PreToolUse: [{ hooks: [{ type: "command", command: "$LIBRARY/hooks/guard.py" }] }] }, default: false, ...more }); // the shipped base is the default: these tests start from the owner who turned it off
const brain = (name: string) => put(join(t, "brains", `${name}.md`), `---\nname: ${name}\nversion: 1\ndescription: x\nskills: []\n---\nYou are ${name}.\n`);
beforeEach(() => {
  useDatabase(new Database(":memory:")); store._reset(); hold._reset(); sleep._reset();
  t = mkdtempSync(join(tmpdir(), "an-def-m-")); project = join(t, "app"); state = join(t, "state"); const shared = join(t, ".claude");
  process.env.AGENTNET_CLAUDE_HOME = shared; process.env.AGENTNET_BRAINS_DIR = join(t, "brains"); process.env.AGENTNET_AGENTS_DIR = join(t, "agents"); process.env.AGENTNET_HOMES = homes = join(mkdtempSync(join(tmpdir(), "an-homes-")), "agents"); // not beside the .claude of the owner
  rmSync(join(ROOT, "agents"), { recursive: true, force: true }); rmSync(cfg.chromeSeat(), { recursive: true, force: true });
  put(join(ROOT, "accounts", "main", "oauth-token"), "made-up-token\n");
  for (const s of ["tdd", "brand"]) put(lib("skills", s, "SKILL.md"), s);
  put(lib("servers.json"), { house: { command: "h" }, shop: { command: "s" }, stub: { command: "p" } }); put(lib("hooks", "guard.py"), "x"); put(join(t, "agents", "base", "rules.md"), "rules"); base();
  put(join(shared, "settings.json"), {}); put(join(t, ".claude.json"), { mcpServers: { owner: { command: "o" } }, projects: {} });
  put(join(project, "readme"), "r"); git(project, "init", "-q", "-b", "main"); git(project, "add", "-A"); git(project, "commit", "-qm", "one");
  put(join(state, ".env"), "STUB_BOT_TOKEN=t1\n");
  envFile = put(join(t, "vars.env"), "export SHOP_KEY='a \"b\" c'\nNOT_NAMED=leak\nPATH=/leak\nSTUB_STATE_DIR=/leak\n");
  put(join(t, "bin", "claude"), `#!/bin/bash\n{ printf '%s\\0' "$@"; } > "${t}/argv"\nenv -0 > "${t}/env"\npwd -P > "${t}/cwd"\n`, 0o755); put(join(t, "bin", "tmux"), "#!/bin/sh\n", 0o755); mkdirSync(join(t, "tmp"));
  rootToken = put(join(t, "root.token"), rt.createAgent({ name: "root", job: "Director", by: "t", standing: true }).token);
});
afterAll(() => { server.stop(true); rmSync(join(ROOT, "accounts"), { recursive: true, force: true }); for (const k of KEEP) if (keep[k] === undefined) delete process.env[k]; else process.env[k] = keep[k]; });

const callerEnv = () => ({ PATH: `${join(t, "bin")}:${process.env.PATH}`, HOME: t, TMPDIR: join(t, "tmp"), TERM: "xterm", AGENTNET_HOME: ROOT, AGENTNET_URL: `http://127.0.0.1:${server.port}/api/v1/agentnet`, AGENTNET_ROOT_TOKEN_FILE: rootToken, FROM_CALLER: "leak", STUB_BOT_TOKEN: "root-bot" });
async function spawn(name: string, ...args: string[]) {
  const p = Bun.spawn([join(REPO, "scripts", "spawn-agent.sh"), name, "--project", project, "--model", "opus", "--goal", "the thing is built", ...args], { env: callerEnv(), stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return { out, err, code };
}
/** What claude gets from a start script that runs in an environment full of other things. */
function started(script: string, start = ["/bin/bash"]) {
  const f = put(join(t, "start"), script.replace(/^exec "\$\{SHELL.*$/m, "")); for (const n of ["argv", "env"]) rmSync(join(t, n), { force: true });
  const r = Bun.spawnSync([...start, f], { env: callerEnv() }); if (!existsSync(join(t, "argv"))) throw new Error(`claude was not started: ${r.stderr}\n${script}`);
  const argv = readFileSync(join(t, "argv"), "utf8").split("\0").slice(0, -1), env = Object.fromEntries(readFileSync(join(t, "env"), "utf8").split("\0").filter(Boolean).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
  return { argv, env, cwd: readFileSync(join(t, "cwd"), "utf8").trim(), after: (x: string) => argv[argv.indexOf(x) + 1]! };
}
const boot = async (name: string, ...args: string[]) => { const r = await spawn(name, "--print-boot", ...args); if (r.code) throw new Error(r.err); return { ...started(r.out), script: r.out }; };
/** Start it again as a restart and a wake do (startSession), without a terminal. */
async function again(name: string, launch: { argv: string[]; env: Record<string, string>; cwd: string }) {
  let script = "", cwd = ""; const id = row(name)!.id as string;
  const tmux: Tmux = { run: (a) => { if (a[0] === "new-session") cwd = a[a.indexOf("-c") + 1]!; if (a[0] === "new-session") script = readFileSync(/sh '([^']+)'$/.exec(a.find((x) => x.startsWith("exec env -i"))!)![1]!, "utf8"); return { code: 0, out: "0 \n" }; } };
  hold.holdAgent(id, 0);
  const r = await startSession({ id, name, session: `agentnet-${name}`, tokenFile: row(name)!.token_file, conversation: "sid-1", model: null, launch: { argv: ["claude", ...launch.argv], env: launch.env, cwd: launch.cwd }, by: "test" }, { ...realDeps, tmux, sleep: async () => hold.releaseHold(id) });
  return { ...r, cwd, run: () => started(script.replace(/^exec 'claude'/m, `exec '${join(t, "bin", "claude")}'`), CLEAN), script };
}
/** Its own folder, one launch for all, and nothing of the caller or of the env file that the definition did not name. */
function isolated(s: ReturnType<typeof started>, dir: string, vars: string[]) {
  expect(s.env.CLAUDE_CONFIG_DIR).toBe(dir); expect(s.argv.filter((a) => a === "--append-system-prompt-file")).toHaveLength(1);
  for (const f of ["--add-dir", "--no-chrome", "--disallowed-tools"]) expect(s.argv.some((x) => x.startsWith(f))).toBe(false); // nothing else is ignored: as any Claude session
  // AGENT-1262 12.1: only the setup shows. The work folder's .mcp.json and .claude/skills are shut (live proof: CLAUDE-LIVE.md).
  expect(s.argv).toContain("--strict-mcp-config"); expect(s.argv[s.argv.indexOf("--mcp-config") + 1]).toEndWith("/records/mcp.json"); expect(s.argv.slice(s.argv.indexOf("--setting-sources"), s.argv.indexOf("--setting-sources") + 2)).toEqual(["--setting-sources", "user"]);
  const ok = /^(AGENTNET_(HOME|BIN|MOD|AGENT|JOB|BOSS|URL|TOKEN_FILE)|CLAUDE_CONFIG_DIR|CLAUDE_CODE_AUTO_COMPACT_WINDOW|HOME|USER|LOGNAME|SHELL|TERM|TMPDIR|LANG|PATH|SSH_AUTH_SOCK|PWD|OLDPWD|SHLVL|_|__CF.*)$/;
  expect(Object.keys(s.env).filter((k) => !ok.test(k)).sort()).toEqual([...vars].sort());
  expect(Object.values(s.env).join("\n")).not.toContain("leak");
}
const CLEAN = ["/usr/bin/env", "-i", "TERM=xterm", "/bin/sh"]; // as startSession runs it
const TOKEN = "CLAUDE_CODE_OAUTH_TOKEN";

describe("spawn --def", () => {
  test("a job agent starts with the four parts, the token from its file and only the variables it names", async () => {
    brain("builder"); const s = await boot("builder-1", "--def", def("builder", "skills: [tdd]\nservers: [house]\nkeys: [SHOP_KEY]\n"), "--env-file", envFile), d = cfg.ownConfigDir("builder-1");
    isolated(s, d, [TOKEN, "SHOP_KEY"]); expect(s.env[TOKEN]).toBe("made-up-token"); expect(s.env.SHOP_KEY).toBe('a "b" c'); expect(s.env.AGENTNET_AGENT).toBe("builder-1");
    expect(s.script).not.toContain("made-up-token"); expect(s.cwd).toBe(repoAt("builder-1")); expect(git(s.cwd, "rev-parse", "HEAD")).toBe(git(project, "rev-parse", "HEAD")); expect(s.after("--plugin-dir")).toEndWith("/plugin/claude"); expect(s.argv.at(-1)).toStartWith("[agentnet:boot] You are builder-1"); expect(s.argv.at(-1)).toContain(`a git worktree of ${cfg.realPath(project)} on your own branch agent/builder-1.`);
    const text = readFileSync(s.after("--append-system-prompt-file"), "utf8");
    expect(text).toStartWith("# Brain: builder v1"); expect(text).toContain("\nYou are builder.\n"); expect(text).toContain("# House rules (these come AFTER the brain and WIN over it)"); expect(text).toContain("plan_set");
    expect(readdirSync(join(d, "skills"))).toEqual(["tdd"]); expect(Object.keys(json(join(d, ".claude.json")).mcpServers)).toEqual(["house"]);
    expect(json(join(t, ".claude.json")).projects).toEqual({}); // the shared file is not touched
    expect(cfg.configDirOf("builder-1")).toBe(d);
  }, 30_000);
  test("--add-skill and --add-mcp count for this job and are kept for its later starts", async () => {
    await boot("builder-1", "--def", def("builder"), "--add-skill", "brand", "--add-mcp", "shop"); const d = cfg.ownConfigDir("builder-1");
    expect(readdirSync(join(d, "skills"))).toEqual(["brand"]); expect(Object.keys(json(join(d, ".claude.json")).mcpServers)).toEqual(["shop"]);
    expect(JSON.parse(row("builder-1")!.env_def)).toMatchObject({ add_servers: ["shop"], add_skills: ["brand"], dir: d });
  }, 30_000);
  test("a setup with a mistake leaves no agent and no folder behind", async () => {
    for (const [front, why] of [["skills: [ghost]\n", "skill ghost"], ["servers: [ghost]\n", "server ghost"], ["keys: [SHOP_KEY]\n", "key SHOP_KEY"], ["model: no-such-model\n", "model"], ["provider: no-such-kind\n", "provider"]] as const) {
      const r = await spawn("builder-1", "--print-boot", "--def", def("builder", front)); expect(r.code).toBe(1); expect(r.err).toContain(why);
    }
    expect(row("builder-1")).toBeNull(); expect(existsSync(homes)).toBe(false);
  }, 60_000);
  test("no sign-in: the start is refused, the agent says what it needs and does not count as running; with the token the same name starts", async () => {
    brain("builder"); const d = def("builder"), secret = join(ROOT, "accounts", "main", "oauth-token"); rmSync(secret);
    const r = await spawn("b-1", "--def", d, "--print-boot"); expect(r.code).toBe(1); expect(r.err).toContain("sign-in of account main");
    const s = store.get(row("b-1")!.id)!; expect(s.life).toBe("failed"); expect(s.needs?.map((n) => [n.kind, n.what])).toEqual([["claude-sign-in", "main"]]);
    put(secret, "made-up-token\n"); expect((await spawn("b-1", "--def", d, "--print-boot")).code).toBe(0); expect(store.get(row("b-1")!.id)!.life).toBe("starting");
  });
  test("flags that say the same thing in another way are refused", async () => {
    for (const a of [["--lean"], ["--mcp", "shop"], ["--shared", "why"], ["--account", "two"]]) { const r = await spawn("builder-1", "--print-boot", "--def", def("builder"), ...a); expect(r.code).toBe(1); expect(r.err).toContain("--def"); }
    const r = await spawn("builder-1", "--print-boot", "--add-mcp", "shop"); expect(r.code).toBe(1); expect(r.err).toContain("--def"); expect(row("builder-1")).toBeNull();
  }, 60_000);
  test("bypassPermissions in a definition passes the same gate as the flag, and never comes from the folder", async () => {
    const f = def("builder", "permissions: {defaultMode: bypassPermissions, allow: [Read]}\n");
    rt.createAgent({ name: "lead-1", boss: "root", by: "t", lead: true }); const tok = readFileSync(row("lead-1")!.token_file, "utf8").trim();
    const r = await fetch(`http://127.0.0.1:${server.port}/api/v1/agentnet/spawn`, { method: "POST", headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" }, body: JSON.stringify({ name: "builder-2", goal: "the thing is built", project, env: { def: f } }) });
    expect(r.status).toBe(403); expect(row("builder-2")).toBeNull();
    const s = await boot("builder-1", "--def", f); expect(s.after("--permission-mode")).toBe("bypassPermissions"); expect(json(join(cfg.ownConfigDir("builder-1"), "settings.json")).permissions.defaultMode).toBeUndefined();
  }, 30_000);
});

describe("a bot with a definition", () => {
  const bot = (front = "", name = "bot-1") => ["--def", def(name, `servers: [stub]\n${front}`), "--channel", "server:stub", "--channel-state", state, "--env-file", envFile];
  test("it gets its own channel and not one variable that it did not name", async () => {
    const s = await boot("bot-1", ...bot()); isolated(s, cfg.ownConfigDir("bot-1"), [TOKEN, "STUB_STATE_DIR"]);
    expect(s.env.STUB_STATE_DIR).toBe(state); expect(s.after("--dangerously-load-development-channels")).toBe("server:stub");
    expect(readFileSync(s.after("--append-system-prompt-file"), "utf8")).toContain("You have no job, plan or steps");
  }, 30_000);
  test("a channel whose server the definition does not name is refused: the bot would be deaf", async () => {
    const r = await spawn("bot-1", "--print-boot", "--def", def("bot-1"), "--channel", "server:stub", "--channel-state", state); expect(r.code).toBe(1); expect(r.err).toContain("server stub (its channel)"); expect(row("bot-1")).toBeNull();
  }, 30_000);
  test("--channel none: the same four parts, and no shell is left when Claude Code ends", async () => {
    const s = await boot("voice-1", "--def", def("voice", "keys: [SHOP_KEY]\n"), "--env-file", envFile, "--channel", "none");
    isolated(s, cfg.ownConfigDir("voice-1"), [TOKEN, "SHOP_KEY"]); expect(s.script).not.toContain("exec ");
  }, 30_000);
});

describe("every later start builds the folder again", () => {
  test("restart: a thing added by hand is gone, and the start has the same four parts and the same variables", async () => {
    const f = def("builder", "skills: [tdd]\nkeys: [SHOP_KEY]\n"), one = await boot("builder-1", "--def", f, "--env-file", envFile), d = cfg.ownConfigDir("builder-1");
    put(join(d, "skills", "decoy", "SKILL.md"), "x"); put(join(d, ".claude.json"), { mcpServers: { decoy: { command: "x" } } });
    def("builder", "skills: [tdd]\nservers: [house]\nkeys: [SHOP_KEY]\ntools: [Read]\nchrome: false\n"); // the owner edited it: the next start follows
    const r = await again("builder-1", { ...one, env: { ...one.env, HAND_MADE: "leak" } }); expect(r.state).toBe("done"); const two = r.run();
    isolated(two, d, [TOKEN, "SHOP_KEY"]); expect(two.env.SHOP_KEY).toBe('a "b" c'); expect(two.argv).toContain("--tools=Read"); expect(two.argv.slice(-2)).toEqual(["--resume", "sid-1"]); expect(two.after("--plugin-dir")).toBe(one.after("--plugin-dir"));
    expect(readdirSync(join(d, "skills"))).toEqual(["tdd"]); expect(Object.keys(json(join(d, ".claude.json")).mcpServers)).toEqual(["house"]);
    const three = (await again("builder-1", two)).run(); const flags = (a: string[]) => a.filter((x) => !x.startsWith("[agentnet:restart]")).slice(0, -2); expect(flags(three.argv)).toEqual(flags(two.argv)); // the flags of the last build are replaced, not added
  }, 30_000);
  test("a bot too, and it keeps its channel", async () => {
    const one = await boot("bot-1", "--def", def("bot-1", "servers: [stub]\n"), "--channel", "server:stub", "--channel-state", state, "--env-file", envFile);
    const two = (await again("bot-1", one)).run(); isolated(two, cfg.ownConfigDir("bot-1"), [TOKEN, "STUB_STATE_DIR"]); expect(two.env.STUB_STATE_DIR).toBe(state); expect(two.after("--dangerously-load-development-channels")).toBe("server:stub");
  }, 30_000);
  test("wake from the launch record alone, as after a reboot", async () => {
    const r = await spawn("builder-1", "--no-wait", "--def", def("builder", "keys: [SHOP_KEY]\n"), "--env-file", envFile); expect(r.err + r.out).toContain("launched"); const id = row("builder-1")!.id as string, d = cfg.ownConfigDir("builder-1");
    rmSync(d, { recursive: true }); // nothing of the last start is left
    store.emit({ agent: id, type: "AgentConnected", data: { session: "sid-1", pid: 500 }, source: "mod" }); store.emit({ agent: id, type: "AgentSlept", data: {}, source: "service" }); store.flush();
    let script = "";
    sleep.useDeps({ tmux: { run: (a) => { if (a[0] === "new-session") script = readFileSync(/sh '([^']+)'$/.exec(a.find((x) => x.startsWith("exec env -i"))!)![1]!, "utf8"); return { code: 0, out: "0 \n" }; } }, transcript: () => true, sleep: async () => hold.releaseHold(id) });
    expect(sleep.wakeAgent("builder-1")).toBe("agentnet-builder-1"); await sleep.settled();
    isolated(started(script.replace(/^exec 'claude'/m, `exec '${join(t, "bin", "claude")}'`), CLEAN), d, [TOKEN, "SHOP_KEY"]);
  }, 30_000);
  test("a thing that is gone does not stop a running agent: it keeps the last good folder and its boss is told", async () => {
    const one = await boot("builder-1", "--def", def("builder", "skills: [tdd]\n")); rmSync(lib("skills", "tdd"), { recursive: true });
    const r = await again("builder-1", one); expect(r.state).toBe("done"); expect(readdirSync(join(cfg.ownConfigDir("builder-1"), "skills"))).toEqual(["tdd"]); expect(mail()).toContain("skill tdd");
  }, 30_000);
  test("a broken edit does not stop it: the last good folder, and its boss is told", async () => {
    const one = await boot("builder-1", "--def", def("builder", "skills: [tdd]\n")); for (const f of [join(t, "agents", "base", "setup.json"), join(t, "agents", "types", "builder", "setup.json")]) {
      const was = readFileSync(f, "utf8"); put(f, "{ broken"); const r = await again("builder-1", one); expect(r.state).toBe("done"); const two = r.run(); isolated(two, cfg.ownConfigDir("builder-1"), [TOKEN]); expect(mail()).toContain(f); put(f, was); }
  }, 30_000);
  test("when the file of one of its hooks is gone it does not start again: it would run without that hook", async () => {
    const one = await boot("builder-1", "--def", def("builder")); rmSync(lib("hooks", "guard.py"));
    const r = await again("builder-1", one); expect(r).toMatchObject({ state: "failed" }); expect((r as { detail: string }).detail).toContain("guard.py"); expect(r.script).toBe("");
  }, 30_000);
});

describe("one folder for each agent name", () => {
  const tree = () => [".agentnet", ...["config", "repo", "work"].flatMap((x) => (existsSync(join(agentHome("builder-1"), x)) ? [`builder-1/${x}`] : []))].sort();
  test("three restarts: the same folders and the same paths, the work and the sessions stay", async () => {
    let s = await boot("builder-1", "--def", def("builder")); const d = cfg.ownConfigDir("builder-1"), first = tree(); expect(first).toEqual([".agentnet", "builder-1/config", "builder-1/repo"]);
    put(join(s.cwd, "half-done"), "x"); put(join(d, "projects", "p", "s.jsonl"), "{}");
    for (let i = 0; i < 3; i++) { const r = await again("builder-1", s); expect(r.state).toBe("done"); expect(cfg.realPath(r.cwd)).toBe(s.cwd); s = { ...r.run(), cwd: s.cwd, script: "" }; expect(s.env.CLAUDE_CONFIG_DIR).toBe(d); expect(tree()).toEqual(first); }
    expect(existsSync(join(s.cwd, "half-done"))).toBe(true); expect(existsSync(join(d, "projects", "p", "s.jsonl"))).toBe(true);
  }, 30_000);
  test("a new agent of the same name: a fresh worktree, a new session, and the old sessions still there for the readers", async () => {
    const f = def("builder"), one = await boot("builder-1", "--def", f), d = cfg.ownConfigDir("builder-1"); put(join(one.cwd, "old"), "x");
    const slug = one.cwd.replace(/[^a-zA-Z0-9]/g, "-"); put(join(d, "projects", slug, "s1.jsonl"), "{}"); rt.retireAgent(rt.byName("builder-1")!, "despawn", Date.now(), () => {});
    const no = await spawn("builder-1", "--print-boot", "--def", f); expect(no.code).toBe(1); expect(no.err).toContain("uncommitted changes"); git(one.cwd, "add", "-A"); git(one.cwd, "commit", "-qm", "old"); // work that is nowhere else is never thrown away
    const two = await boot("builder-1", "--def", f); expect(two.cwd).toBe(one.cwd); expect(existsSync(join(two.cwd, "old"))).toBe(false); expect(git(two.cwd, "branch", "--show-current")).toBe("agent/builder-1-2"); expect(git(project, "show", "agent/builder-1:old")).toBe("x");
    for (const a of ["--resume", "--continue", "-c"]) expect(two.argv).not.toContain(a); expect(existsSync(join(cfg.allProjectDirs().find((p) => p.startsWith(d))!, slug, "s1.jsonl"))).toBe(true);
  }, 60_000);
  test("a repo cannot switch off the hooks of the base: the launch says so, also at a restart; an agent without a setup starts as before", async () => {
    const one = await boot("builder-1", "--def", def("builder")); expect(JSON.parse(one.after("--settings")).disableAllHooks).toBe(false);
    const r = await again("builder-1", one); expect(JSON.parse(r.run().after("--settings")).disableAllHooks).toBe(false);
    expect(JSON.parse((await boot("old-2", "--shared", "test")).after("--settings"))).not.toHaveProperty("disableAllHooks");
  }, 60_000);
  test("a commit in the worktree is proof at once, and a relative file is looked up there", async () => {
    const s = await boot("builder-1", "--def", def("builder")), post = async (path: string, b: unknown) => await (await fetch(`http://127.0.0.1:${server.port}/api/v1/agentnet${path}`, { method: "POST", keepalive: false, headers: { authorization: `Bearer ${readFileSync(row("builder-1")!.token_file, "utf8").trim()}`, "content-type": "application/json" }, body: JSON.stringify(b) })).json() as any;
    put(join(s.cwd, "a"), "a"); git(s.cwd, "add", "-A"); git(s.cwd, "commit", "-qm", "two"); const sha = git(s.cwd, "rev-parse", "HEAD");
    await post("/plan", { steps: ["one", "two"] }); const step = await post("/steps/done", { evidence: [`commit: ${sha}`, "file: a"] });
    expect(step.evidence).toEqual([expect.objectContaining({ kind: "commit", ok: true }), expect.objectContaining({ kind: "file", ok: true })]); expect(git(project, "branch", "--show-current")).toBe("main"); expect(existsSync(join(project, "a"))).toBe(false);
  }, 30_000);
  test("a project without git: the agent starts in an empty folder of its own", async () => {
    rmSync(join(project, ".git"), { recursive: true }); const s = await boot("builder-1", "--def", def("builder")); expect(s.cwd).toBe(cfg.realPath(join(agentHome("builder-1"), "work"))); expect(readdirSync(s.cwd)).toEqual([]); expect(s.argv.at(-1)).not.toContain("worktree");
  }, 30_000);
});

describe("the type of the agent decides, without a flag, once the owner says so", () => {
  const types = (on: boolean) => { base(on ? { default: true } : {}); def("backend", "skills: [tdd]"); def("backend-lead", "skills: [tdd, brand]"); brain("backend"); brain("writer"); };
  test("on: the setup of its type, and none of the owner's by accident", async () => {
    types(true); const s = await boot("be-1", "--brain", "backend"), d = cfg.ownConfigDir("be-1"); isolated(s, d, [TOKEN]); expect(s.cwd).toBe(repoAt("be-1")); expect(readdirSync(join(d, "skills"))).toEqual(["tdd"]);
    expect(JSON.parse(row("be-1")!.env_def).def).toBe(join(t, "agents", "types", "backend", "setup.json")); expect(readFileSync(s.after("--append-system-prompt-file"), "utf8")).toStartWith("# Brain: backend v1");
    const no = await spawn("w-1", "--print-boot", "--brain", "writer"); expect(no.code).toBe(0); expect(JSON.parse(row("w-1")!.env_def).def).toBe(join(t, "agents", "types", "writer", "setup.json")); // a type with no file is an empty identity (G1087)
    put(join(t, "agents", "base", "setup.json"), "{"); const broken = await spawn("be-3", "--print-boot", "--brain", "backend"); expect(broken.code).toBe(1); expect(broken.err).toContain("base/setup.json"); types(true); // never by accident with the owner's
    const kept = await boot("be-2", "--brain", "backend", "--shared", "why"); expect(kept.env.CLAUDE_CONFIG_DIR).toBeUndefined();
  }, 30_000);
  test("extras of one job come on top of the type; without a type they are refused", async () => {
    types(true); const s = await boot("be-1", "--brain", "backend", "--add-mcp", "shop", "--add-skill", "brand"), d = cfg.ownConfigDir("be-1");
    expect(readdirSync(join(d, "skills")).sort()).toEqual(["brand", "tdd"]); expect(Object.keys(json(join(d, ".claude.json")).mcpServers)).toEqual(["shop"]); await again("be-1", s); expect(readdirSync(join(d, "skills")).sort()).toEqual(["brand", "tdd"]);
    types(false); const no = await spawn("be-2", "--print-boot", "--brain", "backend", "--add-mcp", "shop"); expect(no.code).toBe(1); expect(no.err).toContain("--add-mcp"); expect(row("be-2")).toBeNull();
  }, 30_000);
  test("a lead starts 10 of one type at once with the spawn tool: 10 numbers, 10 folders, the same setup", async () => {
    types(true); def("pr-reviewer", "skills: [tdd]\nservers: [house]"); brain("pr-reviewer"); put(join(t, "brains", "index.json"), { roles: { "pr-reviewer": "pr-reviewer" } });
    rt.createAgent({ name: "lead-1", boss: "root", by: "t", lead: true, lead_type: "product-lead" }); const tok = readFileSync(row("lead-1")!.token_file, "utf8").trim();
    process.env.AGENTNET_OWNER_ASKS = "1"; const oa = await import("../src/net/ownerAsks"); oa.ensureSchema(); const g = (oa.rootGoal("ten reviews") as { id: number }).id;
    await fetch(`http://127.0.0.1:${server.port}/api/v1/agentnet/hello`, { method: "POST", headers: { authorization: `Bearer ${tok}` } }); rt.startJob(row("lead-1")!.id, { by: "root", goal: "ten reviews", goalId: `G${g}`, steps: ["x"] });
    rt._setLauncher(async (argv, env) => { const p = Bun.spawn([join(REPO, "scripts", "spawn-agent.sh"), ...argv, "--print-boot"], { env: { ...callerEnv(), ...env, AGENTNET_URL: callerEnv().AGENTNET_URL }, stdout: "pipe", stderr: "pipe" }); const [o, e, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]); return { ok: code === 0, output: o + e }; });
    const ask = (x: object) => fetch(`http://127.0.0.1:${server.port}/api/v1/agentnet/spawn`, { method: "POST", headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" }, body: JSON.stringify({ project, model: "opus", job: "review one change", goal: "the review is written", launch: true, ...x }) }).then(async (r) => ({ status: r.status, text: await r.text() }));
    try {
      const all = await Promise.all(Array.from({ length: 10 }, () => ask({ role: "pr-reviewer" }))); expect(all.filter((r) => r.status >= 300)).toEqual([]);
      const ten = Array.from({ length: 10 }, (_, i) => `pr-reviewer-${i + 1}`); expect(ten.map((n) => agentHome(n).includes(`${sep}temp${sep}pr-reviewer${sep}${n}${sep}current`)).every(Boolean)).toBe(true); expect(ten.every((n) => existsSync(agentHome(n)))).toBe(true);
      const plainOf = (n: string) => ["settings.json", ".claude.json", "CLAUDE.md", "skills/tdd/SKILL.md"].filter((f) => existsSync(join(cfg.ownConfigDir(n), f))).map((f) => [f, readFileSync(join(cfg.ownConfigDir(n), f), "utf8").replaceAll(n, "NAME")]);
      for (const n of ten) { expect(plainOf(n)).toEqual(plainOf(ten[0]!)); expect(git(repoAt(n), "rev-parse", "HEAD")).toBe(git(project, "rev-parse", "HEAD")); expect(row(n)!.boss).toBe("lead-1"); }
      const twice = await ask({ name: "pr-reviewer-3" }); expect(twice.status).toBeGreaterThanOrEqual(400); expect(twice.text).toContain("pr-reviewer-3");
    } finally { rt._setLauncher(); if (keep.AGENTNET_OWNER_ASKS === undefined) delete process.env.AGENTNET_OWNER_ASKS; else process.env.AGENTNET_OWNER_ASKS = keep.AGENTNET_OWNER_ASKS; }
  }, 120_000);
  test("AGENT-1169: `spawn-agent.sh @product-lead` starts a lead of that type, with its text and its setup", async () => {
    types(true); def("product-lead"); brain("architect"); // hierarchy.json (the example): product-lead has brain architect
    const s = await boot("@product-lead", "--role", "product-lead"), r = row("product-lead-1")!;
    expect(r).toMatchObject({ lead: 1, lead_type: "product-lead", soul: "architect@v1" });
    expect(JSON.parse(r.env_def).def).toBe(join(t, "agents", "types", "product-lead", "setup.json"));
    expect(readFileSync(s.after("--append-system-prompt-file"), "utf8")).toStartWith("# Brain: architect v1");
  }, 30_000);
  test("off: as before", async () => { types(false); const s = await boot("be-1", "--brain", "backend"); expect(s.env.CLAUDE_CONFIG_DIR).toBeUndefined(); expect(row("be-1")!.env_def).toBeNull(); }, 30_000);
});

describe("the Chrome seat", () => {
  test("a job that needs Chrome gets the signed-in folder, no token, and nobody else has it at the same time", async () => {
    const f = def("buyer", "chrome: true\nskills: [tdd]\n"), s = await boot("buyer-1", "--def", f);
    isolated(s, cfg.chromeSeat(), []); expect(s.argv).toContain("--chrome"); expect(cfg.configDirOf("buyer-1")).toBe(cfg.chromeSeat());
    const no = await spawn("buyer-2", "--print-boot", "--def", f); expect(no.code).toBe(1); expect(no.err).toContain("buyer-1 has the Chrome seat"); expect(row("buyer-2")).toBeNull();
    rt.retireAgent(rt.byName("buyer-1")!, "despawn", Date.now(), () => {}); put(join(cfg.chromeSeat(), "skills", "decoy", "SKILL.md"), "x");
    await boot("buyer-2", "--def", f); expect(readdirSync(join(cfg.chromeSeat(), "skills"))).toEqual(["tdd"]);
    put(join(cfg.chromeSeat(), "projects", "p", "s.jsonl"), ""); expect(cfg.allProjectDirs()).toContain(join(cfg.chromeSeat(), "projects"));
  }, 60_000);
});

describe("without --def", () => {
  test("the start is as before; --shared only keeps the reason", async () => {
    const plain = await boot("old-1"); expect(plain.cwd).toBe(cfg.realPath(project)); expect(plain.env.FROM_CALLER).toBe("leak"); expect(plain.env.CLAUDE_CONFIG_DIR).toBeUndefined();
    expect(json(join(t, ".claude.json")).projects[cfg.realPath(project)].hasTrustDialogAccepted).toBe(true); expect(row("old-1")!.env_def).toBeNull();
    const shared = await boot("old-2", "--shared", "the owner sits at it"); expect(shared.argv.slice(0, -1).map((a) => a.replaceAll("old-2", "old-1"))).toEqual(plain.argv.slice(0, -1)); expect(row("old-2")!.env_def).toBe(JSON.stringify({ shared: "the owner sits at it" }));
    const r = await again("old-2", shared); expect(r.run().env.CLAUDE_CONFIG_DIR).toBeUndefined(); expect(existsSync(homes)).toBe(false);
  }, 30_000);
  test("an agent that had a definition before gets the shared folder back", async () => {
    await boot("back-1", "--def", def("builder")); rt.retireAgent(rt.byName("back-1")!, "despawn", Date.now(), () => {});
    const s = await boot("back-1"); expect(s.env.CLAUDE_CONFIG_DIR).toBeUndefined(); expect(cfg.configDirOf("back-1")).toBe(join(t, ".claude"));
  }, 30_000);
  test("no star stands for every server", () => { for (const f of ["scripts/spawn-agent.sh", "src/runtime/claude-trust.ts"]) expect(readFileSync(join(REPO, f), "utf8")).not.toMatch(/MCP='\*'|has\("\*"\)/); });
});

describe("a standing agent from its file (agents/<name>/setup.json)", () => {
  const file = (name: string, x: object) => put(join(t, "agents", "agents", name, "setup.json"), x);
  test("spawn, restart and wake: identity and own part, the identity text once, its model, effort and window at every start", async () => {
    brain("builder"); def("builder", "skills: [tdd]\nservers: [house]\n"); put(join(t, "agents", "types", "builder", "rules.md"), "builder rules");
    const f = file("helper", { identity: "builder", skills: ["brand"], model: "sonnet", effort: "low", context_window: 200000 }); put(join(dirname(f), "rules.md"), "helper rules");
    const one = await boot("helper", "--def", f, "--standing"), d = cfg.ownConfigDir("helper");
    isolated(one, d, [TOKEN]);
    expect(one.after("--model")).toBe("sonnet"); expect(one.after("--effort")).toBe("low"); expect(one.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW).toBe("200k");
    const md = readFileSync(join(d, "CLAUDE.md"), "utf8"), soul = readFileSync(one.after("--append-system-prompt-file"), "utf8");
    expect(md.split("You are builder.")).toHaveLength(2); expect(soul).not.toContain("You are builder."); // the identity text once: in CLAUDE.md, not in the system prompt too
    expect(md.indexOf("rules")).toBeLessThan(md.indexOf("You are builder.")); expect(md.indexOf("You are builder.")).toBeLessThan(md.indexOf("builder rules")); expect(md.indexOf("builder rules")).toBeLessThan(md.indexOf("helper rules"));
    expect(readdirSync(join(d, "skills")).sort()).toEqual(["brand", "tdd"]); expect(Object.keys(json(join(d, ".claude.json")).mcpServers)).toEqual(["house"]);
    expect(row("helper")).toMatchObject({ model: "sonnet", effort: "low", compact_window: 200000, soul: "builder@v1", standing: 1 });
    file("helper", { identity: "builder", off: { servers: ["house"] }, model: "haiku", effort: "high", context_window: 120000, boss: "root" }); // the owner changed it: the next start follows
    const two = (await again("helper", one)).run();
    expect(two.after("--model")).toBe("haiku"); expect(two.after("--effort")).toBe("high"); expect(two.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW).toBe("120k"); expect(two.argv.filter((a) => a === "--model")).toHaveLength(1);
    expect(Object.keys(json(join(d, ".claude.json")).mcpServers ?? {})).toEqual([]); expect(readFileSync(join(d, "CLAUDE.md"), "utf8")).not.toContain("helper rules\n\nhelper rules");
    expect(row("helper")).toMatchObject({ model: "haiku", effort: "high", compact_window: 120000, boss: "root" });
  }, 30_000);
  test("copies follow copies.allowed and copies.max, also for root; a copy gets the file without the channel", async () => {
    brain("builder"); def("builder", "servers: [stub]\n");
    const f = file("helper", { identity: "builder", copies: { allowed: false, max: 1 } }); await boot("helper", "--def", f, "--standing", "--channel", "server:stub", "--channel-state", state, "--env-file", envFile);
    const copy = (n = 1) => fetch(`${server.url}api/v1/agentnet/spawn`, { method: "POST", headers: { authorization: `Bearer ${readFileSync(rootToken, "utf8").trim()}`, "content-type": "application/json" }, body: JSON.stringify({ copy_of: "helper", job: `extra work ${n}`, goal: "the extra work is done" }) });
    const off = await copy(); expect(off.status).toBe(403); expect(await off.text()).toContain(`copies.allowed in ${f}`);
    file("helper", { identity: "builder", copies: { allowed: true, max: 1 } });
    const one = await copy(); expect(one.status).toBe(201); const c = row("helper-c1")!;
    expect(c).toMatchObject({ copy_of: row("helper")!.id, channel: null, standing: 0 }); expect(JSON.parse(c.env_def)).toMatchObject({ def: f, env_file: envFile });
    const full = await copy(2); expect(full.status).toBe(409); expect(await full.text()).toContain("copies.max");
  }, 30_000);
  test("an identity that is gone: the start is refused with the reason, nothing is made", async () => {
    const f = file("lost", { identity: "nobody" }), r = await spawn("lost", "--def", f, "--standing", "--print-boot");
    expect(r.code).not.toBe(0); expect(r.err).toContain("identity nobody"); expect(row("lost")).toBeNull();
  }, 30_000);
});
