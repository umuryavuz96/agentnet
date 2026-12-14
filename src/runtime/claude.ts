// The Claude Code adapter. It holds no logic of its own for starting, stopping, typing or reading a transcript: each call
// delegates to the function that did the work before the seam existed (agentRestart.ts, windows.ts, launch.ts, feed.ts).
// The transcript path is the exception: where Claude Code keeps a session's file is Claude's own rule, so the rule lives here.
// The pieces that are pure data mapping live here, moved from their callers: the usage keys, the price table, the account windows.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import PRICES from "../core/modelPrices.json";
import { readUsage } from "../net/claudeUsage";
import type { AccountState, Caps, Handle, ModelInfo, Runtime, Tok, Usage } from "./types";

/** The modules the adapter delegates to, loaded on the first call. A test hands in fakes; the real set is `claudeParts`. */
export interface ClaudeParts {
  agentRestart: () => Promise<Pick<typeof import("../net/agentRestart"), "startSession" | "stopSession" | "restartAgent" | "typeCommand" | "realDeps">>;
  windows: () => Promise<Pick<typeof import("../net/windows"), "interrupt">>;
  launch: () => Promise<Pick<typeof import("../net/launch"), "answerDialog">>;
  feed: () => Promise<Pick<typeof import("../net/feed"), "FeedParser">>;
}
export const claudeParts: ClaudeParts = {
  agentRestart: () => import("../net/agentRestart"),
  windows: () => import("../net/windows"),
  launch: () => import("../net/launch"),
  feed: () => import("../net/feed"),
};

export const CLAUDE_KIND = "claude-code";
const CAPS: Caps = { resume: true, interrupt: true, screen: true, permissions: true, mcp: true, plugin: true, channels: true, sleep: true, ownDir: true, transcript: true, accountWindows: true };

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);
/** Tokens of a transcript usage object: [in, out, cache read, cache write 5m, cache write 1h, 1]. A write with no split counts as 5m. */
function tokOf(u: Record<string, any>): Tok {
  const cc = u.cache_creation ?? {}, w5 = num(cc.ephemeral_5m_input_tokens), w1 = num(cc.ephemeral_1h_input_tokens), all = num(u.cache_creation_input_tokens);
  return [num(u.input_tokens), num(u.output_tokens), num(u.cache_read_input_tokens), w5 + w1 ? w5 : all, w5 + w1 ? w1 : 0, 1];
}

/** The price table: the file in AGENTNET_PRICES_FILE (costs.modelPrices) first, then the built-in rows. A bad file gives the built-in rows only. */
function claudeModels(extra = process.env.AGENTNET_PRICES_FILE): ModelInfo[] {
  let own: ModelInfo[] = [];
  try { if (extra) own = (JSON.parse(readFileSync(extra, "utf8")).models ?? []) as ModelInfo[]; } catch { /* bad file: built-ins only */ }
  return [...own, ...(PRICES as { models: ModelInfo[] }).models];
}

// ---------- which file is the agent's transcript ----------
// agent-config.ts is read at call time, not imported at the top: its imports reach runtime/index.ts, and a static import would make
// a cycle that fails when this file is the first to load (CLAUDE_KIND read before it is set).
const agentConfig = () => require("../net/agent-config") as typeof import("../net/agent-config");
export const claudeHome = () => process.env.AGENTNET_CLAUDE_HOME ?? join(homedir(), ".claude");
/** The transcript folder of a working dir; with an agent, inside that agent's own config dir when it runs on one (agent-config.ts). */
export const projectDir = (cwd: string, agent?: string | null) => join(agent ? agentConfig().configDirOf(agent) : claudeHome(), "projects", cwd.replace(/[^a-zA-Z0-9]/g, "-"));
/** The session's own transcript: status-row session -> its jsonl; else ~/.claude/sessions/<pid>.json -> session + cwd; else null.
 *  Never "the newest jsonl of the project folder": Claude Code writes a session's file only after its first prompt, and until
 *  then the newest file there is another session's (the one before a director reset, a hook's `claude -p`, a teammate). */
export function transcriptFor(a: { session: string | null; project: string | null; pid: number | null; name?: string }): string | null {
  const ok = (p: string) => (existsSync(p) ? p : null), who = a.name ?? null;
  const cwd = (who ? agentConfig().workDirOf(who) : undefined) ?? a.project;
  if (a.session && cwd) { const p = ok(join(projectDir(cwd, who), `${a.session}.jsonl`)); if (p) return p; }
  if (a.pid) {
    try {
      const j = JSON.parse(readFileSync(join(who ? agentConfig().configDirOf(who) : claudeHome(), "sessions", `${a.pid}.json`), "utf8")) as { sessionId?: string; cwd?: string };
      if (j.sessionId && j.cwd) return ok(join(projectDir(j.cwd, who), `${j.sessionId}.jsonl`));
    } catch { /* no pid file */ }
  }
  return null;
}

/** The .jsonl files under `<configDir>/projects`, oldest first by change time. One level below each project folder, or the whole tree when `nested`. */
export function transcriptFiles(configDir: string, o: { nested?: boolean } = {}): string[] {
  const base = join(configDir, "projects");
  try {
    const names = o.nested ? (readdirSync(base, { recursive: true }) as string[]) : readdirSync(base).flatMap((p) => { try { return readdirSync(join(base, p)).map((n) => join(p, n)); } catch { return []; } });
    return names.filter((n) => n.endsWith(".jsonl")).map((n) => join(base, n)).flatMap((f) => { try { return [{ f, m: statSync(f).mtimeMs }]; } catch { return []; } }).sort((a, b) => a.m - b.m).map((x) => x.f);
  } catch { return []; }
}

export function claudeRuntime(parts: ClaudeParts = claudeParts): Runtime {
  return {
    kind: CLAUDE_KIND,
    caps: CAPS,
    async start(spec) { const m = await parts.agentRestart(); return m.startSession(spec, m.realDeps); },
    async stop(h) { if (!h.pid) return false; const m = await parts.agentRestart(); return m.stopSession(h.session, h.pid, m.realDeps); },
    async restart(agent, o) { const m = await parts.agentRestart(); return m.restartAgent(agent, o.by, {}, o.host as "tmux" | "agentd" | undefined, o.force ?? false); },
    async send(h, msg) { const m = await parts.agentRestart(); return m.typeCommand(h.agent, msg.text); },
    async interrupt(h) { const m = await parts.windows(); return m.interrupt(h.session); },
    async answer(choice) { const m = await parts.launch(); return m.answerDialog(choice); },
    async history(h, o) {
      const path = transcriptFor({ session: h.conversation, project: h.project, pid: h.pid, name: h.agent });
      if (!path) return [];
      const f = await parts.feed(), p = new f.FeedParser(path, h.agent); p.update();
      return p.recent(o?.max);
    },
    transcriptPath: (h) => transcriptFor({ session: h.conversation, project: h.project, pid: h.pid, name: h.agent }),
    transcriptDir: (project, agent) => projectDir(project, agent),
    transcriptFile: (dir, conversation) => join(dir, `${conversation}.jsonl`),
    transcriptFiles,
    usage(raw): Usage {
      const n = (k: string) => (typeof raw[k] === "number" && Number.isFinite(raw[k]) ? (raw[k] as number) : 0);
      return { input: n("input_tokens"), output: n("output_tokens"), cacheRead: n("cache_read_input_tokens"), cacheWrite: n("cache_creation_input_tokens"), turns: 1 };
    },
    // TurnEnded usage keeps the 5m/1h cache-write split flat; a transcript keeps it under cache_creation.
    tokens(raw, source = "transcript") {
      return tokOf(source === "event" ? { ...raw, cache_creation: { ephemeral_5m_input_tokens: raw.ephemeral_5m_input_tokens, ephemeral_1h_input_tokens: raw.ephemeral_1h_input_tokens } } : raw);
    },
    models: () => claudeModels(),
    account(now): AccountState { return readUsage(now); },
  };
}

export type { Handle };
