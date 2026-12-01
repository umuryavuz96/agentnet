// The shell's state, shared by the sidebar, pages, chat pane and inspector. One reactive object; parts B to G read and
// set it, nothing else holds a copy. Remembered per device in localStorage under "agentnet.next.*".
import { reactive, watch } from "vue";

export type InspectorTarget = { kind: "agent"; id: string } | { kind: "team"; id: string };

const read = (k: string): string | null => { try { return localStorage.getItem("agentnet.next." + k); } catch { return null; } };
const write = (k: string, v: string) => { try { localStorage.setItem("agentnet.next." + k, v); } catch { /* storage blocked: lasts until reload */ } };

/** No saved choice: folded. A saved one wins ("0" open, "1" folded). */
export const startsFolded = (saved: string | null): boolean => saved !== "0";

export const shell = reactive({
  /** the sidebar is folded: so on a first open, then as the owner left it (a compact window folds it anyway) */
  collapsed: startsFolded(read("sideCollapsed")),
  /** window width, kept by NextApp */
  width: typeof innerWidth === "number" ? innerWidth : 1440,
  /** the inspector at the right (agent or team), or none */
  inspector: null as InspectorTarget | null,
  /** the chat open in the main window: beside the page (split) or over it; part D owns this */
  chat: null as { agent: string; beside: boolean } | null,
  /** the chat pane's width the owner chose (layout.splitWidth clamps it) */
  splitWidth: Number(read("splitWidth")) || 640,
  /** the command palette (part B) */
  palette: false,
});

if (typeof window !== "undefined") {
  watch(() => shell.collapsed, (v) => write("sideCollapsed", v ? "1" : "0"));
  watch(() => shell.splitWidth, (v) => write("splitWidth", String(Math.round(v))));
}
