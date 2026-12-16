// The Claude Code adapter. Start, stop, restart, the start dialog and the feed delegate to the function that did the work before the
// seam existed (agentRestart.ts, launch.ts, feed.ts). Typing, interrupting and answering a prompt are here, on the tmux helpers of terminal.ts.
// The transcript path is the exception: where Claude Code keeps a session's file is Claude's own rule, so the rule lives here.
// The pieces that are pure data mapping live here, moved from their callers: the usage keys, the price table, the account windows.
import { PERMISSION_MODE_VIEWS } from "./permissionModes";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import PRICES from "../core/modelPrices.json";
import { readUsage } from "./claudeUsage";
import { refreshUsage } from "./claudeUsageApi";
import { developmentAsk, pressPermission } from "./paneDialog";
import type { AgentDeps } from "../net/agentRestart";
import { bin as claudeBin, claudeCommand, launch, transcriptSlug } from "./claudeStart";
import { firstUrl, plain, type Connect, type PastePrompts } from "./connect";
import { defaultConfigDir } from "../core/layout";
import { CONFIG_DIR_ENV } from "./claudeEnv";
import { claudeJsonPath, preAnswerProject } from "./claude-trust";
import { look } from "./claudeLive";
import { press, screen, sessionTarget, typeText, wait } from "./terminal";
import type { AccountState, Caps, Handle, Mark, ModelInfo, Runtime, Tok, Usage } from "./types";
import { CLAUDE_SETUP } from "./setup";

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

/** How the owner connects Claude (connect.ts): the folder is the owner's own Claude config folder (the one the CLI reads), never an agent's.
 *  The status reads only `loggedIn` and `authMethod` of `claude auth status --json`: no e-mail, no org, no token.
 *  No Disconnect: a sign-out would sign every Claude agent out. */
/** `claude auth login` 2.1.346 (strings of its binary): after the code it asks nothing. It ends with "Login successful." or with a refusal:
 *  "That code wasn't accepted. It may be incomplete, expired, already used, or from an earlier sign-in attempt." (AuthCodeRefusedError),
 *  "Failed to start OAuth callback server", "No authorization code received", "Invalid state parameter". No numbered prompt: `choice` never matches. */
const CLAUDE_PROMPTS: PastePrompts = {
  noun: "Option",
  choice: /(?!)/,
  choices: () => [],
  refused: /(That code wasn't accepted[^\n]*|Failed to start OAuth callback server[^\n]*|No authorization code received[^\n]*|Invalid state parameter[^\n]*)/,
};
export const claudeConnect: Connect = {
  kind: CLAUDE_KIND,
  label: "Claude",
  method: { kind: "paste-code", label: "Sign in with Claude", hint: "A sign-in page opens in your browser. Copy the code it shows and paste it here." },
  sharedHome: true,
  home: () => process.env[CONFIG_DIR_ENV] || defaultConfigDir(homedir()),
  env: () => ({}),
  status: {
    argv: (env) => [claudeBin(env), "auth", "status", "--json"],
    parse: (out) => {
      try {
        const j = JSON.parse(out) as { loggedIn?: unknown; authMethod?: unknown };
        if (j.loggedIn === true) return { connected: true, account: typeof j.authMethod === "string" ? (/^[A-Za-z0-9 _.-]{1,40}$/.exec(j.authMethod)?.[0] ?? "Signed in") : "Signed in" };
        if (j.loggedIn === false) return { connected: false, account: null };
      } catch { /* not JSON */ }
      return { connected: null, account: null };
    },
  },
  paste: { argv: (env) => [claudeBin(env), "auth", "login"], localBrowser: { argv: (env) => [claudeBin(env), "auth", "login"], hint: "A sign-in page opens in a browser on this Mac. Sign in there." }, parse: (screen) => { const s = plain(screen), at = s.search(/visit:/i); return at < 0 ? null : firstUrl(s.slice(at)); }, prompts: CLAUDE_PROMPTS }, // "If the browser didn't open, visit:" then the link; it reads the code on stdin
  disconnect: false,
};

/** The permission mode the footer of the pane shows. No mode line: the default mode. */
export function modeOf(shown: string): string {
  const foot = shown.replace(ANSI, "").split("\n").slice(-4).join("\n").toLowerCase();
  return /bypass permissions on/.test(foot) ? "bypassPermissions" : /accept edits on/.test(foot) ? "acceptEdits" : /plan mode on/.test(foot) ? "plan" : /auto mode on/.test(foot) ? "auto" : "default";
}
const MODE_PRESSES = PERMISSION_MODE_VIEWS.length; // one full cycle at most: the modes of the list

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
const CAPS: Caps = { resume: true, interrupt: true, screen: true, permissions: true, mcp: true, plugin: true, channels: true, sleep: true, ownDir: true, transcript: true, accountWindows: true, process: true, settingsHooks: true };

/** The mark of the maker of Claude models: one path, drawn by the web (VendorMark.vue). */
export const CLAUDE_MARK: Mark = { viewBox: "0 0 24 24", paths: [{ d: "m4.7144 15.9555 4.7174-2.6471.079-.2307-.079-.1275h-.2307l-.7893-.0486-2.6956-.0729-2.3375-.0971-2.2646-.1214-.5707-.1215-.5343-.7042.0546-.3522.4797-.3218.686.0608 1.5179.1032 2.2767.1578 1.6514.0972 2.4468.255h.3886l.0546-.1579-.1336-.0971-.1032-.0972L6.973 9.8356l-2.55-1.6879-1.3356-.9714-.7225-.4918-.3643-.4614-.1578-1.0078.6557-.7225.8803.0607.2246.0607.8925.686 1.9064 1.4754 2.4893 1.8336.3643.3035.1457-.1032.0182-.0728-.164-.2733-1.3539-2.4467-1.445-2.4893-.6435-1.032-.17-.6194c-.0607-.255-.1032-.4674-.1032-.7285L6.287.1335 6.6997 0l.9957.1336.419.3642.6192 1.4147 1.0018 2.2282 1.5543 3.0296.4553.8985.2429.8318.091.255h.1579v-.1457l.1275-1.706.2368-2.0947.2307-2.6957.0789-.7589.3764-.9107.7468-.4918.5828.2793.4797.686-.0668.4433-.2853 1.8517-.5586 2.9021-.3643 1.9429h.2125l.2429-.2429.9835-1.3053 1.6514-2.0643.7286-.8196.85-.9046.5464-.4311h1.0321l.759 1.1293-.34 1.1657-1.0625 1.3478-.8804 1.1414-1.2628 1.7-.7893 1.36.0729.1093.1882-.0183 2.8535-.607 1.5421-.2794 1.8396-.3157.8318.3886.091.3946-.3278.8075-1.967.4857-2.3072.4614-3.4364.8136-.0425.0304.0486.0607 1.5482.1457.6618.0364h1.621l3.0175.2247.7892.522.4736.6376-.079.4857-1.2142.6193-1.6393-.3886-3.825-.9107-1.3113-.3279h-.1822v.1093l1.0929 1.0686 2.0035 1.8092 2.5075 2.3314.1275.5768-.3218.4554-.34-.0486-2.2039-1.6575-.85-.7468-1.9246-1.621h-.1275v.17l.4432.6496 2.3436 3.5214.1214 1.0807-.17.3521-.6071.2125-.6679-.1214-1.3721-1.9246L14.38 17.959l-1.1414-1.9428-.1397.079-.674 7.2552-.3156.3703-.7286.2793-.6071-.4614-.3218-.7468.3218-1.4753.3886-1.9246.3157-1.53.2853-1.9004.17-.6314-.0121-.0425-.1397.0182-1.4328 1.9672-2.1796 2.9446-1.7243 1.8456-.4128.164-.7164-.3704.0667-.6618.4008-.5889 2.386-3.0357 1.4389-1.882.929-1.0868-.0062-.1579h-.0546l-6.3385 4.1164-1.1293.1457-.4857-.4554.0608-.7467.2307-.2429 1.9064-1.3114Z", fill: "#D97757" }] };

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
    mark: CLAUDE_MARK,
    maker: "anthropic",
    caps: CAPS, ...CLAUDE_SETUP,
    cmd: claudeCommand,
    connect: claudeConnect,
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
      if (shown === null || !/Esc to cancel/i.test(shown)) return { ok: false, reason: "no-prompt" };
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
    startModes: () => PERMISSION_MODE_VIEWS,
    // Model and effort: the CLI's own /model and /effort, typed into the session between turns (Claude Code queues a line typed mid-turn until the turn ends).
    // Mode has no slash command: Shift+Tab presses go through setMode until the footer shows it.
    liveSettings: { mode: true, model: true, effort: true },
    async liveType(h, key, line) {
      const t = targetOf(h), shown = screen(t, { codes: true });
      if (shown === null || !inputReady(shown)) return { ok: false, reason: `${h.agent}'s terminal shows a dialog or typed text, so nothing was typed. Open its window.` };
      const before = screen(t, { history: 2000 });
      if (before === null || !typeText(t, line)) return { ok: false, reason: "tmux refused the command." };
      await wait(MENU_MS);
      if (!press(t, ["Enter"])) return { ok: false, reason: "tmux refused the keys." };
      return look(t, key, line.slice(line.indexOf(" ") + 1), before);
    },
    async setMode(h, mode) {
      const t = targetOf(h), read = () => { const s = screen(t, { codes: true }); return s === null ? null : { ready: inputReady(s), mode: modeOf(s) }; };
      let now = read();
      if (!now) return { ok: false, reason: "tmux refused to show the session" };
      if (now.mode === mode) return { ok: true };
      if (!now.ready) return { ok: false, reason: `${h.agent}'s terminal shows a dialog or typed text, so no key was pressed.` };
      const start = now.mode; // one full cycle: stop when the footer is back at the mode it began with (the cap is for a footer that never changes)
      for (let i = 0; i < MODE_PRESSES; i++) { if (!press(t, ["BTab"])) return { ok: false, reason: "tmux refused the keys." }; await wait(MENU_MS); now = read(); if (now?.mode === mode || now?.mode === start) break; }
      return now?.mode === mode ? { ok: true } : { ok: false, reason: `The mode ${mode} did not show after one full cycle of Shift+Tab. Claude Code may not offer it in this session.` };
    },
    liveVia: "terminal",
    liveWire(p) {
      const w: Record<string, string> = {}, safe = /^[A-Za-z0-9._:[\]-]+$/;
      for (const [k, v] of [["model", p.model], ["effort", p.effort]] as const) {
        if (!v) continue;
        if (!safe.test(v)) return { ok: false, reason: `${k} ${JSON.stringify(v)} has characters a command cannot carry` };
        w[k] = `/${k} ${v}`;
      }
      if (p.mode) w.mode = p.mode; // a start mode of the list (the route checked it); setMode presses the keys
      return { ok: true, wire: w };
    },
    tokenAccounts: { setupHint: "claude setup-token", signin: {
      argv: (env) => [claudeBin(env), "setup-token"],
      env: (dir) => ({ HOME: dir, [CONFIG_DIR_ENV]: dir, BROWSER: "/usr/bin/false" }),
      link: (screen) => firstUrl(screen),
      needsCode: (screen) => /paste\s+code\s+here/i.test(screen),
      token: (screen) => /\bsk-ant-oat01-[A-Za-z0-9_-]+\b/.exec(screen)?.[0] ?? null,
      hint: "Sign in with the account you want here. If this browser is signed in to another account, open the link in a private window.",
    } },
    priceDoc: () => (PRICES as { _doc?: string })._doc ?? null,
    async refreshAccount(ids): Promise<void> { await Promise.all([...new Set(["main", ...(ids ?? [])])].map((account) => refreshUsage({ account }))); },
    account(now, id): AccountState { return readUsage(now, undefined, id); },
  };
}

export type { Handle };
