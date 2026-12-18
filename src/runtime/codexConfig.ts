// X2: the Codex config folder of one agent (docs/plans/codex-gemini-adapters.md §4.1 prepareConfig, §13.5 row 3, §14).
// <agent folder>/codex is the agent's CODEX_HOME. It holds links to the login of the account folder, config.toml and the installed
// agentnet plugin with its hooks trusted (bridgeInstall.ts). Nothing here reads or prints the login file.
import { existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { ROOT } from "../core/config";
import { providerDir } from "../core/layout";
import { ensureAgentHome } from "./agentHome";
import { renderInstructions } from "../core/instructions";
import { installCodexPlugin, setInstructionBlock } from "./bridgeInstall";
import { setInstructions } from "./codexInstructions";
import { INSTRUCTION_STYLES } from "./instructions";
import { docMaxBytes, startFolderSkills } from "./codexSetup";
import { startMode } from "./permissionModes";
import type { ConfigSetup, Prepared } from "./types";

export interface ConfigDeps {
  /** False: no agentnet plugin (hooks) in the home. The app-server adapter reports events itself, so hooks would count each turn twice. Absent: install it. */
  plugin?: boolean;
  /** the agent's CODEX_HOME (default: its provider folder) */
  dir?: string;
  /** the folder that holds auth.json and auth.lock (default: see accountHome) */
  accountHome?: string;
  /** the codex program (default: see codexBinary) */
  bin?: string;
  /** the checkout whose plugin/ folder is installed (default: this one) */
  repo?: string;
  /** the real HOME that the agent's own HOME links from (default: this process's HOME) */
  realHome?: string;
}
const LOGIN_FILES = ["auth.json", "auth.lock"] as const;

/** machine settings of the Codex adapter: $AGENTNET_HOME/config/codex.json {"accountHome": "...", "bin": "..."}. A bad file gives {}. */
function machine(): { accountHome?: string; bin?: string } {
  try { const j = JSON.parse(readFileSync(join(ROOT, "config", "codex.json"), "utf8")); return j && typeof j === "object" ? j : {}; } catch { return {}; }
}
/** The account folder that the machine settings or the environment name, or null when none is set (the default ~/.codex is the owner's own). */
export const configuredAccountHome = (): string | null => process.env.AGENTNET_CODEX_ACCOUNT_HOME || machine().accountHome || null;
/** The Connect flow records where the login is: config/codex.json gets `accountHome` (and `bin`, when one is known), and a value that is already set stays.
 *  The file holds paths only, never a login. */
export function rememberCodexMachine(home: string, bin: string | null): void {
  const had = machine(), next = { ...had, ...(had.accountHome ? {} : { accountHome: home }), ...(had.bin || !bin ? {} : { bin }) };
  if (JSON.stringify(next) === JSON.stringify(had)) return;
  const dir = join(ROOT, "config"), file = join(dir, "codex.json");
  mkdirSync(dir, { recursive: true }); writeFileSync(file, JSON.stringify(next, null, 2) + "\n", { mode: 0o600 });
}
/** The folder of the Codex login the agents share: AGENTNET_CODEX_ACCOUNT_HOME, else config/codex.json, else ~/.codex. */
export const accountHome = (): string => process.env.AGENTNET_CODEX_ACCOUNT_HOME || machine().accountHome || join(homedir(), ".codex");
/** The codex program the server runs for an install: AGENTNET_CODEX_BIN, else config/codex.json, else `codex` on PATH. */
export const codexBinary = (): string => process.env.AGENTNET_CODEX_BIN || machine().bin || "codex";

/** approval_policy and sandbox_mode of a spawn's permission mode. None or unknown: full access, never asks (like bypassPermissions). Plan: read-only. */
export function policyOf(mode: string | null | undefined): { approval: string; sandbox: string } {
  if (mode === "bypassPermissions") return { approval: "never", sandbox: "danger-full-access" };
  if (mode === "plan") return { approval: "on-request", sandbox: "read-only" };
  return { approval: "never", sandbox: "danger-full-access" }; // the owner's choice (AGENT-1270): start free, restrict later; workspace-write blocks loopback, so the agentnet CLI could not reach the server
}

/** The modes with a distinct effect in policyOf: acceptEdits, auto and bypassPermissions have the row of default, so they are not offered. */
export const CODEX_START_MODES = [
  startMode("default", "Full access", "Never asks; runs with full access (approval never, sandbox danger-full-access).", true),
  startMode("plan", "Plan only", "Read-only sandbox; asks on request (approval on-request, sandbox read-only)."),
] as const;

const BEGIN = "# agentnet:begin (agentnet writes this block again at each start)", END = "# agentnet:end";
const TBEGIN = "# agentnet:tables-begin", TEND = "# agentnet:tables-end";
const q = (s: string) => JSON.stringify(s);
const without = (t: string, from: string, to: string): string => { const a = t.indexOf(from), b = t.indexOf(to); return a >= 0 && b > a ? t.slice(0, a) + t.slice(b + to.length) : t; };
/** config.toml with the managed keys first, the managed tables last and every other line as it was (a key must come before any table). Same input, same output. */
export function withManagedBlock(old: string, o: { model?: string | null; effort?: string | null; permissionMode?: string | null; project: string; isolate?: { skills: string[]; docMaxBytes: number | null } }): string {
  const { approval, sandbox } = policyOf(o.permissionMode);
  const head = [BEGIN, ...(o.isolate?.docMaxBytes ? [`project_doc_max_bytes = ${o.isolate.docMaxBytes}`] : []), ...(o.model ? [`model = ${q(o.model)}`] : []), ...(o.effort ? [`model_reasoning_effort = ${q(o.effort)}`] : []), "features.image_generation = false", 'project_doc_fallback_filenames = ["CLAUDE.md"]', `approval_policy = ${q(approval)}`, `sandbox_mode = ${q(sandbox)}`, END].join("\n");
  // An agent with a setup: the start folder is untrusted (its .codex/config.toml MCP servers do not load), bundled skills are off and each skill of the folder is off by path (PROBE-1262-Codex.md)
  const iso = o.isolate ? ["", "[skills.bundled]", "enabled = false", ...o.isolate.skills.flatMap((p) => ["", "[[skills.config]]", `path = ${q(p)}`, "enabled = false"])] : [];
  const tail = [TBEGIN, `[projects.${q(o.project)}]`, `trust_level = ${o.isolate ? '"untrusted"' : '"trusted"'}`, ...iso, TEND].join("\n");
  const rest = without(without(old, BEGIN, END), TBEGIN, TEND).trim();
  return head + "\n\n" + (rest ? rest + "\n\n" : "") + tail + "\n";
}

/** The login of the account in the agent's folder: each file a link to the account's own, so a refresh lands in one place. */
function linkLogin(dir: string, account: string): void {
  const auth = join(account, "auth.json");
  if (!existsSync(auth)) throw new Error(`Codex is not signed in: ${auth} is missing. Run \`codex login\` for that folder first.`);
  for (const f of LOGIN_FILES) {
    const target = join(account, f), link = join(dir, f);
    if (!existsSync(target)) writeFileSync(target, "", { mode: 0o644 }); // the shared lock file: Codex takes its lock on it
    let same = false;
    try { same = lstatSync(link).isSymbolicLink() && readlinkSync(link) === target; } catch { /* no link yet */ }
    if (same) continue;
    rmSync(link, { force: true });
    symlinkSync(target, link);
  }
}

/** One prepare at a time for one CODEX_HOME: two at once (a start and a restart, or the route and the launcher) empty the plugin copy under each other. */
const busy = new Map<string, Promise<unknown>>();
export function prepareCodexConfig(agent: string, setup: ConfigSetup, deps: ConfigDeps = {}): Promise<Prepared> {
  const dir = deps.dir ?? providerDir(agent, "codex");
  const run = (busy.get(dir) ?? Promise.resolve()).catch(() => {}).then(() => prepareOnce(dir, setup, deps));
  busy.set(dir, run);
  void run.catch(() => {}).finally(() => { if (busy.get(dir) === run) busy.delete(dir); });
  return run;
}

/** Make or refresh the agent's CODEX_HOME `dir`. `setup.project` is the folder the agent starts in. */
async function prepareOnce(dir: string, setup: ConfigSetup, deps: ConfigDeps): Promise<Prepared> {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  ensureAgentHome(join(dir, "home"), { realHome: deps.realHome }); // HOME of its own: ~/.agents/skills of the owner is not read
  linkLogin(dir, deps.accountHome ?? accountHome());
  const file = join(dir, "config.toml");
  writeFileSync(file, withManagedBlock(existsSync(file) ? readFileSync(file, "utf8") : "", { model: setup.model, effort: setup.effort, permissionMode: setup.permissionMode, project: setup.project, isolate: setup.setup ? { skills: startFolderSkills(setup.project), docMaxBytes: docMaxBytes(setup.setup.rules.text) } : undefined }), { mode: 0o600 });
  if (deps.plugin === false) setInstructions(dir, (old) => setInstructionBlock(old, renderInstructions(INSTRUCTION_STYLES.codex).text)); // the plugin's install writes the same block
  else await installCodexPlugin(dir, deps.repo, { codexBin: deps.bin ?? codexBinary() });
  return { dir, own: true, account: setup.account ?? "default", kind: "codex", enabled: [], mcpServers: ["agentnet"] };
}
