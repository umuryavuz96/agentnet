<script setup lang="ts">
// An agent's name in a page list (canvas ".agc"): its maker's logo and its name on its hue. A click opens that agent's chat.
import { computed } from "vue";
import { agentHue } from "../../components/chat/agentHue";
import { openChat } from "./open";
import AgentMark from "./AgentMark.vue";

const props = defineProps<{ name: string; flat?: boolean }>();
const hue = computed(() => agentHue(props.name));
</script>

<template>
  <component :is="flat ? 'span' : 'button'" class="agc" :type="flat ? undefined : 'button'" :style="{ '--h': hue }" :aria-label="flat ? undefined : `Open ${name}`" @click="flat || ($event.stopPropagation(), openChat(name))">
    <AgentMark :name="name" /><span class="agn">{{ name }}</span>
  </component>
</template>

<style scoped>
.agc{display:inline-flex;align-items:center;gap:5px;flex:none;max-width:100%;min-height:21px;margin:0;padding:0 8px 0 3px;border:0;border-radius:11px;font:var(--an-font-sx-small);color:var(--an-ink);background:hsl(var(--h) var(--an-hue-s) 55% / .14);box-shadow:inset 0 0 0 1px hsl(var(--h) 60% var(--an-hue-l) / .32);white-space:normal;text-align:left}
/* chatText.css sets .agc[class] to height:21px: here the chip grows with a wrapped name */
.agc[class]{height:auto}
/* the whole name always shows: when the room is short the name wraps inside the chip, never an ellipsis */
.agn{min-width:0;overflow-wrap:anywhere}
button.agc{cursor:pointer;transition:transform var(--an-dur-hover) var(--an-ease-hover),background var(--an-dur-hover)}
button.agc:hover{transform:translateY(-1px);background:hsl(var(--h) var(--an-hue-s) 55% / .38)}
/* phone: the chip stays 21 high, its touch area is 45 */
@media (max-width:760px){button.agc{position:relative}button.agc::after{content:"";position:absolute;inset:-12px 0}}
@media (prefers-reduced-motion:reduce){button.agc{transition:none}}
</style>
