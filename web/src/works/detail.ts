// What the Status tab reads for one work. A failed read gives null, never an error: the panel keeps what it has and says
// so in its footer.
import { api } from "../ui/api";
import type { ItemsAnswer } from "../../../src/net/works/api";

type Api = typeof api;
export type { ItemsAnswer };

export async function readItems(id: number, get: Api = api): Promise<ItemsAnswer | null> {
  try { return await get<ItemsAnswer>(`v1/panel/works/${id}/items`); } catch { return null; }
}

/** The details target's address for a work ("work:<id>", as a team is "team:<id>"), and back. */
export const workKey = (id: number): string => `work:${id}`;
export const workId = (key: string | null | undefined): number | null => {
  const m = /^work:(\d+)$/.exec(key ?? "");
  return m ? Number(m[1]) : null;
};
