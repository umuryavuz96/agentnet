<script setup lang="ts">
// The new screens' root (docs/desktop-next/A-foundation.md): theme, live data, routing, the shell frame and the chat
// window route. Parts B to G fill the slots; these screens are the default (landing.ts).
import { computed, onBeforeUnmount, onMounted, watch } from "vue";
import { themePref } from "../theme";
import { net } from "../net";
import { isFoldKey } from "../sidebar";
import { nextRoute, pageHash } from "./router";
import { shell } from "./shell/state";
import { isCompact, isFolded, inspectorFits, SIZE } from "./shell/layout";
import { figures, planName, refreshFigures, serviceUp, useShellData } from "./shell/figures";
// B: account header, in-page shortcuts, command palette, connection states
import { accountView, hostName, type Link } from "./shell/account";
import { shellKey } from "./shell/keys";
import CommandPalette from "./palette/CommandPalette.vue";
import Connection from "./states/Connection.vue";
import { useConnection } from "./states/useConnection";
import { go } from "./router";
import { withFold } from "./shell/fold";
import Shell from "./shell/Shell.vue";
import Sidebar from "./shell/Sidebar.vue";
import IconRail from "./shell/IconRail.vue";
import { PAGE_VIEWS } from "./pages/registry";
import ChatPane from "./chat/ChatPane.vue";
import { INSPECTOR_ROOM, inspectorBesideSplit, splitRoom } from "./split/split"; // D:
import { useSplit } from "./split/useSplit"; // D:
import Divider from "./split/Divider.vue"; // D:
import { openChatWindow, openMainChat } from "./chat/windows"; // D:
import Inspector from "./inspectors/Inspector.vue";
import { useDesktop } from "./desktop"; // G:
import AddServer from "./shell/AddServer.vue"; // B:
import { servers, shownServer } from "./shell/servers"; // B:
import StopKey from "./agents/StopKey.vue"; // E: ⌘. stops the agent in the inspector or the last chat
import RestartSheet from "./agents/RestartSheet.vue";

useShellData();
useDesktop(); // G: the desktop app's menus
const host = hostName(location.hostname);

// theme: the owner's choice, else the system (same store as the old app)
const mq = matchMedia("(prefers-color-scheme: light)");
const applyTheme = () => { document.documentElement.dataset.theme = themePref.value !== "system" ? themePref.value : mq.matches ? "light" : "dark"; };
applyTheme(); mq.addEventListener("change", applyTheme); watch(themePref, applyTheme);

const onResize = () => { shell.width = innerWidth; };
const onKey = (e: KeyboardEvent) => {
  if (isFoldKey(e) && !compact.value) { e.preventDefault(); toggle(); }
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); shell.palette = !shell.palette; }
  if (e.key === "Escape" && !e.defaultPrevented && shell.inspector) shell.inspector = null;
  onShellKey(e); // B:
};
onMounted(() => { addEventListener("resize", onResize); addEventListener("keydown", onKey); });
onBeforeUnmount(() => { removeEventListener("resize", onResize); removeEventListener("keydown", onKey); mq.removeEventListener("change", applyTheme); });

const compact = computed(() => isCompact(shell.width));
const folded = computed(() => isFolded(compact.value, shell.collapsed));
const toggle = () => withFold(() => { shell.collapsed = !shell.collapsed; });

const route = computed(() => nextRoute.value);
const page = computed(() => (route.value.kind === "page" ? route.value.page : null));
const view = computed(() => (page.value ? PAGE_VIEWS[page.value] : null));
const live = computed(() => Object.values(net.agents).filter((a) => a.life !== "gone" && a.life !== "failed").length);

// the content row's width decides the split and the inspector
const content = computed(() => shell.width - (folded.value ? 0 : SIZE.side + SIZE.windowInset) - SIZE.pageSides);
watch(page, (p, was) => { if (p !== was) { shell.inspector = null; if (p !== "agents") shell.chat = null; } });
// B: ⌘1-⌘9 and ⌘, (Electron), ⌥⌘I
const electron = navigator.userAgent.includes("Electron");
let lastInspected = shell.inspector;
watch(() => shell.inspector, (t) => { if (t) lastInspected = t; });
function onShellKey(e: KeyboardEvent) {
  const k = route.value.kind === "page" && !shell.palette ? shellKey(e, electron) : null;
  if (!k) return;
  e.preventDefault();
  if (k.kind === "page") go(k.page); else shell.inspector = shell.inspector ? null : lastInspected;
}
// B: the connection state, and what the sidebar says about this server
const { state: connection, retry } = useConnection();
const covered = computed(() => (page.value === "settings" ? null : connection.value)); // Settings needs no server: it stays open
const link = computed<Link>(() => (connection.value === null ? "up" : connection.value === "connecting" ? "connecting" : "down"));
// the desktop app names the server it shows; a browser has the address bar's
const name = computed(() => shownServer(servers.state)?.name ?? host);
const account = computed(() => accountView(name.value, planName.value, live.value, link.value));
const up = computed(() => (link.value === "up" ? serviceUp.value : link.value === "down" ? false : null));
watch(connection, (now, was) => { if (was && !now) refreshFigures(); });
// D: split and chat windows
const whole = computed(() => splitRoom(content.value, folded.value, compact.value));
// beside a split, an inspector takes its room from the page and the pane (AccountScreen.swift:33); else the page-width rule holds
const besideSplit = computed(() => !!shell.inspector && inspectorBesideSplit(content.value, whole.value));
const room = computed(() => whole.value - (besideSplit.value && page.value === "agents" && shell.chat?.beside ? INSPECTOR_ROOM : 0));
const { shown: split, width: chatWidth } = useSplit(() => ({ onAgents: page.value === "agents", room: room.value }));
const showInspector = computed(() => !!shell.inspector && (split.value.mode === "both" ? besideSplit.value : inspectorFits(content.value)));
// a chat window is named after its agent; a click on another agent's name there opens that agent's own window
watch(route, (r) => { document.title = r.kind === "chat" ? r.agent : "agentnet"; }, { immediate: true });
watch(() => shell.chat, (c) => { if (c && route.value.kind === "chat") { shell.chat = null; if (route.value.agent !== c.agent) openChatWindow(c.agent); } });
const closeWindow = () => window.close();
// "#/next/<page>?chat=<agent>" opens that chat in the main window, over the page (part E may set shell.chat itself)
watch(route, (r) => {
  if (r.kind !== "page" || !r.query.chat) return;
  openMainChat(r.query.chat);
  history.replaceState(history.state, "", pageHash(r.page));
}, { immediate: true });
// /D
// H: an old link "#/agents?agent=<name>" or "?team=<id>" opens that inspector, an agent's once its row is known
watch([route, () => Object.keys(net.agents).length], ([r]) => {
  if (r.kind !== "page" || r.page !== "agents" || !(r.query.agent || r.query.team)) return;
  const row = Object.values(net.agents).find((a) => a.name === r.query.agent);
  if (!r.query.team && !row) return;
  shell.inspector = r.query.team ? { kind: "team", id: r.query.team } : { kind: "agent", id: row!.id };
  history.replaceState(history.state, "", pageHash(r.page));
  nextRoute.value = { kind: "page", page: r.page, query: {} }; // used once: a closed inspector stays closed
}, { immediate: true });
// /H
</script>

<template>
  <div class="an-app">
    <!-- D -->
    <div v-if="route.kind === 'chat'" class="win"><ChatPane :key="route.agent" :agent="route.agent" place="window" @close="closeWindow" /></div>
    <Shell v-else :folded="folded" :compact="compact" :split="split.mode" :chat-width="chatWidth" :held="split.full === true" :inspector="showInspector">
    <!-- /D -->
      <template #side>
        <!-- B -->
        <Transition name="an-side"><Sidebar v-if="!folded" :page="page" :figures="figures" :up="up" :account="account" @collapse="toggle" @find="shell.palette = true" /></Transition>
        <IconRail :page="page" :figures="figures" :compact="compact" :shown="folded" :account="account" @expand="toggle" @find="shell.palette = true" />
      </template>
      <template #page>
        <Transition name="an-pg" mode="out-in"><component :is="view" :key="page ?? ''" :inert="covered ? true : undefined" /></Transition>
        <!-- B -->
        <Connection :state="covered" :host="name" @retry="retry" @settings="go('settings')" />
      </template>
      <!-- D: one chat for both places, beside the page and over it, so a resize between them keeps it -->
      <template #divider><Divider :width="chatWidth" :room="room" /></template>
      <template #chat><ChatPane :agent="split.agent" :place="split.mode === 'both' ? 'pane' : 'main'" :full="split.full" @close="shell.chat = null" /></template>
      <!-- /D -->
      <template #inspector><Inspector v-if="shell.inspector" :key="shell.inspector.id" :target="shell.inspector" @close="shell.inspector = null" /></template>
    </Shell>
    <!-- B -->
    <CommandPalette v-if="route.kind !== 'chat'" />
    <AddServer v-if="route.kind !== 'chat'" />
    <!-- E --><StopKey :window-agent="route.kind === 'chat' ? route.agent : null" /><!-- /E -->
    <RestartSheet />
  </div>
</template>

<style scoped>
.an-app{position:fixed;inset:0}
/* D: a chat window's own air (ChatScreen.swift): the composer 16 from the sides and 12 from the foot, the head 10 */
.win{position:fixed;inset:0;display:flex;flex-direction:column;padding:0 4px 10px}
.win :deep(.chat.window .hd){padding:0 6px}
.an-pg-enter-active,.an-pg-leave-active{transition:opacity var(--an-dur-page) var(--an-ease-page)}
.an-pg-enter-from,.an-pg-leave-to{opacity:0}
</style>
