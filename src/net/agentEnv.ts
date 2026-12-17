import { connectionHeaderHelper } from "../core/connectionMcp";
// AGENT-1083: what an agent may use. Written by hand, in one folder (agentsDir()):
//   library/servers.json   each MCP server once: how it starts, and in `keys` the names of the variables it reads. Never a value
//   library/skills, hooks, plugins   each one once
//   base/setup.json        for every agent: hooks, blocked commands, settings. base/rules.md: its CLAUDE.md
//   types/<type>/setup.json   what this type or bot gets on top: names from the library. types/<type>/rules.md: more rules, if any
//   types/<type>/brain.md  who it is (brains.ts); no part of this
//   agents/<name>/setup.json  a standing agent: its identity (a type) and what it gets on top (standing.ts). Read through readDef like a type's
// This module reads the files and finds each named thing; agent-config.ts builds the agent's own folder from the answer.
import { isRules, rulesWhy } from "./eventRules";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { HOST, PORT } from "../core/config";
import { accountExists, DEFAULT_ACCOUNT } from "./accounts";
import { DefError } from "./agentHome";
import { packOf } from "../packs/load";
import { browserService, CONNECTION_NAME, getConnection, linkedConnections } from "./connections/store";
import { getBrowser } from "./browser/store";
import { brainNames } from "./brains";
import { EFFORTS } from "./routing";
import { pluginSource } from "../runtime/pluginDir";
import { isProof } from "./proofSetting";
import { isProviderKind, providerWhy, runtimeProblem } from "./defRuntime";
import type { Grant } from "./connections/types";

type Json = Record<string, unknown>;
type Hook = { matcher?: string; hooks: ({ type: string; command?: string } & Json)[] };
export type Hooks = Record<string, Hook[]>;
export interface Permissions { defaultMode?: string; allow: string[]; deny: string[]; additionalDirectories?: string[] }

const isObj = (x: unknown): x is Json => !!x && typeof x === "object" && !Array.isArray(x);
const obj = (x: unknown): Json => (isObj(x) ? x : {});
const strings = (x: unknown): string[] => (Array.isArray(x) ? x.filter((s): s is string => typeof s === "string") : []);
export const readSetupJson = (f: string): Json | null => readJson(f);
const readJson = (f: string): Json | null => { try { const j: unknown = JSON.parse(readFileSync(f, "utf8")); return isObj(j) ? j : null; } catch { return null; } };
const uniq = (l: string[]) => [...new Set(l)];

export const agentsDir = () => process.env.AGENTNET_AGENTS_DIR ?? join(homedir(), ".agents");
export const baseFile = () => join(agentsDir(), "base", "setup.json");
/** The base that ships with agentnet (config/setup/base.json): what every agent gets when the user wrote nothing. */
const shippedBase = (): Json => readJson(join(import.meta.dir, "..", "..", "config", "setup", "base.json")) ?? {};
/** The user's base/setup.json is there but no JSON object: its hooks and rights would be lost without a word. */
export const baseBroken = (): boolean => existsSync(baseFile()) && !readJson(baseFile());
/** The base of every agent: the shipped file, then the user's base/setup.json on top. A key of the user wins; `permissions.deny` is the union.
 *  `user`: the user's part to use in place of the file (a change that is not written yet). */
export function baseSetup(user: Json | null = readJson(baseFile())): Json {
  const ship = shippedBase(), mine = user ?? {}, deny = uniq([...strings(obj(ship.permissions).deny), ...strings(obj(mine.permissions).deny)]);
  const permissions = { ...obj(ship.permissions), ...obj(mine.permissions), ...(deny.length ? { deny } : {}) };
  return { ...ship, ...mine, ...(Object.keys(permissions).length ? { permissions } : {}) };
}
export const typeDir = (type: string) => join(agentsDir(), "types", type);
/** The folder of the standing agents' files: agents/<name>/setup.json (standing.ts). */
export const standingDir = () => join(agentsDir(), "agents");
export const isAgentFile = (file: string) => basename(file) === "setup.json" && dirname(dirname(file)) === standingDir();
/** What a standing agent's file says for every start: model, effort, context window and boss. Null for any other setup. */
export function startFields(file: string): { provider?: string; model?: string; effort?: string; context_window?: number; boss?: string } | null {
  if (!isAgentFile(file)) return null; const j = readJson(file) ?? {}, s = (k: string) => (typeof j[k] === "string" ? { [k]: j[k] as string } : {});
  const id: Json = typeof j.identity === "string" && plain(j.identity) ? readJson(join(typeDir(j.identity), "setup.json")) ?? {} : {}; // its identity's provider and model count when its own file names none
  const provider = typeof j.provider === "string" ? j.provider : typeof id.provider === "string" ? id.provider : undefined;
  const model = typeof j.model === "string" ? j.model : typeof j.provider === "string" && j.provider !== id.provider ? undefined : typeof id.model === "string" ? id.model : undefined;
  return { ...(provider ? { provider } : {}), ...(model ? { model } : {}), ...s("effort"), ...s("boss"), ...(Number.isInteger(j.context_window) ? { context_window: j.context_window as number } : {}) };
}
const isTypeFile = (file: string) => basename(file) === "setup.json" && dirname(dirname(file)) === join(agentsDir(), "types") && plain(basename(dirname(file)));
/** An identity is a type with a setup or a brain (brains.ts). */
export const identityExists = (id: string) => plain(id) && (existsSync(join(typeDir(id), "setup.json")) || brainNames().includes(id));
const library = () => join(agentsDir(), "library");
/** In servers.json and in hook commands: the library folder, so the files do not depend on where they lie. A setup of a team pack has its own (`lib`). */
const here = <T>(x: T, lib = library()): T => JSON.parse(JSON.stringify(x).replaceAll("$LIBRARY", lib)) as T;
/** The hooks of a setup that may run: none of a team pack without the owner's yes (packs/load.ts, contract line L2). */
const ownHooks = (def: Def, pk: ReturnType<typeof packOf>): Hooks => (pk && !pk.hooks_ok ? {} : here(def.hooks, pk?.library));

export interface Def {
  file: string; /** the name of its folder: the type, or the bot */ name: string;
  skills: string[]; servers: string[]; plugins: string[]; keys: string[];
  hooks: Hooks; permissions: Json; /** Claude Code's own settings; they win over those of the base */ settings: Json; tools?: string[]; /** agentnet tools of the registry with `needs: "grant"` that this setup allows (grants.ts) */ agentnet_tools?: string[]; chrome: boolean;
  /** false: without base/rules.md */
  common: boolean;
  /** the account it logs in with; "own" = its own sign-in, kept in its folder */
  account: string;
  /** the connections it may use (connections/), each with its grant: "read", "all" or the names of tools */
  connections: Record<string, Grant>;
  /** the agents' browsers it may use: "<service>" in the browser main, "<browser>/<service>" in another (browser/join.ts) */
  browser: string[];
  /** a standing agent's file: the identity it is made from */
  identity?: string;
  /** the runtime kind and model it names (defRuntime.ts); absent: the spawn's own pick */
  provider?: string; model?: string;
  /** the rule files after base/rules.md; without it, rules.md beside the file when there is one */
  ruleFiles?: string[];
  off?: Record<string, string[]>;
}

/** A variable that agentnet sets itself, so a setup may not name it. */
const OURS = /^(AGENTNET_|ANTHROPIC_|CLAUDE_CONFIG_DIR$|CLAUDE_SECURESTORAGE_CONFIG_DIR$|CLAUDE_CODE_OAUTH_TOKEN$)/;
const list = (ok: (s: string) => boolean) => (x: unknown) => Array.isArray(x) && x.every((s) => typeof s === "string" && ok(s));
const plain = (s: string) => /^[A-Za-z0-9][\w.@-]*$/.test(s); // a name, never a path
export const isKeys = list((s) => /^[A-Za-z_]\w*$/.test(s) && !OURS.test(s));
const isGrant = (x: unknown) => x === "read" || x === "all" || list(Boolean)(x);
/** An item of `browser`: "<service>" (in main) or "<browser>/<service>". A service is a library id or a typed site's host. */
export const BROWSER_ITEM = /^(?:([a-z0-9][a-z0-9-]{0,31})\/)?([A-Za-z0-9][A-Za-z0-9._-]{0,252})$/;
const isConnections = (x: unknown) => isObj(x) && Object.entries(x).every(([n, g]) => CONNECTION_NAME.test(n) && isGrant(g));
const isHooks = (x: unknown) => isObj(x) && Object.values(x).every((l) => Array.isArray(l) && l.every((g) => isObj(g) && Array.isArray(g.hooks) && g.hooks.every((h) => isObj(h) && typeof h.type === "string")));
/** Every field, with its check. */
const FIELDS: Record<string, (x: unknown) => boolean> = {
  description: (x) => typeof x === "string", skills: list(plain), plugins: list(plain), tools: list(Boolean), agentnet_tools: list((s) => /^[a-z][a-z0-9_]*$/.test(s)), keys: isKeys, servers: list(plain), hooks: isHooks, permissions: isObj, settings: isObj,
  chrome: (x) => typeof x === "boolean", common: (x) => typeof x === "boolean", account: (x) => typeof x === "string" && plain(x), connections: isConnections, browser: list((s) => BROWSER_ITEM.test(s)),
  events: isRules, // which events wake it (eventRules.ts); a type's list is the default of its agents
  proof: (x) => isProof(x), // the proof it delivers (proofSetting.ts)
  provider: isProviderKind, model: (x) => typeof x === "string" && x.trim() !== "", // the runtime and model it starts on (defRuntime.ts); the pair is checked together in readDef
};

/** The fields of a standing agent's file on top of those of a type (docs/api.md, Standing agents and identities). */
const OFF = ["skills", "servers", "plugins", "connections", "browser"];
const isPath = (x: unknown) => typeof x === "string" && x.startsWith("/");
export const AGENT_FIELDS: typeof FIELDS = {
  ...FIELDS, identity: (x) => typeof x === "string" && plain(x), label: (x) => typeof x === "string" && x.length <= 60,
  off: (x) => isObj(x) && Object.entries(x).every(([k, v]) => OFF.includes(k) && list(Boolean)(v)),
  effort: (x) => typeof x === "string" && EFFORTS.includes(x),
  context_window: (x) => Number.isInteger(x) && (x as number) >= 10_000 && (x as number) <= 2_000_000, memory: (x) => x === "project" || x === "own",
  copies: (x) => isObj(x) && typeof x.allowed === "boolean" && (x.max === undefined || (Number.isInteger(x.max) && (x.max as number) >= 1 && (x.max as number) <= 20)) && Object.keys(x).every((k) => k === "allowed" || k === "max"),
  boss: (x) => typeof x === "string" && /^[a-z0-9][a-z0-9-]{0,39}$/.test(x), project: isPath, env_file: isPath,
  channel: (x) => isObj(x) && typeof x.spec === "string" && typeof x.state === "string" && (x.env_file === undefined || isPath(x.env_file)) && Object.keys(x).every((k) => ["spec", "state", "env_file"].includes(k)),
};
export const BASE_FIELDS: typeof FIELDS = { description: FIELDS.description!, skills: FIELDS.skills!, servers: FIELDS.servers!, plugins: FIELDS.plugins!, hooks: isHooks, permissions: isObj, settings: isObj, default: (x) => typeof x === "boolean", builtin_toolsets: (x) => typeof x === "boolean" || (Array.isArray(x) && x.every((v) => typeof v === "string")), proof: (x) => isProof(x) };
/** The skills that the base gives every agent. */
export const baseSkills = () => strings(baseSetup().skills);
const badFields = (j: Json, fields: typeof FIELDS) => Object.keys(j).filter((k) => !fields[k]?.(j[k]));
/** Fields that can say where their value is bad and why: the path from the field ("events[0].where.foo") and one reason. The page maps a
 *  field by its first word, so a path starts with the field's name. */
export const FIELD_WHY: Record<string, (x: unknown) => { path: string; reason: string } | null> = { events: rulesWhy, provider: providerWhy };
/** One bad field in words: "events[0].kind: <reason>" when the field can say it, else its name. */
export const badText = (k: string, v: unknown, fields: typeof FIELDS) => { const w = k in fields ? FIELD_WHY[k]?.(v) : null; return w ? `${w.path}: ${w.reason}` : k in fields ? k : `${k} (not a field)`; };
/** The setup in `file` (types/<type>/setup.json, or a standing agent's agents/<name>/setup.json merged with its identity).
 *  Throws a DefError that names every bad field. `raw`: the text to read in place of the file's (a change that is not written yet). */
export function readDef(file: string, raw?: string): Def {
  if (raw === undefined) try { raw = readFileSync(file, "utf8"); } catch { if (isTypeFile(file)) return emptyIdentity(basename(dirname(file))); throw new DefError(`cannot read the setup ${file}`); }
  let fm: Json; try { const j: unknown = JSON.parse(raw); if (!isObj(j)) throw new Error("not an object"); fm = j; } catch (e) { throw new DefError(`the setup ${file}: ${(e as Error).message}`); }
  const agent = isAgentFile(file), fields = agent ? AGENT_FIELDS : FIELDS, bad = badFields(fm, fields), name = basename(dirname(file));
  if (basename(file) !== "setup.json" || !plain(name)) throw new DefError(`${file} is no setup: it is the file setup.json in a folder with the name of the type`);
  if (bad.length) throw new DefError(`the setup ${file} has bad fields: ${bad.map((k) => badText(k, fm[k], fields)).join(", ")}`);
  if (agent) return mergeAgent(file, name, fm);
  const why = runtimeProblem(fm.provider, fm.model); if (why) throw new DefError(`the setup ${file} has bad fields: ${why}`);
  return {
    file, name, ...pick(fm.provider, fm.model), skills: strings(fm.skills), plugins: strings(fm.plugins), keys: strings(fm.keys), servers: strings(fm.servers),
    hooks: (fm.hooks ?? {}) as Hooks, permissions: obj(fm.permissions), settings: obj(fm.settings), ...(fm.tools ? { tools: strings(fm.tools) } : {}), ...(fm.agentnet_tools ? { agentnet_tools: strings(fm.agentnet_tools) } : {}),
    chrome: fm.chrome === true, common: fm.common !== false, account: typeof fm.account === "string" ? fm.account : DEFAULT_ACCOUNT,
    connections: isObj(fm.connections) ? fm.connections as Record<string, Grant> : {}, browser: strings(fm.browser),
  };
}

/** The provider and model of a file, as Def fields; none for a value that is not set. */
const pick = (provider: unknown, model: unknown): Pick<Def, "provider" | "model"> => ({ ...(typeof provider === "string" ? { provider } : {}), ...(typeof model === "string" ? { model } : {}) });
/** "main/x" and "x" name the same service. */
const normItem = (item: string) => (item.startsWith("main/") ? item.slice(5) : item);
/** A standing agent's setup: its identity's, then its own on top. Lists add up and `off` takes names away; for permissions, settings and
 *  one connection's rights its own value wins, key by key. The base comes on top of this in resolveDef: no file takes a deny of it away. */
function mergeAgent(file: string, name: string, fm: Json): Def {
  const id = String(fm.identity ?? ""); if (!id) throw new DefError(`the setup ${file} names no identity`);
  if (!identityExists(id)) throw new DefError(`the identity ${id} of ${file} does not exist`);
  const typeFile = join(typeDir(id), "setup.json");
  return mergeOwn(file, name, fm, existsSync(typeFile) ? readDef(typeFile) : emptyIdentity(id));
}
/** The fields of a library server entry that only agentnet reads (its pages and the agent's keys); Claude Code never gets them. */
export const AGENTNET_ONLY_FIELDS = ["keys", "label", "about", "scopes", "clientHelp", "browser", "auth"] as const;
const claudeEntry = (c: Json): Json => Object.fromEntries(Object.entries(c).filter(([k]) => !(AGENTNET_ONLY_FIELDS as readonly string[]).includes(k)));
/** The setup of an identity without a setup.json: it gives nothing but its text. */
export const emptyIdentity = (id: string): Def => ({ file: join(typeDir(id), "setup.json"), name: id, skills: [], servers: [], plugins: [], keys: [], hooks: {}, permissions: {}, settings: {}, chrome: false, common: true, account: DEFAULT_ACCOUNT, connections: {}, browser: [] });
/** The agent's permissions on top of its identity's: its own allow, ask and defaultMode win; deny adds up, so no own list drops a deny of the identity. */
function ownPermissions(I: Json, own: Json): Json {
  const deny = uniq([...strings(I.deny), ...strings(own.deny)]);
  return { ...I, ...own, ...(deny.length ? { deny } : {}) };
}
/** A standing agent's own part `fm` on top of its identity's setup `I`. */
export function mergeOwn(file: string, name: string, fm: Json, I: Def): Def {
  const id = String(fm.identity ?? I.name);
  const off = obj(fm.off), keep = (k: string, l: string[]) => { const no = strings(off[k]).map(normItem); return l.filter((x) => !no.includes(normItem(x))); };
  const add = (k: "skills" | "servers" | "plugins" | "keys" | "browser") => keep(k, uniq([...I[k], ...strings(fm[k])]));
  const hooks: Hooks = structuredClone(I.hooks); for (const [e, g] of Object.entries((fm.hooks ?? {}) as Hooks)) hooks[e] = [...(hooks[e] ?? []), ...g];
  const settings: Json = { ...I.settings, ...obj(fm.settings) };
  if (fm.memory === "project") settings.autoMemoryDirectory = "$PROJECT_MEMORY"; else if (fm.memory === "own") delete settings.autoMemoryDirectory;
  const conns = { ...I.connections, ...(isObj(fm.connections) ? fm.connections as Record<string, Grant> : {}) }, gone = strings(off.connections);
  const tools = fm.tools ? strings(fm.tools) : I.tools, agentnetTools = uniq([...(I.agentnet_tools ?? []), ...strings(fm.agentnet_tools)]);
  // its own provider counts; an identity's model does not carry over to another provider (a model of another kind never starts)
  const provider = typeof fm.provider === "string" ? fm.provider : I.provider, model = typeof fm.model === "string" ? fm.model : typeof fm.provider === "string" && fm.provider !== I.provider ? undefined : I.model;
  const why = runtimeProblem(provider, model); if (why) throw new DefError(`the setup ${file} has bad fields: ${why}`);
  return {
    file, name, identity: id, off: Object.fromEntries(Object.entries(off).map(([k, v]) => [k, strings(v)])), ...pick(provider, model), skills: add("skills"), servers: add("servers"), plugins: add("plugins"), keys: add("keys"), browser: add("browser"), hooks,
    permissions: ownPermissions(I.permissions, obj(fm.permissions)), settings, ...(tools ? { tools } : {}), ...(agentnetTools.length ? { agentnet_tools: agentnetTools } : {}),
    chrome: typeof fm.chrome === "boolean" ? fm.chrome : I.chrome, common: typeof fm.common === "boolean" ? fm.common : I.common,
    account: typeof fm.account === "string" ? fm.account : I.account, connections: Object.fromEntries(Object.entries(conns).filter(([n]) => !gone.includes(n))),
    ruleFiles: [join(typeDir(id), "rules.md"), join(dirname(file), "rules.md")].filter((f) => existsSync(f)),
  };
}
/** The rule files of a setup after base/rules.md. */
const ruleFilesOf = (def: Def) => def.ruleFiles ?? [join(dirname(def.file), "rules.md")].filter((f) => existsSync(f));

/** Each browser and service that a setup names, in its order. */
export function namedIn(def: Pick<Def, "browser">): { browser: string; service: string }[] {
  return def.browser.flatMap((s) => { const m = BROWSER_ITEM.exec(s); return m ? [{ browser: m[1] ?? "main", service: m[2]! }] : []; });
}
/** The agent's MCP server of browser `name`: its tools are mcp__browser-<name>__*. */
export const browserServer = (name: string) => `browser-${name}`;
/** The agent's token file for a command of its folder, quoted for the shell: the path itself when the build knows it. The variable alone does
 *  not do: Claude Code's env scrub (childEnvGuard) strips AGENTNET_TOKEN_FILE from the MCP servers and header helpers it starts. A path is no secret. */
const tokenPath = (file?: string | null): string => (file ? `'${file.replaceAll("'", "'\\''")}'` : '"$AGENTNET_TOKEN_FILE"');
/** The browser tool: the library's `playwright` server without `--isolated` (a new context is a new empty profile, which the gate refuses),
 *  else Playwright's own. It goes to the gate with the agent's own token, read from its file when the tool starts: the folder holds none.
 *  The token goes in the program's environment (Playwright MCP's PLAYWRIGHT_MCP_CDP_HEADERS), never on a command line: every program of
 *  the computer can read those. */
export function browserEntry(name: string, catalog: Json, tokenFile?: string | null): Json {
  const lib = obj(catalog.playwright), own = typeof lib.command === "string" && (lib.type ?? "stdio") === "stdio";
  const program = own ? [lib.command as string, ...strings(lib.args).filter((a) => a !== "--isolated")] : ["npx", "@playwright/mcp@latest"];
  const env = obj(lib.env);
  return { type: "stdio", command: "/bin/sh", args: ["-c", `PLAYWRIGHT_MCP_CDP_HEADERS="Authorization: Bearer $(cat ${tokenPath(tokenFile)})" || exit 1; export PLAYWRIGHT_MCP_CDP_HEADERS; exec "$0" "$@"`, ...program, "--cdp-endpoint", `ws://${HOST}:${PORT}/browsers/${name}/cdp`], ...(own && Object.keys(env).length ? { env } : {}) };
}
/** The lines of the agent's start text about its browsers: the name of each tool, the owner's label and purpose, and the rule for a task that
 *  names no account. Empty without a browser. */
export function browserText(def: Pick<Def, "browser">): string {
  const named = namedIn(def), names = uniq(named.map((x) => x.browser));
  if (!names.length) return "";
  const line = (b: string) => { const r = getBrowser(b), label = r?.label || b; return `- \`${browserServer(b)}\` (tools mcp__${browserServer(b)}__*): ${label}${r?.purpose ? `: ${r.purpose}` : ""}. Services: ${named.filter((x) => x.browser === b).map((x) => x.service).join(", ")}.`; };
  return `\n\n## Browsers\nagentnet's signed-in browsers that you may use. Each one is one account: a sign-in in one never shows in another.\n${names.map(line).join("\n")}\n` +
    (names.length > 1 ? "When a task does not say which account to use, ask your boss before you open a page.\n" : "When a task does not say which account to use and this is not clearly it, ask your boss.\n");
}


/** The setup of a type, once the base says `"default": true` (the shipped base does). A type with no file gets an empty identity (readDef). Null: the start is as before. Also null while the default account has no sign-in, normal or token (a named account with none is an error): the shared path then uses the owner's own sign-in. */
export function defaultDef(type: string | null | undefined, account: string = DEFAULT_ACCOUNT): string | null {
  if (baseBroken()) throw new DefError(`${baseFile()} is no JSON object`); // it may say that this is the default
  if (baseSetup().default !== true) return null;
  if (!accountExists(account)) { // a spawn that names an account never runs on another one: only the default account may fall back to the shared path
    if (account !== DEFAULT_ACCOUNT) throw new DefError(`the account "${account}" has no sign-in: connect it in Connections, then spawn again`);
    return null;
  }
  const t = type || "misc"; // no type: the folder type `misc` (agentHome.ts), an empty identity
  if (!plain(t)) throw new DefError(`no setup for the type ${t}: it is no name`);
  return join(typeDir(t), "setup.json");
}
/** What a start passes on without being asked. */
export const BASIC_ENV = ["HOME", "USER", "LOGNAME", "SHELL", "TERM", "TMPDIR", "LANG", "PATH", "SSH_AUTH_SOCK"];
export interface Where {
  project: string;
  /** the base to check against in place of base/setup.json: a change that is not written yet (standing.ts) */
  base?: Json;
  /** the agent's token file, when the agent is known: its connections and browsers read it */
  tokenFile?: string | null;
  /** the variables this start can give, by name */
  vars: Record<string, string | undefined>;
}
export interface Resolved {
  /** each named thing that is not there */
  missing: string[]; warnings: string[];
  skills: Record<string, string>; mcpServers: Json; plugins: Record<string, string>; rules: string[];
  /** names of the variables it gets: its own keys and those of its servers */
  env: string[];
  hooks: Hooks; /** the files the hooks run */ hookFiles: string[]; permissions: Permissions; settings: Json;
}

const commands = (h: Hooks) => Object.values(h).flat().flatMap((g) => g.hooks.flatMap((x) => (x.command ? [x.command] : [])));
const expand = (s: string, project: string) => s.replace(/^~(?=\/)/, homedir()).replace(/\$\{?HOME\}?/g, homedir()).replace(/\$\{?CLAUDE_PROJECT_DIR\}?/g, project);
/** The files a hook command runs. */
const filesOf = (command: string, project: string) => command.split(/\s+/).map((w) => expand(w.replace(/["']/g, ""), project)).filter((w) => w.startsWith("/"));

/** One thing that a file names, and whose file it is: base, type, job (added for this job), repo, own (the person's own settings for the repo) or agentnet. */
export interface Named { kind: "server" | "skill" | "plugin" | "hook" | "rule" | "permission" | "memory"; name: string; from: From }
/** Where a thing comes from: the base of all agents, the type, the repo's shared files, the person's own settings for that repo, added for this job, or put there by agentnet. */
export type From = "base" | "type" | "repo" | "own" | "job" | "agentnet"
/** The rows of one settings file or setup, for the list of what an agent has loaded (loaded.ts). A hook shows the files it runs, never its whole command. */
export function namesIn(j: { hooks?: unknown; permissions?: unknown; plugins?: unknown; servers?: string[]; skills?: string[]; rules?: string[]; memory?: unknown }, from: From, project: string): Named[] {
  const row = (kind: Named["kind"]) => (name: string): Named => ({ kind, name, from }), perms = obj(j.permissions);
  const run = (c: string) => filesOf(c, project).map((f) => basename(f)).join(" ") || c.split(/\s/)[0]!;
  return [
    ...Object.entries(isHooks(j.hooks) ? j.hooks as Hooks : {}).flatMap(([event, groups]) => groups.flatMap((g) => g.hooks.map((h) => row("hook")(`${event}${g.matcher ? ` ${g.matcher}` : ""}: ${h.command ? run(h.command) : h.type}`)))),
    ...["allow", "ask", "deny"].flatMap((b) => strings(perms[b]).map((r) => row("permission")(`${b} ${r}`))),
    ...Object.entries(obj(j.plugins)).filter(([, on]) => on === true).map(([id]) => row("plugin")(id.split("@")[0]!)),
    ...(j.servers ?? []).map(row("server")), ...(j.skills ?? []).map(row("skill")), ...(j.rules ?? []).map(row("rule")), ...(typeof j.memory === "string" ? [row("memory")(j.memory)] : []),
  ];
}
/** What the base, the type and the job name, one row for each. */
export function namedBy(def: Def, add: { skills?: string[]; servers?: string[] }, project: string): Named[] {
  const b = baseSetup(), common = join(dirname(baseFile()), "rules.md"), part = (j: Json, set: Json) => ({ hooks: here(obj(j.hooks)), permissions: j.permissions, plugins: set.enabledPlugins, memory: set.autoMemoryDirectory });
  const type = namesIn({ ...part(def as unknown as Json, def.settings), hooks: ownHooks(def, packOf(def.file)), plugins: { ...obj(def.settings.enabledPlugins), ...Object.fromEntries(def.plugins.map((p) => [p, true])) }, servers: [...def.servers, ...Object.keys(def.connections), ...uniq(namedIn(def).map((x) => browserServer(x.browser)))], skills: def.skills, rules: ruleFilesOf(def) }, "type", project);
  const keepBase = (k: string) => strings(b[k]).filter((n) => !strings(def.off?.[k]).map(normItem).includes(normItem(n)));
  const plugins = { ...(def.settings.enabledPlugins ? {} : obj(obj(b.settings).enabledPlugins)), ...Object.fromEntries(keepBase("plugins").map((n) => [n, true])) };
  return [...namesIn({ ...part(b, obj(b.settings)), plugins, ...(def.settings.autoMemoryDirectory ? { memory: null } : {}), rules: def.common ? [common] : [], skills: keepBase("skills"), servers: keepBase("servers") }, "base", project), ...type, ...namesIn(add, "job", project)];
}

/** `def` with the built-in connections that name agent `agent` (connections/store.ts): a link is on the connection, not in the setup. */
export const withLinks = (def: Def, agent: string): Def => ({ ...def, connections: { ...def.connections, ...linkedConnections(agent) } });

/** How an agent reaches connection `name`: an MCP server at agentnet's address, with the agent's own token. No secret. */
export const connectionEntry = (name: string, tokenFile?: string | null) => ({
  type: "http", url: `http://${HOST}:${PORT}/connections/${name}/mcp`,
  headersHelper: connectionHeaderHelper(tokenPath(tokenFile)),
});

/** Find everything `def` names, plus what the base gives. Reads only. */
export function resolveDef(def: Def, o: Where): Resolved {
  const all = baseSetup(o.base), missing = badFields(all, BASE_FIELDS).map((k) => `field ${k} of ${baseFile()} (bad)`); if (!o.base && baseBroken()) missing.push(`file ${baseFile()}`);
  const need = <T>(names: string[], what: string, find: (n: string) => T | undefined): Record<string, T> =>
    Object.fromEntries(uniq(names).flatMap((n) => { const x = find(n); if (x === undefined) missing.push(`${what} ${n}`); return x === undefined ? [] : [[n, x]]; }));
  // a setup of a team pack: its own library first, then the one of the user (contract line L1); a pack that changed after the yes does not start
  const pk = packOf(def.file), libs = [...(pk ? [pk.library] : []), library()];
  if (pk?.changed) missing.push(`the accepted files of the pack ${pk.name}: they changed after the install, or it is not installed. Install it again`);
  const kept = (dir: string, holds: string) => (n: string) => libs.map((l) => join(l, dir, n)).find((d) => existsSync(join(d, holds)));

  const warnings: string[] = [];
  const baseNames = (k: string) => strings(all[k]).filter((n) => !strings(def.off?.[k]).map(normItem).includes(normItem(n)));
  const items = (k: "skills" | "plugins", what: string, find: (n: string) => string | undefined) => {
    const strict = need(uniq([...(o.base ? baseNames(k) : []), ...def[k]]), what, find);
    if (!o.base) for (const n of baseNames(k)) if (!def[k].includes(n)) { const v = find(n); if (v) strict[n] = v; else warnings.push(`${what} ${n} is unavailable`); }
    return strict;
  };
  const skills = items("skills", "skill", kept("skills", "SKILL.md")), plugins = items("plugins", "plugin", kept("plugins", ".claude-plugin"));
  const catalog: Json = Object.assign({}, ...libs.toReversed().map((l) => here(readJson(join(l, "servers.json")) ?? {}, l)));
  const named = need(def.servers, "server", (n) => (isObj(catalog[n]) ? catalog[n] : undefined));
  for (const n of baseNames("servers")) {
    if (def.servers.includes(n)) continue;
    const c = obj(catalog[n]), keys = strings(c.keys), command = typeof c.command === "string" ? c.command : "";
    const refs = [...JSON.stringify(c).matchAll(/\$\{(\w+)\}/g)].map((x) => x[1]!);
    const program = !command || (command.startsWith("/") ? existsSync(command) : !!Bun.which(command));
    const cwd = typeof c.cwd !== "string" || existsSync(c.cwd);
    if (!isObj(catalog[n]) || !isKeys(keys) || keys.some((k) => o.vars[k] === undefined) || refs.some((k) => !keys.includes(k) && !BASIC_ENV.includes(k)) || !program || !cwd) { warnings.push(`server ${n} is unavailable`); continue; }
    named[n] = c;
  }
  const theirs = Object.values(named).flatMap((c) => strings(c.keys));
  const mcpServers: Json = Object.fromEntries(Object.entries(named).map(([n, c]) => [n, claudeEntry(c)])), env = uniq([...def.keys, ...theirs]);
  if (!isKeys(env)) missing.push("a server with a bad name in its keys");
  need(env, "key", (n) => o.vars[n]);
  for (const [n, c] of Object.entries(mcpServers)) for (const v of uniq([...JSON.stringify(c).matchAll(/\$\{(\w+)\}/g)].map((x) => x[1]!))) if (!env.includes(v) && !BASIC_ENV.includes(v)) missing.push(`key ${v} (not in the keys of the server ${n})`);
  for (const n of Object.keys(def.connections)) { // the local address and the agent's own token; agentnet puts the service's key in (connections/gateway.ts)
    if (n in mcpServers) missing.push(`connection ${n} (a server has the same name)`); else if (!getConnection(n)) missing.push(`connection ${n}`); else mcpServers[n] = connectionEntry(n, o.tokenFile);
  }
  for (const b of uniq(namedIn(def).map((x) => x.browser))) { // the gate's address; a service that is not signed in yet starts: the agent shows the need
    const rec = getBrowser(b), key = browserServer(b);
    if (b !== "main" && !rec) { missing.push(`browser ${b}`); continue; }
    for (const { service } of namedIn(def).filter((x) => x.browser === b)) if (!browserService(service)?.browser && !rec?.addresses?.[service]) missing.push(`browser ${b}/${service}`);
    if (key in mcpServers) missing.push(`browser ${b} (a server has the same name)`); else mcpServers[key] = browserEntry(b, catalog, o.tokenFile);
  }
  const common = join(dirname(baseFile()), "rules.md"), rules = [...(def.common && existsSync(common) ? [common] : []), ...ruleFilesOf(def)]; // base/rules.md only when it exists
  need(rules, "rule file", (f) => (existsSync(f) ? f : undefined));

  const hooks: Hooks = here(isHooks(all.hooks) ? all.hooks as Hooks : {}); // a hook whose file is gone would let everything pass
  for (const [event, groups] of Object.entries(ownHooks(def, pk))) hooks[event] = [...(hooks[event] ?? []), ...groups];
  const files = uniq(commands(hooks).flatMap((c) => filesOf(c, o.project)));
  need(files, "hook file", (f) => (existsSync(f) ? f : undefined));
  // agentnet's own hook, for every setup: a connector's question to the owner goes to the chat, and the answer back (AGENT-1325)
  const ask = join(pluginSource(), "hooks", "elicitation.ts");
  if (existsSync(ask)) hooks.Elicitation = [...(hooks.Elicitation ?? []), { hooks: [{ type: "command", command: `"${process.execPath}" "${ask}"`, timeout: 1800 }] }];

  const base = obj(all.permissions), mine = def.permissions, both = (k: string) => uniq([...strings(base[k]), ...strings(mine[k])]);
  const permissions = { ...base, ...mine, allow: both("allow"), deny: both("deny") } as Permissions;
  return { missing, warnings, skills, mcpServers, plugins, rules, env, hooks, hookFiles: files, permissions, settings: here({ ...obj(all.settings), ...def.settings }) };
}
