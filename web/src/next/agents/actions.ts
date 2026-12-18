// What Home and the inspector do to an agent: open its chat, show its details, open or close its terminal
// window on the server Mac. The routes are the old panel's (pages/Home.vue, AgentnetPanel.vue).
import { reactive } from "vue";
import { windowCall, type AgentRow } from "../../net";
import { directorName, directorState } from "../../director";
import { api, toast } from "../../ui/api";
import { shell } from "../shell/state";
import { openChatWindow } from "../chat/windows";
import type { MenuItem } from "../ui/menu";
import { can, isGone, runsNow, startWord } from "./agent";
import { rowOf } from "../chat/view";
import { marked, type ChildLink } from "./children";
import { panelOf } from "../chat/questions";
import { tab } from "../inspectors/tab";
import { canStop } from "./despawn";

export const chatBeside = (name: string) => { shell.inspector = null; shell.chat = { agent: name, beside: true }; };
export const showDetails = (a: Pick<AgentRow, "id">) => { shell.inspector = { kind: "agent", id: a.id }; };

/** A click on a background child of the map: a service job opens in the inspector's Background jobs with its row marked; any other child opens the agent's chat at the call that started it. */
export function openChild(agent: string, row: Pick<AgentRow, "id"> | undefined, link: ChildLink) {
  if (link.to === "job") { if (!row) return; marked.job = link.id; tab.value = "now"; showDetails(row); return; }
  chatBeside(agent);
  if (link.call) { const p = panelOf(agent); p.tool = { item: link.call, n: (p.tool?.n ?? 0) + 1 }; }
}

/** askMove: the director's window call said it runs outside tmux, so the page asks to move it. askRestart: the agent
 *  whose restart the confirm sheet asks about. refused: by agent, why its last restart or start was refused; the card and the
 *  connect window show it until the owner reads it (a toast alone goes in seconds). */
export const director = reactive({ askMove: false, askRestart: null as string | null, askStop: null as string | null, restarting: false, /** when this window asked for the restart (ms), 0 when none runs */ restartingSince: 0, refused: {} as Record<string, string> });
/** The question before a restart. One that does not run (stopped or asleep) starts in its conversation and loses nothing. */
export function restartAsk(name: string, runs: boolean, root: boolean): { title: string; body: string; button: string; /** it cuts work off */ danger: boolean } {
  if (root) return { title: "Restart the director fresh?", body: "It writes a handoff note. As soon as the note is complete, the session stops and a new one starts from it. This conversation ends. Other agents keep running.", button: "Restart fresh", danger: true };
  return runs
    ? { title: `Restart ${name}?`, body: "Its session stops and starts again with the same conversation, name, boss and team. What it is doing right now is cut off, including background commands. Messages sent meanwhile arrive afterwards.", button: "Restart", danger: true }
    : { title: `Start ${name}?`, body: "It does not run now. It starts in its own conversation, with the same name, boss and team. Messages sent meanwhile arrive afterwards.", button: "Start", danger: false };
}

/** The menu items of a running agent: reload its plugins at once, or restart it (RestartSheet.vue asks first). The
 *  director's restart starts an empty conversation; another agent's resumes its own. */
export const restartItems = (a: (Pick<AgentRow, "name" | "life"> & Partial<Pick<AgentRow, "asleepAt" | "presence" | "state">>) | undefined): MenuItem[] => (a && a.life === "gone" && a.presence?.state === "lost" && a.name !== directorName()
  ? [{ label: "Start…", icon: "rotate-ccw", sep: true, run: () => { director.askRestart = a.name; } }] // it died and is still wanted: the owner brings it back in its conversation
  : a?.life !== "live" ? [] : [
  { label: "Reload Plugins", icon: "refresh-cw", sep: true, run: () => void reloadPlugins(a.name) },
  { label: a.name === directorName() ? "Restart Fresh…" : `${startWord(runsNow(a))}…`, icon: "rotate-ccw", danger: a.name === directorName() || runsNow(a), run: () => { director.askRestart = a.name; } },
]);
/** The items of a chat header's ... menu. In a pane the first is "Open in Own Window" (it works for an agent that is
 *  not running too), then a hairline above the running agent's reload and restart, then Stop Agent… (hairline above)
 *  when canStop says so. Elsewhere the menu starts at reload. */
export function sessionMenuItems(a: Pick<AgentRow, "name" | "life" | "director"> | undefined, openWindow?: () => void): MenuItem[] {
  const rest = [...restartItems(a), ...(a && canStop(a) ? [{ label: "Stop Agent…", icon: "square", danger: true, sep: true, run: () => { director.askStop = a.name; } } satisfies MenuItem] : [])];
  if (!openWindow) return rest.map((i, k) => ({ ...i, sep: k > 0 && i.label === "Stop Agent…" }));
  return [{ label: "Open in Own Window", icon: "app-window", run: openWindow }, ...rest];
}
async function agentPost(path: string, done: string, body?: unknown) {
  try { await api(`v1/panel/${path}`, { method: "POST", body }); toast(done); }
  catch (e) { toast((e as Error).message || "That did not work"); }
}
export const reloadPlugins = (name: string) => agentPost(`agents/${encodeURIComponent(name)}/reload`, `Sent /reload-plugins to ${name}`);
/** What the director's restart reports: its state and, when it failed, why. */
interface RestartView { state: "idle" | "handoff" | "stopping" | "starting" | "done" | "failed"; detail?: string }
/** The director's restart runs for minutes in the background. Watch it and say how it ended, so a stall or failure is
 *  never silent. Gives up after `limit` polls. */
export async function watchDirectorRestart(poll = 2000, limit = 120): Promise<RestartView["state"] | "lost"> {
  director.restarting = true; director.restartingSince = Date.now(); // the window's banner stack says so until it ends
  try { return await watchRestart(poll, limit); } finally { director.restarting = false; director.restartingSince = 0; }
}
async function watchRestart(poll: number, limit: number): Promise<RestartView["state"] | "lost"> {
  let seen = false; // a run that was busy and now reads idle ended with its state forgotten (agentnet restarted): the banner must not wait for a "done" that never comes
  for (let i = 0; i < limit; i++) {
    await new Promise((r) => setTimeout(r, poll));
    let s: RestartView | undefined;
    try { s = (await api<{ restart?: RestartView }>("v1/panel/director")).restart; } catch { continue; } // agentnet may be away a moment
    if (s && s.state !== "idle") seen = true;
    if (s?.state === "idle" && seen) return "done";
    if (s?.state === "done") { toast("The director restarted fresh"); return "done"; }
    if (s?.state === "failed") { toast(`The director did not restart: ${s.detail ?? "no reason given"}`); return "failed"; }
  }
  toast("The director restart is taking longer than expected. Check its terminal.");
  return "lost";
}
/** Restart an agent; one that does not run starts (the same route). False: refused, and director.refused says why until it is read. */
export async function restartAgent(name: string): Promise<boolean> {
  director.askRestart = null;
  if (name !== directorName()) {
    const runs = runsNow(rowOf(directorState.agents, name));
    delete director.refused[name];
    try { await api(`v1/panel/agents/${encodeURIComponent(name)}/restart`, { method: "POST", body: { force: true } }); toast(`${name} is ${runs ? "restarting" : "starting"}`); return true; } // the sheet says that the turn is cut
    catch (e) { const why = (e as Error).message || "That did not work"; director.refused[name] = why; toast(why); return false; }
  }
  try { await api("v1/panel/director/restart", { method: "POST" }); toast("The director is restarting"); }
  catch (e) { toast((e as Error).message || "That did not work"); return false; }
  void watchDirectorRestart();
  return true;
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
    ...(can(a, "screen") ? <MenuItem[]>[
      { label: "Open Terminal Window", icon: "square-terminal", sep: true, disabled: isGone(a), run: () => void openTerminal(a.name) },
      { label: "Close Terminal Window", icon: "x", disabled: isGone(a), run: () => void closeTerminal(a.name) },
    ] : []),
    ...restartItems(a),
  ];
}
