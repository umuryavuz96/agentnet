// The discovery page's model (Discover.vue): one search over the cards of a kind of the public catalog (docs/api.md "Public catalog").
// A search word must be in the name, the line, the words, the maker or the category; a word of 4 letters or more may have one typing
// mistake against a word of the name or the search words. The name counts most. Ties keep the order of the list.
import { ICONS } from "../../ui/icons";

/** One card of the page. `group`: where it shows when no word is typed; `off`: shown, but it cannot be chosen, with `note` saying why. */
export interface Card {
  id: string; label: string; about: string; category: string; words: readonly string[]; maker?: string;
  group: "top" | "list" | "end"; off?: boolean; note?: string;
}

const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "");
export const wordsOf = (q: string) => norm(q).split(/[^a-z0-9.+#-]+/).filter(Boolean);
/** At most one letter added, left out, changed, or two letters swapped. */
export function oneMistake(a: string, b: string): boolean {
  if (a === b) return true;
  const la = a.length, lb = b.length;
  if (Math.abs(la - lb) > 1) return false;
  let i = 0; while (i < la && i < lb && a[i] === b[i]) i++;
  if (la === lb) return a.slice(i + 1) === b.slice(i + 1) || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
  return la > lb ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}

/** How well one search word fits a card; 0 is no fit. */
function fit(w: string, c: Card, category: string): number {
  const label = norm(c.label), parts = wordsOf(c.label), words = c.words.map(norm);
  if (label.startsWith(w)) return 100;
  if (parts.some((p) => p.startsWith(w))) return 80;
  if (label.includes(w)) return 60;
  if (c.id.includes(w)) return 50;
  if (words.some((x) => x.startsWith(w))) return 40;
  if (c.maker && norm(c.maker).includes(w)) return 30;
  if (norm(c.about).includes(w)) return 20;
  if (category && norm(category).includes(w)) return 15;
  if (w.length >= 4 && [...parts, ...words.flatMap(wordsOf), ...wordsOf(c.about)].some((p) => oneMistake(w, p) || (p.length > w.length && oneMistake(w, p.slice(0, w.length))))) return 10;
  return 0;
}

/** The cards that fit every word, the best first. When none does, the cards that fit the most words (`close`: true). `category`: the label of each card's category. No word: every card, as it was. */
export function findClose<T extends Card>(query: string, cards: readonly T[], category: (id: string) => string = () => ""): { cards: T[]; close: boolean } {
  const ws = wordsOf(query);
  if (!ws.length) return { cards: [...cards], close: false };
  const scored: { c: T; n: number; k: number; i: number }[] = [];
  cards.forEach((c, i) => {
    let n = 0, k = 0;
    for (const w of ws) { const f = fit(w, c, category(c.category)); if (f) { n += f; k++; } }
    if (k) scored.push({ c, n, k, i });
  });
  const most = Math.max(0, ...scored.map((x) => x.k));
  // a card that cannot be chosen stays at the end of the results
  const list = scored.filter((x) => x.k === most).sort((a, b) => Number(!!a.c.off) - Number(!!b.c.off) || b.n - a.n || a.i - b.i).map((x) => x.c);
  return { cards: list, close: list.length > 0 && most < ws.length };
}
/** The cards that fit every word; none when only close matches exist. */
export const find = <T extends Card>(query: string, cards: readonly T[], category: (id: string) => string = () => ""): T[] => {
  const r = findClose(query, cards, category);
  return r.close ? [] : r.cards;
};

/** Categories with the number of cards in each, in the list's order; a category with no card is left out. */
export function categoriesOf(cards: readonly Card[], list: readonly { id: string; label: string }[]): { id: string; label: string; n: number }[] {
  const n = new Map<string, number>();
  for (const c of cards) if (c.group === "list" || c.group === "end") n.set(c.category, (n.get(c.category) ?? 0) + 1);
  const known = list.filter((c) => n.has(c.id)).map((c) => ({ ...c, n: n.get(c.id)! }));
  const other = [...n.keys()].filter((id) => !list.some((c) => c.id === id)).map((id) => ({ id, label: id[0]!.toUpperCase() + id.slice(1).replace(/-/g, " "), n: n.get(id)! }));
  return [...known, ...other];
}

/** The next card for an arrow key in a grid of `cols` columns; Up and Down move by a row and stop at the edges. */
export function step(at: number, key: string, count: number, cols: number): number {
  if (!count) return -1;
  if (at < 0) return 0;
  const to = key === "ArrowRight" ? at + 1 : key === "ArrowLeft" ? at - 1 : key === "ArrowDown" ? at + cols : key === "ArrowUp" ? at - cols : key === "Home" ? 0 : key === "End" ? count - 1 : at;
  return to < 0 || to >= count ? (key === "ArrowDown" || key === "ArrowUp" ? at : Math.max(0, Math.min(count - 1, to))) : to;
}

/** "from 12 Dec, 20:40": when the copy of the list was read. */
export function fromWhen(fetched: number | null, now = Date.now()): string {
  if (!fetched) return "";
  const d = new Date(fetched), t = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  return new Date(now).toDateString() === d.toDateString() ? `today, ${t}` : `${d.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}, ${t}`;
}

// ---- the window (Discover.vue): shelves from curated.json, rows of the large categories, and the window's place in the address ----


/** The cards of a shelf (a pick list, a use, a set, what goes well with one entry), in the shelf's order; an id the list lacks goes. */
export function shelfCards<T extends Card>(ids: readonly string[], cards: readonly T[]): T[] {
  const by = new Map(cards.map((c) => [c.id, c]));
  return ids.flatMap((id) => by.get(id) ?? []);
}

/** "Because you use Jira": for each entry the owner uses that the list pairs with others, those others that are not used yet. */
export function because<T extends Card>(goesWith: Readonly<Record<string, readonly string[]>>, on: (c: T) => boolean, cards: readonly T[], max = 2): { id: string; label: string; cards: T[] }[] {
  const rows: { id: string; label: string; cards: T[] }[] = [];
  for (const c of cards) {
    if (rows.length >= max) break;
    if (!on(c) || !goesWith[c.id]) continue;
    const more = shelfCards(goesWith[c.id]!, cards).filter((x) => !on(x));
    if (more.length) rows.push({ id: c.id, label: c.label, cards: more });
  }
  return rows;
}

/** The categories with the most entries of the list, the most first; ties keep the list's order. */
export function bigCategories(cards: readonly Card[], list: readonly { id: string; label: string }[], n = 4) {
  return categoriesOf(cards, list).map((c, i) => ({ c, i })).sort((a, b) => b.c.n - a.c.n || a.i - b.i).slice(0, n).map((x) => x.c);
}

/** A Lucide name the app has, else the grid. The list names the icon; the app draws only what it bundles. */
export const iconOf = (name: string | undefined): keyof typeof ICONS => (name && Object.hasOwn(ICONS, name) ? (name as keyof typeof ICONS) : "layout-grid");
/** A card per category: its icon, its number and the names of its first three entries. */
export function categoryCards(cards: readonly Card[], list: readonly { id: string; label: string; icon?: string }[]) {
  return categoriesOf(cards, list).map((c) => ({
    id: c.id, label: c.label, n: c.n, icon: iconOf(list.find((x) => x.id === c.id)?.icon),
    names: cards.filter((x) => x.category === c.id && x.group !== "top").slice(0, 3).map((x) => x.label),
  }));
}

/** A filter of a category (for services: no sign-in, sign-in, API key); the page that uses the window gives them. */
export interface Filter<T extends Card = Card> { id: string; label: string; test: (c: T) => boolean }
export function counts<T extends Card>(cards: readonly T[], filters: readonly Filter<T>[]): Record<string, number> {
  return { all: cards.length, ...Object.fromEntries(filters.map((f) => [f.id, cards.filter(f.test).length])) };
}

/** The window's place, kept in the address beside `add`, so a reload or a link opens the same tab, category, search or service. */
export const TABS = ["for-you", "categories", "all", "own"] as const;
export type Tab = (typeof TABS)[number];
export const WHERE_KEYS = ["tab", "cat", "f", "shelf", "q", "item", "step"] as const;
export type Where = { tab: Tab | ""; cat: string; f: string; shelf: string; q: string; item: string; step: string };
export function whereOf(query: Readonly<Record<string, string>>): Where {
  const w = Object.fromEntries(WHERE_KEYS.map((k) => [k, (query[k] ?? "").slice(0, 200)])) as Where;
  if (!(TABS as readonly string[]).includes(w.tab)) w.tab = "";
  return w;
}
/** The page's query with the window's place in it: empty parts are left out, the page's own keys stay. */
export function queryOf(query: Readonly<Record<string, string>>, w: Where): Record<string, string> {
  const rest = Object.fromEntries(Object.entries(query).filter(([k]) => !(WHERE_KEYS as readonly string[]).includes(k)));
  return { ...rest, ...Object.fromEntries(WHERE_KEYS.flatMap((k) => (w[k] ? [[k, w[k]]] : []))) };
}
