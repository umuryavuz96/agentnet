// Where a feed item id (what a Status line cites, what a suggestion row follows) sits among a chat's rows: the row's key,
// and whether the item is inside a run of tool calls (which must open before the item can be shown).
import type { Row } from "../chatFeed";

export interface RowAt { key: string; item: string; inRun: boolean }

export function rowOfItem(rows: readonly Row[], item: string): RowAt | null {
  for (const r of rows) {
    if (r.type === "work") { if (r.items.some((i) => i.id === item)) return { key: r.key, item, inRun: true }; continue; }
    if (r.type === "owner" ? r.id === item || r.key === `o:${item}` : r.key.slice(2) === item && r.type !== "msg") return { key: r.key, item, inRun: false };
  }
  return null;
}

/** The suggestion rows by the key of the row they follow; a row whose item is not loaded (yet) is not placed. */
export function placeAfter<T extends { item: string }>(rows: readonly Row[], list: readonly T[]): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const s of list) {
    const at = rowOfItem(rows, s.item);
    if (at) (out.get(at.key) ?? out.set(at.key, []).get(at.key)!).push(s);
  }
  return out;
}
