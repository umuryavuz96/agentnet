import { readSharedKeys } from "./sharedKeys";
// Step 3: one Claude Code config dir per agent (docs/internal/one-folder/SPEC-step3-config-dir.md).
// $AGENTNET_HOME/agents/<name>/claude/ is the agent's CLAUDE_CONFIG_DIR: settings, trust, history and transcripts live there.
// It is used only when usesOwnDir(agent) holds: the agent's account has a secret file AND claude/base/.complete exists (the import
// filled the base). Otherwise everything stays on ~/.claude as before, so an account alone never moves agents onto an empty base.
import { constants, cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, renameSync, chmodSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { ROOT } from "../core/config";
import { db } from "../core/db";
import { accountUsagePath, childEnvGuard, DEFAULT_PROVIDER } from "../runtime";
import { agentRecordsDir, claudeStateFile, providerDir, transcriptsDir, type ProviderKind } from "../core/layout";
import { assertInHome } from "../core/paths";
import { agentHome, homeNames, homesDir, makeHome, DefError } from "./agentHome";
import { accountToken, ACCOUNT_ENV, DEFAULT_ACCOUNT, type AccountTokenRef } from "./accounts";
import { isLoginAccount, loginDir } from "../runtime/accountLogin";
import { baseFile, browserText, namedBy, namesIn, readDef, resolveDef, withLinks, type Named } from "./agentEnv";
import type { Prepared } from "../runtime/types";
import { mcpJsonServers, preAnswerProject, startAnswers } from "../runtime/claude-trust";
import { claudeHome } from "./feed";
import { showThinking, THINKING_KEY } from "../runtime/thinking";
import { agentTextOf } from "./standing";

export const baseDir = () => join(ROOT, "claude", "base");
export const agentConfigDir = (name: string) => providerDir(name, DEFAULT_PROVIDER);
/** The same for an agent with a setup of its own: in its own home, outside the owner's (agentHome.ts). */
export const ownConfigDir = (name: string) => providerDir(name, DEFAULT_PROVIDER, { home: agentHome(name) });
/** The import step (or the owner, by hand) writes this marker once the base holds the owner's settings, CLAUDE.md, rules, skills and MCP. */
export const baseComplete = () => existsSync(join(baseDir(), ".complete"));
/** The one switch: an agent runs on its own config dir only with an account secret and a complete base. */
export const usesOwnDir = (a: { account?: string | null } | null | undefined): boolean => !!a && !!accountToken(a.account ?? DEFAULT_ACCOUNT) && baseComplete();

/** The account of the newest row of a name (undefined: no such agent) and, for an agent with a setup of its own, the folder it was built in. */
const rowOfName = (name: string): { account?: string; dir?: string; work?: string } => {
  try {
    const r = db().query("SELECT account, env_def FROM agents WHERE name = ? ORDER BY gen DESC LIMIT 1").get(name) as { account: string | null; env_def: string | null } | null;
    return r ? { account: r.account ?? DEFAULT_ACCOUNT, ...(r.env_def ? JSON.parse(r.env_def) as { dir?: string; work?: string } : {}) } : {};
  } catch { return {}; }
};
/** Where a reader finds the agent's transcripts: its own dir when it runs there (and the dir was prepared), else ~/.claude
 *  (root, channel bots, old agents, and every agent before the owner's login). */
export function configDirOf(a: string | { name: string; account?: string | null } | null | undefined): string {
  if (!a) return claudeHome();
  const name = typeof a === "string" ? a : a.name, r = rowOfName(name); if (r.dir && existsSync(r.dir)) return r.dir;
  const row = { name, account: typeof a === "string" || a.account === undefined ? r.account : a.account };
  return row.account !== undefined && usesOwnDir(row) && existsSync(agentConfigDir(row.name)) ? agentConfigDir(row.name) : claudeHome();
}
/** The folder an agent with a setup of its own runs in; undefined for any other agent: it runs in its project. */
export const workDirOf = (name: string): string | undefined => rowOfName(name).work;
/** Every projects/ folder a whole-history reader scans: ~/.claude/projects plus those of the agents with their own folder. */
export function allProjectDirs(): string[] {
  const out = [transcriptsDir(claudeHome())], seat = transcriptsDir(chromeSeat()); if (existsSync(seat)) out.push(seat);
  try { for (const n of readdirSync(join(ROOT, "agents"))) { const p = transcriptsDir(agentConfigDir(n)); if (existsSync(p)) out.push(p); } } catch { /* no agents dir */ }
  for (const n of homeNames()) { const p = transcriptsDir(ownConfigDir(n)); if (existsSync(p)) out.push(p); }
  return out;
}

const readJson = (f: string): Record<string, unknown> => { try { const j = JSON.parse(readFileSync(f, "utf8")); return j && typeof j === "object" && !Array.isArray(j) ? j : {}; } catch { return {}; } };
const writeJson = (f: string, j: unknown, root = ROOT) => { assertInHome(f, "agent config", root); const tmp = `${f}.agentnet-${process.pid}.tmp`; writeFileSync(tmp, JSON.stringify(j, null, 2) + "\n", { mode: 0o600 }); renameSync(tmp, f); chmodSync(f, 0o600); };
/** Absolute-path permission patterns (Claude Code: `//abs/path`), for the home and, when it differs, its real path. */
const absPats = (rel: string, root = ROOT): string[] => { const roots = new Set([root]); try { roots.add(realpathSync(root)); } catch { /* none */ } return [...roots].map((r) => `/${join(r, rel)}`); };
/** What an agent's tools may never read or edit: the run dir (every token, its own too: the plugin reads its token in-process,
 *  not through a tool), the account secrets, any agent token file, the agents' signed-in browser profiles (browsers/) and the backups
 *  of the old box volumes (backups/browser-volumes/).
 *  No Bash sandbox on top (step 7, checked on Claude Code 2.1.327): turning it on also narrows network and writes, and neither can be
 *  opened back up. The CLI schema says "Unlike allowedDomains, a bare "*" is accepted here (deny-all)", so there is no allow-all
 *  network. The docs (code.claude.com/docs/en/sandboxing) say unlisted hosts follow the permission mode, and auto mode refuses them.
 *  The same page says writes default to "the current working directory (cwd), the per-user temp directory" and added dirs.
 *  So an agent keeps these permission rules only, and they cover the Read and Edit tools, not every shell command. */
export function denyRules(): string[] {
  const out: string[] = [];
  for (const rel of ["run/**", "accounts/**", "agents/*/token", "connections/**", "browsers/**", "backups/browser-volumes/**"]) for (const p of absPats(rel)) out.push(`Read(${p})`, `Edit(${p})`);
  for (const p of absPats("lines/**")) out.push(`Edit(${p})`); // step 8a: only the server writes a line's self; the agent may read its own
  return out;
}
/** Step 8 proof fix: the agent's file tools may not rewrite its own transcripts (projects/) or session files (sessions/), which
 *  the server reads to check upgrade proofs. A shell command still can (SECURITY.md, the one-OS-user limit). */
export const ownTranscriptDeny = (name: string, kind: ProviderKind = DEFAULT_PROVIDER, dir = relative(ROOT, providerDir(name, kind)), root = ROOT): string[] =>
  ["projects/**", "sessions/**"].flatMap((rel) => absPats(join(dir, rel), root)).flatMap((p) => [`Edit(${p})`, `Write(${p})`]);
const LINKS = ["CLAUDE.md", "rules", "skills", "agents", "commands"];

/** One shell word. */
export const shq = (x: string) => `'${x.replace(/'/g, `'\\''`)}'`;
const STATUS_SCRIPT = join(import.meta.dir, "..", "..", "hooks", "agentnet-statusline.py");
/** The agent's status line reports the usage windows to agentnet (docs/usage.md). A status line from the base still runs
 *  through it; one that already is agentnet's stays as the owner wrote it. */
export function statusLine(theirs: unknown, account?: string | null): Record<string, unknown> {
  const o = (theirs && typeof theirs === "object" && !Array.isArray(theirs) ? theirs : {}) as Record<string, unknown>;
  const cmd = o.type === "command" && typeof o.command === "string" ? o.command : "";
  if (cmd.includes("agentnet-statusline.py")) return o;
  // an agent on another account writes that account's file: its numbers never land on the main login's reading (the runtime's accountUsagePath)
  // and it does not run the base's own status line: that one records the main login's numbers (seen live: a second account's reading landed on main)
  const other = !!account && account !== DEFAULT_ACCOUNT, file = other ? `AGENTNET_USAGE_FILE=${shq(accountUsagePath(account!))} ` : "", wrap = cmd && !other ? ` ${shq(cmd)}` : "";
  return { ...o, type: "command", command: `AGENTNET_HOME=${shq(ROOT)} ${file}python3 ${shq(STATUS_SCRIPT)}${wrap}` };
}

export type { Prepared };
/** Make (or refresh) agents/<name>/claude: settings.json from the base plus the deny rules and no auto-update, .claude.json with trust
 *  for the project and the base's user-scope MCP servers, and links to the base CLAUDE.md, rules, skills, agents and commands.
 *  Re-running keeps what Claude Code wrote there (projects/, history, its own .claude.json keys): only our keys are merged. */
export function prepareConfig(name: string, o: { project: string; mcp?: string[]; account?: string | null }): Prepared {
  const account = o.account || DEFAULT_ACCOUNT, acc = accountToken(account), dir = agentConfigDir(name);
  assertInHome(dir, "agent config dir");
  if (existsSync(join(dir, "env.json"))) clearLoaded(dir); // the name had a setup of its own before (buildEnv)
  mkdirSync(dir, { recursive: true, mode: 0o700 }); chmodSync(dir, 0o700);
  // settings.json: the base, then ours on top
  const base = readJson(join(baseDir(), "settings.json")), sf = join(dir, "settings.json"), s = { ...ACCOUNT_DEFAULTS, ...readJson(sf), ...structuredClone(base) } as Record<string, unknown>;
  const perms = (s.permissions && typeof s.permissions === "object" && !Array.isArray(s.permissions) ? { ...(s.permissions as Record<string, unknown>) } : {}) as Record<string, unknown>;
  perms.deny = [...new Set([...(Array.isArray(perms.deny) ? (perms.deny as unknown[]).filter((x): x is string => typeof x === "string") : []), ...denyRules(), ...ownTranscriptDeny(name)])];
  s.permissions = perms;
  // env scrub on: the agent's Bash, hooks and MCP servers do not inherit the account token (the Claude process keeps it).
  // auto-update off: Claude Code 2.1.x migrates the legacy autoUpdates:false preference into env DISABLE_AUTOUPDATER (checked in the binary)
  s.env = { ...(s.env && typeof s.env === "object" && !Array.isArray(s.env) ? s.env as Record<string, unknown> : {}), DISABLE_AUTOUPDATER: "1", ...childEnvGuard };
  s.statusLine = statusLine(base.statusLine, account);
  if (showThinking()) s[THINKING_KEY] = true; // else the base or the agent's own file decides (thinking.ts)
  writeJson(sf, s);
  // .claude.json: trust + project .mcp.json answers (preAnswerProject merges), user-scope servers from the base, autoUpdates false
  const cf = claudeStateFile(dir);
  if (!existsSync(cf)) writeJson(cf, {});
  const tr = preAnswerProject(o.project, { file: cf, enable: o.mcp ?? ["playwright"], backupDir: join(ROOT, "backups") });
  if (tr.error) throw new Error(`could not pre-answer the first-run questions: ${tr.error}`);
  const c = readJson(cf), baseMcp = readJson(join(baseDir(), "mcp.json")).mcpServers as Record<string, unknown> | undefined;
  const servers = baseMcp && typeof baseMcp === "object" && !Array.isArray(baseMcp) ? baseMcp : {};
  c.mcpServers = { ...(c.mcpServers && typeof c.mcpServers === "object" && !Array.isArray(c.mcpServers) ? c.mcpServers as Record<string, unknown> : {}), ...structuredClone(servers) };
  c.autoUpdates = false;
  // A fresh config dir starts Claude Code's onboarding, whose login step ignores CLAUDE_CODE_OAUTH_TOKEN: the agent sat at "Select login method". The account secret is the login.
  if (acc) c.hasCompletedOnboarding = true;
  writeJson(cf, c);
  // links into the base; a real file or dir Claude Code (or someone) put there is left alone
  for (const n of LINKS) {
    const src = join(baseDir(), n), dst = join(dir, n);
    let st: ReturnType<typeof lstatSync> | null = null; try { st = lstatSync(dst); } catch { /* none */ }
    if (st && !st.isSymbolicLink()) continue;
    if (!existsSync(src)) { if (st) unlinkSync(dst); continue; }
    if (st && readlinkSync(dst) === src) continue;
    if (st) unlinkSync(dst);
    symlinkSync(src, dst);
  }
  return { dir, own: usesOwnDir({ account }), account, ...(acc ? { kind: acc.kind, env: ACCOUNT_ENV[acc.kind], read: acc.read } : {}), enabled: tr.enabled, mcpServers: Object.keys(servers) };
}

// --- AGENT-1083: the folder of an agent with a setup of its own (agentEnv.ts) ---
// Nothing is linked and nothing shared is written. No flag tells Claude Code to ignore something: this folder is the only user level
// it has, its work folder lies outside the owner's home (agentHome.ts), and a start passes named variables only (the launcher).
/** Defaults every agent gets: the owner's claude.ai account (connectors, skills, plugins) and the OS link handler stay out. A setup's "settings" may override each one. */
export const ACCOUNT_DEFAULTS = { disableClaudeAiConnectors: true, syncClaudeAiSkills: false, syncClaudeAiPlugins: false, disableDeepLinkRegistration: "disable" } as const;
/** The one signed-in folder for jobs that need the owner's Chrome (a sign-in by hand cannot be repeated per job). One job at a time. */
export const chromeSeat = () => join(ROOT, "claude", "chrome-seat");
export const realPath = (p: string) => { try { return realpathSync(p); } catch { return p; } };
/** What Claude Code loads from a config dir. Every build removes it all, then writes the named parts; the rest (sessions, history, sign-in) stays. */
const LOADED = [...LINKS, "plugins", "hooks", "output-styles", "workflows", "CLAUDE.local.md", "settings.json", "settings.local.json"];
const clearLoaded = (dir: string) => { for (const n of LOADED) rmSync(join(dir, n), { recursive: true, force: true }); }; // a link goes, not what it points at
/** What Claude Code takes as the project of a folder: the main checkout for a git worktree, else the folder itself. */
export function projectOf(project: string): string {
  const g = Bun.spawnSync(["git", "-C", project, "rev-parse", "--path-format=absolute", "--git-common-dir"], { stderr: "ignore" }), git = g.success ? g.stdout.toString().trim() : "";
  return git.endsWith("/.git") ? git.slice(0, -5) : project;
}
/** `"autoMemoryDirectory": "$PROJECT_MEMORY"` in the settings of a setup: the owner's own memory of the project, which each agent there then reads and
 *  writes. Without that setting an agent has a memory of its own in its home. */
export const memoryDir = (project: string) => join(transcriptsDir(claudeHome()), projectOf(project).replace(/[^a-zA-Z0-9]/g, "-"), "memory");
/** What the folder was built from; names only, no value. Kept beside the agent's records: in the folder is nothing but Claude Code's own files. */
export interface Built {
  dir: string; def: string; name: string; chrome: boolean; account: string;
  skills: string[]; mcpServers: string[]; plugins: string[]; rules: string[]; /** the files its hooks run */ hooks: string[]; tools: string[] | null;
  /** names of the variables this start passes on */
  env: string[]; warnings?: string[];
  /** each thing that the base, the type, the job and agentnet itself name, with its source (loaded.ts) */
  named?: Named[];
  /** the claude flags of this setup */
  args: string[];
  /** a normal sign-in: the account's own Claude folder whose login this agent borrows (claudeLogin.ts) */
  login?: string;
}
const builtFile = (name: string) => join(agentRecordsDir(name, ROOT), "env.json");
/** The last good settings.json as it was built, whatever was changed in the folder since. */
const goodSettings = (name: string) => join(agentRecordsDir(name, ROOT), "settings.json");
/** Start again from the last good folder: the setup is broken now. Null when there is none, or when a file that its hooks run is gone: it would start without that hook. */
function lastGood(name: string): Built | null {
  const last = builtOf(name); if (!last || !existsSync(last.dir) || !existsSync(goodSettings(name)) || !last.hooks.every((f) => existsSync(f))) return null;
  writeJson(join(last.dir, "settings.json"), readJson(goodSettings(name)), last.dir); return last;
}
export const builtOf = (name: string): Built | null => { const b = readJson(builtFile(name)) as unknown as Built; return b.dir ? b : null; };
/** When the folder of `name` was last built (its last start), epoch ms; null before its first. */
export const builtAt = (name: string): number | null => { try { return statSync(builtFile(name)).mtimeMs; } catch { return null; } };
/** Build the folder of agent `name` from its setup. A setup that is broken or names something that is not there: a first start is refused
 *  and nothing is made; a restart (`again`) runs on the last good folder and says why in `missing`. A bad edit stops no running agent. */
export function buildEnv(name: string, o: { def: string; project: string; /** where it starts; without one, the project */ work?: string;  vars: Record<string, string | undefined>; addSkills?: string[]; addServers?: string[]; again?: boolean }): Built & { missing: string[]; token: AccountTokenRef | null } {
  const giveUp = (why: string[], e?: unknown): Built & { missing: string[]; token: AccountTokenRef | null } => {
    const last = o.again ? lastGood(name) : null, acc = last && last.account !== "own" && last.dir !== chromeSeat() ? accountToken(last.account) : null;
    if (!last || (!acc && !last.login && last.account !== "own" && last.dir !== chromeSeat())) throw e ?? new DefError(`${name} cannot start from ${o.def}, missing: ${why.join(", ")}`);
    return { ...last, missing: why, token: acc ? { env: ACCOUNT_ENV[acc.kind], account: acc.id, read: acc.read } : null };
  };
  let d: ReturnType<typeof readDef>; try { d = withLinks(readDef(o.def), name); } catch (e) { return giveUp([(e as Error).message], e); }
  // the account the spawn named wins over the type's default one: "--account work" runs on work, not on main (a setup that names its own account keeps it)
  const made = db().query("SELECT account, token_file FROM agents WHERE name = ? ORDER BY gen DESC LIMIT 1").get(name) as { account: string | null; token_file: string | null } | null, spawned = made?.account;
  if (spawned && spawned !== DEFAULT_ACCOUNT && d.account === DEFAULT_ACCOUNT) d = { ...d, account: spawned };
  const own = d.account === "own", seat = d.chrome && !own, dir = seat ? chromeSeat() : ownConfigDir(name), root = seat ? ROOT : homesDir(), acc = own || seat ? null : accountToken(d.account), login = !own && !seat && !acc && isLoginAccount(d.account) ? loginDir(d.account) : undefined;
  const { defaultMode: mode, ...rights } = d.permissions; // bypassPermissions is a flag with its own gate (agentStart.ts envOfBody), never a line in the folder
  const token = acc ? { env: ACCOUNT_ENV[acc.kind], account: acc.id, read: acc.read } : null, work = o.work ?? o.project;
  const r = resolveDef({ ...d, permissions: mode === "bypassPermissions" ? { ...rights, defaultMode: undefined } : d.permissions, skills: [...d.skills, ...(o.addSkills ?? [])], servers: [...d.servers, ...(o.addServers ?? [])] }, { project: o.work ?? o.project, vars: { ...readSharedKeys(), ...o.vars }, tokenFile: made?.token_file });
  const stop = [...(own || seat || acc || login ? [] : [`sign-in of account ${d.account}`]), ...r.missing]; if (stop.length) return giveUp(stop);
  const note = `Generated by agentnet at every start from ${[o.def, baseFile(), ...r.rules].join(", ")}. A change made here is gone at the next start: edit those files.`, head = `<!-- ${note} -->\n`;

  if (!seat) makeHome(name);
  mkdirSync(dir, { recursive: true, mode: 0o700 }); chmodSync(dir, 0o700);
  clearLoaded(dir);
  mkdirSync(join(dir, "skills"));
  const copy = (from: string, to: string) => cpSync(realPath(from), to, { recursive: true, dereference: true, mode: constants.COPYFILE_FICLONE });
  for (const [n, from] of Object.entries(r.skills)) copy(from, join(dir, "skills", n));
  const texts = r.rules.map((f) => readFileSync(f, "utf8")), who = agentTextOf(d); if (who) texts.splice(d.common ? 1 : 0, 0, who); // a standing agent: its identity's text after the base rules (standing.ts)
  writeFileSync(join(dir, "CLAUDE.md"), head + texts.join("\n\n") + browserText(d), { mode: 0o600 });
  const settings = {
    $comment: note, ...ACCOUNT_DEFAULTS, ...r.settings, ...(showThinking() ? { [THINKING_KEY]: true } : {}), hooks: r.hooks, statusLine: statusLine(r.settings.statusLine, own || seat ? null : d.account), autoMemoryDirectory: r.settings.autoMemoryDirectory === "$PROJECT_MEMORY" ? memoryDir(o.project) : r.settings.autoMemoryDirectory ?? join(agentHome(name), "memory"),
    permissions: { ...r.permissions, deny: [...new Set([...r.permissions.deny, ...denyRules(), ...ownTranscriptDeny(name, DEFAULT_PROVIDER, relative(root, dir), root)])] },
    // the scrub hides the account token from its tools, and it forces the permission mode to default: only where there is a token (a normal sign-in puts none in the env)
    env: { ...(r.settings.env as Record<string, unknown> | undefined), DISABLE_AUTOUPDATER: "1", ...(token ? childEnvGuard : {}) },
    enableAllProjectMcpServers: true, // the repo's own .mcp.json belongs to the project; without an answer the start stops at a question
    ...offInRepo(Object.keys(d.connections).filter((n) => n in r.mcpServers), work, r.settings.disabledMcpjsonServers),
  };
  writeJson(join(dir, "settings.json"), settings, root);
  const cf = claudeStateFile(dir), { mcpServers: _, ...c } = readJson(cf);
  writeJson(cf, { ...c, mcpServers: r.mcpServers, projects: { ...(c.projects as Record<string, unknown> | undefined), ...Object.fromEntries([work, realPath(work), projectOf(work)].map((p) => [p, { hasTrustDialogAccepted: true }])) }, hasCompletedOnboarding: true, autoUpdates: false, ...startAnswers(seat) }, root);
  // the same list with its sources: what agentnet adds is all that stands in the folder and in no setup
  const add = { servers: (o.addServers ?? []).filter((n) => !d.servers.includes(n)), skills: (o.addSkills ?? []).filter((n) => !d.skills.includes(n)) }, names = namedBy(d, add, work), has = new Set(names.map((n) => `${n.kind} ${n.name}`));
  const named: Named[] = [...names.map((n) => (n.kind === "memory" ? { ...n, name: String(settings.autoMemoryDirectory) } : n)),
    ...namesIn({ permissions: settings.permissions, ...(r.settings.autoMemoryDirectory ? {} : { memory: settings.autoMemoryDirectory }) }, "agentnet", work).filter((n) => !has.has(`${n.kind} ${n.name}`)), { kind: "plugin", name: "agentnet", from: "agentnet" }];
  const built: Built = {
    dir, def: o.def, name: d.name, chrome: d.chrome, account: d.account, skills: Object.keys(r.skills), mcpServers: Object.keys(r.mcpServers), plugins: Object.keys(r.plugins), rules: r.rules, hooks: r.hookFiles, tools: d.tools ?? null, env: r.env, named, warnings: r.warnings,
    ...(login ? { login } : {}),
    args: [...(d.chrome ? ["--chrome"] : []), ...(d.tools ? [`--tools=${d.tools.join(",")}`] : []), ...onlySetup(mcpFile(name), r.mcpServers), ...Object.values(r.plugins).flatMap((p) => ["--plugin-dir", p])],
  };
  mkdirSync(agentRecordsDir(name, ROOT), { recursive: true, mode: 0o700 }); writeJson(builtFile(name), built); writeJson(goodSettings(name), settings);
  return { ...built, missing: [], token };
}
/** The servers of the setup as a file for `--mcp-config`. Kept beside the agent's records, never in its folder. */
const mcpFile = (name: string) => join(agentRecordsDir(name, ROOT), "mcp.json");
/** AGENT-1262 12.1: the agent sees only what its setup names. `--strict-mcp-config` with the setup's own `--mcp-config` shuts the work folder's .mcp.json; `--setting-sources user`
 *  shuts the work folder's .claude/skills and settings (live, claude 2.1.346: proof/CLAUDE-LIVE.md). The user level is the agent's own folder (CLAUDE_CONFIG_DIR). `--mcp-config`
 *  takes every word up to the next flag, so the flags that follow stay flags. */
function onlySetup(file: string, servers: Record<string, unknown>): string[] {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 }); writeJson(file, { mcpServers: servers });
  return ["--strict-mcp-config", "--mcp-config", file, "--setting-sources", "user"];
}
/** A server of the work folder's .mcp.json (project level) wins over the agent's own entry (user level) of the same name in Claude Code. A
 *  connection that the setup gives must win: that name of .mcp.json is switched off for this agent only, in its own settings
 *  (disabledMcpjsonServers; checked with Claude Code 2.1.346: the user-level entry is then used, the other .mcp.json servers stay on).
 *  The folder's file does not change. Nothing to switch off: no key. */
function offInRepo(connections: string[], work: string, setup: unknown): { disabledMcpjsonServers?: string[] } {
  const there = new Set(mcpJsonServers(work)), own = Array.isArray(setup) ? setup.filter((x): x is string => typeof x === "string") : [];
  const off = [...new Set([...own, ...connections.filter((n) => there.has(n))])];
  return off.length ? { disabledMcpjsonServers: off } : {};
}
/** `argv` with the flags of a newly built folder in place of those of the last one (they stand together). */
export function swapEnvArgs(argv: string[], head: number, last: string[], args: string[]): string[] {
  const at = last.length ? argv.findIndex((_, i) => i >= head && last.every((a, k) => argv[i + k] === a)) : -1;
  const rest = at < 0 ? argv : [...argv.slice(0, at), ...argv.slice(at + last.length)];
  return [...rest.slice(0, head), ...args, ...rest.slice(head)];
}
