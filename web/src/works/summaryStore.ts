// The home cards' summaries (works/summary.ts) read once per work revision.
import { ref } from "vue";
import { readItems } from "./detail";
import { summarize, type WorkSummary } from "./summary";

/** The cards' summaries by work id, read when asked and again when the head's revision moved. */
export const summaries = ref<Record<number, { rev: number; at: number; s: WorkSummary | null }>>({});
const asking = new Set<string>();
export async function loadSummary(id: number, rev: number): Promise<void> {
  const have = summaries.value[id];
  const k = id + ":" + rev;
  if ((have && have.rev >= rev) || asking.has(k)) return;
  asking.add(k);
  try {
    const a = await readItems(id);
    summaries.value = { ...summaries.value, [id]: { rev, at: Date.now(), s: a ? summarize(a) : (have?.s ?? null) } };
  } finally { asking.delete(k); }
}
