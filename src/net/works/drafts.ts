// Drafts: a work the owner and an agent shape together (tickets, a checklist, a table, a text, a review), shown in Sidekick
// beside the chat. docs/plans/sidekick-architecture.md 4 and 8. The kinds and their schemas are kinds.ts; the status is the
// work's one status, moved only by status.ts. work_drafts keeps the content. Nothing here names a product: the agent performs
// every action (agentnet never writes to a tracker).
import type { Context, Hono } from "hono";
import { db } from "../../core/db";
import { bearer, problem, type Env } from "../../core/http";
import { ADMIN, agentByToken, body, byName, enqueueMessage, releaseOwnerHold } from "../routes";
import { all as snapshots, flush, get as snapshot } from "../store";
import { sent } from "../feed";
import { ownerPush } from "../ownerPlugin";
import { sourcesFor } from "../sources/index";
import type { AnchorItem, Source } from "../sources/types";
import { emitWorks, nextRev } from "./events";
import { ASKS, MAX_ASK, checkContent, contentOf, isDraftKind, kindById, MAX_ACTIONS, MAX_ITEM_BYTES, MAX_ITEMS, openKinds, type Content, type DraftItem, type FieldError, type KindDef } from "./kinds";
import type { Status } from "./model";
import { addWorksDdl, addWorksMigration } from "./schema";
import { bindArtifact } from "../artifacts/bind";
import { goalOfWork, maySplit, ticketSplit, trackGoal } from "../ownerAsks";
import { Refused, created, emitWork, setStatus, sweep, workHead, type AgentLook } from "./status";
import { addAnchor, anchorWork, attachChat, createWork, ensureSchema, makeRef, patchWork, setSuggestion, workById } from "./store";
import type { WorkHead } from "./api";
import { joinTracker, trackedOfJob } from "./workJobs";
import { askTrack, keyAnchor, keyWork } from "./anchors";
import { linkWork } from "./link";
import { readWork } from "./workRead";
import { COPY_SHOWS, panelShows } from "./panelShows";

export const DRAFT_DDL = [
  `CREATE TABLE IF NOT EXISTS work_drafts (work_id INTEGER PRIMARY KEY, agent_id TEXT NOT NULL, agent TEXT NOT NULL, kind TEXT NOT NULL, meta_json TEXT NOT NULL DEFAULT '{}',
     items_json TEXT NOT NULL, actions_json TEXT NOT NULL, run_json TEXT, state TEXT NOT NULL DEFAULT 'open', rev INTEGER NOT NULL, edits INTEGER NOT NULL DEFAULT 0, ref_id TEXT, at INTEGER NOT NULL,
     body TEXT, owner_edits_json TEXT)`,
];
addWorksDdl(...DRAFT_DDL);
// the work G<n> a draft belongs to (docs/plans/work-id-spec-2026-12-06.md 2.1): set at birth from the opener's job
addWorksMigration((d) => { if (!(d.query("PRAGMA table_info(works)").all() as { name: string }[]).some((c) => c.name === "goal_id")) d.run("ALTER TABLE works ADD COLUMN goal_id INTEGER"); });

export type { DraftItem };
export interface DraftAction { id: string; label: string; primary?: boolean; /** set: the button asks the owner for words (kinds.ts ASKS) */ ask?: string }
/** The last action. `state` is derived from the work's status for the page that still reads it; it is never stored. */
export interface DraftRun { action: string; label: string; state: "running" | "done" | "failed"; note: string | null; at: number }
/** A draft as the panel reads it: the head's status plus the content. `state` (open or closed) is derived for the page of today. */
export interface DraftState {
  id: number; agent: string; kind: string; title: string; meta: Record<string, unknown>; items: DraftItem[]; body: string | null; actions: DraftAction[];
  run: DraftRun | null; status: Status; state: "open" | "closed"; rev: number; /** owner edits so far */ edits: number; at: number; parent: number | null;
  /** the :ref marker the agent writes in its reply instead of the list; a click opens the draft */ chip: string | null;
}
/** The old stream event: the page of today reads a draft again on it. B2 (one works store) removes it; the `work` event is the source. */
export interface WorkDraftEvent { type: "work-draft"; id: number; agent: string; state: "open" | "closed"; rev: number }

const bad = (errors: FieldError[], kind?: KindDef | null) => new Refused(errors.map((e) => e.message).join("; "), 400, { errors, ...(kind?.example ? { example: kind.example } : {}) });
const one = (path: string, rule: string, message: string) => bad([{ path, rule, message }]);
const rec = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
const ID = /^[\w.-]{1,40}$/;

function cleanItem(v: unknown, path: string): Record<string, unknown> {
  if (!rec(v)) throw one(path, "type", `${path}: an object`);
  if (JSON.stringify(v).length > MAX_ITEM_BYTES) throw one(path, "maxBytes", `${path}: too big (over ${MAX_ITEM_BYTES} bytes)`);
  if (v.id !== undefined && !(typeof v.id === "string" && ID.test(v.id))) throw one(`${path}.id`, "pattern", `${path}.id: 1 to 40 letters, digits, - _ .`);
  return v;
}
const nextId = (items: DraftItem[]) => { let n = items.length + 1; const have = new Set(items.map((i) => i.id)); while (have.has(`i${n}`)) n++; return `i${n}`; };

/** The agent's change: `set` upserts by id (fields merge), `remove` drops ids, `order` puts the named ids first in that order. Pure. */
export function applyDraftOp(d: { items: DraftItem[]; title: string }, op: { set?: unknown[]; remove?: unknown[]; order?: unknown[]; title?: unknown }): { items: DraftItem[]; title: string } {
  let items = d.items.map((i) => ({ ...i }));
  (op.set ?? []).forEach((raw, k) => {
    const v = cleanItem(raw, `set[${k}]`), id = (v.id as string | undefined) ?? nextId(items), at = items.findIndex((i) => i.id === id);
    if (at >= 0) items[at] = { ...items[at]!, ...v, id }; else items.push({ ...v, id });
  });
  const gone = new Set((op.remove ?? []).map(String));
  items = items.filter((i) => !gone.has(i.id));
  if (op.order?.length) {
    const pos = new Map(op.order.map((x, n) => [String(x), n]));
    items = items.map((i, n) => ({ i, k: pos.get(i.id) ?? op.order!.length + n })).sort((a, b) => a.k - b.k).map((x) => x.i);
  }
  if (items.length > MAX_ITEMS) throw one("items", "maxItems", `items: a draft holds at most ${MAX_ITEMS} items`);
  return { items, title: str(op.title, 200) ?? d.title };
}

export type OwnerPatch = { op: "set"; key: string; fields: Record<string, unknown> } | { op: "remove"; key: string } | { op: "move"; key: string; to: number };
/** One owner edit in the panel. Pure. */
export function draftPatch(items: DraftItem[], p: OwnerPatch): DraftItem[] {
  const at = items.findIndex((i) => i.id === p.key);
  if (at < 0) throw one("key", "exists", `no item ${p.key}`);
  if (p.op === "remove") return items.filter((i) => i.id !== p.key);
  if (p.op === "move") { const out = items.filter((i) => i.id !== p.key); out.splice(Math.max(0, Math.min(out.length, Math.trunc(p.to))), 0, items[at]!); return out; }
  const fields = cleanItem({ ...p.fields, id: undefined }, "fields");
  return items.map((i) => (i.id === p.key ? { ...i, ...fields, id: i.id } : i));
}

// ---------- store ----------
interface Row { work_id: number; agent_id: string; agent: string; kind: string; meta_json: string; items_json: string; actions_json: string; run_json: string | null; edits: number; ref_id: string | null; at: number; body: string | null; owner_edits_json: string | null }
const rowOf = (id: number) => { ensureSchema(); return db().query("SELECT * FROM work_drafts WHERE work_id = ?").get(id) as Row | null; };
const ENDED: Status[] = ["done", "closed"];
export const LIVE: Status[] = ["open", "waiting", "edited", "failed"];
const runOf = (r: Row, status: Status): DraftRun | null => {
  const run = r.run_json ? JSON.parse(r.run_json) as Omit<DraftRun, "state"> : null;
  const state = status === "acting" ? "running" : status === "done" ? "done" : status === "failed" ? "failed" : null;
  return run && state ? { action: run.action, label: run.label, note: run.note ?? null, at: run.at, state } : null;
};
const chipOf = (refId: string | null, title: string) => (refId ? `:ref[${refId} ${title.replace(/[[\]\s]+/g, " ").trim() || "draft"}]` : null);
/** The agent's buttons, else the kind's defaults for the content as it is now (a ticket count follows a removed ticket). */
function actionsNow(r: Row): DraftAction[] {
  const own = JSON.parse(r.actions_json) as DraftAction[];
  const all: DraftAction[] = (own.length ? own : kindById(r.kind)?.actions?.(contentOfRow(r)) ?? []).map((a) => (ASKS[a.id] ? { ...a, ask: ASKS[a.id] } : a));
  // a dry run (meta.dryRun) has no button that acts: only the ones that ask for a new revision
  return (JSON.parse(r.meta_json) as Record<string, unknown>).dryRun === true ? all.filter((a) => a.ask) : all;
}
function stateOf(r: Row, h: WorkHead): DraftState {
  return { id: r.work_id, agent: r.agent, kind: r.kind, title: h.title, meta: JSON.parse(r.meta_json), items: JSON.parse(r.items_json), body: r.body, actions: actionsNow(r),
    run: runOf(r, h.status), status: h.status, state: ENDED.includes(h.status) ? "closed" : "open", rev: h.rev, edits: r.edits, at: r.at, parent: h.parent, chip: chipOf(r.ref_id, h.title) };
}
export const draftById = (id: number): DraftState | null => { const r = rowOf(id), h = r ? workHead(id) : null; return r && h ? stateOf(r, h) : null; };
export const isDraft = (workId: number) => !!rowOf(workId);
/** Drafts that have not ended, oldest first: the page of today draws a header chip for each. */
export const openDrafts = (): DraftState[] => {
  ensureSchema();
  return (db().query("SELECT d.work_id FROM work_drafts d JOIN works w ON w.id = d.work_id WHERE w.status NOT IN ('done', 'closed') ORDER BY d.at").all() as { work_id: number }[])
    .map((r) => draftById(r.work_id)).filter((d): d is DraftState => !!d);
};
const contentOfRow = (r: Row): Content => ({ items: JSON.parse(r.items_json), meta: JSON.parse(r.meta_json), body: r.body });

/** Writes content without an event: the caller sends one (setStatus, or emitWork) so one op is one event. */
function writeContent(id: number, p: { content?: Content; title?: string; run?: Omit<DraftRun, "state"> | null; edit?: { key: string; fields: unknown } }, now = Date.now()) {
  const r = rowOf(id)!, c = p.content ?? contentOfRow(r);
  const edits = p.edit ? [...(r.owner_edits_json ? JSON.parse(r.owner_edits_json) as unknown[] : []), p.edit] : null;
  db().run("UPDATE work_drafts SET items_json = ?, meta_json = ?, body = ?, run_json = ?, edits = edits + ?, owner_edits_json = COALESCE(?, owner_edits_json), at = ? WHERE work_id = ?",
    [JSON.stringify(c.items), JSON.stringify(c.meta), c.body, p.run === undefined ? r.run_json : p.run ? JSON.stringify(p.run) : null, p.edit ? 1 : 0, edits ? JSON.stringify(edits) : null, now, id]);
  if (p.title && p.title !== workById(id)?.title) patchWork(id, { title: p.title }, now);
}
const oldEvent = (d: DraftState) => emitWorks({ type: "work-draft", id: d.id, agent: d.agent, state: d.state, rev: nextRev() });
/** One op ends here: a status move (one event) or a content event, then the old page's event. */
function finish(id: number, to: Status | null, by: "owner" | "agent", reason: string | null, changed: string[], now = Date.now()): DraftState {
  if (to) setStatus(id, to, by, reason, now, changed); else emitWork(id, changed, undefined, now);
  const d = draftById(id)!;
  if (by === "agent" && d.status === "waiting") finals.get(d.kind)?.ready?.(id);
  oldEvent(d);
  return d;
}

function actionsOf(v: unknown): DraftAction[] {
  const list = Array.isArray(v) ? v : [];
  const out = list.slice(0, MAX_ACTIONS).flatMap((a): DraftAction[] => (rec(a) && typeof a.id === "string" && ID.test(a.id) && str(a.label, 40) ? [{ id: a.id, label: str(a.label, 40)!, ...(a.primary ? { primary: true } : {}) }] : []));
  return out; // none: the kind's own buttons, read live (stateOf)
}

/** The tracked work a new draft belongs to: the one tracked work of its chat, else none. */
const parentOf = (agentId: string): number | null => {
  const ws = db().query("SELECT DISTINCT w.id FROM work_chats c JOIN works w ON w.id = c.work_id WHERE c.agent_id = ? AND w.kind = 'tracked' AND w.merged_into IS NULL").all(agentId) as { id: number }[];
  return ws.length === 1 ? ws[0]!.id : null;
};

interface AgentRef { id: string; name: string; project?: string | null }
export function openDraft(agent: AgentRef, b: Record<string, unknown>, now = Date.now()): DraftState {
  ensureSchema();
  const kind = kindById(String(b.kind ?? ""));
  if (!kind || !isDraftKind(kind.id)) throw one("kind", "enum", `kind: one of ${openKinds().join(", ")}`);
  const title = str(b.title, 200);
  const items = applyDraftOp({ items: [], title: "" }, { set: Array.isArray(b.items) ? b.items : [] }).items;
  const c = contentOf(kind, b, items);
  const errs = [...checkContent(kind, c), ...(title ? [] : [{ path: "title", rule: "required", message: "title: 1 to 200 characters" }])];
  if (JSON.stringify(c.meta).length > MAX_ITEM_BYTES) errs.push({ path: "meta", rule: "maxBytes", message: `meta: at most ${MAX_ITEM_BYTES} bytes` });
  if (errs.length) throw bad(errs, kind);   // nothing is stored on a refusal
  // One review per pull request: a second review for the same address updates the open one and adds no work. The owner's choice on a
  // finding the new review still has (same id) stays.
  const prUrl = kind.id === "review" && typeof c.meta.pr === "string" ? c.meta.pr.trim().replace(/\/$/, "") : "";
  const same = prUrl ? (db().query("SELECT d.work_id AS id FROM work_drafts d JOIN works w ON w.id = d.work_id WHERE d.kind = 'review' AND w.status NOT IN ('done', 'closed') AND rtrim(trim(json_extract(d.meta_json, '$.pr')), '/') = ? ORDER BY d.work_id LIMIT 1").get(prUrl) as { id: number } | null) : null;
  if (same) {
    const old = draftById(same.id)!;
    guard(old, "update");   // refused while the agent still acts on it: nothing is written
    const kept = new Map(old.items.map((i) => [i.id, i]));
    const merged = c.items.map((i) => { const o = kept.get(i.id); return o && typeof o.post === "boolean" && i.post === undefined ? { ...i, post: o.post } : i; });
    writeContent(same.id, { content: { ...c, items: merged }, title: title! });
    const to: Status | null = b.ready === true ? (old.status === "waiting" ? null : old.status === "failed" ? "open" : "waiting") : old.status === "open" ? null : "open";
    let out = finish(same.id, to, "agent", "updated", ["content"], now);
    if (b.ready === true && out.status === "open") out = finish(same.id, "waiting", "agent", "ready", [], now);
    return out;
  }
  let id = 0;
  db().transaction(() => {
    const w = createWork(title!, agent.project ?? null, now, { kind: kind.id, agent: agent.name, parent: parentOf(agent.id) });
    id = w.id;
    db().run("INSERT INTO work_drafts (work_id, agent_id, agent, kind, meta_json, items_json, body, actions_json, state, rev, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', 1, ?)",
      [w.id, agent.id, agent.name, kind.id, JSON.stringify(c.meta), JSON.stringify(c.items), c.body, JSON.stringify(actionsOf(b.actions)), now]);
    attachChat(w.id, agent.id, agent.name, null, now);
    const ref = makeRef({ kind: "text", source: "draft", target: { draft: String(w.id) }, label: title!, workId: w.id }, agent.name, now);
    db().run("UPDATE work_drafts SET ref_id = ? WHERE work_id = ?", [ref.id, w.id]);
  })();
  created(id, b.ready === true ? "waiting" : "open", "agent", null, now);
  bindDraft(agent.id, id, kind.id, title!, prUrl, now);
  const d = draftById(id)!;
  oldEvent(d);
  return d;
}

/** Bind a new draft to the goals of its opener's job; works.goal_id holds the first. A bind that fails never stops the open. */
function bindDraft(agentId: string, id: number, kind: string, title: string, pr: string, now: number) {
  try {
    const out = kind === "review" ? bindArtifact("review", { work: id, pr: pr || null }, { agentId }, "job", now) : bindArtifact("draft", { work: id, kind, title }, { agentId }, "job", now);
    const goal = out.goals.find((g) => g != null);
    if (goal != null) db().run("UPDATE works SET goal_id = ? WHERE id = ?", [goal, id]);
  } catch { /* no goal tables yet: the draft stays unbound */ }
}

/** work_draft track {ask: true}: the agent thinks tracking is worth it, and the owner decides (AGENT-995). Null when the key has a
 *  work already: the caller joins it, with no question. */
export function requestTrack(agent: AgentRef, b: Record<string, unknown>, now = Date.now()): { asked: boolean; label: string } | null {
  ensureSchema();
  const title = str(b.title, 200), key = str(b.key, 80);
  if (!title) throw bad([{ path: "title", rule: "required", message: "title: 1 to 200 characters" }]);
  const s = key ? keyAnchor({ id: agent.id, name: agent.name, project: agent.project ?? null, branch: null }, key, now) : { source: "agent", kind: "track", key: title, label: title };
  if (key && anchorWork(s.source, s.kind, s.key) !== null) return null;
  return { asked: !!askTrack({ ...s, agent: agent.name, title }, now), label: s.label };
}

/** work_draft track: the owner's prompt asked for the work ("build ABC-123"). A key an enabled source knows joins its work, or
 *  makes one with that key; an open "Track it?" row for the key in this chat is answered yes. With no key, a job that already
 *  tracks a work gets that work. */
export function trackWork(agent: AgentRef, b: Record<string, unknown>, now = Date.now()): { id: number; chip: string | null; status: Status; rev: number; goal: string | null } {
  ensureSchema();
  const title = str(b.title, 200), key = str(b.key, 80);
  if (!title) throw bad([{ path: "title", rule: "required", message: "title: 1 to 200 characters" }]);
  const who = { id: agent.id, name: agent.name, project: agent.project ?? null, branch: null };
  const why = "the owner's prompt asked for it";
  // a key names one work (keyWork, also ticket_split's); with no key the call names no other work: a job that already tracks one gets that work again
  const hit = key ? keyAnchor(who, key, now) : null;
  const k = hit ? keyWork(hit, title, agent.project ?? null, null, why, now) : null;
  let wid = k ? k.id : trackedOfJob(agent.id), made = !!k?.made;
  if (wid === null) { wid = createWork(title, agent.project ?? null, now).id; created(wid, "open", "agent", why, now); made = true; }
  if (attachChat(wid, agent.id, agent.name, null, now) && !made) emitWork(wid, ["meta"], undefined, now);
  if (key) for (const s of db().query("SELECT id, item, label, title FROM work_suggestions WHERE agent = ? AND key = ? AND state = 'open'").all(agent.name, hit?.key ?? key) as { id: number; item: string; label: string; title: string | null }[]) {
    setSuggestion(s.id, "yes", wid);
    emitWorks({ type: "work-suggest", id: s.id, agent: agent.name, item: s.item, label: s.label, title: s.title, state: "yes" });
  }
  // one id (work-id spec 2.1): the work binds to a goal before the tracker's job joins it, so the join links the job to that goal too
  let goal: number | null = goalOfWork(wid) || null;
  if (goal == null) try { goal = trackGoal(agent.id, title, now); db().run("UPDATE works SET goal_id = ? WHERE id = ? AND goal_id IS NULL", [goal, wid]); } catch { /* no goal tables: the work stays unbound */ }
  try { joinTracker(wid, agent.id, now); } catch { /* the work stands without the tracker's job */ }
  const ref = makeRef({ kind: "text", source: "draft", target: { draft: String(wid) }, label: workById(wid)!.title, workId: wid }, agent.name, now);
  const h = workHead(wid)!;
  return { id: wid, chip: chipOf(ref.id, h.title), status: h.status, rev: h.rev, goal: goal == null ? null : `G${goal}` };
}

/** The create action of a tickets draft that names its epic (meta.parent "G<n>"): the tickets become children of the epic through
 *  ticket_split, each with the key and url the agent set. Null for any other draft. A refusal leaves the draft acting. */
function splitDraft(d: DraftState, items: DraftItem[]): { id: string; key: string | null }[] | null {
  if (d.kind !== "tickets" || typeof d.meta.parent !== "string") return null;
  const goal = Number(d.meta.parent.slice(1));
  if (!maySplit(byName(d.agent), goal)) throw new Refused(`${d.meta.parent} is not a work you hold: root or the lead that holds it splits it`, 403);
  const out = ticketSplit(goal, items.map((i) => ({ title: i.title, description: i.description, check: i.check, key: i.key, url: i.url })), d.agent);
  if ("error" in out) throw out.status === 404 || out.status === 409 ? new Refused(out.error, out.status) : one("items", "split", out.error);
  return out.tickets.map((t, k) => ({ id: `G${t.id}`, key: str(items[k]!.key, 80) }));
}

// ---------- what the agent is told ----------
let EDIT_MS = 3000;
/** Tests shorten the burst window. */
export const _setEditWindow = (ms: number) => { EDIT_MS = ms; };
const pendingEdits = new Map<number, { n: number; keys: Set<string>; timer: ReturnType<typeof setTimeout> }>();
export const tell = (agent: string, text: string, subject: string) => { const to = byName(agent); if (to) { enqueueMessage(ADMIN, to, text, "info", null, subject); flush(); } };
const dropEdits = (id: number) => { const p = pendingEdits.get(id); if (p) { clearTimeout(p.timer); pendingEdits.delete(id); } };
/** Sends the pending edit line of one draft now (the burst timer calls it; an action calls it first). */
export function flushEdits(id: number) {
  const p = pendingEdits.get(id);
  if (!p) return;
  dropEdits(id);
  const d = draftById(id);
  if (!d || d.status === "acting") return;   // none while acting
  tell(d.agent, `[draft-edit] ${JSON.stringify({ draft: d.id, rev: d.rev, edits: p.n })}\nThe owner changed ${[...p.keys].join(", ")} in draft ${d.id} (${d.title}). Read it with work_draft {op:"get", id:${d.id}}; do not repost the list.`, `draft ${d.id}: owner edit`);
}
/** Owner edits within the burst window go to the agent as one line. */
function noteEdit(id: number, key: string) {
  const p = pendingEdits.get(id);
  if (p) { p.n++; p.keys.add(key); return; }
  pendingEdits.set(id, { n: 1, keys: new Set([key]), timer: setTimeout(() => flushEdits(id), EDIT_MS) });
}
/** What a kind adds to its drafts: `ready` runs when the agent sets one ready; `final` is the owner's answer as it stands (the header carries it), `todo` the words that tell
 *  the agent what to do with it (null: the general words). A kind registers them; this file names no kind. */
export interface KindFinal { final: (d: DraftState, action: string) => object; todo?: (d: DraftState, action: string) => string | null; ready?: (id: number) => void }
const finals = new Map<string, KindFinal>();
export const registerFinal = (kind: string, f: KindFinal) => { finals.set(kind, f); };
const header = (d: DraftState, a: DraftAction) => {
  const f = finals.get(d.kind);
  return `[draft-action] ${JSON.stringify({ draft: d.id, action: a.id, label: a.label, rev: d.rev, items: d.items.length, ...(f ? { final: f.final(d, a.id) } : {}) })}`;
};
/** The prompt a CTA sends as the owner. One header line the agent parses, then what to do. The list itself is never pasted. */
export const actionPrompt = (d: DraftState, a: DraftAction) =>
  `${header(d, a)}\n${a.label} for draft ${d.id} (${d.title}). ${finals.get(d.kind)?.todo?.(d, a.id)
    ?? `Read its final state with work_draft {op:"get", id:${d.id}}, do it, then report with work_draft {op:"result", id:${d.id}, action:"${a.id}", state:"done"|"failed", note}.`}`;

const REVISE = (id: number) => `Read the draft with work_draft {op:"get", id:${id}}, then post the new revision with work_draft {op:"update", id:${id}, ready:true, ...}. Do not report a result: the draft stays open.`;
/** The prompt of a button that asks (`ask`): the owner's words, and no result. */
export const askPrompt = (d: DraftState, a: DraftAction, words: string, then = REVISE(d.id)) =>
  `${header(d, a)}\n${a.label} for draft ${d.id} (${d.title}). The owner says:\n${words}\n${then}`;

/** The one start of an owner's action: the run (or, with `words`, an owner edit and no run), the status move, and the prompt to the
 *  owning agent. The panel's route and a kind's own routes both call it. `then` replaces what an asking prompt asks for. */
export function startAction(d: DraftState, a: DraftAction, words: string | null = null, then?: string): DraftState {
  flushEdits(d.id);   // the agent gets the edit line before the action, not after
  const now = Date.now();
  // words are an owner edit (`get` answers them) and the draft stays open; any other button starts a run
  writeContent(d.id, words ? { run: null, edit: { key: a.id, fields: { text: words } } } : { run: { action: a.id, label: a.label, note: null, at: now } });
  const n = finish(d.id, !words ? "acting" : d.status === "edited" ? null : "edited", "owner", a.label, ["content"], now);
  const text = words ? askPrompt(n, a, words, then) : actionPrompt(n, a), nonce = `draft-${d.id}-${n.rev}`;
  sent.drop(d.agent, nonce); sent.add(d.agent, text, nonce);
  ownerPush(d.agent, { nonce, text, at: now });
  releaseOwnerHold(d.agent); // an owner's button is the owner speaking
  return n;
}

// ---------- [draft-needed]: a draft posted in the chat ----------
const FENCE = /```ui[ \t]*\n([\s\S]*?)```/g;
/** Does this reply post a draft as a chat block (a `draft` block, or a `tickets` block still in draft state)? Same reading as the chat's parser. */
export function postsDraft(text: string): boolean {
  for (const m of text.matchAll(FENCE)) {
    let v: unknown; try { v = JSON.parse(m[1]!); } catch { continue; }
    for (const b of Array.isArray(v) ? v : [v]) {
      if (!rec(b)) continue;
      if (b.type === "draft") return true;
      if (b.type !== "tickets") continue;
      const given = String(b.state ?? "").toLowerCase(), ts = Array.isArray(b.tickets) ? b.tickets.filter(rec) : [];
      if (given === "draft" || (!given && !ts.some((t) => t.error) && !ts.every((t) => t.key))) return true;
    }
  }
  return false;
}
export const DRAFT_NEEDED = "[draft-needed] You posted a draft in the chat. The chat does not draw drafts. Open it with work_draft.";
/** The reader saw these new items of one chat: one line per reply that posted a draft. Each item is read once (its cursor). */
export function draftNeeded(agent: string, items: AnchorItem[]): number {
  let n = 0;
  for (const i of items) if (i.kind === "assistant" && postsDraft(i.text)) { tell(agent, DRAFT_NEEDED, "draft-needed"); n++; }
  return n;
}

// ---------- the service: gone agents and the 60 s rule ----------
/** What the store knows of an agent, for the sweep. A name no row has (despawned) is gone; one with no snapshot is left alone. */
export const liveLook: AgentLook = (name) => {
  const row = byName(name);
  if (!row) return { gone: true, turnOpen: false, idleSince: null };
  const s = snapshot(row.id) ?? snapshots().find((x) => x.name === name) ?? null;
  if (!s) return null;
  return { gone: s.life === "gone", turnOpen: !!s.turn, idleSince: !s.turn && s.state === "idle" ? s.stateSince : null };
};
export function sweepDrafts(now = Date.now(), look: AgentLook = liveLook) {
  const moved = sweep(look, now);
  for (const m of moved) { const d = draftById(m.id); if (d) oldEvent(d); }
  return moved;
}

// ---------- routes ----------
const TITLES = { 400: "Bad Request", 403: "Forbidden", 404: "Not Found", 409: "Conflict" } as const;
const fail = (c: Context, e: unknown) => (e instanceof Refused ? problem(c, e.status, TITLES[e.status], e.message, e.extra) : Promise.reject(e));
/** The agent ops each status allows (8.1), for a 409's `allowed`. */
const OPS: Record<string, Status[]> = { update: LIVE, close: LIVE, result: ["acting"], get: ["open", "waiting", "edited", "acting", "done", "failed", "closed"] };
const opsIn = (s: Status) => Object.keys(OPS).filter((k) => OPS[k]!.includes(s));
const guard = (d: DraftState, op: string) => { if (!OPS[op]!.includes(d.status)) throw new Refused(`draft ${d.id} is ${d.status}: ${op} is not allowed`, 409, { current: d.status, allowed: opsIn(d.status) }); };
const editable = (d: DraftState) => { if (!LIVE.includes(d.status)) throw new Refused(`this draft is ${d.status}`, 409, { current: d.status }); };
/** A row and no snapshot: alive as far as the store knows. A despawned agent has no row. */
const alive = (agent: string) => { const l = liveLook(agent); return !l || !l.gone; };
const agentAnswer = (d: DraftState) => ({ id: d.id, status: d.status, rev: d.rev });

/** One owner edit (an item, or the text's body): checked against the kind's schema, stored, the status moves to edited. */
export function ownerEdit(d: DraftState, content: Content, key: string, fields: unknown): DraftState {
  editable(d);
  const kind = kindById(d.kind)!, errs = checkContent(kind, content);
  if (errs.length) throw bad(errs, kind);
  writeContent(d.id, { content, edit: { key, fields } });
  const n = finish(d.id, d.status === "edited" ? null : "edited", "owner", "an edit in the panel", ["content"]);
  noteEdit(d.id, key);
  return n;
}

export function draftRoutes(api: Hono<Env>) {
  const P = "/agentnet-panel";
  const draftOr404 = (c: Context) => draftById(Number(c.req.param("id")));
  api.get(`${P}/works/drafts`, (c) => c.json({ drafts: openDrafts() }));
  api.get(`${P}/works/:id{[0-9]+}/draft`, (c) => { const d = draftOr404(c); return d ? c.json({ draft: d }) : problem(c, 404, "Not Found", "no such draft"); });
  api.patch(`${P}/works/:id{[0-9]+}/draft`, async (c) => {
    const d = draftOr404(c);
    if (!d) return problem(c, 404, "Not Found", "no such draft");
    const b = await body(c);
    if (!["set", "remove", "move"].includes(String(b.op))) return problem(c, 400, "Bad Request", "op: set, remove or move");
    const p = { op: b.op, key: String(b.key ?? ""), fields: rec(b.fields) ? b.fields : {}, to: Number(b.to) || 0 } as OwnerPatch;
    try {
      editable(d);
      return c.json({ draft: ownerEdit(d, { items: draftPatch(d.items, p), meta: d.meta, body: d.body }, p.key, p.op === "set" ? p.fields : p.op) });
    } catch (e) { return fail(c, e); }
  });
  // the text kind's body, edited by the owner
  api.put(`${P}/works/:id{[0-9]+}/draft/body`, async (c) => {
    const d = draftOr404(c);
    if (!d) return problem(c, 404, "Not Found", "no such draft");
    const b = await body(c);
    try { return c.json({ draft: ownerEdit(d, { items: d.items, meta: d.meta, body: typeof b.body === "string" ? b.body : "" }, "body", "body") }); } catch (e) { return fail(c, e); }
  });
  api.post(`${P}/works/:id{[0-9]+}/draft/action`, async (c) => {
    const d = draftOr404(c);
    if (!d) return problem(c, 404, "Not Found", "no such draft");
    const b = await body(c), a = d.actions.find((x) => x.id === b.action);
    if (!a) return problem(c, 400, "Bad Request", `action: one of ${d.actions.map((x) => x.id).join(", ")}`);
    try {
      if (d.status === "acting") throw new Refused(`${d.run?.label ?? "an action"} is still running`, 409, { current: d.status });
      editable(d);
      const words = a.ask ? str(b.text, MAX_ASK) : null;
      if (a.ask && !words) return problem(c, 400, "Bad Request", `text: ${a.ask}`);
      return c.json({ draft: startAction(d, a, words) });
    } catch (e) { return fail(c, e); }
  });
  // Discard. Ending an ended draft answers it as it is.
  api.post(`${P}/works/:id{[0-9]+}/draft/close`, (c) => {
    const d = draftOr404(c);
    if (!d) return problem(c, 404, "Not Found", "no such draft");
    if (ENDED.includes(d.status)) return c.json({ draft: d });
    try {
      const n = finish(d.id, "closed", "owner", "discarded", []);
      dropEdits(d.id);
      tell(d.agent, `[draft-closed] ${JSON.stringify({ draft: d.id, by: "owner" })}`, `draft ${d.id}: discarded`);
      return c.json({ draft: n });
    } catch (e) { return fail(c, e); }
  });
  // Undo of a Discard, or Reopen: only while the agent is alive
  api.post(`${P}/works/:id{[0-9]+}/draft/reopen`, (c) => {
    const d = draftOr404(c);
    if (!d) return problem(c, 404, "Not Found", "no such draft");
    try {
      if (!alive(d.agent)) throw new Refused(`${d.agent} is gone: the draft cannot reopen`, 409, { current: d.status });
      const n = finish(d.id, "open", "owner", "reopened", []);
      tell(d.agent, `[draft-reopened] ${JSON.stringify({ draft: d.id, rev: n.rev })}`, `draft ${d.id}: reopened`);
      return c.json({ draft: n });
    } catch (e) { return fail(c, e); }
  });

  // the agent tool work_draft: open | update | get | result | close | track
  api.post("/agentnet/works/draft", async (c) => {
    const a = agentByToken(bearer(c) ?? "");
    if (!a) return problem(c, 401, "Unauthorized", "agentnet: unknown or revoked agent token");
    const b = await body(c), who = { id: a.id, name: a.name, project: a.project };
    try {
      if (b.op === "open") {
        const d = openDraft(who, b);
        return c.json({ id: d.id, chip: d.chip, status: d.status, rev: d.rev, next: "Reply with one line and this chip. Do not paste the list." });
      }
      const ask = b.op === "track" && b.ask === true ? requestTrack(who, b) : null;
      if (ask) return c.json({ ...ask, next: ask.asked ? "The owner sees the question over the composer. Do not wait for the answer." : "This chat asked for this key before. Do not ask again." });
      if (b.op === "track") { const t = trackWork(who, b); return c.json({ ...t, shows: panelShows(t.id), next: `Reply with one line and this chip. ${COPY_SHOWS}` }); }
      if (b.op === "link") return c.json(await linkWork(who, b));
      if (!["update", "get", "result", "close"].includes(String(b.op))) throw one("op", "enum", "op: open, update, get, result, close, track or link");
      const d = draftById(Number(b.id));
      // close on a tracked work marks it done (Mark done for the agent), for an agent whose chat is attached
      if (!d && b.op === "close" && workById(Number(b.id))) {
        const id = Number(b.id);
        if (!db().query("SELECT 1 FROM work_chats WHERE work_id = ? AND agent_id = ?").get(id, a.id)) throw new Refused("your chat is not attached to this work", 403);
        const h = setStatus(id, "done", "agent", str(b.note, 300) ?? "closed by the agent");
        return c.json({ id, status: h.status, rev: h.rev, next: "Reply with one line." });
      }
      // get on a tracked work: its frames, boxes and plan, for the agent whose chat is attached
      if (!d && b.op === "get" && workById(Number(b.id))) return c.json(readWork(a, Number(b.id)));
      if (!d) throw new Refused(workById(Number(b.id)) ? `work ${Number(b.id)} is a tracked work, not a draft: add design frames or a code plan with op link {id, design: {add: [...]}, plan}` : "no such draft", 404);
      if (rowOf(d.id)!.agent_id !== a.id) throw new Refused("another agent's draft", 403);
      const op = String(b.op);
      guard(d, op);
      if (op === "get") {
        const r = rowOf(d.id)!, ownerEdits = r.owner_edits_json ? JSON.parse(r.owner_edits_json) as unknown[] : [];
        db().run("UPDATE work_drafts SET owner_edits_json = NULL WHERE work_id = ?", [d.id]);
        const now = d.status === "edited" ? finish(d.id, "open", "agent", "read the owner's edits", []) : d;
        return c.json({ head: workHead(d.id), content: { items: now.items, meta: now.meta, body: now.body }, actions: now.actions, chip: now.chip, ownerEdits });
      }
      const kind = kindById(d.kind)!;
      if (op === "update") {
        const n = applyDraftOp(d, b as Parameters<typeof applyDraftOp>[1]);
        const content: Content = { items: n.items, meta: rec(b.meta) ? { ...d.meta, ...b.meta } : d.meta, body: typeof b.body === "string" ? b.body : d.body };
        const errs = checkContent(kind, content);
        if (errs.length) throw bad(errs, kind);
        writeContent(d.id, { content, title: n.title });
        const ready = b.ready === true;
        // failed has no row to waiting: it goes open first, then waiting (two moves, two events)
        const to: Status | null = ready ? (d.status === "waiting" ? null : d.status === "failed" ? "open" : "waiting") : d.status === "open" ? null : "open";
        let out = finish(d.id, to, "agent", ready ? "ready" : null, ["content"]);
        if (ready && out.status === "open") out = finish(d.id, "waiting", "agent", "ready", []);
        return c.json(agentAnswer(out));
      }
      if (op === "result") {
        // the running action answers too: a kind's own route may start one the card does not list
        const st = b.state === "done" || b.state === "failed" ? b.state : null, run = d.run && d.run.action === b.action ? { id: d.run.action, label: d.run.label } : null;
        const act = run ?? d.actions.find((x) => x.id === b.action);
        if (!st || !act) throw bad([...(!act ? [{ path: "action", rule: "enum", message: `action: one of ${d.actions.map((x) => x.id).join(", ")}` }] : []), ...(!st ? [{ path: "state", rule: "enum", message: "state: done or failed" }] : [])]);
        const n = applyDraftOp(d, { set: Array.isArray(b.set) ? b.set : [] });
        const split = st === "done" && d.actions.find((x) => x.primary)?.id === act.id ? splitDraft(d, n.items) : null;
        writeContent(d.id, { content: { items: n.items, meta: d.meta, body: d.body }, run: { action: act.id, label: act.label, note: str(b.note, 300), at: Date.now() } });
        return c.json({ ...agentAnswer(finish(d.id, st, "agent", str(b.note, 300), ["content"])), ...(split ? { tickets: split } : {}) });
      }
      dropEdits(d.id);   // close: the agent withdraws its draft
      return c.json(agentAnswer(finish(d.id, "closed", "agent", str(b.note, 300) ?? "withdrawn", [])));
    } catch (e) { return fail(c, e); }
  });
}
