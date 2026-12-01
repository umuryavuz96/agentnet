// The Questions panel of each agent's chat: whether it is open and which question it is on. The header's toggle, the
// feed's markers and the panel read the same state.
import { reactive } from "vue";

export interface PanelState { open: boolean; /** the question the panel is on */ cur: string | null; /** how many wait */ count: number; /** the agent has asked something: the toggle shows */ any: boolean }
export const panels = reactive<Record<string, PanelState>>({});
export function panelOf(agent: string): PanelState {
  panels[agent] ??= { open: false, cur: null, count: 0, any: false };
  return panels[agent]!; // read back: `??=` hands out the plain object, which nothing watches
}
/** Open the panel on one question. */
export function openOn(agent: string, qid: string) { const p = panelOf(agent); p.open = true; p.cur = qid; }
