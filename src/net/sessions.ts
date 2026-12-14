// G1000: an agent reads its OWN earlier sessions: the dated folders beside its current one (agentHome.ts). Read-only, and never a whole transcript.
// The caller is found by its token, never by an argument; a session is one dated name, never a path; a link that leaves the agent's own folder is not followed.
// Search is SQLite FTS5 (bm25 ranking, snippet(), phrase and prefix queries) in a file of the agent's own tree: <agent folder>/.sessions.db. It is built from the
// dated folders (transcript jsonl and handoffs) on the first query and brought up to date at every query and after a rotation: a folder is read again only when its files changed.
// The code of src/net/trails.ts (notes, one shared db) is not reused: its db is global, and this one must lie inside the agent's own tree. Its FTS5 and bm25 way is the same.
import { Database } from "bun:sqlite";
import { lstatSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join, sep } from "node:path";
import { agentRoot, sessionsOf } from "./agentHome";

export const SNIPPET_MAX = 300, HITS_MAX = 5, READ_MAX = 4_000, AROUND = 2, TURN_MAX = 20_000, FILE_MAX = 50_000_000;
const DATED = /^\d{4}-\d\d-\d\d-\d{4}(-\d+)?$/;
const plain = (f: string) => { try { return lstatSync(f).isFile(); } catch { return false; } };
/** A file's text; "" for a link or a file that is not a plain file. A link inside a session folder is never followed. */
const text = (f: string) => { try { return lstatSync(f).isFile() ? readFileSync(f, "utf8") : ""; } catch { return ""; } };

/** The folder of one older session of `name`, or null: not a dated name, not a folder, a link, or outside the agent's own tree. */
function folderOf(name: string, session: string): string | null {
  if (!DATED.test(session)) return null;
  const root = agentRoot(name), dir = join(root, session);
  try {
    if (!lstatSync(dir).isDirectory()) return null;
    const real = realpathSync(dir), base = realpathSync(root);
    return real === join(base, session) && real.startsWith(base + sep) ? dir : null;
  } catch { return null; }
}
const within = (dir: string, f: string): boolean => { try { return realpathSync(f).startsWith(realpathSync(dir) + sep); } catch { return false; } };
/** The transcript files of a session: config/projects/<slug>/*.jsonl, oldest first. */
function transcripts(dir: string): string[] {
  const base = join(dir, "config", "projects");
  try { return readdirSync(base).flatMap((p) => { try { return readdirSync(join(base, p)).filter((n) => n.endsWith(".jsonl")).map((n) => join(base, p, n)); } catch { return []; } }).filter((f) => plain(f) && within(dir, f) && statSync(f).size <= FILE_MAX).sort((a, b) => statSync(a).mtimeMs - statSync(b).mtimeMs); } catch { return []; }
}
const meta = (dir: string): { startedAt?: string; endedAt?: string; goal?: string } => { try { return JSON.parse(text(join(dir, ".session.json"))) as { startedAt?: string; endedAt?: string; goal?: string }; } catch { return {}; } };

export interface SessionRow { session: string; started: string | null; ended: string | null; handoff: boolean; auto: boolean; goal: string | null }
/** The older sessions of `name`: dated folders, oldest first. A compact table. */
export function sessionList(name: string): SessionRow[] {
  return sessionsOf(name).flatMap((s) => { const dir = folderOf(name, s); if (!dir) return []; const m = meta(dir); return [{ session: s, started: m.startedAt ?? null, ended: m.endedAt ?? null, handoff: plain(join(dir, "handoff.md")), auto: plain(join(dir, "handoff.auto.md")), goal: m.goal ?? null }]; });
}

// ---------- the index ----------
interface Turn { role: string; ts: string; text: string }
/** The turns of one transcript: the text of each user and assistant message, a tool call as `[tool Name]`. */
function turnsOf(file: string, fallback: string): Turn[] {
  const out: Turn[] = [];
  for (const l of text(file).split("\n")) {
    if (!l) continue;
    let j: { type?: string; timestamp?: string; message?: { content?: unknown } }; try { j = JSON.parse(l); } catch { continue; }
    const role = j.type === "user" || j.type === "assistant" ? j.type : null, c = j.message?.content; if (!role || c == null) continue;
    const parts = typeof c === "string" ? [c] : Array.isArray(c) ? c.flatMap((b: { type?: string; text?: string; name?: string }) => (b?.type === "text" && b.text ? [b.text] : b?.type === "tool_use" ? [`[tool ${b.name}]`] : [])) : [];
    const t = parts.join("\n").slice(0, TURN_MAX); if (t.trim()) out.push({ role, ts: j.timestamp ?? fallback, text: t });
  }
  return out;
}
const signature = (dir: string): string => [...transcripts(dir), join(dir, "handoff.md"), join(dir, "handoff.auto.md")].flatMap((f) => { try { const s = lstatSync(f); return s.isFile() ? [`${f.slice(dir.length)}:${s.size}:${Math.floor(s.mtimeMs)}`] : []; } catch { return []; } }).join("|");
const dbFile = (name: string) => join(agentRoot(name), ".sessions.db");
/** Open (and bring up to date) the index of `name`; null when the agent has no folder or the file is not a plain file. */
function index(name: string): Database | null {
  const f = dbFile(name); try { lstatSync(agentRoot(name)); } catch { return null; }
  if (!sessionsOf(name).length) return null; // no older session: no index file
  try { if (!lstatSync(f).isFile()) return null; } catch { /* new */ }
  const d = new Database(f, { create: true });
  d.run("PRAGMA journal_mode = WAL");
  d.run("CREATE VIRTUAL TABLE IF NOT EXISTS turns USING fts5(text, session UNINDEXED, turn UNINDEXED, role UNINDEXED, ts UNINDEXED, tokenize = 'porter unicode61')");
  d.run("CREATE TABLE IF NOT EXISTS done (session TEXT PRIMARY KEY, sig TEXT NOT NULL)");
  const have = new Set(sessionsOf(name).filter((s) => folderOf(name, s)));
  for (const r of d.query("SELECT session FROM done").all() as { session: string }[]) if (!have.has(r.session)) { d.run("DELETE FROM turns WHERE session = ?", [r.session]); d.run("DELETE FROM done WHERE session = ?", [r.session]); }
  for (const s of have) {
    const dir = folderOf(name, s)!, sig = signature(dir);
    if ((d.query("SELECT sig FROM done WHERE session = ?").get(s) as { sig: string } | null)?.sig === sig) continue;
    const m = meta(dir), at = m.startedAt ?? "", ins = d.query("INSERT INTO turns (text, session, turn, role, ts) VALUES (?, ?, ?, ?, ?)");
    d.transaction(() => {
      d.run("DELETE FROM turns WHERE session = ?", [s]);
      let n = 0;
      for (const [file, role] of [["handoff.md", "handoff"], ["handoff.auto.md", "handoff-auto"]] as const) { const t = text(join(dir, file)).slice(0, TURN_MAX); if (t.trim()) ins.run(t, s, n++, role, at); }
      for (const f of transcripts(dir)) for (const t of turnsOf(f, at)) ins.run(t.text, s, n++, t.role, t.ts);
      d.run("INSERT OR REPLACE INTO done (session, sig) VALUES (?, ?)", [s, sig]);
    })();
  }
  return d;
}
/** Bring the index of `name` up to date now (after a rotation). Never throws. */
export function sessionSync(name: string): void { try { index(name)?.close(); } catch { /* the next query builds it */ } }
/** Words and "phrases" of a person's query as an FTS5 query: all words must be there, the last word may be a prefix. */
export function ftsQuery(q: string): string {
  const parts = [...q.matchAll(/"([^"]+)"|(\S+)/g)].map((m) => ({ phrase: m[1] !== undefined, t: (m[1] ?? m[2]!).replace(/"/g, "") })).filter((p) => /[\p{L}\p{N}]/u.test(p.t));
  return parts.map((p, i) => `"${p.t}"${!p.phrase && i === parts.length - 1 ? "*" : ""}`).join(" ");
}
/** At most 300 characters, and the marked match stays inside (a very long word before it is cut). */
const clip = (s: string): string => { const t = s.replace(/\s+/g, " "), at = Math.max(0, t.indexOf("[")); return t.slice(Math.max(0, Math.min(at - 100, t.length - SNIPPET_MAX)), Math.max(0, Math.min(at - 100, t.length - SNIPPET_MAX)) + SNIPPET_MAX); };
export interface SessionHit { id: number; session: string; time: string; role: string; snippet: string }
/** The best 5 turns for the query (bm25), each with a snippet of about 300 characters, and how many turns match in all. */
export function sessionSearch(name: string, query: string): { total: number; hits: SessionHit[] } {
  const q = ftsQuery(query.slice(0, 200)); if (!q) return { total: 0, hits: [] };
  const d = index(name); if (!d) return { total: 0, hits: [] };
  try {
    const total = (d.query("SELECT count(*) c FROM turns WHERE turns MATCH ?").get(q) as { c: number }).c;
    const rows = d.query("SELECT rowid id, session, ts, role, snippet(turns, 0, '[', ']', '…', 40) snip FROM turns WHERE turns MATCH ? ORDER BY bm25(turns) LIMIT ?").all(q, HITS_MAX) as { id: number; session: string; ts: string; role: string; snip: string }[];
    return { total, hits: rows.map((r) => ({ id: r.id, session: r.session, time: r.ts, role: r.role, snippet: clip(r.snip) })) };
  } catch { return { total: 0, hits: [] }; } finally { d.close(); }
}
export type SessionRead = { ok: true; session: string; text: string; size: number; next_offset: number | null } | { ok: false; detail: string };
/** `hit`: the turn of a search hit and the 2 turns before and after it. `session` without a hit: the handoff files of that session. At most 4 KB a call; `offset` pages. */
export function sessionRead(name: string, o: { hit?: number; session?: string; offset?: number }): SessionRead {
  const offset = Math.max(0, Math.floor(Number(o.offset) || 0)), page = (session: string, all: string): SessionRead => { const chunk = all.slice(offset, offset + READ_MAX), end = offset + chunk.length; return { ok: true, session, text: chunk, size: all.length, next_offset: end < all.length ? end : null }; };
  if (o.hit !== undefined && o.hit !== null) {
    const d = index(name); if (!d) return { ok: false, detail: "No older session of yours has an index yet." };
    try {
      const t = d.query("SELECT session, turn FROM turns WHERE rowid = ?").get(Math.floor(Number(o.hit))) as { session: string; turn: number } | null;
      if (!t) return { ok: false, detail: "No hit of yours with that id. session_search gives the ids." };
      const rows = d.query("SELECT turn, role, ts, text FROM turns WHERE session = ? AND turn BETWEEN ? AND ? ORDER BY turn").all(t.session, t.turn - AROUND, t.turn + AROUND) as { turn: number; role: string; ts: string; text: string }[];
      return page(t.session, rows.map((r) => `${r.turn === t.turn ? "> " : ""}${r.role}${r.ts ? ` (${r.ts})` : ""}: ${r.text}`).join("\n\n"));
    } finally { d.close(); }
  }
  const dir = folderOf(name, String(o.session ?? "")); if (!dir) return { ok: false, detail: "No older session of yours by that name. session_list gives the names." };
  const hand = ["handoff.md", "handoff.auto.md"].flatMap((f) => { const t = text(join(dir, f)); return t ? [`# ${f}\n${t}`] : []; });
  return page(o.session!, hand.join("\n\n") || "(this session has no handoff file)");
}
