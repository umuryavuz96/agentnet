// A lead's team shows its epic's title as its name. The id (slug of product and lead name) never changes: routes, members and goals use it.
import { getTeam, listTeams, slug, updateTeam } from "./teams";
import { goalById, heldGoals, placeOf } from "./ownerAsks";

export const TEAM_NAME_MAX = 40;

/** A title in plain words, cut at a word to at most 40 characters. Empty text gives the fallback. */
export function epicTeamName(title: string | null | undefined, fallback: string): string {
  const one = (title ?? "").split("\n")[0]!.replace(/^\s*G\d+\s*[:\-–]\s*/i, "").replace(/\s+/g, " ").trim().replace(/[.:;,\s]+$/, "");
  if (!one) return fallback;
  if (one.length <= TEAM_NAME_MAX) return one;
  const cut = one.slice(0, TEAM_NAME_MAX + 1), at = cut.lastIndexOf(" ");
  return (at > 0 ? cut.slice(0, at) : one.slice(0, TEAM_NAME_MAX)).replace(/[.:;,\s]+$/, "");
}

/** A team an epic lead leads on its own: its id is the product id and the lead's name (placement.ts leadTeam). */
export const isLeadTeamId = (id: string, lead: string) => id.endsWith(`-${slug(lead)}`);

/** The title of the epic of a goal (the goal itself when it sits in no epic), or null. */
export function epicTitle(goal: number): string | null {
  const g = goalById(goal); if (!g) return null;
  const e = placeOf(goal).epic?.title;
  return e || g.title || g.text?.split("\n")[0] || null;
}

/** The display name of a new lead team: the epic's title, else the id. */
export const leadTeamName = (id: string, goal: number): string => epicTeamName(goal ? epicTitle(goal) : null, id);

/** Boot, safe to run again: a lead team that still shows its id takes the title of the epic its lead holds. Names only, never ids. */
export function nameLeadTeams(held: (lead: string) => number[] = heldGoals): number {
  let n = 0;
  for (const t of listTeams()) {
    if (!t.lead || t.name !== t.id || !isLeadTeamId(t.id, t.lead)) continue;
    const goal = held(t.lead).find((g) => epicTitle(g)); if (!goal) continue;
    const name = leadTeamName(t.id, goal);
    if (name !== t.name && getTeam(t.id)) { updateTeam(t.id, { name }); n++; }
  }
  return n;
}
