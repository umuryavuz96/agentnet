<script setup lang="ts">
// Messages: what this agent sent and got on agentnet, newest last; the list opens at its end.
import { computed, nextTick, onMounted, ref, watch } from "vue";
import { net, type AgentRow } from "../../net";
import Empty from "../ui/Empty.vue";
import { dateTime } from "../pagekit/format";
import { agentMessages, peerText } from "./inspect";

const p = defineProps<{ agent: AgentRow }>();
const rows = computed(() => agentMessages(net.messages, p.agent.name));
const end = ref<HTMLElement | null>(null);
const body = () => end.value?.closest<HTMLElement>(".body") ?? null;
const toEnd = () => { const b = body(); if (b) b.scrollTop = b.scrollHeight; };
onMounted(toEnd);
// a new message keeps the foot in view only when the reader is already there
watch(() => rows.value.at(-1)?.at, async () => { const b = body(); const atEnd = !!b && b.scrollHeight - b.scrollTop - b.clientHeight < 24; await nextTick(); if (atEnd) toEnd(); });
</script>

<template>
  <ul v-if="rows.length">
    <li v-for="m in rows" :key="m.id ?? `${m.at}${m.from}${m.to}`" :title="dateTime(m.at)">
      <div><b>{{ peerText(m, agent.name) }}</b><span class="kind">{{ m.kind }}</span><span v-if="m.id != null" class="id">#{{ m.id }}</span></div>
      <p>{{ m.subject || m.body }}</p>
    </li>
  </ul>
  <Empty v-else icon="send" title="No agentnet messages yet." />
  <span ref="end" aria-hidden="true" />
</template>

<style scoped>
ul{display:flex;flex-direction:column;margin:0;padding:0;list-style:none}
li{display:flex;flex-direction:column;gap:3px;padding:8px 0;border-top:1px solid var(--an-ink-6);font:var(--an-font-small)}
li div{display:flex;align-items:baseline;gap:6px;min-width:0}
b{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.kind{flex:none;font:var(--an-font-chip);color:var(--an-muted)}
.id{flex:none;margin-left:auto;font:var(--an-font-meta);color:var(--an-muted)}
p{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;margin:0;overflow:hidden;color:var(--an-muted);overflow-wrap:anywhere}
</style>
