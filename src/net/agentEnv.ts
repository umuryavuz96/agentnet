// AGENT-1083: what an agent may use. Written by hand, in one folder (agentsDir()):
//   library/servers.json   each MCP server once: how it starts, and in `keys` the names of the variables it reads. Never a value
//   library/skills, hooks, plugins   each one once
//   base/setup.json        for every agent: hooks, blocked commands, settings. base/rules.md: its CLAUDE.md
//   types/<type>/setup.json   what this type or bot gets on top: names from the library. types/<type>/rules.md: more rules, if any
//   types/<type>/brain.md  who it is (brains.ts); no part of this
// This module reads the files and finds each named thing; agent-config.ts builds the agent's own folder from the answer.
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { HOST, PORT } from "../core/config";
import { DEFAULT_ACCOUNT } from "./accounts";
import { DefError } from "./agentHome";
import { packOf } from "../packs/load";
import { browserService, CONNECTION_NAME, getConnection } from "./connections/store";
import { getBrowser } from "./browser/store";
import type { Grant } from "./connections/types";

type Json = Record<string, unknown>;
type Hook = { matcher?: string; hooks: ({ type: string; command?: string } & Json)[] };
export type Hooks = Record<string, Hook[]>;
export interface Permissions { defaultMode?: string; allow: string[]; deny: string[]; additionalDirectories?: string[] }

const isObj = (x: unknown): x is Json => !!x && typeof x === "object" && !Array.isArray(x);
const obj = (x: unknown): Json => (isObj(x) ? x : {});
const strings = (x: unknown): string[] => (Array.isArray(x) ? x.filter((s): s is string => typeof s === "string") : []);
const readJson = (f: string): Json | null => { try { const j: unknown = JSON.parse(readFileSync(f, "utf8")); return isObj(j) ? j : null; } catch { return null; } };
const uniq = (l: string[]) => [...new Set(l)];

export const agentsDir = () => process.env.AGENTNET_AGENTS_DIR ?? join(homedir(), ".agents");
export const baseFile = () => join(agentsDir(), "base", "setup.json");
export const typeDir = (type: string) => join(agentsDir(), "types", type);
const library = () => join(agentsDir(), "library");
/** In servers.json and in hook commands: the library folder, so the files do not depend on where they lie. A setup of a team pack has its own (`lib`). */
const here = <T>(x: T, lib = library()): T => JSON.parse(JSON.stringify(x).replaceAll("$LIBRARY", lib)) as T;
/** The hooks of a setup that may run: none of a team pack without the owner's yes (packs/load.ts, contract line L2). */
const ownHooks = (def: Def, pk: ReturnType<typeof packOf>): Hooks => (pk && !pk.hooks_ok ? {} : here(def.hooks, pk?.library));

export interface Def {
  file: string; /** the name of its folder: the type, or the bot */ name: string;
  skills: string[]; servers: string[]; plugins: string[]; keys: string[];
  hooks: Hooks; permissions: Json; /** Claude Code's own settings; they win over those of the base */ settings: Json; tools?: string[]; chrome: boolean;
  /** false: without base/rules.md */
  common: boolean;
  /** the account it logs in with; "own" = its own sign-in, kept in its folder */
  account: string;
  /** the connections it may use (connections/), each with its grant: "read", "all" or the names of tools */
  connections: Record<string, Grant>;
  /** the agents' browsers it may use: "<service>" in the browser main, "<browser>/<service>" in another (browser/join.ts) */
  browser: string[];
}

/** A variable that agentnet sets itself, so a setup may not name it. */
const OURS = /^(AGENTNET_|ANTHROPIC_|CLAUDE_CONFIG_DIR$|CLAUDE_CODE_OAUTH_TOKEN$)/;
const list = (ok: (s: string) => boolean) => (x: unknown) => Array.isArray(x) && x.every((s) => typeof s === "string" && ok(s));
const plain = (s: string) => /^[A-Za-z0-9][\w.@-]*$/.test(s); // a name, never a path
const isKeys = list((s) => /^[A-Za-z_]\w*$/.test(s) && !OURS.test(s));
const isGrant = (x: unknown) => x === "read" || x === "all" || list(Boolean)(x);
/** An item of `browser`: "<service>" (in main) or "<browser>/<service>". A service is a library id or a typed site's host. */
export const BROWSER_ITEM = /^(?:([a-z0-9][a-z0-9-]{0,31})\/)?([A-Za-z0-9][A-Za-z0-9._-]{0,252})$/;
const isConnections = (x: unknown) => isObj(x) && Object.entries(x).every(([n, g]) => CONNECTION_NAME.test(n) && isGrant(g));
const isHooks = (x: unknown) => isObj(x) && Object.values(x).every((l) => Array.isArray(l) && l.every((g) => isObj(g) && Array.isArray(g.hooks) && g.hooks.every((h) => isObj(h) && typeof h.type === "string")));
/** Every field, with its check. */
const FIELDS: Record<string, (x: unknown) => boolean> = {
  description: (x) => typeof x === "string", skills: list(plain), plugins: list(plain), tools: list(Boolean), keys: isKeys, servers: list(plain), hooks: isHooks, permissions: isObj, settings: isObj,
  chrome: (x) => typeof x === "boolean", common: (x) => typeof x === "boolean", account: (x) => typeof x === "string" && plain(x), connections: isConnections, browser: list((s) => BROWSER_ITEM.test(s)),
};

const BASE_FIELDS: typeof FIELDS = { description: FIELDS.description!, hooks: isHooks, permissions: isObj, settings: isObj, default: (x) => typeof x === "boolean" };
const badFields = (j: Json, fields: typeof FIELDS) => Object.keys(j).filter((k) => !fields[k]?.(j[k]));
/** The setup in `file` (types/<type>/setup.json). Throws a DefError that names every bad field. */
export function readDef(file: string): Def {
  let raw: string; try { raw = readFileSync(file, "utf8"); } catch { throw new DefError(`cannot read the setup ${file}`); }
  let fm: Json; try { const j: unknown = JSON.parse(raw); if (!isObj(j)) throw new Error("not an object"); fm = j; } catch (e) { throw new DefError(`the setup ${file}: ${(e as Error).message}`); }
  const bad = badFields(fm, FIELDS), name = basename(dirname(file));
  if (basename(file) !== "setup.json" || !plain(name)) throw new DefError(`${file} is no setup: it is the file setup.json in a folder with the name of the type`);
  if (bad.length) throw new DefError(`the setup ${file} has bad fields: ${bad.map((k) => (k in FIELDS ? k : `${k} (not a field)`)).join(", ")}`);
  return {
    file, name, skills: strings(fm.skills), plugins: strings(fm.plugins), keys: strings(fm.keys), servers: strings(fm.servers),
    hooks: (fm.hooks ?? {}) as Hooks, permissions: obj(fm.permissions), settings: obj(fm.settings), ...(fm.tools ? { tools: strings(fm.tools) } : {}),
    chrome: fm.chrome === true, common: fm.common !== false, account: typeof fm.account === "string" ? fm.account : DEFAULT_ACCOUNT,
    connections: isObj(fm.connections) ? fm.connections as Record<string, Grant> : {}, browser: strings(fm.browser),
  };
}

/** Each browser and service that a setup names, in its order. */
export function namedIn(def: Pick<Def, "browser">): { browser: string; service: string }[] {
  return def.browser.flatMap((s) => { const m = BROWSER_ITEM.exec(s); return m ? [{ browser: m[1] ?? "main", service: m[2]! }] : []; });
}
/** The agent's MCP server of browser `name`: its tools are mcp__browser-<name>__*. */
export const browserServer = (name: string) => `browser-${name}`;
/** The browser tool: the library's `playwright` server without `--isolated` (a new context is a new empty profile, which the gate refuses),
 *  else Playwright's own. It goes to the gate with the agent's own token, read from its file when the tool starts: the folder holds none.
 *  The token goes in the program's environment (Playwright MCP's PLAYWRIGHT_MCP_CDP_HEADERS), never on a command line: every program of
 *  the computer can read those. */
export function browserEntry(name: string, catalog: Json): Json {
  const lib = obj(catalog.playwright), own = typeof lib.command === "string" && (lib.type ?? "stdio") === "stdio";
  const program = own ? [lib.command as string, ...strings(lib.args).filter((a) => a !== "--isolated")] : ["npx", "@playwright/mcp@latest"];
  const env = obj(lib.env);
  return { type: "stdio", command: "/bin/sh", args: ["-c", `PLAYWRIGHT_MCP_CDP_HEADERS="Authorization: Bearer $(cat "$AGENTNET_TOKEN_FILE")" || exit 1; export PLAYWRIGHT_MCP_CDP_HEADERS; exec "$0" "$@"`, ...program, "--cdp-endpoint", `ws://${HOST}:${PORT}/browsers/${name}/cdp`], ...(own && Object.keys(env).length ? { env } : {}) };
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


/** The setup of a type, once the owner makes this the default with `"default": true` in base/setup.json. Null: the start is as before. */
export function defaultDef(type: string | null | undefined): string | null {
  const base = readJson(baseFile()); if (!base && existsSync(baseFile())) throw new DefError(`${baseFile()} is no JSON object`); // it may say that this is the default
  if (base?.default !== true) return null;
  const f = join(typeDir(type ?? ""), "setup.json"); if (!type || !existsSync(f)) throw new DefError(`no setup for the type ${type ?? "(none)"} (${f}): write one, or say why it keeps the shared setup (--shared)`);
  return f;
}
/** What a start passes on without being asked. */
export const BASIC_ENV = ["HOME", "USER", "LOGNAME", "SHELL", "TERM", "TMPDIR", "LANG", "PATH", "SSH_AUTH_SOCK"];
export interface Where {
  project: string;
  /** the variables this start can give, by name */
  vars: Record<string, string | undefined>;
}
export interface Resolved {
  /** each named thing that is not there */
  missing: string[];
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
  const b = readJson(baseFile()) ?? {}, common = join(dirname(baseFile()), "rules.md"), own = join(dirname(def.file), "rules.md"), part = (j: Json, set: Json) => ({ hooks: here(obj(j.hooks)), permissions: j.permissions, plugins: set.enabledPlugins, memory: set.autoMemoryDirectory });
  const type = namesIn({ ...part(def as unknown as Json, def.settings), hooks: ownHooks(def, packOf(def.file)), plugins: { ...obj(def.settings.enabledPlugins), ...Object.fromEntries(def.plugins.map((p) => [p, true])) }, servers: [...def.servers, ...Object.keys(def.connections), ...uniq(namedIn(def).map((x) => browserServer(x.browser)))], skills: def.skills, rules: existsSync(own) ? [own] : [] }, "type", project);
  return [...namesIn({ ...part(b, obj(b.settings)), ...(def.settings.enabledPlugins ? { plugins: {} } : {}), ...(def.settings.autoMemoryDirectory ? { memory: null } : {}), rules: def.common ? [common] : [] }, "base", project), ...type, ...namesIn(add, "job", project)];
}

/** How an agent reaches connection `name`: an MCP server at agentnet's address, with the agent's own token. No secret. */
export const connectionEntry = (name: string) => ({
  type: "http", url: `http://${HOST}:${PORT}/connections/${name}/mcp`,
  headersHelper: `printf '{"Authorization":"Bearer %s"}' "$(cat "$AGENTNET_TOKEN_FILE")"`,
});

/** Find everything `def` names, plus what the base gives. Reads only. */
export function resolveDef(def: Def, o: Where): Resolved {
  const all = readJson(baseFile()), missing = all ? badFields(all, BASE_FIELDS).map((k) => `field ${k} of ${baseFile()} (bad)`) : [`file ${baseFile()}`];
  const need = <T>(names: string[], what: string, find: (n: string) => T | undefined): Record<string, T> =>
    Object.fromEntries(uniq(names).flatMap((n) => { const x = find(n); if (x === undefined) missing.push(`${what} ${n}`); return x === undefined ? [] : [[n, x]]; }));
  // a setup of a team pack: its own library first, then the one of the user (contract line L1); a pack that changed after the yes does not start
  const pk = packOf(def.file), libs = [...(pk ? [pk.library] : []), library()];
  if (pk?.changed) missing.push(`the accepted files of the pack ${pk.name}: they changed after the install, or it is not installed. Install it again`);
  const kept = (dir: string, holds: string) => (n: string) => libs.map((l) => join(l, dir, n)).find((d) => existsSync(join(d, holds)));

  const skills = need(def.skills, "skill", kept("skills", "SKILL.md")), plugins = need(def.plugins, "plugin", kept("plugins", ".claude-plugin"));
  const catalog: Json = Object.assign({}, ...libs.toReversed().map((l) => here(readJson(join(l, "servers.json")) ?? {}, l))), named = need(def.servers, "server", (n) => (isObj(catalog[n]) ? catalog[n] : undefined)), theirs = Object.values(named).flatMap((c) => strings(c.keys));
  const mcpServers: Json = Object.fromEntries(Object.entries(named).map(([n, { keys: _, ...c }]) => [n, c])), env = uniq([...def.keys, ...theirs]);
  if (!isKeys(env)) missing.push("a server with a bad name in its keys");
  need(env, "key", (n) => o.vars[n]);
  // a server that reads a variable starts broken without it, so the library has to name it
  for (const [n, c] of Object.entries(mcpServers)) for (const v of uniq([...JSON.stringify(c).matchAll(/\$\{(\w+)\}/g)].map((x) => x[1]!))) if (!env.includes(v) && !BASIC_ENV.includes(v)) missing.push(`key ${v} (not in the keys of the server ${n})`);
  for (const n of Object.keys(def.connections)) { // the local address and the agent's own token; agentnet puts the service's key in (connections/gateway.ts)
    if (n in mcpServers) missing.push(`connection ${n} (a server has the same name)`); else if (!getConnection(n)) missing.push(`connection ${n}`); else mcpServers[n] = connectionEntry(n);
  }
  for (const b of uniq(namedIn(def).map((x) => x.browser))) { // the gate's address; a service that is not signed in yet starts: the agent shows the need
    const rec = getBrowser(b), key = browserServer(b);
    if (b !== "main" && !rec) { missing.push(`browser ${b}`); continue; }
    for (const { service } of namedIn(def).filter((x) => x.browser === b)) if (!browserService(service)?.browser && !rec?.addresses?.[service]) missing.push(`browser ${b}/${service}`);
    if (key in mcpServers) missing.push(`browser ${b} (a server has the same name)`); else mcpServers[key] = browserEntry(b, catalog);
  }
  const common = join(dirname(baseFile()), "rules.md"), own = join(dirname(def.file), "rules.md"), rules = [...(def.common ? [common] : []), ...(existsSync(own) ? [own] : [])];
  need(rules, "rule file", (f) => (existsSync(f) ? f : undefined));

  const hooks: Hooks = here(isHooks(all?.hooks) ? all!.hooks as Hooks : {}); // a hook whose file is gone would let everything pass
  for (const [event, groups] of Object.entries(ownHooks(def, pk))) hooks[event] = [...(hooks[event] ?? []), ...groups];
  const files = uniq(commands(hooks).flatMap((c) => filesOf(c, o.project)));
  need(files, "hook file", (f) => (existsSync(f) ? f : undefined));

  const base = obj(all?.permissions), mine = def.permissions, both = (k: string) => uniq([...strings(base[k]), ...strings(mine[k])]);
  const permissions = { ...base, ...mine, allow: both("allow"), deny: both("deny") } as Permissions;
  return { missing, skills, mcpServers, plugins, rules, env, hooks, hookFiles: files, permissions, settings: here({ ...obj(all?.settings), ...def.settings }) };
}
