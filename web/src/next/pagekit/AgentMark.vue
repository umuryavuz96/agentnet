<script setup lang="ts">
// The one agent mark: the logo of the maker of the agent's provider (the row's providerMark, drawn by VendorMark). An agent with no
// row or no mark gets a plain circle in its hue, so a slot is never empty. The logo does not move; a stopped agent's is dimmed.
// The slot keeps its size in every case, so no row moves.
import { computed } from "vue";
import { agentHue } from "../../components/chat/agentHue";
import VendorMark from "../../components/VendorMark.vue";
import { net } from "../../net";
import { markRow, markState, type MarkState } from "./agentMark";

const props = withDefaults(defineProps<{
  name: string; size?: number;
  /** Set where the caller knows better than the live row (the map card's own state). */
  state?: MarkState;
  /** Kept for the callers that set it (a mark beside a moving one); the logo never moves, so it changes nothing. */
  still?: boolean;
}>(), { size: 15 });

const mark = computed(() => markRow(net.agents, props.name)?.providerMark ?? null);
// The prop can add a stop, never hide one: the shared isStopped rule (markState) always runs.
const stopped = computed(() => props.state === "stopped" || markState(net.agents, props.name) === "stopped");
const hue = computed(() => agentHue(props.name));
</script>

<template>
  <span class="am" :class="{ stopped }" :data-state="stopped ? 'stopped' : 'live'" :style="{ width: size + 'px', height: size + 'px' }" aria-hidden="true">
    <VendorMark v-if="mark" :mark="mark" :size="size" />
    <svg v-else class="am-dot" viewBox="0 0 2 2" :data-hue="hue" :style="{ '--h': hue }"><circle cx="1" cy="1" r="1" /></svg>
  </span>
</template>

<style scoped>
.am{display:inline-flex;align-items:center;justify-content:center;position:relative;flex:none;transition:opacity .2s ease}
.am.stopped{opacity:.45}
.am-dot{display:block;width:100%;height:100%}
.am-dot circle{fill:hsl(var(--h) var(--an-hue-s) var(--an-hue-l))}
@media (prefers-reduced-motion:reduce){.am{transition:none}}
</style>
