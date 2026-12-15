// After a plugin path change (plugin/ moved to its package folder, pluginSource()) a live session still runs its hooks and MCP server from the
// old folder, so it loses its agentnet tools. At service start every live agent whose launch record names the old folder
// (pluginDir.ts pluginStale) restarts in the same conversation; the restart maps the path (outOfBundle). An idle agent restarts
// now, a working one at its TurnEnded. The director is never restarted by the service: it gets one message to restart itself.
import { logEvent } from "../core/logger";
import { pluginSource, pluginStale, type LaunchRecord } from "../runtime/pluginDir";
import { restartAgent } from "./agentRestart";
import { readProc } from "./procRead";
import { ADMIN, byName, enqueueMessage } from "./routes"; // a cycle: routes imports turnOver; both are read only inside functions
import { live, type Snapshot } from "./store";

export type MoveRow = Pick<Snapshot, "name" | "life" | "pid" | "director" | "asleepAt"> & { turn: unknown };
export interface MoveDeps {
  rows: () => MoveRow[];
  launch: (s: MoveRow) => LaunchRecord | null;
  restart: (name: string) => { ok: true } | { ok: false; code: string; detail: string };
  tell: (to: string, body: string) => void;
}
export interface Moved { restarted: string[]; waiting: string[]; director: string | null; refused: { name: string; detail: string }[] }

const waiting = new Set<string>(), told = new Set<string>();

function restartOne(name: string, d: MoveDeps, out?: Moved) {
  waiting.delete(name);
  const r = d.restart(name);
  if (r.ok) { out?.restarted.push(name); logEvent("info", "agentnet: plugin-stale agent restarted", { agent: name, plugin: pluginSource() }); return; }
  out?.refused.push({ name, detail: `${r.code}: ${r.detail}` });
  logEvent("warn", "agentnet: plugin-stale agent not restarted", { agent: name, code: r.code, detail: r.detail });
}

/** One pass over the live agents: restart the idle plugin-stale ones, keep the working ones for their TurnEnded, tell the director. */
export function movePass(d: MoveDeps = realMoveDeps()): Moved {
  const out: Moved = { restarted: [], waiting: [], director: null, refused: [] };
  for (const s of d.rows()) {
    if (s.life !== "live" || s.asleepAt || !s.pid) continue; // a sleeper's wake maps its path already
    if (!pluginStale(d.launch(s))) continue;
    if (s.director) {
      out.director = s.name;
      if (told.has(s.name)) continue;
      told.add(s.name);
      d.tell(s.name, `Your session runs the agentnet plugin from its old folder. Its hooks and tools moved to ${pluginSource()}. Restart your session (same conversation) so it loads the plugin from there. Then remove any temporary plugin links.`);
      continue;
    }
    if (s.turn) { waiting.add(s.name); out.waiting.push(s.name); continue; }
    restartOne(s.name, d, out);
  }
  return out;
}

/** A TurnEnded: a plugin-stale agent that waited for it restarts now. */
export function turnOver(name: string, d: MoveDeps = realMoveDeps()) {
  if (waiting.has(name)) restartOne(name, d);
}

/** A stale plugin may fail to send TurnEnded: retry the waiting agents whose turn the server sees as over. */
export function retryWaiting(d: MoveDeps = realMoveDeps()) {
  if (!waiting.size) return;
  for (const s of d.rows()) if (waiting.has(s.name) && (s.life !== "live" || s.asleepAt)) waiting.delete(s.name);
  for (const s of d.rows()) if (waiting.has(s.name) && !s.turn) restartOne(s.name, d);
}

export function realMoveDeps(): MoveDeps {
  return {
    rows: () => live(),
    launch: (s) => (s.pid ? readProc(s.pid) : null),
    restart: (name) => {
      const r = restartAgent(name, "plugin-move");
      if (!r.ok) return r;
      void r.done.then((x) => { if (x.state === "failed") logEvent("warn", "agentnet: plugin-stale restart failed", { agent: name, detail: x.detail }); });
      return { ok: true };
    },
    tell: (to, body) => {
      const row = byName(to); if (row) enqueueMessage({ ...ADMIN, id: "@agentnet", name: "agentnet" }, row, body, "info", null, "restart your session: plugin moved");
    },
  };
}

const START_MS = 10_000, RETRY_MS = 60_000;
let timer: ReturnType<typeof setInterval> | null = null;
/** At service start: one pass after the live agents had time to be seen, then a retry for the ones that wait. */
export function startPluginMove() {
  if (process.env.AGENTNET_SWEEP === "0") return;
  setTimeout(() => {
    try { const r = movePass(); if (r.restarted.length || r.waiting.length || r.director || r.refused.length) logEvent("info", "agentnet: plugin-stale pass", { ...r }); }
    catch (e) { logEvent("warn", "plugin-stale pass failed", { error: String(e) }); }
  }, START_MS).unref?.();
  timer ??= setInterval(() => { try { retryWaiting(); } catch (e) { logEvent("warn", "plugin-stale retry failed", { error: String(e) }); } }, RETRY_MS);
  timer.unref?.();
}

/** Tests only. */
export const _reset = () => { waiting.clear(); told.clear(); if (timer) clearInterval(timer); timer = null; };
