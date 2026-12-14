// A scratch boot of send, interrupt and answer on a real tmux server and a stub terminal. A tmux shim logs every argv to $TMUX_LOG.
// Run it on the base commit and on the head and compare the filtered logs: the keys are equal.
// No Claude Code runs and nothing is written under ~/.claude: a stub prints a Claude-like input box. (A scratch CLAUDE_CONFIG_DIR has no
// login: `claude -p` there answers "Not logged in", so a real agent could only run with the real config folder.)
// The same file runs on both trees; it picks the seam calls (head) or the old functions (base) by the presence of src/runtime/terminal.ts.
//
//   mkdir -p /tmp/send-shim && printf '#!/bin/sh\necho "$@" >> "$TMUX_LOG"\nexec /opt/homebrew/bin/tmux "$@"\n' > /tmp/send-shim/tmux && chmod +x /tmp/send-shim/tmux
//   PATH=/tmp/send-shim:/opt/homebrew/bin:/usr/bin:/bin TMUX_LOG=/tmp/send-head.log AGENTNET_HOME=$(mktemp -d) bun scripts/verify/runtime-send-live.ts --name sendproof-a
//
// Never run it on the live home. It refuses a home under ~/.local/share/agentnet.
import { appendFileSync, existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

const args = process.argv.slice(2), opt = (k: string, d?: string) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; };
const name = opt("name", "sendproof-a")!, log = process.env.TMUX_LOG ?? "";
const home = process.env.AGENTNET_HOME ?? "";
if (!log || !home || home.startsWith(join(homedir(), ".local/share/agentnet"))) { console.error("refused: set TMUX_LOG and AGENTNET_HOME (a scratch folder)"); process.exit(2); }
process.env.AGENTNET_TMUX_SOCKET_PREFIX = `scratch-${process.pid}-`;
const head = existsSync(join(import.meta.dir, "..", "..", "src", "runtime", "terminal.ts"));
const mark = (m: string) => appendFileSync(log, `MARK ${m}\n`);
const say = (k: string, v: unknown) => console.log(`${k.padEnd(10)} ${typeof v === "string" ? v : JSON.stringify(v)}`);

const { Database } = await import("bun:sqlite");
const { useDatabase } = await import("../../src/core/db");
const store = await import("../../src/net/store");
const routes = await import("../../src/net/routes"); // before the rest: windows.ts and routes.ts import each other
const { agentSession, realTmux } = await import("../../src/runtime/tmuxBin");
useDatabase(new Database(":memory:")); store._reset();
say("tree", head ? "head (seam)" : "base (old functions)");
const work = mkdtempSync(join(tmpdir(), "an-send-work-"));
const session = agentSession(name), permSession = agentSession("permproof");
// the stub terminal: the input box Claude Code shows at its prompt, then a process that holds the pane
const ready = join(work, "ready.txt"); writeFileSync(ready, ["⏺ done", "─".repeat(40), "❯ ", "─".repeat(40), "  ? for shortcuts", ""].join("\n"));
const started = realTmux.run(["new-session", "-d", "-s", session, "-x", "120", "-y", "40", `sh -c 'cat ${ready}; exec sleep 300'`]);
say("session", started.code === 0 ? "started" : `refused ${started.code}`);
await Bun.sleep(1000);
const panePid = Number(realTmux.run(["display-message", "-p", "-t", `=${session}:`, "#{pane_pid}"]).out.trim());
const sleepPid = Number(Bun.spawnSync(["pgrep", "-P", String(panePid)]).stdout.toString().trim().split("\n")[0] || panePid);
const created = routes.createAgent({ name, boss: "root", job: "scratch send proof", by: "test" });
const a = store.all().find((s) => s.name === name) ?? { id: "" };
store.emit({ agent: (a as { id: string }).id || (routes.byName(name) as { id: string }).id, type: "AgentConnected", data: { session: "sid-1", pid: sleepPid }, source: "mod" }); store.flush();
void created;
try {
  const id = (routes.byName(name) as { id: string }).id, snap = store.get(id)!;
  const rt = head ? (await import("../../src/runtime")).runtimeFor(id) : null;
  const handle = (terminal?: string) => ({ agent: name, session, pid: snap.pid, conversation: snap.session, project: snap.project, ...(terminal ? { terminal } : {}) });

  // 1. send: type /reload-plugins into the session (typeCommand resolves the pane; on the head it calls the adapter)
  const { typeCommand } = await import("../../src/net/agentRestart");
  mark("send");
  const sent = await typeCommand(name, "/reload-plugins");
  mark("send-end"); say("send", sent.ok ? { ok: true, session: sent.session } : sent);

  // 2. interrupt: one Escape to the session (the stop route sends it when the plugin cannot cut the turn)
  mark("interrupt");
  const stopped = rt ? await rt.interrupt!(handle()) : (await import("../../src/net/windows") as unknown as { interrupt: (s: string) => boolean }).interrupt(session);
  mark("interrupt-end"); say("interrupt", stopped);

  // 3. answer a permission prompt: a scratch session prints a permission dialog; press choice 1 ("Yes, and don't ask again"). The screen is
  //    static, so the cursor never moves: both trees press Down once, read the screen again and refuse to press Enter. Same keys, same answer.
  const dialog = join(work, "dialog.txt"); writeFileSync(dialog, await Bun.file(join(import.meta.dir, "..", "..", "test", "fixtures", "dialogs", "bash-always.txt")).text());
  realTmux.run(["new-session", "-d", "-s", permSession, "-x", "120", "-y", "40", `sh -c 'cat ${dialog}; exec sleep 120'`]);
  await Bun.sleep(1000);
  const pane = `=${permSession}:`, { parsePermission, pressPermission } = await import("../../src/runtime/paneDialog");
  const shown = realTmux.run(["capture-pane", "-p", "-S", "-2000", "-t", pane]).out, parsed = parsePermission(shown);
  say("dialog", parsed ? { options: parsed.options.map((o) => o.label), hash: parsed.hash } : "not read");
  mark("answer");
  const why = !parsed ? "no dialog" : rt
    ? rt.answerPermission!(handle(pane), parsed.hash, 1)
    : pressPermission(parsed.hash, 1, { capture: () => { const r = realTmux.run(["capture-pane", "-p", "-S", "-2000", "-t", pane]); return r.code === 0 ? r.out : ""; }, keys: (k) => { realTmux.run(["send-keys", "-t", pane, ...k]); }, pause: () => Bun.sleepSync(250) });
  mark("answer-end"); say("answer", why || "pressed");
  say("pane", realTmux.run(["capture-pane", "-p", "-t", `=${session}:`]).out.split("\n").filter((l) => l.includes("reload")).join("|"));
} finally {
  for (const s of [name, "permproof"]) Bun.spawnSync(["tmux", "-L", `${process.env.AGENTNET_TMUX_SOCKET_PREFIX}${s}`, "kill-server"]);
}
process.exit(0);
