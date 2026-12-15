// The Claude Code adapter. Start, stop, restart, the start dialog and the feed delegate to the function that did the work before the
// seam existed (agentRestart.ts, launch.ts, feed.ts). Typing, interrupting and answering a prompt are here, on the tmux helpers of terminal.ts.
// The transcript path is the exception: where Claude Code keeps a session's file is Claude's own rule, so the rule lives here.
// The pieces that are pure data mapping live here, moved from their callers: the usage keys, the price table, the account windows.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import PRICES from "../core/modelPrices.json";
import { readUsage } from "./claudeUsage";
import { developmentAsk, pressPermission } from "./paneDialog";
import type { AgentDeps } from "../net/agentRestart";
import { claudeCommand, launch, transcriptSlug } from "./claudeStart";
import { claudeJsonPath, preAnswerProject } from "./claude-trust";
import { press, screen, sessionTarget, typeText, wait } from "./terminal";
import type { AccountState, Caps, Handle, ModelInfo, Runtime, Tok, Usage } from "./types";

/** The modules the adapter delegates to, loaded on the first call. A test hands in fakes; the real set is `claudeParts`. */
export interface ClaudeParts {
  agentRestart: () => Promise<Pick<typeof import("../net/agentRestart"), "startSession" | "stopSession" | "restartAgent" | "realDeps">>;
  launch: () => Promise<Pick<typeof import("../net/launch"), "answerDialog">>;
  feed: () => Promise<Pick<typeof import("../net/feed"), "FeedParser">>;
}
export const claudeParts: ClaudeParts = {
  agentRestart: () => import("../net/agentRestart"),
  launch: () => import("../net/launch"),
  feed: () => import("../net/feed"),
};

export const CLAUDE_KIND = "claude-code";

const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;
/** Does the pane (`capture-pane -e`) show an empty input box? Keys typed over a dialog would answer it, and over a draft
 *  would send it. Dim text in the box is Claude Code's own hint. */
export function inputReady(screen: string): boolean {
  const lines = screen.split("\n"), bare = (l = "") => l.replace(ANSI, "");
  for (let i = lines.length - 2; i > 0; i--) {
    if (!bare(lines[i]).startsWith("❯")) continue;
    const typed = bare(lines[i]!.replace(/\x1b\[2m.*?(\x1b\[(0|22)?m|$)/g, "")).slice(1).trim();
    return !typed && bare(lines[i - 1]).startsWith("───") && bare(lines[i + 1]).startsWith("───");
  }
  return false;
}
const targetOf = (h: Handle): string => h.terminal ?? sessionTarget(h.session);
/** The time Claude Code gets to redraw a dialog after a key. */
const PRESS_PAUSE_MS = 250;
/** The command menu opens first: the Enter that runs a typed command waits for it. */
const MENU_MS = 300;
const CAPS: Caps = { resume: true, interrupt: true, screen: true, permissions: true, mcp: true, plugin: true, channels: true, sleep: true, ownDir: true, transcript: true, accountWindows: true, process: true };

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
  return [...own, ...(PRICES as { models: ModelInfo[] }).models].map((m) => ({ vendor: "anthropic", ...m })); // the adapter says who made its models
}

// ---------- which file is the agent's transcript ----------
// agent-config.ts is read at call time, not imported at the top: its imports reach runtime/index.ts, and a static import would make
// a cycle that fails when this file is the first to load (CLAUDE_KIND read before it is set).
const agentConfig = () => require("../net/agent-config") as typeof import("../net/agent-config");
export const claudeHome = () => process.env.AGENTNET_CLAUDE_HOME ?? join(homedir(), ".claude");
/** The transcript folder of a working dir; with an agent, inside that agent's own config dir when it runs on one (agent-config.ts). */
export const projectDir = (cwd: string, agent?: string | null) => join(agent ? agentConfig().configDirOf(agent) : claudeHome(), "projects", transcriptSlug(cwd));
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
    dirs: { agent: "claude", home: "config" },
    label: "Claude Code",
    caps: CAPS,
    cmd: claudeCommand,
    launch,
    prepareConfig: (agent, setup) => agentConfig().prepareConfig(agent, setup),
    beforeStart(spec) {
      const tr = preAnswerProject(spec.cwd, { file: claudeJsonPath(spec.env), ...(spec.backupDir ? { backupDir: spec.backupDir } : {}) });
      return tr.error ? { error: tr.error } : {};
    },
    env: (spec): Record<string, string> => (spec.contextWindow ? { CLAUDE_CODE_AUTO_COMPACT_WINDOW: `${Math.round(spec.contextWindow / 1000)}k` } : {}),
    async start(spec, deps) { const m = await parts.agentRestart(); return m.startSession(spec, (deps as AgentDeps | undefined) ?? m.realDeps); },
    async stop(h, deps) { if (!h.pid) return false; const m = await parts.agentRestart(); return m.stopSession(h.session, h.pid, (deps as AgentDeps | undefined) ?? m.realDeps); },
    async restart(agent, o) { const m = await parts.agentRestart(); return m.restartAgent(agent, o.by, {}, o.host as "tmux" | "agentd" | undefined, o.force ?? false); },
    async send(h, msg) {
      const t = targetOf(h), shown = screen(t, { codes: true });
      if (shown === null || !inputReady(shown)) return { ok: false, code: "input-busy", detail: `${h.agent}'s terminal shows a dialog or typed text, so nothing was typed. Open its window.` };
      const typed = typeText(t, msg.text);
      await wait(MENU_MS);
      if (!typed || !press(t, ["Enter"])) return { ok: false, code: "failed", detail: "tmux refused the keys." };
      return { ok: true, session: h.session };
    },
    // One Escape interrupts the turn (a second would open Claude Code's rewind menu).
    async interrupt(h) { return press(targetOf(h), ["Escape"]); },
    async answer(choice) { const m = await parts.launch(); return m.answerDialog(choice); },
    answerPermission(h, hash, n) {
      const t = targetOf(h);
      return pressPermission(hash, n, { capture: () => screen(t, { history: 2000 }) ?? "", keys: (k) => { press(t, k); }, pause: () => Bun.sleepSync(PRESS_PAUSE_MS) });
    },
    refusePermission(h) {
      const t = targetOf(h), shown = screen(t);
      if (shown === null || !/Esc to cancel/.test(shown)) return { ok: false, reason: "no-prompt" };
      return press(t, ["Escape"]) ? { ok: true } : { ok: false, reason: "refused" };
    },
    confirmStart(h) {
      const t = sessionTarget(h.session), shown = screen(t);
      return shown !== null && developmentAsk(shown) && press(t, ["Enter"]);
    },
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
    priceDoc: () => (PRICES as { _doc?: string })._doc ?? null,
    account(now): AccountState { return readUsage(now); },
  };
}

export type { Handle };
