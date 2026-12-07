// Where a feed item id (what a Status line cites) sits among a chat's rows: the row's key,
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
