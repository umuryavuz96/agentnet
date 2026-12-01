<script setup lang="ts">
// A running hook inside the box of the call it runs around (design ".hk-in"): never a second line.
import { computed } from "vue";
import HookBolt from "./HookBolt.vue";
import { hookNames, hookWhen, pace, runText, type HookLive } from "./hooks";
import { useNow } from "./useNow";

const props = defineProps<{ hook: HookLive; since: number }>();
const now = useNow(250, () => true);
const ms = computed(() => Math.max(0, now.value - props.since));
const state = computed(() => pace(ms.value, props.hook.usualMs));
const title = computed(() => `${hookNames(props.hook.names)}, ${hookWhen(props.hook.event, props.hook.tool)}${state.value === "stuck" ? ", may be stuck" : ""}`);
</script>

<template>
  <span class="in" :class="state" :title="title" role="status" :aria-label="`Hook running: ${title}`">
    <HookBolt :size="11" /><span class="n">{{ hookNames(hook.names) }}</span><span class="t" aria-hidden="true">{{ runText(ms) }}</span>
  </span>
</template>

<style scoped>
.in{display:inline-flex;flex:0 1 auto;align-items:center;gap:5px;min-width:0;height:22px;padding:0 8px;border-radius:999px;white-space:nowrap;font:var(--an-font-badge);color:var(--an-hook);background:var(--an-hook-soft);animation:in .18s ease}
.n{min-width:0;overflow:hidden;text-overflow:ellipsis}
.t{flex:none;font-variant-numeric:tabular-nums;opacity:.8}
.slow{color:var(--an-pend);background:color-mix(in srgb,var(--an-pend) 18%,transparent)}
.stuck{color:var(--an-bad);background:color-mix(in srgb,var(--an-bad) 18%,transparent)}
@keyframes in{from{opacity:0;transform:translateY(4px)}}
@media (prefers-reduced-motion:reduce){.in{animation:none}}
</style>
