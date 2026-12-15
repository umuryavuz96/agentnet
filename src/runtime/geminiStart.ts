// The Gemini adapter's process side (G2+G3 of docs/plans/codex-gemini-adapters.md §4.3): the config folder of one agent, the start
// in agentd, the idle nudge and the interrupt. The command line itself is in gemini.ts; the start steps that every terminal adapter
// shares (script, session, wait for hello) stay in net/agentRestart.ts, which this file calls.
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { useAgentd } from "../agentd/host";
import { ROOT } from "../core/config";
import { bridgeDir, pluginPackageDir, providerDir } from "../core/layout";
import { installGeminiExtension, renderPackage } from "./bridgeInstall";
import { press, screen, sessionTarget, typeText } from "./terminal";
import type { ConfigSetup, Handle, Prepared, SendResult, StartResult, StartSpec } from "./types";

export const GEMINI_KIND = "gemini";
/** The fixed text typed into an idle session. The message itself reaches the model through the BeforeAgent hook (plan §3). */
export const NUDGE = "agentnet: new message";
const KEY_ENV = "GEMINI_API_KEY", HOME_ENV = "GEMINI_CLI_HOME";
const ACCOUNT_RE = /^[a-z0-9-]{1,32}$/;

/** Gemini's approval mode for an agentnet permission mode. The gate is the BeforeTool hook, so `default` stays the base. */
export function approvalMode(permissionMode: string | null | undefined): string {
  return permissionMode === "bypassPermissions" ? "yolo" : permissionMode === "acceptEdits" ? "auto_edit" : "default";
}
/** The Gemini home of one agent (the folder that holds `.gemini/`, the value of GEMINI_CLI_HOME). */
export const homeOf = (agent: string): string => providerDir(agent, GEMINI_KIND);
/** Where an account keeps a Google sign-in: a GEMINI_CLI_HOME that holds `.gemini/oauth_creds.json` (plan §11.5). */
export const accountCreds = (account: string | null | undefined): string => join(ROOT, "accounts", `gemini-${ACCOUNT_RE.test(account ?? "") ? account : "main"}`, ".gemini", "oauth_creds.json");

/** Where an account keeps an API key: the file `key` (0600) in the account folder that Connections writes. */
export const accountKeyFile = (account: string | null | undefined): string => join(ROOT, "accounts", `gemini-${ACCOUNT_RE.test(account ?? "") ? account : "main"}`, "key");
/** The API key of an agent: the connected account's key file first, else the service environment. Empty when there is none. Never logged or stored. */
export function apiKey(account: string | null | undefined, env: Record<string, string | undefined> = process.env): string {
  try { const k = readFileSync(accountKeyFile(account), "utf8").trim(); if (k) return k; } catch { /* no key file */ }
  return env[KEY_ENV] ?? "";
}

const readJson = (f: string): Record<string, any> => { try { const j = JSON.parse(readFileSync(f, "utf8")); return j && typeof j === "object" && !Array.isArray(j) ? j : {}; } catch { return {}; } };
const merge = (a: Record<string, any>, b: Record<string, any>): Record<string, any> => {
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) out[k] = v && typeof v === "object" && !Array.isArray(v) && out[k] && typeof out[k] === "object" ? merge(out[k], v) : v;
  return out;
};

/** Make or refresh the Gemini home of an agent: `.gemini/settings.json` (model, auth type, no retention sweep, the context file), the
 *  Google sign-in copied in when the account has one (never linked: Gemini rewrites the file on refresh), else the API key from the
 *  environment. The key is never written to a file. The extension (MCP, hooks, GEMINI.md) is installed by `ensureExtension` at start. */
export function prepareConfig(agent: string, setup: ConfigSetup, env: Record<string, string | undefined> = process.env): Prepared {
  const home = homeOf(agent), dot = join(home, ".gemini"), account = setup.account || "main";
  mkdirSync(dot, { recursive: true, mode: 0o700 }); chmodSync(home, 0o700); chmodSync(dot, 0o700);
  const creds = accountCreds(account), target = join(dot, "oauth_creds.json");
  let kind: "oauth" | "key" | "none" = "none";
  if (existsSync(creds)) { copyFileSync(creds, target); chmodSync(target, 0o600); kind = "oauth"; }
  else if (apiKey(account, env)) kind = "key";
  // no sign-in and no key: the CLI would wait on its own Google sign-in screen forever; the start fails and the row says why
  if (kind === "none") throw new Error(`Gemini is not connected for account ${account}: enter an API key or sign in on Connections`);
  const file = join(dot, "settings.json");
  const ours: Record<string, any> = {
    general: { checkpointing: { enabled: false }, sessionRetention: { enabled: false } },
    context: { fileName: ["GEMINI.md"] },
    mcp: { allowed: ["agentnet"] }, // the agentnet tools never ask: an extension's `trust` counts only in a trusted folder, mcp.allowed is a policy rule
    security: { auth: { selectedType: kind === "key" ? "gemini-api-key" : "oauth-personal" } },
    ...(setup.model ? { model: { name: setup.model } } : {}),
  };
  writeFileSync(file, JSON.stringify(merge(readJson(file), ours), null, 2) + "\n", { mode: 0o600 });
  return { dir: home, own: true, account, kind, ...(kind === "key" ? { env: KEY_ENV } : {}), ...(kind === "oauth" ? { file: target } : {}), enabled: [], mcpServers: ["agentnet"] };
}

/** Install the agentnet extension into the agent's home when it is not there yet (the CLI install runs twice as long as a start). */
const FILES = ["gemini-extension.json", join("hooks", "hooks.json")];
const REPO = join(import.meta.dir, "..", "..");
/** The installed extension has the manifest and hooks this checkout renders now (a changed package takes effect at the next start). */
function upToDate(home: string): boolean {
  const have = join(home, ".gemini", "extensions", "agentnet"), want = join(home, "agentnet-bridge", "gemini-check");
  if (!existsSync(join(have, FILES[0]!))) return false;
  renderPackage(pluginPackageDir(REPO, "gemini"), want, { bun: process.execPath, bridge: bridgeDir(REPO) });
  try { return FILES.every((f) => readFileSync(join(have, f), "utf8") === readFileSync(join(want, f), "utf8")); } catch { return false; }
  finally { rmSync(want, { recursive: true, force: true }); }
}
export async function ensureExtension(home: string, deps: { geminiBin?: string } = {}): Promise<void> {
  if (upToDate(home)) return;
  const geminiBin = deps.geminiBin ?? process.env.AGENTNET_GEMINI_BIN; // a scratch service names its own program
  await installGeminiExtension(home, undefined, geminiBin ? { geminiBin } : {});
}

/** The environment of a Gemini start: the record's variables, the agent's own home, the key of the connected account (else the service environment). A start has no browser. */
export function startEnv(spec: Pick<StartSpec, "name" | "tokenFile" | "launch">, env: Record<string, string | undefined> = process.env, account: string | null = null): Record<string, string> {
  const out: Record<string, string> = { ...spec.launch.env, AGENTNET_AGENT: spec.name, AGENTNET_TOKEN_FILE: spec.tokenFile, [HOME_ENV]: homeOf(spec.name), NO_BROWSER: "true", GEMINI_CLI_TRUST_WORKSPACE: "true" };
  const key = apiKey(account, env);
  if (key && !existsSync(join(homeOf(spec.name), ".gemini", "oauth_creds.json"))) out[KEY_ENV] = key;
  return out;
}

/** The modules a start uses, loaded on the first call (net/ imports runtime/ at load). A test hands in fakes. */
export interface GeminiParts {
  agentRestart: () => Promise<Pick<typeof import("../net/agentRestart"), "startSession" | "stopSession" | "realDeps">>;
  /** Is the agent in a turn? Unknown (no row) counts as in a turn: an interrupt is then pressed. */
  busy: (agent: string) => Promise<boolean>;
  enqueue: (agent: string, text: string) => Promise<boolean>;
}
export const geminiParts: GeminiParts = {
  agentRestart: () => import("../net/agentRestart"),
  async busy(agent) {
    const { byName } = await import("../net/routes"), { get } = await import("../net/store"), row = byName(agent), s = row ? get(row.id) : null;
    return !s || !!s.turn;
  },
  async enqueue(agent, text) {
    const r = await import("../net/routes"), to = r.byName(agent);
    if (!to) return false;
    return r.enqueueMessage({ ...r.ADMIN, id: "@agentnet", name: "agentnet" }, to, text, "info", null).state !== "gone";
  },
};

export async function start(spec: StartSpec, deps: unknown, parts: GeminiParts = geminiParts): Promise<StartResult> {
  try {
    await ensureExtension(homeOf(spec.name));
    useAgentd(spec.session); // a Gemini agent lives in agentd, never in tmux
    const m = await parts.agentRestart();
    return await m.startSession({ ...spec, launch: { ...spec.launch, env: startEnv(spec) } }, (deps as typeof m.realDeps | undefined) ?? m.realDeps);
  } catch (e) { return { state: "failed", detail: (e as Error).message }; }
}
export async function stop(h: Handle, deps: unknown, parts: GeminiParts = geminiParts): Promise<boolean> {
  if (!h.pid) return false;
  const m = await parts.agentRestart();
  return m.stopSession(h.session, h.pid, (deps as typeof m.realDeps | undefined) ?? m.realDeps);
}

const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;
/** Does the pane show Gemini's empty input box (no dialog, no typed text)? The box has the hint `Type your message or @path/to/file`. */
export function inputReady(shown: string): boolean {
  const bare = shown.replace(ANSI, "");
  return /Type your message or @path/.test(bare) && !/Waiting for user confirmation|Allow execution|Do you trust|esc to cancel/i.test(bare);
}
const targetOf = (h: Handle): string => h.terminal ?? sessionTarget(h.session);
export const ENTER_MS = 300;

/** Tell an idle session that mail waits: type the fixed text and Enter. A busy session or one that shows a dialog gets nothing: the
 *  hooks hand over the mail (AfterTool, AfterAgent). Never the message text. */
export async function nudge(h: Handle, wait: (ms: number) => Promise<unknown>, parts: GeminiParts = geminiParts): Promise<SendResult> {
  // The screen decides, not the turn of the store: Gemini fires no hook when Escape cancels a request, so that turn can stay open.
  const t = targetOf(h), shown = screen(t);
  if (shown !== null && !inputReady(shown) && (await parts.busy(h.agent))) return { ok: true, session: h.session }; // working: the hooks deliver it
  if (shown === null || !inputReady(shown)) return { ok: false, code: "input-busy", detail: `${h.agent}'s terminal shows a dialog or typed text, so nothing was typed.` };
  if (!typeText(t, NUDGE)) return { ok: false, code: "failed", detail: "the terminal refused the keys." };
  await wait(ENTER_MS);
  if (!press(t, ["Enter"])) return { ok: false, code: "failed", detail: "the terminal refused the keys." };
  return { ok: true, session: h.session };
}
/** One Escape ends the request; a second would do nothing useful and Ctrl+C twice quits. Nothing is pressed for an idle agent. */
export async function interrupt(h: Handle, parts: GeminiParts = geminiParts): Promise<boolean> {
  if (!(await parts.busy(h.agent))) return false;
  return press(targetOf(h), ["Escape"]);
}
