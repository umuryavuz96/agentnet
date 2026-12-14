import { db } from "../../core/db";
/** The setup file of an agent row, or null (no setup of its own). Read at each call: a change counts at once. */
export function setupFileOf(agentId: string): string | null {
  const r = db().query("SELECT env_def FROM agents WHERE id = ?").get(agentId) as { env_def: string | null } | null;
  try { return (JSON.parse(r?.env_def ?? "null") as { def?: string } | null)?.def ?? null; } catch { return null; }
}
