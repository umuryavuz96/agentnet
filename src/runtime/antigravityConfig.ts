// What an Antigravity agent's own home gets: the agentnet MCP server, the lifecycle hooks, the login link and the first-run marker.
// Shapes are from a signed-in probe (agy 1.5.31, the probe notes of AGENT-1232): `agy mcp add` writes `<home>/.gemini/config/mcp_config.json` as
// `{"mcpServers":{name:{command,args,env,disabled}}}`; a hook file holds NAMED hooks at the top level, each with events whose tool events
// (PreToolUse, PostToolUse) are `{matcher, hooks:[handler]}` groups and whose other events are flat handler lists; the timeout is in seconds.
// The hooks file sits in `<workspace>/.agents/hooks.json` (the user-level folder is not proven; round 2 proved the workspace one).
import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { ASK_HOOK_TIMEOUT_S, TABLES } from "../../plugin/bridge/hook";
import { EVENTS, MATCHER_EVENTS } from "../net/hook-templates";

type Json = Record<string, any>;
/** The name of our hook in hooks.json; the file may hold the owner's hooks beside it. */
export const HOOK_NAME = "agentnet";
/** The one event only agy has (before every model call). Every other name is one of the shared lists of src/net/hook-templates.ts. */
export const AGY_ONLY_EVENT = "PreInvocation";
/** The events agy fires are the keys of its table in plugin/bridge/hook.ts (the probe notes name them). Tool events carry a matcher group (MATCHER_EVENTS); the rest are flat. */
const AGY_EVENTS = Object.keys(TABLES.antigravity!.events).filter((e) => e === AGY_ONLY_EVENT || (EVENTS as readonly string[]).includes(e));
export const TOOL_EVENTS = AGY_EVENTS.filter((e) => MATCHER_EVENTS.includes(e));
export const FLAT_EVENTS = AGY_EVENTS.filter((e) => !MATCHER_EVENTS.includes(e));
/** PreToolUse may wait for the owner's answer: a long timeout, in seconds. */
const TIMEOUT: Record<string, number> = { PreToolUse: ASK_HOOK_TIMEOUT_S };
const DEFAULT_TIMEOUT = 5;

export interface ConfigPaths { bun: string; /** the plugin/bridge folder */ bridge: string; /** the hook script's provider argument */ hookArg?: string }
export const configDir = (home: string): string => join(home, ".gemini", "config");

/** The `agentnet` entry of mcp_config.json: the bridge MCP server as a stdio command. No `env` block: agy 1.5.31 does not expand `$VAR` (the server then got the text
 *  "$AGENTNET_URL" and exited, FACTS.md). The server inherits AGENTNET_URL and AGENTNET_TOKEN_FILE from the start env of the agent. */
export function mcpServer(p: ConfigPaths): Json {
  return { command: p.bun, args: [join(p.bridge, "mcp.ts")], disabled: false };
}
/** The named hook: every event runs the bridge hook script. */
export function hooksJson(p: ConfigPaths): Json {
  const command = `${p.bun} ${join(p.bridge, "hook.ts")} ${p.hookArg ?? "antigravity"}`, h = (e: string) => ({ type: "command", command, timeout: TIMEOUT[e] ?? DEFAULT_TIMEOUT });
  return { [HOOK_NAME]: { enabled: true,
    ...Object.fromEntries(TOOL_EVENTS.map((e) => [e, [{ matcher: "*", hooks: [h(e)] }]])),
    ...Object.fromEntries(FLAT_EVENTS.map((e) => [e, [h(e)]])) } };
}

const readJson = (f: string): Json => { try { const j = JSON.parse(readFileSync(f, "utf8")); return j && typeof j === "object" && !Array.isArray(j) ? j : {}; } catch { return {}; } };
const put = (f: string, j: Json) => { writeFileSync(f, JSON.stringify(j, null, 2) + "\n", { mode: 0o600 }); chmodSync(f, 0o600); };

/** The login lives in the agentnet account folder, never in the owner's Keychain: the CLI runs with AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1 and keeps its token
 *  in a file under `$HOME/.gemini` (STORE.md of the round 2 probe). It also wants the empty marker `.gemini/antigravity-unified-session`. */
export const MARKER = join(".gemini", "antigravity-unified-session");
/** The login files of the CLI, by provider-relative path inside the account home. Source: the names-only find of 15 Dec 2026 over the account home after the
 *  owner's Connect (HOME=accounts/antigravity-main, AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1). The marker `.gemini/antigravity-unified-session` is the third login
 *  file; it stays a file of the agent's own (MARKER). The rest of `.gemini/antigravity-cli/` (installation_id, telemetry_force_disabled, jetski_state.pbtxt,
 *  conversation_summaries.db, cache/, log/) is state, not login: never link it or the folder. No scan: a new file is a new name here. */
export const LOGIN_FILES: readonly string[] = [
  join(".gemini", "antigravity-cli", "antigravity-oauth-token-unified"),
  join(".gemini", "antigravity-cli", "antigravity-oauth-token-unified-session"),
];
const loginFiles = (account: string): string[] => LOGIN_FILES.filter((rel) => { try { return lstatSync(join(account, rel)).isFile(); } catch { return false; } });
/** The account folder holds the marker (made at Connect). */
export function markAccount(account: string): void {
  mkdirSync(join(account, ".gemini"), { recursive: true, mode: 0o700 });
  const marker = join(account, MARKER);
  if (!existsSync(marker)) writeFileSync(marker, "", { mode: 0o600 });
}
/** An agent's home gets the marker and one link for each login file of the account folder, so a token refresh lands in one place. Nothing under `~/Library` is made or linked. */
export function linkLogin(home: string, account: string): void {
  mkdirSync(join(home, ".gemini", "config"), { recursive: true, mode: 0o700 });
  const marker = join(home, MARKER);
  if (!existsSync(marker)) writeFileSync(marker, "", { mode: 0o600 });
  if (home === account) return;
  for (const rel of loginFiles(account)) {
    const target = join(account, rel), link = join(home, rel);
    mkdirSync(dirname(link), { recursive: true, mode: 0o700 });
    try { if (lstatSync(link).isSymbolicLink() && readlinkSync(link) === target) continue; rmSync(link, { force: true }); } catch { /* no link yet */ }
    symlinkSync(target, link);
  }
}

const lockDir = (account: string): string => join(tmpdir(), `agentnet-agy-login-${createHash("sha256").update(resolve(account)).digest("hex")}.lock`);
async function acquireLoginLock(account: string): Promise<() => void> {
  const dir = lockDir(account), ownerFile = join(dir, "owner");
  for (;;) {
    try {
      mkdirSync(dir, { mode: 0o700 });
      writeFileSync(ownerFile, `${process.pid}\n`, { mode: 0o600 });
      return () => rmSync(dir, { recursive: true, force: true });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      let stale = false;
      try {
        const pid = Number(readFileSync(ownerFile, "utf8"));
        try { process.kill(pid, 0); } catch (error) { stale = (error as NodeJS.ErrnoException).code === "ESRCH"; }
      } catch {
        try { stale = Date.now() - statSync(dir).mtimeMs > 1_000; } catch { /* another process released it */ }
      }
      if (stale) {
        const abandoned = `${dir}.${randomUUID()}`;
        try { renameSync(dir, abandoned); rmSync(abandoned, { recursive: true, force: true }); } catch { /* another process released or claimed it */ }
      }
      await new Promise((r) => setTimeout(r, 10));
    }
  }
}

/** Recover CLI-renamed login files from an agent home, then restore its account links. */
export async function syncLogin(home: string, account: string): Promise<void> {
  if (resolve(home) === resolve(account)) return;
  const release = await acquireLoginLock(account);
  try {
    let stable = true;
    for (const rel of LOGIN_FILES) {
      const source = join(home, rel), target = join(account, rel);
      let from;
      try { from = lstatSync(source); } catch { continue; }
      if (!from.isFile()) continue;
      let current;
      try { current = lstatSync(target); } catch { /* no account file yet */ }
      if (current && (!current.isFile() || from.mtimeMs <= current.mtimeMs)) continue;

      mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
      const temporary = join(dirname(target), `.${basename(target)}.${process.pid}.${randomUUID()}.tmp`);
      try {
        copyFileSync(source, temporary);
        chmodSync(temporary, 0o600);
        utimesSync(temporary, from.atime, from.mtime);
        const after = lstatSync(source);
        if (!after.isFile() || after.dev !== from.dev || after.ino !== from.ino || after.size !== from.size || after.mtimeMs !== from.mtimeMs) { stable = false; continue; }
        let latest;
        try { latest = lstatSync(target); } catch { /* no account file yet */ }
        if (latest && (!latest.isFile() || from.mtimeMs <= latest.mtimeMs)) continue;
        renameSync(temporary, target);
      } finally { rmSync(temporary, { force: true }); }
    }
    if (stable) linkLogin(home, account);
  } finally { release(); }
}

/** The first-run state of the CLI, in its app data folder (FACTS.md, agy 1.5.31). Without it the first screen is the color menu, and after it a trust question:
 *  both wait for a human key, and the workspace hooks load as 0 until the workspace is trusted. Both are our own files in the agent home, never links into the account. */
export const onboardingFile = (home: string): string => join(home, ".gemini", "antigravity-cli", "cache", "onboarding.json");
export const settingsFile = (home: string): string => join(home, ".gemini", "antigravity-cli", "settings.json");
const ONBOARDED = { consumerOnboardingComplete: true, enterpriseOnboardingComplete: true, onboardingComplete: true };
/** A write that replaces a link (an old home may hold one) with a real file. */
const putOwn = (f: string, j: Json) => { mkdirSync(dirname(f), { recursive: true, mode: 0o700 }); try { if (lstatSync(f).isSymbolicLink()) rmSync(f, { force: true }); } catch { /* none yet */ } put(f, j); };
/** The agent home answers the first-run menu (`onboarding.json`) and, with a workspace, the trust question (`settings.json` `trustedWorkspaces`). Foreign keys and entries stay. */
export function markOnboarded(home: string, workspace?: string | null): void {
  const own = (f: string) => { try { return lstatSync(f).isSymbolicLink() ? {} : readJson(f); } catch { return {}; } };
  putOwn(onboardingFile(home), { ...own(onboardingFile(home)), ...ONBOARDED });
  if (!workspace) return;
  const s = own(settingsFile(home)), old: string[] = Array.isArray(s.trustedWorkspaces) ? s.trustedWorkspaces.filter((x: unknown) => typeof x === "string") : [];
  putOwn(settingsFile(home), { ...s, trustedWorkspaces: old.includes(workspace) ? old : [...old, workspace] });
}

/** The hooks file of an agent: `<workspace>/.agents/hooks.json`, the only place that fired in the probe (hooks-proof.md of round 2). */
export const hooksFile = (workspace: string): string => join(workspace, ".agents", "hooks.json");
const EXCLUDE = ".agents/hooks.json";
/** Keep the hooks file out of the repo's status: one line in the repo's own `info/exclude`, never in a tracked .gitignore. A folder that is no repo is left alone. */
export function excludeHooks(workspace: string): string | null {
  const r = Bun.spawnSync(["git", "-C", workspace, "rev-parse", "--git-path", "info/exclude"], { stdout: "pipe", stderr: "ignore", stdin: "ignore" });
  if (r.exitCode !== 0) return null;
  const rel = r.stdout.toString().trim(), file = isAbsolute(rel) ? rel : join(workspace, rel);
  let old = "";
  try { old = readFileSync(file, "utf8"); } catch { /* none yet */ }
  if (old.split("\n").includes(EXCLUDE)) return file;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, old + (old && !old.endsWith("\n") ? "\n" : "") + EXCLUDE + "\n");
  return file;
}

/** The MCP file goes into the agent's home. The hooks file goes into the workspace (`.agents/hooks.json`) and its repo excludes it. Entries the agent or the owner added stay: only `agentnet` is set.
 *  bridge false (a protocol agent): no `agentnet` entry, an old one goes. The runner passes the server in session/new, and a second copy doubles every tool (AGENT-1281). */
export function writeConfig(home: string, p: ConfigPaths, workspace?: string | null, bridge = true): { mcp: string; hooks: string | null } {
  const dir = configDir(home);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const mcp = join(dir, "mcp_config.json"), m = readJson(mcp);
  const { agentnet: _old, ...others } = (m.mcpServers ?? {}) as Json;
  put(mcp, { ...m, mcpServers: bridge ? { ...others, agentnet: mcpServer(p) } : others });
  markOnboarded(home, workspace);
  if (!workspace) return { mcp, hooks: null };
  const hooks = hooksFile(workspace);
  mkdirSync(dirname(hooks), { recursive: true });
  put(hooks, { ...readJson(hooks), ...hooksJson(p) });
  excludeHooks(workspace);
  return { mcp, hooks };
}
