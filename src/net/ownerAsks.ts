// Owner goals ledger (docs/internal/SPEC-asks-ledger.md). The owner's messages (main bot and voice transcripts, read from files named in
// config/owner-sources.json) become goals; the plan steps of the jobs that work on a goal become its items; an item closes only with
// verified proof, a goal when all its items are closed. A one-minute tick links, syncs, pings root about unlinked goals and runs the stall
// ladder (agent 45 min, root 90, owner 135). Off unless AGENTNET_OWNER_ASKS=1 and the config file exists. The only model calls are the
// classify call per owner message and one coverage call per goal (claude -p --model haiku on the subscription, redacted, capped per day).
import { held } from "../core/slowLog";
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, openSync, readSync, closeSync, writeFileSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import { basename, join } from "node:path";
import { Glob } from "bun";
import { dir } from "../core/config";
import { db, schema } from "../core/db";
import { logEvent } from "../core/logger";
import { redactText } from "./bgsum";
import { currentJob, jobsOf, openJob, type Evidence, type Job } from "./jobs";
import { ensureArtifactSchema, rebindJob, workEvent } from "./artifacts/bind";
import { checksResult, refusal } from "./leads";
import { sortOnFirstLink } from "./projects";
import { keyAnchor, keyWork } from "./works/anchors";
import { anchorWork } from "./works/store";
import { lightModel } from "./routing";
import { isDirector, isLead, stays } from "./roles";
import { ADMIN, byName, enqueueMessage, resolveTo, type AgentRow } from "./routes";
import { ensureSchema as storeSchema, get, live, type Snapshot } from "./store";

export const ownerAsksOn = () => process.env.AGENTNET_OWNER_ASKS === "1";
export const OWNER_DDL = [
  `CREATE TABLE IF NOT EXISTS owner_msgs (source TEXT NOT NULL, msg_id TEXT NOT NULL, ts INTEGER NOT NULL, text TEXT NOT NULL, kind TEXT, goal_id INTEGER,
     tokens INTEGER, about TEXT, at INTEGER NOT NULL, files_json TEXT, PRIMARY KEY (source, msg_id))`,
  `CREATE TABLE IF NOT EXISTS owner_goals (id INTEGER PRIMARY KEY AUTOINCREMENT, source TEXT NOT NULL, msg_id TEXT NOT NULL, text TEXT NOT NULL,
     status TEXT NOT NULL DEFAULT 'open', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, done_at INTEGER, stuck_level INTEGER NOT NULL DEFAULT 0,
     level_at INTEGER, unlinked_pinged INTEGER NOT NULL DEFAULT 0, dup_of INTEGER, coverage TEXT, coverage_at INTEGER, note TEXT, drop_reason TEXT, title TEXT,
     description TEXT, title_by TEXT, desc_at INTEGER, desc_due INTEGER NOT NULL DEFAULT 0, parent_id INTEGER, team TEXT, verify_fails INTEGER NOT NULL DEFAULT 0, kind TEXT)`, // parent_id: the work a ticket belongs to, team: its sub-team, verify_fails: failed verifies (lead-layer spec 3.2, 3.5); kind: 'project' or null (works-projects spec 2)
  `CREATE TABLE IF NOT EXISTS owner_links (goal_id INTEGER NOT NULL, agent_id TEXT NOT NULL, agent TEXT NOT NULL, job_id INTEGER NOT NULL, how TEXT NOT NULL,
     at INTEGER NOT NULL, PRIMARY KEY (goal_id, agent_id, job_id))`,
  `CREATE TABLE IF NOT EXISTS owner_items (id INTEGER PRIMARY KEY AUTOINCREMENT, goal_id INTEGER NOT NULL, origin TEXT NOT NULL, text TEXT NOT NULL,
     agent_id TEXT, agent TEXT, job_id INTEGER, step_n INTEGER, status TEXT NOT NULL DEFAULT 'open', proof TEXT, mark TEXT, at INTEGER NOT NULL,
     done_at INTEGER, drop_reason TEXT)`,
  "CREATE INDEX IF NOT EXISTS owner_items_goal ON owner_items (goal_id, id)",
  "CREATE UNIQUE INDEX IF NOT EXISTS owner_items_step ON owner_items (goal_id, agent_id, job_id, step_n) WHERE step_n IS NOT NULL",
  // the goal as a chain of the owner's messages: one row per message, role ask | detail | approval | correction
  `CREATE TABLE IF NOT EXISTS owner_goal_msgs (goal_id INTEGER NOT NULL, source TEXT NOT NULL, msg_id TEXT NOT NULL, role TEXT NOT NULL, at INTEGER NOT NULL,
     PRIMARY KEY (source, msg_id))`,
  "CREATE INDEX IF NOT EXISTS owner_goal_msgs_goal ON owner_goal_msgs (goal_id, at)",
  // two goals that belong together, one row a pair (goal_a < goal_b): related = other work on the same app or feature, or one builds on
  // the other (the classify call, root's `goal relate`); duplicate = the same work, one merged into the other (dup_of)
  `CREATE TABLE IF NOT EXISTS goal_relations (goal_a INTEGER NOT NULL, goal_b INTEGER NOT NULL, kind TEXT NOT NULL, by TEXT NOT NULL, at INTEGER NOT NULL,
     PRIMARY KEY (goal_a, goal_b))`,
  "CREATE INDEX IF NOT EXISTS goal_relations_b ON goal_relations (goal_b)",
  // projects (works-projects spec 2): a folder belongs to one project; each move of a goal to a project (or to none) is one row, by 'sort' or by a person
  "CREATE TABLE IF NOT EXISTS project_folders (path TEXT PRIMARY KEY, project_id INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS project_moves (goal INTEGER, project INTEGER, at INTEGER, by TEXT)",
  "CREATE INDEX IF NOT EXISTS project_moves_goal ON project_moves (goal, at)",
];

let ddl = false;
/** Tests: register the tables again on the next ensureSchema (a fresh database). */
export const _resetSchema = () => { ddl = false; };
/** The store tables plus ours, registered on first use only (importing must never add tables: store.ts note). */
export function ensureSchema() {
  storeSchema(); if (ddl) return; ddl = true; schema(...OWNER_DDL);
  const d = db();
  if (!(d.query("PRAGMA table_info(owner_msgs)").all() as { name: string }[]).some((c) => c.name === "files_json")) d.run("ALTER TABLE owner_msgs ADD COLUMN files_json TEXT"); // a table made before the column
  // the goal's short title and description (the light model's, or root's title) and when the model must write them again
  const have = new Set((d.query("PRAGMA table_info(owner_goals)").all() as { name: string }[]).map((c) => c.name));
  for (const [c, t] of [["title", "TEXT"], ["description", "TEXT"], ["title_by", "TEXT"], ["desc_at", "INTEGER"], ["desc_due", "INTEGER NOT NULL DEFAULT 0"], ["parent_id", "INTEGER"], ["team", "TEXT"], ["verify_fails", "INTEGER NOT NULL DEFAULT 0"], ["kind", "TEXT"]]) if (!have.has(c!)) d.run(`ALTER TABLE owner_goals ADD COLUMN ${c} ${t}`);
  // messages filed on a goal before the chain table (or by an older server) join its chain: the goal's own message is the ask, the rest are details
  d.run(`INSERT OR IGNORE INTO owner_goal_msgs (goal_id, source, msg_id, role, at) SELECT m.goal_id, m.source, m.msg_id,
    CASE WHEN g.source = m.source AND g.msg_id = m.msg_id THEN 'ask' ELSE 'detail' END, m.ts FROM owner_msgs m JOIN owner_goals g ON g.id = m.goal_id
    WHERE m.kind = 'goal' AND m.goal_id IS NOT NULL`);
}

export const MIN = 60_000, UNLINKED_MS = 30 * MIN, STALL_MS = 45 * MIN, DEDUP_DAYS = 7, AUTO_HOURS = 48, TEXT_CAP = 2000;
export type GoalStatus = "open" | "doing" | "done" | "stuck" | "dropped";
export interface GoalRow { id: number; source: string; msg_id: string; text: string; status: GoalStatus; created_at: number; updated_at: number; done_at: number | null;
  stuck_level: number; level_at: number | null; unlinked_pinged: number; dup_of: number | null; coverage: string | null; coverage_at: number | null; note: string | null; drop_reason: string | null;
  /** the work in a few words and 2-4 sentences, written by the light model; title_by 'root' when root named it; desc_due 1 = an owner message changed the goal */
  title?: string | null; description?: string | null; title_by?: string | null; desc_at?: number | null; desc_due?: number;
  /** lead layer: the work a ticket belongs to, its sub-team, its failed verifies */ parent_id?: number | null; team?: string | null; verify_fails?: number;
  /** works-projects spec 1: 'project' for a project, else null (an epic and a ticket are places in the tree) */ kind?: string | null }
export interface ItemRow { id: number; goal_id: number; origin: "owner" | "brief"; text: string; agent_id: string | null; agent: string | null; job_id: number | null;
  step_n: number | null; status: "open" | "doing" | "done" | "dropped"; proof: string | null; mark: string | null; at: number; done_at: number | null; drop_reason: string | null }
export interface LinkRow { goal_id: number; agent_id: string; agent: string; job_id: number; how: string; at: number }

// ---------- words ----------
// Common English and Turkish words carry no topic: without this list "the", "and", "make sure" linked a job to the wrong goal (preview 2026-11-18).
const STOP = new Set("the and for with this that these those you your are can also make sure lets let see should will would not but our its his her from have has was were they them then than what when where how all any just like into about there here more much very some been being want need does did done now one two get got use using new okay yani bir şey ama için gibi daha çok olsun şimdi bunu şunu ben biz sen siz var yok evet tamam ile değil olarak kadar sonra önce böyle şöyle çünkü hani işte nasıl neden".split(" "));
const words = (s: string) => new Set((s.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []).filter((w) => !STOP.has(w)));
/** Word Jaccard over unicode words of 3+ letters (Turkish safe). */
export function overlap(a: string, b: string): number {
  const x = words(a), y = words(b); if (!x.size || !y.size) return 0;
  let both = 0; for (const w of x) if (y.has(w)) both++;
  return both / (x.size + y.size - both);
}
/** Share of the goal's words found in the other text: a brief is long, so Jaccard against it is tiny; this asks "does the brief cover him". */
export const coverOf = (goal: string, text: string) => { const g = words(goal), t = words(text); if (!g.size) return 0; let n = 0; for (const w of g) if (t.has(w)) n++; return n / g.size; };
const ACK_RE = /^(ok|okay|oke|yes|yep|no|nope|evet|hay[ıi]r|tamam|thanks|thank you|te[sş]ekk[uü]rler|sa[gğ]ol|go|go on|👍|❤️?|🙏)\W*$/iu;
/** No model call: short text, a plain ack, or an attachment with no words. */
export const isChat = (text: string) => { const t = text.trim(); return t.length < 12 || ACK_RE.test(t) || !/[\p{L}]{2,}/u.test(t); };

// ---------- config ----------
/** Channel names read from `<channel source="...">` tags unless a source lists its own (owner-sources.json `channels`). */
export const DEFAULT_CHANNELS = ["telegram"];
export interface SourceCfg { name: string; glob: string; format: "telegram-channel" | "voice-prefix"; /** a `<channel source>` must contain one of these */ channels?: string[] }
export interface OwnerCfg { owner_user_id: string | null; sources: SourceCfg[] }
export function ownerConfig(): OwnerCfg | null {
  let j: Record<string, unknown>; try { j = JSON.parse(readFileSync(join(dir("config"), "owner-sources.json"), "utf8")) as Record<string, unknown>; } catch { return null; }
  const sources = (Array.isArray(j.sources) ? j.sources : []).flatMap((s) => { const r = (s ?? {}) as Record<string, unknown>;
    return typeof r.name === "string" && typeof r.glob === "string" && (r.format === "telegram-channel" || r.format === "voice-prefix") ? [{ name: r.name, glob: r.glob.replace(/^~(?=\/)/, homedir()), format: r.format, channels: Array.isArray(r.channels) && r.channels.length && r.channels.every((c) => typeof c === "string" && c) ? r.channels as string[] : DEFAULT_CHANNELS } as SourceCfg] : []; });
  return { owner_user_id: typeof j.owner_user_id === "string" ? j.owner_user_id : null, sources };
}

// ---------- reading the transcripts ----------
/** A file the owner sent with a message: a local path (a picture the channel saved), or only the channel's file id when it was not downloaded. */
export interface OwnerFile { kind: string; path?: string; name?: string; file_id?: string }
export interface OwnerMsg { source: string; msgId: string; ts: number; text: string; files?: OwnerFile[] }
const unesc = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
const attr = (tag: string, k: string) => new RegExp(`\\b${k}="([^"]*)"`).exec(tag)?.[1] ?? null;
/** One transcript line → the owner's messages in it. telegram-channel: `<channel source="…telegram…" …>` tags, either in a
 *  `queue-operation` enqueue row (a message that arrived while the session was busy) or in a user turn (it was idle). The same
 *  message can show in both; ingest dedupes by msg id. */
const textOf = (c: unknown): string | null => typeof c === "string" ? c : Array.isArray(c) ? c.map((b) => (b as { type?: string; text?: string })?.type === "text" ? (b as { text: string }).text : "").join("\n") : null;
export function parseLine(line: string, src: SourceCfg, owner: string | null): OwnerMsg[] {
  if (src.format === "telegram-channel") {
    const channels = src.channels ?? DEFAULT_CHANNELS;
    if (!line.includes("<channel") || !channels.some((c) => line.includes(c))) return [];
    let o: Record<string, unknown>; try { o = JSON.parse(line) as Record<string, unknown>; } catch { return []; }
    const content = o.type === "queue-operation" && o.operation === "enqueue" ? textOf(o.content) : o.type === "user" ? textOf((o.message as { content?: unknown } | undefined)?.content) : null;
    if (!content) return [];
    const out: OwnerMsg[] = [];
    for (const m of content.matchAll(/<channel\b([^>]*)>([\s\S]*?)<\/channel>/g)) {
      const tag = m[1]!, source = attr(tag, "source") ?? "";
      if (!channels.some((c) => source.includes(c))) continue;
      const id = attr(tag, "message_id"), uid = attr(tag, "user_id"), ts = Date.parse(attr(tag, "ts") ?? "");
      if (!id || (owner && uid !== owner)) continue;
      const files: OwnerFile[] = [];
      for (const [k, kind] of [["image_path", "image"], ["file_path", "file"]] as const) { const p = attr(tag, k); if (p) files.push({ kind, path: unesc(p) }); }
      const fid = attr(tag, "attachment_file_id"), aname = attr(tag, "attachment_name");
      if (fid) files.push({ kind: attr(tag, "attachment_kind") ?? "file", ...(aname ? { name: unesc(aname) } : {}), file_id: fid });
      out.push({ source: src.name, msgId: id, ts: Number.isFinite(ts) ? ts : Date.parse(String(o.timestamp)) || 0, text: unesc(m[2]!.trim()), ...(files.length ? { files } : {}) });
    }
    return out;
  }
  if (!line.includes('"user"') || !/\[(Voice|Voice tr|Chat)\]/.test(line)) return [];
  let o: Record<string, unknown>; try { o = JSON.parse(line) as Record<string, unknown>; } catch { return []; }
  const msg = o.message as { content?: unknown } | undefined;
  if (o.type !== "user" || typeof msg?.content !== "string" || typeof o.uuid !== "string") return [];
  const m = /^\[(Voice|Voice tr|Chat)\]\s*([\s\S]*)$/.exec(msg.content); if (!m) return [];
  return [{ source: src.name, msgId: o.uuid, ts: Date.parse(String(o.timestamp)) || 0, text: m[2]!.trim() }];
}
const START = "_start", FIRST = "_first";
/** When the ledger first scanned: goals from messages before it are backfill and never ping root as "without a job". */
export const firstScanAt = () => readOffsets()[FIRST] ?? 0;
const offsetsFile = () => join(dir("data"), "owner-scan.json");
const readOffsets = (): Record<string, number> => { try { return JSON.parse(readFileSync(offsetsFile(), "utf8")) as Record<string, number>; } catch { return {}; } };
/** New owner messages since the stored offsets (files changed within `sinceMs`). `since` drops messages older than that time. */
export function scanFiles(cfg: OwnerCfg, now = Date.now(), sinceMs = 24 * 3_600_000, since = 0): OwnerMsg[] {
  const off = readOffsets(), out: OwnerMsg[] = [];
  // the ledger starts on the day of its first scan: a long-lived session file is read from byte 0, so its older messages are cut by time
  if (off[START] == null) { const d = new Date(now); d.setHours(0, 0, 0, 0); off[START] = d.getTime(); off[FIRST] = now; }
  since = Math.max(since, off[START]!, now - sinceMs);
  for (const src of cfg.sources) {
    const slash = src.glob.lastIndexOf("/", src.glob.search(/[*?[]/)), base = slash > 0 ? src.glob.slice(0, slash) : ".", pat = src.glob.slice(slash + 1);
    if (!existsSync(base)) continue;
    for (const rel of new Glob(pat).scanSync({ cwd: base, onlyFiles: true })) {
      const f = join(base, rel); let st; try { st = statSync(f); } catch { continue; }
      if (now - st.mtimeMs > sinceMs) continue;
      const from = Math.min(off[f] ?? 0, st.size); if (from === st.size) continue;
      const fd = openSync(f, "r"), buf = Buffer.alloc(st.size - from); readSync(fd, buf, 0, buf.length, from); closeSync(fd);
      const text = buf.toString("utf8"), end = text.lastIndexOf("\n"); if (end < 0) continue; // a half-written last line waits for the next scan
      for (const l of text.slice(0, end).split("\n")) for (const m of parseLine(l, src, cfg.owner_user_id)) if (m.ts >= since) out.push(m);
      off[f] = from + Buffer.byteLength(text.slice(0, end + 1));
    }
  }
  mkdirSync(dir("data"), { recursive: true }); writeFileSync(offsetsFile(), JSON.stringify(off));
  return out;
}

// ---------- the model calls (classify, coverage) ----------
export interface Classified { kind: "goal" | "chat" | "praise" | "complaint" | "approval"; list: string[]; about: string | null; followUp: number | null; related: number[]; tokens: number; title: string | null; description: string | null }
export type Model = (system: string, input: string, model?: string) => Promise<{ text: string; tokens: number } | null>; // model: the light model when not named
/** The goal's title and description: the one shape for classify (a new goal) and describe (a goal that changed). */
const SHAPE = `title names the work in 3 to 8 words: the thing to build or change, not a quote of him and no goal number. description is 2 to 4 plain sentences: what the work is, what done looks like, and what is left when jobs worked on it. Write both in English, whatever language he used.`;
const CLASSIFY = `You read one message the owner of a home server sent to his assistant. Reply with JSON only:
{"kind":"goal|chat|praise|complaint|approval","list":[],"about":null,"follow_up":null,"related":[],"title":null,"description":null}
goal = he asks for work to be done, built or changed, also when he describes a problem and wants it solved ("there must be a system", "I want", "do X"), and also when he asks you to think a change through.
chat = only a question about facts or status, a greeting, an ack, or talk with no change wanted.
praise = he says he likes a specific finished piece of work.
complaint = he says a specific finished piece of work is wrong or broke again, and asks nothing new. A message that complains and also asks for a change is a goal.
approval = he accepts a result he was shown and says to go on with it ("good, put these on implementation", "ship it", "build this"), with no new detail.
list = ONLY when he wrote an explicit list of separate things to do: each item copied in his own words. Otherwise []. Never invent items.
about = a few words naming the work or agent his praise or complaint is about, else null. Keep his language.
follow_up = for every kind: the number of the listed goal this message belongs to, the same piece of work: the same feature, page, bug, purchase or question thread. It belongs when it adds a detail, corrects or narrows that work, asks about it, approves or complains about it, or goes on with it, also in other words or another language. Join by default: when a listed goal is this work, give its number, also when you are unsure between it and a new goal (a second check follows). The same app or product alone is not enough: other work on the same app is a new goal (null) with that goal in related. The goal his previous message joined (marked) is the likely one when this message goes on with the same talk. null only when no listed goal is this work. A done goal can be joined: that is rework. When two goals fit, pick the one the message says most about.
related = up to 3 numbers of listed goals that are other work on the same app or feature, or work this one builds on. Never the follow_up goal. [] when none.
title and description = only when kind is goal and follow_up is null, else null. ${SHAPE}`;
const DESCRIBE = `You write the title and description of one work item. The owner asked for it in his messages; jobs worked on it. Reply with JSON only: {"title":"","description":""}
${SHAPE} His newest message wins where his messages differ.`;
const COVERAGE = `You compare what the owner asked with the to-do items written for it. Reply with JSON only: {"uncovered":["<short phrase from his words>"]}
List each concrete thing he asked for that no item covers. Ignore greetings, tone and context. [] when everything is covered.`;
/** claude -p on the subscription (bgsum.ts pattern): no tools, no settings, a scratch cwd, JSON out with usage. */
export const claudeModel: Model = async (system, input, model) => {
  const bin = process.env.AGENTNET_CLAUDE_BIN || "claude";
  try {
    const p = Bun.spawn([bin, "-p", "--no-session-persistence", "--model", model ?? lightModel(), "--tools", "", "--strict-mcp-config", "--setting-sources", "", "--disable-slash-commands", "--system-prompt", system, "--output-format", "json"],
      { stdin: new TextEncoder().encode(input), stdout: "pipe", stderr: "ignore", cwd: tmpdir(), env: { ...process.env, AGENTNET_AGENT: "", AGENTNET_URL: "", AGENTNET_TOKEN_FILE: "" } });
    const t = setTimeout(() => p.kill(), 40_000);
    const out = await new Response(p.stdout).text(); clearTimeout(t); await p.exited;
    const o = JSON.parse(out) as { result?: string; usage?: Record<string, number> }; const u = o.usage ?? {};
    // a cache read is billed at a tenth of an input token, so it counts a tenth in the token stats (the goal list is mostly cache)
    return { text: String(o.result ?? ""), tokens: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + Math.ceil((u.cache_read_input_tokens ?? 0) / 10) + (u.output_tokens ?? 0) };
  } catch { return null; }
};
export const ownerDeps: { model: Model; notify: (kind: "done" | "stuck", goal: GoalRow, md: string) => void; send: (md: string) => boolean } = { model: claudeModel, notify: (k, g, md) => queueNotify(md), send: (md) => runNotify(md) };
const jsonOf = (s: string): Record<string, unknown> | null => { const m = /\{[\s\S]*\}/.exec(s); try { return m ? JSON.parse(m[0]) as Record<string, unknown> : null; } catch { return null; } };
export async function classify(text: string, goals: Candidates = { ids: [], titles: "", recent: "" }): Promise<Classified | null> {
  const open = goals.ids.map((id) => ({ id }));
  // the title list goes in the system prompt: the model call caches the system prompt, so the next message reads the list from cache
  const sys = open.length ? `${CLASSIFY}\n\nHis goals by number (number: [state] title):\n${goals.titles}` : CLASSIFY;
  const ctx = open.length ? `His newest goals, newest first, with description and his last words:\n${goals.recent}\n\nThe message:\n` : "";
  const r = await ownerDeps.model(sys, ctx + redactText(text).slice(0, TEXT_CAP)); if (!r) return null;
  const j = jsonOf(r.text); if (!j || !["goal", "chat", "praise", "complaint", "approval"].includes(String(j.kind))) return null;
  const list = (Array.isArray(j.list) ? j.list : []).map((x) => String(x).replace(/\s+/g, " ").trim().slice(0, 200)).filter(Boolean).slice(0, 12);
  let fu: number | null = Number(j.follow_up), tokens = r.tokens; if (!open.some((g) => g.id === fu)) fu = null;
  // the call over all goals leans to a join; a second call on that one goal decides same work or new work on the same app (owner 12191)
  const v = fu != null ? await sameWork(fu, text, goals) : null;
  if (v) { tokens += v.tokens; if (!v.same) { j.related = [fu, ...(Array.isArray(j.related) ? j.related : [])]; fu = null; } }
  const followUp = fu;
  const related = [...new Set((Array.isArray(j.related) ? j.related : []).map(Number))].filter((x) => x !== followUp && open.some((g) => g.id === x)).slice(0, 3);
  return { kind: j.kind as Classified["kind"], list, about: typeof j.about === "string" && j.about.trim() ? j.about.trim().slice(0, 120) : null, followUp, related, tokens, ...described(j) };
}
const SAME = `You check one message the owner of a home server sent against one of his work goals. Reply with JSON only: {"same":true}
same = true when the message is about the same piece of work as the goal: the same feature, page, bug, purchase or question thread. It adds a detail, corrects or narrows it, asks about its state, approves or complains about it, or goes on with the talk about it (a short reply soon after his last words on it).
same = false when it asks for a new thing on the same app or product: another feature, page, screen, research or problem. A new ask hidden in an old goal is worse than one goal too many: when unsure, false.`;
/** The second check of a proposed join: the goal's title, description and his last words beside the message; null when the call fails. */
async function sameWork(id: number, text: string, goals: Candidates): Promise<{ same: boolean; tokens: number } | null> {
  const g = goalById(id); if (!g) return null;
  const r = await ownerDeps.model(SAME, `The goal:\n${goalLine(g, goals.at ?? Date.now(), goals.prev ?? null)}\n\nThe message:\n${redactText(text).slice(0, TEXT_CAP)}`);
  const j = r ? jsonOf(r.text) : null; if (!r || typeof j?.same !== "boolean") return null;
  return { same: j.same, tokens: r.tokens };
}
/** One goal as the match calls show it: number, state, title, description and his last words on it before `at`. */
function goalLine(g: GoalRow, at: number, prev: number | null): string {
  const last = (db().query("SELECT m.text FROM owner_goal_msgs c JOIN owner_msgs m ON m.source = c.source AND m.msg_id = c.msg_id WHERE c.goal_id = ? AND c.at < ? ORDER BY c.at DESC LIMIT 1").get(g.id, at) as { text: string } | null)?.text ?? g.text;
  return `${g.id}: [${g.status}] ${clip(redactText(g.title ?? g.text), 90)}${g.description ? ` - ${clip(redactText(g.description), 180)}` : ""}${g.title || last !== g.text ? ` | his last words: ${clip(redactText(last), 120)}` : ""}${g.id === prev ? " (his previous message joined this goal)" : ""}`;
}
/** The classify call's goal list: every goal that is not dropped or merged, by title (owner 12191: "query all titles"); the goal his previous
 *  message joined (24 h) and the RICH newest are listed again with the description and his last words. A size cap guards the title list. */
export const GOAL_LIST_CHARS = 40_000, PREV_MS = 24 * 3_600_000, RICH = 10;
export interface Candidates { ids: number[]; titles: string; recent: string; at?: number; prev?: number | null }
/** The goals a new message can join as of `at`, newest first (his last message on the goal, else its creation). */
export function matchCandidates(at: number): Candidates { // strictly before `at`: an eval replays a stored message without seeing it
  ensureSchema();
  const rows = db().query(`SELECT g.*, COALESCE((SELECT MAX(c.at) FROM owner_goal_msgs c WHERE c.goal_id = g.id AND c.at < ?1), g.created_at) AS last_at FROM owner_goals g
    WHERE g.dup_of IS NULL AND g.status != 'dropped' AND g.created_at < ?1 ORDER BY last_at DESC, g.id DESC`).all(at) as (GoalRow & { last_at: number })[];
  const prev = (db().query("SELECT goal_id FROM owner_msgs WHERE ts < ? AND ts >= ? AND goal_id IS NOT NULL AND kind IN ('goal', 'chat', 'complaint') ORDER BY ts DESC LIMIT 1").get(at, at - PREV_MS) as { goal_id: number } | null)?.goal_id ?? null;
  const head = (g: GoalRow) => `${g.id}: [${g.status}] ${clip(redactText(g.title ?? g.text), 90)}`;
  // the title list by number: it changes little between messages, so the model call reads it from its cache
  const all: GoalRow[] = []; let size = 0;
  for (const g of rows) { const n = head(g).length + 1; if (size + n > GOAL_LIST_CHARS) break; all.push(g); size += n; }
  const recent = rows.filter((g, i) => (i < RICH || g.id === prev) && all.includes(g));
  return { ids: all.map((g) => g.id), titles: [...all].sort((a, b) => a.id - b.id).map(head).join("\n"), recent: recent.map((g) => goalLine(g, at, prev)).join("\n"), at, prev };
}
/** `agentnet goal new`: the goal that already covers this work, by the classify call; null when none or no answer.
 *  The tokens go on an owner_msgs row of kind 'match' (they count in the token stats). */
export async function matchGoal(text: string, now = Date.now()): Promise<{ goal: GoalRow | null; related: number[] }> {
  ensureSchema();
  const cands = matchCandidates(now); if (!cands.ids.length) return { goal: null, related: [] };
  const c = await classify(text, cands);
  db().run("INSERT INTO owner_msgs (source, msg_id, ts, text, kind, goal_id, tokens, at) VALUES ('match', ?, ?, '', 'match', NULL, ?, ?)", [crypto.randomUUID(), now, c?.tokens ?? 0, now]);
  return { goal: c?.followUp ? goalById(c.followUp) : null, related: c?.related ?? [] };
}
export type RelKind = "related" | "duplicate";
export interface Related { id: number; title: string; status: GoalStatus; kind: RelKind }
/** Keep two goals together (one row a pair; duplicate wins over related). Itself or a missing goal is skipped. */
export function relate(a: number, b: number, kind: RelKind, by: string, now = Date.now()): boolean {
  ensureSchema(); if (a === b || !goalById(a) || !goalById(b)) return false;
  db().run(`INSERT INTO goal_relations (goal_a, goal_b, kind, by, at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (goal_a, goal_b) DO UPDATE SET
    kind = CASE WHEN excluded.kind = 'duplicate' THEN 'duplicate' ELSE goal_relations.kind END, by = excluded.by, at = excluded.at`, [Math.min(a, b), Math.max(a, b), kind, by, now]);
  return true;
}
/** The goals kept together with `goal`, by id, with their title and state. */
export function relatedOf(goal: number): Related[] {
  ensureSchema();
  return (db().query(`SELECT g.*, r.kind AS rel FROM goal_relations r JOIN owner_goals g ON g.id = CASE WHEN r.goal_a = ?1 THEN r.goal_b ELSE r.goal_a END
    WHERE r.goal_a = ?1 OR r.goal_b = ?1 ORDER BY g.id`).all(goal) as (GoalRow & { rel: RelKind })[]).map((g) => ({ id: g.id, title: g.title?.trim() || clip(g.text, 90), status: g.status, kind: g.rel }));
}
/** `agentnet goal relate G<a> G<b>`: root keeps two goals together by hand. */
export function rootRelate(a: number, b: number, now = Date.now()): { goal: number; related: Related[] } | Err {
  ensureSchema(); if (a === b) return { error: "a goal is not related to itself", status: 422 };
  for (const x of [a, b]) if (!goalById(x)) return { error: `no goal G${x}`, status: 404 };
  relate(a, b, "related", "root", now); return { goal: a, related: relatedOf(a) };
}
/** The title and description of a model answer, trimmed; null when either is missing. */
const described = (j: Record<string, unknown> | null): { title: string | null; description: string | null } => {
  const t = typeof j?.title === "string" ? clip(j.title, 90) : "", d = typeof j?.description === "string" ? j.description.replace(/\s+/g, " ").trim().slice(0, 700) : "";
  return t && d ? { title: t, description: d } : { title: null, description: null };
};
/** Model tokens per day of the last `days` days (newest first): classify calls (owner messages) and coverage calls. */
export function usageByDay(days = 7, now = Date.now()) {
  ensureSchema(); const out: { day: string; classify: number; classify_calls: number; coverage: number; coverage_calls: number; total: number }[] = [];
  for (let i = 0; i < days; i++) {
    const a = new Date(now); a.setHours(0, 0, 0, 0); a.setDate(a.getDate() - i); const b = new Date(a); b.setDate(b.getDate() + 1);
    const q = (k: string) => db().query(`SELECT COALESCE(SUM(tokens), 0) AS n, COUNT(*) AS c FROM owner_msgs WHERE at >= ? AND at < ? AND kind ${k} AND tokens > 0`).get(a.getTime(), b.getTime()) as { n: number; c: number };
    const cl = q("<> 'coverage'"), cv = q("= 'coverage'");
    out.push({ day: `${a.getFullYear()}-${String(a.getMonth() + 1).padStart(2, "0")}-${String(a.getDate()).padStart(2, "0")}`, classify: cl.n, classify_calls: cl.c, coverage: cv.n, coverage_calls: cv.c, total: cl.n + cv.n });
  }
  return { days: out };
}
export const tokensToday = (now = Date.now()) => { ensureSchema(); const d = new Date(now); d.setHours(0, 0, 0, 0);
  return (db().query("SELECT COALESCE(SUM(tokens), 0) AS n FROM owner_msgs WHERE at >= ? AND kind IS NOT 'backfill'").get(d.getTime()) as { n: number }).n; }; // the one-time backfill has its own run

// ---------- rows ----------
export const goalById = (id: number) => (ensureSchema(), db().query("SELECT * FROM owner_goals WHERE id = ?").get(id) as GoalRow | null);
export const itemsOf = (goal: number) => db().query("SELECT * FROM owner_items WHERE goal_id = ? ORDER BY id").all(goal) as ItemRow[];
export const linksOf = (goal: number) => db().query("SELECT * FROM owner_links WHERE goal_id = ? ORDER BY at").all(goal) as LinkRow[];
/** The tickets of a work that are not done or dropped (lead-layer spec 3.2: a parent closes only after its children). */
export const openTickets = (id: number) => (db().query("SELECT id FROM owner_goals WHERE parent_id = ? AND status NOT IN ('done', 'dropped') AND dup_of IS NULL ORDER BY id").all(id) as { id: number }[]).map((r) => r.id);
const setGoal = (id: number, f: Partial<GoalRow>, now = Date.now(), reopen?: { by: string; reason?: string }) => {
  if (f.status === "done" && openTickets(id).length) { const { status: _s, done_at: _d, ...rest } = f; f = rest; } // every done path: the parent waits for its tickets
  const k = Object.keys(f); if (!k.length) return;
  const was = f.status || f.dup_of ? goalById(id) : null; if (was) historyOf(id, was, f, now, reopen);
  db().run(`UPDATE owner_goals SET ${k.map((x) => `${x} = ?`).join(", ")}, updated_at = ? WHERE id = ?`, [...k.map((x) => (f as Record<string, unknown>)[x] as string | number | null), now, id]); };
/** Called after a goal turns done or dropped, by any path (AGENT-1165: the lead of an epic ends with it). Runs after the change, not inside it. */
export const goalClosedFns: ((goal: number, status: "done" | "dropped", now: number) => void)[] = [];
/** The work_events line for a status change (spec 5.1): done, dropped, merged, or reopened (from done or dropped back to work).
 *  `reopen` is root's `goal reopen`: its `reopened` line names who did it and why, from any status. */
function historyOf(id: number, was: GoalRow, f: Partial<GoalRow>, now: number, reopen?: { by: string; reason?: string }) {
  if (f.dup_of && !was.dup_of) workEvent(id, "merged", {}, { into: f.dup_of }, now);
  const to = f.status; if (!to || to === was.status) return;
  if (to === "done" || to === "dropped") { workEvent(id, to, {}, {}, now); for (const f of goalClosedFns) queueMicrotask(() => { try { f(id, to, now); } catch (x) { logEvent("warn", "goal close handler failed", { goal: id, error: String(x) }); } }); }
  else if (reopen || was.status === "done" || was.status === "dropped") workEvent(id, "reopened", {}, { from: was.status, to, ...reopen }, now);
}
const SERVICE = (): AgentRow => ({ ...ADMIN, id: "@agentnet", name: "agentnet" });
const toRoot = (body: string, subject: string) => { const r = resolveTo("root"); const s = r ? enqueueMessage(SERVICE(), r, body, "info", null, subject) : null; if (!s || s.state === "gone") enqueueMessage(SERVICE(), ADMIN, body, "info", null, subject); };
const toAgent = (name: string, body: string, subject: string) => { const r = byName(name); if (r) enqueueMessage(SERVICE(), r, body, "info", null, subject); };
const clip = (s: string, n: number) => { const t = s.replace(/\s+/g, " ").trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
export interface LearnEvent { type: "rework" | "complaint" | "praise" | "mark"; goal: GoalRow | null; text: string; about: string | null; item?: ItemRow | null; mark?: string }
export const learnFns: ((e: LearnEvent) => void)[] = [];
export const learn = (e: LearnEvent) => { for (const f of learnFns) try { f(e); } catch (x) { logEvent("warn", "owner learn handler failed", { error: String(x) }); } };

/** Store one owner message and classify it (at most one model call). Returns the goal id it made or touched, if any. */
export async function ingest(m: OwnerMsg, now = Date.now()): Promise<number | null> {
  ensureSchema();
  if (db().query("SELECT 1 FROM owner_msgs WHERE source = ? AND msg_id = ?").get(m.source, m.msgId)) return null;
  // a message filed on a goal keeps its files under owner-files/G<n> and joins the goal's chain with its role
  const put = (kind: string, goal: number | null, tokens: number | null, about: string | null = null, role: ChainRole | null = null) => {
    const files = goal != null && role ? keepFiles(m.files ?? [], goal) : m.files ?? [];
    db().run("INSERT OR IGNORE INTO owner_msgs (source, msg_id, ts, text, kind, goal_id, tokens, about, at, files_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", [m.source, m.msgId, m.ts, m.text, kind, goal, tokens, about, now, files.length ? JSON.stringify(files) : null]);
    if (goal != null && role) chainAdd(goal, m.source, m.msgId, role, m.ts || now);
  };
  if (!m.text.trim() || isChat(m.text)) { // a short reply inside 30 min rides on the newest goal as a note
    const g = m.text.trim() ? db().query("SELECT * FROM owner_goals WHERE created_at >= ? AND status != 'dropped' ORDER BY id DESC LIMIT 1").get(m.ts - UNLINKED_MS) as GoalRow | null : null;
    if (g) setGoal(g.id, { note: clip(`${g.note ? `${g.note} · ` : ""}${m.text}`, 500) }, now);
    put("chat", g?.id ?? null, 0, null, g && m.files?.length ? "detail" : null); return null; // a picture with a few words joins the chain
  }
  // his open and recent goals go with the message, so a message about the same work joins its goal instead of making a new one
  const at = m.ts || now, c = await classify(m.text, matchCandidates(at));
  if (!c) { put("skip", null, 0, "not classified"); logEvent("warn", "owner message not classified", { source: m.source, msg: m.msgId }); return null; }
  const rel = (g: number | null) => { if (g != null) for (const r of c.related) relate(g, r, "related", "model", now); return g; }; // the goal it is filed on keeps the related ones
  if (c.kind === "praise" || c.kind === "complaint") {
    const g = (c.followUp ? goalById(c.followUp) : null) ?? matchDone(`${c.about ?? ""} ${m.text}`, now);
    put(c.kind, c.kind === "complaint" ? g?.id ?? null : null, c.tokens, c.about, c.kind === "complaint" && g ? "correction" : null);
    if (c.kind === "complaint" && g) setGoal(g.id, { desc_due: 1 }, now);
    learn({ type: c.kind, goal: g, text: m.text, about: c.about }); return null;
  }
  if (c.kind === "approval") { // it approves the result shown last: it joins that goal, never a new one
    const g = (c.followUp ? goalById(c.followUp) : null) ?? shownLast(at);
    put(g ? "goal" : "chat", g?.id ?? null, c.tokens, null, g ? "approval" : null);
    if (g && g.status === "done") setGoal(g.id, { status: linksOf(g.id).some((l) => jobOf(l.agent_id, l.job_id)?.closedAt == null) ? "doing" : "open", done_at: null }, now);
    if (g) setGoal(g.id, { desc_due: 1 }, now);
    return rel(g?.id ?? null);
  }
  if (c.kind === "chat") { put("chat", c.followUp, c.tokens, null, c.followUp ? "chat" : null); return rel(c.followUp); } // a question about a goal's work joins its chain
  // a goal: a repeat of a recent one is a dup (a done one reopens: rework)
  const recent = db().query("SELECT * FROM owner_goals WHERE created_at >= ? AND dup_of IS NULL AND status != 'dropped' ORDER BY id DESC").all(now - DEDUP_DAYS * 86_400_000) as GoalRow[];
  const same = recent.find((g) => overlap(g.text, m.text) >= 0.6);
  if (!same && c.followUp) { // an added detail: one owner item on that goal, which coverage and the gates then treat like the rest
    const g = goalById(c.followUp)!;
    db().run("INSERT INTO owner_items (goal_id, origin, text, status, at) VALUES (?, 'owner', ?, 'open', ?)", [g.id, clip(m.text, 200), now]);
    setGoal(g.id, { coverage_at: null, desc_due: 1, ...(g.status === "done" ? { status: "doing", done_at: null } : {}) }, now);
    put("goal", g.id, c.tokens, null, "detail"); return rel(g.id);
  }
  if (same) {
    const reopen = same.status === "done";
    setGoal(same.id, { desc_due: 1, note: clip(`${same.note ? `${same.note} · ` : ""}${reopen ? "asked again: " : "again: "}${m.text}`, 500), ...(reopen ? { status: "open", done_at: null, unlinked_pinged: 0, stuck_level: 0, level_at: now } : {}) }, now);
    put("goal", same.id, c.tokens, null, "detail");
    workEvent(same.id, "repeat", {}, { source: m.source, msg_id: m.msgId }, now);
    if (reopen) learn({ type: "rework", goal: goalById(same.id), text: m.text, about: null });
    return rel(same.id);
  }
  // the classify call names the new goal; when it did not, the next describe tick does
  const id = Number(db().run("INSERT INTO owner_goals (source, msg_id, text, status, created_at, updated_at, level_at, title, description, title_by, desc_at, desc_due) VALUES (?, ?, ?, 'open', ?, ?, ?, ?, ?, ?, ?, ?)",
    [m.source, m.msgId, m.text, m.ts || now, now, now, c.title, c.description, c.title ? "model" : null, c.title ? now : null, c.title ? 0 : 1]).lastInsertRowid);
  workEvent(id, "created", {}, { source: m.source }, now);
  for (const t of c.list) db().run("INSERT INTO owner_items (goal_id, origin, text, status, at) VALUES (?, 'owner', ?, 'open', ?)", [id, t, now]);
  put("goal", id, c.tokens, null, "ask");
  return rel(id);
}
export type ChainRole = "ask" | "detail" | "approval" | "correction" | "chat";
/** File one owner message on a goal's chain (a message belongs to one goal: a second call moves it). */
export function chainAdd(goal: number, source: string, msgId: string, role: ChainRole, at: number) {
  ensureSchema(); db().run("INSERT OR REPLACE INTO owner_goal_msgs (goal_id, source, msg_id, role, at) VALUES (?, ?, ?, ?, ?)", [goal, source, msgId, role, at]);
  workEvent(goal, "owner_msg", {}, { source, msg_id: msgId, role }, at);
}
/** Copy the files that have a local path to data/owner-files/G<n>/, so a cleaned channel inbox does not lose them. A copy that fails keeps the old path. */
export function keepFiles(files: OwnerFile[], goal: number): OwnerFile[] {
  return files.map((f) => {
    if (!f.path || !existsSync(f.path)) return f;
    const to = join(dir("data"), "owner-files", `G${goal}`, basename(f.path));
    try { mkdirSync(join(dir("data"), "owner-files", `G${goal}`), { recursive: true }); if (to !== f.path) copyFileSync(f.path, to); return { ...f, path: to }; }
    catch (e) { logEvent("warn", "owner file not copied", { goal, error: String(e) }); return f; }
  });
}
/** The goal whose result the owner saw last: the newest job closed done on a goal linked to it (48 h, not dropped). */
function shownLast(at: number): GoalRow | null {
  let best: { g: number; t: number } | null = null;
  for (const l of db().query("SELECT l.* FROM owner_links l JOIN owner_goals g ON g.id = l.goal_id WHERE g.status != 'dropped' AND g.created_at >= ?").all(at - AUTO_HOURS * 3_600_000) as LinkRow[]) {
    const j = jobOf(l.agent_id, l.job_id); const t = j?.closedAt;
    if (t != null && j!.outcome === "done" && t <= at && (!best || t > best.t)) best = { g: l.goal_id, t };
  }
  return best ? goalById(best.g) : null;
}
/** The newest done goal (48 h) whose words overlap the text: what a praise or complaint is about. */
function matchDone(text: string, now: number): GoalRow | null {
  const rows = db().query("SELECT * FROM owner_goals WHERE status = 'done' AND done_at >= ? ORDER BY done_at DESC").all(now - AUTO_HOURS * 3_600_000) as GoalRow[];
  return rows.find((g) => overlap(g.text, text) >= 0.3 || coverOf(text, g.text) >= 0.5) ?? null;
}

// ---------- linking jobs ----------
/** Which goal a new job is for, by explicit link only: `goal_id` on the call, a brief line `Goal: G12`, a brief line `Work: W42` of a
 *  work bound to a goal (works.goal_id: one id, work-id spec 2.2), or a brief line `Work: G12` (that goal). Never by matching words
 *  or a message id in free text. */
export function goalFor(brief: string, explicit: unknown): { id: number; how: string } | null {
  ensureSchema();
  const ex = goalNum(explicit) || Number(/^\s*(?:owner\s+)?goal:\s*G?(\d+)\b/im.exec(brief)?.[1] ?? NaN) || goalOfWork(Number(/^\s*work:\s*W?(\d+)\b/im.exec(brief)?.[1] ?? NaN))
    || Number(/^\s*work:\s*G(\d+)\b/im.exec(brief)?.[1] ?? NaN);
  return ex && goalById(ex) ? { id: ex, how: "cited" } : null;
}
/** The goal a Sidekick work W<n> is bound to (works.goal_id), else 0. */
export function goalOfWork(work: number): number {
  if (!Number.isInteger(work) || work <= 0) return 0;
  try { return (db().query("SELECT goal_id FROM works WHERE id = ?").get(work) as { goal_id: number | null } | null)?.goal_id ?? 0; }
  catch { return 0; } // works not made yet
}
/** `504`, `"504"` or `"G504"` as a goal number, else 0. */
export const goalNum = (x: unknown): number => { const n = Number(String(x ?? "").trim().replace(/^G/i, "")); return Number.isInteger(n) && n > 0 ? n : 0; };
/** The goals a boss's open job works on (none for the director: it spawns for everything). */
export const bossGoals = (by: string | null): number[] => {
  const boss = by ? live().find((x) => x.name === by && !x.director) : undefined, bj = boss ? openJob(boss) : null;
  return boss && bj ? [...new Set(linksOfJob(boss.id, bj.id).map((l) => l.goal_id))] : [];
};
/** The held set: the goals of every open job of the agent, the active job's first (goal-handover spec 1). None for the director. */
export const heldGoals = (name: string): number[] => { const s = live().find((x) => x.name === name); return s ? heldOf(s) : []; };
export const heldOf = (s: Snapshot): number[] => {
  if (s.director) return [];
  const active = openJob(s), open = jobsOf(s).filter((j) => j.closedAt == null).sort((x, y) => Number(y.id === active?.id) - Number(x.id === active?.id));
  return [...new Set(open.flatMap((j) => linksOfJob(s.id, j.id).map((l) => l.goal_id)))];
};
const titleLine = (g: GoalRow | null) => (g ? g.title || g.text.split("\n")[0]!.slice(0, 120) : "");
/** The held goals with their titles, and the epic and project each one sits in (works-projects spec 2): the card and header line, list_agents,
 *  get_status and Home's tree. */
export const heldView = (s: Snapshot) => heldOf(s).map((goal) => ({ goal, title: titleLine(goalById(goal)), ...placeOf(goal) }));
type Place = { goal: number; title: string } | null;
/** The epic and the project of `goal` from its chain (itself, then ancestorsOf): an epic is itself when it is one, a ticket's parent. */
export function placeOf(goal: number): { epic: Place; project: Place } {
  const chain = [goal, ...ancestorsOf(goal)].map(goalById).filter((g): g is GoalRow => !!g);
  const p = chain.find((g) => g.kind === "project") ?? null;
  const e = chain.find((g) => levelOf(g) === "epic" && (g.parent_id != null || !!db().query("SELECT 1 FROM owner_goals WHERE parent_id = ? AND dup_of IS NULL LIMIT 1").get(g.id))) ?? null; // a top goal with no tickets is plain work
  return { epic: e ? { goal: e.id, title: titleLine(e) } : null, project: p ? { goal: p.id, title: titleLine(p) } : null };
}
/** The distinct `Goal: G<n>` lines of a brief. */
export const briefGoals = (brief: string): number[] => [...new Set([...brief.matchAll(/^\s*(?:owner\s+)?goal:\s*G?(\d+)\b/gim)].map((m) => Number(m[1])))];
/** The goals above `goal`, nearest first. */
export function ancestorsOf(goal: number): number[] {
  const out: number[] = [];
  for (let p = goalById(goal)?.parent_id; p && p !== goal && !out.includes(p); p = goalById(p)?.parent_id) out.push(p);
  return out;
}
// ---------- the tree (works-projects spec 1): project > epic > ticket, depth at most 3 ----------
export const MAX_DEPTH = 3;
/** What a goal is by its kind and its place: a project; an epic (on top, or under a project); a ticket (under an epic). */
export function levelOf(g: GoalRow): "project" | "epic" | "ticket" {
  if (g.kind === "project") return "project";
  return g.parent_id == null || goalById(g.parent_id)?.kind === "project" ? "epic" : "ticket";
}
/** The owner's own goal: not a project, and on top or directly under a project (an epic). A ticket of an epic is not one. */
export const isOwnerGoal = (g: GoalRow): boolean => levelOf(g) === "epic";
/** The same test as `isOwnerGoal`, for a WHERE clause (`a` is the table alias, "" for none). One source: the JS and the SQL say the same. */
export const ownerGoalSql = (a = ""): string => { const c = a ? `${a}.` : ""; return `${c}kind IS NOT 'project' AND (${c}parent_id IS NULL OR ${c}parent_id IN (SELECT id FROM owner_goals WHERE kind = 'project'))`; };
/** The levels of the subtree of `id`, itself included (1 = no children). Merged goals do not count. */
export function heightOf(id: number, seen = new Set<number>()): number {
  if (seen.has(id)) return 0; seen.add(id);
  const kids = db().query("SELECT id FROM owner_goals WHERE parent_id = ? AND dup_of IS NULL").all(id) as { id: number }[];
  return 1 + Math.max(0, ...kids.map((k) => heightOf(k.id, seen)));
}
/** The tree rule for `child` placed under `parent` (child null: a new goal with no children; `project`: the new goal is a project).
 *  A project never has a parent; a ticket does not sit directly under a project; depth stays at most 3 (a sub-team's ticket under a
 *  ticket still fits when no project is above). */
export function placeRule(child: GoalRow | null, parent: GoalRow, project = false): Err | null {
  const c = child ? `G${child.id}` : "a new goal";
  if (project || child?.kind === "project") return { error: `${c} is a project: a project never has a parent`, status: 422 };
  if (parent.kind === "project" && child && levelOf(child) === "ticket") return { error: `${c} is a ticket of G${child.parent_id}: a ticket sits under an epic, not directly under the project G${parent.id}. Move its epic, or put it under an epic of G${parent.id}`, status: 422 };
  const depth = 1 + ancestorsOf(parent.id).length + (child ? heightOf(child.id) : 1);
  if (depth > MAX_DEPTH) return { error: `${c} under G${parent.id} (a ${levelOf(parent)}) makes depth ${depth}: the most is ${MAX_DEPTH} (project > epic > ticket)`, status: 422 };
  return null;
}
/** A move never changes updated_at: it is the goal's last activity, and the move is in the work event and project_moves. */
/** `agentnet goal parent G<child> G<parent>`: repairs a goal that was made flat. The caller's right is checked by the route. */
export function goalParent(child: number, parent: number, by: string, now = Date.now()): GoalRow | Err {
  ensureSchema();
  if (!goalById(child) || !goalById(parent)) return { error: `no goal G${goalById(child) ? parent : child}`, status: 404 };
  if (child === parent || ancestorsOf(parent).includes(child)) return { error: `G${parent} is G${child} or sits under it: that makes a cycle`, status: 422 };
  const no = placeRule(goalById(child), goalById(parent)!); if (no) return no;
  db().run("UPDATE owner_goals SET parent_id = ? WHERE id = ?", [parent, child]);
  workEvent(child, "created", {}, { source: "parent", parent, by }, now);
  return goalById(child)!;
}
/** spawn and job_open: every job names its goal (goal_id or a brief line `Goal: G<n>`); the spawner sets it (leads.ts goalForChild). The refusal text, or null. */
export function goalRequired(brief: string, explicit: unknown): string | null {
  if (!ownerAsksOn() || process.env.AGENTNET_REQUIRE_GOAL_ID === "0") return null; // the ledger is off, or a test of something else (test/preload.ts)
  const n = goalNum(explicit);
  if (n && !goalById(n)) return `agentnet: there is no goal G${n}. List the goals with owner_goals, or make one with \`agentnet goal new "<text>"\`.`;
  if (goalFor(brief, explicit)) return null;
  return "agentnet: every job names its goal. Pass goal_id G<n> (spawn-agent.sh --goal-id G<n>), or put a line `Goal: G<n>` in the brief. For internal work with no owner message, make a goal first: `agentnet goal new \"<text>\"`.";
}
/** A goal root makes for internal work that has no owner message (source root). */
export function rootGoal(text: string, now = Date.now()): GoalRow | Err {
  ensureSchema(); const t = text.replace(/\s+/g, " ").trim(); if (t.length < 8) return { error: "say what the goal is (8+ characters)", status: 422 };
  const id = Number(db().run("INSERT INTO owner_goals (source, msg_id, text, status, created_at, updated_at, level_at, unlinked_pinged, desc_due) VALUES ('root', ?, ?, 'open', ?, ?, ?, 1, 1)", [`root-${now}`, t.slice(0, 2000), now, now, now]).lastInsertRowid);
  workEvent(id, "created", {}, { source: "root" }, now);
  return goalById(id)!;
}
/** work_draft track (work-id spec 2.1): the goal a tracked work binds to. The first goal of the agent's open job, else a new root goal
 *  with the work's title. */
export function trackGoal(agentId: string, title: string, now = Date.now()): number {
  ensureSchema();
  const s = get(agentId), j = s ? openJob(s) : null;
  const first = j ? db().query("SELECT goal_id FROM owner_links WHERE agent_id = ? AND job_id = ? ORDER BY at LIMIT 1").get(agentId, j.id) as { goal_id: number } | null : null;
  if (first) return first.goal_id;
  const g = rootGoal(title.trim().length >= 8 ? title : `Tracked work: ${title}`, now) as GoalRow;
  rootTitle(g.id, title, now);
  return g.id;
}
/** A verifier's failed report (lead-layer spec 3.5): each ticket its job works on counts one failed verify; past `fixRounds` the ticket is
 *  stuck, and the stall ladder no longer moves it back to doing. Returns the tickets that are stuck now. */
export function ticketVerifyFailed(agentId: string, jobId: number, fixRounds: number, now = Date.now()): number[] {
  ensureSchema(); const stuck: number[] = [];
  for (const id of [...new Set(linksOfJob(agentId, jobId).map((l) => l.goal_id))]) {
    const g = goalById(id); if (!g || levelOf(g) !== "ticket") continue; // tickets only
    const n = (g.verify_fails ?? 0) + 1;
    db().run("UPDATE owner_goals SET verify_fails = ? WHERE id = ?", [n, id]);
    if (n > fixRounds) { setGoal(id, { status: "stuck" }, now); stuck.push(id); }
  }
  return stuck;
}
/** Who may split G<n>: root, or a lead whose open job holds it. */
export const maySplit = (a: AgentRow | null, goal: number): boolean => !!a && (isDirector(a) || (isLead(a) && heldGoals(a.name).includes(goal)));
/** ticket_split (lead-layer spec 3.2, hierarchy doc 9): split work G<n> into child goals, at most MAX_TICKETS a call, each with a
 *  checkable check line and an optional sub-team. The caller's right to split G<n> is checked by the route (root, or the lead that holds it). */
export const MAX_TICKETS = 7;
export function ticketSplit(goal: number, tickets: unknown, by: string, now = Date.now()): { goal: number; tickets: GoalRow[] } | Err {
  ensureSchema(); const parent = goalById(goal); if (!parent) return { error: `no goal G${goal}`, status: 404 };
  if (parent.kind === "project") return { error: `G${goal} is a project: a ticket goes under an epic. Make an epic in G${goal} first (agentnet project epic G${goal} "<text>")`, status: 422 };
  const no = placeRule(null, parent); if (no) return no;
  if (!Array.isArray(tickets) || !tickets.length || tickets.length > MAX_TICKETS) return { error: `tickets: 1 to ${MAX_TICKETS} per call`, status: 422 };
  const one = (x: unknown) => (typeof x === "string" ? x.replace(/\s+/g, " ").trim() : "");
  const ts = tickets.map((t: Record<string, unknown>) => ({ title: one(t?.title).slice(0, 120), description: one(t?.description).slice(0, 2000) || null, check: one(t?.check).slice(0, 500), team: one(t?.team).slice(0, 60) || null,
    key: one(t?.key).slice(0, 80) || null, url: one(t?.url).slice(0, 500) || null }));
  const bad = ts.findIndex((t) => !t.title || !t.check);
  if (bad >= 0) return { error: `ticket ${bad + 1}: title and a checkable check line are required`, status: 422 };
  // an outside tracker key binds through work_anchors (keyWork, as work_draft track does): one work per key, and that work is the ticket's
  const row = byName(by), who = { id: row?.id ?? by, name: by, project: row?.project ?? null, branch: null };
  const anchors = ts.map((t) => (t.key ? keyAnchor(who, t.key, now) : null));
  for (const [i, t] of ts.entries()) {
    if (t.url && !/^https?:\/\//i.test(t.url)) return { error: `ticket ${i + 1}: url must start with http:// or https://`, status: 422 };
    if (t.url && !t.key) return { error: `ticket ${i + 1}: a url needs its key`, status: 422 };
    if (!t.key) continue;
    const twin = ts.findIndex((x) => x.key?.toLowerCase() === t.key!.toLowerCase());
    if (twin < i) return { error: `ticket ${i + 1}: key ${ts[twin]!.key} is ticket ${twin + 1} too`, status: 422 };
    const a = anchors[i]!, w = anchorWork(a.source, a.kind, a.key), g = w === null ? null : goalOfWork(w);
    if (g) return { error: `ticket ${i + 1}: key ${a.key} is work G${g} already`, status: 409 };
  }
  const ids = ts.map((t, i) => {
    const id = Number(db().run(`INSERT INTO owner_goals (source, msg_id, text, status, created_at, updated_at, level_at, unlinked_pinged, title, description, title_by, desc_due, parent_id, team)
      VALUES ('lead', ?, ?, 'open', ?, ?, ?, 1, ?, ?, ?, 0, ?, ?)`, [`split-${goal}-${now}-${i}`, `${t.title}. Check: ${t.check}`, now, now, now, t.title, t.description, by, goal, t.team]).lastInsertRowid);
    workEvent(id, "created", {}, { source: "lead", parent: goal, by }, now);
    const a = anchors[i];
    if (a) db().run("UPDATE works SET goal_id = ? WHERE id = ?", [id, keyWork(a, t.title, who.project, t.url, `ticket_split of G${goal}`, now).id]);
    return id;
  });
  return { goal, tickets: ids.map((id) => goalById(id)!) };
}
/** `agentnet goal title G<n> "<title>"`: root names the work a goal is, in a few words. The owner's words stay the goal's text. */
export function rootTitle(id: number, title: string, now = Date.now()): GoalRow | Err {
  ensureSchema(); const t = title.replace(/\s+/g, " ").trim(); if (!t) return { error: "say the title", status: 422 };
  if (!goalById(id)) return { error: `no goal G${id}`, status: 404 };
  db().run("UPDATE owner_goals SET title = ?, title_by = 'root', updated_at = ? WHERE id = ?", [t.slice(0, 120), now, id]); // kept until a new owner message lands
  return goalById(id)!;
}
/** `agentnet goal msg G<n> <id>` and `goal new --msg`: root files owner messages on a goal. Each joins the goal's chain (a message
 *  sits on one goal, so it leaves another one); the first message on an empty chain is the ask, the rest are details. */
export function rootAttach(goal: number, ids: readonly string[]): { goal: number; attached: string[] } | Err {
  ensureSchema(); if (!goalById(goal)) return { error: `no goal G${goal}`, status: 404 };
  const want = [...new Set(ids.map((x) => String(x).trim()).filter(Boolean))]; if (!want.length) return { error: "say the message ids", status: 422 };
  const rows = want.map((id) => db().query("SELECT source, msg_id, ts FROM owner_msgs WHERE msg_id = ? ORDER BY ts DESC LIMIT 1").get(id) as { source: string; msg_id: string; ts: number } | null);
  const missing = want.filter((_, i) => !rows[i]); if (missing.length) return { error: `no owner message ${missing.join(", ")}`, status: 404 };
  for (const m of rows.sort((a, b) => a!.ts - b!.ts)) {
    const first = !db().query("SELECT 1 FROM owner_goal_msgs WHERE goal_id = ? AND NOT (source = ? AND msg_id = ?) LIMIT 1").get(goal, m!.source, m!.msg_id);
    db().run("UPDATE owner_msgs SET goal_id = ? WHERE source = ? AND msg_id = ?", [goal, m!.source, m!.msg_id]);
    chainAdd(goal, m!.source, m!.msg_id, first ? "ask" : "detail", m!.ts);
  }
  db().run("UPDATE owner_goals SET desc_due = 1 WHERE id = ?", [goal]);
  return { goal, attached: want };
}
/** Record that this agent's job works on the goal. Items follow the job's plan on the next sync. */
export function link(goal: number, agentId: string, agent: string, job: number, how: string, now = Date.now()) {
  ensureSchema();
  if (db().run("INSERT OR IGNORE INTO owner_links (goal_id, agent_id, agent, job_id, how, at) VALUES (?, ?, ?, ?, ?, ?)", [goal, agentId, agent, job, how, now]).changes) {
    workEvent(goal, "job_linked", { agentId, jobId: job }, { how }, now);
    rebindJob(agentId, job, goal, now); // spec 3.6: what the job made before the link joins the goal
    if ((db().query("SELECT count(*) AS n FROM owner_links WHERE goal_id = ?").get(goal) as { n: number }).n === 1) sortOnFirstLink(goal, now); // projects.ts: a top goal's first link sorts it
  }
  const g = goalById(goal); if (g && (g.status === "open" || g.status === "stuck")) setGoal(goal, { status: "doing", level_at: now, stuck_level: 0 }, now);
  syncGoal(goal, now);
}
/** startJob hook: link the job that was just opened to its one goal. Returns a line for the job_open warnings. */
export function linkOpenedJob(agentId: string, brief: string, explicit: unknown, jobId: number, now = Date.now()): string | null {
  if (!ownerAsksOn()) return null;
  const s = get(agentId); if (!s) return null;
  const g = goalFor(brief, explicit);
  if (g) {
    // a brief line that names an open ticket of the goal claims the ticket: the job works there, and the parent waits for it
    const ticket = briefGoals(brief).find((id) => { const t = goalById(id); return t?.parent_id === g.id && t.status !== "done" && t.status !== "dropped"; });
    const id = ticket ?? g.id, how = ticket ? "cited" : g.how;
    link(id, agentId, s.name, jobId, how, now); // one open job holds exactly one goal
    return `linked to owner goal G${id} (${how})`;
  }
  return brief.trim() ? "no owner goal linked; add a line `Goal: G<n>` to the brief if this job is for one" : null;
}
const PROVEN: Evidence["kind"][] = ["commit", "check", "shot", "file"];
export const proofOf = (ev: Evidence[]) => ev.find((e) => e.ok === true && PROVEN.includes(e.kind)) ?? null;
const jobOf = (agentId: string, job: number): Job | null => { const s = get(agentId); return s ? jobsOf(s).find((j) => j.id === job) ?? null : null; };
/** Where a linked job stands: open, done, or closed (failed, blocked, dropped, or its agent is not in the store). A gone job counts as closed, never as done. */
type JobEnd = "open" | "done" | "closed";
const jobEnd = (agentId: string, job: number): JobEnd => { const j = jobOf(agentId, job); return !j ? "closed" : j.closedAt == null ? "open" : j.outcome === "done" ? "done" : "closed"; };
/** Items that keep a goal open: open or doing, not marked unwanted, and not an item of a closed job (the job's end said what became of it).
 *  `loose` also lets go of an owner item that never matched a step and has no mark (a line the classifier listed from the message). */
const holding = (goal: number, loose = false) => itemsOf(goal).filter((x) => (x.status === "open" || x.status === "doing") && x.mark !== "unwanted"
  && !(x.agent_id && x.job_id != null && jobEnd(x.agent_id, x.job_id) !== "open") && !(loose && x.origin === "owner" && x.job_id == null && !x.mark));
/** The newest verify job of the goal (an agent whose type checks results) holds it while it is open or when it failed. */
function verifyHolds(goal: number): boolean {
  const v = linksOf(goal).filter((l) => { const a = db().query("SELECT soul FROM agents WHERE id = ?").get(l.agent_id) as AgentRow | null; return !!a && checksResult(a); }).at(-1);
  const j = v ? jobOf(v.agent_id, v.job_id) : null;
  return !!j && (j.closedAt == null || j.outcome === "failed");
}
/** The linked jobs that closed after root's newest `goal reopen`; null when root never reopened the goal. */
function closedSinceReopen(goal: number): Job[] | null {
  ensureArtifactSchema();
  const e = db().query("SELECT at FROM work_events WHERE goal_id = ? AND type = 'reopened' AND json_extract(data_json, '$.by') IS NOT NULL ORDER BY at DESC LIMIT 1").get(goal) as { at: number } | null;
  return e ? linksOf(goal).map((l) => jobOf(l.agent_id, l.job_id)).filter((j): j is Job => j?.closedAt != null && j.closedAt > e.at) : null;
}
/** No auto close: the verify job holds the goal, or no job closed done since root reopened it. */
const noAutoClose = (goal: number) => verifyHolds(goal) || closedSinceReopen(goal)?.some((j) => j.outcome === "done") === false;
/** The auto-close rule: every linked job is closed, one of them done, no item holds the goal, and nothing forbids it (noAutoClose). */
function jobsClose(goal: number, loose = false): boolean {
  const ends = linksOf(goal).map((l) => jobEnd(l.agent_id, l.job_id));
  return ends.length > 0 && !ends.includes("open") && ends.includes("done") && !holding(goal, loose).length && !noAutoClose(goal);
}
/** Items follow the linked jobs' plans: one item per step; a dropped step drops it; a step closed with verified proof closes it. */
export function syncGoal(goal: number, now = Date.now()) {
  const g = goalById(goal); if (!g || g.status === "dropped") return;
  const links = linksOf(goal); let openLink = false;
  for (const l of links) {
    const j = jobOf(l.agent_id, l.job_id); if (!j) continue;
    if (j.closedAt == null) openLink = true;
    // first, an owner item with no step yet takes the step whose words overlap it most (≥ 0.3)
    for (const it of itemsOf(goal).filter((x) => x.origin === "owner" && x.step_n == null)) {
      // a step that already has an item (its brief item, or another owner item) is taken: one item per step (the table's unique key)
      const taken = new Set((db().query("SELECT step_n FROM owner_items WHERE goal_id = ? AND agent_id = ? AND job_id = ? AND step_n IS NOT NULL").all(goal, l.agent_id, l.job_id) as { step_n: number }[]).map((r) => r.step_n));
      const best = j.steps.filter((st) => !taken.has(st.n)).map((st) => ({ st, s: Math.max(overlap(it.text, st.text), coverOf(it.text, st.text) * 0.6) })).sort((a, b) => b.s - a.s)[0];
      if (best && best.s >= 0.3) db().run("UPDATE owner_items SET agent_id = ?, agent = ?, job_id = ?, step_n = ? WHERE id = ?", [l.agent_id, l.agent, l.job_id, best.st.n, it.id]);
    }
    for (const st of j.steps) {
      const have = db().query("SELECT * FROM owner_items WHERE goal_id = ? AND agent_id = ? AND job_id = ? AND step_n = ?").get(goal, l.agent_id, l.job_id, st.n) as ItemRow | null;
      const p = st.status === "done" ? proofOf(st.evidence) : null;
      const status = st.status === "dropped" ? "dropped" : p ? "done" : j.closedAt != null ? "open" : "doing";
      const proof = p ? `${p.kind}: ${p.value}` : null;
      if (!have) db().run("INSERT INTO owner_items (goal_id, origin, text, agent_id, agent, job_id, step_n, status, proof, at, done_at, drop_reason) VALUES (?, 'brief', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [goal, st.text, l.agent_id, l.agent, l.job_id, st.n, status, proof, now, p ? st.closedAt ?? now : null, st.status === "dropped" ? st.reason ?? "dropped" : null]);
      else if (have.mark !== "unwanted" && (have.status !== status || have.proof !== proof))
        db().run("UPDATE owner_items SET status = ?, proof = ?, done_at = ?, drop_reason = ? WHERE id = ?", [status, proof, p ? have.done_at ?? st.closedAt ?? now : null, st.status === "dropped" ? st.reason ?? "dropped" : null, have.id]);
    }
  }
  // owner items follow the step they point at
  for (const it of itemsOf(goal).filter((x) => x.origin === "owner" && x.step_n != null && x.mark !== "unwanted")) {
    const st = it.agent_id && it.job_id != null ? jobOf(it.agent_id, it.job_id)?.steps.find((x) => x.n === it.step_n) : undefined; if (!st) continue;
    const p = st.status === "done" ? proofOf(st.evidence) : null, status = p ? "done" : st.status === "dropped" ? "dropped" : "doing";
    if (status !== it.status) db().run("UPDATE owner_items SET status = ?, proof = ?, done_at = ? WHERE id = ?", [status, p ? `${p.kind}: ${p.value}` : null, p ? now : null, it.id]);
  }
  const items = itemsOf(goal), live = items.filter((x) => x.status !== "dropped");
  const held = noAutoClose(goal), waits = closedSinceReopen(goal)?.length === 0; // waits: reopened and no job closed since, so it stays doing
  const back = () => { if (!waits) setGoal(goal, { status: "open", unlinked_pinged: 0, level_at: now }, now); };
  if (!openLink && g.status === "doing" && openTickets(goal).length) back(); // a parent with no open job waits for its tickets as open: setGoal refuses done
  else if ((!held && links.length && items.some((x) => x.status === "done") && live.every((x) => x.status === "done")) || jobsClose(goal)) {
    if (g.status !== "done") { setGoal(goal, { status: "done", done_at: now, stuck_level: 0, drop_reason: null }, now); notifyDone(goalById(goal)!); }
  } else if (g.status === "done") { // root's `goal done` (drop_reason set) stays unless new work opens; on a held goal only a job linked after that close is new work
    const newWork = openLink && (!held || links.some((l) => l.at > (g.done_at ?? 0) && jobEnd(l.agent_id, l.job_id) === "open"));
    if (newWork || g.drop_reason == null) setGoal(goal, { status: openLink ? "doing" : "open", done_at: null }, now); }
  else if (!openLink && links.length && g.status === "doing") back(); // every linked job closed with items left: back to open
}
function notifyDone(g: GoalRow) {
  if (g.status !== "done") return; // a parent that waits for its tickets
  const items = itemsOf(g.id).filter((x) => x.status === "done");
  const md = [`✅ G${g.id} done (${items.length}/${itemsOf(g.id).filter((x) => x.status !== "dropped").length} items): ${clip(g.text, 100)}`, ...items.map((x) => `- ${clip(x.text, 80)}: ${x.proof}`)].join("\n");
  try { ownerDeps.notify("done", g, md); } catch (e) { logEvent("warn", "owner notify failed", { error: String(e) }); }
}

// ---------- the gates ----------
export const linksOfJob = (agentId: string, job: number) => (ensureSchema(), db().query("SELECT * FROM owner_links WHERE agent_id = ? AND job_id = ?").all(agentId, job) as LinkRow[]);
/** After a step closes: the goals this job works on catch up now (a closed goal pushes at once, not on the next tick). */
/** The done or failed report closed the job: one job_closed line on each goal it works on (spec 5.1; the grade comes later, from job_scores). */
export function jobClosed(agentId: string, job: number, outcome: string, now = Date.now()) {
  if (!ownerAsksOn()) return;
  try { for (const l of linksOfJob(agentId, job)) workEvent(l.goal_id, "job_closed", { agentId, jobId: job }, { outcome }, now); } catch (e) { logEvent("warn", "job_closed not logged", { error: String(e) }); }
}
export function syncLinked(agentId: string, job: number, now = Date.now()) { if (!ownerAsksOn()) return; try { for (const l of linksOfJob(agentId, job)) syncGoal(l.goal_id, now); } catch (e) { logEvent("warn", "owner goal sync failed", { error: String(e) }); } }
/** After a done report: when no job on a linked goal is still open, its open tickets that never had a job close with it. */
export function closeBareTickets(agentId: string, job: number, now = Date.now()) {
  if (!ownerAsksOn()) return;
  try {
    for (const { goal_id: p } of linksOfJob(agentId, job)) {
      if (linksOf(p).some((l) => jobEnd(l.agent_id, l.job_id) === "open")) continue;
      for (const t of openTickets(p)) if (!linksOf(t).length) setGoal(t, { status: "done", done_at: now, drop_reason: `with G${p}: no job of its own` }, now);
    }
  } catch (e) { logEvent("warn", "tickets not closed", { error: String(e) }); }
}
/** step_done: a step of a job linked to an owner goal needs a verified commit, check, shot or file line. Returns the refusal, or null. */
export function stepGate(agentId: string, job: number, step: number, checked: Evidence[]): string | null {
  if (!ownerAsksOn()) return null;
  const l = linksOfJob(agentId, job)[0]; if (!l || proofOf(checked)) return null;
  return `agentnet: step ${job}.${step} is part of the owner's goal G${l.goal_id}. Close it with proof that checks out: a commit, a check line, a shot or a file on disk (none: and unverified lines are not enough).`;
}
/** The done report: every item of this job needs its proof (covers steps closed before the job was linked). */
export function reportGate(agentId: string, job: number, now = Date.now()): string | null {
  if (!ownerAsksOn()) return null;
  const links = linksOfJob(agentId, job); if (!links.length) return null;
  for (const l of links) syncGoal(l.goal_id, now);
  const bad = links.flatMap((l) => (db().query("SELECT * FROM owner_items WHERE goal_id = ? AND agent_id = ? AND job_id = ? AND status NOT IN ('done', 'dropped')").all(l.goal_id, agentId, job) as ItemRow[]));
  if (!bad.length) return null;
  return `agentnet: you cannot report done while ${bad.length} item${bad.length > 1 ? "s" : ""} of the owner's goal ${[...new Set(bad.map((x) => `G${x.goal_id}`))].join(", ")} ha${bad.length > 1 ? "ve" : "s"} no proof (${bad.slice(0, 5).map((x) => `step ${x.step_n}: ${clip(x.text, 50)}`).join("; ")}). Steps closed with none: or unverified lines do not count. Ask your boss to drop an item that is not needed.`;
}

// ---------- root tools ----------
export type Err = { error: string; status: 404 | 409 | 422 };
export function rootLink(goal: number, agent: string, now = Date.now()): GoalRow | Err {
  const g = goalById(goal); if (!g) return { error: "no such goal", status: 404 };
  // a finished agent is archived: its newest run still holds the job root links (closed jobs count too)
  const a = byName(agent) ?? (db().query("SELECT * FROM agents WHERE name = ? ORDER BY gen DESC LIMIT 1").get(agent) as AgentRow | null), s = a ? get(a.id) : null, j = s ? currentJob(s) : undefined;
  if (!a || !j) return { error: `${agent} has no job`, status: 404 };
  db().run("DELETE FROM owner_links WHERE agent_id = ? AND job_id = ? AND goal_id != ?", [a.id, j.id, goal]); // root's word replaces the one link of the job
  db().run("DELETE FROM owner_items WHERE agent_id = ? AND job_id = ? AND goal_id != ? AND origin = 'brief' AND goal_id NOT IN (SELECT goal_id FROM owner_links WHERE agent_id = ? AND job_id = ?)", [a.id, j.id, goal, a.id, j.id]);
  link(goal, a.id, a.name, j.id, "root", now); return goalById(goal)!;
}
export function rootDrop(goal: number, reason: string, now = Date.now()): GoalRow | Err {
  const g = goalById(goal); if (!g) return { error: "no such goal", status: 404 };
  if (!reason.trim()) return { error: "a reason is required", status: 422 };
  const open = g.kind === "project" ? openTickets(goal) : [];
  if (open.length) { const r = refusal("project_open", `G${goal} is a project with open epics ${open.map((k) => `G${k}`).join(", ")}`, "close or drop them first", 409, "drop"); return { error: r.error, status: 409 }; }
  setGoal(goal, { status: "dropped", drop_reason: clip(reason, 200) }, now); return goalById(goal)!;
}
/** `agentnet goal done G<n> "<why>"` (root): close a goal by hand. The reason is kept in drop_reason; a later sync does not reopen it unless new work opens. */
export function rootDone(goal: number, reason: string, now = Date.now(), by = "root"): GoalRow | Err {
  const g = goalById(goal); if (!g) return { error: "no such goal", status: 404 };
  if (!reason.trim()) return { error: "a reason is required", status: 422 };
  const kids = openTickets(goal); if (kids.length) return { error: `G${goal} has open tickets: ${kids.map((k) => `G${k}`).join(", ")}. Close or drop them first.`, status: 409 };
  setGoal(goal, { status: "done", done_at: now, stuck_level: 0, drop_reason: clip(`by ${by}: ${reason}`, 200) }, now); return goalById(goal)!;
}
/** `agentnet goal reopen G<n> ["<why>"]` (root): back to doing from any other status. The `reopened` event with `by` keeps
 *  the auto close off until a job closes done after it. */
export function rootReopen(goal: number, by: string, reason: string, now = Date.now()): GoalRow | Err {
  const g = goalById(goal); if (!g) return { error: "no such goal", status: 404 };
  if (g.dup_of) return { error: `G${goal} is merged into G${g.dup_of}. Reopen G${g.dup_of}.`, status: 409 };
  if (g.status === "doing") return { error: `G${goal} is already doing`, status: 409 };
  setGoal(goal, { status: "doing", done_at: null, drop_reason: null, stuck_level: 0, level_at: now }, now, { by, ...(reason.trim() ? { reason: clip(reason, 200) } : {}) });
  return goalById(goal)!;
}
/** The one-time pass: apply the auto-close rule to goals that are still open, doing or stuck, and list the goals with no job older than 24 h
 *  for root to drop or keep. `held` lists goals that close only if `loose` lets go of owner items that matched no step. A dry run (apply = false) writes nothing. It never drops or deletes a goal, and it never notifies. */
export function goalCleanup(apply: boolean, now = Date.now(), loose = false) {
  ensureSchema();
  const gs = db().query("SELECT * FROM owner_goals WHERE status IN ('open', 'doing', 'stuck') AND dup_of IS NULL AND kind IS NOT 'project' ORDER BY id").all() as GoalRow[];
  const close: { id: number; text: string; jobs: string[] }[] = [], held: { id: number; text: string; items: string[] }[] = [], noJob: { id: number; at: number; text: string }[] = [];
  for (const g of gs) {
    const links = linksOf(g.id);
    if (!links.length) { if (now - g.created_at > 24 * 3_600_000) noJob.push({ id: g.id, at: g.created_at, text: clip(g.text, 80) }); continue; }
    if (!jobsClose(g.id, loose)) { if (!loose && jobsClose(g.id, true)) held.push({ id: g.id, text: clip(g.text, 80), items: holding(g.id).map((x) => clip(x.text, 80)) }); continue; }
    close.push({ id: g.id, text: clip(g.text, 80), jobs: links.map((l) => `${l.agent}#${l.job_id} ${jobEnd(l.agent_id, l.job_id)}`) });
    if (apply) setGoal(g.id, { status: "done", done_at: now, stuck_level: 0, drop_reason: null }, now);
  }
  return { applied: apply, loose, scanned: gs.length, close, held, noJob };
}
export function rootItemLink(item: number, agent: string, step: number): ItemRow | Err {
  ensureSchema(); const it = db().query("SELECT * FROM owner_items WHERE id = ?").get(item) as ItemRow | null; if (!it) return { error: "no such item", status: 404 };
  const a = byName(agent), s = a ? get(a.id) : null, j = s ? currentJob(s) : undefined;
  if (!a || !j || !j.steps.some((x) => x.n === step)) return { error: `${agent} has no step ${step} in its job`, status: 404 };
  // The step's own brief item in this goal holds the same slot (unique goal/agent/job/step): the owner's item takes it over.
  db().run("DELETE FROM owner_items WHERE goal_id = ? AND agent_id = ? AND job_id = ? AND step_n = ? AND origin = 'brief' AND id != ?", [it.goal_id, a.id, j.id, step, item]);
  db().run("UPDATE owner_items SET agent_id = ?, agent = ?, job_id = ?, step_n = ? WHERE id = ?", [a.id, a.name, j.id, step, item]);
  syncGoal(it.goal_id); return db().query("SELECT * FROM owner_items WHERE id = ?").get(item) as ItemRow;
}
export function rootItemDone(item: number, ev: Evidence[], now = Date.now()): ItemRow | Err {
  ensureSchema(); const it = db().query("SELECT * FROM owner_items WHERE id = ?").get(item) as ItemRow | null; if (!it) return { error: "no such item", status: 404 };
  const p = proofOf(ev); if (!p) return { error: "proof needed: a commit, check, shot or file line that checks out", status: 422 };
  db().run("UPDATE owner_items SET status = 'done', proof = ?, done_at = ?, step_n = COALESCE(step_n, NULL) WHERE id = ?", [`${p.kind}: ${p.value}`, now, item]);
  const items = itemsOf(it.goal_id), g = goalById(it.goal_id)!;
  if (items.filter((x) => x.status !== "dropped").every((x) => x.status === "done") && g.status !== "done") { setGoal(g.id, { status: "done", done_at: now }, now); notifyDone(goalById(g.id)!); }
  return db().query("SELECT * FROM owner_items WHERE id = ?").get(item) as ItemRow;
}
export function goalsView(since = 0) {
  // since bounds the done goals only; open, doing and stuck are always listed
  ensureSchema();
  const gs = db().query("SELECT * FROM owner_goals WHERE dup_of IS NULL AND (status != 'done' OR done_at >= ?) ORDER BY id DESC LIMIT 300").all(since) as GoalRow[];
  // proof lines lose the home and projects prefix: "commit: ab12 /Users/x/projects/app" shows as "commit: ab12 app"
  const short = (p: string | null) => p && p.replace(/(?:\/Users|\/home)\/[^/\s]+\/(?:projects\/)?/g, "");
  return gs.map((g) => ({ ...g, coverage: g.coverage ? JSON.parse(g.coverage) as string[] : [], items: itemsOf(g.id).map((i) => ({ ...i, proof: short(i.proof) })), links: linksOf(g.id), related: relatedOf(g.id) }));
}

// ---------- push to the owner (config/owner-notify.json: {"command": [...], "digest_at": "21:30"}) ----------
export interface NotifyCfg { command: string[]; digest_at: string | null }
export function notifyConfig(): NotifyCfg | null {
  try { const j = JSON.parse(readFileSync(join(dir("config"), "owner-notify.json"), "utf8")) as Record<string, unknown>;
    const cmd = Array.isArray(j.command) ? j.command.map((x) => String(x).replace(/^~(?=\/)/, homedir())) : [];
    return cmd.length ? { command: cmd, digest_at: typeof j.digest_at === "string" && /^\d{2}:\d{2}$/.test(j.digest_at) ? j.digest_at : null } : null;
  } catch { return null; }
}
/** Run the owner's notify command with the Markdown on stdin (no shell, 20 s). True when it exited 0. */
export function runNotify(md: string): boolean {
  const c = notifyConfig(); if (!c) return false;
  try { const p = Bun.spawnSync(c.command, { stdin: new TextEncoder().encode(md), stdout: "ignore", stderr: "pipe", timeout: 20_000 }); if (p.exitCode !== 0) logEvent("warn", "owner notify command failed", { code: p.exitCode, err: new TextDecoder().decode(p.stderr).slice(0, 200) }); return p.exitCode === 0; }
  catch (e) { logEvent("warn", "owner notify command failed", { error: String(e) }); return false; }
}
const pending: { md: string; tries: number }[] = [];
/** Pushes wait for the next tick, so a burst (several goals closing in one minute) goes out as one message. */
export function queueNotify(md: string) { pending.push({ md, tries: 0 }); }
export function flushNotify(): number {
  if (!pending.length) return 0;
  const batch = pending.splice(0), md = batch.map((x) => x.md).join("\n\n");
  if (ownerDeps.send(md)) return batch.length;
  for (const x of batch) if (x.tries < 1) pending.push({ md: x.md, tries: x.tries + 1 }); // one retry on the next tick, never more
  return 0;
}
export const _resetNotify = () => { pending.length = 0; };
const digestFile = () => join(dir("data"), "owner-digest.json");
const localDay = (t: number) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
/** The evening digest: once a day at digest_at (server local time), only when a goal changed that day. Returns the text sent, or null. */
export function digestTick(now = Date.now(), at = notifyConfig()?.digest_at ?? null): string | null {
  if (!at) return null; ensureSchema();
  const d = new Date(now), [h, m] = at.split(":").map(Number) as [number, number];
  if (d.getHours() * 60 + d.getMinutes() < h * 60 + m) return null;
  const day = localDay(now); try { if ((JSON.parse(readFileSync(digestFile(), "utf8")) as { day?: string }).day === day) return null; } catch { /* first */ }
  const start = new Date(now); start.setHours(0, 0, 0, 0);
  const touched = (db().query("SELECT COUNT(*) AS n FROM owner_goals WHERE updated_at >= ? AND dup_of IS NULL AND kind IS NOT 'project'").get(start.getTime()) as { n: number }).n;
  mkdirSync(dir("data"), { recursive: true }); writeFileSync(digestFile(), JSON.stringify({ day }));
  if (!touched) return null;
  const by = (st: string) => db().query("SELECT * FROM owner_goals WHERE status = ? AND dup_of IS NULL AND kind IS NOT 'project' ORDER BY id").all(st) as GoalRow[];
  const doneToday = (db().query("SELECT * FROM owner_goals WHERE status = 'done' AND done_at >= ? AND kind IS NOT 'project' ORDER BY done_at").all(start.getTime()) as GoalRow[]);
  const stuck = by("stuck"), doing = by("doing"), open = by("open");
  const line = (g: GoalRow) => { const it = itemsOf(g.id).filter((x) => x.status !== "dropped"); return `- G${g.id} ${clip(g.text, 70)} (${it.filter((x) => x.status === "done").length}/${it.length})`; };
  const md = [`Today: ${doneToday.length} done, ${doing.length} in work, ${stuck.length} stuck, ${open.length} without a job.`,
    ...(stuck.length ? ["", "Stuck:", ...stuck.map(line)] : []), ...(doing.length ? ["", "In work:", ...doing.map(line)] : []), ...(open.length ? ["", "No job yet:", ...open.map(line)] : [])].slice(0, 16).join("\n");
  ownerDeps.send(md); return md;
}

// ---------- the owner's own taps on the Asks page ----------
export function ownerMark(item: number, mark: string, now = Date.now()): ItemRow | Err {
  ensureSchema(); const it = db().query("SELECT * FROM owner_items WHERE id = ?").get(item) as ItemRow | null; if (!it) return { error: "no such item", status: 404 };
  if (mark !== "wrong" && mark !== "unwanted" && mark !== "clear") return { error: "mark is wrong, unwanted or clear", status: 422 };
  if (mark === "clear") db().run("UPDATE owner_items SET mark = NULL, status = CASE WHEN drop_reason = 'owner: not wanted' THEN 'doing' ELSE status END, drop_reason = CASE WHEN drop_reason = 'owner: not wanted' THEN NULL ELSE drop_reason END WHERE id = ?", [item]);
  else if (mark === "unwanted") db().run("UPDATE owner_items SET mark = 'unwanted', status = 'dropped', drop_reason = 'owner: not wanted' WHERE id = ?", [item]);
  else db().run("UPDATE owner_items SET mark = 'wrong' WHERE id = ?", [item]);
  const g = goalById(it.goal_id)!; setGoal(g.id, {}, now); syncGoal(g.id, now);
  if (mark !== "clear") { toRoot(`The owner marked item ${it.agent ? `${it.agent} step ${it.step_n}` : `#${it.id}`} of G${g.id} as ${mark === "wrong" ? "wrong" : "not wanted"}: ${clip(it.text, 120)}`, `G${g.id}: owner marked an item ${mark}`); learn({ type: "mark", goal: g, text: it.text, about: null, item: it, mark }); }
  return db().query("SELECT * FROM owner_items WHERE id = ?").get(item) as ItemRow;
}
export function ownerMissing(goal: number, text: string, now = Date.now()): ItemRow | Err {
  const g = goalById(goal); if (!g) return { error: "no such goal", status: 404 };
  const t = text.replace(/\s+/g, " ").trim().slice(0, 200); if (!t) return { error: "say what is missing", status: 422 };
  const id = Number(db().run("INSERT INTO owner_items (goal_id, origin, text, status, mark, at) VALUES (?, 'owner', ?, 'open', 'missing', ?)", [goal, t, now]).lastInsertRowid);
  setGoal(goal, g.status === "done" ? { status: linksOf(goal).length ? "doing" : "open", done_at: null } : {}, now);
  toRoot(`The owner says G${goal} misses: ${t}\nAdd a step or a job for it (owner_item_link when a step covers it).`, `G${goal}: owner says something is missing`);
  learn({ type: "mark", goal: g, text: t, about: null, item: null, mark: "missing" });
  return db().query("SELECT * FROM owner_items WHERE id = ?").get(id) as ItemRow;
}
export function ownerHeart(goal: number, now = Date.now()): GoalRow | Err {
  const g = goalById(goal); if (!g) return { error: "no such goal", status: 404 };
  setGoal(goal, { note: clip(`${g.note ? `${g.note} · ` : ""}♥ liked`, 500) }, now);
  learn({ type: "praise", goal: g, text: "liked on the Asks page", about: null });
  return goalById(goal)!;
}

// ---------- the tick ----------
/** When the first message reached an agent (agentnet's own do not count), or null. */
const firstPrompt = (agentId: string) => (db().query("SELECT MIN(created_at) AS at FROM messages WHERE to_agent = ? AND from_agent != ?").get(agentId, SERVICE().id) as { at: number | null }).at;
const lastProgress = (g: GoalRow): number => {
  let t = g.level_at ?? g.updated_at;
  for (const l of linksOf(g.id)) { const j = jobOf(l.agent_id, l.job_id); t = Math.max(t, l.at, j && !j.brief ? firstPrompt(l.agent_id) ?? 0 : 0); for (const st of j?.steps ?? []) if (st.closedAt != null) t = Math.max(t, st.closedAt); }
  return t;
};
const lastTool = (agentId: string) => { const s = get(agentId); const t = s?.lastTool; return t ? `${t.tool}${t.target ? ` ${clip(t.target, 60)}` : ""}` : "no tool yet"; };
/** No job brief, no message yet and no work in its boot turn: the agent waits for its first prompt. */
const waitsForPrompt = (l: LinkRow): boolean => {
  const s = get(l.agent_id), j = jobOf(l.agent_id, l.job_id); if (!s || !j || j.brief || s.turns > 1 || (s.turns === 1 && !j.steps.length)) return false;
  return !j.steps.some((x) => x.workCalls || x.closedAt != null) && firstPrompt(l.agent_id) == null;
};
/** Links, items, unlinked pings, the stall ladder and the coverage check. Async only for the coverage call. Pings are stored on the row. */
export async function ownerTick(now = Date.now()): Promise<void> {
  ensureSchema();
  const gs = db().query("SELECT * FROM owner_goals WHERE status IN ('open', 'doing', 'stuck') AND dup_of IS NULL").all() as GoalRow[];
  const unlinked: GoalRow[] = [], first = firstScanAt();
  for (const g0 of gs) {
    syncGoal(g0.id, now); const g = goalById(g0.id)!; if (g.status === "done" || g.status === "dropped") continue;
    const links = linksOf(g.id);
    if (!links.length) { if (!g.unlinked_pinged && now - g.created_at >= UNLINKED_MS && g.created_at >= first) { unlinked.push(g); setGoal(g.id, { unlinked_pinged: 1 }, now); } continue; }
    const working = links.filter((l) => jobEnd(l.agent_id, l.job_id) === "open");
    if (!working.length) continue;
    // an agent that stays (standing, or with a channel) has no step to close; one that waits for its first prompt has no work yet
    const live = working.filter((l) => !stays(db().query("SELECT director, standing, channel FROM agents WHERE id = ?").get(l.agent_id) as AgentRow | null) && !waitsForPrompt(l));
    // blocked counts only when the agent stopped working after it said so: a hook refusal reported as blocked while tools keep running is not a stall
    const blocked = new Map(live.flatMap((l) => { const s = get(l.agent_id), r = s?.reported; return r?.phase === "blocked" && !(s?.lastTool && s.lastTool.at > r.at) ? [[l.agent, `${l.agent} is blocked: ${clip((r.blockedOn ?? r.doing ?? "no reason given").replace(/^blocked:\s*|[.\s]+$/gi, ""), 160)}`] as const] : []; }));
    const since = lastProgress(g), late = live.length ? Math.max(0, Math.min(3, Math.floor((now - since) / STALL_MS))) : 0, level = Math.max(late, blocked.size ? 2 : 0);
    if (level <= g.stuck_level) { if (level === 0 && g.stuck_level) setGoal(g.id, { stuck_level: 0, ...(g.status === "stuck" && !g.verify_fails ? { status: "doing" } : {}) }, now); continue; }
    const mins = Math.round((now - since) / MIN), why = [...(late ? [`no step closed for ${mins} min`] : []), ...blocked.values()].join("; "), open = itemsOf(g.id).filter((x) => x.status === "doing" || x.status === "open");
    if (level >= 1 && g.stuck_level < 1) for (const name of new Set(open.map((x) => x.agent).filter((x) => x && !blocked.has(x) && live.some((l) => l.agent === x)) as string[]))
      toAgent(name, `Owner goal G${g.id}: ${why}. ${late ? "Close a step with proof, or report blocked." : "This is for your information. Go on with your own step."}`, `G${g.id}: ${late ? `no step for ${mins} min` : `${[...blocked.keys()].join(", ")} blocked`}`);
    if (level >= 2 && g.stuck_level < 2)
      toRoot(`Owner goal G${g.id} is stalling (${why}): ${clip(g.text, 140)}\n${live.map((l) => `- ${l.agent} job ${l.job_id}, last: ${lastTool(l.agent_id)}`).join("\n")}`, `G${g.id} stalling`);
    if (level >= 3 && g.stuck_level < 3) {
      setGoal(g.id, { status: "stuck" }, now);
      const md = [`⚠️ G${g.id} stuck ${Math.floor(mins / 60)}h${String(mins % 60).padStart(2, "0")}: ${clip(g.text, 100)}`, ...live.map((l) => `- ${l.agent}, last: ${lastTool(l.agent_id)}`)].join("\n");
      try { ownerDeps.notify("stuck", goalById(g.id)!, md); } catch (e) { logEvent("warn", "owner notify failed", { error: String(e) }); }
    }
    setGoal(g.id, { stuck_level: level }, now);
  }
  if (unlinked.length) toRoot(`${unlinked.length} owner goal${unlinked.length > 1 ? "s have" : " has"} had no job for 30 min. Spawn or job_open with a line \`Goal: G<n>\` in the brief, or drop it (owner_goal_drop).\n${unlinked.map((g) => `- G${g.id}: ${clip(g.text, 140)}`).join("\n")}`, `owner goals: ${unlinked.length} without a job`);
  await coverageTick(now);
  await describeTick(now);
  flushNotify(); digestTick(now);
}
/** Lines of a brief's report section, which the coverage model returns as asks. Narrow: "show the commit in the chat" stays. */
const REPORT_LINE = [/^(done )?report:?( (with|the|a))?( (commit|test|pass|fail|shot|screenshot|result|hash|what|not[ -]tested)\b|$)/i, /\bcommit(ted)? (on|to) (branch )?work\//i,
  /\b(?=[a-f]*\d)(?=\d*[a-f])[0-9a-f]{7,40}\b/, /^(the )?commit hash(es)?$/i, /\bPASS(\/FAIL)? (lines?|table)\b/, /^(\S+ ){0,3}not tested\b/i, /\bshot paths?\b/i];
/** One coverage call per goal (again after an owner follow-up resets coverage_at), once its work is quiet: the goal and its tickets
 *  have no open job and no open ticket, and the newest job closed 10 min to 24 h ago. A ticket gets no call of its own. */
export async function coverageTick(now = Date.now()) {
  const gs = db().query(`SELECT * FROM owner_goals WHERE status IN ('open', 'doing', 'stuck', 'done') AND dup_of IS NULL AND ${ownerGoalSql()} AND coverage_at IS NULL`).all() as GoalRow[];
  for (const g of gs) {
    if (g.status === "done") continue; // a done goal has nothing left to cover: no model call, no ping (G677)
    const tickets = db().query("SELECT * FROM owner_goals WHERE parent_id = ? AND dup_of IS NULL AND status != 'dropped'").all(g.id) as GoalRow[];
    const family = [g.id, ...tickets.map((t) => t.id)], links = family.flatMap(linksOf);
    if (!links.length || openTickets(g.id).length || links.some((l) => jobEnd(l.agent_id, l.job_id) === "open")) continue;
    const quiet = now - Math.max(...links.map((l) => jobOf(l.agent_id, l.job_id)?.closedAt ?? 0));
    if (quiet < 10 * MIN || quiet > 24 * 60 * MIN) continue;
    // his words = the goal plus his own items (explicit list, follow-ups, "missing"); compared with the family's brief items, plan steps and tickets
    const kept = (x: ItemRow) => x.status !== "dropped" && x.mark !== "unwanted";
    const briefs = family.flatMap(itemsOf).filter((x) => kept(x) && x.origin === "brief").map((x) => x.text);
    // a step that an owner item takes has no brief item (syncGoal), so the family's plans are read too
    const steps = links.flatMap((l) => jobOf(l.agent_id, l.job_id)?.steps.filter((x) => x.status !== "dropped").map((x) => x.text) ?? []);
    const items = [...new Set([...briefs, ...steps, ...tickets.map((t) => t.title ?? t.text)])];
    // an owner item dropped with a reason (root's "no bug") is answered: a phrase of it is covered
    const answered = family.flatMap(itemsOf).filter((x) => x.origin === "owner" && x.status === "dropped" && x.drop_reason).map((x) => x.text);
    if (!items.length) continue;
    const words = [g.text, ...itemsOf(g.id).filter((x) => kept(x) && x.origin === "owner").map((x) => x.text)].join("\n");
    const r = await ownerDeps.model(COVERAGE, `Owner's words:\n${redactText(words).slice(0, TEXT_CAP)}\n\nItems:\n${items.map((x) => `- ${x}`).join("\n")}`);
    db().run("INSERT OR IGNORE INTO owner_msgs (source, msg_id, ts, text, kind, goal_id, tokens, at) VALUES ('coverage', ?, ?, '', 'coverage', ?, ?, ?)", [`G${g.id}@${now}`, now, g.id, r?.tokens ?? 0, now]);
    const j = r ? jsonOf(r.text) : null, unc = (Array.isArray(j?.uncovered) ? j!.uncovered as unknown[] : []).map((x) => clip(String(x), 120))
      .filter((p) => p && !items.some((x) => coverOf(p, x) >= 0.6) && !answered.some((x) => coverOf(p, x) >= 0.6) && !REPORT_LINE.some((re) => re.test(p)) && coverOf(p, words) >= 0.5).slice(0, 8);
    setGoal(g.id, { coverage: JSON.stringify(unc), coverage_at: now }, now);
    if (unc.length) toRoot(`Owner goal G${g.id}: no item covers ${unc.map((x) => `"${x}"`).join(", ")}. Add a step or a job, or tell the owner why not.`, `G${g.id}: not covered`);
  }
}
/** What the describe call reads: the owner's messages on the goal's chain (else the goal's text), its items, and its linked jobs' state. */
function describeInput(g: GoalRow): string {
  const msgs = db().query(`SELECT c.role, m.text FROM owner_goal_msgs c JOIN owner_msgs m ON m.source = c.source AND m.msg_id = c.msg_id WHERE c.goal_id = ? ORDER BY c.at, c.msg_id`).all(g.id) as { role: string; text: string }[];
  const words = msgs.length ? msgs.map((m) => `- ${m.role}: ${clip(redactText(m.text), 600)}`) : [`- ask: ${clip(redactText(g.text), 600)}`];
  const items = itemsOf(g.id).filter((x) => x.status !== "dropped" && x.mark !== "unwanted").slice(0, 20).map((x) => `- [${x.status}] ${clip(x.text, 120)}`);
  const jobs = linksOf(g.id).map((l) => { const j = jobOf(l.agent_id, l.job_id), line = (db().query("SELECT job FROM agents WHERE id = ?").get(l.agent_id) as { job: string | null } | null)?.job;
    return `- ${l.agent} job ${l.job_id}: ${jobEnd(l.agent_id, l.job_id)}${line ? `, ${clip(line, 120)}` : ""}${j ? ` (${j.steps.filter((x) => x.status === "done").length}/${j.steps.length} steps done)` : ""}`; });
  return [`The owner's messages, oldest first:`, ...words, "", "Items:", ...(items.length ? items : ["(none)"]), "", "Jobs:", ...(jobs.length ? jobs : ["(none yet)"]),
    ...(g.title ? ["", `Title now: ${g.title}`] : [])].join("\n").slice(0, 3 * TEXT_CAP);
}
/** A done or dropped goal keeps the title and description it has: a late job (a probe, a check) never rewrites them. */
const textKept = (g: GoalRow | null | undefined) => !g || (g.status === "done" || g.status === "dropped") && g.description != null;
/** One describe call for goal `id`: writes the description, and the title unless root's title stands (an owner message ends it) or a job close
 *  only refreshes what is left. The tokens go on an owner_msgs row of `kind` (describe counts in today's tokens, backfill does not). */
export async function describeGoal(id: number, now = Date.now(), kind: "describe" | "backfill" = "describe"): Promise<{ ok: boolean; tokens: number }> {
  const g = goalById(id); if (!g || textKept(g)) return { ok: false, tokens: 0 };
  const r = await ownerDeps.model(DESCRIBE, describeInput(g));
  db().run("INSERT OR IGNORE INTO owner_msgs (source, msg_id, ts, text, kind, goal_id, tokens, at) VALUES (?, ?, ?, '', ?, ?, ?, ?)", [kind, `G${id}@${now}`, now, kind, id, r?.tokens ?? 0, now]);
  const d = described(r ? jsonOf(r.text) : null); if (!d.title) { logEvent("warn", "goal not described", { goal: id }); return { ok: false, tokens: r?.tokens ?? 0 }; }
  if (textKept(goalById(id))) return { ok: false, tokens: r?.tokens ?? 0 }; // closed while the model answered
  const title = g.desc_due === 1 || !g.title || g.title_by !== "root" && kind === "backfill" ? d.title : g.title;
  const f = { title, title_by: title === d.title ? "model" : g.title_by ?? null, description: d.description, desc_at: now, desc_due: 0 };
  // a live describe follows a real change, so the row moves; the backfill names old goals and keeps their last change
  if (kind === "describe") setGoal(id, f, now);
  else db().run("UPDATE owner_goals SET title = ?, title_by = ?, description = ?, desc_at = ?, desc_due = 0 WHERE id = ?", [f.title, f.title_by, f.description, now, id]);
  return { ok: true, tokens: r?.tokens ?? 0 };
}
/** Goals the model must describe again: an owner message or root changed them (desc_due), or a linked job closed after the last description. */
export async function describeTick(now = Date.now(), max = 5) {
  ensureSchema();
  const gs = db().query("SELECT * FROM owner_goals WHERE status != 'dropped' AND dup_of IS NULL AND (desc_due = 1 OR desc_at IS NOT NULL) ORDER BY desc_due DESC, updated_at DESC").all() as GoalRow[];
  let n = 0;
  for (const g of gs) {
    if (n >= max) return;
    if (textKept(g)) continue; // not counted in `max`: it stays closed and would hold a place on every tick
    if (g.desc_due !== 1 && !linksOf(g.id).some((l) => { const c = jobOf(l.agent_id, l.job_id)?.closedAt; return c != null && c > g.desc_at!; })) continue;
    await describeGoal(g.id, now); n++;
  }
}
/** The one-time backfill: every goal that is not dropped and has no description. Dry run lists them; apply makes one call each. */
export async function describeBackfill(apply: boolean, now = Date.now(), limit = Infinity, par = 1) {
  ensureSchema();
  const goals = (db().query("SELECT id FROM owner_goals WHERE status != 'dropped' AND dup_of IS NULL AND description IS NULL ORDER BY id").all() as { id: number }[]).map((r) => r.id).slice(0, limit);
  let calls = 0, tokens = 0; const failed: number[] = [];
  for (let i = 0; apply && i < goals.length; i += par) // `par` calls at a time
    for (const [k, r] of (await Promise.all(goals.slice(i, i + par).map((id) => describeGoal(id, Math.max(now, Date.now()), "backfill")))).entries()) { calls++; tokens += r.tokens; if (!r.ok) failed.push(goals[i + k]!); }
  return { apply, goals, calls, tokens, failed };
}
// ---------- the merge pass: goals filed more than once for the same work become one ----------
const MERGE = `You read the work goals of the owner of a home server. Reply with JSON only: {"same":[[1,2]],"related":[[3,4]]}
same = groups of goals that are one piece of work (the same feature, page, bug, purchase or question thread) filed more than once: asked again, or a follow-up, detail, question, answer or correction that became its own goal. A group can hold many goals: one talk that became several goals within an hour is one group. Read his own words ("he asked"), not only the title: a short message with no subject ("any in bol?", "maybe 3 of them") made minutes after another goal goes on that goal, also when its title sounds like other work. A dropped goal often is such a copy. Different features or fixes of the same app are not the same work: put them in related. Put a goal in one group at most.
related = pairs of goals that are different work on the same app or feature, or where one builds on the other. Never two goals of one same group.`;
/** One model call over every open, doing or stuck goal and every goal done or dropped in the last 7 days, each with his first words:
 *  groups of the same work (each keeps its oldest goal that is not dropped) and related pairs. Changes nothing: scripts/goal-merge.ts
 *  prints it (dry run) and applies it with mergeGoals and relate. */
export async function mergePlan(now = Date.now(), model?: string) {
  ensureSchema();
  const gs = db().query(`SELECT * FROM owner_goals WHERE dup_of IS NULL AND kind IS NOT 'project' AND (status IN ('open', 'doing', 'stuck') OR (status = 'done' AND done_at >= ?1)
    OR (status = 'dropped' AND created_at >= ?1)) ORDER BY id`).all(now - DEDUP_DAYS * 86_400_000) as GoalRow[];
  const ids = new Set(gs.map((g) => g.id)), day = (t: number) => new Date(t).toISOString().slice(0, 16).replace("T", " ");
  const input = gs.map((g) => `${g.id}: [${g.status}] ${day(g.created_at)} ${clip(redactText(g.title ?? g.text), 90)}${g.description ? ` - ${clip(redactText(g.description), 200)}` : ""} | he asked: ${clip(redactText(g.text), 160)}`).join("\n");
  const r = gs.length > 1 ? await ownerDeps.model(MERGE, `The goals (number: [state] made, title - description | he asked: his first message):\n${input}`, model) : null;
  const j = r ? jsonOf(r.text) : null, used = new Set<number>(), groups: { keep: number; dups: number[] }[] = [];
  for (const raw of Array.isArray(j?.same) ? j.same : []) {
    const g = [...new Set((Array.isArray(raw) ? raw : []).map(Number))].filter((x) => ids.has(x)).sort((a, b) => a - b);
    const keep = g.find((x) => gs.find((r) => r.id === x)!.status !== "dropped");
    if (g.length < 2 || keep == null || g.some((x) => used.has(x))) continue;
    for (const x of g) used.add(x);
    groups.push({ keep, dups: g.filter((x) => x !== keep) });
  }
  const group = (x: number) => groups.findIndex((g) => g.keep === x || g.dups.includes(x)), seen = new Set<string>(), related: [number, number][] = [];
  for (const raw of Array.isArray(j?.related) ? j.related : []) {
    const [a, b] = (Array.isArray(raw) ? raw : []).map(Number); if (!ids.has(a!) || !ids.has(b!) || a === b || (group(a!) >= 0 && group(a!) === group(b!))) continue;
    const k = `${Math.min(a!, b!)}-${Math.max(a!, b!)}`; if (!seen.has(k)) { seen.add(k); related.push([Math.min(a!, b!), Math.max(a!, b!)]); }
  }
  return { goals: gs.length, tokens: r?.tokens ?? 0, groups, related };
}
/** Merge goals `dups` into `keep`: their owner messages (an ask becomes a detail), items and job links move onto it, their relations follow,
 *  each copy gets dup_of and is dropped, the pair is kept as a duplicate relation. The kept goal is described again and reopens when a copy was open. */
export function mergeGoals(keep: number, dups: readonly number[], now = Date.now()): { keep: number; merged: number[] } | Err {
  ensureSchema(); const k = goalById(keep);
  if (!k || k.dup_of != null) return { error: `G${keep} is missing or merged into another goal`, status: 422 };
  const ds = [...new Set(dups)]; if (!ds.length || ds.includes(keep)) return { error: "name other goals to merge into it", status: 422 };
  for (const d of ds) if (!goalById(d)) return { error: `no goal G${d}`, status: 404 };
  let open = false;
  db().transaction(() => {
    for (const d of ds) {
      const g = goalById(d)!; if (["open", "doing", "stuck"].includes(g.status)) open = true;
      db().run("UPDATE owner_msgs SET goal_id = ? WHERE goal_id = ?", [keep, d]);
      db().run("UPDATE owner_goal_msgs SET goal_id = ?, role = CASE role WHEN 'ask' THEN 'detail' ELSE role END WHERE goal_id = ?", [keep, d]);
      db().run("UPDATE OR IGNORE owner_items SET goal_id = ? WHERE goal_id = ?", [keep, d]); db().run("DELETE FROM owner_items WHERE goal_id = ?", [d]); // a step the kept goal has keeps its own item
      db().run("INSERT OR IGNORE INTO owner_links (goal_id, agent_id, agent, job_id, how, at) SELECT ?, agent_id, agent, job_id, how, at FROM owner_links WHERE goal_id = ?", [keep, d]);
      db().run("DELETE FROM owner_links WHERE goal_id = ?", [d]);
      for (const r of relatedOf(d)) if (r.id !== keep) relate(keep, r.id, r.kind, "merge", now);
      setGoal(d, { dup_of: keep, status: "dropped", drop_reason: `same work as G${keep}` }, now);
      relate(keep, d, "duplicate", "merge", now);
    }
    const live = linksOf(keep).some((l) => jobOf(l.agent_id, l.job_id)?.closedAt == null && jobOf(l.agent_id, l.job_id) != null);
    setGoal(keep, { desc_due: 1, coverage_at: null, ...(open && k.status === "done" ? { status: live ? "doing" : "open", done_at: null } : {}) }, now);
  })();
  return { keep, merged: ds };
}
let scanning = false;
/** Read new owner messages and ingest them one by one (one model call at a time). */
export async function scanTick(now = Date.now()) {
  if (scanning) return; scanning = true;
  try { const cfg = ownerConfig(); if (!cfg) return; for (const m of scanFiles(cfg, now)) await ingest(m, now); } finally { scanning = false; }
}
let timer: ReturnType<typeof setInterval> | null = null;
export function startOwnerTimer() {
  if (timer || !ownerAsksOn()) return;
  timer = setInterval(() => { void (async () => { try { await held("tick owner-scan", () => scanTick()); await held("tick owner", () => ownerTick()); } catch (e) { logEvent("warn", "owner tick failed", { error: String(e) }); } })(); }, 60_000); timer.unref?.();
}
