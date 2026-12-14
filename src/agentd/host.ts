// agentd from the side of the server and the CLI: which sessions live there, the switch for new agents, and its start and stop.
// The switch is OFF: without config/terminal.json and without a file in run/agentd/on/, nothing here runs and agents live in tmux.
import { createHash } from "node:crypto";
import { mkdirSync, openSync, closeSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { dir as dataDir } from "../core/config";
import { logEvent } from "../core/logger";
import { underTest } from "../runtime/tmuxBin";
import { agentdDir } from "./paths";
import { ask } from "./words";

const SESSION = /^agentnet-[A-Za-z0-9_.-]+$/, marks = () => join(agentdDir(), "on");
/** Does this session live in agentd? Its file run/agentd/on/<session> says so; it stays while the agent sleeps or restarts. */
export const inAgentd = (session: string): boolean => SESSION.test(session) && !!statSync(join(marks(), session), { throwIfNoEntry: false });
/** The sessions with a mark; none = agentd is not in use. */
export const agentdHost = (): string[] => { try { return readdirSync(marks()); } catch { return []; } };
export function useAgentd(session: string): void {
  if (!SESSION.test(session)) throw new Error(`no session name: ${session}`);
  mkdirSync(marks(), { recursive: true, mode: 0o700 }); writeFileSync(join(marks(), session), "", { mode: 0o600 });
}
/** The session goes back to tmux. `olderMs`: only a mark of that age; a younger one belongs to a start that came after. */
export function leaveAgentd(session: string, olderMs = 0): void {
  const f = join(marks(), session), st = SESSION.test(session) ? statSync(f, { throwIfNoEntry: false }) : undefined;
  if (st && (!olderMs || Date.now() - st.mtimeMs >= olderMs)) rmSync(f, { force: true });
}
/** The switch for new agents: config/terminal.json {"host": "agentd"}. No file = tmux. */
export function spawnsInAgentd(): boolean {
  try { return (JSON.parse(readFileSync(join(dataDir("config"), "terminal.json"), "utf8")) as { host?: unknown }).host === "agentd"; } catch { return false; }
}
/** Turn the switch, or stop agentd. The service does it for `agentnet terminal`; the CLI itself only when the service does not answer. */
export const WORDS = ["tmux", "agentd", "stop"] as const;
export async function terminalDo(word: (typeof WORDS)[number]): Promise<{ ok: boolean; detail: string }> {
  if (word === "stop") return stopAgentd();
  const f = join(dataDir("config"), "terminal.json");
  if (word === "tmux") rmSync(f, { force: true }); else { mkdirSync(dataDir("config"), { recursive: true }); writeFileSync(f, JSON.stringify({ host: "agentd" }) + "\n"); }
  return { ok: true, detail: `new agents start in ${word}; running agents stay where they are` };
}

const DAEMON = join(import.meta.dir, "daemon.ts"), xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
/** One launchd label for each folder: a second home never touches the first one's agentd. */
export const label = (d: string): string => `dev.agentnet.agentd.${createHash("sha256").update(d).digest("hex").slice(0, 8)}`;
export const plist = (d: string): string => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<!-- agentnet's terminal host. Written again at each start; loaded only while an agent uses it. -->
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${label(d)}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${xml(process.execPath)}</string>
    <string>--no-env-file</string>
    <string>${xml(DAEMON)}</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>AGENTNET_AGENTD_DIR</key>
    <string>${xml(d)}</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>ThrottleInterval</key>
  <integer>1</integer>
  <key>ProcessType</key>
  <string>Interactive</string>
  <key>SoftResourceLimits</key>
  <dict>
    <key>NumberOfFiles</key>
    <integer>8192</integer>
  </dict>
  <key>StandardErrorPath</key>
  <string>${xml(join(d, "agentd.log"))}</string>
</dict>
</plist>
`;
/** On macOS launchd keeps agentd alive and apart from the server's own job; a folder of a test gets a plain process. */
const byLaunchd = () => process.platform === "darwin" && !process.env.AGENTNET_AGENTD_DIR && !underTest();
const domain = () => `gui/${process.getuid?.() ?? 501}`;
const launchctl = (...a: string[]) => Bun.spawnSync(["/bin/launchctl", ...a], { stdin: "ignore", stdout: "ignore", stderr: "pipe" });

/** The pid of the running agentd, or null. */
export const agentdPid = (): number | null => { const r = ask({ path: "/info" }); return r.status === 200 ? (JSON.parse(r.text) as { pid: number }).pid : null; };
/** Start agentd and wait until it answers. */
export function startAgentd(): void {
  const d = agentdDir(); mkdirSync(d, { recursive: true, mode: 0o700 });
  const apart = () => { const log = openSync(join(d, "agentd.log"), "a", 0o600); Bun.spawn([process.execPath, "--no-env-file", DAEMON], { cwd: d, env: { ...process.env, AGENTNET_AGENTD_DIR: d }, stdin: "ignore", stdout: log, stderr: log, detached: true }).unref(); closeSync(log); };
  if (byLaunchd()) {
    const f = join(d, "agentd.plist"); writeFileSync(f, plist(d), { mode: 0o600 });
    if (launchctl("bootstrap", domain(), f).exitCode !== 0 && launchctl("kickstart", `${domain()}/${label(d)}`).exitCode !== 0) { logEvent("warn", "agentd: launchd did not take the job, started as a process", {}); apart(); }
  } else apart();
  for (const end = Date.now() + 8000; Date.now() < end; Bun.sleepSync(25)) if (agentdPid()) { logEvent("info", "agentd started", { dir: d }); return; }
  logEvent("error", "agentd did not start", { dir: d, log: join(d, "agentd.log") });
}
/** Stop agentd. Refused while a session is left, because its process would end. */
export async function stopAgentd(): Promise<{ ok: boolean; detail: string }> {
  const info = ask({ path: "/info" });
  if (info.status === 0) return { ok: true, detail: "agentd does not run." };
  if (info.status !== 200) return { ok: false, detail: "agentd does not answer. Nothing was stopped." };
  const { pid } = JSON.parse(info.text) as { pid: number };
  const rows = JSON.parse(ask({ path: "/list" }).text) as { id: string; exit: unknown }[], left = rows.filter((r) => !r.exit).map((r) => r.id);
  if (left.length) return { ok: false, detail: `Not stopped: ${left.join(", ")} would end.` };
  if (!byLaunchd() || launchctl("bootout", `${domain()}/${label(agentdDir())}`).exitCode !== 0) { try { process.kill(pid, "SIGTERM"); } catch { /* gone */ } }
  for (const end = Date.now() + 8000; Date.now() < end; await Bun.sleep(25)) if (!agentdPid()) return { ok: true, detail: "agentd stopped." };
  return { ok: false, detail: `agentd (pid ${pid}) did not stop.` };
}
