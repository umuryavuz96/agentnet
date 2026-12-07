// The Reviews page's server side: the queue of review drafts (kind review) the agents prepared, and what the owner decides on
// each: verdict, edits, skip, send back with a reason, and Post. Post is held (8 s, 15 s for a high risk review) and only then
// goes to GitHub through the gh CLI that is signed in as the owner. Undo works only inside the hold. One data model: a review is
// the Sidekick review work (drafts.ts); this file adds its queue order, its decisions (table review_state) and the post.
// Tests and checks never post to a real pull request: setGhRunner puts a fake in, AGENTNET_REVIEWS_DRY_RUN=1 records the call.
import type { Context, Hono } from "hono";
import { db } from "../../core/db";
import { problem, type Env } from "../../core/http";
import { body } from "../routes";
import { draftById, draftPatch, ownerEdit, tell, LIVE, type DraftState } from "./drafts";
import { emitWork, Refused, setStatus } from "./status";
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
export interface PostPlan { event: string; body: string; comments: PostComment[]; counts: { posted: number; left: number } }
/** What the gh runner gets: everything for one `POST repos/{repo}/pulls/{number}/reviews`. */
export interface GhCall extends PostPlan { pr: string; repo: string; number: number }
export type GhRunner = (call: GhCall) => Promise<{ url: string }>;

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
/** Only a finding the owner approved goes to GitHub: a finding the agent made starts undecided and stays out until approved. */
const posted = (f: Item) => f.post === true;

/** The pull request address split: owner/repo and number, or null when it is not a GitHub pull request. Pure. */
export function parsePr(pr: string): { repo: string; number: number } | null {
  const m = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)\/?$/.exec(pr.trim());
  return m ? { repo: m[1]!, number: Number(m[2]) } : null;
}

/** The review as GitHub gets it: the kept findings with a file and a line are inline comments, the rest go into the body. Pure. */
export const VERDICT_WORD: Record<Verdict, string> = { comment: "Comment", changes: "Request changes", approve: "Approve" };
/** The parent comment, always in this order: What, Why, Who, Findings (a count and a one-line list), Verdict. Pure. */
export function formatParent(i: { what: string; why: string; agent: string; model: string | null; verdict: Verdict; summary: string; kept: Item[]; loose: Item[] }): string {
  const where = (f: Item) => { const file = str(f.file), line = num(f.line); return file ? `${file}${line !== null ? `:${line}` : ""}` : ""; };
  const list = i.kept.map((f) => `${KIND_WORD[str(f.kind)] ?? "Note"}${where(f) ? ` ${where(f)}` : ""}`).join("; ");
  const out = [
    `**What:** ${i.what || "not stated"}`,
    `**Why:** ${i.why || "not stated"}`,
    `**Who:** ${i.agent}${i.model ? ` (${i.model})` : ""}, reviewed for the owner`,
    `**Findings:** ${i.kept.length}${list ? ` · ${list}` : ""}`,
    ...(i.loose.length ? [i.loose.map((f) => `- **${KIND_WORD[str(f.kind)] ?? "Note"}.** ${str(f.text)}`).join("\n")] : []),
    `**Verdict:** ${VERDICT_WORD[i.verdict]}${i.summary.trim() ? `. ${i.summary.trim()}` : ""}`,
  ];
  return out.join("\n\n");
}

/** The review as GitHub gets it, in one call: one parent comment, one inline comment for each approved finding that has a file and a line. Pure. */
export function buildPost(i: { pr: string; verdict: Verdict; summary: string; items: Item[]; what?: string; why?: string; agent?: string; model?: string | null }): PostPlan {
  const kept = i.items.filter(posted), lead = (f: Item) => `**${KIND_WORD[str(f.kind)] ?? "Note"}.** ${str(f.text)}`;
  const comments: PostComment[] = [], loose: Item[] = [];
  for (const f of kept) {
    const file = str(f.file), line = num(f.line);
    if (file && line !== null && line > 0) comments.push({ path: file, line, side: "RIGHT", body: lead(f) }); else loose.push(f);
  }
  const body = formatParent({ what: i.what ?? "", why: i.why ?? "", agent: i.agent ?? "agent", model: i.model ?? null, verdict: i.verdict, summary: i.summary, kept, loose });
  return { event: EVENT[i.verdict], body, comments, counts: { posted: kept.length, left: i.items.length - kept.length } };
}

// ---------- the gh runner ----------
const dryRunner: GhRunner = async (c) => ({ url: `${c.pr}#dry-run` });
/** The real call: gh signed in as the owner. Never reached in a test (AGENTNET_REVIEWS_DRY_RUN or a fake runner). */
const realRunner: GhRunner = async (c) => {
  const proc = Bun.spawn(["gh", "api", "-X", "POST", `repos/${c.repo}/pulls/${c.number}/reviews`, "--input", "-"], { stdin: new Blob([JSON.stringify({ event: c.event, body: c.body, comments: c.comments })]), stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
  if (code !== 0) throw new Error((err || out).trim().slice(0, 300) || `gh exited ${code}`);
  let url = c.pr; try { url = String(JSON.parse(out).html_url ?? c.pr); } catch { /* the review is on GitHub even when the answer is odd */ }
  return { url };
};
let runner: GhRunner | null = null;
export const setGhRunner = (r: GhRunner | null) => { runner = r; };
const runGh: GhRunner = (c) => (runner ?? (process.env.AGENTNET_REVIEWS_DRY_RUN === "1" ? dryRunner : realRunner))(c);
export const dryRun = () => runner === null && process.env.AGENTNET_REVIEWS_DRY_RUN === "1";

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
const summaryOf = (d: DraftState, r: StateRow | null) => r?.summary ?? str(meta(d).summary);
const modelOf = (agent: string) => (db().query("SELECT model FROM agents WHERE name = ?").get(agent) as { model: string | null } | null)?.model ?? null;
const planOf = (d: DraftState, r: StateRow | null, verdict = verdictOf(d, r)) => buildPost({ pr: str(meta(d).pr), verdict, summary: summaryOf(d, r), items: d.items as Item[], what: str(meta(d).what), why: str(meta(d).why), agent: d.agent, model: modelOf(d.agent) });
const dayStart = (now: number) => { const t = new Date(now); t.setHours(0, 0, 0, 0); return t.getTime(); };

/** Is this decision still in force? A review sent back comes back when the agent changed it (a newer rev). */
const sentBackNow = (d: DraftState, r: StateRow | null) => r?.decision === "sent_back" && (r.decided_rev ?? 0) >= d.rev;

export interface ReviewCard {
  id: number; agent: string; model: string | null; title: string; pr: string; repo: string | null; number: number | null; risk: Risk; riskWhy: string[];
  findings: number; unsure: number; author: string; add: number | null; del: number | null; files: number | null; ci: string | null;
  createdAt: number; skipped: boolean; preparing: string | null; status: string; hold: { until: number; ms: number } | null;
}
export interface Decided { id: number; title: string; repo: string | null; number: number | null; decision: string; event: string | null; reason: string | null; url: string | null; at: number }
export interface ReviewQueue { items: ReviewCard[]; open: number; reviewedToday: number; total: number; oldestAt: number | null; today: Decided[]; dryRun: boolean }

function cardOf(d: DraftState, r: StateRow | null): ReviewCard {
  const m = meta(d), p = parsePr(str(m.pr)), w = workById(d.id);
  return { id: d.id, agent: d.agent, model: modelOf(d.agent), title: d.title, pr: str(m.pr), repo: p?.repo ?? null, number: p?.number ?? null, risk: riskOf(d),
    riskWhy: Array.isArray(m.riskWhy) ? m.riskWhy.map(str).filter(Boolean) : [], findings: d.items.length, unsure: d.items.filter((f) => f.sure === false).length,
    author: str(m.author), add: num(m.add), del: num(m.del), files: num(m.files), ci: str(m.ci) || null, createdAt: w?.createdAt ?? d.at,
    skipped: !!r?.skipped, preparing: str(m.preparing) || null, status: d.status, hold: liveHold(d.id) };
}

/** Open reviews, risk first then oldest; what was decided today; the numbers of the header. Pure but for the reads. */
export function reviewQueue(now = Date.now()): ReviewQueue {
  ensureSchema();
  const ids = db().query("SELECT d.work_id AS id FROM work_drafts d JOIN works w ON w.id = d.work_id WHERE d.kind = 'review'").all() as { id: number }[];
  const items: ReviewCard[] = [], today: Decided[] = [], from = dayStart(now);
  for (const { id } of ids) {
    const d = draftById(id);
    if (!d) continue;
    const r = stateRow(id);
    if (r?.decision && r.at >= from && !(r.decision === "sent_back" && !sentBackNow(d, r))) {
      const call = r.call_json ? JSON.parse(r.call_json) as GhCall : null, p = parsePr(str(meta(d).pr));
      today.push({ id, title: d.title, repo: p?.repo ?? null, number: p?.number ?? null, decision: r.decision, event: call?.event ?? null, reason: r.reason, url: r.post_url, at: r.at });
    }
    if (!LIVE.includes(d.status) || sentBackNow(d, r)) continue;
    items.push(cardOf(d, r));
  }
  items.sort((a, b) => RISK_ORDER.indexOf(a.risk) - RISK_ORDER.indexOf(b.risk) || a.createdAt - b.createdAt || a.id - b.id);
  today.sort((a, b) => b.at - a.at);
  return { items, open: items.length, reviewedToday: today.length, total: today.length + items.length, oldestAt: items.length ? Math.min(...items.map((i) => i.createdAt)) : null, today, dryRun: dryRun() };
}

export interface ReviewState { verdict: Verdict; summary: string; skipped: boolean; decision: string | null; reason: string | null; url: string | null; postError: string | null; hold: { until: number; ms: number; event: string } | null }
/** `card` is the queue's row of this review: the Sidekick opens a review from its work id, without the queue. */
export interface ReviewDetail { draft: DraftState; card: ReviewCard; model: string | null; risk: Risk; state: ReviewState; preview: PostPlan }

export function reviewDetail(id: number): ReviewDetail | null {
  const d = draftById(id);
  if (!d || d.kind !== "review") return null;
  const r = stateRow(id), v = verdictOf(d, r), h = liveHold(id), decision = r?.decision === "sent_back" && !sentBackNow(d, r) ? null : r?.decision ?? null;
  return { draft: d, card: cardOf(d, r), model: modelOf(d.agent), risk: riskOf(d), preview: planOf(d, r, v),
    state: { verdict: v, summary: summaryOf(d, r), skipped: !!r?.skipped, decision, reason: decision ? r?.reason ?? null : null, url: r?.post_url ?? null, postError: r?.post_error ?? null, hold: h ? { ...h, event: EVENT[v] } : null } };
}

// ---------- owner decisions ----------
const refuse = (status: 400 | 404 | 409, message: string, extra: Record<string, unknown> = {}) => new Refused(message, status, extra);
function open(id: number): DraftState {
  const d = draftById(id);
  if (!d || d.kind !== "review") throw refuse(404, "no such review");
  if (!LIVE.includes(d.status)) throw refuse(409, `this review is ${d.status}`, { current: d.status });
  return d;
}
/** A change while a post is held would make the post differ from what the owner saw: undo the hold first. */
function idle(id: number): DraftState {
  const d = open(id);
  if (liveHold(id)) throw refuse(409, "the post is held: press Undo first", { current: "holding" });
  return d;
}
const bump = (id: number, now = Date.now()) => emitWork(id, ["review"], undefined, now);

export function setVerdict(id: number, verdict: unknown) {
  idle(id);
  if (!VERDICTS.includes(verdict as Verdict)) throw refuse(400, `verdict: one of ${VERDICTS.join(", ")}`);
  touch(id, { verdict, post_error: null }); bump(id);
}
export function setSummary(id: number, summary: unknown) {
  idle(id);
  if (typeof summary !== "string" || summary.length > 2000) throw refuse(400, "summary: text of at most 2000 characters");
  touch(id, { summary }); bump(id);
}
export function setSkipped(id: number, skipped: boolean) { idle(id); touch(id, { skipped: skipped ? 1 : 0 }); bump(id); }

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
  touch(id, { post_error: null });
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

/** Sends the review back: the reason goes to the agent as a message and the review leaves the queue until the agent changes it. */
export function sendBack(id: number, reason: unknown, text: unknown, now = Date.now()) {
  const d = idle(id), k = Number(reason), line = typeof text === "string" ? text.trim() : "";
  if (!Number.isInteger(k) || k < 1 || k > REASONS.length) throw refuse(400, "reason: 1 to 5");
  if (k === 5 && !line) throw refuse(400, "reason 5 (Other) needs one line of text");
  const why = REASONS[k - 1]! + (line ? `: ${line}` : "");
  touch(id, { decision: "sent_back", reason: REASONS[k - 1], decided_rev: d.rev + 1, post_error: null }, now);
  bump(id, now);
  const after = draftById(id)!;
  touch(id, { decided_rev: after.rev }, now);
  tell(d.agent, `[review-rejected] ${JSON.stringify({ review: id, reason: REASONS[k - 1], text: line || null })}\nThe owner sent review ${id} (${d.title}) back. Reason: ${why}. Nothing was posted. Change it with work_draft {op:"update", id:${id}}, then set ready:true.`, `review ${id}: sent back`);
}

// ---------- post ----------
export function startPost(id: number, now = Date.now()) {
  const d = idle(id), r = stateRow(id), m = meta(d);
  if (str(m.preparing)) throw refuse(409, "the agent still prepares this review", { current: "preparing" });
  const pr = parsePr(str(m.pr));
  if (!pr) throw refuse(400, "pr: the review's address is not a GitHub pull request");
  const plan = planOf(d, r);
  if (plan.event !== "APPROVE" && !plan.body && !plan.comments.length) throw refuse(400, "nothing to post: keep a finding or write a summary");
  const ms = riskOf(d) === "high" ? HOLD.high : HOLD.normal;
  touch(id, { hold_until: now + ms, hold_ms: ms, post_error: null }, now);
  timers.set(id, setTimeout(() => { void finishPost(id); }, ms));
  bump(id, now);
}
export function undoPost(id: number) {
  if (!liveHold(id)) throw refuse(409, "nothing is held: Undo works only inside the hold", { current: "idle" });
  clearTimeout(timers.get(id)); timers.delete(id);
  touch(id, { hold_until: null, hold_ms: null }); bump(id);
}
/** The hold ended: one gh call with what the owner saw. A refusal keeps the review in the queue with the error. */
export async function finishPost(id: number, now = Date.now()) {
  const held = liveHold(id);
  if (!held) return;
  timers.delete(id);
  const d = draftById(id);
  if (!d || !LIVE.includes(d.status)) { touch(id, { hold_until: null, hold_ms: null }); return; }
  const r = stateRow(id)!, pr = parsePr(str(meta(d).pr))!, plan = planOf(d, r);
  const call: GhCall = { ...plan, pr: str(meta(d).pr), repo: pr.repo, number: pr.number };
  try {
    const res = await runGh(call);
    touch(id, { hold_until: null, hold_ms: null, decision: "posted", call_json: JSON.stringify(call), post_url: res.url, post_error: null, decided_rev: d.rev });
    setStatus(id, "done", "service", "posted after its hold", Date.now(), ["review"]);
    tell(d.agent, `[review-posted] ${JSON.stringify({ review: id, event: plan.event, url: res.url })}\nThe owner posted review ${id} (${d.title}) as ${plan.event}. Nothing else to do.`, `review ${id}: posted`);
  } catch (e) {
    touch(id, { hold_until: null, hold_ms: null, post_error: (e as Error).message.slice(0, 300) });
    bump(id);
  }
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
