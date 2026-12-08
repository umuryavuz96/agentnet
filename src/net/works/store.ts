// Reads and writes of the core tables. Items are append-only: a correction is a new item with `replaces`.
import { db } from "../../core/db";
import { ensureSchema as storeSchema } from "../store";
import { ensureWorksSchema } from "./schema";
import { type Anchor, type Item, type ItemBy, type Ref, type Status, type Suggestion, type SuggestionState, type Work, type WorkState, type WorkView } from "./model";
import type { Source } from "../sources/types";
import { tabsFor } from "./views";

export function ensureSchema() { storeSchema(); ensureWorksSchema(); }

interface WorkRow { id: number; title: string; status: Status; project: string | null; pinned: number; created_at: number; updated_at: number; done_at: number | null; merged_into: number | null; goal_id?: number | null }
/** The old three-word state the page still reads, from the one status (works.state is no longer read). */
const STATE_OF: Record<Status, WorkState> = { open: "active", waiting: "active", edited: "active", acting: "active", failed: "active", closed: "paused", done: "done" };
const workOf = (r: WorkRow): Work => ({ id: r.id, title: r.title, state: STATE_OF[r.status] ?? "active", project: r.project, pinned: !!r.pinned, createdAt: r.created_at, updatedAt: r.updated_at, doneAt: r.done_at, mergedInto: r.merged_into, goalId: r.goal_id ?? null });
interface ItemRow { id: number; work_id: number; kind: string; text: string; data_json: string; state: string | null; ref_json: string; replaces: number | null; by: ItemBy; at: number }
const itemOf = (r: ItemRow): Item => ({ id: r.id, workId: r.work_id, kind: r.kind, text: r.text, data: JSON.parse(r.data_json), state: r.state, ref: JSON.parse(r.ref_json), replaces: r.replaces, by: r.by, at: r.at });

/** Inserts a work row with the column's default status; status.ts `created` sets its first status. `kind` and `agent`: a draft's. */
export function createWork(title: string, project: string | null, now = Date.now(), o: { kind?: string; agent?: string | null; parent?: number | null } = {}): Work {
  ensureSchema();
  const r = db().query("INSERT INTO works (title, state, project, created_at, updated_at, kind, agent, parent) VALUES (?, 'active', ?, ?, ?, ?, ?, ?) RETURNING *")
    .get(title, project, now, now, o.kind ?? "tracked", o.agent ?? null, o.parent ?? null) as WorkRow;
  return workOf(r);
}
export const workById = (id: number): Work | null => { ensureSchema(); const r = db().query("SELECT * FROM works WHERE id = ?").get(id) as WorkRow | null; return r ? workOf(r) : null; };
/** The folder a work's sources read: its own project, else the newest attached chat's agent folder (a work made from a
 *  chat has no project of its own). Tabs and the Code graph both read it, so a tab never shows without its data. */
export function workFolder(workId: number): string | null {
  const own = workById(workId)?.project;
  if (own) return own;
  const r = db().query(`SELECT a.project FROM work_chats w JOIN agents a ON a.id = w.agent_id
     WHERE w.work_id = ? AND a.project IS NOT NULL ORDER BY w.at DESC LIMIT 1`).get(workId) as { project: string } | null;
  return r?.project ?? null;
}
/** The works of the list. `kind`: only that kind (the Works page reads tracked works until the web reads heads of every kind). */
export const listWorks = (kind?: string): Work[] => { ensureSchema(); return (db().query(`SELECT * FROM works WHERE merged_into IS NULL ${kind ? "AND kind = ?" : ""} ORDER BY pinned DESC, updated_at DESC`).all(...(kind ? [kind] : [])) as WorkRow[]).map(workOf); };

export interface NewItem { kind: string; text: string; ref: Ref; by: ItemBy; data?: Record<string, unknown>; state?: string | null; replaces?: number | null; at?: number }
/** Appends one line. `ref` is required: no line without a source. Touches the work's updated time. */
export function addItem(workId: number, i: NewItem): Item {
  ensureSchema();
  if (!i.ref || typeof i.ref.kind !== "string" || typeof i.ref.source !== "string") throw new Error("an item needs a ref");
  const at = i.at ?? Date.now();
  const r = db().query("INSERT INTO work_items (work_id, kind, text, data_json, state, ref_json, replaces, by, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *")
    .get(workId, i.kind, i.text, JSON.stringify(i.data ?? {}), i.state ?? null, JSON.stringify(i.ref), i.replaces ?? null, i.by, at) as ItemRow;
  db().run("UPDATE works SET updated_at = ? WHERE id = ?", [at, workId]);
  return itemOf(r);
}
/** Every item of a work, oldest first, including replaced ones; the panel hides what a later item replaces. */
export const itemsOf = (workId: number): Item[] => { ensureSchema(); return (db().query("SELECT * FROM work_items WHERE work_id = ? ORDER BY id").all(workId) as ItemRow[]).map(itemOf); };

export function addAnchor(a: Anchor): boolean {
  ensureSchema();
  return db().run("INSERT OR IGNORE INTO work_anchors (work_id, source, kind, key, ref_json, at) VALUES (?, ?, ?, ?, ?, ?)", [a.workId, a.source, a.kind, a.key, JSON.stringify(a.ref), a.at]).changes > 0;
}
export const anchorWork = (source: string, kind: string, key: string): number | null => {
  ensureSchema(); return (db().query("SELECT work_id FROM work_anchors WHERE source = ? AND kind = ? AND key = ?").get(source, kind, key) as { work_id: number } | null)?.work_id ?? null;
};

// ---------- chats of a work ----------
export interface WorkChat { workId: number; agentId: string; agent: string; firstItem: string | null; lastItem: string | null; at: number }
/** Joins a chat to a work once; a later call moves only `last_item`. True when the chat is new to the work. */
export function attachChat(workId: number, agentId: string, agent: string, item: string | null, now = Date.now()): boolean {
  ensureSchema();
  const fresh = db().run("INSERT OR IGNORE INTO work_chats (work_id, agent_id, agent, first_item, last_item, at) VALUES (?, ?, ?, ?, ?, ?)", [workId, agentId, agent, item, item, now]).changes > 0;
  if (!fresh && item) db().run("UPDATE work_chats SET last_item = ? WHERE work_id = ? AND agent_id = ?", [item, workId, agentId]);
  return fresh;
}
export const chatsOf = (workId: number): WorkChat[] => {
  ensureSchema();
  return (db().query("SELECT * FROM work_chats WHERE work_id = ? ORDER BY at, agent").all(workId) as { work_id: number; agent_id: string; agent: string; first_item: string | null; last_item: string | null; at: number }[])
    .map((r) => ({ workId: r.work_id, agentId: r.agent_id, agent: r.agent, firstItem: r.first_item, lastItem: r.last_item, at: r.at }));
};
/** The works a chat belongs to (by agent id). */
export const worksOfChat = (agentId: string): number[] => { ensureSchema(); return (db().query("SELECT work_id FROM work_chats WHERE agent_id = ? ORDER BY work_id").all(agentId) as { work_id: number }[]).map((r) => r.work_id); };

// ---------- suggestions ----------
interface SuggestionRow { id: number; agent: string; source: string; kind: string; key: string; item: string; label: string; title: string | null; state: SuggestionState; work_id: number | null; at: number }
const suggestionOf = (r: SuggestionRow): Suggestion => ({ id: r.id, agent: r.agent, source: r.source, kind: r.kind, key: r.key, item: r.item, label: r.label, title: r.title, state: r.state, workId: r.work_id, at: r.at });
/** One row per (chat, key): null when that chat already has an answered or asked row for the key (No is the mute). */
export function addSuggestion(s: Omit<Suggestion, "id" | "state" | "workId">): Suggestion | null {
  ensureSchema();
  const r = db().query(`INSERT INTO work_suggestions (agent, source, kind, key, item, label, title, state, at) VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?)
    ON CONFLICT (agent, source, kind, key) DO UPDATE SET title = excluded.title, item = excluded.item, at = excluded.at WHERE title IS NULL AND state = 'open' RETURNING *`)
    .get(s.agent, s.source, s.kind, s.key, s.item, s.label, s.title, s.at) as SuggestionRow | null;
  return r ? suggestionOf(r) : null;
}
export const suggestionById = (id: number): Suggestion | null => { ensureSchema(); const r = db().query("SELECT * FROM work_suggestions WHERE id = ?").get(id) as SuggestionRow | null; return r ? suggestionOf(r) : null; };
export const setSuggestion = (id: number, state: SuggestionState, workId: number | null) => { ensureSchema(); db().run("UPDATE work_suggestions SET state = ?, work_id = ? WHERE id = ?", [state, workId, id]); };
/** Only what an agent asked for (it has a title): the app suggests nothing by itself. */
export const openSuggestions = (): Suggestion[] => { ensureSchema(); return (db().query("SELECT * FROM work_suggestions WHERE state = 'open' AND title IS NOT NULL ORDER BY id").all() as SuggestionRow[]).map(suggestionOf); };

// ---------- what the page gets ----------
/** Items that a later item replaces are hidden. */
export const currentItems = (workId: number): Item[] => { const all = itemsOf(workId); const gone = new Set(all.map((i) => i.replaces).filter((x): x is number => x !== null)); return all.filter((i) => !gone.has(i.id)); };
/** The keys that tie a work to its sources (a ticket key, a link). */
export const anchorKeys = (workId: number): string[] => { ensureSchema(); return (db().query("SELECT key FROM work_anchors WHERE work_id = ?").all(workId) as { key: string }[]).map((r) => r.key); };
const firstAnchor = (workId: number) => db().query("SELECT key FROM work_anchors WHERE work_id = ? ORDER BY at LIMIT 1").get(workId) as { key: string } | null;
/** A work as the page shows it: chip figures, chats and the tabs its enabled sources give. `percent` stays null in job 1. */
export function workView(w: Work, sources: Source[]): WorkView {
  return { id: w.id, goalId: w.goalId, title: w.title, state: w.state, project: w.project, pinned: w.pinned, updatedAt: w.updatedAt, doneAt: w.doneAt,
    chip: workChip(w, sources), chats: chatsOf(w.id).map((c) => ({ agent: c.agent })), tabs: tabsFor(sources, w.id) };
}
/** The chip alone: a head needs no tabs, and the tab counts are most of a view's statements (G669). */
export function workChip(w: Work, sources: Source[]): WorkView["chip"] {
  ensureSchema();
  const open = new Map(sources.flatMap((s) => s.kinds.map((k) => [k.id, new Set(k.open ?? [])] as const)));
  const questions = currentItems(w.id).filter((i) => i.state !== null && open.get(i.kind)?.has(i.state)).length;
  return { label: firstAnchor(w.id)?.key ?? w.title, questions, percent: null };
}

// ---------- where reading stopped in each chat ----------
export interface Cursor { item: string | null; at: number }
export const getCursor = (agentId: string, what: string): Cursor | null => {
  ensureSchema(); const r = db().query("SELECT item_id, at FROM work_cursors WHERE agent_id = ? AND what = ?").get(agentId, what) as { item_id: string | null; at: number } | null;
  return r ? { item: r.item_id, at: r.at } : null;
};
export const setCursor = (agentId: string, what: string, c: Cursor) => { ensureSchema(); db().run("INSERT OR REPLACE INTO work_cursors (agent_id, what, item_id, at) VALUES (?, ?, ?, ?)", [agentId, what, c.item, c.at]); };

/** Title and pin. A status move goes through status.ts setStatus. */
export function patchWork(id: number, p: { title?: string; pinned?: boolean }, now = Date.now()): Work | null {
  ensureSchema();
  const w = workById(id);
  if (!w) return null;
  db().run("UPDATE works SET title = ?, pinned = ?, updated_at = ? WHERE id = ?", [p.title ?? w.title, (p.pinned ?? w.pinned) ? 1 : 0, now, id]);
  return workById(id);
}
/** Moves every line, chat and key of `from` into `into`; `from` stays as a record with merged_into set. */
export function mergeWork(from: number, into: number, now = Date.now()): boolean {
  ensureSchema();
  if (from === into || !workById(from) || !workById(into)) return false;
  db().transaction(() => {
    db().run("UPDATE work_items SET work_id = ? WHERE work_id = ?", [into, from]);
    db().run("INSERT OR IGNORE INTO work_chats (work_id, agent_id, agent, first_item, last_item, at) SELECT ?, agent_id, agent, first_item, last_item, at FROM work_chats WHERE work_id = ?", [into, from]);
    db().run("DELETE FROM work_chats WHERE work_id = ?", [from]);
    db().run("UPDATE work_anchors SET work_id = ? WHERE work_id = ?", [into, from]);
    db().run("UPDATE works SET merged_into = ?, updated_at = ? WHERE id = ?", [into, now, from]);
    db().run("UPDATE works SET updated_at = ? WHERE id = ?", [now, into]);
  })();
  return true;
}
/** Moves the named lines into a new work. */
export function splitWork(from: number, items: number[], now = Date.now()): Work | null {
  ensureSchema();
  const w = workById(from);
  if (!w || !items.length) return null;
  const n = createWork(`${w.title} (split)`, w.project, now);
  db().run(`UPDATE work_items SET work_id = ? WHERE work_id = ? AND id IN (${items.map(() => "?").join(",")})`, [n.id, from, ...items]);
  return n;
}

// ---------- references ----------
export interface StoredRef extends Ref { id: string; workId: number | null; cropPath: string | null; by: string; at: number }
interface RefRow { id: string; work_id: number | null; kind: string; source: string; target_json: string; selector_json: string | null; version_id: string | null; label: string; crop_path: string | null; by: string; at: number }
const refOf = (r: RefRow): StoredRef => ({ id: r.id, workId: r.work_id, kind: r.kind, source: r.source, target: JSON.parse(r.target_json), ...(r.selector_json ? { selector: JSON.parse(r.selector_json) } : {}),
  ...(r.version_id ? { version: { id: r.version_id, at: r.at } } : {}), label: r.label, cropPath: r.crop_path, by: r.by, at: r.at });
const ALNUM = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
const newRefId = () => [...crypto.getRandomValues(new Uint8Array(12))].map((b) => ALNUM[b % ALNUM.length]).join("");
export function makeRef(r: Ref & { workId?: number | null; cropPath?: string | null }, by: string, now = Date.now()): StoredRef {
  ensureSchema();
  const row = db().query("INSERT INTO refs (id, work_id, kind, source, target_json, selector_json, version_id, label, crop_path, by, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *")
    .get(newRefId(), r.workId ?? null, r.kind, r.source, JSON.stringify(r.target), r.selector ? JSON.stringify(r.selector) : null, r.version?.id ?? null, r.label, r.cropPath ?? null, by, r.version?.at ?? now) as RefRow;
  return refOf(row);
}
export const refById = (id: string): StoredRef | null => { ensureSchema(); const r = db().query("SELECT * FROM refs WHERE id = ?").get(id) as RefRow | null; return r ? refOf(r) : null; };
export const grantRef = (refId: string, agentId: string, now = Date.now()) => { ensureSchema(); db().run("INSERT OR IGNORE INTO ref_grants (ref_id, agent_id, at) VALUES (?, ?, ?)", [refId, agentId, now]); };
/** An agent may read a reference the owner sent it, or one of a work its chat belongs to. */
export const mayReadRef = (r: StoredRef, agentId: string): boolean => {
  ensureSchema();
  if (db().query("SELECT 1 FROM ref_grants WHERE ref_id = ? AND agent_id = ?").get(r.id, agentId)) return true;
  return r.workId !== null && !!db().query("SELECT 1 FROM work_chats WHERE work_id = ? AND agent_id = ?").get(r.workId, agentId);
};
