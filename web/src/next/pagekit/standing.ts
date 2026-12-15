// Standing agents and identities as data (the Agents page, docs/api.md "Standing agents"). An identity is who an agent is:
// a text and what every agent of it gets. A standing agent is made from one identity and keeps its own name, its own
// additions and what it switched off. The setup modal edits one of three levels: the base (every agent), an identity
// (every agent of it) or one agent. Pure: the store (standingStore.ts) does the calls; the modal keeps a draft here and
// sends only what changed.
import { runsNow } from "../agents/agent";

/** Where a part of the setup comes from: the base, the identity, or the agent itself. */
export type From = "base" | "identity" | "agent";
/** The level the modal edits. */
export type Level = "base" | "identity" | "agent";
/** Where a thing the agent really has comes from: a level, its work folder, or agentnet itself at every start (src/net/standingHas.ts). */
export type Source = From | "work" | "agentnet";
/** A connection's rights: read only, all of it, or the tools named. */
export type Grant = "read" | "all" | string[];
export interface Copies { allowed: boolean; max: number }
export interface Channel { spec: string; state?: string; env_file?: string }

/** One row of GET v1/panel/standing. */
export interface StandingRow {
  name: string; identity: string; label?: string; description: string; state: string; live: boolean;
  model: string | null; /** the runtime its definition names; none: the default one */ provider?: string; effort: string | null; boss: string | null; copies: Copies;
  /** `programs`: the servers its setup names (a server without the field leaves it out) */
  counts: { skills: number; connections: number; programs?: number; agents?: number };
  /** why it could not start */ error?: string;
  /** its files are newer than its last start */ changed: boolean;
  /** where its setup lives: only "file" is changed here */ setup?: "file" | "shared" | "type";
  editable?: boolean;
  /** why it cannot be changed here */ note?: string;
}
/** How Start gets a standing agent going, from its row in the live list (as the server's liveOf reads it): with no row (or a gone or failed
 *  one) it starts from its file (POST /v1/panel/standing/{name}/start); a row that exists but does not run (stopped, asleep) wakes with the
 *  desired state, as Home does, because /start answers 409 for it; a running one is left alone. */
export type StartWay = "start" | "wake" | "runs";
export function startWay(a: { life: string; asleepAt?: number | null } | undefined): StartWay {
  if (!a || a.life === "gone" || a.life === "failed") return "start";
  return runsNow(a) ? "runs" : "wake";
}
/** "Setup changed" only says something for an agent that runs: a stopped one reads its files at its next start anyway. */
export const showChanged = (r: Pick<StandingRow, "changed" | "live">): boolean => !!r.changed && r.live;
/** What a changed setup means and what to do, in plain words (the list row and the window's state line). */
export const CHANGED_WORD = "Changed: counts after a restart";
/** The numbers of a list row, each with what it counts, visible without hover: services (connections) and programs (the
 *  servers its setup names). A zero says nothing, so it is left out. */
export function countWords(c: StandingRow["counts"]): { key: "services" | "programs" | "agents"; text: string }[] {
  const out: { key: "services" | "programs" | "agents"; text: string }[] = [];
  if ((c.agents ?? 0) > 0) out.push({ key: "agents", text: `${c.agents} ${plural(c.agents!, "agent")}` });
  if (c.connections > 0) out.push({ key: "services", text: `${c.connections} ${plural(c.connections, "service")}` });
  if ((c.programs ?? 0) > 0) out.push({ key: "programs", text: `${c.programs} ${plural(c.programs!, "program")}` });
  return out;
}
/** What an identity is, in one sentence: the Identities tab and the make window say the same. */
export const IDENTITY_WORD = "Every agent starts from one identity: what it knows and how it works.";
/** The word beside an agent's name in its setup window: "agent of web-dev", or only "agent" when the identity has the
 *  agent's own name (else it reads "helper agent of helper"). */
export function agentOfWord(name: string, identity: string | undefined): string {
  if (!identity) return "agent with no identity";
  return identity === name ? "agent" : `agent of ${identity}`;
}
/** The library items a list does not have yet, to pick from before any search (each with its one line). */
export const picksOf = (lib: readonly LibItem[], have: readonly string[]): LibItem[] => {
  const h = new Set(have);
  return lib.filter((i) => !h.has(i.name));
};
/** The line under an agent's Skills: it speaks of switching off only when a lower level gives a skill to switch off. */
export function skillsSub(rows: readonly Pick<Row, "mine" | "fixed">[]): string {
  return rows.some((r) => !r.mine && !r.fixed)
    ? "What it can do. Switch off a skill its identity gives, or add its own from the library."
    : "What it can do. Pick a skill from the library below.";
}
/** The line under the Agents title: the agents the owner set up, never who runs now (that is Home). */
export const AGENTS_SUB = "These are the agents you set up. The director starts one when a task fits.";
/** What a locked row says, in plain words: never the command line text of the server's note. */
export function lockWord(r: Pick<StandingRow, "setup" | "note">): string {
  if (r.setup === "type") return "Runs on the setup of its type, so it cannot be changed here yet.";
  if (r.setup === "shared") return "Runs on the shared setup, so it cannot be changed here yet.";
  return r.note ?? "";
}
/** Only an agent on the setup of a type can be made changeable here (adopt). */
export const canAdopt = (r: Pick<StandingRow, "setup" | "editable">): boolean => r.setup === "type" && !canEdit(r);
/** GET v1/panel/standing/:name/adopt: what adopt makes and what differs at the next start. Nothing changes before the yes. */
export interface AdoptView { name: string; identity: string; makes: string[]; differs: { what: string; before: string; after: string }[]; ok: boolean; reason: string }
export function adoptOf(x: unknown): AdoptView {
  const v = isObj(x) ? x : {}, strs = (a: unknown) => (Array.isArray(a) ? a.filter((s): s is string => typeof s === "string") : []);
  const differs = Array.isArray(v.differs) ? v.differs.flatMap((d) => (isObj(d) && str(d.what) ? [{ what: str(d.what), before: str(d.before), after: str(d.after) }] : [])) : [];
  return { name: str(v.name), identity: str(v.identity), makes: strs(v.makes), differs, ok: v.ok === true, reason: str(v.reason) };
}
/** Its setup opens here when the server says so; a server without the field only lists agents with a file. */
export const canEdit = (r: Pick<StandingRow, "editable">): boolean => r.editable !== false;

/** The lists a level can switch off that a lower level gives. */
export const OFF_KINDS = ["skills", "servers", "connections", "browser"] as const;
export type OffKind = (typeof OFF_KINDS)[number];
export type Off = Partial<Record<OffKind, string[]>>;

/** The file of a level, as the server reads it: what this level adds and sets. */
export interface Own {
  identity?: string; description?: string;
  skills?: string[]; servers?: string[]; keys?: string[];
  connections?: Record<string, Grant>; browser?: string[];
  hooks?: Record<string, unknown[]>;
  permissions?: { defaultMode?: string; allow?: string[]; deny?: string[] };
  settings?: Record<string, unknown>;
  off?: Off;
  provider?: string; model?: string; effort?: string; context_window?: number; memory?: "project" | "own"; copies?: Copies;
  boss?: string; project?: string; channel?: Channel;
  /** what wakes it (pagekit/events.ts) and which proof it delivers (pagekit/proof.ts) */
  events?: import("./events").EventRule[]; proof?: import("./proof").Proof;
}

/** `label`: the title a program or a service shows (the server sends it); the name stays the key. */
export interface Item { name: string; label?: string; about?: string; from: From }
/** A key: its name and whether the env file has it (never its value). */
export interface KeyItem extends Item { set: boolean }
export interface ConnItem extends Item { grant: Grant }
export interface HookItem { event: string; command: string; from: Source }
export interface Effective {
  skills: Item[]; servers: Item[]; connections: ConnItem[]; browser: Item[]; hooks: HookItem[];
  permissions: { mode: string | null; allow: Item[]; ask: Item[]; deny: Item[] };
  settings: Item[]; keys: KeyItem[]; memory: "project" | "own";
}
/** GET v1/panel/standing/:name, v1/panel/identities/:id/setup and the base. Key names only, never a value. */
export interface SetupView {
  version: string; own: Own; /** the file it is kept in */ file: string; /** why the agent could not start */ error: string;
  text: { identity: string; own: string | null; rules: string };
  effective: Effective;
  /** the standing agents this level counts for */ agents: string[];
  /** all that it really has beyond `effective`: the work folder's, agentnet's, the texts it reads, its memory */ has: Has;
}
/** One thing beyond `effective`, as GET has sends it. `state`: why it does not count. */
export interface HasItem { name: string; from: Source; about?: string; path?: string; state?: string }
/** One text it reads, in the order it reads them. `part`: base-rules, identity, own, identity-rules, rules, browser, work or memory. */
export interface HasText { part: string; from: Source; path: string; text: string; size: number; when?: string }
/** Two places give one name: Claude Code uses the one from `used`. */
/** `by: "connection"`: a service of its setup with this name is used in its place. */
export interface Lost { kind: "skills" | "servers"; name: string; from: Source; used: Source; by?: "connection" }
export interface Memory { kind: "project" | "own" | "folder"; path: string; from: Source; file: boolean }
export interface Has {
  work: string | null; texts: HasText[]; skills: HasItem[]; servers: HasItem[]; plugins: HasItem[];
  permissions: { allow: HasItem[]; ask: HasItem[]; deny: HasItem[] }; hooks: HookItem[]; memory: Memory | null; lost: Lost[];
}
export interface LibItem { name: string; label?: string; about: string }
export interface Library { skills: LibItem[]; servers: LibItem[]; connections: LibItem[]; browser: LibItem[]; permissions: LibItem[] }

// ---------- reading answers that may be short ----------
const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const str = (x: unknown): string => (typeof x === "string" ? x : "");
const FROMS: readonly From[] = ["base", "identity", "agent"];
const fromOf = (x: unknown): From => (FROMS.includes(x as From) ? (x as From) : "identity");
const SOURCES: readonly Source[] = [...FROMS, "work", "agentnet"];
const sourceOf = (x: unknown): Source => (SOURCES.includes(x as Source) ? (x as Source) : "identity");
const grantOf = (x: unknown): Grant => (x === "read" || x === "all" ? x : Array.isArray(x) ? x.filter((s): s is string => typeof s === "string") : "all");
/** What names a list item: name, or item (browser), rule (permissions), key (settings). */
const nameOf = (i: Record<string, unknown>) => str(i.name) || str(i.item) || str(i.rule) || str(i.key);
/** A list item: a name, or {name, about, from}. */
function items(x: unknown): Item[] {
  if (!Array.isArray(x)) return [];
  return x.flatMap((i) => (typeof i === "string" ? [{ name: i, from: "identity" as From }] : isObj(i) && nameOf(i) ? [{ name: nameOf(i), ...(str(i.label) ? { label: str(i.label) } : {}), about: str(i.about) || undefined, from: fromOf(i.from) }] : []));
}
/** The effective setup of an answer, every list present even when the server left it out. */
export function effectiveOf(x: unknown): Effective {
  const e = isObj(x) ? x : {}, p = isObj(e.permissions) ? e.permissions : {};
  const conns = Array.isArray(e.connections) ? e.connections.flatMap((i) => (isObj(i) && str(i.name) ? [{ ...items([i])[0]!, grant: grantOf(i.grant ?? i.rights) }] : [])) : [];
  const hooks = Array.isArray(e.hooks) ? e.hooks.flatMap((h) => (isObj(h) ? [{ event: str(h.event), command: str(h.run) || str(h.command), from: fromOf(h.from) }] : [])) : [];
  const keys = Array.isArray(e.keys) ? e.keys.flatMap((k) => (isObj(k) && str(k.name) ? [{ name: str(k.name), from: fromOf(k.from), set: k.set !== false }] : [])) : [];
  return {
    skills: items(e.skills), servers: items(e.servers), connections: conns, browser: items(e.browser), hooks,
    permissions: { mode: str(p.defaultMode) || str(p.mode) || null, allow: items(p.allow), ask: items(p.ask), deny: items(p.deny) },
    settings: items(e.settings), keys, memory: e.memory === "project" ? "project" : "own",
  };
}
/** The `has` of an answer, every list present even when the server left it out (an older server sends none). */
export function hasOf(x: unknown): Has {
  const h = isObj(x) ? x : {}, p = isObj(h.permissions) ? h.permissions : {}, arr = (a: unknown) => (Array.isArray(a) ? a.filter(isObj) : []);
  const list = (a: unknown): HasItem[] => arr(a).flatMap((i) => (str(i.name) ? [{ name: str(i.name), from: sourceOf(i.from), ...(str(i.about) ? { about: str(i.about) } : {}), ...(str(i.path) ? { path: str(i.path) } : {}), ...(str(i.state) ? { state: str(i.state) } : {}) }] : []));
  const m = isObj(h.memory) ? h.memory : null, kind = m && ["project", "own", "folder"].includes(str(m.kind)) ? (str(m.kind) as Memory["kind"]) : null;
  return {
    work: str(h.work) || null,
    texts: arr(h.texts).flatMap((t) => (str(t.part) && str(t.path) ? [{ part: str(t.part), from: sourceOf(t.from), path: str(t.path), text: str(t.text), size: typeof t.size === "number" ? t.size : str(t.text).length, ...(str(t.when) ? { when: str(t.when) } : {}) }] : [])),
    skills: list(h.skills), servers: list(h.servers), plugins: list(h.plugins),
    permissions: { allow: list(p.allow), ask: list(p.ask), deny: list(p.deny) },
    hooks: arr(h.hooks).map((k) => ({ event: str(k.event), command: str(k.run) || str(k.command), from: sourceOf(k.from) })),
    memory: m && kind ? { kind, path: str(m.path), from: sourceOf(m.from), file: m.file === true } : null,
    lost: arr(h.lost).flatMap((l) => (str(l.name) && (l.kind === "skills" || l.kind === "servers") ? [{ kind: l.kind, name: str(l.name), from: sourceOf(l.from), used: sourceOf(l.used), ...(l.by === "connection" ? { by: "connection" as const } : {}) }] : [])),
  };
}
export function viewOf(x: unknown): SetupView {
  const v = isObj(x) ? x : {}, t = isObj(v.text) ? v.text : {};
  return {
    version: String(v.version ?? ""), own: isObj(v.own) ? (v.own as Own) : {}, file: str(v.file), error: str(v.error),
    text: { identity: str(t.identity), own: typeof t.own === "string" && t.own ? t.own : null, rules: str(t.rules) },
    effective: effectiveOf(v.effective), agents: Array.isArray(v.agents) ? v.agents.filter((a): a is string => typeof a === "string") : [],
    has: hasOf(v.has),
  };
}
/** GET v1/panel/library: what a setup can add is under `setup` (skills and prompts beside it are the Library page's).
 *  An item names itself with name, item (browser) or rule (permissions). */
export function libraryOf(x: unknown): Library {
  const l = isObj(x) && isObj(x.setup) ? x.setup : {};
  const list = (k: string) => (Array.isArray(l[k]) ? (l[k] as unknown[]).flatMap((i) => {
    if (typeof i === "string") return [{ name: i, about: "" }];
    const name = isObj(i) ? str(i.name) || str(i.item) || str(i.rule) : "";
    const r = i as Record<string, unknown>;
    return name ? [{ name, ...(str(r.label) ? { label: str(r.label) } : {}), about: str(r.about) }] : [];
  }) : []);
  return { skills: list("skills"), servers: list("servers"), connections: list("connections"), browser: list("browser"), permissions: list("permissions") };
}

// ---------- words ----------
/** Where a thing comes from in plain words, seen from the level the modal edits: "from every agent", "from its identity",
 *  "only this agent", "from its work folder". */
export function fromWord(from: Source, level: Level): string {
  if (from === "work") return "from its work folder";
  if (from === "agentnet") return "from agentnet";
  if (from === level) return level === "base" ? "for every agent" : level === "agent" ? "only this agent" : "its own";
  return from === "base" ? "from every agent" : from === "identity" ? "from its identity" : "only this agent";
}
/** The one of two with the same name that counts, as the reason on the one that does not. */
function theOne(used: Source, level: Level): string {
  if (used === "work") return "the one in its work folder";
  if (used === "agentnet") return "agentnet's one";
  if (used === level) return "its own one";
  return used === "base" ? "the one every agent gets" : used === "identity" ? "the one from its identity" : "the agent's own one";
}
/** The rows of a list with what its work folder adds (fixed: no file of the setup changes them here), and the reason on each that does not count. */
export function plusHas(level: Level, rows: readonly Row[], extra: readonly HasItem[], lost: readonly Lost[], kind: Lost["kind"]): Row[] {
  const why = (name: string, from: Source) => { const l = lost.find((x) => x.kind === kind && x.name === name && x.from === from); return !l ? undefined : l.by === "connection" ? `Not used: the service ${name} of its setup is used in its place.` : `Not used: ${theOne(l.used, level)} has the same name.`; };
  const out: Row[] = rows.map((r) => { const w = why(r.name, r.from); return w ? { ...r, lost: w } : r; });
  for (const i of extra) {
    const w = i.state ? `Not used: ${i.state}.` : why(i.name, i.from);
    out.push({ name: i.name, label: i.name, about: i.about ?? "", from: i.from, on: true, mine: false, added: false, fixed: true, ...(i.path ? { path: i.path } : {}), ...(w ? { lost: w } : {}) });
  }
  return out;
}
/** The texts of the Instructions tab, in the order the agent reads them. `edit`: the draft text this level edits there (rules, own or
 *  identity), null for one it reads only. An agent that takes its own version of its identity's text edits that in its place. A level's
 *  editable text is there even when the server sent none. */
export interface TextRow extends HasText { edit: "rules" | "own" | "identity" | null }
export function textsOf(level: Level, texts: readonly HasText[], d: Draft): TextRow[] {
  const own = d.text.own !== null;
  const rows: TextRow[] = texts.map((t) => {
    if (level === "agent" && (t.part === "identity" || t.part === "own")) return own ? { ...t, part: "own", from: "agent", edit: "own" } : { ...t, part: "identity", from: "identity", edit: null };
    const edit = level === "agent" && t.part === "rules" ? "rules" : level === "identity" && t.part === "identity" ? "identity" : level === "identity" && t.part === "identity-rules" ? "rules" : level === "base" && t.part === "base-rules" ? "rules" : null;
    return { ...t, edit };
  });
  const need: [string, TextRow["edit"], Source][] = level === "agent" ? [["rules", "rules", "agent"]] : level === "identity" ? [["identity", "identity", "identity"], ["identity-rules", "rules", "identity"]] : [["base-rules", "rules", "base"]];
  for (const [part, edit, from] of need) if (!rows.some((r) => r.edit === edit)) rows.push({ part, from, path: "", text: "", size: 0, edit });
  return rows;
}
/** The order of the Connections tab: the lists that hold something (as saved), then the ideas, then the empty lists. */
export type ConnPart = "services" | "browser" | "programs" | "ideas";
export function connOrder(v: Pick<SetupView, "effective" | "has">, readonly = false): ConnPart[] {
  const e = v.effective, full = { services: e.connections.length > 0, browser: e.browser.length > 0, programs: e.servers.length + v.has.servers.length > 0 };
  const lists = ["services", "browser", "programs"] as const;
  return [...lists.filter((k) => full[k]), ...(readonly ? [] : ["ideas" as const]), ...lists.filter((k) => !full[k])];
}
/** The memory it keeps, in plain words. */
export function memoryWord(m: Memory, level: Level): string {
  if (m.kind === "own") return "Its own memory folder.";
  if (m.kind === "project") return m.from === level ? "The project's memory." : `The project's memory, ${fromWord(m.from, level)}.`;
  return m.from === level ? "A folder its own setting names." : m.from === "base" ? "A folder every agent gets." : m.from === "identity" ? "A folder its identity names." : "A folder this agent names.";
}
export const grantWord = (g: Grant): string => (g === "read" ? "Read" : g === "all" ? "All" : `${g.length} chosen`);
const PLURAL: Record<string, string> = { identity: "identities", copy: "copies", agent: "agents" };
export const plural = (n: number, w: string) => (n === 1 ? w : PLURAL[w] ?? `${w}s`);
/** The sentence that tells whom a change counts for. */
export function countsFor(level: Level, agents: readonly string[]): string {
  if (level === "base") return "A change here counts for every agent, also job agents.";
  if (level === "identity") return agents.length ? `A change here counts for the ${agents.length} ${plural(agents.length, "agent")} of this identity and for its job agents.` : "A change here counts for every agent made from this identity, also job agents.";
  return "A change here counts only for this agent.";
}
/** A state as the list says it. */
export function stateWord(r: Pick<StandingRow, "state" | "live" | "error">): { text: string; tone: "" | "warn" | "bad" | "off" } {
  if (r.error) return { text: "Could not start", tone: "bad" };
  if (!r.live) return { text: r.state === "asleep" ? "Asleep" : "Stopped", tone: "off" };
  if (r.state === "working") return { text: "Working", tone: "" };
  if (r.state === "waiting") return { text: "Waiting", tone: "warn" };
  return { text: "Idle", tone: "" };
}
/** A context window as the owner reads it: 300000 → "300K", 1000000 → "1M". */
export const tokensWord = (n: number) => (n >= 1_000_000 && n % 1_000_000 === 0 ? `${n / 1_000_000}M` : `${Math.round(n / 1000)}K`);

// ---------- the draft ----------
/** What the modal changes: the level's file and its texts. */
export interface Draft { own: Own; text: { identity: string; own: string | null; rules: string } }
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x ?? null)) as T;
export const draftOf = (v: SetupView): Draft => ({ own: clone(v.own) ?? {}, text: { identity: v.text.identity, own: v.text.own, rules: v.text.rules } });
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** The PATCH body: only the fields that changed (a removed field is null), and the texts only when they changed. null = nothing changed. */
export function changes(v: SetupView, d: Draft): { set: Record<string, unknown>; text?: { identity?: string; own?: string | null; rules?: string } } | null {
  const set: Record<string, unknown> = {};
  for (const k of new Set([...Object.keys(v.own), ...Object.keys(d.own)])) {
    const a = (v.own as Record<string, unknown>)[k], b = (d.own as Record<string, unknown>)[k];
    if (!same(a, b)) set[k] = b === undefined ? null : b;
  }
  const text: { identity?: string; own?: string | null; rules?: string } = {};
  if (d.text.identity !== v.text.identity) text.identity = d.text.identity;
  if (d.text.own !== v.text.own) text.own = d.text.own;
  if (d.text.rules !== v.text.rules) text.rules = d.text.rules;
  const t = Object.keys(text).length ? { text } : {};
  return Object.keys(set).length || t.text ? { set, ...t } : null;
}
/** How many fields and texts the draft changed. */
export function changeCount(v: SetupView, d: Draft): number {
  const c = changes(v, d);
  return c ? Object.keys(c.set).length + Object.keys(c.text ?? {}).length : 0;
}

/** One row of a list tab: what the agent gets, where it comes from, and what the draft does to it. */
/** `label`: its title (the name when the server gave none). */
export interface Row {
  name: string; label: string; about: string; from: Source; on: boolean; mine: boolean; added: boolean;
  /** given by a place the setup does not change (its work folder): no switch, no remove */ fixed?: boolean;
  /** why it does not count */ lost?: string; /** where it lies */ path?: string;
}
/** A row's title and line: from the merged answer, else from the library, else the name alone. */
const lineOf = (eff: readonly Item[], lib: readonly LibItem[]) => (n: string): { label: string; about: string } => {
  const i = eff.find((x) => x.name === n), l = lib.find((x) => x.name === n);
  return { label: i?.label || l?.label || n, about: i?.about || l?.about || "" };
};
/** The rows of one list (skills, servers, browser) for the draft: what the lower levels give (on unless switched off),
 *  what this level has, and what the draft added. A name this level removed in the draft is gone. */
export function rowsOf(level: Level, eff: readonly Item[], d: Draft, kind: OffKind | "keys", lib: readonly LibItem[] = []): Row[] {
  const own = new Set(ownList(d, kind)), off = new Set(kind === "keys" ? [] : d.own.off?.[kind] ?? []);
  const line = lineOf(eff, lib);
  const rows: Row[] = [];
  for (const i of eff) {
    if (i.from === level) continue; // this level's own come from the draft below
    rows.push({ name: i.name, ...line(i.name), from: i.from, on: !off.has(i.name), mine: false, added: false });
  }
  // what this level switched off is not in the merged answer any more: it stays in the list, off, to switch on again
  for (const n of off) if (!rows.some((r) => r.name === n)) rows.push({ name: n, ...line(n), from: "identity", on: false, mine: false, added: false });
  const had = new Set(eff.filter((i) => i.from === level).map((i) => i.name));
  for (const n of own) if (!rows.some((r) => r.name === n)) rows.push({ name: n, ...line(n), from: level, on: true, mine: true, added: !had.has(n) });
  return rows;
}
function ownList(d: Draft, kind: OffKind | "keys"): string[] {
  if (kind === "connections") return Object.keys(d.own.connections ?? {});
  return (d.own[kind] as string[] | undefined) ?? [];
}
/** Add a name to this level's list. */
export function addTo(d: Draft, kind: Exclude<OffKind, "connections"> | "keys", name: string): void {
  const l = (d.own[kind] ??= []);
  if (!l.includes(name)) l.push(name);
  unOff(d, kind, name);
}
/** Take a name out of this level's list. */
export function removeFrom(d: Draft, kind: Exclude<OffKind, "connections"> | "keys", name: string): void {
  const l = d.own[kind];
  if (!l) return;
  d.own[kind] = l.filter((n) => n !== name);
  if (!d.own[kind]!.length) delete d.own[kind];
}
/** Switch off (or on again) a name a lower level gives. Only an agent switches off. */
export function setOn(d: Draft, kind: OffKind, name: string, on: boolean): void {
  if (on) return unOff(d, kind, name);
  const off = (d.own.off ??= {}), l = (off[kind] ??= []);
  if (!l.includes(name)) l.push(name);
}
function unOff(d: Draft, kind: OffKind | "keys", name: string) {
  if (kind === "keys" || !d.own.off?.[kind]) return;
  d.own.off[kind] = d.own.off[kind]!.filter((n) => n !== name);
  if (!d.own.off[kind]!.length) delete d.own.off[kind];
  if (!Object.keys(d.own.off).length) delete d.own.off;
}

/** The connections of the draft: what the lower levels give, with this level's rights where it set them. */
export interface ConnRow extends Row { grant: Grant; set: boolean }
export function connRowsOf(level: Level, eff: readonly ConnItem[], d: Draft, lib: readonly LibItem[] = []): ConnRow[] {
  const own = d.own.connections ?? {}, off = new Set(d.own.off?.connections ?? []);
  const line = lineOf(eff, lib);
  const rows: ConnRow[] = eff.filter((i) => i.from !== level).map((i) => ({ name: i.name, ...line(i.name), from: i.from, on: !off.has(i.name), mine: false, added: false, grant: own[i.name] ?? i.grant, set: i.name in own }));
  for (const n of off) if (!rows.some((r) => r.name === n)) rows.push({ name: n, ...line(n), from: "identity", on: false, mine: false, added: false, grant: own[n] ?? "read", set: n in own });
  const had = new Set(eff.filter((i) => i.from === level).map((i) => i.name));
  for (const [n, g] of Object.entries(own)) if (!rows.some((r) => r.name === n)) rows.push({ name: n, ...line(n), from: level, on: true, mine: true, added: !had.has(n), grant: g, set: true });
  return rows;
}
/** Give a connection rights at this level (a new one, or a change of what a lower level gives). */
export function setGrant(d: Draft, name: string, g: Grant): void { (d.own.connections ??= {})[name] = g; unOff(d, "connections", name); }
/** Take this level's rights away: a lower level's rights count again, or the connection is gone. */
export function dropGrant(d: Draft, name: string): void {
  if (!d.own.connections) return;
  delete d.own.connections[name];
  if (!Object.keys(d.own.connections).length) delete d.own.connections;
}

/** The rules of the permissions tab: allow or deny. A deny of the base is locked for everybody else. */
export interface RuleRow { name: string; from: Source; mine: boolean; locked: boolean }
/** Deny lists add up: a block given by a lower level stays, no level above can take it away. Allow and ask: the own list wins. */
const stays = (which: "allow" | "deny", _i: Item) => which === "deny";
/**
 * The rules of one permission list. A level's own list wins over the lower ones (key by key), so once the
 * level has a list, only the base's blocks and its own rules count; a rule it was given shows its old tag.
 */
export function ruleRowsOf(level: Level, eff: readonly Item[], d: Draft, which: "allow" | "deny"): RuleRow[] {
  const own = d.own.permissions?.[which];
  const given = eff.filter((i) => i.from !== level);
  const rows: RuleRow[] = given.filter((i) => !own || stays(which, i)).map((i) => ({ name: i.name, from: i.from, mine: false, locked: stays(which, i) }));
  // the base's own blocks stay: the server refuses to take one away (a new one can go again before Save)
  const kept = (n: string) => level === "base" && which === "deny" && eff.some((i) => i.name === n && i.from === "base");
  for (const n of own ?? []) if (!rows.some((r) => r.name === n)) rows.push({ name: n, from: given.find((i) => i.name === n)?.from ?? level, mine: true, locked: kept(n) });
  return rows;
}
/** Add a rule to this level's list. The first one starts the list from the rules given below, so none goes away unseen. */
export function addRule(d: Draft, which: "allow" | "deny", rule: string, eff: readonly Item[] = []): void {
  const p = (d.own.permissions ??= {});
  const l = (p[which] ??= eff.filter((i) => !stays(which, i)).map((i) => i.name));
  if (!l.includes(rule)) l.push(rule);
}
export function removeRule(d: Draft, which: "allow" | "deny", rule: string): void {
  const p = d.own.permissions;
  if (!p?.[which]) return;
  p[which] = p[which]!.filter((r) => r !== rule);
  if (!p[which]!.length) delete p[which];
  if (!Object.keys(p).length) delete d.own.permissions;
}
/** Set one field of the file; undefined takes it out, so the lower level's value counts again. */
export function setField<K extends keyof Own>(d: Draft, k: K, v: Own[K] | undefined): void {
  if (v === undefined || v === "") delete d.own[k];
  else d.own[k] = v;
}

// ---------- the modal's tabs ----------
export const TABS = [
  ["overview", "Overview"], ["instructions", "Instructions"], ["skills", "Skills"],
  ["connections", "Connections"], ["permissions", "Permissions"], ["events", "Events"], ["proof", "Proof"], ["run", "Run"],
] as const;
export type Tab = (typeof TABS)[number][0];
/** The tabs that fit a level: the base has no state and no run settings. An identity has the Run tab too, for the provider and model its
 *  agents start on; effort, window, memory and copies are an agent's (RunTab.vue). */
export const tabsOf = (level: Level): readonly (readonly [Tab, string])[] =>
  level === "base" ? TABS.filter(([t]) => t !== "overview" && t !== "run" && t !== "events") : TABS;
/** What the base may change here (PATCH v1/panel/base/setup); its other fields change in its file only. */
export const BASE_FIELDS = ["skills", "settings", "permissions", "default", "proof"] as const;
/** The tab of a field the server refused, so the modal can show the reason there. */
export function tabOfField(field: string | undefined): Tab | null {
  if (!field) return null;
  const f = field.split(/[.[]/)[0]!;
  if (["description", "boss", "identity", "channel", "project"].includes(f)) return "overview";
  if (["text", "rules", "own"].includes(f)) return "instructions";
  if (f === "skills") return "skills";
  if (["connections", "browser", "servers"].includes(f)) return "connections";
  if (["permissions", "keys", "hooks", "settings"].includes(f)) return "permissions";
  if (["provider", "model", "effort", "context_window", "memory", "copies"].includes(f)) return "run";
  if (f === "events") return "events";
  if (f === "proof") return "proof";
  if (f === "off") return null;
  return null;
}

/** A name for a new standing agent: lowercase letters, digits and dashes, at most 40 (src/net/standing.ts NAME). */
export const NAME_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
export function nameProblem(name: string, taken: readonly string[]): string {
  if (!name) return "";
  if (!NAME_RE.test(name)) return "Use lowercase letters, digits and dashes, at most 40.";
  if (taken.includes(name)) return `An agent named ${name} exists. Choose another name.`;
  return "";
}
