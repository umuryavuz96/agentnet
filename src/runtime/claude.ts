// The Claude Code adapter. It holds no logic of its own for starting, stopping, typing or reading a transcript: each call
// delegates to the function that did the work before the seam existed (agentRestart.ts, windows.ts, launch.ts, feed.ts).
// The pieces that are pure data mapping live here, moved from their callers: the usage keys, the price table, the account windows.
import { readFileSync } from "node:fs";
import PRICES from "../core/modelPrices.json";
import { readUsage } from "../net/claudeUsage";
import type { AccountState, Caps, Handle, ModelInfo, Runtime, Tok, Usage } from "./types";

/** The modules the adapter delegates to, loaded on the first call. A test hands in fakes; the real set is `claudeParts`. */
export interface ClaudeParts {
  agentRestart: () => Promise<Pick<typeof import("../net/agentRestart"), "startSession" | "stopSession" | "restartAgent" | "typeCommand" | "realDeps">>;
  windows: () => Promise<Pick<typeof import("../net/windows"), "interrupt">>;
  launch: () => Promise<Pick<typeof import("../net/launch"), "answerDialog">>;
  feed: () => Promise<Pick<typeof import("../net/feed"), "transcriptFor" | "FeedParser">>;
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
      const f = await parts.feed(), path = f.transcriptFor({ session: h.conversation, project: h.project, pid: h.pid, name: h.agent });
      if (!path) return [];
      const p = new f.FeedParser(path, h.agent); p.update();
      return p.recent(o?.max);
    },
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
