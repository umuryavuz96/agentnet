// A service stops only processes of its own home (G769). A row's token_file is the record of the home that started it: a copy of
// the DB keeps the original paths, so every copied row is foreign. A foreign row still closes in the DB; nothing else of it is touched.
import { db } from "../core/db";
import { logEvent } from "../core/logger";
import { inHome } from "../core/paths";

const tokenFileOf = (id: string): string | null => (db().query("SELECT token_file FROM agents WHERE id = ?").get(id) as { token_file: string | null } | null)?.token_file ?? null;

/** Is the row ours? Ask once per stop: a "no" is logged. No row, or no token_file, is a "no". */
export function ownsRow(id: string): boolean {
  const f = tokenFileOf(id);
  if (f && inHome(f)) return true;
  logEvent("warn", "hands off: row of another home", { agent: id });
  return false;
}

/** May this row's stop reach `session`? The launcher marks a session with its token file (@agentnet_token): another value means
 *  another home started a session of the same name. No mark (an older session, the director) = yes. Generations of one name share
 *  the session name and the token file: while a newer one lives, the session is the newer one's. */
export function ownsSession(id: string, session: string, t: { run: (args: string[]) => { code: number; out: string } }): boolean {
  if (db().query("SELECT 1 FROM agents a JOIN agents n ON n.name = a.name AND n.gen > a.gen AND n.archived_at IS NULL WHERE a.id = ?").get(id)) {
    logEvent("info", "hands off: session of a newer generation", { agent: id, session });
    return false;
  }
  const r = t.run(["show-options", "-qv", "-t", `=${session}:`, "@agentnet_token"]);
  const mark = r.code === 0 ? r.out.trim() : "";
  if (!mark || mark === tokenFileOf(id)) return true;
  logEvent("warn", "hands off: session of another home", { agent: id, session });
  return false;
}
