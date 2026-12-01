<script setup lang="ts">
// One agent's details (AgentInspector.swift :85-345): the tabs, the tab, and the window and life controls at the foot.
// Stop and Despawn ask first. The tab stays when the selection moves to another agent.
import { computed, ref, watch } from "vue";
import { net } from "../../net";
import { api, toast } from "../../ui/api";
import Seg from "../ui/Seg.vue";
import AnButton from "../ui/AnButton.vue";
import CapButton from "../ui/CapButton.vue";
import Menu from "../ui/Menu.vue";
import Empty from "../ui/Empty.vue";
import type { MenuItem } from "../ui/menu";
import Confirm from "../pagekit/Confirm.vue";
import { openChatWindow } from "../chat/windows";
import { closeTerminal, openTerminal } from "../agents/actions";
import { isGone, ROOT } from "../agents/agent";
import AgentNow from "./AgentNow.vue";
import AgentTrail from "./AgentTrail.vue";
import AgentMessages from "./AgentMessages.vue";
import AgentUsage from "./AgentUsage.vue";
import AgentMcp from "./AgentMcp.vue";
import { tab } from "./tab";

const p = defineProps<{ id: string }>();
defineEmits<{ close: [] }>();
const a = computed(() => net.agents[p.id] ?? null);
const name = computed(() => a.value?.name ?? p.id);
const gone = computed(() => !a.value || isGone(a.value));
const TABS = [["now", "Now"], ["trail", "Trail"], ["messages", "Messages"], ["usage", "Usage"], ["mcp", "MCP"]] as const;
const TAB = { now: AgentNow, trail: AgentTrail, messages: AgentMessages, usage: AgentUsage, mcp: AgentMcp };

const more = ref<HTMLElement | null>(null), moreOpen = ref(false), stopAt = ref<HTMLElement | null>(null);
const ask = ref<"stop" | "despawn" | null>(null);
watch(() => p.id, () => { ask.value = null; moreOpen.value = false; });
const items = computed<MenuItem[]>(() => [
  { label: "Open Terminal Window", icon: "square-terminal", run: () => void openTerminal(name.value) },
  { label: "Close Terminal Window", icon: "x", run: () => void closeTerminal(name.value) },
  ...(name.value === ROOT ? [] : [{ label: "Despawn…", icon: "trash" as const, danger: true, sep: true, run: () => { ask.value = "despawn"; } }]),
]);
async function run(what: "stop" | "despawn") {
  ask.value = null;
  try { await api(`v1/panel/agents/${encodeURIComponent(name.value)}/${what}`, { method: "POST" }); toast(what === "stop" ? `Stopped ${name.value}` : `Despawned ${name.value}`); }
  catch (e) { toast((e as Error).message); }
}
</script>

<template>
  <div class="ai" :aria-label="`Details of ${name}`">
    <div class="top">
      <Seg v-model="tab" :items="TABS" fill label="Details sections" />
      <CapButton icon="x" label="Close details" @click="$emit('close')" />
    </div>
    <div v-if="a" class="body" :key="a.id + tab" role="tabpanel">
      <component :is="TAB[tab]" :agent="a" />
    </div>
    <div v-else class="body"><Empty icon="user" :title="`${name} is not live`" :hint="`No live reading for ${name}.`" /></div>
    <footer>
      <AnButton small class="open" title="Open the chat in its own window" :disabled="gone" @click="openChatWindow(name)">Open its window</AnButton>
      <span ref="more" class="more"><CapButton icon="ellipsis" label="Terminal window and despawn" :disabled="gone" @click="moreOpen = !moreOpen" /></span>
      <span ref="stopAt"><AnButton small kind="danger" :title="`Interrupt what ${name} is doing now`" :disabled="gone" @click="ask = 'stop'">Stop</AnButton></span>
    </footer>
    <Menu :open="moreOpen" :anchor="more" :items="items" :label="`${name} window actions`" @close="moreOpen = false" />
    <Confirm :open="ask === 'stop'" :anchor="stopAt" :title="`Stop ${name}?`" :note="`This interrupts what ${name} is doing now.`" action="Stop" danger @yes="run('stop')" @close="ask = null" />
    <Confirm :open="ask === 'despawn'" :anchor="more" :title="`Despawn ${name}?`" :note="`This ends ${name}'s session and closes its window.`" action="Despawn" danger @yes="run('despawn')" @close="ask = null" />
  </div>
</template>

<style scoped>
.ai{display:flex;flex-direction:column;flex:1;min-height:0}
.top{display:flex;align-items:center;gap:6px;padding:14px;flex:none}
.top > :deep(.an-seg){flex:1;min-width:0}
.body{display:flex;flex-direction:column;gap:16px;flex:1;min-height:0;padding:0 14px 14px;overflow-y:auto;overflow-x:hidden;scrollbar-width:none;animation:in var(--an-dur-hover) var(--an-ease-hover)}
.body > :deep(*){flex:none}
@keyframes in{from{opacity:0}}
footer{display:flex;align-items:center;gap:8px;padding:14px;flex:none}
.open{flex:1;justify-content:center}
.more{display:grid;place-items:center;width:32px;height:32px;border-radius:var(--an-radius-small);background:var(--an-ink-8)}
@media (prefers-reduced-motion:reduce){.body{animation:none}}
</style>
