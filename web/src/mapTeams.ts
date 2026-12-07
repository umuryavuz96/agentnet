// Which teams the map draws as a block. A team is a block only while its lead is live and a member: the lead's line is the one that
// reaches the director, and the members hang under the lead. A team without a live lead (old data, or its lead was despawned) is no
// block: its members are drawn as single cards, each with its own line to its boss.
export interface TeamRec { id: string; lead: string | null; members: string[]; state: string }

/** The active teams with a live lead (`live` holds the live agents' names, `norm` makes a name comparable). */
export function ledTeams<T extends TeamRec>(teams: T[], live: Set<string>, norm: (n: string) => string): T[] {
  return teams.filter((t) => t.state === "active" && !!t.lead && live.has(norm(t.lead)) && t.members.some((m) => norm(m) === norm(t.lead!)));
}

/** The card a team member hangs under: its boss when the boss is in the team, else the team's lead. The lead, and an agent with no team, keep their boss. */
export function treeParent(name: string, boss: string | null, team: TeamRec | null, norm: (n: string) => string): string | null {
  const lead = team?.lead ? norm(team.lead) : null;
  if (!lead || lead === name || (boss && team!.members.some((m) => norm(m) === boss))) return boss;
  return lead;
}
