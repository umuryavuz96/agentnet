// Live settings of a running agent (AGENT-1282): the route stores the values on the agent row and keeps the wire values pending in the DB (agents.live_pending).
// The agent's host takes them with its /poll answer (`settings`, `settingsRev`), hands them to the adapter, and says `POST /live-ack {rev}` once a turn/start carried them.
// Until that ack the values stay: a server restart (the runner lives on under agentd) sends them again, so the row and the process agree.
import { db } from "../core/db";
type Wire = Record<string, string>;
interface Pending { rev: number; wire: Wire }
const sent = new Map<string, number>(); // id -> rev handed to a poll since this module started; a restart forgets it, so the same values go out again
let waker: (id: string) => void = () => {};
export const setLiveWaker = (fn: (id: string) => void) => { waker = fn; };
export const _liveReset = () => sent.clear();
const col = () => { try { db().run("ALTER TABLE agents ADD COLUMN live_pending TEXT"); } catch { /* there already */ } };
const read = (id: string): Pending | null => {
  try { const r = db().query("SELECT live_pending FROM agents WHERE id = ?").get(id) as { live_pending: string | null } | null; return r?.live_pending ? JSON.parse(r.live_pending) as Pending : null; }
  catch { col(); return null; }
};
const write = (id: string, p: Pending | null) => { col(); db().run("UPDATE agents SET live_pending = ? WHERE id = ?", [p ? JSON.stringify(p) : null, id]); };
/** Keep values for the agent's next turn (a later patch of the same key replaces the earlier one) and wake its poll. */
export function livePut(id: string, wire: Wire) { const was = read(id); write(id, { rev: (was?.rev ?? 0) + 1, wire: { ...was?.wire, ...wire } }); waker(id); }
export const liveReady = (id: string): boolean => { const p = read(id); return !!p && sent.get(id) !== p.rev; };
/** What the /poll answer carries. It stays pending until liveAck. */
export function liveTake(id: string): Pending | null { const p = read(id); if (!p || sent.get(id) === p.rev) return null; sent.set(id, p.rev); return p; }
/** The adapter's turn/start carried revision `rev`: clear it, unless a newer patch came meanwhile. */
export function liveAck(id: string, rev: number) { const p = read(id); if (p && p.rev <= rev) { write(id, null); sent.delete(id); } }
