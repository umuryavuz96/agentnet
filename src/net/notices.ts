// The events the desktop app turns into notifications (desktop/src/notify.js): one item per event, with an id that does not
// change, so the app shows each once. Read with the snapshot, never for an agent's token: a permit quotes the session.
import { db } from "../core/db";
import { ROOT } from "../core/config";
import { readCache } from "../update/check";
import { waitingPermits } from "./permits";
import { ensureSchema as goalSchema, linksOf, ownerGoalSql } from "./ownerAsks";
import { ensureSchema as workSchema } from "./works/store";
import { checksResult } from "./leads";
import { currentUsage, stopLines } from "./routing";
import { all, type Snapshot } from "./store";
import type { AgentRow } from "./routes";

export interface Notice {
  kind: "permit" | "work" | "goal" | "stuck" | "verdict" | "release" | "usage"; id: string; title: string; body: string;
  /** the chat a click opens; else `page`, an address of the web app */
  agent?: string; page?: string;
  /** permit: the answers a button may send */
  options?: string[];
}
/** A goal or a verdict older than this is no news. */
const RECENT_MS = 86_400_000;
const WINDOW = { five_hour: "5-hour", seven_day: "Weekly" } as const;
type Row = { id: number; title: string | null; text: string; done_at: number | null };

export function verdictsOf(snapshots: Snapshot[], now: number): Notice[] {
  return snapshots.filter((s) => checksResult(s as unknown as AgentRow)).flatMap((s) => (s.jobs ?? [])
    .filter((j) => j.closedAt != null && now - j.closedAt < RECENT_MS && (j.outcome === "done" || j.outcome === "failed"))
    .map((j): Notice => ({ kind: "verdict", id: `${s.name}:${j.id}@${j.openedAt}`, title: `${s.name}: ${j.outcome === "done" ? "PASS" : "FAIL"}`, body: j.goal ?? "", agent: s.name })));
}

export interface NoticeDeps { usage: { key: string; pct: number; resetsAt?: number | null }[]; lines: Record<string, number>; latest: string | null; snapshots: Snapshot[] }
const read = (): NoticeDeps => ({ usage: currentUsage().windows, lines: stopLines() as unknown as Record<string, number>, latest: readCache(ROOT)?.latest?.version ?? null, snapshots: all() });

export function notices(now = Date.now(), d: NoticeDeps = read()): Notice[] {
  goalSchema(); workSchema();
  const out: Notice[] = [];
  for (const [agent, p] of Object.entries(waitingPermits())) out.push({
    kind: "permit", id: p.id, title: p.start ? `${agent} asks a question at its start` : `${agent} needs permission`, body: `${p.title}: ${p.detail}`.slice(0, 240), agent,
    options: p.options.map((o) => o.id).filter((o) => o === "yes" || o === "no"),
  });
  for (const w of db().query("SELECT id, title, status_at FROM works WHERE status = 'waiting' ORDER BY id").all() as { id: number; title: string; status_at: number | null }[])
    out.push({ kind: "work", id: `${w.id}@${w.status_at}`, title: "Ready for your decision", body: w.title, page: `#/works?work=${w.id}` });
  // the owner's own asks: a goal root made and a ticket of a larger goal are not the owner's
  for (const g of db().query(`SELECT id, title, text, done_at FROM owner_goals WHERE status = 'done' AND source != 'root' AND ${ownerGoalSql()} AND dup_of IS NULL AND done_at >= ? ORDER BY id`).all(now - RECENT_MS) as Row[])
    out.push({ kind: "goal", id: `${g.id}@${g.done_at}`, title: `G${g.id} is done`, body: (g.title ?? g.text).slice(0, 240), page: `#/works?work=G${g.id}` });
  for (const g of db().query("SELECT id, title, text, done_at FROM owner_goals WHERE status = 'stuck' AND dup_of IS NULL ORDER BY id").all() as Row[]) {
    const agent = linksOf(g.id).at(-1)?.agent;
    out.push({ kind: "stuck", id: String(g.id), title: `${agent ?? `G${g.id}`} is stuck`, body: `G${g.id}: ${g.title ?? g.text}`.slice(0, 240), ...(agent ? { agent } : { page: `#/works?work=G${g.id}` }) });
  }
  out.push(...verdictsOf(d.snapshots, now));
  if (d.latest) out.push({ kind: "release", id: d.latest, title: `agentnet ${d.latest} is published`, body: "Open Settings to read the release notes.", page: "#/settings" });
  for (const w of d.usage) {
    const line = d.lines[w.key];
    if (line === undefined || w.pct < line || !(w.key in WINDOW)) continue;
    out.push({ kind: "usage", id: `${w.key}@${Math.round((w.resetsAt ?? 0) / 3600)}`, title: `${WINDOW[w.key as keyof typeof WINDOW]} usage reached the stop line`, body: `${w.pct}% used. The stop line is ${line}%.`, page: "#/usage" });
  }
  return out;
}
