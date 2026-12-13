// Ideas: the uses ("Answer my mail") and the starter sets of curated.json (docs/api.md "Public catalog"), one model for the two places
// that offer them: the discovery window of the Connections page (Discover.vue) and the Connections tab of the setup window
// (ConnectionsTab.vue). The cards come from the same list in both: the owner's own services first, then the public catalog.
// In the setup window an idea shows its services with a tick: the tick puts the service's connection in the draft, read only to start.
import type { CardOf, Curated, ServiceAuth, Shelf } from "../../../../src/net/catalog/types";
import type { ServiceView } from "../../../../src/net/connections/types";
import type { Card } from "./discover";
import { dropGrant, setGrant, setOn, type ConnRow, type Draft, type Grant, type Level } from "./standing";

/** A service as a card of the discovery window and of an idea. */
export interface ServiceCard extends Card { logo?: boolean; icon?: string; color?: string; auth?: ServiceAuth; home?: string; keyHelp?: string }

/** The service cards: the owner's own services (an own one that the list also has keeps the list's line, words and logo, so a search finds
 *  it), then `between` (the page's own extra cards), then the rest of the list. */
export function serviceCardsOf(services: readonly Pick<ServiceView, "id" | "label" | "from" | "url" | "browser" | "auth">[], items: readonly CardOf["services"][], between: readonly ServiceCard[] = []): ServiceCard[] {
  const own = services.filter((s) => s.from === "own"), mine = new Set(own.map((s) => s.id));
  const listed = new Map(items.map((c) => [c.id, c]));
  return [
    ...own.map((s): ServiceCard => {
      const c = listed.get(s.id), use = s.url && s.browser ? "Tools and a browser" : s.url ? "Tools" : "A browser";
      return { id: s.id, label: s.label, about: c?.about || use, category: c?.category ?? "own", words: c?.words ?? [], maker: c?.maker, logo: c?.logo, icon: c?.icon, color: c?.color, auth: s.auth, home: c?.home, keyHelp: c?.key?.help, group: "top" };
    }),
    ...between,
    ...items.filter((c) => !mine.has(c.id)).map((c): ServiceCard => ({
      id: c.id, label: c.label, about: c.about, category: c.category, words: c.words, maker: c.maker, logo: c.logo, icon: c.icon, color: c.color, auth: c.auth, home: c.home, keyHelp: c.key?.help,
      group: "list",
    })),
  ];
}

/** One idea with its cards in the list's order; an id that the list lacks goes. */
export interface Idea<C extends Card = Card> extends Shelf { kind: "use" | "set"; cards: C[] }
/** The uses (each with at least one card) and the starter sets (each with at least two) of curated.json. */
export function ideasOf<C extends Card>(cur: Curated | null, cards: readonly C[]): { uses: Idea<C>[]; sets: Idea<C>[] } {
  const by = new Map(cards.map((c) => [c.id, c]));
  const of = (s: Shelf, kind: Idea["kind"]): Idea<C> => ({ ...s, kind, cards: s.items.flatMap((id) => by.get(id) ?? []) });
  return {
    uses: (cur?.uses ?? []).map((u) => of(u, "use")).filter((u) => u.cards.length),
    sets: (cur?.sets ?? []).map((s) => of(s, "set")).filter((s) => s.cards.length > 1),
  };
}

// ---- an idea in the setup window ----

/** A connection as the connections list has it. */
export interface ConnOf { name: string; service: string; state: string; added: number }
/** The connection that an idea's service gives: a ready one, the newest first; null when the service has none that is ready. */
export function readyConnection(service: string, list: readonly ConnOf[]): string | null {
  return list.filter((c) => c.service === service && c.state === "ready").sort((a, b) => b.added - a.added)[0]?.name ?? null;
}
/** `connected`: agents can use it; `waiting`: a connection is there but its sign-in or key is not done; `none`: no connection yet. */
export type IdeaState = "connected" | "waiting" | "none";
export interface IdeaRow<C extends Card = Card> {
  card: C; state: IdeaState;
  /** the connection the tick gives: a ready one, else the one given already */ connection: string | null;
  /** the agent gets it now (in the draft) */ on: boolean;
  /** its rights in the draft, when it gets it */ grant: Grant | null;
  /** the tick cannot be taken off here, and why (a lower level gives it, and only an agent switches off) */ fixed: string;
}
/** The idea's services for the draft: each with its state, the connection it gives, and whether the agent gets it now. */
export function ideaRows<C extends Card>(cards: readonly C[], list: readonly ConnOf[], rows: readonly ConnRow[], level: Level): IdeaRow<C>[] {
  return cards.map((card) => {
    const names = new Set(list.filter((c) => c.service === card.id).map((c) => c.name));
    const given = rows.find((r) => names.has(r.name) && r.on) ?? null, ready = readyConnection(card.id, list);
    const state: IdeaState = ready ? "connected" : names.size ? "waiting" : "none";
    const fixed = given && !given.mine && level !== "agent" ? (given.from === "base" ? "The base gives it" : "Its identity gives it") : "";
    return { card, state, connection: given?.name ?? ready, on: !!given, grant: given?.grant ?? null, fixed };
  });
}
/** Give the agent one connection: switched on again when a lower level gives it, else read only to start. */
export function giveConnection(d: Draft, name: string, rows: readonly ConnRow[]): void {
  const r = rows.find((x) => x.name === name);
  if (r && !r.on) setOn(d, "connections", name, true);
  else if (!r) setGrant(d, name, "read");
}
/** Take it off again: this level's own goes, what a lower level gives is switched off (an agent only). */
export function takeConnection(d: Draft, name: string, rows: readonly ConnRow[], level: Level): void {
  const r = rows.find((x) => x.name === name);
  if (!r) return;
  if (r.mine) dropGrant(d, name);
  else if (level === "agent") setOn(d, "connections", name, false);
}
/** One click: every connected service of the idea that the agent does not get yet. Answers how many it gave. */
export function giveIdea(d: Draft, rows: readonly IdeaRow[], conns: readonly ConnRow[]): number {
  let n = 0;
  for (const r of rows) if (!r.on && r.state === "connected" && r.connection) { giveConnection(d, r.connection, conns); n++; }
  return n;
}
/** How many connected services of the idea the agent does not get yet. */
export const toGive = (rows: readonly IdeaRow[]): number => rows.filter((r) => !r.on && r.state === "connected").length;
