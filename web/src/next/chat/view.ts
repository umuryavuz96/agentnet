// The words the chat shows about an agent and its turn (agentnet-mac Sources/Chat/Header and Feed). Pure.
import { REVIEW_QID, splitBlocks, type Block } from "../../chatBlocks";
import type { FeedItem, Row } from "../../chatFeed";
import type { AgentRow } from "../../net";
import { modelInfoOf, type ModelInfo } from "../agents/agent";
import { restWord } from "../../cardline";
import { aroundTool, hookShort, SHOW_MS, type HookLive } from "./hooks";
import { isDirectorName } from "../../director";
import { agentPhase } from "../../agentPhase";

export type Tone = "muted" | "pend" | "on" | "bad";
export interface StateWord { text: string; tone: Tone; /** how long it has been working: "23 s" */ for?: string }

/** "23 s", "4 min", "2 h": how long something has run. */
export function since(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return s < 60 ? `${s} s` : s < 3600 ? `${Math.floor(s / 60)} min` : `${Math.floor(s / 3600)} h`;
}
export const isGone = (a: AgentRow | undefined): boolean => !a || a.life === "gone" || a.life === "failed";
/** `act`: what the chat's activity line says runs now. A prompt hook runs before the turn starts, while the row still
 *  says idle: the state then says Working, as the line says the hook (G567), and so from the prompt's delivery (`turn`).
 *  `sending`: when a message of the owner's went out and the transcript does not have it yet (pillSince): Working too (G568). */
export function stateWord(a: AgentRow | undefined, now: number, act?: Activity | null, sending: number | null = null): StateWord {
  if (!a) return { text: "Closed", tone: "muted" };
  const phase = agentPhase(a);
  if (phase === "failed") return { text: "Failed", tone: "bad" };
  if (phase === "lost") return { text: "Lost", tone: "bad" };
  if (phase === "closed") return { text: "Closed", tone: "muted" };
  if (phase === "starting") return { text: "Starting", tone: "pend" };
  if (phase === "stopping") return { text: "Stopping", tone: "pend" };
  if (phase === "asleep" && sending !== null && !(a.stateSince > sending)) return { text: "Working", tone: "on", for: since(now - sending) }; // a message just sent wakes it
  if (phase === "stopped" || phase === "asleep") return { text: restWord(a), tone: "muted" }; // no process: nothing it "works" on, whatever the activity line last said
  if (a!.state === "working") return { text: a!.waitingOn ?? "Working", tone: "on", for: since(now - a!.stateSince) };
  if (a!.state === "waiting") return { text: "Needs you", tone: "pend" };
  if (a!.state === "blocked") return { text: "Blocked", tone: "bad" };
  // the model's step can come before the row says working (G576)
  if (act?.hook || act?.turn || SAID_BY_RUN.has(act?.kind ?? "")) return { text: "Working", tone: "on", for: since(now - act!.since) };
  // an idle row that changed after the send: its turn ran and ended
  if (sending !== null && !(a!.stateSince > sending)) return { text: "Working", tone: "on", for: since(now - sending) };
  return { text: restWord(a!), tone: "muted" };
}
export const toneColor = (t: Tone): string => `var(--an-${t})`;

/** The model's family, as the header chip says it (one lowercase word). */
export const modelFamily = (model: string | null | undefined, info?: ModelInfo | null): string => modelInfoOf(model, info)?.family ?? "";

/** The agent's row for a name: net.agents is keyed by id, so the live one of that name wins. */
export function rowOf(agents: Record<string, AgentRow>, name: string): AgentRow | undefined {
  const all = Object.values(agents).filter((a) => a.name === name);
  return all.find((a) => !isGone(a)) ?? all[0];
}

/** The words of an empty chat (agentnet-mac ChatEmpty.words). The director never retires. */
export function emptyWords(terminal: boolean, agent: string, gone: boolean, waits = false): { title: string; line: string } {
  if (terminal) return { title: "No terminal activity yet", line: `What ${agent} types and runs shows here, live.` };
  return { title: "No messages yet", line: waits ? `${agent} has not started. It needs you to sign in first.` : gone && !isDirectorName(agent) ? `${agent} is retired and left no messages.` : `Write below to message ${agent}.` };
}

/** What an empty list says. "wait": the service has not sent the chat yet, or a turn runs (its live line says the rest); "empty": the words of an empty chat. */
export function emptyState(fed: boolean, rows: number, turn: boolean): "none" | "wait" | "empty" {
  if (rows) return "none";
  return fed && !turn ? "empty" : "wait";
}

/** The list is short enough that the reader cannot scroll to ask for an older page: the page must ask by itself. */
export const needsMore = (scrollHeight: number, clientHeight: number): boolean => scrollHeight <= clientHeight * 1.5;

/** A chat window covers itself when its agent has ended: the stream is on, knows some agents, and this one is gone. */
export const closedCover = (connected: boolean, agents: Record<string, AgentRow>, name: string): boolean =>
  connected && Object.keys(agents).length > 0 && isGone(rowOf(agents, name));

const DAY = 86_400_000;
const startOfDay = (t: number) => new Date(t).setHours(0, 0, 0, 0);
/** "Today, 24 Nov", "Yesterday, 23 Nov", "Monday, 22 Nov". */
export function dayLabel(ts: number, now: number): string {
  const d = new Date(ts), ago = Math.round((startOfDay(now) - startOfDay(ts)) / DAY);
  const word = ago === 0 ? "Today" : ago === 1 ? "Yesterday" : d.toLocaleDateString("en-GB", { weekday: "long" });
  return `${word}, ${d.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`;
}
export const sameDay = (a: number, b: number): boolean => startOfDay(a) === startOfDay(b);

/** What runs for the agent now, as the feed stream says it. A line with no `kind` is no part of the model's turn. */
export interface Activity { kind?: string; text: string; since: number; /** kind hook */ hook?: HookLive; /** it stands until the turn starts (a taken prompt) */ turn?: true }
/** How long the page holds a new line back. A hook is said only once it has run SHOW_MS (most end sooner); a line that
 *  stands until the turn (a taken prompt) is said at once (G567 round 2). */
export const showWait = (a: Activity | null, now: number): number => (a?.hook && !a.turn ? Math.max(0, SHOW_MS - (now - a.since)) : 0);
/** The activity line under the last row. `mark`: it carries the net mark; a running tool run already has one. */
export interface LiveLine { text: string; since: number; mark: boolean; hook?: HookLive }
/** What a running tool run already says: its call, and the model's step around it. */
const SAID_BY_RUN = new Set(["tool", "think", "write", "prepare"]);

/** The newest tool run still runs. A reply, or a prompt the agent has taken, ends a run that was left running. */
export function runLive(rows: Row[]): boolean {
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i]!;
    if (r.type === "work") return r.running;
    if (r.type === "assistant" || (r.type === "owner" && r.state === "shown")) return false;
  }
  return false;
}

/** The header's and the tabs' pill: the send's start, also after the service answered it ("sent"), so the pill holds
 *  Working until the activity or the row speaks (G576). */
export function pillSince(rows: Row[], held: (nonce: string) => boolean): number | null {
  const last = rows.at(-1);
  return last?.type === "owner" && (last.state === "sending" || last.state === "sent") && !held(last.nonce ?? "") ? last.at : null;
}
/** When a message of the owner's is on its way: the last row is its send, and the service has not held it. The chat's Sending line reads it. */
export function sendingSince(rows: Row[], held: (nonce: string) => boolean): number | null {
  const last = rows.at(-1);
  return last?.type === "owner" && last.state === "sending" && !held(last.nonce ?? "") ? last.at : null;
}
export interface Now { activity: Activity | null; /** a message on its way: when it was sent */ sending: number | null; working: boolean; gone: boolean }
/** The model's step between two calls of one turn: the pending last row of the run box `key`. `since` 0: not counted. */
export interface Pending { key: string; kind: string; text: string; since: number }
const BETWEEN = new Set(["tool", "think", "prepare"]);
/** The hooks around a call of the run box `key`: said inside that box, never as a second line. */
export interface RunHook { key: string; since: number; hook: HookLive }
export function runHook(rows: Row[], now: Now): RunHook | null {
  const a = now.activity;
  if (now.gone || !a?.hook || !aroundTool(a.hook.event)) return null;
  let i = rows.length - 1;
  for (let r = rows[i]; r?.type === "owner" && r.state !== "shown"; r = rows[--i]);
  const r = rows[i];
  return r?.type === "work" && !r.wait && (r.running || now.working) ? { key: r.key, since: a.since, hook: a.hook } : null;
}

/** The newest tool run has ended its calls and the turn goes on: what the agent does until the next call. A reply (also
 *  one being written), a taken prompt or a note ends it; a prompt still on its way does not. */
export function runPending(rows: Row[], now: Now): Pending | null {
  if (now.gone) return null;
  let i = rows.length - 1;
  for (let r = rows[i]; r?.type === "owner" && r.state !== "shown"; r = rows[--i]);
  const r = rows[i];
  if (r?.type !== "work" || r.wait || r.running) return null; // a wait box has no pending row
  const a = now.activity;
  if (a?.kind === "write" || runHook(rows, now)) return null;
  if (a && BETWEEN.has(a.kind ?? "")) return { key: r.key, kind: a.kind!, text: a.text, since: a.since };
  // a silent moment has no start of its own: counted from the last call it would flash that call's seconds
  return now.working ? { key: r.key, kind: "think", text: "Thinking", since: 0 } : null;
}

/** One live indicator for what runs: the activity line says only what no running tool run says, else nothing. */
export function liveLine(rows: Row[], now: Now): LiveLine | null {
  if (now.gone || runHook(rows, now)) return null;
  const live = runLive(rows) || !!runPending(rows, now), mark = !live, a = now.activity;
  // after the reply the hook trails under it, with no net mark
  if (a && !(live && SAID_BY_RUN.has(a.kind ?? ""))) return { text: a.text, since: a.since, mark: a.hook?.event === "Stop" ? false : mark, ...(a.hook ? { hook: a.hook } : {}) };
  if (now.sending !== null) return { text: "Sending", since: now.sending, mark };
  // a working agent whose plugin says nothing. A reply that arrived ends it, until something runs again.
  const last = rows.at(-1);
  if (live || !now.working || last?.type === "assistant") return null;
  if (!last) return { text: "Working", since: 0, mark };
  return { text: "Thinking", since: last.type === "work" ? last.items.at(-1)?.ts ?? last.at : last.at, mark };
}

/** Why a prompt waits in the queue (Send now), in the owner's words: what the agent runs now, else only that it is in a turn. */
export function queuedWhy(_agent: string, a: Activity | null): string {
  if (!a) return "Queued";
  const what = a.hook ? `hook ${a.hook.names.length ? hookShort(a.hook.names) : a.hook.event}` : a.text;
  return `Queued · ${what}`;
}

/** What the owner said after each agent reply (null: nothing yet): a reply's choice buttons lock once it is answered. */
export function answersAfter(rows: Row[]): Map<string, string | null> {
  const m = new Map<string, string | null>();
  let next: string | null = null;
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i]!;
    if (r.type === "owner") next = r.text; else if (r.type === "assistant") m.set(r.key, next);
  }
  return m;
}

export interface Question { /** `<feed item id>/<which choices block of that reply>` */ qid: string; title: string; options: Extract<Block, { type: "choices" }>["options"] }
/** The questions (`choices` blocks) one reply asks. A block's number within its reply counts as AgentnetChatBody draws them. */
export function questionsIn(it: FeedItem): Question[] {
  if (it.kind !== "assistant" || !it.text) return [];
  const out: Question[] = [];
  let n = 0, said = "";
  for (const s of splitBlocks(it.text)) {
    if (s.kind === "md") said = s.text.trim().split("\n").at(-1) ?? "";
    if (s.kind !== "ui") continue;
    for (const b of s.blocks) {
      if (b.type !== "choices") continue;
      // a question with no prompt of its own is asked by the line over it
      out.push({ qid: `${it.id}/${n++}`, title: b.prompt ?? (said.replace(/^[#>*\- ]+|[*_`]/g, "") || "Question"), options: b.options });
    }
  }
  return out;
}
/** The questions that still wait for the owner, oldest first: no tapped answer, and the owner has not written since the
 *  reply. */
export function openQuestions(items: readonly FeedItem[], answers: Readonly<Record<string, string>>): Question[] {
  const out: Question[] = [];
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i]!;
    if (it.kind === "owner") break;
    out.unshift(...questionsIn(it).filter((q) => answers[q.qid] === undefined));
  }
  return out;
}

/** A question as the loaded chat holds it: the reply that asked it and when. */
export interface Asked extends Question { item: string; at: number }
export function askedQuestions(items: readonly FeedItem[]): Map<string, Asked> {
  return new Map(items.flatMap((it) => questionsIn(it).map((q) => [q.qid, { ...q, item: it.id, at: it.ts }] as const)));
}
/** One answered question, as the service keeps it (src/net/chatAnswers.ts). */
export interface Answered { qid: string; question: string; answer: string; at: number }
/** The answered questions for the panel, newest first. A review draft's answer shares the store; it is no question. */
export function answeredList(kept: readonly Answered[], mine: readonly Answered[]): Answered[] {
  const have = new Set(kept.map((a) => a.qid));
  return [...kept, ...mine.filter((a) => !have.has(a.qid))].filter((a) => Number(a.qid.split("/").at(-1)) < REVIEW_QID).sort((a, b) => b.at - a.at);
}
/** The answers the owner wrote in their own words (no option sends those words): the feed shows each as the owner's
 *  reply, under the last row that began before it. By row key, oldest first. */
export function typedReplies(rows: readonly Row[], asked: ReadonlyMap<string, Asked>, answered: readonly Answered[]): Map<string, Answered[]> {
  const out = new Map<string, Answered[]>();
  for (const a of [...answered].sort((x, y) => x.at - y.at)) {
    const q = asked.get(a.qid);
    if (!q || q.options.some((o) => o.send.trim() === a.answer.trim())) continue;
    let key: string | undefined;
    for (const r of rows) { if (r.at > a.at) break; key = r.key; }
    if (key) out.set(key, [...(out.get(key) ?? []), a]);
  }
  return out;
}

/** The pill that takes the reader back to the end. */
export const latestPill = (unseen: number): string => (unseen ? `${unseen} new ${unseen === 1 ? "message" : "messages"}` : "Latest");
