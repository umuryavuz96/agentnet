// Asks as data (agentnet-mac Sources/Screens/Asks/AsksScreen.swift, old pages/Asks.vue): questions agents asked,
// reports root has not answered, and what the owner asked (the goals ledger), in three groups.
import type { Check, Msg } from "../../net";
import type { PairReq } from "../../pairs";
import { oneLine } from "./format";

export interface GoalItem { id: number; origin: "owner" | "brief"; text: string; agent: string | null; step_n: number | null; status: string; proof: string | null; mark: string | null; drop_reason: string | null }
export interface Goal { id: number; source: string; msg_id: string; text: string; status: "open" | "doing" | "stuck" | "done" | "dropped"; drop_reason?: string | null; created_at: number; note: string | null; coverage: string[]; items: GoalItem[]; links: { agent: string; how: string }[] }

export type AskGroup = "answer" | "agent" | "done";
export const ASK_GROUPS: readonly { id: AskGroup; short: string; title: string; note: string }[] = [
  { id: "answer", short: "Needs you", title: "Needs your answer", note: "An agent waits for you." },
  { id: "agent", short: "Waiting on an agent", title: "Waiting on an agent", note: "You asked for this. An agent is on it." },
  { id: "done", short: "Done", title: "Done", note: "Closed by an agent." },
];
export const GOAL_WORD: Record<Goal["status"], Tag> = { stuck: "Stuck", doing: "In work", open: "Not started", done: "Done", dropped: "Dropped" };
export const GOAL_LINE: Record<Goal["status"], string> = { stuck: "Stuck: an agent hit a block and needs help.", doing: "An agent is working on it.", open: "No agent has picked it up yet.", done: "Done.", dropped: "Dropped: no work is open for it." };
const ORDER: Record<Goal["status"], number> = { stuck: 0, doing: 1, open: 2, dropped: 3, done: 4 };
export type Tag = "Question" | "Report" | "Pairing" | "Stuck" | "In work" | "Not started" | "Done" | "Dropped";
export const tagTone = (t: Tag): "info" | "bad" | "ok" | "neutral" => (t === "Question" || t === "Pairing" ? "info" : t === "Stuck" ? "bad" : t === "In work" || t === "Done" ? "ok" : "neutral");

export interface AskRow { key: string; group: AskGroup; at: number; who: string; line: string; tag: Tag; check?: Check; msg?: Msg; goal?: Goal; pair?: PairReq }

/** Questions (newest first), then waiting reports and pairing requests (newest first), then goals: stuck, in work, not started, dropped, done. */
export function askRows(checks: readonly Check[], reports: readonly Msg[], goals: readonly Goal[], pairs: readonly PairReq[] = []): AskRow[] {
  const out: AskRow[] = [];
  for (const c of [...checks].sort((a, b) => b.createdAt - a.createdAt)) out.push({ key: "c" + c.id, group: "answer", at: c.createdAt, who: c.agent, line: oneLine(c.question), tag: "Question", check: c });
  const later: AskRow[] = reports.map((m) => ({ key: "m" + m.id, group: "answer", at: m.at, who: m.from, line: oneLine(m.subject || m.body), tag: "Report", msg: m }));
  for (const p of pairs) later.push({ key: "p" + p.user_code, group: "answer", at: p.created, who: p.name, line: `${p.name} wants access to agentnet`, tag: "Pairing", pair: p });
  out.push(...later.sort((a, b) => b.at - a.at));
  for (const g of [...goals].sort((a, b) => ORDER[a.status] - ORDER[b.status] || b.created_at - a.created_at))
    out.push({ key: "g" + g.id, group: g.status === "done" ? "done" : "agent", at: g.created_at, who: "You", line: oneLine(g.text), tag: GOAL_WORD[g.status], goal: g });
  return out;
}
/** The text a row stands for (Copy Text, and the preview line). */
export const askText = (r: AskRow) => r.check?.question ?? r.msg?.body ?? r.goal?.text ?? r.line;

/** The dim line under the subject: the body after the subject, flattened; empty when the body is the subject. */
export function preview(r: AskRow): string {
  const body = askText(r).trim();
  let rest = body;
  if (body.startsWith(r.line)) {
    rest = body.slice(r.line.length);
    // the subject is cut inside a word: drop the rest of that word too
    if (/^[^\s\p{P}]/u.test(rest)) rest = rest.replace(/^\S+/, "");
  }
  rest = rest.replace(/\n/g, " ").replace(/^[\s.:\-–]+|[\s.:\-–]+$/g, "");
  return rest === r.line ? "" : rest;
}
export const counts = (rows: readonly AskRow[]): Record<AskGroup, number> => ({ answer: rows.filter((r) => r.group === "answer").length, agent: rows.filter((r) => r.group === "agent").length, done: rows.filter((r) => r.group === "done").length });
/** The group shown before the owner picks one: what needs them, else what an agent works on. */
export const startGroup = (c: Record<AskGroup, number>): AskGroup => (c.answer > 0 ? "answer" : "agent");

/** Open questions first (an agent is blocked on them), whatever the table's sort is. */
export function questionsFirst(rows: readonly AskRow[]): AskRow[] { return [...rows.filter((r) => r.check), ...rows.filter((r) => !r.check)]; }

/** The dim line of a row: since when, then who asks or where the owner said it. */
export function rowSub(r: AskRow, now: number): string {
  const how = r.goal ? said(r.goal) : r.check ? `${r.who} asks` : r.pair ? "an app asks" : `${r.who} reported`;
  return `${since(r.at, now)}, ${how}`;
}
export function since(at: number, now: number): string {
  const m = Math.max(0, Math.round((now - at) / 60_000));
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
}
/** Where the owner said it: the Telegram message number, or the clock time of a voice turn (its id is a long uuid). */
export const said = (g: Goal) => (/^\d+$/.test(g.msg_id) ? `${g.source} message ${g.msg_id}` : `${g.source} at ${new Date(g.created_at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`);

export interface TileFoot { state: "ok" | "warn" | null; word: string; note: string }
/** The foot line of a group's tile: whether it is on screen, and how fresh its newest row is. */
export function tileFoot(group: AskGroup, rows: readonly AskRow[], shown: boolean, now: number): TileFoot {
  const own = rows.filter((r) => r.group === group);
  if (!own.length) return group === "answer" ? { state: "ok", word: "All answered", note: "" } : { state: null, word: "", note: group === "done" ? "Nothing closed yet" : "Nothing open" };
  const newest = `newest ${since(Math.max(...own.map((r) => r.at)), now)}`;
  if (shown) return { state: "warn", word: "Showing", note: newest };
  return group === "answer" ? { state: "warn", word: "Waiting for you", note: newest } : { state: null, word: "", note: group === "done" ? "Answered and closed" : newest };
}

export const liveItems = (g: Goal) => g.items.filter((i) => i.status !== "dropped");
export const stepsDone = (g: Goal) => `${liveItems(g).filter((i) => i.status === "done").length} of ${liveItems(g).length} steps done`;
