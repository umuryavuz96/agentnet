// The words the chat shows about an agent and its turn (agentnet-mac Sources/Chat/Header and Feed). Pure.
import { REVIEW_QID, splitBlocks, type Block, type ReviewBlock, type Verdict } from "../../chatBlocks";
import type { FeedItem, Row } from "../../chatFeed";
import type { AgentRow } from "../../net";
import { aroundTool, type HookLive } from "./hooks";
import { isDirectorName } from "../../director";

export type Tone = "muted" | "pend" | "on" | "bad";
export interface StateWord { text: string; tone: Tone; /** how long it has been working: "23 s" */ for?: string }

/** "23 s", "4 min", "2 h": how long something has run. */
export function since(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return s < 60 ? `${s} s` : s < 3600 ? `${Math.floor(s / 60)} min` : `${Math.floor(s / 3600)} h`;
}
export const isGone = (a: AgentRow | undefined): boolean => !a || a.life === "gone" || a.life === "failed";
export function stateWord(a: AgentRow | undefined, now: number): StateWord {
  if (isGone(a)) return { text: "Closed", tone: "muted" };
  if (a!.life === "starting") return { text: "Starting", tone: "pend" };
  if (a!.state === "working") return { text: a!.waitingOn ?? "Working", tone: "on", for: since(now - a!.stateSince) };
  if (a!.state === "waiting") return { text: "Needs you", tone: "pend" };
  if (a!.state === "blocked") return { text: "Blocked", tone: "bad" };
  return { text: "Idle", tone: "muted" };
}
export const toneColor = (t: Tone): string => `var(--an-${t})`;

/** The model's family, as the header chip says it: "claude-sonnet-5" is "sonnet". */
export const modelFamily = (model: string | null | undefined): string => (model ?? "").replace(/^claude-/, "").split(/[-[]/)[0] ?? "";

/** The agent's row for a name: net.agents is keyed by id, so the live one of that name wins. */
export function rowOf(agents: Record<string, AgentRow>, name: string): AgentRow | undefined {
  const all = Object.values(agents).filter((a) => a.name === name);
  return all.find((a) => a.life !== "gone") ?? all[0];
}

/** The words of an empty chat (agentnet-mac ChatEmpty.words). The director never retires. */
export function emptyWords(terminal: boolean, agent: string, gone: boolean): { title: string; line: string } {
  if (terminal) return { title: "No terminal activity yet", line: `What ${agent} types and runs shows here, live.` };
  return { title: "No messages yet", line: gone && !isDirectorName(agent) ? `${agent} is retired and left no messages.` : `Write below to message ${agent}.` };
}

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
export interface Activity { kind?: string; text: string; since: number; /** kind hook */ hook?: HookLive }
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
  const what = a.hook ? `hook ${a.hook.names[0] ?? a.hook.event}${a.hook.names.length > 1 ? ` +${a.hook.names.length - 1}` : ""}` : a.text;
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

/** One review draft block's place in the chat. A draft updates in place: the first block of a pull request is the card
 *  and shows the newest version; each later one is a line that points to it. A posted block ends the draft. */
export interface ReviewView {
  /** this block is the card; false: the line that points to it */ card: boolean;
  /** the block id of the card */ home: string;
  /** the version this place shows (the card: the newest) and its block id */ block: ReviewBlock; qid: string; v: number;
  /** how many findings the version before it had */ was: number | null;
  /** the owner's tapped answer to that version */ tapped?: string;
}
export function reviewViews(items: readonly FeedItem[], answers: Readonly<Record<string, string>>): Map<string, ReviewView> {
  type Version = { block: ReviewBlock; qid: string };
  const drafts: Version[][] = [], open = new Map<string, Version[]>();
  for (const it of items) {
    if (it.kind !== "assistant" || !it.text?.includes("```ui")) continue;
    let n = REVIEW_QID;
    for (const s of splitBlocks(it.text)) {
      if (s.kind !== "ui") continue;
      for (const block of s.blocks) {
        if (block.type !== "review") continue;
        const key = block.id ?? block.pr;
        let d = open.get(key);
        if (!d) { drafts.push((d = [])); open.set(key, d); }
        d.push({ block, qid: `${it.id}/${n++}` });
        if (block.state === "posted") open.delete(key);
      }
    }
  }
  const out = new Map<string, ReviewView>();
  for (const d of drafts) {
    const home = d[0]!.qid;
    d.forEach((x, i) => {
      const card = i === 0, k = card ? d.length - 1 : i, shown = d[k]!, before = d[k - 1];
      out.set(x.qid, { card, home, ...shown, v: shown.block.version ?? k + 1, was: before ? before.block.findings?.length ?? 0 : null, tapped: answers[shown.qid] });
    });
  }
  return out;
}

export const VERDICT_WORD: Record<Verdict, string> = { comment: "Comment", changes: "Request changes", approve: "Approve" };
const SKIP = "Skip this review: post nothing.", CHANGE = "Change the draft and send it again, post nothing yet: ";
const ANSWER_MAX = 2000; // what the service takes (src/net/chatAnswers.ts)
/** A finding as a reply names it: "2 (a.ts:31)"; `short`: its number alone. */
const named = (b: ReviewBlock, i: number, short: boolean) => { const f = b.findings![i]!; return f.file && !short ? `${i + 1} (${f.file}${f.line ? ":" + f.line : ""})` : `${i + 1}`; };
/** The words a review draft sends back. `off`: the findings the owner unticked, by their place. */
export function reviewReply(b: ReviewBlock, off: ReadonlySet<number>, act: Verdict | "skip" | { change: string }, short = false): string {
  if (act === "skip") return SKIP;
  const all = (b.findings ?? []).map((_, i) => i), on = all.filter((i) => !off.has(i)), out = all.filter((i) => off.has(i));
  const left = out.length ? ` Leave out: ${out.map((i) => named(b, i, short)).join(", ")}.` : "";
  const post = !all.length ? "" : on.length ? ` Post these findings: ${on.map((i) => named(b, i, short)).join(", ")}.` : " Post no findings.";
  const words = typeof act === "object" ? CHANGE + act.change.trim() + (left ? `\nUnticked findings.${left}` : "") : `Post the review as "${VERDICT_WORD[act]}".${post}${left}`;
  return words.length > ANSWER_MAX && !short ? reviewReply(b, off, act, true) : words;
}
/** What a sent reply was: skip, the owner's change in their words, or the verdict. */
export function reviewSent(answer: string): { kind: "skip" } | { kind: "change"; text: string } | { kind: "verdict"; word: string } {
  if (answer === SKIP) return { kind: "skip" };
  if (answer.startsWith(CHANGE)) return { kind: "change", text: answer.slice(CHANGE.length).split("\nUnticked findings.")[0]! };
  return { kind: "verdict", word: /^Post the review as "([^"]+)"/.exec(answer)?.[1] ?? answer };
}
/** "1 bug, 2 questions, 1 nit · 3 will be posted" */
export function reviewCount(b: ReviewBlock, off: ReadonlySet<number>): string {
  const f = b.findings ?? [];
  if (!f.length) return "No findings";
  const parts = (["bug", "question", "nit"] as const).map((k) => { const n = f.filter((x) => x.kind === k).length; return n ? `${n} ${k}${n > 1 ? "s" : ""}` : ""; }).filter(Boolean);
  return `${parts.join(", ")} · ${f.filter((_, i) => !off.has(i)).length} will be posted`;
}

/** The pill that takes the reader back to the end. */
export const latestPill = (unseen: number): string => (unseen ? `${unseen} new ${unseen === 1 ? "message" : "messages"}` : "Latest");
