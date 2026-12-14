// The launch record: how an agent was started, kept so a lost one can be started again (spec 3.2). One row per agent id,
// rewritten on every start. Secrets are never stored: env is an allowlist, a token is a file path.
import { copyFileSync, chmodSync, mkdirSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { ROOT } from "../core/config";
import { CONFIG_DIR_ENV } from "../runtime/claudeEnv";
import { db } from "../core/db";
import { ensureSchema } from "./store";

/** The only environment variables a record keeps. */
export const ENV_ALLOW = ["AGENTNET_AGENT", "AGENTNET_JOB", "AGENTNET_BOSS", "AGENTNET_URL", "AGENTNET_TOKEN_FILE", CONFIG_DIR_ENV, "CLAUDE_CODE_AUTO_COMPACT_WINDOW", "LANG"] as const;
const SECRETISH = /TOKEN|SECRET|KEY|PASSWORD/i;
export const FILE_MAX = 1 << 20;
export type LaunchSource = "spawn" | "backfill" | "restore";
export interface LaunchRecord { agent_id: string; argv: string[]; first_prompt: string | null; cwd: string | null; env: Record<string, string>; files: { orig: string; copy: string }[]; session_id: string | null; tmux_socket: string | null; tmux_session: string | null; source: LaunchSource; updated_at: number }

/** Keep allowlisted keys only; a value that looks like a secret survives only as an absolute file path. */
export function cleanEnv(env: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!env || typeof env !== "object") return out;
  for (const k of ENV_ALLOW) {
    const v = (env as Record<string, unknown>)[k];
    if (typeof v !== "string" || v.length > 2000) continue;
    if (SECRETISH.test(v) && !v.startsWith("/")) continue;
    out[k] = v;
  }
  return out;
}
const strs = (x: unknown): string[] => (Array.isArray(x) ? x.filter((v): v is string => typeof v === "string").slice(0, 200).map((v) => v.slice(0, 20_000)) : []);

/** Copy the files argv points at (soul/brain file, settings) under run/launch/<id>/ (0700), since the temp originals are deleted. Only a regular file named in argv, up to 1 MiB. */
export function copyFiles(agentId: string, argv: string[], wanted: string[], root = ROOT): { orig: string; copy: string }[] {
  const dir = join(root, "run", "launch", agentId.replace(/[^A-Za-z0-9#_.-]/g, "_"));
  const out: { orig: string; copy: string }[] = [];
  for (const f of wanted.slice(0, 8)) {
    if (!argv.includes(f)) continue; // a file argv does not name is never read
    try {
      if (!statSync(f).isFile() || statSync(f).size > FILE_MAX) continue;
      mkdirSync(dir, { recursive: true, mode: 0o700 }); chmodSync(dir, 0o700);
      const copy = join(dir, basename(f)); copyFileSync(f, copy); chmodSync(copy, 0o600);
      out.push({ orig: f, copy });
    } catch { /* file gone: no copy */ }
  }
  return out;
}

export function saveLaunch(r: { agent_id: string; argv: string[]; first_prompt?: string | null; cwd?: string | null; env?: unknown; files?: { orig: string; copy: string }[]; session_id?: string | null; tmux_socket?: string | null; tmux_session?: string | null; source?: LaunchSource }, now = Date.now()) {
  ensureSchema();
  db().run(`INSERT INTO agent_launch (agent_id, argv, first_prompt, cwd, env, files, session_id, tmux_socket, tmux_session, source, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(agent_id) DO UPDATE SET argv = excluded.argv, first_prompt = excluded.first_prompt, cwd = excluded.cwd, env = excluded.env, files = excluded.files,
      session_id = COALESCE(excluded.session_id, agent_launch.session_id), tmux_socket = COALESCE(excluded.tmux_socket, agent_launch.tmux_socket), tmux_session = COALESCE(excluded.tmux_session, agent_launch.tmux_session),
      source = excluded.source, updated_at = excluded.updated_at`,
    [r.agent_id, JSON.stringify(r.argv), r.first_prompt ?? null, r.cwd ?? null, JSON.stringify(cleanEnv(r.env)), JSON.stringify(r.files ?? []), r.session_id ?? null, r.tmux_socket ?? null, r.tmux_session ?? null, r.source ?? "spawn", now]);
}
export function getLaunch(agentId: string): LaunchRecord | null {
  ensureSchema();
  const r = db().query("SELECT * FROM agent_launch WHERE agent_id = ?").get(agentId) as (Omit<LaunchRecord, "argv" | "env" | "files"> & { argv: string; env: string; files: string }) | null;
  return r ? { ...r, argv: JSON.parse(r.argv), env: JSON.parse(r.env), files: JSON.parse(r.files) } : null;
}
/** The conversation id follows every hello. A no-op for an agent with no record. */
export const touchSession = (agentId: string, session: string | null, now = Date.now()) => { if (session) db().run("UPDATE agent_launch SET session_id = ?, updated_at = ? WHERE agent_id = ?", [session, now, agentId]); };

/** Body of POST /agents/:name/launch to the stored shape (the route calls saveLaunch with this). */
export function fromBody(agentId: string, b: Record<string, unknown>): Parameters<typeof saveLaunch>[0] {
  const argv = strs(b.argv);
  return { agent_id: agentId, argv, first_prompt: typeof b.first_prompt === "string" ? b.first_prompt.slice(0, 100_000) : null, cwd: typeof b.cwd === "string" ? b.cwd.slice(0, 1000) : null, env: b.env,
    files: copyFiles(agentId, argv, strs(b.files)), tmux_socket: typeof b.tmux_socket === "string" ? b.tmux_socket.slice(0, 120) : null, tmux_session: typeof b.tmux_session === "string" ? b.tmux_session.slice(0, 120) : null, source: "spawn" };
}
