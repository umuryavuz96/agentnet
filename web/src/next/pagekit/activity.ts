// Activity as data (agentnet-mac Sources/Screens/Feed/ActivityScreen.swift, old pages/Activity.vue): every message on
// the network, newest first; a team post shows once ("to <team> · team"), its per-member copies are skipped.
import type { Msg } from "../../net";

export const KINDS = ["task", "report", "question", "answer", "info"] as const;
export const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1);
export interface Row { key: string; at: number; from: string; to: string; team: string | null; kind: string; subject: string; body: string }

export function feed(messages: readonly Msg[]): Row[] {
  const sorted = [...messages].sort((a, b) => b.at - a.at);
  const posts: Row[] = [], out: Row[] = [];
  for (const m of sorted) if (m.to.startsWith("team:")) posts.push({ key: `${m.id ?? m.at}:${m.from}`, at: m.at, from: m.from, to: m.to, team: m.to.slice(5), kind: m.kind, subject: m.subject ?? "", body: m.body });
  const pre = /^\[[^\]]+\] /;
  for (const m of sorted) {
    if (m.to.startsWith("team:")) continue;
    const subject = m.subject ?? "";
    if (pre.test(subject) && posts.some((t) => t.subject === subject.replace(pre, "") && t.at === m.at)) continue;
    out.push({ key: `${m.id ?? m.at}:${m.from}:${m.to}`, at: m.at, from: m.from, to: m.to, team: null, kind: m.kind, subject, body: m.body });
  }
  return [...posts, ...out].sort((a, b) => b.at - a.at);
}
/** The row's text: the subject, or the body's first line. A subject cut at 60 characters by the server gets "…". */
export function line(subject: string, body: string): string {
  if (!subject) return body.split(/\r?\n/).find((l) => l.trim()) ?? "";
  return subject.length >= 60 && body.length > subject.length ? subject + "…" : subject;
}
/** Every agent in the feed with how many messages it sent or got, most first. */
export function agentCounts(rows: readonly Row[]): { name: string; count: number }[] {
  const n = new Map<string, number>();
  for (const r of rows) { n.set(r.from, (n.get(r.from) ?? 0) + 1); if (!r.team && r.to !== r.from) n.set(r.to, (n.get(r.to) ?? 0) + 1); }
  return [...n].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}
export const byAgent = (rows: readonly Row[], who: string | null) => (who ? rows.filter((r) => r.from === who || r.to === who) : [...rows]);
export const byKind = (rows: readonly Row[], kind: string) => (kind === "all" ? [...rows] : rows.filter((r) => r.kind === kind));
export const kindTone = (k: string): "info" | "ok" | "warn" | "neutral" => (k === "task" ? "info" : k === "report" ? "ok" : k === "question" ? "warn" : "neutral");

const DAY = (at: number) => new Date(at).toDateString();
/** "Today, 30 Nov", "Yesterday, 29 Nov", else "28 Nov". */
export function dayLabel(at: number, now: number): string {
  const y = new Date(now); y.setDate(y.getDate() - 1);
  const word = DAY(at) === DAY(now) ? "Today, " : DAY(at) === y.toDateString() ? "Yesterday, " : "";
  return word + new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}
export type Entry = { key: string; day: string; row?: undefined } | { key: string; day?: undefined; row: Row };
/** The list as it is drawn: the rows with a day header where the day changes. Newest rows of today need no header (their
 *  clock times say it), so the list starts with its first row. */
export function entries(rows: readonly Row[], now: number): Entry[] {
  const out: Entry[] = [];
  let last = DAY(now);
  for (const row of rows) {
    const d = DAY(row.at);
    if (d !== last) { out.push({ key: "d " + d, day: dayLabel(row.at, now) }); last = d; }
    out.push({ key: row.key, row });
  }
  return out;
}
/** How far back the feed reaches: "34 min" or "2 h"; empty with fewer than two rows. */
export function span(rows: readonly Row[]): string {
  if (rows.length < 2) return "";
  const m = Math.round((rows[0]!.at - rows[rows.length - 1]!.at) / 60_000);
  return !m ? "" : m >= 120 ? `${Math.round(m / 60)} h` : `${m} min`;
}
