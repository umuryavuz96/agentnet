// Who may use which connection: the `connections` of each setup (agentEnv.ts). A connection that the owner added as read only cuts every
// grant to the tools that the service marks as read-only, because the service may give wider rights than agentnet asked for.
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { db } from "../../core/db";
import { readDef, typeDir, agentsDir } from "../agentEnv";
import { live } from "../store";
import { builtinEntry } from "./builtin";
import { getConnection, listConnections } from "./store";
import type { Connection, Grant, Grants } from "./types";

const defOf = (file: string) => { try { return readDef(file); } catch { return null; } }; // a broken setup grants nothing
/** The grant that the setup in `file` gives; own keys only, so a name such as "constructor" is no grant. */
const grantIn = (file: string, connection: string): Grant | undefined => { const c = defOf(file)?.connections; return c && Object.hasOwn(c, connection) ? c[connection] : undefined; };
const setupOf = (envDef: string | null | undefined): string | null => { try { return (JSON.parse(envDef ?? "null") as { def?: string } | null)?.def ?? null; } catch { return null; } };

/** `grant` as far as connection `c` allows it. */
export function cut(grant: Grant, c: Pick<Connection, "rights" | "tools">): Grant {
  if (c.rights !== "read") return grant;
  return Array.isArray(grant) ? grant.filter((n) => c.tools.some((t) => t.name === n && t.readOnly)) : "read";
}

export const setupGrants: Grants = {
  of(agentId, connection) {
    const r = db().query("SELECT env_def FROM agents WHERE id = ?").get(agentId) as { env_def: string | null } | null, file = setupOf(r?.env_def);
    const c = getConnection(connection);
    if (c && builtinEntry(c.service)) { // a built-in service: the connection names its agents, no setup does
      const name = (db().query("SELECT name FROM agents WHERE id = ?").get(agentId) as { name: string } | null)?.name;
      return name && c.agents?.includes(name) ? cut("all", c) : null;
    }
    const grant = file ? grantIn(file, connection) : undefined;
    return grant === undefined || !c ? null : cut(grant, c);
  },
  usedBy(connection) {
    const own = getConnection(connection);
    if (own && builtinEntry(own.service)) return (own.agents ?? []).map((agent) => ({ type: "agent", agents: 1, agent }));
    let types: string[] = []; try { types = readdirSync(join(agentsDir(), "types")).sort(); } catch { /* no setups */ }
    const ids = new Set(live().map((s) => s.id)), rows = db().query("SELECT id, env_def FROM agents WHERE archived_at IS NULL AND env_def IS NOT NULL").all() as { id: string; env_def: string }[];
    return types.flatMap((type) => {
      const file = join(typeDir(type), "setup.json");
      if (!grantIn(file, connection)) return [];
      return [{ type, agents: rows.filter((r) => ids.has(r.id) && setupOf(r.env_def) === file).length }];
    });
  },
};

/** The names of the ready connections agent `agentId` may use: the ones its setup names and the built-in ones that name it. Every kind of
 *  agent reads its connectors from here; a runtime with no files to write (an API endpoint) asks this and calls them itself. */
export const connectionsOf = (agentId: string): string[] => listConnections().filter((c) => c.state === "ready" && setupGrants.of(agentId, c.name) !== null).map((c) => c.name);
