<script setup lang="ts">
// Another agent's name in the chat (Support/AgentChip.swift, canvas ".agc"): its mark and name on its hue. A click opens
// that agent's chat. The shape is the chat's one agent chip (components/chat/chatText.css).
import { agentHue } from "../../components/chat/agentHue";
import "../../components/chat/chatText.css";
import { shell } from "../shell/state";
import AgentMark from "../pagekit/AgentMark.vue";

const props = defineProps<{ name: string; flat?: boolean }>();
const open = () => { shell.chat = { agent: props.name, beside: shell.chat?.beside ?? false }; };
</script>

<template>
  <component :is="flat ? 'span' : 'button'" class="agc" :type="flat ? undefined : 'button'" :style="{ '--h': agentHue(name) }" :aria-label="flat ? undefined : `Open ${name}`" @click.stop="flat || open()">
    <AgentMark :name="name" :size="15" still /><b>{{ name }}</b>
  </component>
</template>

<style scoped>
.agc{flex:none}
</style>
