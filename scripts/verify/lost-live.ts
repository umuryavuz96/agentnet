// A scratch agent that is lost (G1320): its process and its terminal are killed with no command from agentnet. Prints what the service
// then says about it, whether anything restores it, and whether the owner's Start brings the same conversation back.
// Prints what the stand-in received at each start (argv and environment, scratch paths and ids made neutral), so a base tree and a head tree can be diffed:
//   AGENTNET_HOME=$(mktemp -d) AGENTNET_PORT=3197 bun scripts/verify/lost-live.ts <repo>
// Never run it on the live home or on :3096. Real HOME and CLAUDE_CONFIG_DIR are never given to the stand-in.
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";

const repo = resolve(process.argv[2] ?? "."), home = process.env.AGENTNET_HOME ?? "", port = Number(process.env.AGENTNET_PORT), name = "lostproof";
if (!home || home.startsWith(join(homedir(), ".local/share/agentnet")) || !port || port === 3096) { console.error("refused: set AGENTNET_HOME to a scratch folder and AGENTNET_PORT to a free port other than 3096"); process.exit(2); }
const scratch = realpathSync(mkdtempSync(join(tmpdir(), "an-startlive-")));
const bin = join(scratch, "bin"); mkdirSync(bin); cpSync(join(import.meta.dir, "start-live", "claude"), join(bin, "claude"));
const fakeHome = join(scratch, "user"); mkdirSync(fakeHome);
process.env.HOME = fakeHome; process.env.PATH = `${bin}:/opt/homebrew/bin:${process.env.PATH}`;
process.env.AGENTNET_RESTART_STANDING = "0"; process.env.AGENTNET_REQUIRE_GOAL = "0"; process.env.AGENTNET_REQUIRE_GOAL_ID = "0"; process.env.AGENTNET_AUTH_CHECK = "0";
for (const k of ["AGENTNET_TOKEN_FILE", "AGENTNET_URL", "AGENTNET_ROOT_TOKEN_FILE", "TMUX", "TMUX_PANE"]) delete process.env[k];
process.env.AGENTNET_TMUX_SOCKET_PREFIX = `scratch-${process.pid}-`; process.env.AGENTNET_HOMES = join(home, "homes");
process.env.CLAUDE_CONFIG_DIR = join(home, "claude-config"); process.env.AGENTNET_CLAUDE_HOME = process.env.CLAUDE_CONFIG_DIR;

const at = (p: string) => import(join(repo, p));
const { buildApp, makeFetch } = await at("src/server"), { ROOT } = await at("src/core/config"), { ensureSecrets } = await at("src/core/auth");
const store = await at("src/net/store"), { agentSession } = await at("src/runtime/tmuxBin"), rtm = await at("src/runtime");
ensureSecrets(); store.ensureSchema();
(await at("src/net/liveness")).startLiveness(); // the loop that sees a dead process; the service starts it at boot (server.ts), a built app alone does not
const server = Bun.serve({ hostname: "127.0.0.1", port, fetch: makeFetch(buildApp()), idleTimeout: 0 });
const until = async (what: string, f: () => boolean, ms = 90_000) => { for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(500)) if (f()) return; throw new Error(`timeout: ${what}`); };
const row = () => store.all().find((s: { name: string; life: string }) => s.name === name && s.life !== "gone" && s.life !== "failed");
const work = join(scratch, "work"); mkdirSync(work); Bun.spawnSync(["git", "init", "-q", work]);
const logFile = join(ROOT, "agents", "stub-claude.log");
const starts = () => { try { return readFileSync(logFile, "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((e) => e.event === "start"); } catch { return []; } };
const neutral = (s: string) => s.split(scratch).join("<scratch>").split(home).join("<home>").split(repo).join("<repo>").replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, "<uuid>").replace(/\b(pid|PID)"?:? ?\d+/g, "pid").replace(new RegExp(`127\\.0\\.0\\.1:${port}`, "g"), "127.0.0.1:<port>").replace(/scratch-\d+-/g, "scratch-<pid>-");
const SKIP = new Set(["PWD", "OLDPWD", "SHLVL", "_", "__CF_USER_TEXT_ENCODING", "TMPDIR", "XPC_FLAGS", "XPC_SERVICE_NAME", "LOGNAME", "USER", "SHELL", "SSH_AUTH_SOCK", "COLORTERM", "LC_TERMINAL", "TERM_SESSION_ID", "ITERM_SESSION_ID"]);
const shown = (e: { argv: string[]; env: Record<string, string>; cwd: string; session: string }, label: string) => {
  const env = Object.entries(e.env).filter(([k]) => !SKIP.has(k) && !k.startsWith("TERM_") && !k.startsWith("LC_") && !k.startsWith("__CF")).map(([k, v]) => `  ${k}=${/TOKEN$/.test(k) && !v.startsWith("/") ? "<secret>" : v}`);
  console.log(neutral([`== ${label}`, `cwd ${e.cwd}`, `argv ${JSON.stringify(e.argv)}`, "env", ...env].join("\n")));
};
const env = { PATH: process.env.PATH!, HOME: fakeHome, CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR!, TERM: "xterm-256color", AGENTNET_HOME: home, AGENTNET_PORT: String(port), AGENTNET_HOMES: process.env.AGENTNET_HOMES!, AGENTNET_TMUX_SOCKET_PREFIX: process.env.AGENTNET_TMUX_SOCKET_PREFIX!, AGENTNET_AUTH_CHECK: "0" };
const run = async (cmd: string[]) => { const p = Bun.spawn(cmd, { env, stdout: "pipe", stderr: "pipe" }); const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]); return { code: await p.exited, out, err }; };
const live = () => { const s = row(); return !!s && s.life === "live" && !!s.pid; };
const asleep = () => { const s = row(); return !!s && !!s.asleepAt; };
let code = 0;
try {
  const sp = await run([join(repo, "bin", "agentnet"), "spawn", name, "--model", "haiku", "--project", work, "--project-ok", "--shared", "scratch proof of the start path", "--job", "Reply with the single word ready, then wait.", "--no-wait"]);
  console.log(`spawn exit ${sp.code}`); if (sp.code !== 0) { console.error((sp.out + sp.err).slice(-1500)); throw new Error("spawn failed"); }
  await until("first hello", () => live() && starts().length >= 1);
  const first = row()!; console.log(`start 1: life=${first.life} conversation-set=${!!first.session}`);
  const handle = () => { const s = row()!; return { agent: name, session: agentSession(name), pid: s.pid, conversation: s.session, project: s.project }; };

  // loss: the process and its terminal die with no command from agentnet
  const pid1 = first.pid, conv1 = first.session, streamRow = (await at("src/net/stream")).row, sleepMod = await at("src/net/sleep");
  const view = () => { const s = store.all().filter((x: { name: string }) => x.name === name).at(-1)!, r = streamRow(s); return { life: s.life, goneReason: s.goneReason, desired: r.desired, presence: r.presence.state, canRestore: r.presence.canRestore, onBoard: store.onBoard().some((x: { id: string }) => x.id === s.id) }; };
  process.kill(pid1, "SIGKILL"); await run(["tmux", "-L", `${process.env.AGENTNET_TMUX_SOCKET_PREFIX}${name}`, "kill-server"]);
  const t0 = Date.now(); let seen = "never";
  try { await until("the loss is seen", () => view().life === "gone" || view().life === "failed", 120_000); seen = `${Math.round((Date.now() - t0) / 1000)} s`; } catch { /* said below */ }
  console.log(`after the kill: seen=${seen} ${JSON.stringify(view())}`);
  await Bun.sleep(20_000); console.log(`20 s later (does anything restore it?): starts=${starts().length} ${JSON.stringify(view())}`);
  // restore by hand: the owner's Start in the menu (POST restart). A real agent's record names its config folder; a scratch one on the
  // shared setup does not, so it is added here as a real record has it.
  const lr = await at("src/net/launchRecord"), rec = lr.getLaunch(first.id)!; lr.saveLaunch({ ...rec, env: { ...rec.env, CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR } });
  const tok = readFileSync(join(ROOT, "run", "root.token"), "utf8").trim();
  const res = await fetch(`http://127.0.0.1:${port}/api/v1/agentnet/agents/${name}/restart`, { method: "POST", headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" }, body: "{}" });
  console.log(`start after loss: http ${res.status} ${(await res.text()).slice(0, 200)}`);
  try { await until("hello after restore", () => starts().length >= 2 && live(), 90_000); console.log(`after restore: same_conversation=${row()!.session === conv1} ${JSON.stringify(view())}`); } catch (e) { console.log(`restore: ${String(e)} ${JSON.stringify(view())}`); }
  console.log("");
  
} catch (e) { console.error(String(e)); code = 1; } finally {
  await run([join(repo, "bin", "agentnet"), "despawn", name, "--reason", "start proof"]);
  await run(["tmux", "-L", `${process.env.AGENTNET_TMUX_SOCKET_PREFIX}${name}`, "kill-server"]);
  server.stop(true);
}
process.exit(code);
