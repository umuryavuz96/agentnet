// What the Status tab reads for one work. A failed read gives null, never an error: the panel keeps what it has and says
// so in its footer.
import { api } from "../ui/api";
import type { ItemsAnswer } from "../../../src/net/works/api";

type Api = typeof api;
export type { ItemsAnswer };

export async function readItems(id: number, get: Api = api): Promise<ItemsAnswer | null> {
  try { return await get<ItemsAnswer>(`v1/panel/works/${id}/items`); } catch { return null; }
}
