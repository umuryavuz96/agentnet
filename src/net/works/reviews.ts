// The Reviews page's server side: the queue of review drafts (kind review) the agents prepared, and what the owner decides on
// each: verdict, edits, skip, send back with a reason, and the send. The send is held (8 s, 15 s for a high risk review) and only
// then goes to the owning agent as one [draft-action] with the final answer; the agent posts it and reports the result. This
// service posts nothing. Undo works only inside the hold. One data model: a review is the Sidekick review work (drafts.ts); this
// file adds its queue order, its decisions (table review_state) and the final answer.
import type { Context, Hono } from "hono";
import { db } from "../../core/db";
import { problem, type Env } from "../../core/http";
import { body } from "../routes";
import { draftById, draftPatch, ownerEdit, registerFinal, startAction, tell, LIVE, type DraftState } from "./drafts";
import { emitWork, Refused, workHead } from "./status";
import { addWorksDdl } from "./schema";
import { ensureSchema, workById } from "./store";

export const REVIEW_DDL = [
  `CREATE TABLE IF NOT EXISTS review_state (work_id INTEGER PRIMARY KEY, skipped INTEGER NOT NULL DEFAULT 0, verdict TEXT, summary TEXT, decision TEXT, reason TEXT, decided_rev INTEGER,
     hold_until INTEGER, hold_ms INTEGER, call_json TEXT, post_url TEXT, post_error TEXT, at INTEGER NOT NULL)`,
];
addWorksDdl(...REVIEW_DDL);

export const RISK_ORDER = ["high", "medium", "low"] as const;
export type Risk = (typeof RISK_ORDER)[number];
export type Verdict = "comment" | "changes" | "approve";
const EVENT: Record<Verdict, string> = { comment: "COMMENT", changes: "REQUEST_CHANGES", approve: "APPROVE" };
const VERDICTS = Object.keys(EVENT) as Verdict[];
/** Why a review goes back to the agent: keys 1 to 5 on the page. */
export const REASONS = ["Wrong", "Missed something", "Too picky", "Wrong verdict", "Other"] as const;
const KIND_WORD: Record<string, string> = { bug: "Bug", question: "Question", nit: "Nit" };

type Item = Record<string, unknown> & { id: string };
export interface PostComment { path: string; line: number; side: "RIGHT"; body: string }
/** The owner's final answer: what the agent posts, exactly. `counts` is for the card only. */
export interface PostFinal { event: string; pr: string; head: string | null; body: string; comments: PostComment[] }
export type PostPlan = PostFinal & { counts: { posted: number; left: number } };

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
/** Only a finding the owner approved goes to GitHub: a finding the agent made starts undecided and stays out until approved. */
const posted = (f: Item) => f.post === true;

/** The pull request address split: owner/repo and number, or null when it is not a GitHub pull request. Pure. */
export function parsePr(pr: string): { repo: string; number: number } | null {
  const m = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)\/?$/.exec(pr.trim());
  return m ? { repo: m[1]!, number: Number(m[2]) } : null;
}

export const VERDICT_WORD: Record<Verdict, string> = { comment: "Comment", changes: "Request changes", approve: "Approve" };

/** The final answer: an approved finding with a file and a line is an inline comment in its own words; the others follow the
 *  summary as plain paragraphs. No heading, no prefix, no name is added. Pure. */
export function buildPost(i: { pr: string; head: string | null; verdict: Verdict; summary: string; items: Item[] }): PostPlan {
  const kept = i.items.filter(posted), comments: PostComment[] = [], loose: string[] = [];
  for (const f of kept) {
    const file = str(f.file), line = num(f.line), text = typeof f.text === "string" ? f.text : "";
    if (file && line !== null && line > 0) comments.push({ path: file, line, side: "RIGHT", body: text }); else loose.push(text);
  }
  return { event: EVENT[i.verdict], pr: i.pr, head: i.head, body: [i.summary, ...loose].filter((t) => t.trim()).join("\n\n"), comments, counts: { posted: kept.length, left: i.items.length - kept.length } };
}

let HOLD = { normal: 8000, high: 15000 };
/** Tests shorten the hold. */
export const setHold = (h: { normal: number; high: number }) => { HOLD = h; };

// ---------- state ----------
interface StateRow { work_id: number; skipped: number; verdict: string | null; summary: string | null; decision: string | null; reason: string | null; decided_rev: number | null; hold_until: number | null; hold_ms: number | null; call_json: string | null; post_url: string | null; post_error: string | null; at: number }
const stateRow = (id: number): StateRow | null => { ensureSchema(); return db().query("SELECT * FROM review_state WHERE work_id = ?").get(id) as StateRow | null; };
function touch(id: number, set: Record<string, unknown>, now = Date.now()) {
  ensureSchema();
  db().run("INSERT OR IGNORE INTO review_state (work_id, at) VALUES (?, ?)", [id, now]);
  const keys = Object.keys(set);
  if (keys.length) db().run(`UPDATE review_state SET ${keys.map((k) => `${k} = ?`).join(", ")}, at = ? WHERE work_id = ?`, [...keys.map((k) => set[k] as never), now, id]);
}
const timers = new Map<number, ReturnType<typeof setTimeout>>();
/** A hold lives in memory as well as in the table: a service that restarted lost its timer, so its held post is cancelled, never sent late. */
function liveHold(id: number): { until: number; ms: number } | null {
  const r = stateRow(id);
  if (!r?.hold_until) return null;
  if (!timers.has(id)) { touch(id, { hold_until: null, hold_ms: null }); return null; }
  return { until: r.hold_until, ms: r.hold_ms ?? 0 };
}

const meta = (d: DraftState) => d.meta;
const riskOf = (d: DraftState): Risk => (RISK_ORDER as readonly string[]).includes(str(meta(d).risk)) ? str(meta(d).risk) as Risk : "low";
const verdictOf = (d: DraftState, r: StateRow | null): Verdict => (VERDICTS.includes(r?.verdict as Verdict) ? r!.verdict as Verdict : VERDICTS.includes(str(meta(d).suggested) as Verdict) ? str(meta(d).suggested) as Verdict : "comment");
const summaryOf = (d: DraftState, r: StateRow | null) => r?.summary ?? (typeof meta(d).summary === "string" ? meta(d).summary as string : "");
const modelOf = (agent: string) => (db().query("SELECT model FROM agents WHERE name = ?").get(agent) as { model: string | null } | null)?.model ?? null;
const planOf = (d: DraftState, r: StateRow | null, verdict = verdictOf(d, r)) => buildPost({ pr: str(meta(d).pr), head: str(meta(d).head) || null, verdict, summary: summaryOf(d, r), items: d.items as Item[] });
/** The actions that post: the hold's end sends `done`; an agent's own button may name the verdict, and then it wins. */
const posts = (action: string) => action === "done" || VERDICTS.includes(action as Verdict);
const finalOf = (d: DraftState, action: string): PostFinal => {
  const r = stateRow(d.id), { counts: _, ...final } = planOf(d, r, VERDICTS.includes(action as Verdict) ? action as Verdict : verdictOf(d, r));
  return final;
};
registerFinal("review", {
  // a send-back ends for good here: the owner's next edit moves the status off waiting and must not bring it back
  ready: (id) => { if (stateRow(id)?.decision === "sent_back") touch(id, { decision: null, reason: null }); },
  final: finalOf,
  todo: (d, action) => (posts(action) ? `Post one review on ${str(meta(d).pr)} with exactly the event, body and comments of \`final\`, with your review skill. Add no text. If \`final.head\` is set and the pull request's head is not that commit, do not post: report state "failed" with that note, then update the card with work_draft {op:"update", id:${d.id}, ...}. After the post call work_draft {op:"result", id:${d.id}, action:"${action}", state:"done"|"failed", note:"<review URL>"}.` : null),
});
const dayStart = (now: number) => { const t = new Date(now); t.setHours(0, 0, 0, 0); return t.getTime(); };

/** Is a send-back still in force? The review comes back when the agent sets its new revision ready. */
const sentBackNow = (d: DraftState, r: StateRow | null) => r?.decision === "sent_back" && d.status !== "waiting";

interface Outcome { decision: "posted" | "sent_back"; event: string | null; reason: string | null; url: string | null; at: number }
/** What was decided on a review, or null. Posted is the agent's result `done` of a posting action; its address is the first https
 *  address of the note. A row of the earlier service-side post keeps its own record. */
function outcomeOf(d: DraftState, r: StateRow | null): Outcome | null {
  if (r?.decision === "posted") return { decision: "posted", event: r.call_json ? (JSON.parse(r.call_json) as PostFinal).event : null, reason: null, url: r.post_url, at: r.at };
  if (d.status === "done" && d.run && posts(d.run.action)) return { decision: "posted", event: finalOf(d, d.run.action).event, reason: null, url: /https:\/\/[^\s<>"')\]]+/.exec(d.run.note ?? "")?.[0] ?? null, at: d.run.at };
  return sentBackNow(d, r) ? { decision: "sent_back", event: null, reason: r!.reason, url: null, at: r!.at } : null;
}

export interface ReviewCard {
  id: number; agent: string; model: string | null; title: string; pr: string; repo: string | null; number: number | null; risk: Risk; riskWhy: string[];
  findings: number; unsure: number; author: string; add: number | null; del: number | null; files: number | null; ci: string | null;
  createdAt: number; skipped: boolean; preparing: string | null; dryRun: boolean; status: string; hold: { until: number; ms: number } | null;
}
export interface Decided { id: number; title: string; repo: string | null; number: number | null; decision: string; event: string | null; reason: string | null; url: string | null; at: number }
export interface ReviewQueue { items: ReviewCard[]; open: number; reviewedToday: number; total: number; oldestAt: number | null; today: Decided[] }

function cardOf(d: DraftState, r: StateRow | null): ReviewCard {
  const m = meta(d), p = parsePr(str(m.pr)), w = workById(d.id);
  return { id: d.id, agent: d.agent, model: modelOf(d.agent), title: d.title, pr: str(m.pr), repo: p?.repo ?? null, number: p?.number ?? null, risk: riskOf(d),
    riskWhy: Array.isArray(m.riskWhy) ? m.riskWhy.map(str).filter(Boolean) : [], findings: d.items.length, unsure: d.items.filter((f) => f.sure === false).length,
    author: str(m.author), add: num(m.add), del: num(m.del), files: num(m.files), ci: str(m.ci) || null, createdAt: w?.createdAt ?? d.at,
    skipped: !!r?.skipped, preparing: str(m.preparing) || null, dryRun: m.dryRun === true, status: d.status, hold: liveHold(d.id) };
}

/** Open reviews, risk first then oldest; what was decided today; the numbers of the header. Pure but for the reads. */
export function reviewQueue(now = Date.now()): ReviewQueue {
  ensureSchema();
  const ids = db().query("SELECT d.work_id AS id FROM work_drafts d JOIN works w ON w.id = d.work_id WHERE d.kind = 'review'").all() as { id: number }[];
  const items: ReviewCard[] = [], today: Decided[] = [], from = dayStart(now);
  for (const { id } of ids) {
    const d = draftById(id);
    if (!d) continue;
    const r = stateRow(id), o = outcomeOf(d, r);
    if (o && o.at >= from) {
      const p = parsePr(str(meta(d).pr));
      today.push({ id, title: d.title, repo: p?.repo ?? null, number: p?.number ?? null, ...o });
    }
    // an acting review stays listed: it waits for the agent's result
    if (!(LIVE.includes(d.status) || d.status === "acting") || sentBackNow(d, r)) continue;
    items.push(cardOf(d, r));
  }
  items.sort((a, b) => RISK_ORDER.indexOf(a.risk) - RISK_ORDER.indexOf(b.risk) || a.createdAt - b.createdAt || a.id - b.id);
  today.sort((a, b) => b.at - a.at);
  return { items, open: items.filter((i) => i.status !== "acting").length, reviewedToday: today.length, total: today.length + items.length, oldestAt: items.length ? Math.min(...items.map((i) => i.createdAt)) : null, today };
}

export interface ReviewState { verdict: Verdict; summary: string; skipped: boolean; decision: string | null; reason: string | null; url: string | null; postError: string | null; hold: { until: number; ms: number; event: string } | null }
/** `card` is the queue's row of this review: the Sidekick opens a review from its work id, without the queue. */
export interface ReviewDetail { draft: DraftState; card: ReviewCard; model: string | null; risk: Risk; state: ReviewState; preview: PostPlan }

export function reviewDetail(id: number): ReviewDetail | null {
  const d = draftById(id);
  if (!d || d.kind !== "review") return null;
  const r = stateRow(id), v = verdictOf(d, r), h = liveHold(id), o = outcomeOf(d, r);
  // a failed result keeps the card, with the agent's note as the error
  const postError = d.status === "failed" ? d.run?.note || workHead(id)?.statusReason || "the agent reported a failure" : null;
  return { draft: d, card: cardOf(d, r), model: modelOf(d.agent), risk: riskOf(d), preview: planOf(d, r, v),
    state: { verdict: v, summary: summaryOf(d, r), skipped: !!r?.skipped, decision: o?.decision ?? null, reason: o?.reason ?? null, url: o?.url ?? null, postError, hold: h ? { ...h, event: EVENT[v] } : null } };
}

// ---------- owner decisions ----------
const refuse = (status: 400 | 404 | 409, message: string, extra: Record<string, unknown> = {}) => new Refused(message, status, extra);
function open(id: number): DraftState {
  const d = draftById(id);
  if (!d || d.kind !== "review") throw refuse(404, "no such review");
  if (!LIVE.includes(d.status)) throw refuse(409, `this review is ${d.status}`, { current: d.status });
  return d;
}
/** A change while a send is held would make it differ from what the owner saw: undo the hold first. */
function idle(id: number): DraftState {
  const d = open(id);
  if (liveHold(id)) throw refuse(409, "the post is held: press Undo first", { current: "holding" });
  return d;
}
const bump = (id: number, now = Date.now()) => emitWork(id, ["review"], undefined, now);

export function setVerdict(id: number, verdict: unknown) {
  idle(id);
  if (!VERDICTS.includes(verdict as Verdict)) throw refuse(400, `verdict: one of ${VERDICTS.join(", ")}`);
  touch(id, { verdict }); bump(id);
}
export function setSummary(id: number, summary: unknown) {
  idle(id);
  if (typeof summary !== "string" || summary.length > 2000) throw refuse(400, "summary: text of at most 2000 characters");
  touch(id, { summary }); bump(id);
}
/** Skip tells the agent once, as an asking action: the draft stays open. */
export function setSkipped(id: number, skipped: boolean) {
  const d = idle(id), was = !!stateRow(id)?.skipped;
  touch(id, { skipped: skipped ? 1 : 0 });
  if (skipped && !was) startAction(d, { id: "skip", label: "Skip" }, "I skip this review for now.", "Post nothing and change nothing. Do not report a result: the draft stays open.");
  else bump(id);
}

/** Keep, drop or edit one finding. A text edit keeps the agent's words in `was`. */
export function editFinding(id: number, key: string, p: { text?: unknown; post?: unknown }) {
  const d = idle(id), f = d.items.find((i) => i.id === key);
  if (!f) throw refuse(404, `no finding ${key}`);
  const fields: Record<string, unknown> = {};
  if (typeof p.post === "boolean") fields.post = p.post;
  if (typeof p.text === "string") {
    if (!p.text.trim() || p.text.length > 2000) throw refuse(400, "text: 1 to 2000 characters");
    fields.text = p.text.trim();
    if (f.was === undefined) fields.was = f.text;
  }
  if (!Object.keys(fields).length) throw refuse(400, "text or post");
  ownerEdit(d, { items: draftPatch(d.items, { op: "set", key, fields }), meta: d.meta, body: d.body }, key, fields);
}
/** The owner's message about one finding goes to the agent; the last one stays on the finding so the page can show it. */
export function commentFinding(id: number, key: string, text: unknown, now = Date.now()) {
  const d = idle(id), f = d.items.find((i) => i.id === key), t = typeof text === "string" ? text.trim() : "";
  if (!f) throw refuse(404, `no finding ${key}`);
  if (!t || t.length > 1000) throw refuse(400, "text: 1 to 1000 characters");
  ownerEdit(d, { items: draftPatch(d.items, { op: "set", key, fields: { asked: t } }), meta: d.meta, body: d.body }, key, { asked: t });
  tell(d.agent, `[review-finding-comment] ${JSON.stringify({ review: id, finding: key, text: t })}\nThe owner wrote about finding ${key} of review ${id} (${d.title}): ${t}\nAnswer it by changing the review with work_draft {op:"update", id:${id}}.`, `review ${id}: finding ${key}`);
  void now;
}
export function addFinding(id: number, p: Record<string, unknown>) {
  const d = idle(id), text = str(p.text);
  if (!text || text.length > 2000) throw refuse(400, "text: 1 to 2000 characters");
  if (!KIND_WORD[str(p.kind)]) throw refuse(400, "kind: bug, question or nit");
  let n = d.items.length + 1; const have = new Set(d.items.map((i) => i.id)); while (have.has(`o${n}`)) n++;
  const f: Item = { id: `o${n}`, kind: str(p.kind), text, sure: true, post: true, by: "owner", ...(str(p.file) ? { file: str(p.file) } : {}), ...(num(p.line) !== null ? { line: Math.trunc(num(p.line)!) } : {}) };
  ownerEdit(d, { items: [...d.items, f], meta: d.meta, body: d.body }, f.id, f);
  return f.id;
}

/** Sends the review back: the reason goes to the agent as an asking action and the review leaves the queue until the agent
 *  sets a new revision ready. */
export function sendBack(id: number, reason: unknown, text: unknown, now = Date.now()) {
  const d = idle(id), k = Number(reason), line = typeof text === "string" ? text.trim() : "";
  if (!Number.isInteger(k) || k < 1 || k > REASONS.length) throw refuse(400, "reason: 1 to 5");
  if (k === 5 && !line) throw refuse(400, "reason 5 (Other) needs one line of text");
  touch(id, { decision: "sent_back", reason: REASONS[k - 1] }, now);
  startAction(d, { id: "reject", label: "Reject" }, REASONS[k - 1]! + (line ? `: ${line}` : ""));
}

// ---------- the send ----------
export function startPost(id: number, now = Date.now()) {
  const d = idle(id), r = stateRow(id), m = meta(d);
  if (m.dryRun === true) throw refuse(409, "this review is a dry run: nothing is posted", { current: "dryRun" });
  if (str(m.preparing)) throw refuse(409, "the agent still prepares this review", { current: "preparing" });
  if (!parsePr(str(m.pr))) throw refuse(400, "pr: the review's address is not a GitHub pull request");
  const plan = planOf(d, r);
  if (plan.event !== "APPROVE" && !plan.body && !plan.comments.length) throw refuse(400, "nothing to post: keep a finding or write a summary");
  const ms = riskOf(d) === "high" ? HOLD.high : HOLD.normal;
  touch(id, { hold_until: now + ms, hold_ms: ms }, now);
  timers.set(id, setTimeout(() => finishPost(id), ms));
  bump(id, now);
}
export function undoPost(id: number) {
  if (!liveHold(id)) throw refuse(409, "nothing is held: Undo works only inside the hold", { current: "idle" });
  clearTimeout(timers.get(id)); timers.delete(id);
  touch(id, { hold_until: null, hold_ms: null }); bump(id);
}
/** The hold ended: the owning agent gets what the owner saw. */
export function finishPost(id: number) {
  if (!liveHold(id)) return;
  timers.delete(id);
  touch(id, { hold_until: null, hold_ms: null, decision: null, reason: null });
  const d = draftById(id);
  if (d && LIVE.includes(d.status)) startAction(d, { id: "done", label: VERDICT_WORD[verdictOf(d, stateRow(id))] });
}

// ---------- routes ----------
const TITLES = { 400: "Bad Request", 403: "Forbidden", 404: "Not Found", 409: "Conflict" } as const;
const fail = (c: Context, e: unknown) => (e instanceof Refused ? problem(c, e.status, TITLES[e.status], e.message, e.extra) : Promise.reject(e));

export function reviewRoutes(api: Hono<Env>) {
  const P = "/agentnet-panel/reviews", idOf = (c: Context) => Number(c.req.param("id"));
  const answer = (c: Context, id: number) => c.json(reviewDetail(id));
  api.get(P, (c) => c.json(reviewQueue()));
  api.get(`${P}/:id{[0-9]+}`, (c) => { const d = reviewDetail(idOf(c)); return d ? c.json(d) : problem(c, 404, "Not Found", "no such review"); });
  const act = (path: string, method: "post" | "patch", run: (id: number, b: Record<string, unknown>, c: Context) => void) =>
    api[method](`${P}/:id{[0-9]+}${path}`, async (c) => { try { const b = await body(c); run(idOf(c), b, c); return answer(c, idOf(c)); } catch (e) { return fail(c, e); } });
  act("/verdict", "post", (id, b) => setVerdict(id, b.verdict));
  act("/summary", "post", (id, b) => setSummary(id, b.summary));
  act("/skip", "post", (id, b) => setSkipped(id, b.skipped !== false));
  act("/reject", "post", (id, b) => sendBack(id, b.reason, b.text));
  act("/post", "post", (id) => startPost(id));
  act("/undo", "post", (id) => undoPost(id));
  act("/finding", "post", (id, b) => { addFinding(id, b); });
  act("/finding/:key/comment", "post", (id, b, c) => commentFinding(id, c.req.param("key") ?? "", b.text));
  act("/finding/:key", "patch", (id, b, c) => editFinding(id, c.req.param("key") ?? "", b));
}
