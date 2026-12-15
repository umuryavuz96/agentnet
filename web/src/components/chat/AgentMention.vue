<script setup lang="ts">
// An agent's name inside chat text (agentMention.ts writes the placeholder, AgentnetChatBody.vue mounts this into it):
// the chat's one agent chip (chatText.css ".agc"): its mark, which moves as it works, and its name on its hue. An agent
// that waits for the owner or is blocked adds a dot in that colour; a gone agent reads muted and says "gone". Click (or
// Enter) opens that agent's chat; the tooltip says model and state. It never breaks across lines.
import { computed } from "vue";
import AgentMark from "../../next/pagekit/AgentMark.vue";
import "./chatText.css";
import { agentHue } from "./agentHue";
import { crewState } from "../../crewTree";
import { providerModelText } from "../../next/agents/agent";
import { net } from "../../net";
import { isDirectorName } from "../../director";
import { openAgentChat } from "../../mentionNames";

const props = defineProps<{ name: string }>();
const row = computed(() => Object.values(net.agents).find((a) => a.name === props.name) ?? null);
const st = computed(() => crewState(row.value));
const gone = computed(() => !row.value?.protected && !isDirectorName(props.name) && (st.value === "done" || st.value === "off"));
const WORD: Record<string, string> = { working: "Working", waiting: "Needs you", blocked: "Blocked", idle: "Idle", starting: "Starting", done: "Gone", off: "Not running" };
const word = computed(() => (gone.value ? "Gone" : (st.value === "working" && row.value?.waitingOn) || WORD[st.value] || st.value));
const tip = computed(() => [props.name, providerModelText(row.value), word.value].filter(Boolean).join(" · "));
const hue = computed(() => agentHue(props.name));
</script>

<template>
  <button type="button" :class="['agc', 'agm', 's-' + (gone ? 'gone' : st)]" :style="{ '--h': hue }" :title="tip" :aria-label="`${tip}. Open chat`" @click.stop="openAgentChat(name)">
    <AgentMark :name="name" :size="15" /><b>{{ name }}</b><small v-if="gone">gone</small><i v-else-if="st === 'waiting' || st === 'blocked'" class="agm-dot" aria-hidden="true" />
  </button>
</template>

<style scoped>
.agm-dot{flex:none;width:6px;height:6px;border-radius:50%;background:var(--pend)}
.s-blocked .agm-dot{background:var(--bad)}
.agc.agm.s-gone{color:var(--muted)}
.agm small{flex:none;font-size:11px;font-weight:500}
</style>
