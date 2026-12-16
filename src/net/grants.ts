// Which agentnet tools of the registry with `needs: "grant"` an agent may use: the `agentnet_tools` list of its setup.json
// (a type's, or a standing agent's on top of its identity's). No agent name is checked: an agent without the entry has none.
import { homedir } from "node:os";
import { directorConfig, envDefOf } from "./agentStart";
import { readDef } from "./agentEnv";

type Row = { env_def?: string | null; director?: unknown };
/** The tools this agent's setup lists. Empty for no setup, a setup that cannot be read, or no entry. Reads the file at each call: a change counts at once. */
export function grantsOf(row: Row | null | undefined): string[] {
  if (!row) return [];
  try {
    const def = envDefOf(row.env_def)?.def ?? (row.director ? String(directorConfig().def ?? "").replace(/^~(?=\/)/, homedir()) : "");
    return def ? readDef(def).agentnet_tools ?? [] : [];
  } catch { return []; }
}
