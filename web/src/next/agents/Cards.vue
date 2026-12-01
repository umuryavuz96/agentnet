<script setup lang="ts">
// The Cards view (AgentsScreen.swift:196-218, :323-440): the director across the top, the agents in two or three
// columns, the teams in a row and the newest message. Only this list scrolls. A click selects (the docked chat
// follows), a double click opens the chat in its own window.
import { computed, ref } from "vue";
import { net, teams, type AgentRow } from "../../net";
import Menu from "../ui/Menu.vue";
import Empty from "../ui/Empty.vue";
import Loading from "../ui/Loading.vue";
import { openChatWindow } from "../chat/windows";
import AgentTile from "./AgentTile.vue";
import DirectorAbsent from "./DirectorAbsent.vue";
import { agentMenu, closeTerminal } from "./actions";
import { isGone, ROOT } from "./agent";
import { recentLine, teamLine, teamLive, tileOrder } from "./cards";

const p = defineProps<{ selected: string | null; team: string | null; cols: 2 | 3; compact: boolean }>();
const emit = defineEmits<{ select: [string]; team: [string] }>();
const all = computed(() => Object.values(net.agents));
const root = computed(() => all.value.find((a) => a.name === ROOT && !isGone(a)));
const tiles = computed(() => tileOrder(all.value));
const active = computed(() => teams.list.filter((t) => t.state === "active"));
const recent = computed(() => recentLine(net.messages));
const open = (a: AgentRow) => { emit("select", a.id); openChatWindow(a.name); };
const menuAt = ref<{ x: number; y: number } | null>(null), menuFor = ref<AgentRow | null>(null);
const items = computed(() => (menuFor.value ? agentMenu(menuFor.value) : []));
const menu = (a: AgentRow, e: MouseEvent) => { menuFor.value = a; menuAt.value = { x: e.clientX, y: e.clientY }; };
</script>

<template>
  <div class="cards">
    <div class="in">
      <Loading v-if="!net.connected && !all.length" :rows="6" />
      <template v-else>
        <AgentTile v-if="root" director :agent="root" :selected="selected === root.id" @select="emit('select', root.id)" @open="open(root)" @menu="menu(root, $event)" />
        <div v-else class="absent"><DirectorAbsent /></div>
        <TransitionGroup v-if="tiles.length" tag="div" name="tile" class="grid" :class="'c' + cols">
          <AgentTile v-for="a in tiles" :key="a.id" :agent="a" :compact="p.compact" :selected="selected === a.id" @select="emit('select', a.id)" @open="open(a)" @close="closeTerminal(a.name)" @menu="menu(a, $event)" />
        </TransitionGroup>
        <Empty v-else icon="network" title="No live agents" hint="Start one and it shows here within seconds." />
        <div v-if="active.length" class="teams">
          <button v-for="t in active" :key="t.id" type="button" class="team an-glass" :class="{ selected: team === t.id }" @click="emit('team', t.id)">
            <b>{{ t.name }}</b><span :class="{ on: teamLive(t, all) > 0 }">{{ teamLine(t, teamLive(t, all)) }}</span>
          </button>
        </div>
        <p v-if="recent" class="recent"><b>Recent</b><span class="an-num">{{ recent.time }}</span><span class="text">{{ recent.text }}</span></p>
      </template>
    </div>
    <Menu :open="!!menuAt" :at="menuAt" :items="items" :label="menuFor ? `${menuFor.name} actions` : 'Agent actions'" @close="menuAt = null" />
  </div>
</template>

<style scoped>
.cards{flex:1;min-width:0;min-height:0;overflow-y:auto;overflow-x:hidden;scrollbar-width:none}
.in{display:flex;flex-direction:column;gap:var(--an-space-gap);min-height:100%}
.absent{display:flex}
.absent > :deep(.absent){width:100%}
.grid{position:relative;display:grid;gap:var(--an-space-gap);grid-template-columns:repeat(2,minmax(0,1fr));grid-auto-rows:minmax(160px,1fr);flex:1 0 auto} /* AgentsScreen.swift:327: two rows share the height left, never under 160 */
.grid.c3{grid-template-columns:repeat(3,minmax(0,1fr));grid-auto-rows:minmax(200px,max-content);flex:none}
.teams{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;flex:none}
.team{display:flex;flex-direction:column;gap:2px;min-width:0;padding:10px 14px;border:0;border-radius:var(--an-radius-card);text-align:left;cursor:pointer}
.team::after{content:"";position:absolute;inset:0;border-radius:inherit;box-shadow:inset 0 0 0 1.5px var(--an-sel);opacity:0;pointer-events:none;transition:opacity var(--an-dur-hover) var(--an-ease-hover)}
.team.selected::after{opacity:1}
.team b{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:var(--an-font-chat-title)}
.team span{font:var(--an-font-note);color:var(--an-muted)}
.team span.on{color:var(--an-on)}
.recent{display:flex;gap:8px;min-width:0;margin:0;font:var(--an-font-note);color:var(--an-muted);flex:none}
.recent b{font-weight:600}
.text{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.tile-enter-active{transition:opacity var(--an-dur-row) var(--an-ease-row)}
.tile-leave-active{display:none}
.tile-enter-from{opacity:0}
.tile-move{transition:transform var(--an-dur-row) var(--an-ease-row)}
@media (prefers-reduced-motion:reduce){.tile-enter-active,.tile-move,.team::after{transition:none}}
</style>
