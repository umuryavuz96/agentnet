// The owner's tap on a `choices` question in a chat reply (docs/CHAT-UI-BLOCKS.md). It is not an owner prompt: it rides to
// the agent's plugin on its long-poll (`answers` in the /poll answer) and the plugin hands it to the model as a delivery,
// so the chat shows no owner bubble. The row also keeps the question answered in the chat after a reload or a restart.
// Only a plugin that said hello with caps "ui-answer" takes answers; for any other the page sends the pick as a prompt, as before.
// An answer is handed out again until the plugin acks it (POST /ack {answers}). One question takes one answer.
import { db, schema } from "../core/db";

export interface ChatAnswer { qid: string; question: string; answer: string }
/** `<feed item id>/<which choices block of that reply>` */
export const QID_RE = /^[\w:.-]{1,100}\/\d{1,2}$/;
export const QUESTION_MAX = 600, ANSWER_TEXT_MAX = 2_000;
const KEEP = 500;

let registered = false;
export function ensureAnswers() {
  if (registered) return; registered = true;
  schema(
    `CREATE TABLE IF NOT EXISTS chat_answers (id INTEGER PRIMARY KEY AUTOINCREMENT, agent TEXT NOT NULL, qid TEXT NOT NULL, question TEXT NOT NULL,
       answer TEXT NOT NULL, at INTEGER NOT NULL, delivered_at INTEGER, UNIQUE (agent, qid))`,
  );
}

const capable = new Set<string>(); // agent names whose plugin said hello with caps "ui-answer"
export const setAnswerCapable = (name: string, on: boolean) => { if (on) capable.add(name); else capable.delete(name); };
export const answerCapable = (name: string) => capable.has(name);

const subs = new Map<string, Set<() => void>>();
export function onAnswers(name: string, f: () => void): () => void {
  const set = subs.get(name) ?? subs.set(name, new Set()).get(name)!;
  set.add(f);
  return () => { set.delete(f); if (!set.size) subs.delete(name); };
}

/** False: this question has its answer already. */
export function addAnswer(name: string, a: ChatAnswer, now = Date.now()): boolean {
  ensureAnswers();
  const r = db().run("INSERT OR IGNORE INTO chat_answers (agent, qid, question, answer, at) VALUES (?, ?, ?, ?, ?)", [name, a.qid, a.question, a.answer, now]);
  if (!r.changes) return false;
  for (const f of subs.get(name) ?? []) f();
  return true;
}
/** What the chat marks: question id -> the chosen answer. */
export function answersOf(name: string): Record<string, string> {
  ensureAnswers();
  const rows = db().query("SELECT qid, answer FROM chat_answers WHERE agent = ? ORDER BY id DESC LIMIT ?").all(name, KEEP) as { qid: string; answer: string }[];
  return Object.fromEntries(rows.map((r) => [r.qid, r.answer]));
}
/** The answered questions with their words and time, newest first. `since`: this agent's spawn time. */
export function answeredOf(name: string, since = 0): (ChatAnswer & { at: number })[] {
  ensureAnswers();
  return db().query("SELECT qid, question, answer, at FROM chat_answers WHERE agent = ? AND at >= ? ORDER BY id DESC LIMIT ?").all(name, since, KEEP) as (ChatAnswer & { at: number })[];
}
/** The words the model reads. */
export const answerText = (a: ChatAnswer) =>
  `The owner answered your question in the agentnet chat. This is the owner's own pick: go on with it.\nQuestion (id ${a.qid}): ${JSON.stringify(a.question)}\nAnswer: ${JSON.stringify(a.answer)}`;
/** The answers the agent's plugin has not acked. `since`: this agent's spawn time, so an earlier namesake's answer never reaches it. */
export function answersDue(name: string, since = 0): { id: number; text: string }[] {
  if (!capable.has(name)) return [];
  ensureAnswers();
  const rows = db().query("SELECT id, qid, question, answer FROM chat_answers WHERE agent = ? AND delivered_at IS NULL AND at >= ? ORDER BY id").all(name, since) as (ChatAnswer & { id: number })[];
  return rows.map((r) => ({ id: r.id, text: answerText(r) }));
}
export function ackAnswers(name: string, ids: number[], now = Date.now()) {
  ensureAnswers();
  for (const id of ids) db().run("UPDATE chat_answers SET delivered_at = ? WHERE id = ? AND agent = ? AND delivered_at IS NULL", [now, id, name]);
}
/** Tests only. */
export function answersReset() { capable.clear(); subs.clear(); }
