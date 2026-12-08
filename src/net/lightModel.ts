// One door for light model calls (docs/plans/sidekick-plan.md 1.5, 1.6): `claude -p` on the subscription with the routing
// config's light model, no tools unless a picture must be read, a scratch cwd. Every call, ok or not, writes one row of the
// token ledger `light_usage`. No cap in v1 (owner answer Q5): the footer only shows today's tokens.
import { tmpdir } from "node:os";
import { dirname } from "node:path";
import { db, schema } from "../core/db";
import { lightModel } from "./routing";

export const LIGHT_DDL = [
  `CREATE TABLE IF NOT EXISTS light_usage (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, feature TEXT NOT NULL, model TEXT, tokens INTEGER NOT NULL DEFAULT 0,
     ok INTEGER NOT NULL DEFAULT 1, work_id INTEGER, note TEXT)`,
  "CREATE INDEX IF NOT EXISTS light_usage_at ON light_usage (at)",
];
schema(...LIGHT_DDL);

export interface LightAsk {
  /** the ledger's feature name: "works-extract", "works-vision" */ feature: string;
  system: string;
  input: string;
  /** a picture file the model must look at; the call then gets the Read tool for that folder only */ image?: string;
  workId?: number;
  /** kill the call after this long without output */ stallMs?: number;
  /** kill the call after this long in total */ maxMs?: number;
}
export interface LightAnswer { text: string; tokens: number }
/** `error` is why a call failed; it goes to the ledger note. */
export type LightCall = (a: LightAsk & { model: string }) => Promise<LightAnswer | { error: string } | null>;

// A slow call is alive while it streams, so the limit is on silence; the ceiling stops a stream that never ends.
const STALL_MS = 60_000, MAX_MS = 600_000;
type Result = { type?: string; result?: string; is_error?: boolean; usage?: Record<string, number> };
/** The `result` line of a stream-json output; lines that do not parse are skipped. */
const resultLine = (out: string): Result | undefined => {
  for (const line of out.split("\n").reverse()) { try { const o = JSON.parse(line) as Result; if (o?.type === "result") return o; } catch { /* not JSON */ } }
};
const spawnCall: LightCall = async (a) => {
  const bin = process.env.AGENTNET_CLAUDE_BIN || "claude";
  const tools = a.image ? ["--tools", "Read", "--allowedTools", "Read", "--add-dir", dirname(a.image)] : ["--tools", ""];
  const input = a.image ? `${a.input}\n\nThe picture: ${a.image}` : a.input;
  const stallMs = a.stallMs ?? STALL_MS, maxMs = a.maxMs ?? MAX_MS;
  let exit: number | null = null;
  try {
    const p = Bun.spawn([bin, "-p", "--no-session-persistence", "--model", a.model, ...tools, "--strict-mcp-config", "--setting-sources", "", "--disable-slash-commands", "--system-prompt", a.system, "--output-format", "stream-json", "--verbose", "--include-partial-messages"],
      { stdin: new TextEncoder().encode(input), stdout: "pipe", stderr: "ignore", cwd: tmpdir(), env: { ...process.env, AGENTNET_AGENT: "", AGENTNET_URL: "", AGENTNET_TOKEN_FILE: "" } });
    const reader = p.stdout.getReader(), text = new TextDecoder();
    let out = "", killed = "";
    // cancel too: a child of the killed process can hold the pipe open
    const kill = (why: string) => { killed ||= why; p.kill(); void reader.cancel(); };
    const stalled = () => setTimeout(kill, stallMs, `stalled: no output for ${stallMs / 1000} s`);
    let stall = stalled();
    const max = setTimeout(kill, maxMs, `over the ${maxMs / 1000} s ceiling`);
    try {
      for (let r = await reader.read(); !r.done; r = await reader.read()) { clearTimeout(stall); stall = stalled(); out += text.decode(r.value, { stream: true }); }
    } finally { clearTimeout(stall); clearTimeout(max); }
    const o = resultLine(out);
    if (!o && killed) return { error: killed };
    if (!killed) exit = await p.exited;
    if (!o) return { error: `bad output, exit ${exit}` };
    if (o.is_error) return { error: "model error" };
    const u = o.usage ?? {};
    return { text: String(o.result ?? ""), tokens: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.output_tokens ?? 0) };
  } catch { return { error: `bad output, exit ${exit}` }; }
};

let call: LightCall = spawnCall;
/** Tests swap the model for a function; null puts the real call back. */
export const setLightCall = (f: LightCall | null) => { call = f ?? spawnCall; };

/** One light model call. Writes the ledger row whatever happens; null when the call failed. */
export async function askLight(a: LightAsk, now = Date.now): Promise<LightAnswer | null> {
  const model = lightModel();
  const r = await call({ ...a, model });
  const ok = r && !("error" in r) ? r : null;
  db().run("INSERT INTO light_usage (at, feature, model, tokens, ok, work_id, note) VALUES (?, ?, ?, ?, ?, ?, ?)", [now(), a.feature, model, ok?.tokens ?? 0, ok ? 1 : 0, a.workId ?? null, r && "error" in r ? r.error : null]);
  return ok;
}

const dayStart = (now: number) => { const d = new Date(now); d.setHours(0, 0, 0, 0); return d.getTime(); };
/** Today's ledger, optionally for features that start with `prefix`: tokens, calls, and when the last call failed (null if it did not). */
export function usageToday(prefix = "", now = Date.now()): { tokens: number; calls: number; lastFailAt: number | null } {
  const from = dayStart(now);
  const r = db().query("SELECT COALESCE(SUM(tokens), 0) AS t, COUNT(*) AS c FROM light_usage WHERE at >= ? AND feature LIKE ?").get(from, prefix + "%") as { t: number; c: number };
  const last = db().query("SELECT ok, at FROM light_usage WHERE at >= ? AND feature LIKE ? ORDER BY id DESC LIMIT 1").get(from, prefix + "%") as { ok: number; at: number } | null;
  return { tokens: r.t, calls: r.c, lastFailAt: last && !last.ok ? last.at : null };
}
