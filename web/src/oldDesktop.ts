// The desktop app's menus on these screens (the #/next screens have their own side in next/desktop.ts): a menu sends an
// event here, and the page reports what the menus show. Without a report the app keeps its page items off. A browser has
// no bridge: nothing runs. The agent panel belongs to the Agents page, so "Show Inspector" stays off.
import { computed, onBeforeUnmount, ref, watch, type Ref } from "vue";
import { bridge, checkUpdates, menuKey, stop, stoppable, type MenuEvent, type MenuState } from "./next/desktop";
import { rowOf } from "./next/chat/view";
import { shell } from "./next/shell/state";
import { servers, takeState } from "./next/shell/servers";
import { net } from "./net";
import { oldMenuEvent } from "./oldMenu";
import { toHash, type Page } from "./router";
import { writeRefused } from "./ui/api";

/** Call once in the root component's setup. */
export function useOldDesktop(page: { page(): Page; folded(): boolean; canFold(): boolean; toggleSide(): void; palette: Ref<boolean> }) {
  const app = bridge();
  if (!app) return;
  document.documentElement.classList.add("in-app"); // ui/tokens.css: headers move the window
  const lastChat = ref<string | null>(null);
  watch(() => shell.chat?.agent, (a) => { if (a) lastChat.value = a; }, { immediate: true });
  const agent = computed(() => {
    const name = lastChat.value;
    return stoppable(name, name ? rowOf(net.agents, name)?.life : undefined, writeRefused.value);
  });
  const state = computed<MenuState>(() => ({
    kind: "main", page: page.page(), sidebar: !page.folded(), canFold: page.canFold(), inspector: false, canInspect: false, agent: agent.value,
  }));
  watch(() => JSON.stringify(state.value), () => app.setMenuState(state.value), { immediate: true });
  const run = (e: MenuEvent) => oldMenuEvent(e, {
    go: (p) => { location.hash = toHash({ page: p, query: {} }); }, toggleSide: page.toggleSide,
    openPalette: () => { page.palette.value = true; }, agent: () => agent.value, stop, checkUpdates,
    addServer: () => { servers.adding = true; },
  });
  // ⌘, opens Settings: a browser keeps the key, the app's menu item has it
  const onKey = (e: KeyboardEvent) => {
    const event = menuKey(e);
    if (event?.type !== "settings") return;
    e.preventDefault(); e.stopImmediatePropagation();
    run(event);
  };
  addEventListener("keydown", onKey, true);
  const off = app.onMenu(run);
  const offServers = app.servers?.onChange(takeState); // the sidebar's server list and "Add server"
  void app.servers?.state().then(takeState, () => {});
  onBeforeUnmount(() => { off(); offServers?.(); removeEventListener("keydown", onKey, true); });
}
