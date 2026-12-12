// An agent's tabs in the agents' browsers (docs/api.md "Watch, take over, stop"): what the Browser tab of the details panel shows.
// The tabs of every awake browser are read, and the agent's own are kept. The panel stream's frame `tab` (topic `browsers`) says that a
// tab opened, landed, got a step, changed hands or closed: the list is read again. Pure parts are exported for the tests.
import { reactive } from "vue";
import type { BrowserView } from "../../../../src/net/browser/types";
import type { TabView } from "../../../../src/net/browser/watch";
import { onHello, registerFrame } from "../../frames";
import { watchTopic } from "../../net";
import { api } from "../../ui/api";
import type { AgentTab } from "./tabs";
export * from "./tabs";

export const seen = reactive({
  /** the open tabs of each browser, by browser name */
  tabs: {} as Record<string, TabView[]>,
  /** the agents stopped in each browser */
  stopped: {} as Record<string, string[]>,
  browsers: [] as BrowserView[], loaded: false, err: "",
});

let turn = 0, users = 0;
export async function loadTabs(): Promise<void> {
  const n = ++turn;
  try {
    const { browsers } = await api<{ browsers: BrowserView[] }>("v1/panel/browsers");
    const all = await Promise.all(browsers.map((b) => api<{ tabs: TabView[]; stopped: string[] }>(`v1/panel/browsers/${b.name}/tabs`).catch(() => ({ tabs: [], stopped: [] }))));
    if (n !== turn) return;
    const tabs: Record<string, TabView[]> = {}, stopped: Record<string, string[]> = {};
    browsers.forEach((b, i) => { tabs[b.name] = all[i]!.tabs; stopped[b.name] = all[i]!.stopped; });
    Object.assign(seen, { browsers, tabs, stopped, loaded: true, err: "" });
  } catch (e) { if (n === turn) seen.err = (e as Error).message; }
}
const changed = () => { if (users) void loadTabs(); };
registerFrame("tab", changed);
onHello(changed);

/** While a Browser tab is open. Returns the function that stops it. */
export function watchTabs(): () => void {
  if (!users++) { watchTopic("browsers", true); }
  void loadTabs();
  return () => { if (!--users) watchTopic("browsers", false); };
}

export const pictureUrl = (t: AgentTab) => `v1/panel/browsers/${t.browser}/tabs/${t.id}/picture`;
export const take = (t: AgentTab) => api<{ tab: TabView }>(`v1/panel/browsers/${t.browser}/tabs/${t.id}/take`, { method: "POST" });
export const handBack = (t: AgentTab) => api<{ tab: TabView }>(`v1/panel/browsers/${t.browser}/tabs/${t.id}/hand-back`, { method: "POST" });
export const stopAgent = (browser: string, agent: string) => api<{ stopped: string[] }>(`v1/panel/browsers/${browser}/agents/${encodeURIComponent(agent)}/stop`, { method: "POST" });
export const allowAgent = (browser: string, agent: string) => api<{ stopped: string[] }>(`v1/panel/browsers/${browser}/agents/${encodeURIComponent(agent)}/allow`, { method: "POST" });
export const inputUrl = (t: AgentTab) => `v1/panel/browsers/${t.browser}/tabs/${t.id}/input`;
