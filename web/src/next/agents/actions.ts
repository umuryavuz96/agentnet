// What the Agents page and the inspector do to an agent: open its chat, show its details, open or close its terminal
// window on the server Mac. The routes are the old panel's (pages/Agents.vue, AgentnetPanel.vue).
import { reactive } from "vue";
import { windowCall, type AgentRow } from "../../net";
import { api, toast } from "../../ui/api";
import { shell } from "../shell/state";
import { openChatWindow } from "../chat/windows";
import type { MenuItem } from "../ui/menu";
import { isGone, ROOT } from "./agent";

export const chatBeside = (name: string) => { shell.inspector = null; shell.chat = { agent: name, beside: true }; };
export const showDetails = (a: Pick<AgentRow, "id">) => { shell.inspector = { kind: "agent", id: a.id }; };

/** askMove: the director's window call said it runs outside tmux, so the page asks to move it. askRestart: the agent
 *  whose restart the confirm sheet asks about. */
export const director = reactive({ askMove: false, askRestart: null as string | null });

/** The menu items of a running agent: reload its plugins at once, or restart it (RestartSheet.vue asks first). The
 *  director's restart starts an empty conversation; another agent's resumes its own. */
export const restartItems = (a: Pick<AgentRow, "name" | "life"> | undefined): MenuItem[] => (a?.life !== "live" ? [] : [
  { label: "Reload Plugins", icon: "refresh-cw", sep: true, run: () => void reloadPlugins(a.name) },
  { label: a.name === ROOT ? "Restart Fresh…" : "Restart…", icon: "rotate-ccw", danger: true, run: () => { director.askRestart = a.name; } },
]);
async function agentPost(path: string, done: string) {
  try { await api(`v1/panel/${path}`, { method: "POST" }); toast(done); }
  catch (e) { toast((e as Error).message || "That did not work"); }
}
export const reloadPlugins = (name: string) => agentPost(`agents/${encodeURIComponent(name)}/reload`, `Sent /reload-plugins to ${name}`);
export function restartAgent(name: string) {
  director.askRestart = null;
  return name === ROOT ? agentPost("director/restart", "The director writes its handoff, then restarts")
    : agentPost(`agents/${encodeURIComponent(name)}/restart`, `${name} is restarting`);
}

async function windowOp(path: string, done: string) {
  const r = await windowCall(path);
  if (r.code === "NOT_IN_TMUX") { director.askMove = true; return; }
  toast(r.ok ? done : r.detail ?? "Failed");
}
export const openTerminal = (name: string) => windowOp(`/agents/${encodeURIComponent(name)}/open`, `Opening ${name} in Terminal on the server Mac`);
export const closeTerminal = (name: string) => windowOp(`/agents/${encodeURIComponent(name)}/close`, `Closed ${name}'s window; the agent keeps running`);
export const closeAllWindows = () => windowOp("/windows/close-all", "Closed every agent window; agents keep running");

/** The right-click menu of a card, tile or row (AgentsScreen.swift agentCardActions). */
export function agentMenu(a: AgentRow): MenuItem[] {
  return [
    { label: "Open Chat in New Window", icon: "app-window", run: () => openChatWindow(a.name) },
    { label: "Open Chat Here", icon: "panel-right", run: () => chatBeside(a.name) },
    { label: "Show Details", icon: "info", keys: "⌥⌘I", run: () => showDetails(a) },
    { label: "Open Terminal Window", icon: "square-terminal", sep: true, disabled: isGone(a), run: () => void openTerminal(a.name) },
    { label: "Close Terminal Window", icon: "x", disabled: isGone(a), run: () => void closeTerminal(a.name) },
    ...restartItems(a),
  ];
}
