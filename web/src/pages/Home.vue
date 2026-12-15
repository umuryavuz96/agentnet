<script setup lang="ts">
// Home: reads only /api/v1/agentnet/stream (hello + merge patches + gone + msg + ping). Two views: the Tree (projects,
// goals, agents; compact or detailed, components/HomeTree.vue) and the Map. A row or a card opens the agent's chat beside
// the page; its small Details button opens the side panel.
import { computed, nextTick, onUnmounted, ref, watch } from "vue";
import Icon from "../ui/Icon.vue";
import HomeTree from "../components/HomeTree.vue";
import { GROUPINGS, groupingOf, viewOf, type View } from "../homeTree";
import AgentnetFiberMap from "../components/AgentnetFiberMap.vue";
import MapState from "../components/MapState.vue";
import AgentnetPanel from "../components/AgentnetPanel.vue";
import ChatDock from "../components/ChatDock.vue";
import { shell } from "../next/shell/state";
import AgentnetTeamPanel from "../components/AgentnetTeamPanel.vue";
import { works } from "../works/store";
import AgentnetTeamForm from "../components/AgentnetTeamForm.vue";
import MapCreate from "../components/MapCreate.vue";
import MapSettings from "../components/MapSettings.vue";
import AnButton from "../next/ui/AnButton.vue";
import BasePage from "../next/pagekit/BasePage.vue";
import SetupModal from "../next/setup/SetupModal.vue";
import RepoSheet from "../next/setup/RepoSheet.vue";
import { openSetup } from "../next/setup/useSetup";
import CheckSheet from "../components/CheckSheet.vue";
import TriageTip from "../components/TriageTip.vue";
import RestartSheet from "../next/agents/RestartSheet.vue";
import StopSheet from "../next/agents/StopSheet.vue";
import HookAddSheet from "./HookAddSheet.vue";
import "../ui/system.css";
import { openTabs } from "../next/chat/openTabs";
import { net, useAgentnet, useAgentHooks, useTeams, staleSince, pendingChecks, checkUi, windows, windowCall } from "../net";
import { directorName, rootOpenAction } from "../director";
import { isGone, liveCount as countLive } from "../next/agents/agent";
import { ringedId } from "../mapSelect";
import { api, toast } from "../ui/api";
import { useDirectorLaunch } from "../ui/directorLaunch";
import { route, toHash } from "../router";
import { vModal } from "../ui/modal";

const SPAWN_CMD = 'bin/agentnet spawn hello-1 --job "say hello" --goal "hello task done and reported" --boot-prompt "Add one task, mark it done, report to your boss."';
const copied = ref(false);
async function copyCmd() { try { await navigator.clipboard.writeText(SPAWN_CMD); copied.value = true; setTimeout(() => (copied.value = false), 1500); } catch { toast("Copy failed"); } }

const stop = useAgentnet(), stopTeams = useTeams();
// Tree or Map (owner: "a tree view like in orca ... User can still switch to map view"). The Tree is the first view for
// everybody after the update (the old "anv-mode" and "anv-dim" keys are not read), then the choice is remembered per
// browser. The hash carries it too (#/home?view=map); an old link's view=2d or view=3d opens the map, view=cards the tree.
const VIEW = "anv-view", SIZE = "anv-tree-size", GROUP = "anv-tree-group";
const mode = ref<View>(viewOf(route.value.query.view) ?? (() => { try { return localStorage.getItem(VIEW) === "map" ? "map" : "tree"; } catch { return "tree"; } })());
try { localStorage.removeItem("anv-mode"); localStorage.removeItem("anv-dim"); } catch { /* storage blocked */ }
const modeIs = (m: View) => mode.value === m; // the toolbar of each view shows both view buttons
function setMode(m: View) {
  mode.value = m;
  try { localStorage.setItem(VIEW, m); } catch { /* not remembered */ }
  const r = { page: route.value.page, query: { ...route.value.query, view: m } };
  history.replaceState(history.state, "", toHash(r)); route.value = r;
}
watch(() => route.value.query.view, (v) => { const m = viewOf(v); if (m) mode.value = m; });
// the map mounts anew each time it is shown; until it has drawn, its loading state stays over it (MapState waiting)
const mapDrawn = ref(false);
watch(mode, (m) => { if (m !== "map") mapDrawn.value = false; });
// the tree's size: one line per agent, or every row grown to what the map's card shows
const detailed = ref((() => { try { return localStorage.getItem(SIZE) === "detailed"; } catch { return false; } })());
watch(detailed, (d) => { try { localStorage.setItem(SIZE, d ? "detailed" : "compact"); } catch { /* not remembered */ } });
// the tree's grouping: None (the org chart) or a value of the row (homeTree.ts GROUPINGS); remembered too
const grouping = ref(groupingOf((() => { try { return localStorage.getItem(GROUP); } catch { return null; } })()).id);
watch(grouping, (g) => { try { localStorage.setItem(GROUP, g); } catch { /* not remembered */ } });

const rootRow = computed(() => Object.values(net.agents).find((a) => a.name === directorName()) ?? null);
const count = computed(() => Object.keys(net.agents).length);
const liveCount = computed(() => countLive(net.agents)); // the chip says live: a closed or failed row is on the board but does not run

// ---- side panel: kept open while its agent is in the map (also across a reconnect hello), closed otherwise ----
const sel = ref<string | null>(null);
// the panel draws the split's held id (ChatDock.vue), which lags `sel` while a slide takes its old picture
const rowFor = (id: string | null) => (id === directorName() ? rootRow.value : id ? net.agents[id] ?? null : null);
const dock = ref<InstanceType<typeof ChatDock> | null>(null);
/** A panel that is not an agent's: a team ("team:<id>"). */
const notAgent = (id: string) => id.startsWith("team:");
watch(() => sel.value && sel.value !== directorName() && !notAgent(sel.value) && !net.agents[sel.value], (missing) => {
  if (!missing || !sel.value) return;
  const name = sel.value.slice(0, sel.value.lastIndexOf("#")); // the same agent started again: the panel stays with it
  sel.value = Object.values(net.agents).find((a) => a.name === name && !isGone(a))?.id ?? null;
});
// Deep links: #/home?agent=<name> opens that agent's panel (waits for the stream's hello if needed); ?team=<id> opens the team panel.
let applied = ""; // each link applies once, so closing the panel is not undone by the next stream update
function deepLink() {
  const q = route.value.query, key = q.team ? "t:" + q.team : q.agent ? "a:" + q.agent : "";
  if (!key || key === applied) return;
  if (q.team) { sel.value = "team:" + q.team; applied = key; return; }
  const name = q.agent, row = name === directorName() ? rootRow.value : Object.values(net.agents).find((a) => a.name === name);
  if (!row) return;
  sel.value = name === directorName() ? directorName() : row.id; applied = key;
}
deepLink();
watch(count, deepLink);
watch(() => route.value, () => { applied = ""; deepLink(); });
const repoSheet = ref(false), triageSheet = ref(false), tipN = ref(0), tipInset = ref(0);
// A first run gets the checklist over the map (next/setup). The old guided sheet (adopt, import) is off: the director always runs in its own folder.
const rootLive = computed(() => rootRow.value?.life === "live");
/** No director yet: the checklist. */
async function setUp() { if (!(await openSetup())) toast("Could not open the setup. Is agentnet running on this machine?"); }
const triageAdded = (_r: unknown, name: string) => { toast(`${name} added`); tipN.value++; };
/** The tab the agent panel opens on when it is opened from a team's Plans tab; any other way in starts on Now. */
const startTab = ref<"trail" | undefined>();
watch(sel, (_n, was) => { if (!was?.startsWith("team:")) startTab.value = undefined; });
// ---- the chat (owner 8362): a row or card opens the agent's chat; its small Details button opens the side panel ----
// The chat lives in the hash (#/home?chat=<name>&mode=panel|full), so a reload keeps it and Back closes it. It opens
// beside the page, and more chats add up as tabs (owner 9725); "mode=full" puts it over the page (components/ChatDock.vue).
const chatName = computed(() => route.value.query.chat || null);
const chatFull = computed(() => route.value.query.mode === "full");
/** The agent whose chat is on screen beside the map (its open tab): the map rings its card like a selection. */
const chatSel = computed(() => {
  const n = chatName.value ? openTabs.value.open ?? chatName.value : null;
  if (!n) return null;
  if (n === directorName()) return directorName();
  return Object.keys(net.agents).find((k) => net.agents[k]?.name === n && net.agents[k]?.life !== "gone") ?? null;
});
/** The row or card ringed in either view: the open panel's agent, else the agent whose chat is open. */
const ringed = computed(() => ringedId(sel.value, chatSel.value, () => false));
let chatPushed = false, chatReturn: HTMLElement | null = null;
watch(chatName, (n) => { if (!n) { chatPushed = false; const t = chatReturn; chatReturn = null; if (t?.isConnected) nextTick(() => t.focus({ preventScroll: true })); } });
function showChat(name: string) {
  const query: Record<string, string> = { ...route.value.query, chat: name, mode: chatName.value && chatFull.value ? "full" : "panel" }; delete query.agent; delete query.team;
  const r = { page: route.value.page, query };
  if (chatName.value) history.replaceState(null, "", toHash(r)); else { history.pushState(null, "", toHash(r)); chatPushed = true; }
  route.value = r;
}
function openChat(id: string) {
  if (id.startsWith("team:") || (id === directorName() && !rootRow.value)) return pick(id); // a team opens its panel; no director yet opens the set-up
  const name = id === directorName() ? directorName() : net.agents[id]?.name; if (!name) return;
  // the open panel stays right of the chat and moves to its agent, as on a chat tab switch; a window too narrow for
  // both gives the chat the panel's place
  if (!dock.value?.holdsBoth) sel.value = null; else if (sel.value && !notAgent(sel.value)) sel.value = id;
  chatReturn = document.activeElement as HTMLElement | null;
  showChat(name);
}
function closeChat() {
  if (!chatName.value) return;
  // a Sidekick entry above the chat's own (works/panel.ts marks it `sk`) would take the Back: then rewrite instead
  if (chatPushed && !(history.state && "sk" in history.state)) { chatPushed = false; history.back(); return; } // hashchange brings the route back
  const query = { ...route.value.query }; delete query.chat; delete query.mode;
  const r = { page: route.value.page, query }; history.replaceState(null, "", toHash(r)); route.value = r;
}
/** The chat's full button or keys: "mode=full" covers the page, and a reload keeps it. */
function setChatFull(full: boolean) {
  const r = { page: route.value.page, query: { ...route.value.query, mode: full ? "full" : "panel" } };
  history.replaceState(history.state, "", toHash(r)); route.value = r;
}
/** The row id of the agent in the side panel, as the chat's Details button knows it. */
const inspected = computed(() => (sel.value === directorName() ? rootRow.value?.id ?? null : sel.value && !notAgent(sel.value) ? sel.value : null));
// a Status line of the Sidekick opens the chat it cites
watch(() => works.cite?.n, () => { const c = works.cite; if (c && (openTabs.value.open ?? chatName.value) !== c.agent) showChat(c.agent); });
/** The chat's Details button: the side panel right of the chat; in a window too narrow for both, a chat that covers
 *  the page makes way for it. */
function chatDetails(id: string | null, covering: boolean) {
  if (!id) { sel.value = null; return; }
  if (covering) closeChat();
  sel.value = net.agents[id]?.name === directorName() ? directorName() : id;
}
/** The row's or card's Details button: the side panel (Now, Trail, Usage), never the chat. */
const details = (id: string) => { sel.value = id; };
const pick = (id: string) => { if (id === directorName() && !rootRow.value) { if (!hadRoot.value) void setUp(); return; } /* a stopped director: its card offers Resume and Start fresh; a click on the card starts nothing */ sel.value = sel.value === id ? null : id; };
// Hook stream only while something draws hooks (the map lane, or the open panel's Hooks section): Chrome allows
// 6 HTTP/1.1 connections per host, and this page already holds the main SSE plus the shared agentnet stream.
let stopHooks: (() => void) | null = null;
watch(() => mode.value === "map" || !!sel.value, (need) => {
  if (need && !stopHooks) stopHooks = useAgentHooks();
  else if (!need && stopHooks) { stopHooks(); stopHooks = null; }
}, { immediate: true });
onUnmounted(() => { stop(); stopTeams(); stopHooks?.(); });
// Phone: the panel becomes a bottom sheet on <body> (the page transition transforms this view, which would trap a fixed sheet).
const mq = matchMedia("(max-width:760px)");
const phone = ref(mq.matches);
/** On the map the controls row and the triage tip float over it, so neither takes room from the map's box. */
const overMap = computed(() => mode.value === "map" && !phone.value);
const onMq = () => { phone.value = mq.matches; };
mq.addEventListener("change", onMq);
onUnmounted(() => mq.removeEventListener("change", onMq));

// The panel is the split's right pane: the map or the tree make room for it. Where it does not fit it floats over them
// (a narrow window) or rises as a sheet (a phone). Focus moves into it on open and back to the node or card
// that opened it on close; Esc, the X, the scrim (phone) or a tap outside (desktop) closes it.
const panel = ref<{ el: HTMLElement | null } | null>(null);
let returnTo: HTMLElement | null = null, wantFocus = false;
// a docked panel appears only once the slide has its old picture, so focus waits for the element itself
watch(() => panel.value?.el, (el) => { if (el && wantFocus) { wantFocus = false; el.focus({ preventScroll: true }); } }, { flush: "post" });
watch(sel, (id, prev) => {
  if (id && !prev) { returnTo = document.activeElement as HTMLElement | null; wantFocus = true; }
  if (!id && prev) { const t = returnTo; returnTo = null; if (t?.isConnected) t.focus({ preventScroll: true }); }
  document.documentElement.style.overflow = id && phone.value ? "hidden" : "";
});
// Esc, one layer a press: an open menu or popover takes it first (they stop it); a field being edited inside a panel drops
// its edit; then the panel. The Sidekick pane takes its own Esc (components/works/SidekickPane.vue).
const onKey = (e: KeyboardEvent) => {
  if (e.key !== "Escape" || !sel.value || e.defaultPrevented || (e.target as Element | null)?.closest?.("[data-sidekick]")) return;
  const t = e.target as HTMLElement | null;
  if (t?.closest?.(".side-panel") && t.matches("input, textarea, [contenteditable='true']")) { e.preventDefault(); t.blur(); return; }
  e.preventDefault(); sel.value = null;
};
// Desktop outside tap: a real tap (not a map pan) outside the panel that is not on another node or card closes it.
let down: { x: number; y: number } | null = null;
const onPDown = (e: PointerEvent) => { down = { x: e.clientX, y: e.clientY }; };
const onPUp = (e: PointerEvent) => {
  const d = down; down = null;
  if (!sel.value || phone.value || !d || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 5) return;
  const t = e.target as Element | null;
  if (!t?.isConnected || panel.value?.el?.contains(t) || t.closest(".nd, .anc, .ti, .toast, .tt, .cd-pane, .cd-insp, .fv, [role='dialog'], [data-sidekick], [data-sidekick-button], [data-sidekick-refer], .ta-asks")) return;
  sel.value = null;
};
addEventListener("keydown", onKey); addEventListener("pointerdown", onPDown, true); addEventListener("pointerup", onPUp, true);
onUnmounted(() => { removeEventListener("keydown", onKey); removeEventListener("pointerdown", onPDown, true); removeEventListener("pointerup", onPUp, true); document.documentElement.style.overflow = ""; });
/** Map pixels the open panel covers on the right, so the map can slide the picked node out from under it. */
const floating = computed(() => !!sel.value && !phone.value && !dock.value?.docks);
const cover = computed(() => (!floating.value || (chatName.value && shell.width < 1700) ? 0 : 452)); // a floating panel's width plus its gap, same as the tree's push; beside a chat on a smaller window there is no room to push into
const time = (t: number) => new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

// ---- Terminal windows (M8) ----
async function win(path: string, what: string) {
  const r = await windowCall(path);
  const act = path.startsWith("/agents/root/") ? rootOpenAction(r.code) : "none";
  if (act === "offer") { rootStopped.value = true; toast("The director is not running. Resume it or start fresh."); return; } // never resumed silently: the card offers both
  if (act === "move" || r.code === "NOT_IN_TMUX") { moveAsk.value = true; return; } // runs outside tmux and no terminal app found: offer to move it into an agentnet window
  toast(r.ok ? what : r.detail ?? "Failed");
}
watch(() => rootRow.value?.life, (l) => { if (l === "live") rootStopped.value = false; }); // a director that comes back (started in a terminal) is not stopped
const moveAsk = ref(false), moving = ref(false), hadRoot = ref(false), rootStopped = ref(false), lastRun = ref<{ session: string | null; dir: string | null; at: number } | null>(null);
// A director that ran before and is gone shows "Not running" + Start director; a first run shows the setup card.
const loadHad = async () => { try { const d = await api<{ hadRoot?: boolean; last?: typeof lastRun.value }>("v1/panel/director"); hadRoot.value = d.hadRoot === true; lastRun.value = d.last ?? null; } catch { /* keep */ } };
watch(() => !!rootRow.value, () => void loadHad(), { immediate: true });
/** Not running card: start the director where it last ran (tmux session agentnet-root), then open its window.
 *  resume = continue the last conversation (Resume director); false = a new conversation in the same folder (Start fresh). */
const launch = useDirectorLaunch();
async function startRoot(resume = true) {
  if (launch.busy.value) return; // a second click is also refused by the server (409 starting)
  try {
    const r = await api<{ resumed?: boolean }>("v1/panel/director/start", { method: "POST", body: { restart: true, resume } });
    rootStopped.value = false; launch.track(); // Resume and Start fresh turn off, "Starting… N s" shows, until it connects
    toast(!resume ? "Started a new conversation" : r.resumed ? "Resumed the last conversation" : "Started a new conversation (the old one was not found)"); await win("/agents/root/open", "Opening the director in Terminal on the server Mac");
  } catch (e) { toast((e as Error).message || "Could not start the director"); void openSetup(); } // no tmux, claude or login: the setup window explains
}
async function moveRoot() {
  moving.value = true;
  try { await api("v1/panel/director/move", { method: "POST" }); moveAsk.value = false; toast("Director moved into an agentnet window"); await win("/agents/root/open", "Opening the director in Terminal on the server Mac"); }
  catch (e) { toast((e as Error).message || "Could not move the director"); }
  finally { moving.value = false; }
}
const openWin = (name: string) => win(`/agents/${encodeURIComponent(name)}/open`, `Opening ${name} in Terminal on the server Mac`);
const closeWin = (name: string) => win(`/agents/${encodeURIComponent(name)}/close`, `Closed ${name}'s window; the agent keeps running`);
const closeAll = () => win("/windows/close-all", "Closed every agent window; agents keep running");
const newTeam = ref(false), newAgent = ref(false), made = ref<string | null>(null);
const TIP = "Terminal windows on the server Mac";
</script>

<template>
  <ChatDock ref="dock" v-slot="slot" :agent="chatName" :full="chatFull" :inspected="inspected" :details="sel" @show="showChat" @close="closeChat" @full="setChatFull" @details="chatDetails">
  <Transition name="mode" mode="out-in">
  <BasePage v-if="mode === 'tree'" key="tree" class="anv" :class="{ pushed: floating }" title="Agents">
    <template #actions>
      <div class="ph anv-h">
      <span v-if="net.lastFrameAt > 0" class="pill anv-pill num" :class="net.connected && !staleSince ? 'ok' : 'warn'" role="status">
        {{ !net.connected ? "Reconnecting…" : staleSince ? `Stale since ${time(staleSince)}` : `${liveCount} live` }}
      </span>
      <button v-if="pendingChecks.length" type="button" class="pill anv-wait" aria-haspopup="dialog" @click="checkUi.id = 0; checkUi.list = true">{{ pendingChecks.length }} waiting for you</button>
      <div class="seg" role="tablist" aria-label="View">
        <button type="button" role="tab" aria-label="Tree" :aria-selected="modeIs('tree')" :class="{ on: modeIs('tree') }" @click="setMode('tree')"><Icon name="list-tree" :size="14" /><span class="sl">Tree</span></button>
        <button type="button" role="tab" aria-label="Map" :aria-selected="modeIs('map')" :class="{ on: modeIs('map') }" @click="setMode('map')"><Icon name="network" :size="14" /><span class="sl">Map</span></button>
      </div>
      <div class="seg" role="radiogroup" aria-label="Row size">
        <button type="button" role="radio" :aria-checked="!detailed" :class="{ on: !detailed }" @click="detailed = false">Compact</button>
        <button type="button" role="radio" :aria-checked="detailed" :class="{ on: detailed }" @click="detailed = true">Detailed</button>
      </div>
      <div class="seg grp-by" role="radiogroup" aria-label="Group by">
        <span class="seg-l" aria-hidden="true">Group</span>
        <button v-for="g in GROUPINGS" :key="g.id" type="button" role="radio" :aria-checked="grouping === g.id" :class="{ on: grouping === g.id }" @click="grouping = g.id">{{ g.label }}</button>
      </div>
      <button type="button" class="btn sm ghost nt" aria-label="Connect repo" title="Connect repo" @click="repoSheet = true"><Icon name="git-branch" :size="15" /><span class="sl">Connect repo</span></button>
      <button type="button" class="btn sm ghost nt" aria-label="New team" title="New team" @click="newTeam = true"><Icon name="plus" :size="15" /><span class="sl">New team</span></button>
      <button type="button" class="btn sm ghost cl" aria-label="Close all windows" :disabled="!windows.available || !!windows.busy" :title="windows.available ? `Closes every agent window (${TIP}); agents keep running` : `${TIP} arrive with M8`" @click="closeAll">
        <Icon name="x" :size="15" /><span class="sl">Close all windows</span>
      </button>
      </div>
    </template>
    <TriageTip :director="!!rootRow" :refresh="tipN" @add="triageSheet = true" @inset="tipInset = $event" />
      <HomeTree :detailed="detailed" :grouping="grouping" :selected="ringed" :had-root="hadRoot" :stopped="rootStopped" :last="lastRun"
        @select="openChat" @details="details" @open="openWin" @close="closeWin" @resume="startRoot(true)" @fresh="startRoot(false)">
        <div v-if="net.connected && !count" class="empty">
          <p>No live agents. Start one and it shows here within seconds.</p>
          <div class="cmd"><code>{{ SPAWN_CMD }}</code>
            <button type="button" class="cp" :aria-label="copied ? 'Copied' : 'Copy command'" @click="copyCmd"><Icon :name="copied ? 'check' : 'copy'" :size="14" /> {{ copied ? "Copied" : "Copy" }}</button></div>
        </div>
      </HomeTree>
    <template #over>
      <!-- docked: in the split's right pane, which slides as one (the panel has no motion of its own there) -->
      <Teleport :to="!phone && slot.dock ? slot.dock : 'body'" :disabled="!phone && !slot.dock">
      <Transition :name="phone ? 'sheet' : 'side'" :css="!slot.docked">
        <AgentnetTeamPanel v-if="slot.held?.startsWith('team:')" ref="panel" :key="'t' + (phone ? 'sheet' : 'side')" :id="slot.held.slice(5)" :sheet="phone" @close="sel = null" @select="(id: string, tab?: 'trail') => { startTab = tab; pick(id); }" />
        <AgentnetPanel v-else-if="slot.held" ref="panel" :key="phone ? 'sheet' : 'side'" :row="rowFor(slot.held)" :name="slot.held === directorName() ? directorName() : rowFor(slot.held)?.name ?? ''" :sheet="phone" :start-tab="startTab"
          @close="sel = null" @chat="sel && openChat(sel)" @open="rowFor(sel) && openWin(rowFor(sel)!.name)" @close-win="rowFor(sel) && closeWin(rowFor(sel)!.name)" />
      </Transition>
      </Teleport>
    </template>
  </BasePage>
  <main v-else key="map" class="anv" aria-label="Agents">
    <header :class="['ph', 'anv-h', { ov: overMap }]" :style="{ '--cover': cover + 'px' }">
      <span v-if="net.lastFrameAt > 0" class="pill anv-pill num" :class="net.connected && !staleSince ? 'ok' : 'warn'" role="status">
        {{ !net.connected ? "Reconnecting…" : staleSince ? `Stale since ${time(staleSince)}` : `${liveCount} live` }}
      </span>
      <button v-if="pendingChecks.length" type="button" class="pill anv-wait" aria-haspopup="dialog" @click="checkUi.id = 0; checkUi.list = true">{{ pendingChecks.length }} waiting for you</button>
      <div class="seg" role="tablist" aria-label="View">
        <button type="button" role="tab" aria-label="Tree" :aria-selected="modeIs('tree')" :class="{ on: modeIs('tree') }" @click="setMode('tree')"><Icon name="list-tree" :size="14" /><span class="sl">Tree</span></button>
        <button type="button" role="tab" aria-label="Map" :aria-selected="modeIs('map')" :class="{ on: modeIs('map') }" @click="setMode('map')"><Icon name="network" :size="14" /><span class="sl">Map</span></button>
      </div>
      <template v-if="mode === 'map'">
        <span class="ca"><AnButton small icon="plus" aria-label="Create agent" aria-haspopup="dialog" @click="newAgent = true"><span class="sl">Create agent</span></AnButton></span>
        <MapSettings />
      </template>
      <button type="button" class="btn sm ghost nt" aria-label="Connect repo" title="Connect repo" @click="repoSheet = true"><Icon name="git-branch" :size="15" /><span class="sl">Connect repo</span></button>
      <button type="button" class="btn sm ghost nt" aria-label="New team" title="New team" @click="newTeam = true"><Icon name="plus" :size="15" /><span class="sl">New team</span></button>
      <button type="button" class="btn sm ghost cl" aria-label="Close all windows" :disabled="!windows.available || !!windows.busy" :title="windows.available ? `Closes every agent window (${TIP}); agents keep running` : `${TIP} arrive with M8`" @click="closeAll">
        <Icon name="x" :size="15" /><span class="sl">Close all windows</span>
      </button>
    </header>

    <TriageTip :class="{ ov: overMap }" :style="{ '--cover': cover + 'px' }" :director="!!rootRow" :refresh="tipN" @add="triageSheet = true" @inset="tipInset = $event" />
    <div :class="['anv-b', { frozen: net.lastFrameAt > 0 && !net.connected }]">
      <AgentnetFiberMap key="map" :reveal="made" :selected="ringed" :cover="cover" :inset="tipInset" :had-root="hadRoot" :stopped="rootStopped" :last="lastRun" @select="openChat" @details="details" @resume="startRoot(true)" @fresh="startRoot(false)" @drawn="mapDrawn = true" />
      <MapState v-if="mode === 'map'" :count="count" :cmd="SPAWN_CMD" :waiting="!mapDrawn" />
      <!-- docked: in the split's right pane, which slides as one (the panel has no motion of its own there) -->
      <Teleport :to="!phone && slot.dock ? slot.dock : 'body'" :disabled="!phone && !slot.dock">
      <Transition :name="phone ? 'sheet' : 'side'" :css="!slot.docked">
        <AgentnetTeamPanel v-if="slot.held?.startsWith('team:')" ref="panel" :key="'t' + (phone ? 'sheet' : 'side')" :id="slot.held.slice(5)" :sheet="phone" @close="sel = null" @select="(id: string, tab?: 'trail') => { startTab = tab; pick(id); }" />
        <AgentnetPanel v-else-if="slot.held" ref="panel" :key="phone ? 'sheet' : 'side'" :row="rowFor(slot.held)" :name="slot.held === directorName() ? directorName() : rowFor(slot.held)?.name ?? ''" :sheet="phone" :start-tab="startTab"
          @close="sel = null" @chat="sel && openChat(sel)" @open="rowFor(sel) && openWin(rowFor(sel)!.name)" @close-win="rowFor(sel) && closeWin(rowFor(sel)!.name)" />
      </Transition>
      </Teleport>
    </div>
  </main>
  </Transition>

    <CheckSheet />
    <HookAddSheet :open="triageSheet" template="agentnet-triage" @close="triageSheet = false" @added="triageAdded" />
      <Teleport to="body"><dialog v-if="moveAsk" v-modal class="mv-scrim" @click.self="moveAsk = false" @keydown.esc="moveAsk = false">
        <div class="mv" role="alertdialog" aria-label="Move the director into an agentnet window?">
          <h3>Move the director into an agentnet window?</h3>
          <p>The director runs in a terminal agentnet cannot open. Agentnet can stop it and start it again in the same folder, inside its own window. Its current conversation ends; you can resume it with /resume.</p>
          <div class="mv-b"><button type="button" class="btn sm ghost" :disabled="moving" @click="moveAsk = false">Cancel</button>
            <button type="button" class="btn sm" :disabled="moving" @click="moveRoot">{{ moving ? "Moving…" : "Move director" }}</button></div>
        </div></dialog></Teleport>
      <SetupModal :root-live="rootLive" />
      <RepoSheet :open="repoSheet" mac @close="repoSheet = false" />
      <RestartSheet />
      <StopSheet />
      <Teleport to="body"><MapCreate v-if="newAgent" @close="newAgent = false" @created="made = $event" /></Teleport>
      <Teleport to="body"><AgentnetTeamForm v-if="newTeam" @close="newTeam = false" @created="(id) => (sel = 'team:' + id)" /></Teleport>
  </ChatDock>
</template>

<style scoped>
.mv-scrim{position:fixed;inset:0;z-index:60;display:grid;place-items:center;background:rgba(0,0,0,.45);padding:16px}
.mv{max-width:420px;background:var(--panel);border:1px solid var(--line);border-radius:26px;padding:20px}
.mv h3{margin:0 0 8px;font-size:16px}.mv p{margin:0 0 16px;font-size:14px;line-height:1.5;color:var(--muted)}
.mv-b{display:flex;justify-content:flex-end;gap:8px}
.anv{position:relative;display:flex;flex-direction:column;height:100%;min-height:0}
/* on the map the controls float over its top edge (owner 8304): the map gets the full height; the right end stops before Fit and the open panel */
/* the map bar sits on the chat header's line: both center 30px below the window top (the page has 16px padding) */
.anv-h.ov{position:absolute;top:-4px;left:10px;right:calc(78px + var(--cover,0px));z-index:5;margin:0;pointer-events:none}
.anv-h.ov > *{pointer-events:auto}
/* the triage tip floats under that row, between the same edges: the server's late answer never resizes the map */
.anv > .tt.ov{position:absolute;top:40px;left:10px;right:calc(78px + var(--cover,0px));z-index:5}
/* the map's header band: the chat header's own background (the page's) across the map, 60px like the chat toolbar, so cards pass under it */
/* the header over the map: a fade the cards pass under, the same as the chat header (owner 10291); solid behind the pill row, no live blur */
.anv:has(> .anv-h.ov)::before{content:"";position:absolute;z-index:4;top:-16px;left:-16px;right:-20px;height:calc(var(--an-space-toolbar,60px) + 28px);background:linear-gradient(var(--an-bg) 60%,color-mix(in srgb,var(--an-bg) 60%,transparent) 85%,transparent);-webkit-mask-image:linear-gradient(var(--an-shade) 75%,transparent);mask-image:linear-gradient(var(--an-shade) 75%,transparent);pointer-events:none}
.anv-h{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:12px}
.anv-pill{color:var(--on)}
.seg-l{align-self:center;padding:0 6px 0 8px;color:var(--muted);font-size:12px}
.anv-pill.warn{color:var(--warn)}
.anv-wait{cursor:pointer;animation:wpop .4s var(--spring)}
.anv-wait:focus-visible{outline:3px solid var(--ink);outline-offset:2px}
@keyframes wpop{from{transform:scale(.85);opacity:0}}
@media (prefers-reduced-motion:reduce){.anv-wait{animation:none}}
.cl{display:inline-flex;align-items:center;gap:5px;margin-left:auto}
.nt{display:inline-flex;align-items:center;gap:5px;margin-left:auto}
.nt + .cl,.nt + .nt{margin-left:0}
/* beside a chat the view switch and the two actions show their marks only; the words slide out under the pointer or the
   keys (canvas "MapSplit") */
@media (min-width:761px){
  :global(.cd:is([data-split="both"],[data-held]) .anv-h :is(.seg[aria-label="View"], .nt, .cl) .sl){display:inline-block;max-width:0;margin-left:-6px;overflow:hidden;opacity:0;visibility:hidden;white-space:nowrap;transition:max-width .22s cubic-bezier(.3,1.3,.5,1),margin-left .22s ease,opacity .15s ease,visibility .22s}
  :global(.cd:is([data-split="both"],[data-held]) .anv-h .seg[aria-label="View"] button:is(:hover,:focus-visible) .sl){max-width:64px;margin-left:0;opacity:1;visibility:visible}
  :global(.cd:is([data-split="both"],[data-held]) .anv-h .btn:is(.nt,.cl)){min-width:36px;justify-content:center;gap:0;padding:0 10px}
  :global(.cd:is([data-split="both"],[data-held]) .anv-h .btn:is(.nt,.cl) .sl){margin-left:0}
  :global(.cd:is([data-split="both"],[data-held]) .anv-h .btn:is(.nt,.cl):is(:hover,:focus-visible) .sl){max-width:140px;margin-left:6px;opacity:1;visibility:visible}
}
/* a deep link collapses the words at once: a word that fades out on load still counts as cut */
:global(.cd[data-fresh] .anv-h .sl){transition:none !important}
@media (prefers-reduced-motion:reduce){:global(.cd .anv-h .sl){transition:none !important}}
.mode-enter-active,.mode-leave-active{transition:opacity .14s var(--ease)} /* page switch: 140 ms cross-fade */
.mode-enter-from,.mode-leave-to{opacity:0}
.anv-b{flex:1;min-height:0;display:flex;gap:16px;position:relative}
/* the map runs from the window top (under the header fade) to its bottom edge: no strip of page under it, and the Fit
   button sits inside it at the header line, not clipped by its top edge (owner 10302, 10304) */
.anv-b > :deep(.fm){margin-top:calc(-1 * var(--pad-y,16px));margin-bottom:calc(-1 * var(--pad-y,16px));border-top:0;border-bottom:0;border-radius:0}
.anv-b.frozen :deep(.fm){filter:grayscale(1);opacity:.55;pointer-events:none}
/* the tree makes room for a floating panel, as the map does */
.anv.sx{transition:padding-right .3s cubic-bezier(.2,.8,.2,1)}
.anv.sx.pushed{padding-right:452px}
.anv.sx .anv-h{margin:0;justify-content:flex-end}
/* the tree toolbar is wider than the 960 column beside the title: it wraps under it, the head row grows */
.anv.sx > :deep(.sx-top){height:auto;min-height:44px;flex-wrap:wrap;margin-block:0}
/* the tree toolbar fits one line under the title at 1920 (938 of 960 px, measured; shots toolbar-a/b): the three actions are icon buttons and the Group seg drops its label (each keeps its aria-label and title) */
.anv.sx .anv-h .nt .sl,.anv.sx .anv-h .cl .sl,.anv.sx .anv-h .seg-l{display:none}
.anv.sx .anv-h .nt,.anv.sx .anv-h .cl{width:36px;padding:0;justify-content:center}
@media (prefers-reduced-motion:reduce){.anv.sx{transition:none}}
.empty{margin:16px 0 0 20px;color:var(--muted)}
.empty p{margin:0 0 10px}
.cmd{display:flex;align-items:center;gap:10px;padding:10px 12px;border:1px solid var(--line);border-radius:14px;background:var(--panel)}
.cmd code{flex:1;min-width:0;white-space:normal;word-break:break-word;color:var(--ink);font:12.5px/1.4 var(--mono)}
.cp{display:inline-flex;align-items:center;gap:6px;flex:none;min-height:36px;padding:0 12px;border:1px solid var(--line);border-radius:9px;background:transparent;color:var(--ink);font:600 12px var(--body);cursor:pointer;transition:background .15s var(--ease)}
.cp:hover{background:var(--panel-2)}
/* panel motion (the panel itself is AgentnetPanel.vue): slides in over the right edge, a sheet rises on a phone */
.side-enter-active,.side-leave-active,.sheet-enter-active,.sheet-leave-active{transition:transform .32s cubic-bezier(.2,.8,.2,1),opacity .24s var(--ease)}
.side-enter-from,.side-leave-to{transform:translateX(calc(100% + 24px));opacity:0}
.sheet-enter-from,.sheet-leave-to{transform:translateY(100%)}
/* while the side panel slides, its box reaches past the right edge and would widen the page's scroll width. Clip it for that time only.
   The 20px margin is the page padding, so the panel's shadow paints exactly as before and nothing pops when the slide ends. */
.anv:has(> .anv-b > .side-enter-active,> .anv-b > .side-leave-active){contain:paint;overflow-clip-margin:20px}
.anv-scrim{position:fixed;inset:0;z-index:60;background:transparent} /* sheets have no dark backdrop (board page 00); a tap outside still closes */
.scrim-enter-active,.scrim-leave-active{transition:opacity .22s var(--ease)}
.scrim-enter-from,.scrim-leave-to{opacity:0}
@media (max-width:760px){
  .cl{margin-left:0}
}
@media (prefers-reduced-motion:reduce){.side-enter-active,.side-leave-active,.sheet-enter-active,.sheet-leave-active{transition:opacity .2s var(--ease)}.side-enter-from,.side-leave-to,.sheet-enter-from,.sheet-leave-to{transform:none;opacity:0}}
</style>
