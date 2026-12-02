// Draft mode: a temporary work that holds one thing the owner and an agent shape together (a ticket list, a checklist, a
// table, a text), shown beside the chat with the chat's own renderer for that block kind. The agent opens it with one call
// and changes it in place by item id; the owner edits items in the panel; a CTA sends the agent one structured prompt and the
// agent reports the result. A draft is never a project work: it is not under Current and never gets a "Track as a work?" row.
// Nothing here names a product: the agent performs every action (agentnet never writes to a tracker).
import type { Context, Hono } from "hono";
import { db } from "../../core/db";
import { bearer, problem, type Env } from "../../core/http";
import { ADMIN, agentByToken, body, byName, enqueueMessage } from "../routes";
import { flush } from "../store";
import { sent } from "../feed";
import { ownerPush } from "../ownerPlugin";
import { emitWorks, nextRev } from "./events";
import { addWorksDdl } from "./schema";
import { attachChat, createWork, ensureSchema, makeRef, patchWork, workById } from "./store";

export const DRAFT_DDL = [
  `CREATE TABLE IF NOT EXISTS work_drafts (work_id INTEGER PRIMARY KEY, agent_id TEXT NOT NULL, agent TEXT NOT NULL, kind TEXT NOT NULL, meta_json TEXT NOT NULL DEFAULT '{}',
     items_json TEXT NOT NULL, actions_json TEXT NOT NULL, run_json TEXT, state TEXT NOT NULL DEFAULT 'open', rev INTEGER NOT NULL, edits INTEGER NOT NULL DEFAULT 0, ref_id TEXT, at INTEGER NOT NULL)`,
];
addWorksDdl(...DRAFT_DDL);

/** The chat block kinds a draft can hold, and the field of that block that carries the list. One entry per kind. */
export const DRAFT_KINDS: Record<string, { list: string }> = { tickets: { list: "tickets" }, checklist: { list: "items" }, table: { list: "rows" }, draft: { list: "parts" } };
const MAX_ITEMS = 60, MAX_ITEM_BYTES = 4096, MAX_ACTIONS = 4;

export type DraftItem = { id: string } & Record<string, unknown>;
export interface DraftAction { id: string; label: string; primary?: boolean }
export interface DraftRun { action: string; label: string; state: "running" | "done" | "failed"; note: string | null; at: number }
export interface DraftState {
  id: number; agent: string; kind: string; title: string; meta: Record<string, unknown>; items: DraftItem[]; actions: DraftAction[];
  run: DraftRun | null; state: "open" | "closed"; rev: number; /** owner edits so far */ edits: number; at: number;
  /** the :ref marker the agent writes in its reply instead of the list; a click opens the draft */ chip: string | null;
}
/** The stream event for a draft that opened, changed or closed: the panel reads the draft again when `rev` moved. */
export interface WorkDraftEvent { type: "work-draft"; id: number; agent: string; state: "open" | "closed"; rev: number }

class Refused extends Error {}
const rec = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
const ID = /^[\w.-]{1,40}$/;

function cleanItem(v: unknown): Record<string, unknown> {
  if (!rec(v)) throw new Refused("an item is an object");
  if (JSON.stringify(v).length > MAX_ITEM_BYTES) throw new Refused(`an item is too big (over ${MAX_ITEM_BYTES} bytes)`);
  if (v.id !== undefined && !(typeof v.id === "string" && ID.test(v.id))) throw new Refused("item id: 1 to 40 letters, digits, - _ .");
  return v;
}
const nextId = (items: DraftItem[]) => { let n = items.length + 1; const have = new Set(items.map((i) => i.id)); while (have.has(`i${n}`)) n++; return `i${n}`; };

/** The agent's change: `set` upserts by id (fields merge), `remove` drops ids, `order` puts the named ids first in that order. Pure. */
export function applyDraftOp(d: { items: DraftItem[]; title: string }, op: { set?: unknown[]; remove?: unknown[]; order?: unknown[]; title?: unknown }): { items: DraftItem[]; title: string } {
  let items = d.items.map((i) => ({ ...i }));
  for (const raw of op.set ?? []) {
    const v = cleanItem(raw), id = (v.id as string | undefined) ?? nextId(items), at = items.findIndex((i) => i.id === id);
    if (at >= 0) items[at] = { ...items[at]!, ...v, id }; else items.push({ ...v, id });
  }
  const gone = new Set((op.remove ?? []).map(String));
  items = items.filter((i) => !gone.has(i.id));
  if (op.order?.length) {
    const pos = new Map(op.order.map((x, n) => [String(x), n]));
    items = items.map((i, n) => ({ i, k: pos.get(i.id) ?? op.order!.length + n })).sort((a, b) => a.k - b.k).map((x) => x.i);
  }
  if (items.length > MAX_ITEMS) throw new Refused(`a draft holds at most ${MAX_ITEMS} items`);
  return { items, title: str(op.title, 200) ?? d.title };
}

export type OwnerPatch = { op: "set"; key: string; fields: Record<string, unknown> } | { op: "remove"; key: string } | { op: "move"; key: string; to: number };
/** One owner edit in the panel. Pure. */
export function draftPatch(items: DraftItem[], p: OwnerPatch): DraftItem[] {
  const at = items.findIndex((i) => i.id === p.key);
  if (at < 0) throw new Refused(`no item ${p.key}`);
  if (p.op === "remove") return items.filter((i) => i.id !== p.key);
  if (p.op === "move") { const out = items.filter((i) => i.id !== p.key); out.splice(Math.max(0, Math.min(out.length, Math.trunc(p.to))), 0, items[at]!); return out; }
  const fields = cleanItem({ ...p.fields, id: undefined });
  return items.map((i) => (i.id === p.key ? { ...i, ...fields, id: i.id } : i));
}

// ---------- store ----------
interface Row { work_id: number; agent_id: string; agent: string; kind: string; meta_json: string; items_json: string; actions_json: string; run_json: string | null; state: "open" | "closed"; rev: number; edits: number; ref_id: string | null; at: number }
const rowOf = (id: number) => { ensureSchema(); return db().query("SELECT * FROM work_drafts WHERE work_id = ?").get(id) as Row | null; };
const stateOf = (r: Row): DraftState => ({ id: r.work_id, agent: r.agent, kind: r.kind, title: workById(r.work_id)?.title ?? "", meta: JSON.parse(r.meta_json), items: JSON.parse(r.items_json),
  actions: JSON.parse(r.actions_json), run: r.run_json ? JSON.parse(r.run_json) : null, state: r.state, rev: r.rev, edits: r.edits, at: r.at,
  chip: r.ref_id ? `:ref[${r.ref_id} ${(workById(r.work_id)?.title ?? "draft").replace(/[[\]\s]+/g, " ").trim()}]` : null });
export const draftById = (id: number): DraftState | null => { const r = rowOf(id); return r ? stateOf(r) : null; };
export const isDraft = (workId: number) => !!rowOf(workId);
/** Every draft's work id: the project lists leave them out. */
export const draftIds = (): Set<number> => { ensureSchema(); return new Set((db().query("SELECT work_id FROM work_drafts").all() as { work_id: number }[]).map((r) => r.work_id)); };
export const openDrafts = (): DraftState[] => { ensureSchema(); return (db().query("SELECT * FROM work_drafts WHERE state = 'open' ORDER BY at").all() as Row[]).map(stateOf); };

function save(id: number, p: { items?: DraftItem[]; title?: string; meta?: Record<string, unknown>; run?: DraftRun | null; state?: "open" | "closed"; edit?: boolean }, now = Date.now()): DraftState {
  const r = rowOf(id)!;
  db().run("UPDATE work_drafts SET items_json = ?, meta_json = ?, run_json = ?, state = ?, rev = rev + 1, edits = edits + ?, at = ? WHERE work_id = ?",
    [JSON.stringify(p.items ?? JSON.parse(r.items_json)), JSON.stringify(p.meta ?? JSON.parse(r.meta_json)), p.run === undefined ? r.run_json : p.run ? JSON.stringify(p.run) : null,
      p.state ?? r.state, p.edit ? 1 : 0, now, id]);
  const w = workById(id)!;
  if (p.title && p.title !== w.title) patchWork(id, { title: p.title }, now);
  if (p.state === "closed") patchWork(id, { state: "done" }, now);
  const d = draftById(id)!;
  emitWorks({ type: "work-draft", id, agent: d.agent, state: d.state, rev: nextRev() });
  return d;
}

function actionsOf(v: unknown): DraftAction[] {
  const list = Array.isArray(v) ? v : [];
  const out = list.slice(0, MAX_ACTIONS).flatMap((a): DraftAction[] => (rec(a) && typeof a.id === "string" && ID.test(a.id) && str(a.label, 40) ? [{ id: a.id, label: str(a.label, 40)!, ...(a.primary ? { primary: true } : {}) }] : []));
  return out.length ? out : [{ id: "done", label: "Looks good", primary: true }];
}

export function openDraft(agent: { id: string; name: string; project?: string | null }, b: Record<string, unknown>, now = Date.now()): DraftState {
  const kind = String(b.kind ?? "");
  if (!DRAFT_KINDS[kind]) throw new Refused(`kind: one of ${Object.keys(DRAFT_KINDS).join(", ")}`);
  const title = str(b.title, 200);
  if (!title) throw new Refused("title: 1 to 200 characters");
  const { items } = applyDraftOp({ items: [], title }, { set: Array.isArray(b.items) ? b.items : [] });
  const meta = rec(b.meta) ? b.meta : {};
  if (JSON.stringify(meta).length > MAX_ITEM_BYTES) throw new Refused("meta is too big");
  const w = createWork(title, agent.project ?? null, now);
  db().run("INSERT INTO work_drafts (work_id, agent_id, agent, kind, meta_json, items_json, actions_json, state, rev, at) VALUES (?, ?, ?, ?, ?, ?, ?, 'open', 1, ?)",
    [w.id, agent.id, agent.name, kind, JSON.stringify(meta), JSON.stringify(items), JSON.stringify(actionsOf(b.actions)), now]);
  attachChat(w.id, agent.id, agent.name, null, now);
  const ref = makeRef({ kind: "text", source: "draft", target: { draft: String(w.id) }, label: title, workId: w.id }, agent.name, now);
  db().run("UPDATE work_drafts SET ref_id = ? WHERE work_id = ?", [ref.id, w.id]);
  const d = draftById(w.id)!;
  emitWorks({ type: "work-draft", id: d.id, agent: d.agent, state: "open", rev: nextRev() });
  return d;
}

/** The line the agent gets when the owner changed the draft by hand: short, the changed item and fields only. */
const editNote = (d: DraftState, p: OwnerPatch) => `[draft-edit] The owner changed draft ${d.id} (${d.title}): ${p.op === "set" ? `${p.key} ${JSON.stringify(p.fields)}` : p.op === "remove" ? `removed ${p.key}` : `moved ${p.key} to place ${p.to + 1}`}. Its current state is what work_draft get returns; do not repost the list.`;
/** The prompt a CTA sends as the owner. One header line the agent parses, then what to do. The list itself is never pasted. */
export const actionPrompt = (d: DraftState, a: DraftAction) =>
  `[draft-action] ${JSON.stringify({ draft: d.id, action: a.id, label: a.label, rev: d.rev, items: d.items.length })}\n${a.label} for draft ${d.id} (${d.title}). Read its final state with work_draft {op:"get", id:${d.id}}, do it, then report with work_draft {op:"result", id:${d.id}, action:"${a.id}", state:"done"|"failed", note}.`;

// ---------- routes ----------
const off = (c: Context) => problem(c, 404, "Not Found", "Sidekick is off (AGENTNET_WORKS is not 1)");
const fail = (c: Context, e: unknown) => (e instanceof Refused ? problem(c, 400, "Bad Request", e.message) : Promise.reject(e));

export function draftRoutes(api: Hono<Env>, on: () => boolean) {
  const P = "/agentnet-panel";
  api.use("/agentnet/works/draft", async (c, next) => (on() ? next() : off(c)));

  api.get(`${P}/works/drafts`, (c) => c.json({ drafts: openDrafts() }));
  api.get(`${P}/works/:id{[0-9]+}/draft`, (c) => { const d = draftById(Number(c.req.param("id"))); return d ? c.json({ draft: d }) : problem(c, 404, "Not Found", "no such draft"); });
  api.patch(`${P}/works/:id{[0-9]+}/draft`, async (c) => {
    const d = draftById(Number(c.req.param("id")));
    if (!d) return problem(c, 404, "Not Found", "no such draft");
    if (d.state !== "open") return problem(c, 409, "Conflict", "this draft is closed");
    const b = await body(c);
    const p = { op: b.op, key: String(b.key ?? ""), fields: rec(b.fields) ? b.fields : {}, to: Number(b.to) || 0 } as OwnerPatch;
    if (!["set", "remove", "move"].includes(String(b.op))) return problem(c, 400, "Bad Request", "op: set, remove or move");
    try {
      const n = save(d.id, { items: draftPatch(d.items, p), edit: true });
      const to = byName(d.agent);
      if (to) { enqueueMessage(ADMIN, to, editNote(n, p), "info", null, `draft ${d.id}: owner edit`); flush(); }
      return c.json({ draft: n });
    } catch (e) { return fail(c, e); }
  });
  api.post(`${P}/works/:id{[0-9]+}/draft/action`, async (c) => {
    const d = draftById(Number(c.req.param("id")));
    if (!d) return problem(c, 404, "Not Found", "no such draft");
    if (d.state !== "open") return problem(c, 409, "Conflict", "this draft is closed");
    const want = (await body(c)).action, a = d.actions.find((x) => x.id === want);
    if (!a) return problem(c, 400, "Bad Request", `action: one of ${d.actions.map((x) => x.id).join(", ")}`);
    if (d.run?.state === "running") return problem(c, 409, "Conflict", `${d.run.label} is still running`);
    const text = actionPrompt(d, a), nonce = `draft-${d.id}-${d.rev}`;
    sent.drop(d.agent, nonce); sent.add(d.agent, text, nonce);
    ownerPush(d.agent, { nonce, text, at: Date.now() });
    return c.json({ draft: save(d.id, { run: { action: a.id, label: a.label, state: "running", note: null, at: Date.now() } }) });
  });
  api.post(`${P}/works/:id{[0-9]+}/draft/close`, (c) => {
    const d = draftById(Number(c.req.param("id")));
    return d ? c.json({ draft: d.state === "closed" ? d : save(d.id, { state: "closed" }) }) : problem(c, 404, "Not Found", "no such draft");
  });

  // the agent tool work_draft: open | update | get | result
  api.post("/agentnet/works/draft", async (c) => {
    const a = agentByToken(bearer(c) ?? "");
    if (!a) return problem(c, 401, "Unauthorized", "agentnet: unknown or revoked agent token");
    const b = await body(c);
    try {
      if (b.op === "open") return c.json({ draft: openDraft({ id: a.id, name: a.name, project: a.project }, b) });
      const d = draftById(Number(b.id));
      if (!d) return problem(c, 404, "Not Found", "no such draft");
      if (rowOf(d.id)!.agent_id !== a.id) return problem(c, 403, "Forbidden", "another agent's draft");
      if (b.op === "get") return c.json({ draft: d });
      if (d.state !== "open") return problem(c, 409, "Conflict", "this draft is closed; open a new one");
      if (b.op === "update") {
        const n = applyDraftOp(d, b as Parameters<typeof applyDraftOp>[1]);
        return c.json({ draft: save(d.id, { ...n, meta: rec(b.meta) ? { ...d.meta, ...b.meta } : undefined }) });
      }
      if (b.op === "result") {
        const st = b.state === "done" || b.state === "failed" ? b.state : null;
        const act = d.actions.find((x) => x.id === b.action);
        if (!st || !act) return problem(c, 400, "Bad Request", "result: {action (one of the draft's), state: done | failed, note?}");
        const n = applyDraftOp(d, { set: Array.isArray(b.set) ? b.set : [] });
        return c.json({ draft: save(d.id, { items: n.items, run: { action: act.id, label: act.label, state: st, note: str(b.note, 300), at: Date.now() }, ...(st === "done" ? { state: "closed" as const } : {}) }) });
      }
      return problem(c, 400, "Bad Request", "op: open, update, get or result");
    } catch (e) { return fail(c, e); }
  });
}
