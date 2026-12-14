// Move 5 (G1033): prints, as JSON, what the start code builds, so a base tree and a head tree can be compared line by line:
//   bun scripts/verify/start-identity.ts <repo>   (run once per tree, then diff the two outputs)
// Scenarios: a fresh start, a --resume restart, a wake, the director command in three modes, the director's first start and the script
// of its fresh restart. tmux is a stub that records the arguments and the one-shot script of each start; nothing real starts.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const repo = resolve(process.argv[2] ?? ".");
const top = mkdtempSync(join(tmpdir(), "an-ident-"));
process.env.HOME = join(top, "user"); mkdirSync(process.env.HOME, { recursive: true });
process.env.AGENTNET_HOME = join(top, "home"); process.env.AGENTNET_HOMES = join(top, "homes"); process.env.AGENTNET_AGENTS_DIR = join(top, "agents");
process.env.AGENTNET_PLUGIN_DIR = ""; delete process.env.CLAUDE_CONFIG_DIR;
const at = (p: string) => import(join(repo, p));
const { Database: Db } = await import("bun:sqlite");
const { useDatabase } = await at("src/core/db"), store = await at("src/net/store"), routes = await at("src/net/routes"), ar = await at("src/net/agentRestart");
const rr = await at("src/net/directorFresh"), dr = await at("src/net/director"), { saveLaunch } = await at("src/net/launchRecord");
useDatabase(new Db(":memory:")); store._reset();
routes.createAgent({ name: "root", job: "Director", by: "test" });
const made = routes.createAgent({ name: "bot-a", job: "bot", boss: "root", by: "t", standing: true });
const argv0 = ["claude", "--model", "sonnet", "--effort", "low", "--plugin-dir", "/p/plugin", "--channels", "plugin:x@y", "-n", "bot-a", "You are bot-a. Start the job now."];
saveLaunch({ agent_id: made.id, argv: argv0, cwd: top, env: {} });

const out: Record<string, unknown> = {};
const norm = (s: string) => s.split(top).join("<top>").split(repo).join("<repo>");
function world() {
  const w = { calls: [] as string[][], scripts: [] as string[], now: 1_000_000 };
  const tmux = { run: (args: string[]) => {
    w.calls.push(args);
    if (args[0] === "new-session") { const m = /\/bin\/sh '([^']+)'/.exec(args[args.indexOf("-c") + 4] ?? ""); if (m) w.scripts.push(norm(readFileSync(m[1]!, "utf8"))); }
    if (args[0] === "display-message") return { code: 0, out: "0 \n" };
    return { code: 0, out: "" };
  } };
  const deps = { tmux, ppid: () => null, alive: () => false, proc: () => null, cwd: () => null, transcript: () => true, force: () => {}, now: () => w.now, sleep: async (ms: number) => { w.now += ms; } };
  return { w, deps };
}
async function start(label: string, o: { conversation: string | null; model: string | null; prompt?: string }) {
  const { w, deps } = world();
  const r = await ar.startSession({ id: made.id, name: "bot-a", session: "agentnet-bot-a", tokenFile: "/h/token", conversation: o.conversation, model: o.model, launch: { argv: argv0, env: { AGENTNET_TOKEN_FILE: "/h/token", AGENTNET_URL: "http://127.0.0.1:1/x", TMUX: "/old", HOME: "/home/u", CLAUDE_CONFIG_DIR: "/cfg" }, cwd: "/work/project" }, prompt: o.prompt, by: "t" }, deps);
  out[label] = { result: r.state, tmux: w.calls.filter((c) => c[0] === "new-session").map((c) => c.map(norm)), script: w.scripts };
}
await start("fresh start", { conversation: null, model: null });
await start("resume restart", { conversation: "11111111-2222-3333-4444-555555555555", model: "claude-opus-x" });
await start("wake", { conversation: "11111111-2222-3333-4444-555555555555", model: null, prompt: ar.WAKE_PROMPT });

// sleep and wake of a claude row (sleep.ts): the tmux calls and the one-shot script of the wake, over a stub tmux and a fake process
{
  const sl = await at("src/net/sleep"), sleeper = routes.createAgent({ name: "sleeper", job: "bot", boss: "root", by: "t" });
  store.emit({ agent: sleeper.id, type: "AgentConnected", data: { session: "sid-s", pid: 500, model: "claude-sonnet-x" }, source: "mod" }); store.flush();
  const w = { calls: [] as string[][], scripts: [] as string[], now: 1_000_000, alive: true };
  const sessions = new Map<string, number>([["agentnet-sleeper", 500]]);
  const tmux = { run: (args: string[]) => {
    if (args[0] === "list-panes") return { code: 0, out: [...sessions].map(([n, p], i) => `${n} %${i} ${p}`).join("\n") };
    if (args[0] === "has-session") return { code: sessions.has(args[2]!.replace(/^=/, "")) ? 0 : 1, out: "" };
    w.calls.push(args);
    if (args[0] === "kill-session") { sessions.delete((args[args.indexOf("-t") + 1] ?? "").replace(/^=|:$/g, "")); w.alive = false; }
    if (args[0] === "new-session") { sessions.set(args[args.indexOf("-s") + 1]!, 900); const m = /\/bin\/sh '([^']+)'/.exec(args[args.indexOf("-c") + 4] ?? ""); if (m) w.scripts.push(norm(readFileSync(m[1]!, "utf8"))); }
    if (args[0] === "display-message") return { code: 0, out: "0 \n" };
    return { code: 0, out: "" };
  } };
  const deps = { tmux, ppid: () => null, alive: () => w.alive, force: () => {}, now: () => w.now, proc: () => ({ argv: ["claude", "--model", "sonnet", "-n", "sleeper", "You are sleeper. Start the job now."], env: { AGENTNET_AGENT: "sleeper", AGENTNET_TOKEN_FILE: "/h/token" } }), cwd: () => "/work/project", transcript: () => true, sleep: async (ms: number) => { w.now += ms; } };
  const slept = await sl.sleepAgent("sleeper", deps);
  sl.useDeps(deps); sl.wakeAgent("sleeper"); await sl.settled();
  out["sleep and wake"] = { slept, tmux: w.calls.map((c) => c.map(norm)), script: w.scripts };
}

const dopts = { repo: "/r", port: 3096, host: "127.0.0.1", home: "/h/director", rootToken: "/h/run/root.token" };
out["director command"] = { clean: dr.directorCommand("/proj", { ...dopts, mode: "clean", resume: "sid-9", promptFile: "/h/p.md", args: ["--a", "b c"] }),
  scan: dr.directorCommand("/proj", { ...dopts, mode: "scan", roots: ["/a", "/b"] }), plain: dr.directorCommand("/proj", { ...dopts, resume: "sid-9" }), auth: dr.authCommand(null) };

// the director's first start: the command and the tmux arguments it hands to the runner
process.env.AGENTNET_NO_DIRECTOR_START = "";
const ran: { c: string; a: string[] }[] = [];
const rootDir = join(top, "home"); mkdirSync(join(rootDir, "director"), { recursive: true });
const rs = dr.startDirector("/ignored", (c: string, a: string[]) => { ran.push({ c, a: a.map(norm) }); return { status: 0 }; }, { bun: true, claude: true, tmux: true, python3: true }, () => false, { root: rootDir, resume: "11111111-2222-3333-4444-555555555555", hasTranscript: () => true, tmux: { run: () => ({ code: 0, out: "" }) } });
out["director start"] = { ok: rs.ok, resumed: rs.resumed, ran: ran.map((r) => ({ c: r.c, a: r.a.map((x) => x.replace(/AGENTNET_[A-Z_]+=\S+/g, "ENV")) })) };

// the director's fresh restart: argv and script
const fresh = (rr.freshArgv ?? (await at("src/runtime/claudeStart")).freshArgv) as (a: string[], p: string) => string[];
const file = join(top, "start.sh"), cmd = rr.scriptCommand(file, fresh(["/u/.local/bin/claude", "--resume", "sid", "--plugin-dir", "/p/plugin", "--model", "fable", "old prompt"], "go"), { A: "1", TMUX: "x", CLAUDE_CONFIG_DIR: "/c" });
out["director fresh restart"] = { cmd: norm(cmd), script: norm(readFileSync(file, "utf8")) };

console.log(norm(JSON.stringify(out, null, 2)).replace(/an-ident-[A-Za-z0-9]+/g, "an-ident"));
