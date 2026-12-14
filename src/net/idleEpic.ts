// AGENT-1166: a lead holds an epic and no other live agent works on it (no open job on the epic or on a ticket under it).
// After `leads.idle_epic_min` minutes the director gets ONE notice per idle spell. The spell is a row in idle_epics: it survives
// a restart, and it ends (the row goes) when work starts again, so the next spell gets its own notice. Roles come from rows.
import { db } from "../core/db";
import { held } from "../core/slowLog";
import { logEvent } from "../core/logger";
import { hierarchyConfig } from "./hierarchy";
import { ancestorsOf, ensureSchema as ownerSchema, goalById, heldOf } from "./ownerAsks";
import { ADMIN, byName, enqueueMessage, type AgentRow } from "./routes";
import { director, isDirector } from "./roles";
import { emit, live } from "./store";

/** One live agent as the check reads it: its name, the lead flag of its row, and the goals of its open jobs. */
export interface Holder { name: string; lead: boolean; held: number[] }
export interface IdleEpic { lead: string; goal: number }

/** Pure: each (lead, held goal) where no other agent holds that goal or a goal under it. `ancestors(g)` = the goals above g. */
export function idleEpics(agents: Holder[], ancestors: (goal: number) => number[]): IdleEpic[] {
  const out: IdleEpic[] = [];
  for (const l of agents) if (l.lead) for (const goal of l.held) {
    const worked = agents.some((a) => a.name !== l.name && a.held.some((h) => h === goal || ancestors(h).includes(goal)));
    if (!worked) out.push({ lead: l.name, goal });
  }
  return out;
}

let ddl = false;
export function ensureSchema() {
  ownerSchema(); if (ddl) return; ddl = true;
  db().run("CREATE TABLE IF NOT EXISTS idle_epics (lead TEXT NOT NULL, goal INTEGER NOT NULL, since INTEGER NOT NULL, noticed_at INTEGER, PRIMARY KEY (lead, goal))");
}
/** Tests swap the database: the table is made again on the next call. */
export const _resetSchema = () => { ddl = false; };

/** The live agents with their lead flag (agents.lead) and held goals; open goals only. */
function holders(): Holder[] {
  const leads = new Set((db().query("SELECT id FROM agents WHERE lead = 1 AND archived_at IS NULL").all() as { id: string }[]).map((r) => r.id));
  const open = (g: number) => { const s = goalById(g)?.status; return !!s && s !== "done" && s !== "dropped"; };
  return live().filter((s) => !isDirector(s)).map((s) => ({ name: s.name, lead: leads.has(s.id), held: heldOf(s).filter(open) }));
}

/** The minutes from hierarchy.json leads.idle_epic_min; 0 = off. */
export const idleMinutes = () => hierarchyConfig().leads.idle_epic_min;

const SERVICE = (): AgentRow => ({ ...ADMIN, id: "@agentnet", name: "agentnet" });
/** The live director's row (roles from rows, never a name), else the admin inbox. */
function toDirector(body: string, subject: string) {
  const d = director(), r = d && d.life === "live" ? byName(d.name) : null;
  const s = r ? enqueueMessage(SERVICE(), r, body, "info", null, subject) : null;
  if (!s || s.state === "gone") enqueueMessage(SERVICE(), ADMIN, body, "info", null, subject);
}
export type Notify = (body: string, subject: string) => void;

/** One pass: open a spell for each new idle pair, end the spells that have work again, notify once per spell after N minutes.
 *  Answers the pairs it notified now. */
export function idleEpicTick(now = Date.now(), notify: Notify = toDirector, min = idleMinutes()): IdleEpic[] {
  ensureSchema();
  if (!(min > 0)) { // off: no spell, no mark on Home
    const marked = (db().query("SELECT DISTINCT lead FROM idle_epics WHERE noticed_at IS NOT NULL").all() as { lead: string }[]).map((r) => r.lead);
    db().run("DELETE FROM idle_epics"); repatch(marked); return [];
  }
  const idle = idleEpics(holders(), ancestorsOf), key = (x: IdleEpic) => `${x.lead}\u0000${x.goal}`, now_ = new Set(idle.map(key));
  const rows = db().query("SELECT lead, goal, since, noticed_at FROM idle_epics").all() as { lead: string; goal: number; since: number; noticed_at: number | null }[];
  const changed = new Set<string>(); // leads whose Home mark (idle_epic) changes in this pass
  for (const r of rows) if (!now_.has(key(r))) { db().run("DELETE FROM idle_epics WHERE lead = ? AND goal = ?", [r.lead, r.goal]); if (r.noticed_at != null) changed.add(r.lead); } // work started, or the lead or goal is gone
  const sent: IdleEpic[] = [];
  for (const x of idle) {
    const r = rows.find((y) => key(y) === key(x));
    if (!r) { db().run("INSERT INTO idle_epics (lead, goal, since) VALUES (?, ?, ?)", [x.lead, x.goal, now]); continue; }
    if (r.noticed_at != null || now - r.since < min * 60_000) continue;
    const t = goalById(x.goal), title = t ? (t.title || t.text.split("\n")[0]!).slice(0, 120) : "";
    notify(`Lead ${x.lead} holds G${x.goal}${title ? ` (${title})` : ""}, and no agent works on it since ${new Date(r.since).toISOString()}. Give it work, or close or move the epic.`, `idle epic: ${x.lead} G${x.goal}`);
    db().run("UPDATE idle_epics SET noticed_at = ? WHERE lead = ? AND goal = ?", [now, x.lead, x.goal]);
    sent.push(x); changed.add(x.lead);
  }
  repatch([...changed]);
  return sent;
}

/** An idle lead makes no events, so no patch would carry its new idle_epic. A transient event (memory only, no stored row; the reducer
 *  keeps the fold as it is) sends the lead's fold through the store's patch path: the stream's row() then reads the new mark. */
function repatch(names: string[]) {
  for (const n of names) { const s = live().find((x) => x.name === n); if (s) emit({ agent: s.id, type: "IdleEpicChanged", data: {}, source: "service", ts: s.lastEventAt, transient: true }); }
}

/** For Home: the lead's oldest idle spell that is past the notice, else null. */
export function idleEpicOf(name: string): { goal: number; since: number } | null {
  try { ensureSchema(); return (db().query("SELECT goal, since FROM idle_epics WHERE lead = ? AND noticed_at IS NOT NULL ORDER BY since, goal LIMIT 1").get(name) as { goal: number; since: number } | null) ?? null; }
  catch { return null; }
}

let timer: ReturnType<typeof setInterval> | null = null;
export function startIdleEpicTimer() {
  if (timer) return;
  timer = setInterval(() => { try { held("tick idle epic", () => idleEpicTick()); } catch (e) { logEvent("warn", "idle epic tick failed", { error: String(e) }); } }, 60_000);
  timer.unref?.();
}
