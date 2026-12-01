<script setup lang="ts">
// The Agents page (AgentsScreen.swift): the head (live pill, Map / Cards / List, New team, Close all windows, zoom) over
// the team map, which runs to the window's edges, or over the cards with the director's chat docked at the right from a
// 1000 wide page, or over the table. List stays: it sorts every agent by any column, which neither other view does.
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { net, teams, useTeams, windows, type AgentRow } from "../../net";
import { api, toast } from "../../ui/api";
import { agentHue } from "../../components/chat/agentHue";
import PageFrame from "./PageFrame.vue";
import Card from "../ui/Card.vue";
import Caps from "../ui/Caps.vue";
import CapButton from "../ui/CapButton.vue";
import AnButton from "../ui/AnButton.vue";
import Pill from "../ui/Pill.vue";
import Table from "../ui/Table.vue";
import Menu from "../ui/Menu.vue";
import Empty from "../ui/Empty.vue";
import Loading from "../ui/Loading.vue";
import Sheet from "../pagekit/Sheet.vue";
import Toast from "../pagekit/Toast.vue";
import Chat from "../chat/Chat.vue";
import type { Column } from "../ui/table";
import type { MenuItem } from "../ui/menu";
import { shell } from "../shell/state";
import { isCompact } from "../shell/layout";
import { openChatWindow } from "../chat/windows";
import { doingLine } from "../agentRow";
import TeamMap from "../agents/Map.vue";
import Cards from "../agents/Cards.vue";
import TeamForm from "../agents/TeamForm.vue";
import DirectorAbsent from "../agents/DirectorAbsent.vue";
import SetupModal from "../setup/SetupModal.vue";
import { agentMenu, closeAllWindows, director, openTerminal } from "../agents/actions";
import { isGone, ROOT, stateColor } from "../agents/agent";
import { cardsLayout, readMode, type Mode } from "../agents/cards";
import { closesPanel, closesPopover, hitOf, isDrag, type Point } from "../agents/outside";

const KEY = "agentnet.next.agentsMode";
const stored = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
const mode = ref<Mode>(readMode(stored()));
watch(mode, (m) => { try { localStorage.setItem(KEY, m); } catch { /* storage blocked: lasts until reload */ } });

const agents = computed(() => Object.values(net.agents).filter((a) => !isGone(a)));
const working = computed(() => agents.value.filter((a) => a.state === "working").length);
const root = computed(() => agents.value.find((a) => a.name === ROOT));
const rootLive = computed(() => root.value?.life === "live");

// one selection for the three views; an open agent inspector follows it, and it follows the inspector
const selected = ref<string | null>(shell.inspector?.kind === "agent" ? shell.inspector.id : null);
const team = computed(() => (shell.inspector?.kind === "team" ? shell.inspector.id : null));
watch(() => shell.inspector, (t) => { if (t?.kind === "agent") selected.value = t.id; });
function select(id: string | null) {
  selected.value = id;
  if (id && shell.inspector) shell.inspector = { kind: "agent", id };
}
const openTeam = (id: string) => { selected.value = null; shell.inspector = { kind: "team", id }; };

// ----- cards: the page's width decides the dock and the columns -----
const page = ref<HTMLElement | null>(null);
const width = ref(0);
const layout = computed(() => cardsLayout(width.value));
const dock = computed(() => mode.value === "cards" && layout.value.dock && !shell.chat);
const dockAgent = computed(() => (selected.value ? net.agents[selected.value]?.name : null) ?? ROOT);
const selectDirector = () => { if (root.value) select(root.value.id); };

// ----- head -----
const map = ref<InstanceType<typeof TeamMap> | null>(null);
const newTeam = ref(false);
// the window rule of the spec, and a page too narrow for the whole head (an open inspector takes 360)
const narrow = computed(() => isCompact(shell.width) || (width.value > 0 && width.value < 780));
const more = ref<HTMLElement | null>(null), moreOpen = ref(false);
const moreItems = computed<MenuItem[]>(() => [
  { label: "New team", icon: "plus", run: () => { newTeam.value = true; } },
  { label: "Close All Windows", icon: "x", disabled: !windows.available || !!windows.busy, run: () => void closeAllWindows() },
]);
const MODES: [Mode, string][] = [["map", "Map"], ["cards", "Cards"], ["list", "List"]];

const moving = ref(false);
async function moveDirector() {
  moving.value = true;
  try { await api("v1/panel/director/move", { method: "POST" }); director.askMove = false; toast("Director moved into an agentnet window"); await openTerminal(ROOT); }
  catch (e) { toast((e as Error).message || "Could not move the director"); }
  finally { moving.value = false; }
}

// ----- list -----
const since = (ms: number) => { const m = Math.round((net.now - ms) / 60000); return m < 1 ? "now" : m < 60 ? `${m} m` : m < 1440 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} d`; };
const TONE = { working: "ok", waiting: "warn", blocked: "bad", idle: "neutral" } as const;
const columns: Column<AgentRow>[] = [
  { key: "name", title: "Agent", min: 160, sort: (a) => a.name },
  { key: "state", title: "State", width: 160, sort: (a) => a.state },
  { key: "doing", title: "Doing", width: 360, min: 160, droppable: true, text: doingLine, sort: doingLine },
  { key: "boss", title: "Boss", width: 120, droppable: true, text: (a) => a.boss ?? "", sort: (a) => a.boss ?? "" },
  { key: "model", title: "Model", width: 150, mono: true, droppable: true, text: (a) => a.model ?? "", sort: (a) => a.model ?? "" },
  { key: "ctx", title: "Context", width: 80, align: "right", mono: true, text: (a) => (a.context ? Math.round(a.context.pct) + "%" : ""), sort: (a) => a.context?.pct },
  { key: "since", title: "Since", width: 70, align: "right", mono: true, text: (a) => since(a.stateSince), sort: (a) => -a.stateSince },
];

// ----- clicks outside the popover and the panel close them -----
const shown = () => (shell.inspector ? `${shell.inspector.kind}:${shell.inspector.id}` : null);
let down: Point | null = null, dismissing = false;
// a click that dismisses an open menu does only that
const pressed = (e: PointerEvent) => { down = { x: e.clientX, y: e.clientY }; dismissing = !!document.querySelector(".an-pop"); };
/** Captured before the click's own handlers run, decided after them. A keyboard press and a second click close nothing. */
function clicked(e: MouseEvent) {
  if (e.detail !== 1 || dismissing || isDrag(down, { x: e.clientX, y: e.clientY })) return;
  const hit = hitOf(e.target as Element), before = shown();
  setTimeout(() => {
    if (mode.value === "map" && closesPopover(hit)) selected.value = null;
    if (closesPanel(hit, before, shown())) shell.inspector = null;
  });
}

let stop: (() => void) | undefined, ro: ResizeObserver | undefined;
onMounted(() => {
  stop = useTeams();
  ro = new ResizeObserver(() => { width.value = page.value!.clientWidth; });
  ro.observe(page.value!); width.value = page.value!.clientWidth;
  addEventListener("pointerdown", pressed, true); addEventListener("click", clicked, true);
});
onBeforeUnmount(() => { stop?.(); ro?.disconnect(); removeEventListener("pointerdown", pressed, true); removeEventListener("click", clicked, true); });
</script>

<template>
  <div ref="page" class="an-agents" :class="mode">
    <Transition name="an-mode">
      <div v-if="mode === 'map'" class="an-map-layer">
        <TeamMap ref="map" :selected="selected" :team="team" :wide="width > 1030" @select="select" @team="openTeam"><template #absent><DirectorAbsent /></template></TeamMap>
      </div>
    </Transition>
    <PageFrame title="Agents">
      <template v-if="mode !== 'map'" #summary><b class="an-num">{{ agents.length }}</b> live<template v-if="mode === 'list'"> · <b class="an-num">{{ working }}</b> working</template></template>
      <template #actions>
        <span v-if="mode === 'map'" class="live an-glass an-glass-pill" role="status"><i :class="{ off: !net.connected }" />{{ net.connected ? `${agents.length} live` : "Connecting" }}</span>
        <Pill v-else-if="!net.connected" tone="warn">Connecting</Pill>
        <Caps><CapButton v-for="[v, t] in MODES" :key="v" :title="t" :kind="mode === v ? 'current' : 'plain'" @click="mode = v" /></Caps>
        <span v-if="narrow" ref="more" class="more"><Caps><CapButton icon="ellipsis" label="More actions" @click="moreOpen = !moreOpen" /></Caps></span>
        <template v-else>
          <Caps><CapButton title="New team" icon="plus" @click="newTeam = true" /></Caps>
          <Caps><CapButton title="Close all windows" icon="x" :disabled="!windows.available || !!windows.busy" @click="closeAllWindows" /></Caps>
        </template>
        <Caps v-if="mode === 'map'">
          <CapButton icon="minus" label="Zoom out" @click="map?.zoomOut()" />
          <CapButton title="Fit" @click="map?.fit()" />
          <CapButton icon="plus" label="Zoom in" @click="map?.zoomIn()" />
        </Caps>
        <Caps v-if="mode === 'cards' && root"><CapButton title="Director" :dot="stateColor(root)" :kind="selected === root.id ? 'current' : 'plain'" @click="selectDirector" /></Caps>
      </template>

      <div v-if="mode === 'cards'" class="split">
        <Cards :selected="selected" :team="team" :cols="layout.cols" :compact="layout.compact" @select="select" @team="openTeam" />
        <aside v-if="dock" class="dock an-glass" :aria-label="`Chat with ${dockAgent}`"><Chat :key="dockAgent" :agent="dockAgent" place="pane" @detach="openChatWindow(dockAgent)" /></aside>
      </div>
      <Card v-else-if="mode === 'list'" flush title="Agents" icon="network" class="fill">
        <template #count><span class="an-num cnt">{{ agents.length }}</span></template>
        <template #note>Double-click opens the chat window · right-click for more</template>
        <Loading v-if="!net.connected && !agents.length" :rows="6" />
        <Table v-else id="agents" v-model:selected="selected" label="Agents" :rows="agents" :columns="columns" :row-key="(a) => a.id" :row-menu="agentMenu" @open="(a) => openChatWindow(a.name)" @update:selected="select">
          <template #cell-name="{ row }"><span class="who"><i :style="{ background: `hsl(${agentHue(row.name)} var(--an-hue-s) var(--an-hue-l))` }" />{{ row.name }}</span></template>
          <template #cell-state="{ row }"><Pill :tone="TONE[row.state]">{{ row.waitingOn ?? row.state }}</Pill></template>
          <template #empty><Empty icon="network" title="No live agents" hint="Start one and it shows here within seconds." /></template>
        </Table>
      </Card>
    </PageFrame>
    <Menu :open="moreOpen" :anchor="more" :items="moreItems" label="More actions" @close="moreOpen = false" />
    <TeamForm :open="newTeam" @close="newTeam = false" @created="openTeam" />
    <Sheet :open="director.askMove" :width="420" :height="220" label="Move the director into an agentnet window?" @close="director.askMove = false">
      <b>Move the director into an agentnet window?</b>
      <p class="ask">The director runs in a terminal agentnet cannot open. Agentnet can stop it and start it again in the same folder, inside its own window. Its current conversation ends; you can resume it with /resume.</p>
      <div class="ask-b"><AnButton :disabled="moving" @click="director.askMove = false">Cancel</AnButton><AnButton kind="primary" :disabled="moving" @click="moveDirector">{{ moving ? "Moving" : "Move director" }}</AnButton></div>
    </Sheet>
    <SetupModal :root-live="rootLive" @started="mode = 'map'" />
    <Toast />
  </div>
</template>

<style scoped>
.an-agents{position:relative;flex:1;min-width:0;min-height:0;display:flex;flex-direction:column}
.an-agents > :deep(.an-page){position:relative;z-index:1}
/* the head floats on the map: only its own buttons take the pointer */
.an-agents.map > :deep(.an-page){pointer-events:none}
.an-agents.map :deep(.an-ph .acts > *){pointer-events:auto}
.live{display:inline-flex;align-items:center;gap:8px;height:var(--an-size-pill);padding:0 14px;font:var(--an-font-button);white-space:nowrap}
.live i{width:7px;height:7px;border-radius:50%;background:var(--an-on)}
.live i.off{background:var(--an-pend)}
.more{display:inline-flex}
.split{flex:1;min-height:0;display:flex;gap:var(--an-space-gap)}
.dock{flex:none;display:flex;flex-direction:column;width:452px;min-height:0;padding:0 12px 10px;border-radius:calc(var(--an-radius-map-card) + 4px);overflow:hidden} /* AgentsScreen.swift:210 */
/* a docked chat has nothing to close: it follows the selection */
.dock :deep(button[aria-label="Close the chat pane"]){display:none}
.fill{flex:1}
.cnt{font:var(--an-font-badge);color:var(--an-muted)}
.who{display:inline-flex;align-items:center;gap:8px;font-weight:600}
.who i{width:8px;height:8px;border-radius:50%;flex:none}
.ask{margin:0;flex:1;min-height:0;overflow-y:auto;font:var(--an-font-small);color:var(--an-muted)}
.ask-b{display:flex;justify-content:flex-end;gap:8px}
.an-mode-enter-active,.an-mode-leave-active{transition:opacity var(--an-dur-page) var(--an-ease-page)}
.an-mode-enter-from,.an-mode-leave-to{opacity:0}
</style>
<style>
/* the map's ground runs to the window's edges: back over the page's own insets, and up to a pane or an inspector */
.an-agents > .an-map-layer{position:absolute;display:flex;top:0;left:calc(-1 * var(--lead));right:calc(-1 * var(--an-space-page-sides));bottom:calc(-1 * var(--an-space-page-bottom))}
.an-shell .content:has(> .insp) .an-agents > .an-map-layer{right:calc(-1 * var(--an-space-gap))}
.an-shell .content:is([data-split="both"],[data-held]) .an-agents > .an-map-layer{right:calc(-1 * var(--an-space-gap))}
</style>
