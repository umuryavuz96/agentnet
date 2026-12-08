// The page side of the desktop app (docs/desktop-next/G-mac-integration.md; agentnet-mac Sources/App/App.swift:256-308):
// the app's menus send events here, and the page reports what the menus show. A browser has no bridge: nothing runs.
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { PAGES, type Page } from "../router";
import { net, type AgentRow } from "../net";
import { api, toast, writeRefused } from "../ui/api";
import type { Status } from "../ui/update";
import { go, nextRoute } from "./router";
import { shell, type InspectorTarget } from "./shell/state";
import { isCompact, isFolded } from "./shell/layout";
import { withFold } from "./shell/fold";
import { rowOf } from "./chat/view";
import { servers, takeState, type ServersBridge } from "./shell/servers";

export type ServiceState = "running" | "stopped" | "starting" | "stopping" | "crashed" | "external";
export interface ServiceStatus {
  state: ServiceState; owned: boolean; pid: number | null; version: string | null; note: string | null;
  address: string; home: string; logPath: string; appVersion: string;
}
export type MenuEvent = { type: "page"; page: Page } | { type: "settings" | "sidebar" | "inspector" | "quick-open" | "check-updates" | "stop-agent" | "add-server" };
export type MenuState =
  | { kind: "main"; page: Page; sidebar: boolean; canFold: boolean; inspector: boolean; canInspect: boolean; agent: string | null }
  | { kind: "chat"; agent: string | null };
/** The app's own update, as desktop/src/updater.js reports it. */
export interface AppUpdateState {
  phase: "off" | "idle" | "checking" | "downloading" | "current" | "ready" | "failed";
  /** this app's version; `version` is the new one */
  running: string; version?: string; percent?: number; why?: string; checkedAt?: number; installFailed?: string;
}
/** `window.agentnetDesktop.update`; a page that is not the main window's gets null. */
export interface UpdateBridge {
  state(): Promise<AppUpdateState | null>;
  check(): Promise<AppUpdateState | null>;
  restart(): Promise<unknown>;
  onChange(cb: (s: AppUpdateState) => void): () => void;
}
/** The app's notifications, as desktop/src/notify.js reports them; a page that is not the main window's gets null. */
export interface NotifyBridge {
  state(): Promise<import("./pages/settings/notify").NotifyState | null>;
  test(): Promise<(import("./pages/settings/notify").TestResult & { state?: import("./pages/settings/notify").NotifyState }) | null>;
  /** an older app has none */
  set?(kind: string, on: boolean): Promise<import("./pages/settings/notify").NotifyState | null>;
}
/** `window.agentnetDesktop`, as desktop/src/preload.js makes it. */
export interface Bridge {
  onMenu(cb: (e: MenuEvent) => void): () => void;
  setMenuState(state: MenuState): void;
  service: Record<"status" | "start" | "stop" | "restart" | "openLog", () => Promise<ServiceStatus>>;
  /** this Mac's server and the saved remote ones; an older app has none */
  servers?: ServersBridge;
  /** an older app has none */
  update?: UpdateBridge;
  /** an older app has none */
  notify?: NotifyBridge;
  platform: string;
}

export const bridge = (): Bridge | undefined => (globalThis as { agentnetDesktop?: Bridge }).agentnetDesktop;
export const isDesktop = () => !!bridge();

/** What a menu event touches. */
export interface MenuTarget {
  shell: { collapsed: boolean; inspector: InspectorTarget | null; palette: boolean; width: number };
  go(page: Page, query?: Record<string, string>): void;
  withFold(change: () => void): unknown;
  lastInspected(): InspectorTarget | null;
  /** whom Stop Agent stops in this window */
  agent(): string | null;
  stop(agent: string): void;
  checkUpdates(): void;
  addServer(): void;
}

export function onMenuEvent(e: MenuEvent, t: MenuTarget) {
  switch (e.type) {
    case "page": if (PAGES.includes(e.page)) t.go(e.page); break;
    // Settings… and ⌘, open the This Mac scope (App.swift openSettings)
    case "settings": t.go("settings", { scope: "mac" }); break;
    // a compact window keeps the icon rail (shell/layout.ts), as ⌃⌘S does in the page
    case "sidebar": if (!isCompact(t.shell.width)) t.withFold(() => { t.shell.collapsed = !t.shell.collapsed; }); break;
    case "inspector": t.shell.inspector = t.shell.inspector ? null : t.lastInspected(); break;
    case "quick-open": t.shell.palette = true; break;
    case "check-updates": t.go("settings", { scope: "server" }); t.checkUpdates(); break;
    case "stop-agent": { const agent = t.agent(); if (agent) t.stop(agent); break; }
    case "add-server": t.addServer(); break;
  }
}

/** ⌘, and ⌥⌘I in a main window. The page's own handler (shell/keys.ts) opens Settings without a scope and knows only
 *  the last inspector; the app does what its menu item does. A key the page takes never reaches the menu, so this
 *  listens before it. */
export function menuKey(e: Pick<KeyboardEvent, "metaKey" | "ctrlKey" | "altKey" | "shiftKey" | "code">): MenuEvent | null {
  if (!e.metaKey || e.ctrlKey || e.shiftKey) return null;
  if (e.altKey) return e.code === "KeyI" ? { type: "inspector" } : null;
  return e.code === "Comma" ? { type: "settings" } : null;
}

/** What Show Inspector opens: the last one, else the open chat's agent, else root (AccountScreen.swift toggleInspector). */
export function inspectorTarget(last: InspectorTarget | null, chat: string | null, agents: Record<string, AgentRow>): InspectorTarget | null {
  if (last) return last;
  const row = rowOf(agents, chat ?? "root");
  return row ? { kind: "agent", id: row.id } : null;
}

/** The agent Stop Agent may stop: one that is still on the network, from a browser the server lets write. */
export function stoppable(agent: string | null, life: string | undefined, readOnly: boolean): string | null {
  return agent && !readOnly && life && life !== "gone" && life !== "failed" ? agent : null;
}

export async function stop(agent: string) {
  try { await api(`v1/panel/agents/${encodeURIComponent(agent)}/stop`, { method: "POST" }); toast(`Interrupted ${agent}`); }
  catch (e) { toast((e as Error).message || `Could not stop ${agent}`); }
}

export async function checkUpdates() {
  try {
    const s = await api<Status>("v1/panel/update/check", { method: "POST", body: {} });
    toast(s.available ? `Update available: ${s.latest}` : "agentnet is up to date.");
  } catch (e) { toast((e as Error).message || "Could not check for updates"); }
}

/** Call once in the root component's setup. */
export function useDesktop() {
  const app = bridge();
  if (!app) return;
  const lastInspected = ref<InspectorTarget | null>(shell.inspector);
  watch(() => shell.inspector, (t) => { if (t) lastInspected.value = t; });
  // the chat last shown in the main window (Mac: `chats.open ?? chatAgent`)
  const lastChat = ref<string | null>(null);
  watch(() => shell.chat?.agent, (a) => { if (a) lastChat.value = a; }, { immediate: true });
  const agent = computed(() => {
    const r = nextRoute.value, name = r.kind === "chat" ? r.agent : lastChat.value;
    return stoppable(name, name ? rowOf(net.agents, name)?.life : undefined, writeRefused.value);
  });
  const inspectable = computed(() => inspectorTarget(lastInspected.value, lastChat.value, net.agents));
  const state = computed<MenuState>(() => {
    const r = nextRoute.value;
    if (r.kind === "chat") return { kind: "chat", agent: agent.value };
    const compact = isCompact(shell.width);
    return {
      kind: "main", page: r.page, sidebar: !isFolded(compact, shell.collapsed), canFold: !compact,
      inspector: !!shell.inspector, canInspect: !!(shell.inspector || inspectable.value), agent: agent.value,
    };
  });
  watch(() => JSON.stringify(state.value), () => app.setMenuState(state.value), { immediate: true });
  const run = (e: MenuEvent) => onMenuEvent(e, {
    shell, go, withFold, lastInspected: () => inspectable.value, agent: () => agent.value, stop, checkUpdates,
    addServer: () => { servers.adding = true; },
  });
  const onKey = (e: KeyboardEvent) => {
    const event = menuKey(e);
    if (!event || nextRoute.value.kind !== "page" || shell.palette) return; // a chat window leaves it to the menu
    e.preventDefault(); e.stopImmediatePropagation();
    run(event);
  };
  addEventListener("keydown", onKey, true);
  const off = app.onMenu(run);
  const offServers = app.servers?.onChange(takeState);
  void app.servers?.state().then(takeState, () => {});
  onBeforeUnmount(() => { off(); offServers?.(); removeEventListener("keydown", onKey, true); });
}
