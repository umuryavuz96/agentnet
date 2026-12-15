// The transcript tailer: one reader for every provider that has no plugin posting its usage. It reads an agent's transcript file
// through the agent's Runtime (parseTranscript, transcriptPath), and keeps each priced turn in the table `provider_usage`.
// It names no provider: the adapter parses its own lines. A runtime with no parseTranscript (the plugin path) is not tailed.
// Safe to run again: a row is keyed by agent and record, so a second read of the same line counts nothing. A partial last line
// waits for its newline. Nothing here writes to agent_events: a TurnEnded there would end the agent's turn in the fold.
import { closeSync, fstatSync, openSync, readSync } from "node:fs";
import { db } from "../core/db";
import { providerOf, resolveRuntime, transcriptFileOf, type Tok } from "../runtime";
import { all } from "./store";

export const SCHEMA = `CREATE TABLE IF NOT EXISTS provider_usage (agent_id TEXT NOT NULL, k TEXT NOT NULL, ts INTEGER NOT NULL, model TEXT, tok TEXT NOT NULL, requests INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (agent_id, k))`;
export const ensureUsageTable = () => { db().run(SCHEMA); db().run("CREATE INDEX IF NOT EXISTS provider_usage_ts ON provider_usage (ts)"); };

interface Cursor { offset: number; model: string | null }
const cursors = new Map<string, Cursor>(); // by agent id and file: where the last read stopped
export const _resetTail = () => cursors.clear();

const lineTime = (line: string): number | null => { try { const t = Date.parse(String((JSON.parse(line) as { timestamp?: unknown }).timestamp ?? "")); return Number.isFinite(t) ? t : null; } catch { return null; } };

/** Read what the file gained since the last call for this agent and keep each token record once. Returns the records new in this call. */
export function tailAgent(id: string, file: string, now = Date.now()): number {
  const rt = resolveRuntime({ provider: providerOf(id) });
  if (!rt.parseTranscript) return 0;
  ensureUsageTable();
  const key = `${id}\0${file}`;
  let cur = cursors.get(key) ?? { offset: 0, model: null };
  let fd: number;
  try { fd = openSync(file, "r"); } catch { return 0; }
  let buf: Buffer;
  try {
    const size = fstatSync(fd).size;
    if (size < cur.offset) cur = { offset: 0, model: null }; // the file was cut: read it again, the keys keep the count right
    buf = Buffer.alloc(size - cur.offset);
    readSync(fd, buf, 0, buf.length, cur.offset);
  } finally { closeSync(fd); }
  const end = buf.lastIndexOf(0x0a) + 1; // only whole lines
  if (!end) { cursors.set(key, cur); return 0; }
  const ins = db().query("INSERT OR IGNORE INTO provider_usage (agent_id, k, ts, model, tok, requests) VALUES (?, ?, ?, ?, ?, ?)");
  let fresh = 0, pos = cur.offset, model = cur.model;
  db().transaction(() => {
    for (const raw of buf.subarray(0, end).toString("utf8").split("\n")) {
      const at = pos; pos += Buffer.byteLength(raw) + 1;
      if (!raw.trim()) continue;
      const p = rt.parseTranscript!(raw) as { tok?: Tok; model?: string; key?: string; request?: boolean; ts?: number } | null;
      if (!p) continue;
      if (p.model) model = p.model;
      if (!p.tok) continue;
      const k = p.key ?? `@${at}`, ts = p.ts || lineTime(raw) || now;
      fresh += ins.run(id, k, ts, p.model ?? model, JSON.stringify(p.tok), p.request ? 1 : 0).changes;
    }
  })();
  cursors.set(key, { offset: cur.offset + end, model });
  return fresh;
}

/** Tail every agent whose runtime has a parser. Returns how many token records were new. */
export function tailAll(now = Date.now()): number {
  let n = 0;
  for (const s of all()) {
    try {
      if (!resolveRuntime({ provider: providerOf(s.id) }).parseTranscript) continue;
      const f = transcriptFileOf(s);
      if (f) n += tailAgent(s.id, f, now);
    } catch { /* a missing adapter or an unreadable file: the next call tries again */ }
  }
  return n;
}
