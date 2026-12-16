// An agent with its own channel (a chat bot): it runs one channel server, which polls for messages, and nobody else may poll with
// the same state folder or token. Everything here comes from the channel's name, by the convention the channel plugins share:
// the folder is in <NAME>_STATE_DIR, the token is the line <NAME>_BOT_TOKEN of <folder>/.env, the poller writes its pid to <folder>/bot.pid.
import { readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { alive, sameProcess } from "./liveness";
import { claudeConfigDir } from "../runtime/statusLineSettings";
import { parentOf } from "./windows";

/** The `channel` column of an agent: the spec and the state folder it was spawned with, and the env file that is read at every start. */
export interface Channel { spec: string; state: string; env_file?: string }
export const POLLER_FILE = "bot.pid";
/** The spec of an agent that only has its own folder: other programs or its boss talk to it, and it polls nothing. */
export const NO_CHANNEL = "none";

const json = (f: string): any => { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return null; } };
const text = (f: string): string => { try { return readFileSync(f, "utf8"); } catch { return ""; } };

/** `plugin:<name>@<marketplace>` (a channel plugin) or `server:<name>` (an MCP server of the folder); null for anything else. */
export function parseChannel(spec: string): { kind: "plugin"; name: string; plugin: string } | { kind: "server"; name: string } | null {
  const m = /^(?:plugin:(([\w.-]+)@[\w.-]+)|server:([\w.-]+))$/.exec(spec);
  return !m ? null : m[1] ? { kind: "plugin", name: m[2]!, plugin: m[1] } : { kind: "server", name: m[3]! };
}
const prefix = (spec: string) => (parseChannel(spec)?.name ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "_");
export const tokenVar = (spec: string) => `${prefix(spec)}_BOT_TOKEN`;
export const channelEnv = (c: Channel): Record<string, string> => ({ [`${prefix(c.spec)}_STATE_DIR`]: c.state });
/** What an env file may never set for the agent: a token or a folder of another bot there would win over its own. */
export const channelVars = (spec: string): string[] => spec === NO_CHANNEL ? [] : [tokenVar(spec), `${prefix(spec)}_STATE_DIR`];

/** The variables an env file sets, as the shell reads it. agentnet's own names are never taken from it. */
export function readEnvFile(file: string, env: Record<string, string | undefined> = process.env): Record<string, string> {
  const r = Bun.spawnSync(["/bin/bash", "-c", 'set -a; . "$1" >/dev/null; /usr/bin/env -0', "env-file", file], { env: { HOME: env.HOME ?? "", PATH: env.PATH ?? "" }, stderr: "ignore" });
  return Object.fromEntries(new TextDecoder().decode(r.stdout).split("\0").flatMap((line) => { const i = line.indexOf("="), k = line.slice(0, i); return i > 0 && !/^(AGENTNET_.*|PWD|OLDPWD|SHLVL|_)$/.test(k) ? [[k, line.slice(i + 1)]] : []; }));
}

/** What the agent starts with now: its env file is read again at every start (as the launcher does: the shell reads it), minus what is the channel's own. */
export function withChannelEnv(c: Channel, env: Record<string, string>): Record<string, string> {
  const out = { ...env, ...(c.env_file ? readEnvFile(c.env_file, env) : {}) };
  for (const k of channelVars(c.spec)) delete out[k];
  return { ...out, ...channelEnv(c) };
}

const installPath = (plugin: string, configDir: string): string | null => json(join(configDir, "plugins", "installed_plugins.json"))?.plugins?.[plugin]?.[0]?.installPath ?? null;
/** The name Claude Code gives the channel's MCP server (`/mcp reconnect <name>`). */
export function channelServer(spec: string, configDir = claudeConfigDir()): string {
  const c = parseChannel(spec)!; if (c.kind === "server") return c.name;
  const dir = installPath(c.plugin, configDir);
  const servers = dir ? json(join(dir, ".mcp.json"))?.mcpServers ?? json(join(dir, ".claude-plugin", "plugin.json"))?.mcpServers : null;
  return `plugin:${c.name}:${Object.keys(servers ?? {})[0] ?? c.name}`;
}

const tokenOf = (spec: string, state: string): string => new RegExp(`^\\s*(?:export\\s+)?${tokenVar(spec)}=(.*)$`, "m").exec(text(join(state, ".env")))?.[1]!.trim().replace(/^(["'])(.*)\1$/, "$2") ?? "";
export const hasToken = (c: Channel): boolean => tokenOf(c.spec, c.state) !== "";

/** The live process that uses a state folder: any `*.pid` file in it whose process started before the file was written (a later one got the
 *  number by chance). A poller whose claude is gone is not a holder: the next poller ends it. */
export function holderOf(state: string, ppid: (p: number) => number | null = parentOf): { pid: number; file: string } | null {
  let files: string[]; try { files = readdirSync(state).filter((f) => f.endsWith(".pid")); } catch { return null; }
  for (const file of files) {
    const pid = Number(text(join(state, file)).trim()); if (!(pid > 1) || !alive(pid)) continue;
    let at: number; try { at = statSync(join(state, file)).mtimeMs; } catch { continue; }
    if (!sameProcess(pid, at)) continue;
    if (file === POLLER_FILE) { const up = ppid(pid); if (up === 1 || (up !== null && ppid(up) === 1)) continue; }
    return { pid, file };
  }
  return null;
}

const real = (p: string) => { try { return realpathSync(p); } catch { return p; } };
const isDir = (p: string) => { try { return statSync(p).isDirectory(); } catch { return false; } };
const isFile = (p: string) => { try { return statSync(p).isFile(); } catch { return false; } };
/** The channel an agent polls, or null: none. */
export const channelOf = (raw: string | null | undefined): Channel | null => { try { const c = raw ? JSON.parse(raw) as Channel : null; return c?.spec === NO_CHANNEL ? null : c; } catch { return null; } };

/** Why an agent may not start with this channel, or null. `others`: the agents that still exist. No answer holds a token.
 *  `waiting`: the agent's own old poller may still run; the caller waits for it (agentRestart.ts channelTaken), so the folder's holder is not a reason now. */
export function channelProblem(c: Channel, others: { name: string; channel: string | null }[], configDir = claudeConfigDir(), waiting = false): string | null {
  if (c.spec === NO_CHANNEL) return null;
  const spec = parseChannel(c.spec);
  if (!spec) return `channel ${c.spec}: give plugin:<name>@<marketplace>, server:<name> or none`;
  if (!isAbsolute(c.state)) return "the channel's state folder must be a full path";
  if (!isDir(c.state)) return `no state folder ${c.state}`;
  if (spec.kind === "plugin" && !installPath(spec.plugin, configDir)) return `channel plugin ${spec.plugin} is not installed`;
  if (c.env_file && (!isAbsolute(c.env_file) || !isFile(c.env_file))) return `no env file ${c.env_file} (give its full path)`;
  const token = tokenOf(c.spec, c.state); if (!token) return `no ${tokenVar(c.spec)} in ${join(c.state, ".env")}`;
  const here = real(c.state), held = holderOf(here);
  if (held && !waiting) return `a live process uses ${c.state} (${held.file}: pid ${held.pid}). Stop it first: two pollers on one bot lose messages`;
  const taken = others.map((o) => ({ name: o.name, c: channelOf(o.channel) })).filter((o) => o.c);
  const same = taken.find((o) => real(o.c!.state) === here); if (same) return `agent ${same.name} has the channel folder ${c.state}`;
  const beside = (() => { try { return readdirSync(dirname(here)).map((n) => join(dirname(here), n)); } catch { return []; } })();
  for (const dir of new Set([...beside, ...taken.map((o) => real(o.c!.state))]))
    if (dir !== here && tokenOf(c.spec, dir) === token && holderOf(dir)) return `a live process polls the same token from ${dir}. Stop it first: two pollers on one bot lose messages`;
  return null;
}
