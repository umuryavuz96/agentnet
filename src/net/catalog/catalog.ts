// The public catalog (docs/api.md "Public catalog"): one list per kind at one address, read by the server only, kept on disk, and
// served to the page. The list is somebody else's data: only the known fields of the right form stay, every address is https on a
// public host, and nothing in it can start a program. A kind is one entry of KINDS; teams come later as one more entry.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { ROOT } from "../../core/config";
import { logEvent } from "../../core/logger";
import { siteRule } from "../publicHost";
import type { CardOf, CatalogKind, CatalogView, Category, Curated, CuratedPick, IdentityCard, KeyUse, ServiceAuth, ServiceCard, Shelf } from "./types";

export const DEFAULT_ADDRESS = "https://raw.githubusercontent.com/umuryavuz96/agentnet-catalog/main/";
/** A copy older than this is read again at the next ask. */
export const MAX_AGE_MS = 6 * 60 * 60_000;
const LIST_MAX = 2 * 1024 * 1024, CURATED_MAX = 256 * 1024, LOGO_MAX = 32 * 1024, PNG_MAX = 40 * 1024, TEXT_MAX = 200 * 1024, ITEMS_MAX = 2000, ANSWER_MS = 15_000;

/** An error the owner may read: our own words, never what the address answered. */
export class CatalogError extends Error { constructor(msg: string, readonly status: 404 | 409 | 422 | 502 = 502) { super(msg); } }

// ---- the net: one GET, no redirect; the tests put their own in --------------------------------------------------------------

interface Page { status: number; body: Buffer }
type Get = (url: URL, max: number, signal: AbortSignal) => Promise<Page>;
/** `rule`: an address in the list; `base`: the list's own address. null when it is fine, else why not. */
type Rule = (u: URL) => string | null;
/** An address in the list: https on a public host (the rule of the agents' browser). */
export const addressRule: Rule = siteRule;
let net: { get: Get | null; rule: Rule; base: Rule } = { get: null, rule: addressRule, base: addressRule };
/** For the tests: plain http on this machine. The service keeps the defaults. */
export function useCatalogNet(o: { get: Get; rule: Rule; base: Rule }): void { net = { ...o }; }
/** linkMeta's fenced GET: every address the name resolves to must be public. Loaded at the first read, so the store stays light. */
const getter = async (): Promise<Get> => net.get ?? (net.get = (await import("../linkMeta")).netGet());

/** The setting: AGENTNET_CATALOG_URL, else `url` of config/catalog.json, else the public repo. Always ends with "/". */
export function catalogAddress(): string {
  let a = process.env.AGENTNET_CATALOG_URL;
  if (!a) try { const c = JSON.parse(readFileSync(join(ROOT, "config", "catalog.json"), "utf8")) as { url?: unknown }; if (typeof c.url === "string") a = c.url; } catch { /* no setting */ }
  a = a || DEFAULT_ADDRESS;
  return a.endsWith("/") ? a : a + "/";
}
async function fetchFile(path: string, max: number): Promise<Buffer> {
  const base = catalogAddress();
  if (!URL.canParse(base)) throw new CatalogError("the address of the list is not a web address");
  if (base.startsWith("file:")) return readLocal(new URL(base), path, max);
  const why = net.base(new URL(base));
  if (why) throw new CatalogError(`the address of the list is not allowed: ${why}`);
  const u = new URL(path, base), get = await getter();
  let p: Page;
  try { p = await get(u, max + 1, AbortSignal.timeout(ANSWER_MS)); } catch { throw new CatalogError("there is no network, or the address of the list does not answer"); }
  if (p.status === 404) throw new CatalogError(`the list has no file ${path}`, 404);
  if (p.status !== 200) throw new CatalogError(`the address of the list did not give ${path}`);
  if (p.body.length > max) throw new CatalogError(`${path} is too big`);
  return p.body;
}

/** A folder on this computer as the list's address (the owner's own copy of the repo). The path stays inside that folder. */
function readLocal(base: URL, path: string, max: number): Buffer {
  const root = resolve(fileURLToPath(base)), f = resolve(root, path);
  if (!f.startsWith(root + sep)) throw new CatalogError(`the list has no file ${path}`, 404);
  let size = 0; try { size = statSync(f).size; } catch { throw new CatalogError(`the list has no file ${path}`, 404); }
  if (size > max) throw new CatalogError(`${path} is too big`);
  return readFileSync(f);
}

// ---- the form of an entry ----------------------------------------------------------------------------------------------------

const ICON = /^[a-z0-9]+(?:-[a-z0-9]+){0,3}$/, ID = /^[a-z0-9][a-z0-9-]{0,27}$/, DAY = /^\d{4}-\d{2}-\d{2}$/, MAKER = /^(?=.{3,100}$)[a-z0-9-]+(?:\.[a-z0-9-]+)+$/, HEX = /^[0-9a-f]{64}$/, COLOR = /^#[0-9a-fA-F]{6}$/;
const AUTHS: readonly unknown[] = ["oauth", "oauth-client", "key", "none"] satisfies ServiceAuth[];
const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
/** Text as text: no control or direction marks, one line, within its length. */
const text = (x: unknown, max: number, min = 1): string | null => {
  if (typeof x !== "string") return null;
  const t = x.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, " ").replace(/\s+/g, " ").trim();
  return t.length >= min && t.length <= max ? t : null;
};
const id = (x: unknown) => (typeof x === "string" && ID.test(x) ? x : null);
const day = (x: unknown) => (typeof x === "string" && DAY.test(x) ? x : null);
/** A web address that passes the rule (https on a public host); never another scheme, whatever the rule says. */
const web = (x: unknown): string | null => (typeof x === "string" && x.length <= 500 && /^https?:\/\//.test(x) && URL.canParse(x) && !net.rule(new URL(x)) ? x : null);
const wordsOf = (x: unknown): string[] => (Array.isArray(x) ? x.flatMap((w) => text(w, 40) ?? []).slice(0, 30) : []);
const scopesOf = (x: unknown): ServiceCard["scopes"] | null => {
  if (!isObj(x)) return null;
  const list = (v: unknown) => (Array.isArray(v) && v.length <= 50 && v.every((s) => typeof s === "string" && /^\S{1,200}$/.test(s)) ? (v as string[]) : null);
  const out: NonNullable<ServiceCard["scopes"]> = {};
  for (const k of ["read", "all"] as const) if (x[k] !== undefined) { const l = list(x[k]); if (!l) return null; out[k] = l; }
  return Object.keys(out).length ? out : null;
};
/** Optional fields: only when they have the right form. */
const some = <T>(k: string, v: T | null | undefined) => (v === null || v === undefined ? {} : { [k]: v });

/** Headers that a key may not be sent in: they would take over the call (where it goes, its body, its session) or the owner's cookies. */
const NOT_A_KEY_HEADER = /^(?:host|cookie|set-cookie|content-.*|transfer-encoding|connection|keep-alive|upgrade|te|trailer|expect|forwarded|x-forwarded-.*|x-real-ip|proxy-.*|sec-.*|origin|referer|accept.*|user-agent|mcp-.*|last-event-id|range|if-.*)$/i;
const HEADER = /^[A-Za-z][A-Za-z0-9-]{0,39}$/, PREFIX = /^[\x21-\x7e]{0,20}(?: )?$/;
/** The `key` field of an entry with auth `key`; left out: Authorization with "Bearer ". A bad field drops the entry. Also the rule for the
 *  header of an own entry that reads a key (connections/store.ts). */
export function keyOf(x: unknown): KeyUse | null {
  if (x === undefined) return { header: "Authorization", prefix: "Bearer " };
  if (!isObj(x)) return null;
  const header = x.header === undefined ? "Authorization" : x.header, prefix = x.prefix === undefined ? "Bearer " : x.prefix, help = x.help === undefined ? undefined : web(x.help);
  if (typeof header !== "string" || !HEADER.test(header) || NOT_A_KEY_HEADER.test(header) || typeof prefix !== "string" || !PREFIX.test(prefix) || help === null) return null;
  return { header, prefix, ...(help ? { help } : {}) };
}
function serviceOf(x: unknown): ServiceCard | null {
  if (!isObj(x)) return null;
  const i = id(x.id), label = text(x.label, 40), about = x.about === undefined ? "" : text(x.about, 90, 0), category = x.category === undefined ? "other" : id(x.category);
  const url = web(x.url), auth = AUTHS.includes(x.auth) ? (x.auth as ServiceAuth) : null;
  if (!i || !label || about === null || !category || !url || !auth) return null;
  const key = auth === "key" ? keyOf(x.key) : undefined;
  if (key === null) return null;
  const maker = typeof x.maker === "string" && MAKER.test(x.maker.toLowerCase()) ? x.maker.toLowerCase() : "";
  return {
    id: i, label, about, category, maker, ...some("home", web(x.home)), url, auth, ...some("clientHelp", web(x.clientHelp)), ...some("key", key), ...some("scopes", scopesOf(x.scopes)),
    words: wordsOf(x.words), logo: x.logo === true, ...some("icon", x.icon === "svg" || x.icon === "png" ? `${i}.${x.icon}` : null), ...some("color", typeof x.color === "string" && COLOR.test(x.color) ? x.color : null), ...some("checked", day(x.checked)),
  };
}
function identityOf(x: unknown): IdentityCard | null {
  if (!isObj(x)) return null;
  const i = id(x.id), label = text(x.label, 60), about = text(x.about, 120), category = x.category === undefined ? "other" : id(x.category);
  const sha256 = typeof x.sha256 === "string" && HEX.test(x.sha256) ? x.sha256 : null, source = web(x.source), license = text(x.license, 40), author = text(x.author, 80);
  if (!i || !label || !about || !category || !sha256 || !source || !license || !author) return null;
  return { id: i, label, about, category, words: wordsOf(x.words), sha256, license, source, author, ...some("checked", day(x.checked)) };
}

/** Each kind: its file, the field that holds its list, and the form of one entry. */
const KINDS: { [K in CatalogKind]: { file: string; list: string; card: (x: unknown) => CardOf[K] | null } } = {
  services: { file: "services.json", list: "servers", card: serviceOf },
  identities: { file: "identities.json", list: "identities", card: identityOf },
};
export const isKind = (k: string): k is CatalogKind => Object.hasOwn(KINDS, k);

/** The list as agentnet keeps it: what the address answered, with only the entries of the right form. */
function parse<K extends CatalogKind>(kind: K, raw: Buffer): Omit<Copy<K>, "address" | "fetched"> {
  let j: unknown;
  try { j = JSON.parse(raw.toString("utf8")); } catch { throw new CatalogError("the list is not a list that agentnet can read"); }
  const all = isObj(j) ? j[KINDS[kind].list] : null;
  if (!isObj(j) || j.version !== 1 || !Array.isArray(all)) throw new CatalogError("the list is not a list that agentnet can read");
  const seen = new Set<string>(), items: CardOf[K][] = [];
  for (const x of all.slice(0, ITEMS_MAX)) {
    const c = KINDS[kind].card(x) as CardOf[K] | null;
    if (c && !seen.has(c.id)) { seen.add(c.id); items.push(c); }
  }
  const categories: Category[] = Array.isArray(j.categories) ? j.categories.flatMap((c) => {
    const i = isObj(c) && id(c.id), label = isObj(c) && text(c.label, 40), icon = isObj(c) && typeof c.icon === "string" && ICON.test(c.icon) ? c.icon : null;
    return i && label ? [{ id: i, label, ...some("icon", icon) }] : [];
  }) : [];
  return { updated: day(j.updated), categories, items, dropped: all.length - items.length };
}

// ---- curated.json: picks, uses, starter sets and what goes well together --------------------------------------------------------

/** One kind's part of curated.json. Each field stands alone: a bad one is left out, an id that the list does not have goes, and the
 *  rest stays. Words are our own plain words of the list (90 characters, label 40); nothing in it is an address or markup. */
function curatedOf(raw: Buffer, kind: CatalogKind, ids: ReadonlySet<string>): Curated | null {
  let j: unknown;
  try { j = JSON.parse(raw.toString("utf8")); } catch { return null; }
  const part = isObj(j) && j.version === 1 ? j[kind] : null;
  if (!isObj(part)) return null;
  const plain = (x: unknown, max: number) => { const t = text(x, max); return t && !/https?:|www\.|[<>{}[\]`]/i.test(t) ? t : null; };
  const known = (x: unknown): x is string => typeof x === "string" && ids.has(x);
  const list = <T>(x: unknown, max: number, one: (y: unknown) => T | null): T[] => (Array.isArray(x) ? x.slice(0, max).flatMap((y) => one(y) ?? []) : []);
  const unique = <T extends { id: string }>(l: T[]) => l.filter((x, i) => l.findIndex((y) => y.id === x.id) === i);
  const shelf = (min: number) => (x: unknown): Shelf | null => {
    if (!isObj(x)) return null;
    const i = id(x.id), label = plain(x.label, 40), about = plain(x.about, 90);
    const items = Array.isArray(x.items) ? [...new Set(x.items.slice(0, 8).filter(known))] : [];
    return i && label && about && items.length >= min ? { id: i, label, about, items } : null;
  };
  const pick = (x: unknown): CuratedPick | null => { const why = isObj(x) ? plain(x.why, 90) : null; return isObj(x) && known(x.id) && why ? { id: x.id, why } : null; };
  const goesWith: Record<string, string[]> = {};
  if (isObj(part.goesWith)) for (const [k, v] of Object.entries(part.goesWith).slice(0, 500)) {
    const l = known(k) && Array.isArray(v) ? [...new Set(v.slice(0, 8).filter((x): x is string => known(x) && x !== k))] : [];
    if (l.length) goesWith[k] = l;
  }
  return { picks: unique(list(part.picks, 12, pick)), uses: unique(list(part.uses, 24, shelf(1))), sets: unique(list(part.sets, 24, shelf(2))), goesWith };
}
/** curated.json is optional: no file, no network for it, or a file that agentnet cannot read leave the list as it is. */
async function readCurated(kind: CatalogKind, items: readonly { id: string }[]): Promise<Curated | null> {
  try { return curatedOf(await fetchFile("curated.json", CURATED_MAX), kind, new Set(items.map((x) => x.id))); } catch { return null; }
}

// ---- the copy on disk --------------------------------------------------------------------------------------------------------

interface Copy<K extends CatalogKind = CatalogKind> { address: string; fetched: number; updated: string | null; categories: Category[]; items: CardOf[K][]; dropped: number; curated?: Curated | null }
export const catalogDir = () => join(ROOT, "catalog");
const copyFile = (k: CatalogKind) => join(catalogDir(), `${k}.json`);
export const logoFile = (serviceId: string) => join(catalogDir(), "logos", `${serviceId}.svg`);
/** An icon by its file name `<id>.svg` or `<id>.png` (ServiceCard.icon). */
export const iconFile = (file: string) => join(catalogDir(), "icons", file);
const textFile = (identityId: string) => join(catalogDir(), "identities", `${identityId}.md`);
const mem = new Map<CatalogKind, Copy | null>(), lastError = new Map<CatalogKind, string>(), running = new Map<CatalogKind, Promise<Copy>>();
/** For the tests. */
export function _resetCatalog(): void { mem.clear(); lastError.clear(); running.clear(); }

function writeAtomic(f: string, data: string | Buffer) {
  mkdirSync(join(f, ".."), { recursive: true });
  const tmp = `${f}.tmp`; writeFileSync(tmp, data); renameSync(tmp, f);
}
/** The copy of a kind, when it was read from today's address. */
function copyOf<K extends CatalogKind>(kind: K): Copy<K> | null {
  if (!mem.has(kind)) { let c: Copy | null = null; try { c = JSON.parse(readFileSync(copyFile(kind), "utf8")) as Copy; } catch { /* none yet */ } mem.set(kind, c); }
  const c = mem.get(kind) as Copy<K> | null;
  return c && c.address === catalogAddress() ? c : null;
}

/** A logo that can run nothing: one svg, no script, no event, no link out, nothing embedded. */
export function plainSvg(b: Buffer): boolean {
  if (b.length > LOGO_MAX) return false;
  const t = b.toString("utf8");
  if (!/^\s*(?:<\?xml[^>]*\?>\s*)?(?:<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(t)) return false;
  return !/<\s*(?:script|foreignobject|iframe|embed|object|image|audio|video|a|style|link|meta|animate|set|handler)\b|<!(?:entity|doctype)|\bon[a-z]+\s*=|javascript:|data:|@import|url\s*\(\s*['"]?(?!#)|\bhref\s*=\s*['"]?(?!#)/i.test(t);
}
const PNG_HEAD = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
/** An icon in PNG: a PNG by its first bytes, square, 256 px at most, 40 KB at most. A picture of this form can run nothing. */
export function plainPng(b: Buffer): boolean {
  if (b.length > PNG_MAX || b.length < 33 || !b.subarray(0, 16).equals(PNG_HEAD)) return false;
  const w = b.readUInt32BE(16), h = b.readUInt32BE(20);
  return w === h && w >= 16 && w <= 256;
}
/** The icon file of a service (`<id>.svg` or `<id>.png`) is taken when it passes its check; else none, and the logo or the letter shows. */
const iconOk = (file: string, b: Buffer) => (file.endsWith(".png") ? plainPng(b) : plainSvg(b));
async function takeLogos(items: ServiceCard[]): Promise<void> {
  const queue = [...items];
  const one = async () => {
    for (let s = queue.shift(); s; s = queue.shift()) {
      let ok = false;
      if (s.logo) try { const b = await fetchFile(`logos/${s.id}.svg`, LOGO_MAX * 4); if (plainSvg(b)) { writeAtomic(logoFile(s.id), b); ok = true; } } catch { /* the letter shows */ }
      if (!ok) rmSync(logoFile(s.id), { force: true });
      s.logo = ok;
      const icon = s.icon;
      if (icon) try { const b = await fetchFile(`icons/${icon}`, PNG_MAX * 4); if (iconOk(icon, b)) writeAtomic(iconFile(icon), b); else delete s.icon; } catch { delete s.icon; }
      for (const kind of ["svg", "png"]) if (s.icon !== `${s.id}.${kind}`) rmSync(iconFile(`${s.id}.${kind}`), { force: true });
    }
  };
  await Promise.all(Array.from({ length: 8 }, one));
}

/** Read the list from its address now and keep it. One read at a time per kind. */
function readNow<K extends CatalogKind>(kind: K): Promise<Copy<K>> {
  const now = running.get(kind); if (now) return now as Promise<Copy<K>>;
  const p = (async () => {
    const address = catalogAddress(), body = parse(kind, await fetchFile(KINDS[kind].file, LIST_MAX));
    const [curated] = await Promise.all([readCurated(kind, body.items), kind === "services" ? takeLogos(body.items as ServiceCard[]) : null]);
    const c: Copy<K> = { address, fetched: Date.now(), ...body, curated };
    writeAtomic(copyFile(kind), JSON.stringify(c));
    mem.set(kind, c); lastError.delete(kind);
    logEvent("info", "catalog read", { kind, items: c.items.length, dropped: c.dropped });
    return c;
  })().finally(() => running.delete(kind));
  running.set(kind, p);
  return p;
}

const view = <K extends CatalogKind>(kind: K, c: Copy<K> | null, source: CatalogView["source"], error: string | null): CatalogView<K> =>
  ({ kind, categories: c?.categories ?? [], items: c?.items ?? [], updated: c?.updated ?? null, fetched: c?.fetched ?? null, source: c ? source : "none", error, dropped: c?.dropped ?? 0, curated: c?.curated ?? null });

/** The list for the page: the copy while it is young, else read again; with no network the copy stays. `force`: read now. */
export async function readCatalog<K extends CatalogKind>(kind: K, force = false): Promise<CatalogView<K>> {
  const had = copyOf(kind);
  if (!force && had && Date.now() - had.fetched < MAX_AGE_MS) return view(kind, had, "copy", lastError.get(kind) ?? null);
  try { return view(kind, await readNow(kind), "network", null); }
  catch (e) {
    const why = e instanceof CatalogError ? e.message : "agentnet could not read the list";
    if (!(e instanceof CatalogError)) logEvent("warn", "catalog read failed", { kind, error: (e as Error).name });
    lastError.set(kind, why);
    return view(kind, copyOf(kind), "copy", why);
  }
}
/** The entries of the copy, with no read: the store asks this on every call. */
export const cards = <K extends CatalogKind>(kind: K): CardOf[K][] => copyOf(kind)?.items ?? [];

// ---- identities: the whole text, checked ---------------------------------------------------------------------------------------

const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
/** The card and its whole text, when the text has the card's sha256. 404 for an unknown id, 422 for another text. */
export async function identityText(identityId: string): Promise<{ identity: IdentityCard; text: string }> {
  await readCatalog("identities");
  const identity = cards("identities").find((x) => x.id === identityId);
  if (!identity) throw new CatalogError(`the list has no identity ${identityId}`, 404);
  const f = textFile(identity.id);
  if (existsSync(f)) { const b = readFileSync(f); if (sha(b) === identity.sha256) return { identity, text: b.toString("utf8") }; }
  const b = await fetchFile(`identities/${identity.id}.md`, TEXT_MAX);
  if (sha(b) !== identity.sha256) throw new CatalogError("the text is not the one that the list names, so agentnet does not show it", 422);
  writeAtomic(f, b);
  return { identity, text: b.toString("utf8") };
}
