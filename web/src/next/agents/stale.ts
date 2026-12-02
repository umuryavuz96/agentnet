// Sessions that run an older agentnet plugin than the server ships (src/net/pluginStale.ts): the banner's state and
// its one button. The rows carry `pluginStale`; Reload all types /reload-plugins into every session agentnet runs.
import { computed, reactive } from "vue";
import { net, type AgentRow } from "../../net";
import { api, toast } from "../../ui/api";

export interface StaleSession { name: string; how: "reload" | "terminal"; state: "old" | "sent" | "refused"; detail?: string }
/** A terminal session the owner started himself (the row's origin, src/net/paneOf.ts): agentnet has no pane there, so the owner types the command. */
export const isTerminalRow = (a: Pick<AgentRow, "origin">): boolean => a.origin === "terminal";
export const reloading = reactive({ busy: false, results: {} as Record<string, { ok: boolean; detail?: string }> });

/** The live sessions on an old plugin, by name, each with what can be done about it. */
export function staleSessions(agents: Record<string, AgentRow>, results = reloading.results): StaleSession[] {
  return Object.values(agents).filter((a) => a.life === "live" && a.pluginStale).map((a): StaleSession => {
    const r = results[a.name], how = isTerminalRow(a) ? "terminal" : "reload";
    return { name: a.name, how, state: how === "terminal" || !r ? "old" : r.ok ? "sent" : "refused", ...(r && !r.ok ? { detail: r.detail } : {}) };
  }).sort((a, b) => a.name.localeCompare(b.name));
}
export const stale = computed(() => staleSessions(net.agents));
/** The words of one row in the list. */
export const rowText = (s: StaleSession): string =>
  s.how === "terminal" ? "type /reload-plugins in that terminal" : s.state === "sent" ? "reload sent, waiting for it" : s.state === "refused" ? (s.detail ?? "could not reload") : "old plugin";
export const headline = (n: number): string => `${n} ${n === 1 ? "session uses" : "sessions use"} the old agentnet plugin`;
/** How many of them Reload all can reach. */
export const reachable = (list: StaleSession[]): number => list.filter((s) => s.how === "reload").length;

type Answer = { reloaded: { name: string; ok: boolean; detail?: string }[]; terminal: string[] };
export async function reloadAll(): Promise<void> {
  if (reloading.busy) return;
  reloading.busy = true;
  try {
    const r = await api<Answer>("v1/panel/plugin-stale/reload", { method: "POST" });
    for (const x of r.reloaded) reloading.results[x.name] = { ok: x.ok, detail: x.detail };
    const bad = r.reloaded.filter((x) => !x.ok).length, ok = r.reloaded.length - bad;
    toast(`Sent /reload-plugins to ${ok} ${ok === 1 ? "session" : "sessions"}${bad ? `, ${bad} could not be reached` : ""}${r.terminal.length ? `; ${r.terminal.length} terminal: type it there` : ""}`);
  } catch (e) { toast((e as Error).message || "That did not work"); }
  finally { reloading.busy = false; }
}
