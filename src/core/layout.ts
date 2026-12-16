// The one-folder layout (docs/internal/one-folder/PLAN.md §1): where each agent's files live under the home.
// No server imports, so the CLI migration and the server share it.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./config";
import { MANUAL_FILE, MANUAL_SHORT_FILE } from "./capabilities";

/** The account a spawn with no account id uses, and the one account each single-account adapter reads. */
export const DEFAULT_ACCOUNT = "main";

/** The two credentials of the owner, in run/: the root token and the panel token. The only place that builds them (the plugin hook and the desktop shell cannot import this file: they keep a copy that test/token-paths-one-source.test.ts compares). */
export const rootTokenFile = (root: string = ROOT): string => join(root, "run", "root.token");
export const panelTokenFile = (root: string = ROOT): string => join(root, "run", "panel.token");

/** agents/<name>: the agent's own folder (token, records, Claude config). */
export const agentDir = (name: string, root: string = ROOT): string => join(root, "agents", name);
/** agents/<name>/token: where a new spawn writes the agent's token. */
export const agentTokenFile = (name: string, root: string = ROOT): string => join(agentDir(name, root), "token");
/** agents/<name>/records: handovers and other per-agent records. */
export const agentRecordsDir = (name: string, root: string = ROOT): string => join(agentDir(name, root), "records");
/** run/agentnet/<name>.token: the token path before the one-folder layout. */
export const legacyTokenFile = (name: string, root: string = ROOT): string => join(root, "run", "agentnet", `${name}.token`); // one-folder fallback: remove after 0.7
/** records/<name>: the records path before the one-folder layout. */
export const legacyRecordsDir = (name: string, root: string = ROOT): string => join(root, "records", name); // one-folder fallback: remove after 0.7
/** souls/ once the migration made it, otherwise run/souls/, so an unmigrated store keeps working. */
export const soulsDir = (root: string = ROOT): string => existsSync(join(root, "souls")) ? join(root, "souls") : join(root, "run", "souls"); // one-folder fallback: remove after 0.7

// Move 7 (docs/research/provider-agnostic.md §3, migration step 1): one source for the folders of an agent. Each function returns the path
// used today; nothing moves. The core reads an agent's folders only through these, so a later move changes this file and no caller.
/** The kind of a provider (the value of agents.provider). Each kind has its own folder. */
export type ProviderKind = string;
/** The folder names of a kind: `agent` under agents/<name> (layout A), `home` under the agent's home (layout B). An adapter sets them (Runtime.dirs). */
export interface ProviderDirs { agent: string; home: string }
const dirNames = new Map<ProviderKind, ProviderDirs>();
/** Record the folder names of a kind. The runtime registry calls this for each adapter that has `dirs`. */
export const registerProviderDirs = (kind: ProviderKind, dirs: ProviderDirs): void => { dirNames.set(kind, dirs); };
/** A kind with no registered names: <kind> (layout A) and <kind>-config (layout B). */
const dirsOf = (kind: ProviderKind): ProviderDirs => dirNames.get(kind) ?? { agent: kind, home: `${kind}-config` };
/** `home`: the session folder of an agent with a setup of its own (agentHome.ts: layout B, <homes>/agents/<type>/<name>/current). Without it the agent is layout A or the director. */
export interface Place { home?: string }
/** agents/<name>/agentnet: the core's own files of an agent (token, records). Today they sit in agents/<name> itself, for every layout. */
export const agentnetDir = (name: string, root: string = ROOT): string => agentDir(name, root);
/** The provider's folder (for claude-code: its CLAUDE_CONFIG_DIR), named by its adapter's `dirs` (claude-code: layout B <home>/config; layout A and the director agents/<name>/claude). */
export const providerDir = (name: string, kind: ProviderKind, o: Place & { root?: string } = {}): string =>
  o.home ? join(o.home, dirsOf(kind).home) : join(agentDir(name, o.root ?? ROOT), dirsOf(kind).agent);
/** The one kind whose accounts keep the plain folder accounts/<id> (today's Claude token folders). The runtime registry names it; no kind is typed here. */
let flatKind: ProviderKind | null = null;
export const registerFlatAccountKind = (kind: ProviderKind): void => { flatKind = kind; };
/** accounts/<folder>: the login folder of one provider account (its own HOME or config home). Agents link only into it, never into the owner's home.
 *  accountDir(kind, id): the flat kind is accounts/<id>; every other kind is accounts/<kind>-<id>, so today's codex-main stays codex-main.
 *  accountDir(folder): the one-argument form names the folder itself (kept for callers that hold a folder name; part 2 moves them to kind and id). */
export function accountDir(kind: ProviderKind, id?: string, root: string = ROOT): string {
  if (id === undefined) return join(root, "accounts", kind);
  return join(root, "accounts", kind === flatKind ? id : `${kind}-${id}`);
}
/** The folder the agent starts in: <home>/repo (a git worktree) when it exists, else <home>/work. Null for layout A and the director: they start in their project. */
export const workDir = (_name: string, o: Place = {}): string | null => o.home ? (existsSync(join(o.home, "repo")) ? join(o.home, "repo") : join(o.home, "work")) : null;
/** <config dir>/projects: Claude Code's transcripts, one folder per start folder. */
export const transcriptsDir = (configDir: string): string => join(configDir, "projects");
/** <config dir>/sessions: Claude Code's live session files. */
export const sessionsDir = (configDir: string): string => join(configDir, "sessions");
/** <config dir>/.claude.json: Claude Code's state (trust answers, MCP servers). */
export const claudeStateFile = (configDir: string): string => join(configDir, ".claude.json");
/** <home>/.claude.json: the same file when Claude Code has no config dir of its own (it sits beside the default config dir, not in it). */
export const userStateFile = (home: string): string => join(home, ".claude.json");
/** <home>/.claude: the config dir Claude Code uses when CLAUDE_CONFIG_DIR is not set. */
export const defaultConfigDir = (home: string): string => join(home, ".claude");
/** <folder>/.claude/<rest>: what a project or work folder keeps for Claude Code (settings, skills, commands, rules). */
export const projectClaudeDir = (dir: string, ...rest: string[]): string => join(dir, ".claude", ...rest);

// The plugin folders (docs/plans/codex-gemini-adapters.md §15): one shared folder with one package folder per CLI. Every caller builds
// these paths here; the adapter of a CLI names its package folder (src/runtime), the core never does.
/** <repo>/plugin: the shared plugin folder (the manual, bridge/, one package folder per CLI). */
export const pluginRoot = (repo: string): string => join(repo, "plugin");
/** <repo>/plugin/<cli>: the plugin package of one CLI (its manifest, its hooks). */
export const pluginPackageDir = (repo: string, cli: string): string => join(pluginRoot(repo), cli);
/** <repo>/plugin/shared: the code every CLI package, the bridge, the server and the web share (pure, no imports outside it). */
export const sharedPluginDir = (repo: string): string => join(pluginRoot(repo), "shared");
/** <repo>/plugin/bridge: the MCP server and hook script the CLIs without a plugin API share. */
export const bridgeDir = (repo: string): string => join(pluginRoot(repo), "bridge");
/** <repo>/plugin/AGENTNET-MANUAL.md: the shared manual. Boot texts name this path. */
export const sharedManual = (repo: string): string => join(pluginRoot(repo), MANUAL_FILE);
/** <repo>/plugin/MANUAL-SHORT.md: the short manual of the agents that are not Claude. */
export const sharedManualShort = (repo: string): string => join(pluginRoot(repo), MANUAL_SHORT_FILE);
