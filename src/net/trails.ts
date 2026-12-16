// Agent trails: a small SQLite FTS5 index (own file var/data/trails.db, never the live Server OS DB) over
// (a) decision notes agents leave at task_done / report done (var/trails/*.md) and
// (b) Entire checkpoints (refs/entire/checkpoints/*, local only) plus Entire sessions that never got a commit.
// Only prompts, file paths, ids and agent-written notes are indexed: no transcripts, no tool outputs.
// Reindex is lazy and incremental (on search, at most every REINDEX_MS), so no cron or daemon is needed.
// It runs on the service's one thread, in slices of SLICE_MS with a turn of the loop between them (G648).
// Design: docs/research/trail-tools-vetting.md, root approval agentnet #115 ("go fts5"), auto-inject #116.
import { slowSql } from "../core/slowLog";
import { Database } from "bun:sqlite";
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, isAbsolute, join, resolve } from "node:path";
import { ROOT } from "../core/config";
import { bindArtifact } from "./artifacts/bind";
import { db as mainDb } from "../core/db";

export interface TrailHit { id: string; kind: "note" | "commit" | "checkpoint" | "session" | "cass"; repo: string; date: string; agent: string; title: string; files: string[]; snippet: string; checkpoint: string; commit: string; score: number; matched: number;
  /** Step 8b graded memory (notes only): the job's reward 0-5 once it is settled, and the agent generation and job that wrote it. */
  reward?: number | null; agentId?: string | null; job?: number | null }
export interface TrailConfig { repos: string[]; inject: boolean; off_agents: string[]; min_terms: number; min_ratio: number }
export interface Decision { chosen: string; rejected?: string; why?: string }
export interface NoteFields { goal?: string; decisions?: (Decision | string)[] | string; files?: string[] | string; gotchas?: string[] | string; result?: string }

const HOME = homedir();
const INDEX_VERSION = "5", REINDEX_MS = 60_000, SLICE_MS = 25, HEAD_BYTES = 200_000, PROMPT_MAX = 600, OUT_MAX = 1500, MAX_HITS = 3;
const STOP = new Set("the and for with that this from into your you are was were have has had not but all any can our out via per its it's then than them they what when where which who why how let get got also just only more most some such each very will would should could about after before over under onto off".split(" "));

export const trailsDir = () => join(ROOT, "trails");
const dbFile = () => join(ROOT, "data", "trails.db");
const configFile = () => join(ROOT, "config", "trails.json");
export const injectLog = () => join(ROOT, "logs", "trail-inject.jsonl");
const tilde = (p: string) => (p.startsWith("~/") ? join(HOME, p.slice(2)) : p);

/** var/config/trails.json, read on each call (the A/B harness flips `inject` / `off_agents` without a restart). */
export function trailConfig(): TrailConfig {
  const d: TrailConfig = { repos: process.env.TRAILS_DEFAULT_REPO ? [process.env.TRAILS_DEFAULT_REPO] : [], inject: true, off_agents: [], min_terms: 2, min_ratio: 0.25 };
  try { const j = JSON.parse(readFileSync(configFile(), "utf8")) as Partial<TrailConfig>; Object.assign(d, j); } catch { /* defaults */ }
  d.repos = d.repos.map(tilde);
  if (process.env.AGENTNET_TRAIL_INJECT === "0") d.inject = false;
  return d;
}

let handle: Database | null = null, lastIndex = 0;
/** The run in progress, and the one forced run that waits behind it. */
let running: Promise<void> | null = null, queued: Promise<void> | null = null;
/** Tests point this at :memory:. */
export function useTrailDb(d: Database | null) { handle = d; lastIndex = 0; running = queued = null; if (d) init(d); }
function tdb(): Database {
  if (handle) return handle;
  mkdirSync(join(ROOT, "data"), { recursive: true });
  handle = slowSql(new Database(dbFile(), { create: true })); init(handle); return handle;
}
function init(d: Database) {
  d.run("PRAGMA journal_mode = WAL");
  d.run(`CREATE VIRTUAL TABLE IF NOT EXISTS trail_fts USING fts5(id UNINDEXED, kind UNINDEXED, repo UNINDEXED, date UNINDEXED, agent UNINDEXED,
    checkpoint UNINDEXED, commit_sha UNINDEXED, title, files, body, tokenize = 'porter unicode61')`);
  d.run("CREATE TABLE IF NOT EXISTS trail_src (id TEXT PRIMARY KEY, key TEXT NOT NULL)");
  // Step 8b: a note's job and its reward. Not derived from the files alone (settle writes the reward), so the version reset below keeps it.
  d.run("CREATE TABLE IF NOT EXISTS note_meta (id TEXT PRIMARY KEY, agent_id TEXT, job_id INTEGER, reward REAL)");
  d.run("CREATE INDEX IF NOT EXISTS note_meta_job ON note_meta (agent_id, job_id)");
  // The index is derived data: when the way documents are built changes, bump INDEX_VERSION and it rebuilds from the sources.
  if ((d.query("SELECT key FROM trail_src WHERE id = '__version'").get() as { key: string } | null)?.key !== INDEX_VERSION) {
    d.run("DELETE FROM trail_fts"); d.run("DELETE FROM trail_src");
    d.run("INSERT INTO trail_src (id, key) VALUES ('__version', ?)", [INDEX_VERSION]);
  }
}
interface Doc { id: string; kind: TrailHit["kind"]; repo: string; date: string; agent: string; checkpoint: string; commit: string; title: string; files: string[]; body: string }
function upsert(d: Database, doc: Doc, key: string) {
  const prev = d.query("SELECT key FROM trail_src WHERE id = ?").get(doc.id) as { key: string } | null;
  if (prev?.key === key) return false;
  d.run("DELETE FROM trail_fts WHERE id = ?", [doc.id]);
  d.run("INSERT INTO trail_fts (id, kind, repo, date, agent, checkpoint, commit_sha, title, files, body) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    [doc.id, doc.kind, doc.repo, doc.date, doc.agent, doc.checkpoint, doc.commit, doc.title, doc.files.join("\n"), doc.body]);
  d.run("INSERT INTO trail_src (id, key) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET key = excluded.key", [doc.id, key]);
  return true;
}
const known = (d: Database, id: string, key: string) => (d.query("SELECT key FROM trail_src WHERE id = ?").get(id) as { key: string } | null)?.key === key;

// ---------- decision notes ----------
const list = (v: unknown): string[] => (Array.isArray(v) ? v : typeof v === "string" && v.trim() ? v.split("\n") : []).map((x) => (typeof x === "string" ? x : JSON.stringify(x)).replace(/^\s*-\s*/, "").trim()).filter(Boolean);
const decisionLine = (x: Decision | string) => typeof x === "string" ? x : [`chose ${x.chosen}`, x.rejected ? `over ${x.rejected}` : "", x.why ? `because ${x.why}` : ""].filter(Boolean).join(" ");
export const hasNoteFields = (b: Record<string, unknown>) => ["goal", "decisions", "files", "gotchas", "result"].some((k) => b[k] != null && b[k] !== "" && !(Array.isArray(b[k]) && !(b[k] as unknown[]).length));
const oneLine = (s: unknown, n: number) => String(s ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, n);
/** Writes var/trails/<date>-<agent>-<slug>.md and indexes it at once. Returns the file path. */
export function writeNote(meta: { agent: string; task: string; repo: string | null; agentId?: string | null; job?: number | null }, f: NoteFields, now = new Date()) {
  mkdirSync(trailsDir(), { recursive: true });
  const date = now.toISOString().slice(0, 10), slug = meta.task.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "task";
  let file = join(trailsDir(), `${date}-${meta.agent}-${slug}.md`);
  for (let i = 2; existsSync(file); i++) file = join(trailsDir(), `${date}-${meta.agent}-${slug}-${i}.md`);
  const decisions = (Array.isArray(f.decisions) ? f.decisions : list(f.decisions)).map(decisionLine).map((s) => oneLine(s, 400)).filter(Boolean);
  const sec = (h: string, items: string[]) => (items.length ? `\n## ${h}\n${items.map((x) => `- ${x}`).join("\n")}\n` : "");
  const md = `---\nagent: ${oneLine(meta.agent, 40)}\ntask: ${oneLine(meta.task, 200)}\nrepo: ${oneLine(meta.repo ?? "", 200)}\ndate: ${now.toISOString()}\n${meta.agentId ? `agent_id: ${oneLine(meta.agentId, 60)}\n` : ""}${meta.job != null ? `job: ${Math.floor(meta.job)}\n` : ""}---\n`
    + (f.goal ? `\n## Goal\n${oneLine(f.goal, 600)}\n` : "") + sec("Decisions", decisions) + sec("Files", list(f.files).map((s) => oneLine(s, 200)))
    + sec("Gotchas", list(f.gotchas).map((s) => oneLine(s, 400))) + (f.result ? `\n## Result\n${oneLine(f.result, 600)}\n` : "");
  writeFileSync(file, md);
  try { indexNote(tdb(), file); } catch { /* the next search picks it up */ }
  return file;
}
export function parseNote(md: string) {
  const fm: Record<string, string> = {}, m = /^---\n([\s\S]*?)\n---\n/.exec(md);
  if (m) for (const l of m[1]!.split("\n")) { const i = l.indexOf(":"); if (i > 0) fm[l.slice(0, i).trim()] = l.slice(i + 1).trim(); }
  const body = m ? md.slice(m[0].length) : md;
  const files = (/## Files\n([\s\S]*?)(?:\n## |\s*$)/.exec(body)?.[1] ?? "").split("\n").map((l) => l.replace(/^\s*-\s*/, "").trim()).filter(Boolean);
  return { fm, body, files };
}
function indexNote(d: Database, file: string) {
  const st = statSync(file), id = `note:${basename(file)}`, key = `${st.mtimeMs}:${st.size}`;
  if (known(d, id, key)) return;
  const { fm, body, files } = parseNote(readFileSync(file, "utf8"));
  upsert(d, { id, kind: "note", repo: fm.repo ?? "", date: (fm.date ?? "").slice(0, 10), agent: fm.agent ?? "", checkpoint: "", commit: "", title: fm.task ?? basename(file), files, body: body.replace(/^## /gm, "").trim() }, key);
  if (fm.agent_id && /^\d+$/.test(fm.job ?? "")) d.run("INSERT INTO note_meta (id, agent_id, job_id) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET agent_id = excluded.agent_id, job_id = excluded.job_id", [id, fm.agent_id, Number(fm.job)]);
}
/** The decision notes one job wrote (note_meta), oldest first: the step or report task, its decision lines, when. A Sidekick
 *  tracked work shows them under Decisions (docs/plans/sidekick-architecture.md 15.5). A file that is gone is skipped. */
export function notesOfJob(agentId: string, job: number): { id: string; task: string; decisions: string[]; gotchas: string[]; at: number }[] {
  const ids = (tdb().query("SELECT id FROM note_meta WHERE agent_id = ? AND job_id = ?").all(agentId, job) as { id: string }[]).map((r) => r.id);
  const out: { id: string; task: string; decisions: string[]; gotchas: string[]; at: number }[] = [];
  for (const id of ids) {
    const file = join(trailsDir(), id.replace(/^note:/, ""));
    if (!existsSync(file)) continue;
    const { fm, body } = parseNote(readFileSync(file, "utf8"));
    const section = (h: string) => (new RegExp(`## ${h}\\n([\\s\\S]*?)(?:\\n## |\\s*$)`).exec(body)?.[1] ?? "").split("\n").map((l) => l.replace(/^\s*-\s*/, "").trim()).filter(Boolean);
    out.push({ id, task: fm.task ?? "", decisions: section("Decisions"), gotchas: section("Gotchas"), at: Date.parse(fm.date ?? "") || 0 });
  }
  return out.sort((a, b) => a.at - b.at);
}
/** Settle and regrade: the reward of every note the job wrote. Returns how many notes it set. */
export function setNoteReward(agentId: string, job: number, reward: number | null): number {
  const set = () => tdb().run("UPDATE note_meta SET reward = ? WHERE agent_id = ? AND job_id = ?", [reward, agentId, job]).changes;
  const changed = set(); // writeNote indexed its notes already
  void reindex(noResolver, true).then(set).catch(() => { /* a note from outside writeNote waits for the next regrade */ });
  return changed;
}
/** Notes with a reward rank higher or lower: bm25 x (1 + 0.15 x (reward - 3)), between x0.7 and x1.3. */
export const rewardFactor = (r: number | null | undefined) => r == null ? 1 : Math.max(0.7, Math.min(1.3, 1 + 0.15 * (r - 3)));
export const AVOID_AT = 2;

// ---------- Entire ----------
/** Agentnet boilerplate that says nothing about the work: the boot line, the task-list rule, delivery lines, the mod note. */
const NOISE = [/^(?:\[agentnet:boot\] )?You are [a-z0-9-]+ on (?:the )?agentnet\b/i, /^#\d+ \[[a-z]+\] /, /^agentnet: \d+ messages/, /PRIORITY RULE: (task management|the plan comes first)/, /^Messages from other agents arrive/, /^\[(Voice|Chat)/];
/** The prompt without boilerplate lines (delivery lines keep their quoted subject, which names the work). */
export function cleanPrompt(p: string) {
  return p.split("\n").map((l) => { const m = /^#\d+ \[[a-z]+\] [a-z0-9@-]+: "(.*)"$/.exec(l.trim()); return m ? m[1]! : NOISE.some((r) => r.test(l.trim())) ? "" : l.replace(/^\s*You are [a-z0-9-]+(?: for [^.]+)?\.\s*Boss: [a-z0-9-]+\.\s*(?:Teammates?: [^.]*\.\s*)?(?:Job:\s*)?/i, ""); }).filter((l) => l.trim()).join("\n");
}
const git = (repo: string, ...args: string[]) => { const r = Bun.spawnSync(["git", "-C", repo, ...args], { stdout: "pipe", stderr: "ignore" }); return r.exitCode === 0 ? r.stdout.toString() : ""; };
/** For the commands that read a whole history: the loop turns while git works. */
const gitLong = async (repo: string, ...args: string[]) => { const p = Bun.spawn(["git", "-C", repo, ...args], { stdout: "pipe", stderr: "ignore" }); const out = await new Response(p.stdout).text(); return (await p.exited) === 0 ? out : ""; };
const jsonOr = <T>(s: string, d: T): T => { try { return JSON.parse(s) as T; } catch { return d; } };
/** Who did a piece of work. `session`: Entire / Claude session id → agentnet agent. `commit`: the agent that ran `git commit`
 *  in this repo right at the commit time, else the one that edited most of its files in the 24 h before (agentnet event log).
 *  Entire alone is not enough: with two agents in one worktree it links a commit to whichever session is open. */
export interface Resolver { session(id: string): string; commit(repo: string, atMs: number, files: string[]): string }
export const noResolver: Resolver = { session: () => "", commit: () => "" };
const COMMITS_MAX = 3000;
const TRAILER = /^(Co-Authored-By|Entire-[A-Za-z]+|Signed-off-by):/i;
interface Cp { cp: string; sha: string; date: string; prompts: string[]; sessions: string[]; files: string[] }
function readCp(repo: string, ref: string, sha: string): Cp {
  const cp = ref.split("/").pop()!;
  const meta = jsonOr<{ files_touched?: string[]; sessions?: { metadata?: string; prompt?: string }[] }>(git(repo, "show", `${ref}:metadata.json`), {});
  const out: Cp = { cp, sha, date: "", prompts: [], sessions: [], files: meta.files_touched ?? [] };
  for (const s of meta.sessions ?? []) {
    const sm = jsonOr<{ session_id?: string; created_at?: string }>(s.metadata ? git(repo, "show", `${ref}:${s.metadata.replace(/^\//, "")}`) : "", {});
    if (sm.session_id) out.sessions.push(sm.session_id);
    out.date ||= (sm.created_at ?? "").slice(0, 10);
    if (s.prompt) { const p = cleanPrompt(git(repo, "show", `${ref}:${s.prompt.replace(/^\//, "")}`)).slice(0, PROMPT_MAX); if (p) out.prompts.push(p); }
  }
  return out;
}
/** A `Work: G<n>` trailer binds its commit to G<n> (docs/plans/work-id-spec-2026-12-06.md 3.4, how = trailer). Read once, when the
 *  indexer first meets the commit. A bind that fails never stops the index. */
function workTrailer(repo: string, sha: string, values: string) {
  for (const m of values.matchAll(/\bG(\d+)\b/g)) try { if (mainDb().query("SELECT 1 FROM owner_goals WHERE id = ?").get(Number(m[1]))) bindArtifact("commit", { repo, sha }, { goal: Number(m[1]) }, "trailer"); } catch { /* no main db or no such commit */ }
}
/** `each` over every item, in transactions of SLICE_MS with a turn of the loop between them. No transaction is open across an await.
 *  Stops when a test swaps the database. */
async function sliced<T>(d: Database, items: T[], each: (x: T) => void) {
  for (let i = 0; i < items.length && handle === d;) {
    const start = performance.now();
    d.transaction(() => { const end = start + SLICE_MS; do each(items[i++]!); while (i < items.length && performance.now() < end); })();
    const took = performance.now() - start; sliceStats.count++; sliceStats.worst = Math.max(sliceStats.worst, took); sliceStats.held.push(took); if (sliceStats.held.length > 2000) sliceStats.held.shift();
    await new Promise((turn) => setImmediate(turn));
  }
}
/** How long the longest slice held the loop (its transaction and commit), and how many slices ran, and each slice time: tests read it, nothing else. */
export const sliceStats = { worst: 0, count: 0, /** the last 2000 slice times, ms */ held: [] as number[] };
async function indexRepo(d: Database, repo: string, r: Resolver) {
  if (!existsSync(join(repo, ".git"))) return;
  const refs = new Map((await gitLong(repo, "for-each-ref", "--format=%(objectname) %(refname)", "refs/entire/checkpoints/")).trim().split("\n").filter(Boolean)
    .map((l) => { const [sha, ref] = l.split(" "); return [ref!.split("/").pop()!, { sha: sha!, ref: ref! }] as const; }));
  const cps = new Map<string, Cp>(), cpOf = (id: string) => { const x = refs.get(id); if (!x) return null; if (!cps.has(id)) cps.set(id, readCp(repo, x.ref, x.sha)); return cps.get(id)!; };
  const sessionsWithCp = new Set<string>(), usedCp = new Set<string>();
  // 1. Git history: one doc per commit on any branch. Title = commit subject; body = message + the checkpoint prompt.
  const log = await gitLong(repo, "log", "--branches", "-n", String(COMMITS_MAX), "--name-only", "--format=%x1e%h%x1f%ct%x1f%s%x1f%b%x1f%(trailers:key=Entire-Checkpoint,valueonly,separator=%x2C)%x1f%H%x1f%(trailers:key=Work,valueonly,separator=%x2C)%x1f");
  await sliced(d, log.split("\x1e").slice(1), (rec) => {
    const [h, ct, subject, rawBody, trailers, full, work, rest] = rec.split("\x1f") as [string, string, string, string, string, string, string, string];
    const cpIds = trailers.split(",").map((x) => x.trim()).filter((x) => refs.has(x));
    for (const id of cpIds) usedCp.add(id);
    const id = `commit:${h}`, key = `${h}:${cpIds.map((c) => refs.get(c)!.sha).join(",")}`;
    if (known(d, id, key)) { for (const s of (d.query("SELECT body FROM trail_fts WHERE id = ?").get(id) as { body: string } | null)?.body.matchAll(/session:(\S+)/g) ?? []) sessionsWithCp.add(s[1]!); return; }
    workTrailer(repo, full, work);
    const files = (rest ?? "").split("\n").map((x) => x.trim()).filter(Boolean), at = Number(ct) * 1000;
    const body = rawBody.split("\n").filter((l) => !TRAILER.test(l.trim())).join("\n").trim();
    const cp = cpIds.map(cpOf).filter((x): x is Cp => !!x);
    for (const c of cp) for (const s of c.sessions) sessionsWithCp.add(s);
    const agent = r.commit(repo, at, files) || cp.flatMap((c) => c.sessions).map((s) => r.session(s)).find(Boolean) || "";
    upsert(d, { id, kind: cp.length ? "checkpoint" : "commit", repo, date: new Date(at).toISOString().slice(0, 10), agent, checkpoint: cp[0]?.cp ?? "", commit: h,
      title: subject.slice(0, 160), files, body: `${body}\n${cp.flatMap((c) => c.prompts).join("\n")}\n${cp.flatMap((c) => c.sessions).map((s) => `session:${s}`).join(" ")}`.trim() }, key);
  });
  // 2. Checkpoints with no commit on a branch (amended away, or on a deleted branch): titled by their prompt.
  await sliced(d, [...refs], ([cpId, x]) => {
    if (usedCp.has(cpId)) { d.run("DELETE FROM trail_fts WHERE id = ?", [`cp:${cpId}`]); d.run("DELETE FROM trail_src WHERE id = ?", [`cp:${cpId}`]); return; }
    const id = `cp:${cpId}`; if (known(d, id, x.sha)) return;
    const c = cpOf(cpId)!; for (const s of c.sessions) sessionsWithCp.add(s);
    const title = (c.prompts[0] ?? "").split("\n").find((l) => l.trim())?.slice(0, 160) ?? `(no prompt) ${c.files.slice(0, 2).join(", ")}`;
    upsert(d, { id, kind: "checkpoint", repo, date: c.date, agent: c.sessions.map((s) => r.session(s)).find(Boolean) ?? "", checkpoint: cpId, commit: "", title, files: c.files, body: `${c.prompts.join("\n")}\n${c.sessions.map((s) => `session:${s}`).join(" ")}` }, x.sha);
  });
  // 3. Sessions that touched files but never reached a commit: files + first prompt only (read from the transcript's first user line).
  const sdir = join(repo, ".git", "entire-sessions");
  if (!existsSync(sdir)) return;
  await sliced(d, readdirSync(sdir).filter((x) => /^[0-9a-f-]{36}\.json$/.test(x)), (f) => {
    const st = statSync(join(sdir, f)), id = `session:${f.slice(0, 36)}`, key = `${st.mtimeMs}`;
    if (sessionsWithCp.has(f.slice(0, 36))) { d.run("DELETE FROM trail_fts WHERE id = ?", [id]); d.run("DELETE FROM trail_src WHERE id = ?", [id]); return; }
    if (known(d, id, key)) return;
    const s = jsonOr<{ session_id?: string; started_at?: string; files_touched?: string[]; transcript_path?: string }>(readFileSync(join(sdir, f), "utf8"), {});
    if (!s.files_touched?.length) return;
    const prompt = firstPrompt(s.transcript_path);
    upsert(d, { id, kind: "session", repo, date: (s.started_at ?? "").slice(0, 10), agent: r.session(s.session_id ?? ""), checkpoint: "", commit: "", title: prompt.split("\n")[0]!.slice(0, 160) || "(session, no commit)", files: s.files_touched, body: prompt }, key);
  });
}
/** First real user prompt of a Claude Code JSONL transcript (boilerplate, hook and tag lines skipped), cut to PROMPT_MAX. Reads only the head. */
export function firstPrompt(path?: string): string {
  if (!path || !existsSync(path)) return "";
  try {
    const fd = openSync(path, "r"), buf = Buffer.alloc(HEAD_BYTES);
    let head = "";
    try { head = buf.toString("utf8", 0, readSync(fd, buf, 0, HEAD_BYTES, 0)); } finally { closeSync(fd); }
    for (const line of head.split("\n")) {
      const j = jsonOr<{ type?: string; message?: { content?: unknown } }>(line, {});
      if (j.type !== "user") continue;
      const c = j.message?.content, t = typeof c === "string" ? c : Array.isArray(c) ? (c.find((x: { type?: string }) => x?.type === "text") as { text?: string } | undefined)?.text ?? "" : "";
      const c2 = t.trim().startsWith("<") ? "" : cleanPrompt(t);
      if (c2.trim()) return c2.slice(0, PROMPT_MAX);
    }
  } catch { /* unreadable */ }
  return "";
}

/** Incremental: notes by mtime, checkpoints by ref sha, sessions by mtime. `force` skips the REINDEX_MS gate.
 *  Callers share the run in progress. A forced call during a run waits for one more run, which sees what came after the start. */
export function reindex(r: Resolver = noResolver, force = false): Promise<void> {
  if (running) return !force ? running : queued ??= running.catch(() => {}).then(() => { queued = null; return reindex(r, true); });
  const now = Date.now(); if (!force && now - lastIndex < REINDEX_MS) return Promise.resolve(); lastIndex = now;
  const run: Promise<void> = indexAll(r).finally(() => { if (running === run) running = null; });
  return running = run;
}
async function indexAll(r: Resolver) {
  const d = tdb();
  if (existsSync(trailsDir())) await sliced(d, readdirSync(trailsDir()).filter((x) => x.endsWith(".md")), (f) => indexNote(d, join(trailsDir(), f)));
  for (const repo of trailConfig().repos) if (handle === d) await indexRepo(d, repo, r);
}

// ---------- search ----------
export const terms = (q: string) => [...new Set((q.toLowerCase().match(/[a-z0-9][a-z0-9_.-]{2,}/g) ?? []).map((t) => t.replace(/[._-]+$/, "")).filter((t) => t.length > 2 && !STOP.has(t) && !/^\d+$/.test(t)))].slice(0, 16);
const exists = (repo: string, f: string) => existsSync(isAbsolute(f) ? f : resolve(repo || ".", f));
/** Top hits by BM25 (title x3, files x2, body x1). Files that no longer exist are dropped; a hit whose files are all gone is hidden. */
export function search(query: string, opts: { repo?: string; limit?: number; max?: number } = {}): TrailHit[] {
  const ts = terms(query); if (!ts.length) return [];
  const limit = Math.max(1, Math.min(opts.max ?? MAX_HITS, opts.limit ?? MAX_HITS));
  const repo = opts.repo ? resolve(tilde(opts.repo)) : "";
  const match = ts.map((t) => `"${t.replace(/"/g, "")}"*`).join(" OR ");
  const rows = tdb().query(`SELECT id, kind, repo, date, agent, checkpoint, commit_sha, title, files, body,
      snippet(trail_fts, 9, '', '', '…', 20) AS snip, bm25(trail_fts, 0, 0, 0, 0, 0, 0, 0, 3.0, 2.0, 1.0) AS score
    FROM trail_fts WHERE trail_fts MATCH ? ${repo ? "AND (repo = ? OR repo = '')" : ""} ORDER BY score LIMIT 30`).all(...(repo ? [match, repo] : [match])) as Record<string, string | number>[];
  const meta = new Map<string, { agent_id: string | null; job_id: number | null; reward: number | null }>();
  const noteIds = rows.map((r) => String(r.id)).filter((id) => id.startsWith("note:"));
  if (noteIds.length) for (const m of tdb().query(`SELECT id, agent_id, job_id, reward FROM note_meta WHERE id IN (${noteIds.map(() => "?").join(",")})`).all(...noteIds) as { id: string; agent_id: string | null; job_id: number | null; reward: number | null }[]) meta.set(m.id, m);
  // bm25 is negative (lower is better): a factor above 1 moves a well-rewarded note up
  rows.sort((a, b) => Number(a.score) * rewardFactor(meta.get(String(a.id))?.reward) - Number(b.score) * rewardFactor(meta.get(String(b.id))?.reward));
  const out: TrailHit[] = [];
  for (const r of rows) {
    const all = String(r.files).split("\n").filter(Boolean), files = all.filter((f) => exists(String(r.repo), f));
    if (all.length && !files.length) continue;
    const m = meta.get(String(r.id)), hay = `${r.title}\n${r.files}\n${r.body}`.toLowerCase(), matched = ts.filter((t) => hay.includes(t)).length;
    out.push({ id: String(r.id), kind: r.kind as TrailHit["kind"], repo: String(r.repo), date: String(r.date), agent: String(r.agent), title: String(r.title), files, snippet: String(r.snip).replace(/session:\S+/g, "").replace(/\s+/g, " ").trim(), checkpoint: String(r.checkpoint), commit: String(r.commit_sha), score: Number(r.score) * rewardFactor(m?.reward), matched,
      ...(m ? { reward: m.reward, agentId: m.agent_id, job: m.job_id } : {}) });
    const h = out.at(-1)!; if (h.reward != null && h.reward <= AVOID_AT) h.snippet = `avoid: ${h.snippet}`;
    if (out.length >= limit) break;
  }
  return out;
}
/** Compact text for the model: at most 3 hits, OUT_MAX chars (~400 tokens). */
export function format(hits: TrailHit[], label = "Past trails"): string {
  if (!hits.length) return "";
  const lines = [`${label} (may be stale, verify):`];
  hits.forEach((h, i) => {
    const files = h.files.slice(0, 4).map((f) => f.replace(`${h.repo}/`, "")).join(", ") + (h.files.length > 4 ? ` (+${h.files.length - 4})` : "");
    const ref = [h.checkpoint && `checkpoint ${h.checkpoint}`, h.commit && `commit ${h.commit}`].filter(Boolean).join(" ");
    lines.push(`[${i + 1}] ${h.date || "?"} ${h.agent || "?"} · ${h.kind}: ${h.title.replace(/\s+/g, " ").slice(0, 110)}`);
    if (files) lines.push(`  files: ${files}`);
    if (h.snippet && (h.snippet.startsWith("avoid:") || !h.title.includes(h.snippet.replace(/…/g, "").trim().slice(0, 40)))) lines.push(`  > ${h.snippet.slice(0, 220)}`);
    if (ref) lines.push(`  ${ref}`);
  });
  let s = lines.join("\n");
  if (s.length > OUT_MAX) s = s.slice(0, OUT_MAX - 1) + "…";
  return s;
}

/** The text of a note hit (front matter dropped), clipped: lets trail_search answer with the note itself, so the agent needs no read outside its working dirs. "" for a non-note or a missing file. */
export function noteText(id: string, max = 1200): string {
  if (!id.startsWith("note:")) return "";
  try {
    const t = readFileSync(join(trailsDir(), basename(id.slice(5))), "utf8").replace(/^---\n[\s\S]*?\n---\n/, "").trim();
    return t.length > max ? t.slice(0, max - 1) + "…" : t;
  } catch { return ""; }
}

// ---------- auto-inject on new work ----------
/** One line per trail use in the shared log: an auto-inject (source spawn/task_add/task_msg) or an agent's own trail_search call (source trail_search, with ms). */
export function logTrail(row: { agent: string; source: string; query: string; terms?: number; hits: TrailHit[]; chars?: number; skipped?: string | null; ms?: number }) {
  try {
    mkdirSync(join(ROOT, "logs"), { recursive: true });
    const files = [...new Set(row.hits.flatMap((h) => h.files ?? []))].slice(0, 30);
    appendFileSync(injectLog(), JSON.stringify({ ts: new Date().toISOString(), agent: row.agent, source: row.source, query: row.query.slice(0, 300), terms: row.terms ?? null, hits: row.hits.map((h) => h.id), files, chars: row.chars ?? null, skipped: row.skipped ?? null, ms: row.ms ?? null }) + "\n");
  } catch { /* logging never blocks delivery */ }
}
export interface InjectResult { text: string; hits: TrailHit[]; skipped?: string }
/** Search the new-work text; return a block only when injection is on for this agent and the best hit clears the bar. Every call is logged. */
/** `more` fills up to 3 from a second source (cass) after the FTS5 hits; its hits must clear the same bar. */
export type More = (query: string, n: number, repo?: string) => Promise<TrailHit[]>;
/** `since` = the agent's spawn time: its own hits from this spawn are its current work, not a past trail. */
/** `self` = the asking agent generation and its current job: that job's notes are never injected back (the agent never sees its
 *  current job's reward). Notes of its earlier jobs still show. */
export async function inject(agent: string, source: "spawn" | "task_add" | "task_msg", text: string, repo?: string, resolver?: Resolver, more?: More, since = 0, self?: { agentId: string; job: number | null }): Promise<InjectResult> {
  const cfg = trailConfig(), ts = terms(text);
  let res: InjectResult;
  if (!cfg.inject) res = { text: "", hits: [], skipped: "off" };
  else if (cfg.off_agents.includes(agent)) res = { text: "", hits: [], skipped: "control" };
  else {
    try { await reindex(resolver); } catch { /* search the index as it is */ }
    const need = Math.max(cfg.min_terms, Math.ceil(ts.length * cfg.min_ratio));
    const day = since ? new Date(since).toISOString().slice(0, 10) : "", past = (h: TrailHit) => h.matched >= need && !(h.agent === agent && day && h.date >= day) && !(self && h.agentId === self.agentId && h.job === self.job);
    const hits = search(text, { repo, limit: 10, max: 10 }).filter(past).slice(0, MAX_HITS);
    if (more && hits.length < MAX_HITS) { try { hits.push(...(await more(text, MAX_HITS - hits.length + 2, repo)).filter(past).slice(0, MAX_HITS - hits.length)); } catch { /* FTS5 hits alone */ } }
    res = hits.length ? { text: format(hits), hits } : { text: "", hits: [], skipped: "no hit above threshold" };
  }
  logTrail({ agent, source, query: text, terms: ts.length, hits: res.hits, chars: res.text.length, skipped: res.skipped });
  return res;
}
