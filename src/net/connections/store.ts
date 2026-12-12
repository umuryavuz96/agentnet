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
import { cards } from "../catalog/catalog";
import type { ServiceCard } from "../catalog/types";
import { ConnectionError, type Connection, type ConnectionEvent, type Rights, type Secret, type Service, type ServiceCopy, type ServiceView } from "./types";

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
/** The owner's own services: entries of library/servers.json with a web address and no `keys`. */
function ownServices(): Service[] {
  return Object.entries(library()).flatMap(([id, e]) => (isObj(e) && isWeb(e.url) && !e.keys ? [{
    id, label: typeof e.label === "string" ? e.label : id, url: e.url, from: "own" as const,
    ...(isObj(e.scopes) ? { scopes: e.scopes as Service["scopes"] } : {}), ...(isWeb(e.clientHelp) ? { clientHelp: e.clientHelp } : {}),
    ...(browserOf(e.browser) ? { browser: browserOf(e.browser)! } : {}),
  }] : []));
}
/** What a row shows of a card of the list: its logo, its icon, its colour. */
const pictureOf = (c: ServiceCard): Pick<Service, "logo" | "icon" | "color"> => ({ logo: c.logo, ...(c.icon ? { icon: c.icon } : {}), ...(c.color ? { color: c.color } : {}) });
/** An address as one service: the host and the path, without the scheme's case or a last "/". */
const sameAddress = (u: string) => { try { const x = new URL(u); return `${x.host}${x.pathname.replace(/\/+$/, "")}`.toLowerCase(); } catch { return u; } };
/** The card of the list that is the same service as an own entry: the same id, else the same address. */
function cardOfOwn(cards: ServiceCard[]): (s: { id: string; url: string | null }) => ServiceCard | undefined {
  const byId = new Map(cards.map((c) => [c.id, c])), byUrl = new Map(cards.map((c) => [sameAddress(c.url), c]));
  return (s) => byId.get(s.id) ?? (s.url ? byUrl.get(sameAddress(s.url)) : undefined);
}
/** A card of the public catalog as a service; `key` is not offered. */
const fromCard = (c: ServiceCard): Service => ({
  id: c.id, label: c.label, url: c.url, from: "catalog", auth: c.auth, about: c.about, category: c.category, maker: c.maker, ...pictureOf(c),
  ...(c.scopes ? { scopes: c.scopes } : {}), ...(c.clientHelp ? { clientHelp: c.clientHelp } : {}), ...(c.key ? { key: c.key } : {}), ...(c.color ? { color: c.color } : {}),
});
const fromCopy = (id: string, c: ServiceCopy): Service => ({ id, label: c.label, url: c.url, from: "catalog", auth: c.auth, ...(c.scopes ? { scopes: c.scopes } : {}), ...(c.clientHelp ? { clientHelp: c.clientHelp } : {}), ...(c.key ? { key: c.key } : {}) });
/** The services that a person can sign in to: the own ones, then those of the public catalog's copy; the own entry wins on the same id. */
export function services(): Service[] {
  const own = ownServices(), ids = new Set(own.map((s) => s.id));
  return [...own, ...cards("services").flatMap((c) => (ids.has(c.id) ? [] : [fromCard(c)]))];
}
/** The service that a connection uses: its own copy, else the owner's entry as it is now. Never the catalog of now: a changed address
 *  there must never get the owner's tokens. */
export function serviceFor(c: Pick<Connection, "service" | "copy">): Service | null {
  return c.copy ? fromCopy(c.service, c.copy) : ownServices().find((s) => s.id === c.service) ?? null;
}
/** What the Connections page lists: the own services with an API, each own entry with a whole `browser` field and no web address, the
 *  copies of connections to catalog services, then the rest of the catalog. */
export function panelServices(): ServiceView[] {
  const own = ownServices(), ids = new Set(own.map((s) => s.id));
  const browsers = Object.entries(library()).flatMap(([id, e]) => {
    const browser = isObj(e) && !ids.has(id) && !isWeb(e.url) && !e.keys ? browserOf(e.browser) : null;
    return browser ? [{ id, label: typeof (e as Record<string, unknown>).label === "string" ? (e as { label: string }).label : id, url: null, from: "own" as const, browser }] : [];
  });
  for (const b of browsers) ids.add(b.id);
  // a copy shows with the card of the list when the list still has it (logo, icon, line, maker); its address and auth stay the copy's
  const list = cards("services"), card = new Map(list.map((c) => [c.id, c]));
  const copies = listConnections().flatMap((c) => {
    if (!c.copy || ids.has(c.service) || !ids.add(c.service)) return [];
    const k = card.get(c.service);
    return [{ ...fromCopy(c.service, c.copy), ...(k ? { about: k.about, category: k.category, maker: k.maker, ...pictureOf(k) } : {}) }];
  });
  // an own entry that is a service of the list (the same id or address) shows the list's picture; the rest of it stays the owner's
  const listed = cardOfOwn(list);
  const mine = [...own, ...browsers].map((s) => { const k = listed(s); return k ? { ...s, ...pictureOf(k) } : s; });
  return [...mine, ...copies, ...list.flatMap((c) => (ids.has(c.id) ? [] : [fromCard(c)]))];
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
  const svc = services().find((s) => s.id === service);
  if (!svc) throw new ConnectionError("service must be one of the services in the list", 422);
  if (!RIGHTS.includes(rights)) throw new ConnectionError("rights must be read or all", 422);
  if (existsSync(folder(name))) throw new ConnectionError(`there is a connection ${name} already`, 409);
  // a service of the catalog is copied now: the sign-in, the tokens and the calls use this copy (docs/api.md "Public catalog")
  const copy: ServiceCopy | null = svc.from === "catalog" ? { label: svc.label, url: svc.url, auth: svc.auth ?? "oauth", ...(svc.scopes ? { scopes: svc.scopes } : {}), ...(svc.clientHelp ? { clientHelp: svc.clientHelp } : {}), ...(svc.key ? { key: svc.key } : {}) } : null;
  const c: Connection = { name, service: svc.id, rights: rights as Rights, state: svc.auth === "none" ? "ready" : "new", reason: null, tools: [], added: Date.now(), ...(copy ? { copy } : {}) };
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
