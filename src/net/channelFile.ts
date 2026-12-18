// AGENT-1186: an agent with a file of its own (agents/<name>/setup.json) names its channel there: spec, state, env_file. A stop and
// start, restart or wake must use what the file says now, not what the row (agents.channel) and the saved command line (its `--settings`
// carries the state folder) kept from the spawn. Everything here is about that one change. An agent without a file, and one whose
// file names the channel it has, are not touched.
import { readFileSync } from "node:fs";
import { db } from "../core/db";
import { isAgentFile } from "./agentEnv";
import { envDefOf } from "./agentStart";
import { channelEnv, channelProblem, NO_CHANNEL, parseChannel, type Channel } from "./channels";
import { saveLaunch, getLaunch } from "./launchRecord";

const CHANNEL_FLAGS = ["--channels", "--dangerously-load-development-channels"];
export interface Wanted { /** The channel the file names now, when it is not the one the row has. */ next: Channel | null; /** Why it may not start with it. */ problem: string | null }
const str = (x: unknown) => (typeof x === "string" && x ? x : undefined);
const same = (a: Channel | null, b: Channel) => !!a && a.spec === b.spec && a.state === b.state && (a.env_file ?? "") === (b.env_file ?? "");
const rowChannel = (raw: string | null | undefined): Channel | null => { try { const c = raw ? JSON.parse(raw) as Channel : null; return c && typeof c.spec === "string" ? c : null; } catch { return null; } };

/** The channel the agent's own file names, or null: no file, no channel in it, or a file that cannot be read now. */
export function fileChannel(a: { env_def?: string | null }): Channel | null {
  const def = envDefOf(a.env_def)?.def; if (!def || !isAgentFile(def)) return null;
  try {
    const ch = (JSON.parse(readFileSync(def, "utf8")) as { channel?: Record<string, unknown> }).channel;
    const spec = str(ch?.spec), state = str(ch?.state); if (!spec || !state) return null;
    const env_file = str(ch?.env_file); return { spec, state, ...(env_file ? { env_file } : {}) };
  } catch { return null; }
}

/** What the next start of this agent uses. `waiting`: the agent's own old poller may still run (the start waits for it, channelTaken). */
export function channelWanted(a: { name: string; channel?: string | null; env_def?: string | null } | null | undefined, waiting = false): Wanted {
  if (!a) return { next: null, problem: null };
  const file = fileChannel(a); if (!file || same(rowChannel(a.channel), file)) return { next: null, problem: null };
  if (file.spec === NO_CHANNEL) return { next: file, problem: null };
  const others = db().query("SELECT name, channel FROM agents WHERE archived_at IS NULL AND channel IS NOT NULL AND name != ?").all(a.name) as { name: string; channel: string }[];
  const why = channelProblem(file, others, undefined, waiting);
  return why ? { next: null, problem: `${a.name}: its file names the channel ${file.spec} (${file.state}), and it cannot be used: ${why}. The old channel stays.` } : { next: file, problem: null };
}

/** `argv` with the channel in its `--settings` JSON: the state folder variable, and which channel plugin is on. Anything else stays. */
export function withChannelArgv(argv: string[], was: Channel | null, next: Channel): string[] {
  const i = argv.indexOf("--settings"); if (i < 0 || i + 1 >= argv.length) return argv;
  let s: Record<string, unknown>; try { const j: unknown = JSON.parse(argv[i + 1]!); if (!j || typeof j !== "object" || Array.isArray(j)) return argv; s = j as Record<string, unknown>; } catch { return argv; }
  const env = { ...(s.env && typeof s.env === "object" ? s.env as Record<string, unknown> : {}) };
  if (was && was.spec !== NO_CHANNEL && parseChannel(was.spec)) for (const k of Object.keys(channelEnv(was))) delete env[k];
  if (next.spec !== NO_CHANNEL) Object.assign(env, channelEnv(next));
  if (Object.keys(env).length) s.env = env; else delete s.env;
  if (s.enabledPlugins && typeof s.enabledPlugins === "object") s.enabledPlugins = Object.fromEntries(Object.keys(s.enabledPlugins).map((id) => [id, next.spec === `plugin:${id}`]));
  // the switch that loaded the old channel goes when the agent has none now: its server is not in the setup any more
  const gone = next.spec === NO_CHANNEL && was ? argv.findIndex((x, k) => CHANNEL_FLAGS.includes(x) && argv[k + 1] === was.spec) : -1;
  return argv.map((x, k) => (k === i + 1 ? JSON.stringify(s) : x)).filter((_, k) => gone < 0 || (k !== gone && k !== gone + 1));
}

/** Keep the new channel: the row, and the saved command line a later start reads. Call it after the start was made, so a refusal leaves the old record. */
export function keepChannel(id: string, was: Channel | null, next: Channel): void {
  db().run("UPDATE agents SET channel = ? WHERE id = ?", [JSON.stringify(next), id]);
  const l = getLaunch(id); if (l) saveLaunch({ ...l, argv: withChannelArgv(l.argv, was, next) });
}
export { rowChannel };
