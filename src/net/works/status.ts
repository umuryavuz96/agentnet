// The one writer of works.status (docs/plans/sidekick-architecture.md 4.2 and 5). Every move goes through setStatus, which
// checks the transition table, bumps the work's rev and emits one `work` event with the head every reader shows. The
// migration that fills status from the old columns lives here too, so no other file writes the column.
import type { Database } from "bun:sqlite";
import { db } from "../../core/db";
import { sourcesFor } from "../sources/index";
import type { Source } from "../sources/types";
import type { WorkHead } from "./api";
import { emitWorks } from "./events";
import { addWorksMigration } from "./schema";
import { kindById } from "./kinds";
import type { By, Status } from "./model";
import { chatsOf, ensureSchema, workById, workFolder, workView } from "./store";
import { tabsFor } from "./views";

export type { By, Status };
export interface Transition { from: Status | null; to: Status; by: By; kinds?: string[]; why: string }
const TRACKED = ["tracked"];
const DRAFT = ["tickets", "checklist", "table", "text", "review"];
const rows = (from: (Status | null)[], to: Status, by: By, why: string, kinds = DRAFT): Transition[] => from.map((f) => ({ from: f, to, by, kinds, why }));

/** Section 4.2. A move that has no row here is refused with 409 and the moves that would pass. */
export const TRANSITIONS: Transition[] = [
  ...rows([null], "open", "agent", "work_draft open"),
  ...rows([null], "waiting", "agent", "work_draft open with ready"),
  ...rows([null], "open", "owner", "Yes on a suggestion", TRACKED),
  ...rows([null], "open", "agent", "work_draft track: the owner's prompt asked for the work", TRACKED),
  ...rows(["open", "edited"], "waiting", "agent", "update with ready"),
  ...rows(["waiting"], "open", "agent", "update without ready"),
  ...rows(["open", "waiting", "failed"], "edited", "owner", "an edit in the panel"),
  ...rows(["edited"], "open", "agent", "get or update"),
  ...rows(["failed"], "open", "agent", "update"),
  ...rows(["open", "waiting", "edited", "failed"], "acting", "owner", "an action button, or Retry"),
  ...rows(["acting"], "done", "agent", "result done"),
  ...rows(["open", "waiting", "edited", "failed"], "done", "service", "a review was posted after its hold", ["review"]),
  ...rows(["acting"], "failed", "agent", "result failed"),
  ...rows(["acting"], "failed", "service", "the agent is gone, or no result 60 s after its turn ended"),
  ...rows(["open", "waiting", "edited", "failed"], "closed", "owner", "Discard"),
  ...rows(["open", "waiting", "edited", "failed"], "closed", "agent", "work_draft close"),
  ...rows(["open", "waiting", "edited"], "closed", "service", "the agent is gone"),
  ...rows(["closed"], "open", "owner", "Undo or Reopen while the agent is alive"),
  ...rows(["open"], "closed", "owner", "Pause", TRACKED),
  ...rows(["open", "closed"], "done", "owner", "Mark done", TRACKED),
  ...rows(["open", "closed"], "done", "agent", "work_draft close by an agent whose chat is attached", TRACKED),
  ...rows(["done", "closed"], "open", "owner", "Reopen", TRACKED),
];

/** A refused move: the route answers 409 with `allowed`. */
export class Refused extends Error {
  constructor(message: string, readonly status: 400 | 403 | 404 | 409 = 409, readonly extra: Record<string, unknown> = {}) { super(message); }
}
export const allowedFrom = (from: Status | null, by: By, kind: string): Status[] =>
  [...new Set(TRANSITIONS.filter((t) => t.from === from && t.by === by && (!t.kinds || t.kinds.includes(kind))).map((t) => t.to))];
export const mayMove = (from: Status | null, to: Status, by: By, kind: string) => allowedFrom(from, by, kind).includes(to);

interface HeadRow { id: number; kind: string; title: string; agent: string | null; status: Status; status_by: By | null; status_reason: string | null; status_at: number | null; rev: number; parent: number | null; updated_at: number }
const headRow = (id: number) => { ensureSchema(); return db().query("SELECT id, kind, title, agent, status, status_by, status_reason, status_at, rev, parent, updated_at FROM works WHERE id = ?").get(id) as HeadRow | null; };

/** The one shape every reader gets: chat chip, header chip, panel, Works page, map and the agent. */
export function workHead(id: number, sources?: Source[]): WorkHead | null {
  const r = headRow(id), w = workById(id);
  if (!r || !w) return null;
  const chip = workView(w, sources ?? sourcesFor(workFolder(id))).chip;
  const run = (db().query("SELECT run_json FROM work_drafts WHERE work_id = ?").get(id) as { run_json: string | null } | null)?.run_json;
  const rn = run ? JSON.parse(run) as { action: string; label: string; note?: string | null } : null;
  const metaJson = (db().query("SELECT meta_json FROM work_drafts WHERE work_id = ?").get(id) as { meta_json: string | null } | null)?.meta_json;
  const meta = metaJson ? JSON.parse(metaJson) as Record<string, unknown> : {};
  const anchor = (db().query("SELECT source FROM work_anchors WHERE work_id = ? ORDER BY rowid LIMIT 1").get(id) as { source: string } | null)?.source ?? null;
  const hint = { tool: typeof meta.tool === "string" ? meta.tool : null, link: Object.values(meta).find((v): v is string => typeof v === "string" && /^https?:\/\//.test(v)) ?? null, anchor };
  return { id, kind: r.kind, title: r.title, agent: r.agent, chats: chatsOf(id).map((c) => ({ agent: c.agent })), status: r.status, statusBy: r.status_by,
    statusReason: r.status_reason, statusAt: r.status_at ?? r.updated_at, rev: r.rev, parent: r.parent,
    needsOwner: r.status === "waiting" || r.status === "failed" || (r.kind === "tracked" && r.status === "open" && chip.questions > 0),
    chip, run: rn ? { action: rn.action, label: rn.label, note: rn.note ?? null } : null, hint };
}

/** A write that is not a status move (content, items, pictures, graph, chats): rev rises, one `work` event goes out. */
export function emitWork(id: number, changed: string[], sources?: Source[], now = Date.now()) {
  ensureSchema();
  if (db().run("UPDATE works SET rev = rev + 1, updated_at = ? WHERE id = ?", [now, id]).changes === 0) return;
  send(id, changed, sources);
}
function send(id: number, changed: string[], sources?: Source[]) {
  const head = workHead(id, sources);
  // a tracked work's tabs carry counts (the Code tab's differences): they ride the event, as the chip does
  if (head) emitWorks({ type: "work", id, rev: head.rev, changed, chip: head.chip, head, ...(head.kind === "tracked" ? { tabs: tabsFor(sources ?? sourcesFor(workFolder(id)), id) } : {}) });
}

/** The status of a work that was just inserted (its row holds the column default): checks the (new) row of the table. */
export function created(id: number, to: Status, by: By, reason: string | null = null, now = Date.now()) {
  const r = headRow(id);
  if (!r) throw new Refused("no such work", 404);
  if (!mayMove(null, to, by, r.kind)) throw new Refused(`a new ${r.kind} work cannot start as ${to} by the ${by}`, 409, { allowed: allowedFrom(null, by, r.kind) });
  db().run("UPDATE works SET status = ?, status_by = ?, status_reason = ?, status_at = ?, done_at = NULL, updated_at = ? WHERE id = ?", [to, by, reason, now, now, id]);
  send(id, ["created"]);
}

/** The only function that moves works.status. Throws Refused (409) when TRANSITIONS has no row for the move. */
export function setStatus(id: number, to: Status, by: By, reason: string | null = null, now = Date.now(), alsoChanged: string[] = []): WorkHead {
  const r = headRow(id);
  if (!r) throw new Refused("no such work", 404);
  if (!kindById(r.kind)?.states.includes(to) || !mayMove(r.status, to, by, r.kind)) {
    const allowed = allowedFrom(r.status, by, r.kind);
    throw new Refused(`${r.kind} work ${id} is ${r.status}: the ${by} may move it to ${allowed.join(", ") || "nothing"}`, 409, { current: r.status, allowed });
  }
  db().run("UPDATE works SET status = ?, status_by = ?, status_reason = ?, status_at = ?, rev = rev + 1, updated_at = ?, done_at = ? WHERE id = ?",
    [to, by, reason, now, now, to === "done" ? now : null, id]);
  send(id, ["status", ...alsoChanged]);
  return workHead(id)!;
}

// ---------- the 60 s rule and gone agents ----------
export const NO_RESULT_MS = 60_000;
/** What the sweep needs to know of an agent: gone, a turn open, since when it is idle. null: unknown, leave its works alone. */
export type AgentLook = (agent: string) => { gone: boolean; turnOpen: boolean; idleSince: number | null } | null;
/** `acting` with no result 60 s after the agent's turn ended becomes failed; a gone agent's live drafts end. */
export function sweep(look: AgentLook, now = Date.now()): { id: number; to: Status }[] {
  ensureSchema();
  const live = db().query("SELECT id, agent, status, status_at FROM works WHERE agent IS NOT NULL AND status IN ('open', 'waiting', 'edited', 'acting')").all() as { id: number; agent: string; status: Status; status_at: number }[];
  const moved: { id: number; to: Status }[] = [];
  for (const w of live) {
    const a = look(w.agent);
    if (!a) continue;
    let to: Status | null = null, why = "";
    if (a.gone) { to = w.status === "acting" ? "failed" : "closed"; why = "the agent is gone"; }
    else if (w.status === "acting" && !a.turnOpen && a.idleSince !== null && a.idleSince >= w.status_at && now - a.idleSince >= NO_RESULT_MS) { to = "failed"; why = "no result reported"; }
    if (!to) continue;
    try { setStatus(w.id, to, "service", why, now); moved.push({ id: w.id, to }); } catch { /* moved meanwhile */ }
  }
  return moved;
}

// ---------- migration (4.3) ----------
const COLUMNS = ["kind TEXT NOT NULL DEFAULT 'tracked'", "status TEXT NOT NULL DEFAULT 'open'", "status_by TEXT", "status_reason TEXT", "status_at INTEGER",
  "rev INTEGER NOT NULL DEFAULT 1", "agent TEXT", "parent INTEGER"];
/** Adds the status columns to an old works table and fills them once from the old ones. Additive; a second run does nothing. */
export function migrateWorks(d: Database) {
  const have = new Set((d.query("PRAGMA table_info(works)").all() as { name: string }[]).map((c) => c.name));
  if (!have.size) return;
  const fresh = !have.has("status");
  for (const col of COLUMNS) if (!have.has(col.split(" ")[0]!)) d.run(`ALTER TABLE works ADD COLUMN ${col}`);
  for (const col of ["body TEXT", "owner_edits_json TEXT"]) try { d.run(`ALTER TABLE work_drafts ADD COLUMN ${col}`); } catch { /* there already, or no drafts table yet */ }
  if (!fresh) return;
  d.transaction(() => {
    d.run("UPDATE works SET status = CASE state WHEN 'paused' THEN 'closed' WHEN 'done' THEN 'done' ELSE 'open' END, status_at = updated_at, status_by = 'service', status_reason = 'migrated'");
    const drafts = (d.query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'work_drafts'").get() as { name: string } | null) !== null;
    if (!drafts) return;
    // a closed draft ended as its run says; else the run's state; the text kind was called draft
    d.run(`UPDATE works SET kind = (SELECT CASE x.kind WHEN 'draft' THEN 'text' ELSE x.kind END FROM work_drafts x WHERE x.work_id = works.id),
      agent = (SELECT x.agent FROM work_drafts x WHERE x.work_id = works.id),
      status = (SELECT CASE WHEN x.state = 'closed' AND json_extract(x.run_json, '$.state') = 'done' THEN 'done' WHEN x.state = 'closed' THEN 'closed'
        WHEN json_extract(x.run_json, '$.state') = 'running' THEN 'acting' WHEN json_extract(x.run_json, '$.state') = 'failed' THEN 'failed' ELSE 'open' END
        FROM work_drafts x WHERE x.work_id = works.id),
      rev = COALESCE((SELECT x.rev FROM work_drafts x WHERE x.work_id = works.id), rev)
      WHERE id IN (SELECT work_id FROM work_drafts)`);
    // the text kind's body was its items' text
    d.run(`UPDATE work_drafts SET body = COALESCE(json_extract(meta_json, '$.body'), (SELECT group_concat(json_extract(j.value, '$.text'), char(10) || char(10)) FROM json_each(work_drafts.items_json) j)),
      meta_json = json_remove(meta_json, '$.body'), items_json = '[]'
      WHERE kind = 'draft' AND body IS NULL`);
    d.run("UPDATE work_drafts SET kind = 'text' WHERE kind = 'draft'");
  })();
}
addWorksMigration(migrateWorks);
