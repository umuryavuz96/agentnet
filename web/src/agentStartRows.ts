import type { AgentRow } from "./net";

/** The panel rows for why the director started an agent and, for a lead, the member types it may start. Empty when unset. */
export function startRows(x: Pick<AgentRow, "spawn_reason" | "lead_type" | "member_types">): [string, string][] {
  const rows: [string, string][] = [];
  if (x.spawn_reason) rows.push(["Started by the director", x.spawn_reason]);
  if (x.lead_type && x.member_types?.length) rows.push(["May start", x.member_types.join(", ")]);
  return rows;
}
