// Event rules in the setup window (docs/research/events.md): what an agent wakes on. The menus (sources, kinds, filter
// fields) come from GET v1/panel/events/sources; nothing here retypes them. Pure helpers and the three calls.
import { reactive } from "vue";
import { api } from "../../ui/api";

/** One rule of the setup file's `events` list. */
export interface EventRule { source: string; kind: string; where?: Record<string, string>; prompt?: string; perHour?: number }
export interface EventSource { id: string; label: string; kinds: string[]; where: string[] }
export type RouteState = "queued" | "running" | "ran" | "failed" | "skipped" | "merged";
export interface EventRoute { agent: string; state: RouteState | string; detail: string }
export interface EventRow { id: number; source: string; kind: string; subject: string; title: string; url: string; at: number; routes: EventRoute[] }

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const str = (x: unknown) => (typeof x === "string" ? x : "");
const strs = (x: unknown) => (Array.isArray(x) ? x.filter((s): s is string => typeof s === "string") : []);

export function sourcesOf(x: unknown): EventSource[] {
  const l = isObj(x) && Array.isArray(x.sources) ? x.sources : [];
  return l.flatMap((s) => (isObj(s) && str(s.id) ? [{ id: str(s.id), label: str(s.label) || str(s.id), kinds: strs(s.kinds), where: strs(s.where) }] : []));
}
export function eventsOf(x: unknown): EventRow[] {
  const l = isObj(x) && Array.isArray(x.events) ? x.events : [];
  return l.flatMap((e) => isObj(e) && typeof e.id === "number" ? [{
    id: e.id, source: str(e.source), kind: str(e.kind), subject: str(e.subject), title: str(e.title), url: str(e.url), at: typeof e.at === "number" ? e.at : 0,
    routes: Array.isArray(e.routes) ? e.routes.flatMap((r) => (isObj(r) ? [{ agent: str(r.agent), state: str(r.state), detail: str(r.detail) }] : [])) : [],
  }] : []);
}
/** The rules of a draft's `events`, as a clean list (an older file may have none or a bad value). */
export const rulesOf = (x: unknown): EventRule[] => (Array.isArray(x) ? x.filter(isObj).map((r) => ({ ...r }) as unknown as EventRule) : []);

/** A new rule: the first source and its first kind. */
export const newRule = (sources: readonly EventSource[]): EventRule => ({ source: sources[0]?.id ?? "", kind: sources[0]?.kinds[0] ?? "" });

/** The kind menu of a source: its kinds, a `prefix.*` choice for each prefix that has more than one kind, and `*` (all). The rule's own
 *  kind is kept when no entry names it (a file written by hand). */
export function kindChoices(src: EventSource | undefined, now: string): { value: string; label: string }[] {
  const out: { value: string; label: string }[] = [{ value: "*", label: "Any event" }];
  if (src) {
    const pre = new Map<string, number>();
    for (const k of src.kinds) { const p = k.split(".")[0]!; pre.set(p, (pre.get(p) ?? 0) + 1); }
    for (const [p, n] of pre) if (n > 1) out.push({ value: `${p}.*`, label: `${p}.* (all ${p})` });
    for (const k of src.kinds) out.push({ value: k, label: k });
  }
  if (now && !out.some((o) => o.value === now)) out.push({ value: now, label: now });
  return out;
}
/** Change the source of a rule: the kind and the filters of the old source may not fit the new one, so they reset. */
export function withSource(r: EventRule, src: EventSource): EventRule {
  const out: EventRule = { ...r, source: src.id, kind: src.kinds[0] ?? "" };
  delete out.where;
  return out;
}
/** The filters of a rule as rows (field, value), in file order. */
export const filtersOf = (r: EventRule): [string, string][] => Object.entries(r.where ?? {});
/** A rule with the filter list replaced; an empty list drops `where`. */
export function withFilters(r: EventRule, f: readonly (readonly [string, string])[]): EventRule {
  const out: EventRule = { ...r };
  if (f.length) out.where = Object.fromEntries(f); else delete out.where;
  return out;
}
/** The filter fields of a source that a rule does not use yet. */
export const freeFields = (src: EventSource | undefined, r: EventRule): string[] => (src?.where ?? []).filter((w) => !(w in (r.where ?? {})));
/** A rule with one optional field set; an empty text removes it. */
export function withField<K extends "prompt" | "perHour">(r: EventRule, k: K, v: EventRule[K] | undefined | ""): EventRule {
  const out: EventRule = { ...r };
  if (v === undefined || v === "") delete out[k]; else out[k] = v as never;
  return out;
}
/** The sample event a Try sends: the rule's kind (a prefix becomes the first kind that has it) and its filters as fields. */
export function sampleOf(r: EventRule, src: EventSource | undefined): { source: string; kind: string; title: string; fields: Record<string, string> } {
  let kind = r.kind;
  if (kind.endsWith("*")) { const p = kind.slice(0, -1); kind = src?.kinds.find((k) => k.startsWith(p)) ?? (p ? `${p}x` : src?.kinds[0] ?? "event"); }
  return { source: r.source, kind, title: "Sample event from the setup window", fields: { ...(r.where ?? {}) } };
}
/** What Try says: the agents that match, or that none does. */
export interface UnreadAgent { agent: string; reason: string }
export const hitsWord = (agents: readonly string[], unread: readonly UnreadAgent[] = []): string => {
  const hit = agents.length ? `This hits: ${agents.join(", ")}` : unread.length ? "" : "This hits no agent";
  return [hit, ...unread.map((u) => `${u.agent} is not checked: ${u.reason}`)].filter(Boolean).join(". ");
};
/** The reason line of a route: its detail for a state that has one (skipped, failed, merged), else nothing. */
export const routeWhy = (r: EventRoute): string => (["skipped", "failed", "merged"].includes(r.state) ? r.detail : "");
export const ROUTE_TONE: Record<string, "ok" | "warn" | "bad" | ""> = { ran: "ok", running: "ok", queued: "", merged: "", skipped: "warn", failed: "bad" };

// ---------- the calls ----------
export const eventsStore = reactive({ sources: [] as EventSource[], loaded: false, err: "" });
export async function loadSources(): Promise<void> {
  try { eventsStore.sources = sourcesOf(await api("v1/panel/events/sources")); eventsStore.loaded = true; eventsStore.err = ""; } catch (e) { eventsStore.err = (e as Error).message; }
}
/** Which agents a sample event hits. Changes nothing. */
export async function tryRule(r: EventRule, src: EventSource | undefined): Promise<{ agents: string[]; unread: UnreadAgent[] }> {
  const res = await api<{ agents?: unknown; unread?: unknown }>("v1/panel/events/test", { method: "POST", body: sampleOf(r, src) });
  const unread = Array.isArray(res.unread) ? res.unread.flatMap((u) => (u && typeof u.agent === "string" && typeof u.reason === "string" ? [{ agent: u.agent, reason: u.reason }] : [])) : [];
  return { agents: strs(res.agents), unread };
}
/** The last events that routed to an agent. */
export async function loadAgentEvents(agent: string, limit = 20): Promise<EventRow[]> {
  return eventsOf(await api(`v1/panel/events?agent=${encodeURIComponent(agent)}&limit=${limit}`));
}

/** "Started by event 412 (plane AGENT-1141)": shown while the last event is newer than the owner's last message (null: the owner never wrote, or the thread is not read yet = not known, so nothing shows). */
export function startedBy(e: { event: number; source: string; subject: string; at: number } | null | undefined, ownerAt: number | null | undefined): string {
  if (!e || ownerAt === undefined) return "";
  if (ownerAt !== null && ownerAt >= e.at) return "";
  return `Started by event ${e.event} (${e.source}${e.subject ? " " + e.subject : ""})`;
}

/** How often the open Events tab asks for new events (ms). */
export const EVENTS_POLL_MS = 5000;

/** Run `load` every `ms` while `visible()` is true and no earlier call is still running; the returned function stops it. */
export function pollWhile(
  load: () => Promise<unknown>, ms: number, visible: () => boolean = () => true,
  timers: { set: (f: () => void, ms: number) => unknown; clear: (h: unknown) => void } = { set: (f, m) => setInterval(f, m), clear: (h) => clearInterval(h as ReturnType<typeof setInterval>) },
): () => void {
  let busy = false;
  const h = timers.set(() => {
    if (busy || !visible()) return;
    busy = true;
    void load().catch(() => {}).finally(() => { busy = false; });
  }, ms);
  return () => timers.clear(h);
}
