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
import { cards, keyOf } from "../catalog/catalog";
import type { KeyUse, ServiceCard } from "../catalog/types";
import { readEnvFile } from "../channels";
import { builtinEntry, builtinServices } from "./builtin";
import { stopProgram } from "./local";
import { ConnectionError, type Connection, type Grant, type LocalStart, type ConnectionEvent, type Rights, type Secret, type Service, type ServiceCopy, type ServiceView } from "./types";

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
/** The owner's env file, where "Use the key you have" reads a key: AGENTNET_KEYS_FILE, else `env_file` of config/director.json, else ~/.env. */
export function keysFile(): string {
  const d = readJson(join(ROOT, "config", "director.json")), f = isObj(d) && typeof d.env_file === "string" && d.env_file ? d.env_file : null;
  return (process.env.AGENTNET_KEYS_FILE || f || join(homedir(), ".env")).replace(/^~(?=\/)/, homedir());
}
/** The variables of the owner's env file. Only the server reads them; no answer holds a value. */
export const ownKeys = (): Record<string, string> => (existsSync(keysFile()) ? readEnvFile(keysFile()) : {});
/** How an own entry with `keys` sends its key: one header of the form "<prefix>${NAME}", NAME one of its keys, the header allowed by the
 *  rule of the list (catalog.ts keyOf). Null: the entry is no service. */
function keyHeaderOf(e: Record<string, unknown>): (KeyUse & { name: string }) | null {
  const h = isObj(e.headers) ? Object.entries(e.headers) : [], m = h.length === 1 && typeof h[0]![1] === "string" ? /^([^$]*)\$\{(\w+)\}$/.exec(h[0]![1]) : null;
  const use = m && words(e.keys) && e.keys.includes(m[2]!) ? keyOf({ header: h[0]![0], prefix: m[1] }) : null;
  return use && m ? { header: use.header, prefix: use.prefix, name: m[2]! } : null;
}
/** True for a web address on this computer only. */
export function isLoopback(u: string): boolean { try { const h = new URL(u).hostname; return h === "127.0.0.1" || h === "[::1]" || h === "localhost"; } catch { return false; } }
/** The `start` field of an own entry, when it is whole: an absolute `command`, `args` and `env` of strings. Null: not whole. */
function startOf(x: unknown): LocalStart | null {
  if (!isObj(x) || typeof x.command !== "string" || !x.command.startsWith("/") || (x.args !== undefined && !words(x.args))) return null;
  if (x.env !== undefined && !(isObj(x.env) && Object.values(x.env).every((v) => typeof v === "string"))) return null;
  return { command: x.command, args: (x.args as string[] | undefined) ?? [], env: (x.env as Record<string, string> | undefined) ?? {} };
}
/** The owner's own services: entries of library/servers.json with a web address, and no `keys` or one key in one header. */
function ownServices(): Service[] {
  return Object.entries(library()).flatMap(([id, e]) => {
    if (!isObj(e) || !isWeb(e.url)) return [];
    const k = e.keys ? keyHeaderOf(e) : null;
    if (e.keys && !k) return [];
    const start = e.start === undefined ? null : startOf(e.start);
    // a program is started for a service of auth `key` or `none` on this computer only; any other entry with `start` is no service
    if (e.start !== undefined && (!start || !isLoopback(e.url) || (!k && e.auth !== "none"))) return [];
    return [{
      id, label: typeof e.label === "string" ? e.label : id, url: e.url, from: "own" as const, ...(typeof e.label === "string" ? {} : { unnamed: true }),
      ...(isObj(e.scopes) ? { scopes: e.scopes as Service["scopes"] } : {}), ...(isWeb(e.clientHelp) ? { clientHelp: e.clientHelp } : {}),
      ...(typeof e.card === "string" ? { card: e.card } : {}), ...(start ? { start } : {}), ...(browserOf(e.browser) ? { browser: browserOf(e.browser)! } : {}),
      ...(k ? { auth: "key" as const, key: { header: k.header, prefix: k.prefix }, keyFrom: { name: k.name } } : e.auth === "none" ? { auth: "none" as const } : {}),
    }];
  });
}
/** The card of the public list that an own entry is: the same id, else the same address. */
function cardOf(s: Pick<Service, "id" | "url">, list: readonly ServiceCard[]): ServiceCard | undefined {
  return list.find((c) => c.id === s.id) ?? list.find((c) => sameAddress(c.url) === sameAddress(s.url));
}
/** What a row shows of a card of the list: its logo, its icon, its colour. */
const pictureOf = (c: ServiceCard): Pick<Service, "logo" | "icon" | "color"> => ({ logo: c.logo, ...(c.icon ? { icon: c.icon } : {}), ...(c.color ? { color: c.color } : {}) });
/** An address as one service: the host and the path, without the scheme's case or a last "/". */
const sameAddress = (u: string) => { try { const x = new URL(u); return `${x.host}${x.pathname.replace(/\/+$/, "")}`.toLowerCase(); } catch { return u; } };
/** A card of the public catalog as a service; `key` is not offered. */
const fromCard = (c: ServiceCard): Service => ({
  id: c.id, label: c.label, url: c.url, from: "catalog", auth: c.auth, about: c.about, category: c.category, maker: c.maker, ...pictureOf(c), ...(c.home ? { home: c.home } : {}),
  ...(c.scopes ? { scopes: c.scopes } : {}), ...(c.clientHelp ? { clientHelp: c.clientHelp } : {}), ...(c.key ? { key: c.key } : {}), ...(c.color ? { color: c.color } : {}),
});
const fromCopy = (id: string, c: ServiceCopy): Service => ({ id, label: c.label, url: c.url, from: "catalog", auth: c.auth, ...(c.scopes ? { scopes: c.scopes } : {}), ...(c.clientHelp ? { clientHelp: c.clientHelp } : {}), ...(c.key ? { key: c.key } : {}) });
/** The services that a person can sign in to: the own ones, then those of the public catalog's copy; the own entry wins on the same id. */
export function services(): Service[] {
  const built = builtinServices(), mine = new Set(built.map((s) => s.id)), own = ownServices().filter((s) => !mine.has(s.id)), list = cards("services").filter((c) => !mine.has(c.id));
  const ids = new Set([...own.map((s) => s.id), ...own.flatMap((s) => cardOf(s, list)?.id ?? [])]);
  return [...built, ...own, ...list.flatMap((c) => (ids.has(c.id) ? [] : [fromCard(c)]))];
}
/** The service that a connection uses: its own copy, else the owner's entry as it is now. Never the catalog of now: a changed address
 *  there must never get the owner's tokens. */
export function serviceFor(c: Pick<Connection, "service" | "copy">): Service | null {
  return c.copy ? fromCopy(c.service, c.copy) : builtinServices().find((s) => s.id === c.service) ?? ownServices().find((s) => s.id === c.service) ?? null;
}
/** What the Connections page lists: the own services with an API, each own entry with a whole `browser` field and no web address, the
 *  copies of connections to catalog services, then the rest of the catalog. */
export function panelServices(): ServiceView[] {
  const built = builtinServices(), mine = new Set(built.map((s) => s.id)), list = cards("services").filter((c) => !mine.has(c.id)), keys = ownServices().some((s) => s.keyFrom) ? ownKeys() : {};
  // an own entry that the list has takes its card (line, maker, logo; the label when it has none); its address and sign-in stay its own
  const own = ownServices().filter((s) => !mine.has(s.id)).map(({ unnamed, start: _program, ...s }): Service => {
    const k = cardOf(s, list), named = k ? undefined : list.find((c) => c.id === s.card), found = s.keyFrom ? { keyFrom: { name: s.keyFrom.name, found: !!keys[s.keyFrom.name] } } : {};
    return k ? { ...s, ...found, ...(unnamed ? { label: k.label } : {}), about: k.about, category: k.category, maker: k.maker, ...pictureOf(k), ...(k.home ? { home: k.home } : {}), ...(k.id !== s.id ? { card: k.id } : {}) } : { ...s, ...found, ...(named ? { category: named.category, ...pictureOf(named) } : {}) };
  });
  // an entry that only names a card borrows its picture (a second mailbox of Gmail): the list's own service stays in the list
  const ids = new Set([...mine, ...own.map((s) => s.id), ...ownServices().flatMap((s) => cardOf(s, list)?.id ?? [])]);
  const browsers = Object.entries(library()).flatMap(([id, e]) => {
    const browser = isObj(e) && !ids.has(id) && !isWeb(e.url) && !e.keys ? browserOf(e.browser) : null;
    return browser ? [{ id, label: typeof (e as Record<string, unknown>).label === "string" ? (e as { label: string }).label : id, url: null, from: "own" as const, browser }] : [];
  });
  for (const b of browsers) ids.add(b.id);
  // a copy shows with the card of the list when the list still has it (logo, icon, line, maker); its address and auth stay the copy's
  const card = new Map(list.map((c) => [c.id, c]));
  const copies = listConnections().flatMap((c) => {
    if (!c.copy || ids.has(c.service) || !ids.add(c.service)) return [];
    const k = card.get(c.service);
    return [{ ...fromCopy(c.service, c.copy), ...(k ? { about: k.about, category: k.category, maker: k.maker, ...pictureOf(k), ...(k.home ? { home: k.home } : {}) } : {}) }];
  });
  // an own browser entry that is a service of the list (the same id) shows the list's picture; the rest of it stays the owner's
  const shown = browsers.map((s) => { const k = card.get(s.id); return k ? { ...s, ...pictureOf(k) } : s; });
  return [...built, ...own, ...shown, ...copies, ...list.flatMap((c) => (ids.has(c.id) ? [] : [fromCard(c)]))];
}
/** An entry of library/servers.json for the agents' browser, also one with no API (no `url`): null when there is no entry `id`;
 *  `browser` null when the entry has no whole `browser` field. */
export function browserService(id: string): { label: string; url: string | null; browser: BrowserEntry | null } | null {
  const e = Object.hasOwn(library(), id) ? library()[id] : null;
  return isObj(e) ? { label: typeof e.label === "string" ? e.label : id, url: isWeb(e.url) ? e.url : null, browser: browserOf(e.browser) } : null;
}

/** A server entry of the library is that service: its web address is the service's address. */
export function isServerOf(name: string, url: string): boolean {
  const e = Object.hasOwn(library(), name) ? library()[name] : null;
  return isObj(e) && isWeb(e.url) && sameAddress(e.url) === sameAddress(url);
}
/** The service of the connect window that a server entry of the library is: the own service of that name at its address, else a
 *  service of the list at its address (matched by the address, never by the name alone). Null when the entry has no web address or none is there. */
export function serviceOfServer(name: string): { id: string; label: string } | null {
  const e = Object.hasOwn(library(), name) ? library()[name] : null;
  if (!isObj(e) || !isWeb(e.url)) return null;
  const at = panelServices().filter((s) => s.url && sameAddress(s.url) === sameAddress(e.url as string)), s = at.find((x) => x.id === name) ?? at[0];
  return s ? { id: s.id, label: s.label } : null;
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

function write(name: string, file: "connection.json" | "secret.json" | "inbox.json", value: Connection | Secret | { cursor: number | null }) {
  const f = join(folder(name), file), tmp = join(folder(name), `.${file}.tmp`);
  assertInHome(f, "connection");
  for (const d of [connectionsDir(), folder(name)]) { mkdirSync(d, { recursive: true, mode: 0o700 }); chmodSync(d, 0o700); }
  writeFileSync(tmp, JSON.stringify(value, null, 2) + "\n", { mode: 0o600 }); chmodSync(tmp, 0o600);
  renameSync(tmp, f);
}

export function addConnection(v: { name?: unknown; service?: unknown; rights?: unknown; chat?: unknown }): Connection {
  const { name, service, rights, chat } = v;
  if (typeof name !== "string" || !CONNECTION_NAME.test(name)) throw new ConnectionError("name must be 1-32 lowercase letters, digits or dashes, and start with a letter or digit", 422);
  const svc = services().find((s) => s.id === service);
  if (!svc) throw new ConnectionError("service must be one of the services in the list", 422);
  if (!RIGHTS.includes(rights)) throw new ConnectionError("rights must be read or all", 422);
  if (existsSync(folder(name))) throw new ConnectionError(`there is a connection ${name} already`, 409);
  // a service of the catalog is copied now: the sign-in, the tokens and the calls use this copy (docs/api.md "Public catalog")
  const copy: ServiceCopy | null = svc.from === "catalog" ? { label: svc.label, url: svc.url, auth: svc.auth ?? "oauth", ...(svc.scopes ? { scopes: svc.scopes } : {}), ...(svc.clientHelp ? { clientHelp: svc.clientHelp } : {}), ...(svc.key ? { key: svc.key } : {}) } : null;
  if (chat !== undefined && (!builtinEntry(svc.id)?.place || typeof chat !== "string" || !builtinEntry(svc.id)!.place!.test(chat))) throw new ConnectionError("chat is the default chat id (or @name) of a built-in service", 422);
  const c: Connection = { name, service: svc.id, rights: rights as Rights, state: svc.auth === "none" ? "ready" : "new", reason: null, tools: [], added: Date.now(), ...(copy ? { copy } : {}), ...(chat ? { chat: chat as string } : {}), ...(svc.from === "builtin" ? { agents: [] } : {}) };
  write(name, "connection.json", c);
  logEvent("info", "connection added", { name, service: c.service, rights: c.rights });
  tell({ name, state: c.state });
  return c;
}

/** Change the state or the tool list. A new state without a `reason` clears the old one. 404 when the connection is gone. */
export function updateConnection(name: string, p: Partial<Pick<Connection, "state" | "reason" | "tools" | "rights" | "label" | "agents">> & { unproven?: boolean; /** null: nobody reads it */ inbox?: string | null; chats?: string[] }): Connection {
  const old = must(name), c: Connection = {
    ...old, state: p.state ?? old.state,
    reason: p.reason ? redact(p.reason).slice(0, 200) : p.state || p.reason === null ? null : old.reason,
    tools: p.tools ? p.tools.map((t) => ({ name: t.name, readOnly: t.readOnly === true })) : old.tools,
  };
  if (p.label) c.label = p.label;
  if (p.agents) c.agents = [...new Set(p.agents)];
  if (p.chats) { if (p.chats.length) c.chats = [...new Set(p.chats)]; else delete c.chats; }
  if (p.inbox) c.inbox = p.inbox; else if (p.inbox === null) delete c.inbox;
  if (c.inbox && !c.agents?.includes(c.inbox)) delete c.inbox; // an agent that may not use the account any more reads nothing of it
  if (p.rights) { if (!RIGHTS.includes(p.rights)) throw new ConnectionError("rights must be read or all", 422); c.rights = p.rights; }
  if (p.unproven === true) c.unproven = true; else if (p.unproven === false || (p.state && p.state !== "ready")) delete c.unproven;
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

/** Where the next read of a connection's inbox starts (inbound.ts); null before the first read. */
export function inboxCursor(name: string): number | null { const j = readJson(join(folder(name), "inbox.json")); return isObj(j) && typeof j.cursor === "number" ? j.cursor : null; }
export function keepInboxCursor(name: string, cursor: number | null): void { must(name); write(name, "inbox.json", { cursor }); }

/** Delete the folder. The sign-in at the service ends before this (oauth.ts signOut). */
export function removeConnection(name: string): void {
  if (!CONNECTION_NAME.test(name) || !existsSync(folder(name))) throw new ConnectionError(`no connection ${name}`, 404);
  rmSync(folder(name), { recursive: true, force: true });
  stopProgram(name);
  logEvent("info", "connection removed", { name });
  tell({ name, state: null });
}

/** The built-in connections that name agent `agent`, each with the grant `all`: what its start adds to its setup's `connections`. */
export function linkedConnections(agent: string): Record<string, Grant> {
  return Object.fromEntries(listConnections().filter((c) => c.agents?.includes(agent) && builtinServices().some((s) => s.id === c.service)).map((c) => [c.name, "all" as const]));
}
