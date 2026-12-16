// agentnet page contract: GET /agentnet/snapshot {seq, agents, messages} and the SSE
// /agentnet/stream: `hello` (full), `agent` (merge patch of one row), `gone` ({id, seq, prev, reason}), `msg`, `check` (an owner check created or resolved, whole row), `trails-stats-ready` (a trail stats recompute finished: reload GET /trails/stats), `ping`,
// and the frames of the watch topics the page turned on (topics.ts: `hook-fire`, `feed`).
// Every frame carries `id: <seq>` and `data.prev` (EventSource drops unknown fields). Phase 1 floor: `hello` on every
// reconnect, no ring buffer. Panel auth (requireAuth on the api app), not the agent token.
import { jobsOf } from "./jobs";
import { onWorksEvent, type WorksEvent } from "./works/events";
import type { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { db } from "../core/db";
import { bearer, type Env } from "../core/http";
import { all, desiredOf, doing, progressPct, ensureSchema, lastSeq, onBoard, onPatch, type Patch, type Snapshot } from "./store";
import { presence, startFailedOf } from "./presence";
import { heldView } from "./ownerAsks";
import { idleEpicOf } from "./idleEpic";
import { rowFacts } from "./leads";
import { providerOf, rowCaps } from "../runtime";
import { notices } from "./notices";
import { onCheck, visibleChecks, type Check } from "./checks";
import { isStale, staleHow } from "./pluginStale";
import { webBuild } from "./webBuild";
import { standingOf } from "./teams";
import { VERSION } from "../core/config";
import { nameMap, onMessage, subjectOf } from "./routes";
import { directorName } from "./roles";
import { onStatsReady, trailsWatch } from "./trailStats";
import { deviceIdOf, onRevoke } from "./pair";
import { startTopic, topicKind, type TopicCtx } from "./topics";

const RECENT = 200;
/** Connected stream clients by id (sent in `hello`) and the topics each one has on (POST /agentnet/watch, topics.ts). */
const conns = new Map<string, { ctx: TopicCtx; on: Map<string, () => void> }>();
// Trails recomputes its stats only while a page shows it.
topicKind("trails", (_arg, ctx) => { trailsWatch.add(ctx.cid); return () => trailsWatch.remove(ctx.cid); });
export interface MsgRow { id: number; from: string; to: string; kind: string; subject: string; body: string; reply_to: number | null; at: number; state: string }
const names = () => nameMap();
type Raw = { id: number; from_agent: string; to_agent: string; kind: string; subject: string | null; body: string; reply_to: number | null; created_at: number; state: string };
const toRow = (m: Raw, n: Map<string, string>): MsgRow => ({ id: m.id, from: n.get(m.from_agent) ?? m.from_agent, to: n.get(m.to_agent) ?? m.to_agent, kind: m.kind === "message" ? "info" : m.kind, subject: m.subject ?? subjectOf(undefined, m.body), body: m.body.slice(0, 1600), reply_to: m.reply_to, at: m.created_at, state: m.state });
const COLS = "id, from_agent, to_agent, kind, subject, body, reply_to, created_at, state";
export function recentMessages(limit = RECENT): MsgRow[] {
  ensureSchema();
  const n = names();
  return (db().query(`SELECT ${COLS} FROM messages ORDER BY id DESC LIMIT ?`).all(limit) as Raw[]).reverse().map((m) => toRow(m, n));
}
/** One message row by id (the `msg` frame carries the whole row, so the page threads it without waiting for a hello). */
export function messageRow(id: number): MsgRow | null { const m = db().query(`SELECT ${COLS} FROM messages WHERE id = ?`).get(id) as Raw | null; return m ? toRow(m, names()) : null; }
/** The page row: the fold plus what is wanted (`desired`) and `presence` (presence.ts), the one answer to "is it there". */
export const row = (s: Snapshot) => {
  const desired = desiredOf(s.id) ?? "running", hasRecord = !!db().query("SELECT 1 FROM agent_launch WHERE agent_id = ?").get(s.id);
  return { ...s, ...(s.jobs ? { jobs: jobsOf(s) } : {}), ...standingOf(s.id), ...rowFacts(s.id), ...rowCaps(s.id, s.model), provider: providerOf(s.id), doing: doing(s), progressPct: progressPct(s), pluginStale: isStale(s), pluginMove: staleHow(s), held: heldView(s), idle_epic: idleEpicOf(s.name), desired, presence: presence(desired, s, { hasRecord }), startFailed: s.needs?.length ? null : startFailedOf(desired, s) };
};
/** True once any agent row exists, a retired one too: a fresh install (false) shows Start director, an install that lost its agents does not. */
export const everHadAgents = (): boolean => (ensureSchema(), !!db().query("SELECT 1 FROM agents LIMIT 1").get());
/** Names that only closed agents carry: the page needs them to read a mention of a gone agent. */
const closedNames = () => { const on = new Set(onBoard().map((s) => s.name)); return [...new Set(all().map((s) => s.name))].filter((n) => !on.has(n)); };
/** `director`: the director's name (roles.ts directorName): the page reads roles from rows and this, never from a fixed name. */
export const snapshot = () => ({ plugin: VERSION, director: directorName(), seq: lastSeq(), agents: Object.fromEntries(onBoard().map((s) => [s.id, row(s)])), everHadAgents: everHadAgents(), closed: closedNames(), messages: recentMessages(), checks: visibleChecks() });

/** RFC 7386 merge patch between two rows: changed keys only, `null` for a removed key, arrays and objects whole. */
export function mergePatch(prev: Record<string, unknown> | null, next: Record<string, unknown>): Record<string, unknown> {
  if (!prev) return next;
  const out: Record<string, unknown> = {};
  for (const k of new Set([...Object.keys(prev), ...Object.keys(next)])) {
    if (!(k in next)) { out[k] = null; continue; }
    if (JSON.stringify(prev[k]) !== JSON.stringify(next[k])) out[k] = next[k] ?? null;
  }
  return out;
}

export function agentnetStreamRoutes(api: Hono<Env>) {
  ensureSchema();
  api.get("/agentnet/snapshot", (c) => c.json({ ...snapshot(), ...(c.get("auth") === "agent" ? {} : { notices: notices() }) }));
  api.post("/agentnet/watch", async (c) => {
    const b = (await c.req.json().catch(() => ({}))) as { cid?: string; topic?: string; on?: boolean };
    const conn = b.cid ? conns.get(b.cid) : undefined;
    if (!conn || typeof b.topic !== "string") return c.json({ ok: false }, 404);
    if (!b.on) { conn.on.get(b.topic)?.(); conn.on.delete(b.topic); return c.json({ ok: true }); }
    // one run per topic and stream; a repeat "on" starts it again, so a second reader on the page gets a fresh start (a feed's `reset`)
    conn.on.get(b.topic)?.(); conn.on.delete(b.topic);
    const r = startTopic(b.topic, conn.ctx);
    if ("status" in r) return c.json({ ok: false }, r.status);
    conn.on.set(b.topic, r.stop);
    return c.json({ ok: true });
  });
  api.get("/agentnet/stream", (c) => streamSSE(c, async (stream) => {
    const cid = crypto.randomUUID();
    const queue: Array<{ event: string; data: Record<string, unknown>; seq: number }> = [];
    let wake: (() => void) | null = null, prev = 0;
    const topics = new Map<string, () => void>();
    conns.set(cid, { ctx: { cid, auth: c.get("auth"), write: (event, data) => { queue.push({ event, data, seq: lastSeq() }); wake?.(); } }, on: topics });
    const end = () => { conns.delete(cid); for (const stop of topics.values()) stop(); topics.clear(); };
    const last = new Map<string, Record<string, unknown>>();
    const push = (ps: Patch[]) => {
      for (const p of ps) {
        const seq = p.snapshot.seq;
        if (p.removed) { last.delete(p.id); queue.push({ event: "gone", data: { id: p.id, reason: p.snapshot.goneReason }, seq }); continue; }
        const r = row(p.snapshot) as unknown as Record<string, unknown>;
        const patch = mergePatch(last.get(p.id) ?? null, r); last.set(p.id, r);
        if (Object.keys(patch).length) queue.push({ event: "agent", data: { id: p.id, patch }, seq });
      }
      wake?.();
    };
    // every stored message is a frame, whoever sent it (loopback root has no agent row); the row rides whole
    const pushMsg = (id: number) => { const row = messageRow(id); if (row) { queue.push({ event: "msg", data: row as unknown as Record<string, unknown>, seq: lastSeq() }); wake?.(); } };
    const pushCheck = (k: Check) => { queue.push({ event: "check", data: k as unknown as Record<string, unknown>, seq: lastSeq() }); wake?.(); };
    const pushReady = () => { queue.push({ event: "trails-stats-ready", data: {}, seq: lastSeq() }); wake?.(); };
    // Sidekick's two events (works/events.ts)
    const pushWork = (e: WorksEvent) => { queue.push({ event: e.type, data: e as unknown as Record<string, unknown>, seq: lastSeq() }); wake?.(); };
    const off = onPatch(push), offMsg = onMessage(pushMsg), offCheck = onCheck(pushCheck), offReady = onStatsReady(pushReady), offWorks = onWorksEvent(pushWork);
    // a paired device's stream ends when the owner revokes it: the app reconnects, gets 401 and pairs again
    let revoked = false; const device = deviceIdOf(bearer(c) ?? "");
    const offRevoke = device ? onRevoke((id) => { if (id === device) { revoked = true; wake?.(); } }) : () => {};
    stream.onAbort(() => { off(); offMsg(); offCheck(); offReady(); offWorks(); offRevoke(); end(); wake?.(); });
    const hello = snapshot(); prev = hello.seq;
    for (const [id, s] of Object.entries(hello.agents)) last.set(id, s as unknown as Record<string, unknown>);
    await stream.writeSSE({ id: String(hello.seq), event: "hello", data: JSON.stringify({ ...hello, prev: 0, cid, build: webBuild() }) });
    let beat = Date.now();
    while (!stream.aborted && !revoked) {
      if (!queue.length) await new Promise<void>((r) => { wake = r; setTimeout(r, 15_000); });
      wake = null;
      if (revoked) break;
      while (queue.length) { const f = queue.shift()!; await stream.writeSSE({ id: String(f.seq), event: f.event, data: JSON.stringify({ ...f.data, seq: f.seq, prev }) }); prev = f.seq; }
      if (Date.now() - beat > 15_000) { await stream.writeSSE({ event: "ping", data: JSON.stringify({ at: Date.now(), prev }) }); beat = Date.now(); }
    }
    off(); offMsg(); offCheck(); offReady(); offWorks(); offRevoke(); end();
  }));
}
