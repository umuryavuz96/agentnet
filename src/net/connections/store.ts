// Where connections are kept: $AGENTNET_HOME/connections/<name>/ (0700) with connection.json (no secret) and secret.json (both 0600).
// No list, answer, event or log line carries anything of secret.json; chatFiles.ts refuses the folder.
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { ROOT } from "../../core/config";
import { logEvent } from "../../core/logger";
import { assertInHome } from "../../core/paths";
import { redact } from "../../core/redact";
import type { BrowserEntry } from "../browser/types";
import { ConnectionError, type Connection, type ConnectionEvent, type Rights, type Secret, type Service, type ServiceView } from "./types";

/** A name is one folder, never a path. */
export const CONNECTION_NAME = /^[a-z0-9][a-z0-9-]{0,31}$/;
const RIGHTS: readonly unknown[] = ["read", "all"] satisfies Rights[];

export const connectionsDir = () => join(ROOT, "connections");
const folder = (name: string) => join(connectionsDir(), name);
const readJson = (f: string): unknown => { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return null; } };

const subs = new Set<(e: ConnectionEvent) => void>();
/** Every added, changed or removed connection. Returns the function that stops it. */
export function onConnection(fn: (e: ConnectionEvent) => void): () => void { subs.add(fn); return () => { subs.delete(fn); }; }
export const tell = (e: ConnectionEvent) => { for (const f of subs) try { f(e); } catch { /* one listener never stops the others */ } };

const isWeb = (x: unknown): x is string => typeof x === "string" && /^https?:\/\//.test(x) && URL.canParse(x);
const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const library = (): Record<string, unknown> => { const all = readJson(join(process.env.AGENTNET_AGENTS_DIR ?? join(homedir(), ".agents"), "library", "servers.json")); return isObj(all) ? all : {}; };
const words = (x: unknown): x is string[] => Array.isArray(x) && x.every((w) => typeof w === "string");
/** The `browser` field of an entry (the agents' browser, AGENT-1113), when it is whole: `start` and `check` web addresses, `sites` a list. */
function browserOf(x: unknown): BrowserEntry | null {
  if (!isObj(x) || !isWeb(x.start) || !isWeb(x.check) || !words(x.sites) || (x.asks !== undefined && !words(x.asks)) || (x.refused !== undefined && !words(x.refused)) || (x.helpers !== undefined && !words(x.helpers))) return null;
  return { start: x.start, check: x.check, sites: x.sites, ...(x.asks ? { asks: x.asks as string[] } : {}), ...(x.refused ? { refused: x.refused as string[] } : {}), ...(x.helpers ? { helpers: x.helpers as string[] } : {}) };
}
/** The services that a person can sign in to: entries of library/servers.json with a web address and no `keys`. */
export function services(): Service[] {
  return Object.entries(library()).flatMap(([id, e]) => (isObj(e) && isWeb(e.url) && !e.keys ? [{
    id, label: typeof e.label === "string" ? e.label : id, url: e.url,
    ...(isObj(e.scopes) ? { scopes: e.scopes as Service["scopes"] } : {}), ...(isWeb(e.clientHelp) ? { clientHelp: e.clientHelp } : {}),
    ...(browserOf(e.browser) ? { browser: browserOf(e.browser)! } : {}),
  }] : []));
}
/** What the Connections page lists: the services with an API, then each entry with a whole `browser` field and no web address. */
export function panelServices(): ServiceView[] {
  const api = services(), ids = new Set(api.map((s) => s.id));
  return [...api, ...Object.entries(library()).flatMap(([id, e]) => {
    const browser = isObj(e) && !ids.has(id) && !isWeb(e.url) && !e.keys ? browserOf(e.browser) : null;
    return browser ? [{ id, label: typeof (e as Record<string, unknown>).label === "string" ? (e as { label: string }).label : id, url: null, browser }] : [];
  })];
}
/** An entry of library/servers.json for the agents' browser, also one with no API (no `url`): null when there is no entry `id`;
 *  `browser` null when the entry has no whole `browser` field. */
export function browserService(id: string): { label: string; url: string | null; browser: BrowserEntry | null } | null {
  const e = Object.hasOwn(library(), id) ? library()[id] : null;
  return isObj(e) ? { label: typeof e.label === "string" ? e.label : id, url: isWeb(e.url) ? e.url : null, browser: browserOf(e.browser) } : null;
}

export function getConnection(name: string): Connection | null {
  const c = CONNECTION_NAME.test(name) ? readJson(join(folder(name), "connection.json")) : null;
  return isObj(c) ? { ...(c as unknown as Connection), name } : null;
}
export function listConnections(): Connection[] {
  let names: string[] = []; try { names = readdirSync(connectionsDir()).sort(); } catch { /* none yet */ }
  return names.flatMap((n) => getConnection(n) ?? []);
}
const must = (name: string): Connection => { const c = getConnection(name); if (!c) throw new ConnectionError(`no connection ${name}`, 404); return c; };

function write(name: string, file: "connection.json" | "secret.json", value: Connection | Secret) {
  const f = join(folder(name), file), tmp = join(folder(name), `.${file}.tmp`);
  assertInHome(f, "connection");
  for (const d of [connectionsDir(), folder(name)]) { mkdirSync(d, { recursive: true, mode: 0o700 }); chmodSync(d, 0o700); }
  writeFileSync(tmp, JSON.stringify(value, null, 2) + "\n", { mode: 0o600 }); chmodSync(tmp, 0o600);
  renameSync(tmp, f);
}

export function addConnection(v: { name?: unknown; service?: unknown; rights?: unknown }): Connection {
  const { name, service, rights } = v;
  if (typeof name !== "string" || !CONNECTION_NAME.test(name)) throw new ConnectionError("name must be 1-32 lowercase letters, digits or dashes, and start with a letter or digit", 422);
  if (!services().some((s) => s.id === service)) throw new ConnectionError("service must be one of the services in the list", 422);
  if (!RIGHTS.includes(rights)) throw new ConnectionError("rights must be read or all", 422);
  if (existsSync(folder(name))) throw new ConnectionError(`there is a connection ${name} already`, 409);
  const c: Connection = { name, service: service as string, rights: rights as Rights, state: "new", reason: null, tools: [], added: Date.now() };
  write(name, "connection.json", c);
  logEvent("info", "connection added", { name, service: c.service, rights: c.rights });
  tell({ name, state: c.state });
  return c;
}

/** Change the state or the tool list. A new state without a `reason` clears the old one. 404 when the connection is gone. */
export function updateConnection(name: string, p: Partial<Pick<Connection, "state" | "reason" | "tools">>): Connection {
  const old = must(name), c: Connection = {
    ...old, state: p.state ?? old.state,
    reason: p.reason ? redact(p.reason).slice(0, 200) : p.state || p.reason === null ? null : old.reason,
    tools: p.tools ? p.tools.map((t) => ({ name: t.name, readOnly: t.readOnly === true })) : old.tools,
  };
  if (JSON.stringify(c) === JSON.stringify(old)) return c;
  write(name, "connection.json", c);
  if (c.state !== old.state) logEvent("info", "connection state", { name, state: c.state, was: old.state });
  tell({ name, state: c.state });
  return c;
}

/** For oauth.ts only. */
export function readSecret(name: string): Secret { must(name); const s = readJson(join(folder(name), "secret.json")); return isObj(s) ? s : {}; }
/** Replaces the whole secret. 404 when the connection is gone, so a late refresh never brings a removed folder back. */
export function writeSecret(name: string, s: Secret): void { must(name); write(name, "secret.json", s); }

/** Delete the folder. The sign-in at the service ends before this (oauth.ts signOut). */
export function removeConnection(name: string): void {
  if (!CONNECTION_NAME.test(name) || !existsSync(folder(name))) throw new ConnectionError(`no connection ${name}`, 404);
  rmSync(folder(name), { recursive: true, force: true });
  logEvent("info", "connection removed", { name });
  tell({ name, state: null });
}
