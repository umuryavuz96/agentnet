// "Who may use it": per type, the owner chooses a connection's tools (off, read, all), a browser service (on, off) and a program of the
// library (on, off), each apart. A change writes only the value of `connections`, `browser` or `servers` in the type's setup.json: every other byte stays, so the owner's diff shows only the
// change. `version` is a hash of the file: a file that changed meanwhile is not overwritten.
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { agentsDir, BROWSER_ITEM, readDef, standingDir, typeDir } from "../agentEnv";
import { programIds } from "../connections/programs";
import { browserService, getConnection, isServerOf, serviceFor } from "../connections/store";
import type { Connection } from "../connections/types";
import type { Grant, Rights } from "../connections/types";
import { getBrowser } from "./store";
import { BrowserError } from "./types";

const TYPE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
export type Tools = "off" | "read" | "all" | "some";
/** `direct`: the type names the connection's service under `servers` too, so it would get it twice. */
export interface TypeChoice { type: string; tools?: Tools; browser?: "on" | "off"; server?: "on" | "off"; direct?: true; version: string }
type Query = { connection?: string; browser?: string; server?: string };

const versionOf = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 16);
const fileOf = (type: string) => join(typeDir(type), "setup.json");
const toolsOf = (g: Grant | undefined): Tools => g === undefined ? "off" : Array.isArray(g) ? "some" : g;
/** "main/x" and "x" name the same service. */
const norm = (item: string) => item.startsWith("main/") ? item.slice(5) : item;

/** A browser item that names a known browser and a service it can hold. Throws 404 with the plain reason. */
function mustItem(item: string): string {
  const m = BROWSER_ITEM.exec(item);
  if (!m) throw new BrowserError(`${item} is no browser service: give <service> or <browser>/<service>`, 422);
  const browser = m[1] ?? "main", service = m[2]!, rec = getBrowser(browser);
  if (browser !== "main" && !rec) throw new BrowserError(`no browser ${browser}`, 404);
  if (!browserService(service)?.browser && !rec?.addresses?.[service]) throw new BrowserError(`the browser ${browser} has no service ${service}`, 404);
  return norm(item);
}

/** A program of the library. Throws 404 with the plain reason. */
function mustProgram(id: unknown): string {
  if (typeof id !== "string" || !programIds().includes(id)) throw new BrowserError(`no program ${String(id)} in library/servers.json`, 404);
  return id;
}

/** A server name under `servers` that is the connection's service: its id, or a library entry at the service's address (an own entry
 *  that the catalog has under another id). */
function directOf(c: Connection): (server: string) => boolean {
  const url = serviceFor(c)?.url;
  return (server) => server === c.service || (!!url && isServerOf(server, url));
}

function choiceOf(type: string, text: string, q: Query): TypeChoice {
  const d = readDef(fileOf(type)), out: TypeChoice = { type, version: versionOf(text) };
  if (q.connection) {
    out.tools = toolsOf(d.connections[q.connection]);
    const c = getConnection(q.connection);
    if (c && d.servers.some(directOf(c))) out.direct = true;
  }
  if (q.server) out.server = d.servers.includes(q.server) ? "on" : "off";
  if (q.browser) out.browser = d.browser.some((x) => norm(x) === norm(q.browser!)) ? "on" : "off";
  return out;
}

/** Every type with a setup, and its choice for this connection and this browser service. A broken setup is left out. */
export function listWho(q: Query): { limit?: Rights; types: TypeChoice[] } {
  let limit: Rights | undefined;
  if (q.connection) { const c = getConnection(q.connection); if (!c) throw new BrowserError(`no connection ${q.connection}`, 404); limit = c.rights; }
  if (q.browser) mustItem(q.browser);
  if (q.server) mustProgram(q.server);
  let types: string[] = []; try { types = readdirSync(join(agentsDir(), "types")).filter((t) => TYPE.test(t)).sort(); } catch { /* no setups */ }
  const out = types.flatMap((t) => { try { return [choiceOf(t, readFileSync(fileOf(t), "utf8"), q)]; } catch { return []; } });
  return { ...(limit ? { limit } : {}), types: out };
}

export interface WhoChange { version?: unknown; connection?: unknown; tools?: unknown; move?: unknown; browser?: unknown; server?: unknown; on?: unknown }
/** One change of one type: a connection's tools (`move`: in place of the direct entry of its service), a browser service on or off, or a
 *  program on or off. */
export function setWho(type: string, v: WhoChange): TypeChoice {
  if (!TYPE.test(type) || !existsSync(fileOf(type))) throw new BrowserError(`no type ${type}`, 404);
  const file = fileOf(type), text = readFileSync(file, "utf8"), d = readDef(file);
  const isTools = v.connection !== undefined, isBrowser = v.browser !== undefined, isServer = v.server !== undefined;
  if (Number(isTools) + Number(isBrowser) + Number(isServer) !== 1) throw new BrowserError("give connection and tools, browser and on, or server and on", 422);
  let key: "connections" | "browser" | "servers", value: unknown, also: [string, unknown] | null = null;
  if (isTools) {
    const c = typeof v.connection === "string" ? getConnection(v.connection) : null;
    if (!c) throw new BrowserError(`no connection ${String(v.connection)}`, 404);
    if (v.tools !== "off" && v.tools !== "read" && v.tools !== "all") throw new BrowserError("tools must be off, read or all", 422);
    if (v.tools === "all" && c.rights === "read") throw new BrowserError(`the connection ${c.name} has read rights only: a type cannot get more`, 422);
    if (v.move !== undefined && v.move !== true) throw new BrowserError("move must be true or left out", 422);
    if (v.move && v.tools === "off") throw new BrowserError("a move gives the connection: tools must be read or all", 422);
    const { [c.name]: _, ...rest } = d.connections;
    key = "connections"; value = v.tools === "off" ? rest : { ...d.connections, [c.name]: v.tools };
    if (v.move) { const direct = directOf(c); also = ["servers", d.servers.filter((s) => !direct(s))]; } // one write: never a start that sees both
  } else if (isServer) {
    const id = mustProgram(v.server);
    if (typeof v.on !== "boolean") throw new BrowserError("on must be true or false", 422);
    key = "servers"; value = v.on ? (d.servers.includes(id) ? d.servers : [...d.servers, id]) : d.servers.filter((s) => s !== id);
  } else {
    if (typeof v.browser !== "string") throw new BrowserError("browser must be <service> or <browser>/<service>", 422);
    if (typeof v.on !== "boolean") throw new BrowserError("on must be true or false", 422);
    const item = mustItem(v.browser), had = d.browser.some((x) => norm(x) === item);
    key = "browser"; value = v.on ? (had ? d.browser : [...d.browser, item]) : d.browser.filter((x) => norm(x) !== item);
  }
  if (v.version !== versionOf(text)) throw new BrowserError(`the setup of ${type} changed meanwhile: read it again`, 409);
  const one = withField(text, key, value), next = also ? withField(one, also[0], also[1]) : one;
  writeKept(file, text, next, `the setup of ${type}`);
  return choiceOf(type, next, isTools ? { connection: v.connection as string } : isServer ? { server: v.server as string } : { browser: v.browser as string });
}

const setupSubs = new Set<(file: string) => void>();
/** Hear each setup file that this module writes (needs.ts: a server need whose setup got the connection). */
export function onSetup(fn: (file: string) => void): () => void { setupSubs.add(fn); return () => { setupSubs.delete(fn); }; }

/** Tell the listeners that a setup file changed: every writer of a setup file calls this, so no listener depends on who wrote it. */
export function announceSetup(file: string): void { for (const f of setupSubs) try { f(file); } catch { /* one listener never stops the write */ } }

/** A browser was removed: no setup names it any more (the types' files and the standing agents' own files). Only the `browser` list changes;
 *  an item names it as `<name>/<service>`. Returns the files that changed. A file that is not valid JSON stays as it is. */
export function dropBrowserFromSetups(name: string): string[] {
  const files: string[] = [];
  try { for (const t of readdirSync(join(agentsDir(), "types"))) if (TYPE.test(t)) files.push(fileOf(t)); } catch { /* no setups */ }
  try { for (const a of readdirSync(standingDir())) if (AGENT.test(a)) files.push(agentFile(a)); } catch { /* no standing agents */ }
  const changed: string[] = [];
  for (const file of files) {
    try {
      const text = readFileSync(file, "utf8"), own = JSON.parse(text) as Record<string, unknown>;
      if (!Array.isArray(own.browser)) continue;
      const keep = own.browser.filter((x) => !(typeof x === "string" && BROWSER_ITEM.exec(x)?.[1] === name));
      if (keep.length === own.browser.length) continue;
      writeKept(file, text, withField(text, "browser", keep), `the setup ${file}`); changed.push(file);
    } catch { /* an unreadable setup is left for its owner */ }
  }
  return changed;
}

/** Write `next` in place of `text`, unless the file changed meanwhile (409). */
function writeKept(file: string, text: string, next: string, what: string) {
  if (next === text) return;
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, next, { mode: statSync(file).mode & 0o777 });
  if (readFileSync(file, "utf8") !== text) { rmSync(tmp, { force: true }); throw new BrowserError(`${what} changed meanwhile: read it again`, 409); }
  renameSync(tmp, file);
  announceSetup(file);
}

// ---- a standing agent's own file (agents/<name>/setup.json): a connection's tools, and the move of the connect window ----------------

const AGENT = /^[a-z0-9][a-z0-9-]{0,39}$/;
const agentFile = (name: string) => join(standingDir(), name, "setup.json");
/** The choice of a standing agent for a connection, as its start merges its file with its identity. */
export interface AgentChoice { agent: string; tools: Tools; direct?: true; version: string }
const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const strings = (x: unknown): string[] => (Array.isArray(x) ? x.filter((s): s is string => typeof s === "string") : []);
function agentChoiceOf(name: string, text: string, connection: string): AgentChoice {
  const d = readDef(agentFile(name), text), c = getConnection(connection), out: AgentChoice = { agent: name, tools: toolsOf(d.connections[connection]), version: versionOf(text) };
  if (c && d.servers.some(directOf(c))) out.direct = true;
  return out;
}
function mustAgent(name: string): string {
  if (!AGENT.test(name) || !existsSync(agentFile(name))) throw new BrowserError(`no standing agent ${name} with a file`, 404);
  return readFileSync(agentFile(name), "utf8");
}
export function whoOfAgent(name: string, q: Query): AgentChoice {
  const text = mustAgent(name);
  if (!q.connection) throw new BrowserError("give connection", 422);
  if (!getConnection(q.connection)) throw new BrowserError(`no connection ${q.connection}`, 404);
  return agentChoiceOf(name, text, q.connection);
}
/** A connection's tools in a standing agent's own file. `move`: in place of the direct entry of its service: its own entry goes, and an
 *  entry that its identity gives goes under its `off`; the identity's file stays. Programs and browser services: PATCH /v1/panel/standing. */
export function setWhoOfAgent(name: string, v: WhoChange): AgentChoice {
  const file = agentFile(name), text = mustAgent(name);
  if (v.browser !== undefined || v.server !== undefined) throw new BrowserError(`${name} has a file: change its programs and browser services with PATCH /v1/panel/standing/${name}`, 422);
  const c = typeof v.connection === "string" ? getConnection(v.connection) : null;
  if (!c) throw new BrowserError(`no connection ${String(v.connection)}`, 404);
  if (v.tools !== "off" && v.tools !== "read" && v.tools !== "all") throw new BrowserError("tools must be off, read or all", 422);
  if (v.tools === "all" && c.rights === "read") throw new BrowserError(`the connection ${c.name} has read rights only: an agent cannot get more`, 422);
  if (v.move !== undefined && v.move !== true) throw new BrowserError("move must be true or left out", 422);
  if (v.move && v.tools === "off") throw new BrowserError("a move gives the connection: tools must be read or all", 422);
  if (v.version !== versionOf(text)) throw new BrowserError(`the file of ${name} changed meanwhile: read it again`, 409);
  const own = JSON.parse(text) as Record<string, unknown>, d = readDef(file, text), conns = isObj(own.connections) ? own.connections : {}, off = isObj(own.off) ? { ...own.off } : {};
  const offOf = (k: string, add: string[], take: string[] = []) => { const l = [...new Set([...strings(off[k]), ...add])].filter((x) => !take.includes(x)); if (l.length) off[k] = l; else delete off[k]; };
  const { [c.name]: _, ...rest } = conns;
  let next = withField(text, "connections", v.tools === "off" ? rest : { ...conns, [c.name]: v.tools });
  offOf("connections", v.tools === "off" && c.name in d.connections && !(c.name in conns) ? [c.name] : [], v.tools === "off" ? [] : [c.name]); // the identity gives it: off here
  if (v.move) {
    const direct = directOf(c), mine = strings(own.servers);
    if (mine.some(direct)) next = withField(next, "servers", mine.filter((s) => !direct(s)));
    offOf("servers", d.servers.filter((s) => direct(s) && !mine.includes(s))); // one write: never a start that sees both
  }
  if (JSON.stringify(off) !== JSON.stringify(isObj(own.off) ? own.off : {})) next = Object.keys(off).length ? withField(next, "off", off) : withoutField(next, "off");
  try { readDef(file, next); } catch (e) { throw new BrowserError((e as Error).message, 422); }
  writeKept(file, text, next, `the file of ${name}`);
  return agentChoiceOf(name, next, c.name);
}

// ---- one field of a JSON file, every other byte kept ----------------------------------------------------------------------------

/** The text with the top-level `key` set to `value`. Only that value's text changes; a new key goes last, written like the file's others. */
export function withField(text: string, key: string, value: unknown): string {
  const { fields, close } = topLevel(text), indent = /\n([ \t]+)"/.exec(text)?.[1] ?? "  ";
  const json = JSON.stringify(value, null, indent).replace(/\n/g, `\n${indent}`), at = fields.get(key);
  if (at) return text.slice(0, at[0]) + json + text.slice(at[1]);
  const last = [...fields.values()].at(-1), entry = `${JSON.stringify(key)}: ${json}`;
  if (!last) return `${text.slice(0, close)}\n${indent}${entry}\n${text.slice(close)}`;
  return `${text.slice(0, last[1])},\n${indent}${entry}${text.slice(last[1])}`;
}
/** The text without the top-level `key` and its comma; every other byte stays. */
export function withoutField(text: string, key: string): string {
  const { fields, keys } = topLevel(text), at = fields.get(key); if (!at) return text;
  const order = [...keys.entries()].sort((a, b) => a[1] - b[1]), i = order.findIndex(([k]) => k === key), next = order[i + 1], prev = order[i - 1];
  if (next) return text.slice(0, keys.get(key)!) + text.slice(next[1]); // up to the next key: this one, its comma and the space after it
  if (prev) return text.slice(0, fields.get(prev[0])![1]) + text.slice(at[1]); // the last one: from the end of the value before it
  return text.slice(0, keys.get(key)!).replace(/\s+$/, "") + text.slice(at[1]).replace(/^\s*/, "\n");
}
/** Where each top-level value starts and ends in the text, where each key starts, and where the closing brace is. */
function topLevel(text: string): { fields: Map<string, [number, number]>; keys: Map<string, number>; close: number } {
  let i = 0;
  const ws = () => { while (/\s/.test(text[i] ?? "")) i++; };
  const str = () => { const s = i++; while (i < text.length && text[i] !== '"') i += text[i] === "\\" ? 2 : 1; i++; return JSON.parse(text.slice(s, i)) as string; };
  const val = () => {
    if (text[i] === '"') { str(); return; }
    let depth = 0;
    for (; i < text.length; i++) {
      const ch = text[i]!;
      if (ch === '"') { str(); i--; continue; }
      if (ch === "{" || ch === "[") depth++;
      else if (ch === "}" || ch === "]") { if (depth === 0) return; depth--; if (depth === 0) { i++; return; } }
      else if (ch === "," && depth === 0) return;
    }
  };
  const fields = new Map<string, [number, number]>(), keys = new Map<string, number>();
  ws(); if (text[i] !== "{") throw new BrowserError("the setup is not a JSON object", 422);
  i++;
  for (;;) {
    ws();
    if (text[i] === "}") return { fields, keys, close: i };
    if (text[i] === ",") { i++; continue; }
    if (text[i] !== '"') throw new BrowserError("the setup is not valid JSON", 422);
    const ks = i, k = str(); keys.set(k, ks); ws(); i++; ws();
    const s = i; val();
    let e = i; while (e > s && /\s/.test(text[e - 1]!)) e--;
    fields.set(k, [s, e]);
  }
}
