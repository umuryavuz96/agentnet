<script setup lang="ts">
// MCP (McpTab.swift): the MCP servers of this agent's session, each with a switch for that session. Read every 2 s while
// the tab shows; a switch is sent to the same route and shows pending until the session reports it.
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import type { AgentRow } from "../../net";
import { api, writeRefused } from "../../ui/api";
import Switch from "../ui/Switch.vue";
import Loading from "../ui/Loading.vue";
import { isGone } from "../agents/agent";
import { mcpLine, mcpSorted, mcpTone, type McpRow, type McpView } from "./inspect";

const p = defineProps<{ agent: AgentRow }>();
const view = ref<McpView | null>(null), error = ref(""), refused = ref("");
const path = () => `v1/panel/agents/${encodeURIComponent(p.agent.name)}/mcp`;
async function load() {
  if (document.hidden) return;
  const name = p.agent.name;
  try { const v = await api<McpView>(path()); if (name === p.agent.name) { view.value = v; error.value = ""; } }
  catch (e) { if (name === p.agent.name) error.value = (e as Error).message; }
}
async function set(server: string, on: boolean) {
  refused.value = "";
  try { view.value = await api<McpView>(path(), { method: "POST", body: { server, on } }); }
  catch (e) { refused.value = (e as Error).message; }
}
const rows = computed(() => mcpSorted(view.value?.servers ?? []));
const locked = computed(() => !view.value?.capable || isGone(p.agent) || !!writeRefused.value);
const title = (s: McpRow) => (s.on ? "Switch off for this session" : "Switch on for this session");
let timer: ReturnType<typeof setInterval> | undefined;
onMounted(() => { void load(); timer = setInterval(load, 2000); });
onBeforeUnmount(() => clearInterval(timer));
watch(() => p.agent.name, () => { view.value = null; error.value = refused.value = ""; void load(); });
</script>

<template>
  <p class="note">Switches count for this session only, from its next turn. Off takes the server's tools away; the connection stays.</p>
  <p v-if="refused || error" class="err" role="alert">{{ refused || error }}</p>
  <template v-if="view">
    <p v-if="!view.capable" class="err">This session cannot switch servers now. It needs Claude Code 2.1.332 or newer and the current agentnet plugin; restart the agent to apply them. An agent that is not connected shows this too.</p>
    <ul v-if="rows.length">
      <li v-for="s in rows" :key="s.name" :class="{ off: !s.on }">
        <div><b>{{ s.name }}</b><span :class="mcpTone(s)">{{ mcpLine(s) }}</span></div>
        <span :title="title(s)"><Switch :model-value="s.on" :label="`${s.name}: ${title(s)}`" :disabled="locked" @update:model-value="(on: boolean) => set(s.name, on)" /></span>
      </li>
    </ul>
    <p v-else-if="view.capable" class="note">Reading the servers…</p>
  </template>
  <Loading v-else-if="!error" :rows="4" />
</template>

<style scoped>
.note{margin:0;font:var(--an-font-note);color:var(--an-muted)}
.err{margin:0;font:var(--an-font-small);color:var(--an-bad)}
ul{display:flex;flex-direction:column;margin:0;padding:0;list-style:none}
li{display:flex;align-items:center;gap:10px;min-height:44px;padding:6px 0;border-top:1px solid var(--an-ink-6)}
li div{display:flex;flex:1;flex-direction:column;gap:2px;min-width:0}
b{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;overflow-wrap:anywhere;font:var(--an-font-button-sm);line-height:1.3}
.off b{color:var(--an-muted)}
div span{font:var(--an-font-note);color:var(--an-muted)}
div span.bad{color:var(--an-bad)}
div span.pend{color:var(--an-pend)}
</style>
