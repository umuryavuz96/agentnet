// "Who may use it": per type, the owner chooses a connection's tools (off, read, all) and a browser service (on, off), each apart. A change
// writes only the value of `connections` or `browser` in the type's setup.json: every other byte stays, so the owner's diff shows only the
// change. `version` is a hash of the file: a file that changed meanwhile is not overwritten.
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { agentsDir, BROWSER_ITEM, readDef, typeDir } from "../agentEnv";
import { browserService, getConnection } from "../connections/store";
import type { Grant, Rights } from "../connections/types";
import { getBrowser } from "./store";
import { BrowserError } from "./types";

const TYPE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
export type Tools = "off" | "read" | "all" | "some";
export interface TypeChoice { type: string; tools?: Tools; browser?: "on" | "off"; version: string }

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

function choiceOf(type: string, text: string, q: { connection?: string; browser?: string }): TypeChoice {
  const d = readDef(fileOf(type)), out: TypeChoice = { type, version: versionOf(text) };
  if (q.connection) out.tools = toolsOf(d.connections[q.connection]);
  if (q.browser) out.browser = d.browser.some((x) => norm(x) === norm(q.browser!)) ? "on" : "off";
  return out;
}

/** Every type with a setup, and its choice for this connection and this browser service. A broken setup is left out. */
export function listWho(q: { connection?: string; browser?: string }): { limit?: Rights; types: TypeChoice[] } {
  let limit: Rights | undefined;
  if (q.connection) { const c = getConnection(q.connection); if (!c) throw new BrowserError(`no connection ${q.connection}`, 404); limit = c.rights; }
  if (q.browser) mustItem(q.browser);
  let types: string[] = []; try { types = readdirSync(join(agentsDir(), "types")).filter((t) => TYPE.test(t)).sort(); } catch { /* no setups */ }
  const out = types.flatMap((t) => { try { return [choiceOf(t, readFileSync(fileOf(t), "utf8"), q)]; } catch { return []; } });
  return { ...(limit ? { limit } : {}), types: out };
}

export interface WhoChange { version?: unknown; connection?: unknown; tools?: unknown; browser?: unknown; on?: unknown }
/** One change of one type: a connection's tools, or a browser service on or off. */
export function setWho(type: string, v: WhoChange): TypeChoice {
  if (!TYPE.test(type) || !existsSync(fileOf(type))) throw new BrowserError(`no type ${type}`, 404);
  const file = fileOf(type), text = readFileSync(file, "utf8"), d = readDef(file);
  const isTools = v.connection !== undefined, isBrowser = v.browser !== undefined;
  if (isTools === isBrowser) throw new BrowserError("give connection and tools, or browser and on", 422);
  let key: "connections" | "browser", value: unknown;
  if (isTools) {
    const c = typeof v.connection === "string" ? getConnection(v.connection) : null;
    if (!c) throw new BrowserError(`no connection ${String(v.connection)}`, 404);
    if (v.tools !== "off" && v.tools !== "read" && v.tools !== "all") throw new BrowserError("tools must be off, read or all", 422);
    if (v.tools === "all" && c.rights === "read") throw new BrowserError(`the connection ${c.name} has read rights only: a type cannot get more`, 422);
    const { [c.name]: _, ...rest } = d.connections;
    key = "connections"; value = v.tools === "off" ? rest : { ...d.connections, [c.name]: v.tools };
  } else {
    if (typeof v.browser !== "string") throw new BrowserError("browser must be <service> or <browser>/<service>", 422);
    if (typeof v.on !== "boolean") throw new BrowserError("on must be true or false", 422);
    const item = mustItem(v.browser), had = d.browser.some((x) => norm(x) === item);
    key = "browser"; value = v.on ? (had ? d.browser : [...d.browser, item]) : d.browser.filter((x) => norm(x) !== item);
  }
  if (v.version !== versionOf(text)) throw new BrowserError(`the setup of ${type} changed meanwhile: read it again`, 409);
  const next = withField(text, key, value);
  if (next !== text) {
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, next, { mode: statSync(file).mode & 0o777 });
    if (readFileSync(file, "utf8") !== text) { rmSync(tmp, { force: true }); throw new BrowserError(`the setup of ${type} changed meanwhile: read it again`, 409); }
    renameSync(tmp, file);
  }
  return choiceOf(type, next, isTools ? { connection: v.connection as string } : { browser: v.browser as string });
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
/** Where each top-level value starts and ends in the text, and where the closing brace is. */
function topLevel(text: string): { fields: Map<string, [number, number]>; close: number } {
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
  const fields = new Map<string, [number, number]>();
  ws(); if (text[i] !== "{") throw new BrowserError("the setup is not a JSON object", 422);
  i++;
  for (;;) {
    ws();
    if (text[i] === "}") return { fields, close: i };
    if (text[i] === ",") { i++; continue; }
    if (text[i] !== '"') throw new BrowserError("the setup is not valid JSON", 422);
    const k = str(); ws(); i++; ws();
    const s = i; val();
    let e = i; while (e > s && /\s/.test(text[e - 1]!)) e--;
    fields.set(k, [s, e]);
  }
}
