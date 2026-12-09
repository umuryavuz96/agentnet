// Sessions that run an older agentnet plugin than the server ships (src/net/pluginStale.ts): the banner's state and
// its one button. The rows carry `pluginStale` and `pluginMove`: Reload all types /reload-plugins; on an app install the
// button is Restart all, and each session keeps its conversation.
import { computed, reactive } from "vue";
import { net, type AgentRow } from "../../net";
import { api, toast } from "../../ui/api";

export interface StaleSession { name: string; how: NonNullable<AgentRow["pluginMove"]>; state: "old" | "sent" | "refused"; detail?: string }
/** A terminal session the owner started himself (the row's origin, src/net/paneOf.ts): agentnet has no pane there, so the owner types the command. */
export const isTerminalRow = (a: Pick<AgentRow, "origin">): boolean => a.origin === "terminal";
const reaches = (how: StaleSession["how"]): boolean => how === "reload" || how === "restart";
export const reloading = reactive({ busy: false, results: {} as Record<string, { ok: boolean; detail?: string }> });

/** The live sessions on an old plugin, by name, each with what can be done about it. */
export function staleSessions(agents: Record<string, AgentRow>, results = reloading.results): StaleSession[] {
  return Object.values(agents).filter((a) => a.life === "live" && a.pluginStale).map((a): StaleSession => {
    const r = results[a.name], how = isTerminalRow(a) ? "terminal" : a.pluginMove ?? "reload";
    return { name: a.name, how, state: !reaches(how) || !r ? "old" : r.ok ? "sent" : "refused", ...(r && !r.ok ? { detail: r.detail } : {}) };
  }).sort((a, b) => a.name.localeCompare(b.name));
}
export const stale = computed(() => staleSessions(net.agents));
/** The words of one row in the list. */
export const rowText = (s: StaleSession): string =>
  s.how === "terminal" ? "type /reload-plugins in that terminal" : s.how === "director" ? "restart the director from its card" : s.state === "sent" ? (s.how === "restart" ? "restarting, waiting for it" : "reload sent, waiting for it") : s.state === "refused" ? (s.detail ?? `could not ${s.how}`) : "old plugin";
export const headline = (n: number): string => `${n} ${n === 1 ? "session uses" : "sessions use"} the old agentnet plugin`;
/** How many of them the button can reach. */
export const reachable = (list: StaleSession[]): number => list.filter((s) => reaches(s.how)).length;
const restarts = (list: StaleSession[]): boolean => list.some((s) => s.how === "restart");
/** The button, and what the owner must know before the press. */
export const actionWords = (list: StaleSession[]): { label: string; busy: string; text?: string } =>
  restarts(list) ? { label: "Restart all", busy: "Restarting", text: "Restart keeps each conversation. A running turn stops, then continues." } : { label: "Reload all", busy: "Reloading" };

type Answer = { reloaded: { name: string; ok: boolean; detail?: string }[]; terminal: string[] };
export async function reloadAll(): Promise<void> {
  if (reloading.busy) return;
  reloading.busy = true;
  const restart = restarts(stale.value);
  try {
    const r = await api<Answer>("v1/panel/plugin-stale/reload", { method: "POST" });
    for (const x of r.reloaded) reloading.results[x.name] = { ok: x.ok, detail: x.detail };
    const bad = r.reloaded.filter((x) => !x.ok).length, ok = r.reloaded.length - bad;
    toast(`${restart ? "Restarting" : "Sent /reload-plugins to"} ${ok} ${ok === 1 ? "session" : "sessions"}${bad ? `, ${bad} could not be reached` : ""}${r.terminal.length ? `; ${r.terminal.length} terminal: type it there` : ""}`);
  } catch (e) { toast((e as Error).message || "That did not work"); }
  finally { reloading.busy = false; }
}
