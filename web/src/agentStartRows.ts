import type { AgentRow } from "./net";

/** Why the director started this agent itself, in plain words (AGENT-1164), or null. A text stored before the plain line starts with "case" and is not shown. */
export function startReason(x: Pick<AgentRow, "spawn_reason">): string | null {
  const t = x.spawn_reason?.trim();
  return t && !/^(case\b|no direct case\b)/i.test(t) ? t : null;
}

/** The panel rows for a lead's member types. Empty when unset. The reason is its own line in the panel head (startReason). */
export function startRows(x: Pick<AgentRow, "lead_type" | "member_types">): [string, string][] {
  const rows: [string, string][] = [];
  if (x.lead_type && x.member_types?.length) rows.push(["May start", x.member_types.join(", ")]);
  return rows;
}
