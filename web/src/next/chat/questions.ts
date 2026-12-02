// The Questions section of each agent's side panel (inspector): which question it is on, and what the chat shares with it.
// The header's toggle, the feed's markers and the section read the same state.
import { reactive, shallowReactive } from "vue";
import { shell } from "../shell/state";
import { tab } from "../inspectors/tab";
import type { ChatData } from "./useChat";

export interface PanelState { /** the question the section is on */ cur: string | null; /** how many wait */ count: number; /** the agent has asked something: the toggle shows */ any: boolean; /** the agent's row id: what the side panel is keyed by */ rowId: string | null; /** a jump to a reply of the chat: `n` makes the same item jump again */ jump: { item: string; n: number } | null; /** the map opened a background child: the chat scrolls to the tool call `item` that started it */ tool: { item: string; n: number } | null }
export const panels = reactive<Record<string, PanelState>>({});
export function panelOf(agent: string): PanelState {
  panels[agent] ??= { cur: null, count: 0, any: false, rowId: null, jump: null, tool: null };
  return panels[agent]!; // read back: `??=` hands out the plain object, which nothing watches
}
/** The open chats, by agent: the section answers through the chat that holds the questions. */
export const chats = shallowReactive<Record<string, ChatData>>({});

/** Is the side panel on this agent's Questions section? */
export const questionsOpen = (agent: string): boolean => {
  const id = panels[agent]?.rowId;
  return !!id && shell.inspector?.kind === "agent" && shell.inspector.id === id && tab.value === "questions";
};
/** Open the side panel on the agent's Questions section. */
export function showQuestions(agent: string) {
  const p = panelOf(agent);
  if (!p.rowId) return;
  tab.value = "questions"; shell.inspector = { kind: "agent", id: p.rowId };
}
export function toggleQuestions(agent: string) { if (questionsOpen(agent)) shell.inspector = null; else showQuestions(agent); }
/** Open the section on one question. */
export function openOn(agent: string, qid: string) { panelOf(agent).cur = qid; showQuestions(agent); }
/** Show the reply that asked (the chat scrolls to it). */
export function jumpTo(agent: string, item: string) { const p = panelOf(agent); p.jump = { item, n: (p.jump?.n ?? 0) + 1 }; }
