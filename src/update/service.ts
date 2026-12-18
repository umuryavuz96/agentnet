// How agentnet runs (launchd, systemd, foreground), how to restart it, how to wait for it.
// A service manager counts only when its unit belongs to THIS checkout and THIS port: an update run from another
// clone, or against another port, must never restart the live service.
import { runLater } from "../core/run";
import { spawn } from "node:child_process";
import { closeSync, mkdirSync, openSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DEFAULT_PORT } from "../core/defaults";
import { readLaunch, startPlan } from "./launch";
import { isAgentnetHealth } from "../core/healthIdentity";

export type Mode = "launchd" | "systemd" | "foreground" | "unknown";
/** Default names `agentnet install-service` writes. */
export const LAUNCHD_LABEL = "dev.agentnet.server";
export const SYSTEMD_UNIT = "agentnet";

const NAME = /^[A-Za-z0-9._-]+$/;
const named = (v: string | undefined, def: string, what: string): string => {
  const x = v?.trim();
  if (!x) return def;
  if (!NAME.test(x)) throw new Error(`${what} may only contain letters, digits, dot, underscore and dash`);
  return x;
};
/** The launchd label: AGENTNET_SERVICE_LABEL, else the default. Lets a second install (or a test) run beside the real one. */
export const serviceLabel = (env: NodeJS.ProcessEnv = process.env): string => named(env.AGENTNET_SERVICE_LABEL, LAUNCHD_LABEL, "AGENTNET_SERVICE_LABEL");
/** The systemd user unit name (without .service): AGENTNET_SERVICE_UNIT, else the default. */
export const serviceUnit = (env: NodeJS.ProcessEnv = process.env): string => named(env.AGENTNET_SERVICE_UNIT, SYSTEMD_UNIT, "AGENTNET_SERVICE_UNIT");

export interface ServiceCtx { repo: string; host: string; port: number; /** user home, for unit files; tests only */ home?: string; /** agentnet data folder; lets a foreground server be restarted from its launch record */ data?: string }
export interface ServiceApi {
  detectMode(serverPid?: number): Promise<Mode>;
  restart(mode: Mode): Promise<void>;
  waitHealth(version: string, ms: number): Promise<boolean>;
  /** True when a foreground server can be stopped and started again from its launch record. */
  canRestartForeground?(): boolean;
  /** Stop the service and keep it stopped; the answer starts it again (launchd and systemd only). */
  stopped?(mode: Mode): Promise<() => void>;
}
export type ShResult = { code: number; out: string };
export type Sh = (cmd: string[]) => ShResult;
/** A runner detectMode can wait for: a test passes a plain `Sh`. */
export type ShLater = (cmd: string[]) => ShResult | Promise<ShResult>;

export const sh: Sh = (cmd) => {
  try {
    const p = Bun.spawnSync(cmd, { stdout: "pipe", stderr: "pipe", timeout: 15_000 });
    return { code: p.exitCode ?? 1, out: p.stdout.toString().trim() };
  } catch { return { code: 127, out: "" }; } // binary missing
};
/** `sh` with nothing held while the command runs: for the service. */
export const shLater = async (cmd: string[]): Promise<ShResult> => { const r = await runLater(cmd, { timeout: 15_000 }); return { code: r.code, out: r.out.trim() }; };
const uid = () => process.getuid?.() ?? 501;

/** The pid that listens on the port, if lsof can tell. */
const listeners = (port: number) => ["lsof", "-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-t"];
const firstPid = (out: string): number | undefined => { const n = Number(out.split("\n")[0]); return Number.isInteger(n) && n > 0 ? n : undefined; };
export const listenerPid = (port: number, run: Sh = sh): number | undefined => firstPid(run(listeners(port)).out);
export const listenerPidLater = async (port: number): Promise<number | undefined> => firstPid((await shLater(listeners(port))).out);

async function healthy(c: ServiceCtx): Promise<boolean> {
  try { return isAgentnetHealth(await (await fetch(`http://${c.host}:${c.port}/v1/health`, { signal: AbortSignal.timeout(2000) })).json()); } catch { return false; }
}

const unesc = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
const same = (a: string, b: string) => { try { return realpathSync(a) === realpathSync(b); } catch { return false; } };

/** Working directory and port written in the unit file at `file`, or null when it cannot be read. */
export function unitInfo(mode: "launchd" | "systemd", file: string): { dir: string | null; port: number } | null {
  try {
    const t = readFileSync(file, "utf8");
    if (mode === "launchd") {
      const dir = /<key>WorkingDirectory<\/key>\s*<string>([^<]*)<\/string>/.exec(t)?.[1];
      const port = /<key>AGENTNET_PORT<\/key>\s*<string>(\d+)<\/string>/.exec(t)?.[1];
      return { dir: dir ? unesc(dir) : null, port: port ? Number(port) : DEFAULT_PORT };
    }
    const dir = /^WorkingDirectory=(.+)$/m.exec(t)?.[1]?.trim().replace(/^"|"$/g, "");
    const port = /AGENTNET_PORT=(\d+)/.exec(t)?.[1];
    return { dir: dir ?? null, port: port ? Number(port) : DEFAULT_PORT };
  } catch { return null; }
}

/** launchd/systemd only when the unit is loaded, belongs to this repo and this port (and owns the server pid, when known).
 *  The unit file is the one the manager reports for the loaded unit (`path = ` of launchctl print, FragmentPath of
 *  systemctl show), else the default location, so a unit installed anywhere still counts, and only for this repo and port. */
export async function detectMode(c: ServiceCtx, serverPid?: number, run: ShLater = shLater): Promise<Mode> {
  const home = c.home ?? homedir();
  const mine = (m: "launchd" | "systemd", file: string) => { const u = unitInfo(m, file); return !!u?.dir && same(u.dir, c.repo) && u.port === c.port; };
  try {
    if (process.platform === "darwin") {
      const label = serviceLabel(), r = await run(["launchctl", "print", `gui/${uid()}/${label}`]);
      if (r.code === 0) {
        const file = /^\s*path = (.+)$/m.exec(r.out)?.[1]?.trim() ?? join(home, "Library", "LaunchAgents", `${label}.plist`);
        const pid = /\bpid = (\d+)/.exec(r.out)?.[1];
        if (mine("launchd", file) && (serverPid === undefined || (pid && Number(pid) === serverPid))) return "launchd";
      }
    } else if (process.platform === "linux") {
      const name = serviceUnit();
      if ((await run(["systemctl", "--user", "is-active", name])).out === "active") {
        const file = (await run(["systemctl", "--user", "show", "-p", "FragmentPath", "--value", name])).out || join(home, ".config", "systemd", "user", `${name}.service`);
        if (mine("systemd", file) && (serverPid === undefined || Number((await run(["systemctl", "--user", "show", "-p", "MainPID", "--value", name])).out) === serverPid)) return "systemd";
      }
    }
  } catch { /* a bad AGENTNET_SERVICE_LABEL or _UNIT: not a service we can name */ }
  return (await healthy(c)) ? "foreground" : "unknown";
}

export async function restart(mode: Mode, run: Sh = sh): Promise<void> {
  const r = mode === "launchd" ? run(["launchctl", "kickstart", "-k", `gui/${uid()}/${serviceLabel()}`])
    : mode === "systemd" ? run(["systemctl", "--user", "restart", serviceUnit()]) : null;
  if (!r) throw new Error(`cannot restart in ${mode} mode`);
  if (r.code !== 0) throw new Error(`restart failed (${mode}): ${r.out.split("\n")[0] ?? ""}`);
}

/** Poll /v1/health every intervalMs until it reports `version`. */
export async function waitHealth(c: ServiceCtx, version: string, ms: number, intervalMs = 1000): Promise<boolean> {
  const end = Date.now() + ms;
  do {
    try {
      const h = (await (await fetch(`http://${c.host}:${c.port}/v1/health`, { signal: AbortSignal.timeout(2000) })).json()) as { name?: string; version?: string };
      if (isAgentnetHealth(h) && h.version === version) return true;
    } catch { /* not up yet */ }
    await Bun.sleep(intervalMs);
  } while (Date.now() < end);
  return false;
}

const gone = async (port: number, ms: number): Promise<boolean> => {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (listenerPid(port) === undefined) return true; await Bun.sleep(100); }
  return listenerPid(port) === undefined;
};

/** Foreground server: stop the recorded pid (SIGTERM, SIGKILL after killMs), wait for the port, start it again detached.
 *  Output goes to <data>/logs/server.log. Nothing is stopped unless the pid on the port is the recorded one. */
export async function restartForeground(c: ServiceCtx, killMs = 10_000): Promise<void> {
  const rec = c.data ? readLaunch(c.data) : null;
  if (!c.data || !rec) throw new Error("no launch record, cannot restart a foreground server");
  const pid = listenerPid(c.port);
  if (pid !== undefined) {
    if (pid !== rec.pid) throw new Error(`port ${c.port} is held by pid ${pid}, not the recorded server (pid ${rec.pid})`);
    try { process.kill(pid, "SIGTERM"); } catch { /* already gone */ }
    if (!(await gone(c.port, killMs))) {
      try { process.kill(pid, "SIGKILL"); } catch { /* already gone */ }
      if (!(await gone(c.port, 5_000))) throw new Error(`port ${c.port} is still in use after stopping pid ${pid}`);
    }
  }
  const plan = startPlan(rec);
  mkdirSync(join(c.data, "logs"), { recursive: true });
  const fd = openSync(join(c.data, "logs", "server.log"), "a");
  try { spawn(plan.cmd, plan.args, { cwd: plan.cwd, env: plan.env, detached: true, stdio: ["ignore", fd, fd] }).unref(); } finally { closeSync(fd); }
}

/** Stop the service and keep it stopped, so files it holds open can be replaced (a database put back after a failed update);
 *  the answer starts it again. launchd: the job is unloaded and loaded again, since KeepAlive would start it at once. */
export async function stopped(mode: Mode, port: number, run: Sh = sh, home = homedir()): Promise<() => void> {
  if (mode === "launchd") {
    const label = serviceLabel(), at = `gui/${uid()}`, file = /^\s*path = (.+)$/m.exec(run(["launchctl", "print", `${at}/${label}`]).out)?.[1]?.trim() ?? join(home, "Library", "LaunchAgents", `${label}.plist`);
    const r = run(["launchctl", "bootout", `${at}/${label}`]);
    if (r.code !== 0) throw new Error(`stop failed (launchd): ${r.out.split("\n")[0] ?? ""}`);
    if (!(await gone(port, 15_000))) { run(["launchctl", "bootstrap", at, file]); throw new Error(`port ${port} is still in use after the stop`); }
    return () => { const b = run(["launchctl", "bootstrap", at, file]); if (b.code !== 0) throw new Error(`start failed (launchd): ${b.out.split("\n")[0] ?? ""}`); };
  }
  if (mode === "systemd") {
    const r = run(["systemctl", "--user", "stop", serviceUnit()]);
    if (r.code !== 0) throw new Error(`stop failed (systemd): ${r.out.split("\n")[0] ?? ""}`);
    return () => { const b = run(["systemctl", "--user", "start", serviceUnit()]); if (b.code !== 0) throw new Error(`start failed (systemd): ${b.out.split("\n")[0] ?? ""}`); };
  }
  throw new Error(`cannot stop in ${mode} mode`);
}

export function manualRestart(mode: Mode): string {
  return mode === "launchd" ? `launchctl kickstart -k gui/${uid()}/${serviceLabel()}`
    : mode === "systemd" ? `systemctl --user restart ${serviceUnit()}` : "restart agentnet yourself (stop it and run agentnet serve)";
}

export function makeService(c: ServiceCtx): ServiceApi {
  return {
    detectMode: (pid) => detectMode(c, pid ?? listenerPid(c.port)),
    restart: (m) => (m === "foreground" ? restartForeground(c) : restart(m)),
    canRestartForeground: () => !!c.data && !!readLaunch(c.data),
    waitHealth: (v, ms) => waitHealth(c, v, ms),
    stopped: (m) => stopped(m, c.port),
  };
}
