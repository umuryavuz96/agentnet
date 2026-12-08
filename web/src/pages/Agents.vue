<script setup lang="ts">
// Live Agents page: reads only /api/v1/agentnet/stream (hello + merge patches + gone + msg + ping).
// Cards are grouped by boss, the grouping is recomputed only when the id:boss:job set changes, a gone card fades out
// in 200 ms, and a click opens the side panel with the agent's tasks and message threads. AgmsgView stays as it was.
import { computed, defineAsyncComponent, nextTick, onUnmounted, ref, shallowRef, watch } from "vue";
import Icon from "../ui/Icon.vue";
import AgentCard from "../components/AgentCard.vue";
import AgentnetFiberMap from "../components/AgentnetFiberMap.vue";
import MapState from "../components/MapState.vue";
const Office3D = defineAsyncComponent(() => import("../components/Office3D.vue")); // three.js loads only when 3D is shown
import AgentnetPanel from "../components/AgentnetPanel.vue";
import ChatDock from "../components/ChatDock.vue";
import { shell } from "../next/shell/state";
import AgentnetTeamPanel from "../components/AgentnetTeamPanel.vue";
import WorkPanel from "../components/works/WorkPanel.vue";
import { works } from "../works/store";
import { dismiss, shownKey } from "../works/panel";
import AgentnetTeamForm from "../components/AgentnetTeamForm.vue";
import AgentnetDirectorSetup from "../components/AgentnetDirectorSetup.vue";
import SetupModal from "../next/setup/SetupModal.vue";
import { closeSetup, openSetup } from "../next/setup/useSetup";
import CheckSheet from "../components/CheckSheet.vue";
import TriageTip from "../components/TriageTip.vue";
import RestartSheet from "../next/agents/RestartSheet.vue";
import StopSheet from "../next/agents/StopSheet.vue";
import HookAddSheet from "./HookAddSheet.vue";
import "../ui/system.css";
import { openTabs } from "../next/chat/openTabs";
import { net, placing, useAgentnet, useAgentHooks, useTeams, staleSince, layoutKey, pendingChecks, checkUi, windows, windowCall } from "../net";
import { directorName, rootOpenAction } from "../director";
import { foldClosed, liveCount as countLive } from "../next/agents/agent";
import { ringedId } from "../mapSelect";
import { api, toast } from "../ui/api";
import { route, toHash } from "../router";

const SPAWN_CMD = 'bin/agentnet spawn hello-1 --job "say hello" --goal "hello task done and reported" --boot-prompt "Add one task, mark it done, report to your boss."';
const copied = ref(false);
async function copyCmd() { try { await navigator.clipboard.writeText(SPAWN_CMD); copied.value = true; setTimeout(() => (copied.value = false), 1500); } catch { toast("Copy failed"); } }

const stop = useAgentnet(), stopTeams = useTeams();
// Map (org chart) or Cards; the choice is remembered per browser (storage can be blocked: then it is just Map).
const mode = ref<"map" | "cards">((() => { try { return localStorage.getItem("anv-mode") === "cards" ? "cards" : "map"; } catch { return "map"; } })());
watch(mode, (m) => { try { localStorage.setItem("anv-mode", m); } catch { /* not remembered */ } });

// 2D or 3D map, remembered per device. First visit: the 2D map (owner 9708 "map as default", 9736 old 2D map).
const dimDefault = (): "2d" | "3d" => "2d";
const dim = ref<"2d" | "3d">((() => { const q = route.value.query.view; if (q === "2d" || q === "3d") return q; try { const v = localStorage.getItem("anv-dim"); return v === "2d" || v === "3d" ? v : dimDefault(); } catch { return dimDefault(); } })());
// the hash carries the choice too (#/agents?view=3d): a shared link opens the same view
const setDim = (d: "2d" | "3d") => { dim.value = d; failed3d.value = null; history.replaceState(null, "", toHash({ page: route.value.page, query: { ...route.value.query, view: d } })); route.value = { page: route.value.page, query: { ...route.value.query, view: d } }; try { localStorage.setItem("anv-dim", d); } catch { /* not remembered */ } };
watch(() => route.value.query.view, (v) => { if (v === "2d" || v === "3d") dim.value = v; });
const failed3d = ref<string | null>(null);
const fail3d = (why: string) => { failed3d.value = why; dim.value = "2d"; }; // not remembered: a later load tries 3D again

/** Groups by boss, recomputed only on a layoutKey change (status patches never move a card). */
const groups = shallowRef<{ boss: string; ids: string[] }[]>([]);
watch(() => layoutKey.value + "|" + [...placing].join(","), () => { // placing too: agents held back while the team list loads must appear when it clears
  const by = new Map<string, string[]>();
  for (const a of Object.values(net.agents)) { if (a.name === directorName() || placing.has(a.name)) continue; /* root has its own Director card; a new agent waits for its team (net.ts placing) */ const b = a.boss ?? directorName(); (by.get(b) ?? by.set(b, []).get(b)!).push(a.id); }
  const name = (id: string) => net.agents[id]?.name ?? id;
  groups.value = [...by.entries()].map(([boss, ids]) => ({ boss, ids: ids.sort((x, y) => name(x).localeCompare(name(y))) }))
    .sort((x, y) => (x.boss === directorName() ? -1 : y.boss === directorName() ? 1 : x.boss.localeCompare(y.boss)));
}, { immediate: true });
const rootRow = computed(() => Object.values(net.agents).find((a) => a.name === directorName()) ?? null);
const count = computed(() => Object.keys(net.agents).length);
const liveCount = computed(() => countLive(net.agents)); // the chip says live: a closed or failed row is on the board but does not run
/** Cards: live rows stay in their groups; closed and failed rows sit in one folded row at the bottom. Reads `life`, so a patch moves a card without a layout change. */
const folded = computed(() => foldClosed(groups.value, net.agents));
const closedOpen = ref(false);

// ---- side panel: kept open while its agent is in the map (also across a reconnect hello), closed otherwise ----
const sel = ref<string | null>(null);
// the panel draws the split's held id (ChatDock.vue), which lags `sel` while a slide takes its old picture
const rowFor = (id: string | null) => (id === directorName() ? rootRow.value : id ? net.agents[id] ?? null : null);
const dock = ref<InstanceType<typeof ChatDock> | null>(null);
/** Sidekick's slot key: "work:<the address's work value>" (a work id, "questions", or a value that names no work). */
const SK = "work:";
const skTarget = (key: string | null | undefined): string | null => (key?.startsWith(SK) ? key.slice(SK.length) : null);
/** A panel that is not an agent's: a team ("team:<id>") or Sidekick ("work:<...>"). */
const notAgent = (id: string) => id.startsWith("team:") || id.startsWith(SK);
watch(() => sel.value && sel.value !== directorName() && !notAgent(sel.value) && !net.agents[sel.value], (missing) => { if (missing) sel.value = null; });
// Deep links: #/agents?agent=<name> opens that agent's panel (waits for the stream's hello if needed); ?team=<id> opens the team panel.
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
const setup = ref(/[?&]setup=1/.test(location.hash)), triageSheet = ref(false), tipN = ref(0), tipInset = ref(0);
// A first run gets the checklist over the map (next/setup); "?setup=1" asks for the old sheet, so the checklist stays shut.
if (setup.value) closeSetup(true);
const rootLive = computed(() => rootRow.value?.life === "live");
/** No director yet: the checklist; the old sheet where the server refuses it (another machine). */
async function setUp() { if (!(await openSetup())) setup.value = true; }
const triageAdded = (_r: unknown, name: string) => { toast(`${name} added`); tipN.value++; };
/** The tab the agent panel opens on when it is opened from a team's Plans tab; any other way in starts on Now. */
const startTab = ref<"trail" | undefined>();
watch(sel, (_n, was) => { if (!was?.startsWith("team:")) startTab.value = undefined; });
// ---- the chat (owner 8362): a card opens the agent's chat; its small Details button opens the side panel ----
// The chat lives in the hash (#/agents?chat=<name>&mode=panel|full), so a reload keeps it and Back closes it. It opens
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
/** The card ringed in either view: the open panel's agent, else the agent whose chat is open (Sidekick is no agent's panel). */
const ringed = computed(() => ringedId(sel.value, chatSel.value, (id) => skTarget(id) !== null));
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
// Sidekick: the address's `work` is the truth (works/panel.ts). It puts Sidekick in the panel slot; anything that takes the
// slot away from Sidekick (Esc, a tap outside, another panel) dismisses it in the address. A Status line opens the chat it cites.
watch(shownKey, (w) => { if (w !== null) { if (sel.value !== SK + w) sel.value = SK + w; } else if (skTarget(sel.value) !== null) sel.value = null; }, { immediate: true });
watch(sel, (k, prev) => { if (skTarget(prev) !== null && skTarget(k) === null) dismiss(); });
watch(() => works.cite?.n, () => { const c = works.cite; if (c && (openTabs.value.open ?? chatName.value) !== c.agent) showChat(c.agent); });
/** The chat's Details button: the side panel right of the chat; in a window too narrow for both, a chat that covers
 *  the page makes way for it. */
function chatDetails(id: string | null, covering: boolean) {
  if (!id) { sel.value = null; return; }
  if (covering) closeChat();
  sel.value = net.agents[id]?.name === directorName() ? directorName() : id;
}
/** The card's Details button: the side panel (Now, Trail, Usage), never the chat. */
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

// The panel is the split's right pane: the map or the cards make room for it. Where it does not fit it floats over them
// (a narrow window) or rises as a sheet (a phone). Focus moves into it on open and back to the node or card
// that opened it on close; Esc, the X, the scrim (phone) or a tap outside (desktop) closes it.
const panel = ref<{ el: HTMLElement | null } | null>(null);
let returnTo: HTMLElement | null = null, wantFocus = false;
// a docked panel appears only once the slide has its old picture, so focus waits for the element itself
watch(() => panel.value?.el, (el) => { if (el && wantFocus) { wantFocus = false; el.focus({ preventScroll: true }); } }, { flush: "post" });
watch(sel, (id, prev) => {
  if (id && !prev) { returnTo = document.activeElement as HTMLElement | null; wantFocus = skTarget(id) === null; /* Sidekick moves focus itself, and only on the owner's open */ }
  if (!id && prev) { const t = returnTo; returnTo = null; if (t?.isConnected) t.focus({ preventScroll: true }); }
  document.documentElement.style.overflow = id && phone.value && !half.value ? "hidden" : "";
});
// Esc, one layer a press: an open menu or popover takes it first (they stop it); a field being edited inside a panel drops
// its edit; then the panel. Esc in the chat's composer does not dismiss Sidekick. ⌘⇧K dismisses Sidekick.
const onKey = (e: KeyboardEvent) => {
  if (e.key.toLowerCase() === "k" && (e.metaKey || e.ctrlKey) && e.shiftKey && skTarget(sel.value) !== null) { e.preventDefault(); sel.value = null; return; }
  if (e.key !== "Escape" || !sel.value || e.defaultPrevented) return;
  const t = e.target as HTMLElement | null;
  if (skTarget(sel.value) !== null && t?.closest?.(".cd-pane")) return;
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
  if (!t?.isConnected || panel.value?.el?.contains(t) || t.closest(".nd, .anc, .toast, .tt, .cd-pane, .cd-insp, .fv, [role='dialog'], [data-sidekick-refer]")) return;
  sel.value = null;
};
addEventListener("keydown", onKey); addEventListener("pointerdown", onPDown, true); addEventListener("pointerup", onPUp, true);
onUnmounted(() => { removeEventListener("keydown", onKey); removeEventListener("pointerdown", onPDown, true); removeEventListener("pointerup", onPUp, true); document.documentElement.style.overflow = ""; });
/** Map pixels the open panel covers on the right, so the map can slide the picked node out from under it. */
/** Phone + 3D: the sheet is half height with no backdrop, and the office keeps the picked room in view above it (board page 02, v4-phf). */
const half = computed(() => !!sel.value && phone.value && mode.value === "map" && dim.value === "3d");
watch(half, (h) => { document.documentElement.toggleAttribute("data-half", h); }, { immediate: true });
onUnmounted(() => document.documentElement.removeAttribute("data-half"));
const floating = computed(() => !!sel.value && !phone.value && !dock.value?.docks);
const cover = computed(() => (!floating.value || (chatName.value && shell.width < 1700) ? 0 : 452)); // a floating panel's width plus its gap, same as the Cards view push; beside a chat on a smaller window there is no room to push into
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
async function startRoot(resume = true) {
  try {
    const r = await api<{ resumed?: boolean }>("v1/panel/director/start", { method: "POST", body: { restart: true, resume } });
    rootStopped.value = false;
    toast(!resume ? "Started a new conversation" : r.resumed ? "Resumed the last conversation" : "Started a new conversation (the old one was not found)"); await win("/agents/root/open", "Opening the director in Terminal on the server Mac");
  } catch (e) { setup.value = true; toast((e as Error).message || "Could not start the director"); } // no tmux or claude: the setup sheet explains and gives the command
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
const newTeam = ref(false);
const TIP = "Terminal windows on the server Mac";
</script>

<template>
  <ChatDock ref="dock" v-slot="slot" :agent="chatName" :full="chatFull" :inspected="inspected" :details="sel" @show="showChat" @close="closeChat" @full="setChatFull" @details="chatDetails">
  <main class="anv" aria-label="Agents">
    <header :class="['ph', 'anv-h', { ov: overMap }]" :style="{ '--cover': cover + 'px' }">
      <span v-if="net.lastFrameAt > 0" class="pill anv-pill num" :class="net.connected && !staleSince ? 'ok' : 'warn'" role="status">
        {{ !net.connected ? "Reconnecting…" : staleSince ? `Stale since ${time(staleSince)}` : `${liveCount} live` }}
      </span>
      <button v-if="pendingChecks.length" type="button" class="pill anv-wait" aria-haspopup="dialog" @click="checkUi.id = 0; checkUi.list = true">{{ pendingChecks.length }} waiting for you</button>
      <div class="seg" role="tablist" aria-label="View">
        <button type="button" role="tab" aria-label="Map" :aria-selected="mode === 'map'" :class="{ on: mode === 'map' }" @click="mode = 'map'"><Icon name="network" :size="14" /><span class="sl">Map</span></button>
        <button type="button" role="tab" aria-label="Cards" :aria-selected="mode === 'cards'" :class="{ on: mode === 'cards' }" @click="mode = 'cards'"><Icon name="layout-grid" :size="14" /><span class="sl">Cards</span></button>
      </div>
      <div v-if="mode === 'map'" class="seg" role="tablist" aria-label="Map dimension">
        <button type="button" role="tab" :aria-selected="dim === '2d'" :class="{ on: dim === '2d' }" @click="setDim('2d')">2D</button>
        <button type="button" role="tab" :aria-selected="dim === '3d'" :class="{ on: dim === '3d' }" @click="setDim('3d')">3D</button>
      </div>
      <button type="button" class="btn sm ghost nt" aria-label="New team" @click="newTeam = true"><Icon name="plus" :size="15" /><span class="sl">New team</span></button>
      <button type="button" class="btn sm ghost cl" aria-label="Close all windows" :disabled="!windows.available || !!windows.busy" :title="windows.available ? `Closes every agent window (${TIP}); agents keep running` : `${TIP} arrive with M8`" @click="closeAll">
        <Icon name="x" :size="15" /><span class="sl">Close all windows</span>
      </button>
    </header>

    <CheckSheet />
    <TriageTip :class="{ ov: overMap }" :style="{ '--cover': cover + 'px' }" :director="!!rootRow" :refresh="tipN" @add="triageSheet = true" @inset="tipInset = $event" />
    <HookAddSheet :open="triageSheet" template="agentnet-triage" @close="triageSheet = false" @added="triageAdded" />

    <div :class="['anv-b', { pushed: floating, frozen: mode === 'map' && net.lastFrameAt > 0 && !net.connected }]">
      <Transition name="mode" mode="out-in">
      <Office3D v-if="mode === 'map' && dim === '3d'" key="map3" :selected="ringed" :cover="cover" :half="half" @select="(id: string) => id && pick(id)" @fail="fail3d" />
      <AgentnetFiberMap v-else-if="mode === 'map'" key="map" :selected="ringed" :cover="cover" :inset="tipInset" :had-root="hadRoot" :stopped="rootStopped" :last="lastRun" @select="openChat" @details="details" @resume="startRoot(true)" @fresh="startRoot(false)" />
      <section v-else key="cards" class="grid-wrap" aria-label="Live agents">
        <div class="grp">
          <h2>Director</h2>
          <div class="an-grid">
            <AgentCard :row="rootRow" :had-root="hadRoot" :stopped="rootStopped" :last="lastRun" :name="directorName()" dir acts :sel="ringed === directorName()" @pick="openChat(directorName())" @details="details(directorName())" @resume="startRoot(true)" @fresh="startRoot(false)" @open="openWin(directorName())" @close="closeWin(directorName())" />
          </div>
        </div>
        <TransitionGroup name="anc">
        <div v-for="g in folded.live" :key="g.boss" class="grp">
          <h2>Reports to {{ g.boss }} <span>{{ g.ids.length }}</span></h2>
          <TransitionGroup tag="div" name="anc" class="an-grid">
            <!-- keyed children only (no v-if inside): a gone id leaves the list, so the card gets its 200 ms leave fade -->
            <AgentCard v-for="id in g.ids.filter((x) => net.agents[x])" :key="id" :id="id" :row="net.agents[id]" :name="net.agents[id].name" acts :sel="ringed === id"
              @pick="openChat(id)" @details="details(id)" @open="openWin(net.agents[id].name)" @close="closeWin(net.agents[id].name)" />
          </TransitionGroup>
        </div>
        </TransitionGroup>
        <div v-if="folded.closed.length" class="grp cls" :data-open="closedOpen">
          <h2><button type="button" class="cls-h" :aria-expanded="closedOpen" aria-controls="cls-body" @click="closedOpen = !closedOpen"><Icon name="chevron-right" :size="14" class="cls-chev" />Closed <span>{{ folded.closed.length }}</span></button></h2>
          <div id="cls-body" class="cls-body" :inert="!closedOpen"><div class="cls-in">
            <TransitionGroup tag="div" name="anc" class="an-grid">
              <AgentCard v-for="id in folded.closed" :key="id" :id="id" :row="net.agents[id]" :name="net.agents[id].name" acts :sel="ringed === id"
                @pick="openChat(id)" @details="details(id)" @open="openWin(net.agents[id].name)" @close="closeWin(net.agents[id].name)" />
            </TransitionGroup>
          </div></div>
        </div>
        <div v-if="net.connected && !count" class="empty">
          <p>No live agents. Start one and it shows here within seconds.</p>
          <div class="cmd"><code>{{ SPAWN_CMD }}</code>
            <button type="button" class="cp" :aria-label="copied ? 'Copied' : 'Copy command'" @click="copyCmd"><Icon :name="copied ? 'check' : 'copy'" :size="14" /> {{ copied ? "Copied" : "Copy" }}</button></div>
        </div>
      </section>
      </Transition>

      <MapState v-if="mode === 'map'" :count="count" :cmd="SPAWN_CMD" :failed3d="dim === '2d' ? failed3d : null" @try3d="setDim('3d')" />

      <Teleport to="body"><div v-if="moveAsk" class="mv-scrim" @click.self="moveAsk = false" @keydown.esc="moveAsk = false">
        <div class="mv" role="alertdialog" aria-label="Move the director into an agentnet window?">
          <h3>Move the director into an agentnet window?</h3>
          <p>The director runs in a terminal agentnet cannot open. Agentnet can stop it and start it again in the same folder, inside its own window. Its current conversation ends; you can resume it with /resume.</p>
          <div class="mv-b"><button type="button" class="btn sm ghost" :disabled="moving" @click="moveAsk = false">Cancel</button>
            <button type="button" class="btn sm" :disabled="moving" @click="moveRoot">{{ moving ? "Moving…" : "Move director" }}</button></div>
        </div></div></Teleport>
      <Teleport to="body"><AgentnetDirectorSetup v-if="setup" @close="setup = false" /></Teleport>
      <SetupModal :root-live="rootLive" @started="mode = 'map'" />
      <RestartSheet />
      <StopSheet />
      <Teleport to="body"><AgentnetTeamForm v-if="newTeam" @close="newTeam = false" @created="(id) => (sel = 'team:' + id)" /></Teleport>
      <!-- docked: in the split's right pane, which slides as one (the panel has no motion of its own there) -->
      <Teleport :to="!phone && slot.dock ? slot.dock : 'body'" :disabled="!phone && !slot.dock">
      <Transition :name="phone ? 'sheet' : 'side'" :css="!slot.docked">
        <WorkPanel v-if="skTarget(slot.held) !== null" ref="panel" :key="'w' + (phone ? 'sheet' : 'side')" :target="skTarget(slot.held)!" :sheet="phone" @close="sel = null" />
        <AgentnetTeamPanel v-else-if="slot.held?.startsWith('team:')" ref="panel" :key="'t' + (phone ? 'sheet' : 'side')" :id="slot.held.slice(5)" :sheet="phone" @close="sel = null" @select="(id: string, tab?: 'trail') => { startTab = tab; pick(id); }" />
        <AgentnetPanel v-else-if="slot.held" ref="panel" :key="phone ? 'sheet' : 'side'" :row="rowFor(slot.held)" :name="slot.held === directorName() ? directorName() : rowFor(slot.held)?.name ?? ''" :sheet="phone" :start-tab="startTab"
          @close="sel = null" @chat="sel && openChat(sel)" @open="rowFor(sel) && openWin(rowFor(sel)!.name)" @close-win="rowFor(sel) && closeWin(rowFor(sel)!.name)" />
      </Transition>
      </Teleport>
    </div>
  </main>
  </ChatDock>
</template>

<style>
html[data-half] .side-panel.sheet,html[data-half] .tp.sheet{height:46dvh !important;max-height:46dvh !important}
</style>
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
.anv-pill.warn{color:var(--warn)}
.anv-wait{cursor:pointer;animation:wpop .4s var(--spring)}
.anv-wait:focus-visible{outline:3px solid var(--ink);outline-offset:2px}
@keyframes wpop{from{transform:scale(.85);opacity:0}}
@media (prefers-reduced-motion:reduce){.anv-wait{animation:none}}
.cl{display:inline-flex;align-items:center;gap:5px;margin-left:auto}
.nt{display:inline-flex;align-items:center;gap:5px;margin-left:auto}
.nt + .cl{margin-left:0}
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
.anv-b > :deep(:is(.fm,.o3)){margin-top:calc(-1 * var(--pad-y,16px));margin-bottom:calc(-1 * var(--pad-y,16px));border-top:0;border-bottom:0;border-radius:0}
.anv-b.frozen :deep(.fm),.anv-b.frozen :deep(.o3){filter:grayscale(1);opacity:.55;pointer-events:none}
.grid-wrap{flex:1;min-width:0;overflow-y:auto;padding-bottom:16px;transition:margin-right .3s cubic-bezier(.2,.8,.2,1)}
.anv-b.pushed .grid-wrap{margin-right:452px}
@media (prefers-reduced-motion:reduce){.grid-wrap{transition:none}}
.grp{margin-bottom:24px}
.grp h2{margin:0 0 8px;color:var(--muted);font:600 13px/1.2 var(--body)}
.grp h2 span{margin-left:4px;opacity:.7}
/* the folded Closed row: one header button, the cards open under it (rows 0fr to 1fr; nothing sits below it to jump) */
.cls-h{display:inline-flex;align-items:center;gap:4px;min-height:44px;padding:0 8px;margin:0 -8px;border:0;border-radius:9px;background:transparent;color:inherit;font:inherit;cursor:pointer}
.cls-h:hover{background:var(--panel-2)}
.cls-h:focus-visible{outline:3px solid var(--ink);outline-offset:2px}
.cls-chev{transition:transform .2s var(--ease)}
.cls[data-open="true"] .cls-chev{transform:rotate(90deg)}
.cls-body{display:grid;grid-template-rows:0fr;opacity:0;transition:grid-template-rows .25s var(--ease),opacity .2s var(--ease)}
.cls[data-open="true"] .cls-body{grid-template-rows:1fr;opacity:1}
.cls-in{min-height:0;overflow:hidden}
.cls-in .an-grid{padding-top:8px}
@media (prefers-reduced-motion:reduce){.cls-chev,.cls-body{transition:none}}
.an-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));grid-auto-rows:1fr;gap:16px;padding:2px}
.empty{color:var(--muted)}
.empty p{margin:0 0 10px}
.cmd{display:flex;align-items:center;gap:10px;padding:10px 12px;border:1px solid var(--line);border-radius:14px;background:var(--panel)}
.cmd code{flex:1;min-width:0;white-space:normal;word-break:break-word;color:var(--ink);font:12.5px/1.4 var(--mono)}
.cp{display:inline-flex;align-items:center;gap:6px;flex:none;min-height:36px;padding:0 12px;border:1px solid var(--line);border-radius:9px;background:transparent;color:var(--ink);font:600 12px var(--body);cursor:pointer;transition:background .15s var(--ease)}
.cp:hover{background:var(--panel-2)}
.anc-leave-active{transition:opacity .2s var(--ease),transform .2s var(--ease)}
.anc-leave-to{opacity:0;transform:scale(.96)}
.anc-enter-active{transition:opacity .25s var(--ease),transform .25s var(--ease)}
.anc-enter-from{opacity:0;transform:translateY(6px)}
.anc-move{transition:transform .25s var(--ease)}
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
  .an-grid{grid-template-columns:1fr}
  .cl{margin-left:0}
}
@media (prefers-reduced-motion:reduce){.anc-leave-active,.anc-enter-active,.anc-move{transition:opacity .01s}.side-enter-active,.side-leave-active,.sheet-enter-active,.sheet-leave-active{transition:opacity .2s var(--ease)}.side-enter-from,.side-leave-to,.sheet-enter-from,.sheet-leave-to{transform:none;opacity:0}}
</style>
