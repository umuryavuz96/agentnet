// The database knows the data folder it belongs to (AGENT-1103). A service that runs on a copied or moved database starts no agent by
// itself: the agents of that database may run already, in their real folders. The user says so once with `agentnet claim-home`.
// A restart of the service or of the machine keeps the folder, so it changes nothing there.
import { HOME, ROOT } from "../core/config";
import { db, schema } from "../core/db";
import { logEvent } from "../core/logger";
import { inHome, realOf } from "../core/paths";

schema("CREATE TABLE IF NOT EXISTS home_mark (one INTEGER PRIMARY KEY CHECK (one = 1), home TEXT NOT NULL, waiting TEXT NOT NULL DEFAULT '[]')");
const here = () => realOf(ROOT) ?? ROOT;
const read = () => db().query("SELECT home, waiting FROM home_mark").get() as { home: string; waiting: string } | null;
/** Write the folder this database belongs to. The agents that wait stay on the record. */
export const markHome = (home: string) => { db().run("INSERT INTO home_mark (one, home) VALUES (1, ?) ON CONFLICT (one) DO UPDATE SET home = excluded.home", [home]); };
const setWaiting = (ids: string[]) => { db().run("UPDATE home_mark SET waiting = ?", [JSON.stringify(ids)]); };

/** A database from before the mark: the files its agents name tell the folder. With no such agent it belongs here. */
function fromAgents(): string {
  const files = (db().query("SELECT token_file FROM agents WHERE archived_at IS NULL AND director = 0 AND token_file IS NOT NULL ORDER BY spawned_at DESC").all() as { token_file: string }[]).map((r) => r.token_file);
  if (!files.length || files.some((f) => inHome(f))) return here();
  return /^(.+)\/(?:agents\/[^/]+\/token|run\/agentnet\/[^/]+)$/.exec(files[0]!)?.[1] ?? files[0]!;
}
/** The other folder that this database belongs to, or null: it is ours. The first look marks a database that has no mark. */
export function foreignHome(): string | null {
  if (!read()) markHome(fromAgents());
  const home = read()!.home; return home === here() ? null : home;
}
/** What the log, the start of the service and `agentnet status` say about a held database; undefined = nothing is held. */
export function heldLine(): string | undefined {
  const home = foreignHome(); if (!home) return undefined;
  return `This database belongs to another agentnet folder (${home.startsWith(HOME + "/") ? "~" + home.slice(HOME.length) : home}), so no agent starts by itself here. To start its agents from this folder: agentnet claim-home`;
}
/** The user says that the agents of this database run from this folder. Answers the folder it belonged to, or null when it was ours. */
export function claimHome(): string | null { const was = foreignHome(); if (was) { markHome(here()); logEvent("info", "agentnet: the database was claimed for this folder", { was }); } return was; }

let everyMs = 3000, timer: ReturnType<typeof setInterval> | null = null;
/** Run `go` once when the user has claimed the database: the command writes to it, so no restart is needed. */
export function whenClaimed(go: () => unknown, ms = everyMs) {
  if (timer) clearInterval(timer);
  timer = setInterval(() => { if (foreignHome()) return; clearInterval(timer!); timer = null; void go(); }, ms); timer.unref?.();
}
/** Before the service starts agents by itself. `due`: the agents it would start now. Null = held: none may start, and `go` runs after the
 *  user's yes. Else the agents that waited for that yes; the sweep may have closed them since, and they start too. */
export function startsHere(due: string[], go: () => unknown): Set<string> | null {
  const line = heldLine(), waited = JSON.parse(read()!.waiting) as string[];
  if (!line) { if (waited.length) setWaiting([]); return new Set(waited); }
  setWaiting([...new Set([...waited, ...due])]);
  logEvent("warn", line, { agents: due.length }); console.warn(`agentnet: ${line}`);
  whenClaimed(go); return null;
}
/** Tests only. */
export const _reset = (ms = 3000) => { if (timer) clearInterval(timer); timer = null; everyMs = ms; };
