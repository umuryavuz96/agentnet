// A real agent on a scratch home: start it, restart it, send it a line, read its history and usage, then close it.
// `--mode seam` makes the calls through the runtime seam (src/runtime); `--mode direct` makes the same calls on the functions that
// the seam delegates to, which is also how the code before the seam did it. Run both and compare the two printed tables.
//
//   AGENTNET_HOME=$(mktemp -d) AGENTNET_PORT=3197 bun scripts/verify/runtime-seam-live.ts --mode seam   --name rtproof-a
//   AGENTNET_HOME=$(mktemp -d) AGENTNET_PORT=3198 bun scripts/verify/runtime-seam-live.ts --mode direct --name rtproof-b
//
// Never run it on the live home or on :3096. It refuses a home under ~/.local/share/agentnet and the live port.
// It starts one real Claude Code agent (a small model, one short prompt) in the detached tmux session agentnet-<name>.
import { mkdtempSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

const args = process.argv.slice(2), opt = (k: string, d?: string) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; };
const mode = opt("mode"), name = opt("name", "rtproof-a")!, model = opt("model", "haiku")!;
if (mode !== "seam" && mode !== "direct") { console.error("usage: runtime-seam-live.ts --mode seam|direct [--name N] [--model M]"); process.exit(2); }
const home = process.env.AGENTNET_HOME ?? "", port = Number(process.env.AGENTNET_PORT);
if (!home || home.startsWith(join(homedir(), ".local/share/agentnet")) || !port || port === 3096) { console.error("refused: set AGENTNET_HOME to a scratch folder and AGENTNET_PORT to a free port other than 3096"); process.exit(2); }
// the scratch server must not start the owner's other agents or reap sessions; nothing here is the shell of an agent
process.env.AGENTNET_SWEEP = "0"; process.env.AGENTNET_RESTART_STANDING = "0"; process.env.AGENTNET_REQUIRE_GOAL = "0"; process.env.AGENTNET_REQUIRE_GOAL_ID = "0";
for (const k of ["AGENTNET_TOKEN_FILE", "AGENTNET_URL", "AGENTNET_ROOT_TOKEN_FILE"]) delete process.env[k];
process.env.AGENTNET_TMUX_SOCKET_PREFIX = `scratch-${process.pid}-`; // one tmux server per agent, on a scratch socket: the live ones are not touched
process.env.AGENTNET_HOMES = join(home, "homes"); // agent homes of its own: the shell of an agent points at the live ones
// Claude Code state (transcripts, trust, sessions) of every agent it starts goes under the scratch home, never ~/.claude. A scratch config
// folder has no login, so the agent answers "Not logged in" as it did with the real HOME in earlier proofs; the seam calls that need no model still run.
process.env.CLAUDE_CONFIG_DIR = join(home, "claude-config"); process.env.AGENTNET_CLAUDE_HOME = process.env.CLAUDE_CONFIG_DIR;

const { buildApp, makeFetch } = await import("../../src/server");
const { ROOT } = await import("../../src/core/config");
const { ensureSecrets } = await import("../../src/core/auth");
const store = await import("../../src/net/store");
const { db } = await import("../../src/core/db");
const { usageByAgent } = await import("../../src/net/usage");
const { agentSession } = await import("../../src/runtime/tmuxBin");
ensureSecrets(); store.ensureSchema();
const server = Bun.serve({ hostname: "127.0.0.1", port, fetch: makeFetch(buildApp()), idleTimeout: 0 });
const say = (k: string, v: unknown) => console.log(`${k.padEnd(10)} ${typeof v === "string" ? v : JSON.stringify(v)}`);
const until = async (what: string, f: () => boolean, ms = 180_000) => { for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(1000)) if (f()) return; throw new Error(`timeout: ${what}`); };
const row = () => store.all().find((s) => s.name === name && s.life !== "gone" && s.life !== "failed");
const idle = () => { const s = row(); return !!s && s.life === "live" && !s.turn && s.state === "idle"; };

say("mode", mode); say("home", home); say("port", port);
const work = mkdtempSync(join(tmpdir(), "an-live-work-"));
Bun.spawnSync(["git", "init", "-q", work]);
const env = { PATH: process.env.PATH!, HOME: homedir(), CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR!, TERM: "xterm-256color", AGENTNET_HOME: home, AGENTNET_PORT: String(port), AGENTNET_SWEEP: "0", AGENTNET_HOMES: process.env.AGENTNET_HOMES!, AGENTNET_TMUX_SOCKET_PREFIX: process.env.AGENTNET_TMUX_SOCKET_PREFIX! };
const bin = join(import.meta.dir, "..", "..", "bin", "agentnet");
// async: the scratch server runs in this process, so a blocking spawn would starve it
const run = async (cmd: string[]) => { const p = Bun.spawn(cmd, { env, stdout: "pipe", stderr: "pipe" }); const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]); return { code: await p.exited, out, err }; };
const sp = await run([bin, "spawn", name, "--model", model, "--project", work, "--project-ok", "--shared", "scratch proof of the runtime seam, no setup of its own", "--job", "Reply with the single word ready, then wait.", "--no-wait"]);
say("spawn", `exit ${sp.code}`);
if (sp.code !== 0) { console.error((sp.out + sp.err).slice(-1500)); server.stop(true); process.exit(1); }
try {
  await until("agent live and idle after its first reply", () => idle() && (store.get(row()!.id)?.turns ?? 0) >= 1);
  const a = row()!, rt = mode === "seam" ? (await import("../../src/runtime")).runtimeFor(a.id) : null;
  say("agent", { id: a.id, model: a.model, pid: a.pid, conversation: a.session });
  if (rt) say("adapter", { kind: rt.kind, caps: Object.entries(rt.caps).filter(([, v]) => v).map(([k]) => k).join(",") });
  const handle = () => { const s = row()!; return { agent: name, session: agentSession(name), pid: s.pid, conversation: s.session, project: s.project }; };

  // restart (same conversation, same agent)
  const pidBefore = a.pid, convBefore = a.session;
  const { restartAgent } = await import("../../src/net/agentRestart");
  const r = rt ? await rt.restart(name, { by: "runtime-seam-live" }) : restartAgent(name, "runtime-seam-live");
  say("restart", r.ok ? { accepted: true, session: r.session } : r);
  if (r.ok) say("restarted", await r.done);
  await until("agent live and idle after the restart", () => idle() && row()!.pid !== pidBefore);
  say("after", { pid_changed: row()!.pid !== pidBefore, same_conversation: row()!.session === convBefore });

  // send a line into its session
  const { typeCommand } = await import("../../src/net/agentRestart");
  const sent = rt ? await rt.send(handle(), { text: "/reload-plugins" }) : await typeCommand(name, "/reload-plugins");
  say("send", sent.ok ? { ok: true, session: sent.session } : sent);

  // history
  const feed = await import("../../src/net/feed");
  const claude = await import("../../src/runtime/claude"); // transcriptFor moved here from feed.ts (base 04d89781 still has it in feed.ts)
  const transcriptFor = "transcriptFor" in feed ? (feed as unknown as typeof claude).transcriptFor : claude.transcriptFor;
  const items: { kind: string }[] = rt ? await rt.history(handle(), { max: 200 }) : (() => { const h = handle(), p = transcriptFor({ session: h.conversation, project: h.project, pid: h.pid, name }); if (!p) return []; const fp = new feed.FeedParser(p, name); fp.update(); return fp.recent(200); })();
  const kinds: Record<string, number> = {}; for (const i of items) kinds[i.kind] = (kinds[i.kind] ?? 0) + 1;
  say("history", { items: items.length, kinds });

  // usage, the way the page reads it
  await Bun.sleep(2000); store.flush();
  const u = usageByAgent().agents.find((x) => x.agent === name);
  say("usage", u ? { turns: u.weekly.turns, input: u.weekly.input, output: u.weekly.output, cacheRead: u.weekly.cacheRead, cacheWrite: u.weekly.cacheWrite, models: Object.keys(u.byModel) } : "no row");
  try { say("providers", db().query("SELECT provider, count(*) AS n FROM agents GROUP BY provider").all()); } catch (e) { say("providers", `none: ${(e as Error).message}`); } // the code before the seam has no such column
  const res = await fetch(`http://127.0.0.1:${port}/api/v1/agentnet/agents?compact=1`, { headers: { authorization: `Bearer ${(await Bun.file(join(ROOT, "run", "root.token")).text()).trim()}` } });
  const body = await res.json() as { agents: { name: string; provider?: string }[] };
  say("GET agents", { status: res.status, rows: body.agents.length, provider: body.agents.map((x) => x.provider) });
} finally {
  await run([bin, "despawn", name, "--reason", "runtime seam proof"]);
  await run(["tmux", "-L", `${process.env.AGENTNET_TMUX_SOCKET_PREFIX}${name}`, "kill-server"]); // its own scratch socket only
  server.stop(true);
}
process.exit(0);
