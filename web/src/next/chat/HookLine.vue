<script setup lang="ts">
// A running hook in the working-line slot (design ".wk.hk-l" and ".hk-after"): bolt, name, when it runs, its seconds
// and how far into its usual time it is. Under the reply it is the quieter trailing line.
import { computed } from "vue";
import HookBolt from "./HookBolt.vue";
import { hookNames, hookWhen, lineNames, pace, runText, share, tookText, type HookLive } from "./hooks";

const props = defineProps<{ hook: HookLive; ms: number }>();
const state = computed(() => pace(props.ms, props.hook.usualMs));
</script>

<template>
  <span class="hk" :class="[state, { after: hook.event === 'Stop' }]">
    <HookBolt />
    <b class="n" :title="hookNames(hook.names)">{{ lineNames(hook.names) }}</b>
    <span v-if="state === 'ok'" class="w">{{ hookWhen(hook.event, hook.tool) }}</span>
    <span class="t" aria-hidden="true">{{ runText(ms) }}</span>
    <span v-if="state !== 'ok'" class="u">{{ state === "stuck" ? "may be stuck" : `usually ${tookText(hook.usualMs!)}` }}</span>
    <span v-if="hook.usualMs !== undefined" class="mt" role="img" :aria-label="`${Math.round(share(ms, hook.usualMs) * 100)}% of its usual time`"><b :style="{ transform: `scaleX(${share(ms, hook.usualMs)})` }" /></span>
  </span>
</template>

<style scoped>
.hk{display:flex;align-items:center;gap:8px;min-width:0;height:23px;white-space:nowrap;color:var(--an-hook)}
.n{min-width:0;overflow:hidden;text-overflow:ellipsis;font:var(--an-font-button);line-height:1.45}
.after .n{font:var(--an-font-small)}
.w{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;font:var(--an-font-small);color:var(--an-muted)}
.u{flex:none;font:var(--an-font-small);color:var(--an-muted)}
.t{flex:none;font:var(--an-font-meta);color:var(--an-muted);font-variant-numeric:tabular-nums}
.mt{flex:none;width:36px;height:4px;border-radius:999px;background:var(--an-ink-8);overflow:hidden}
.mt b{display:block;height:100%;background:currentColor;transform-origin:left;transition:transform .25s linear}
.slow,.slow .t{color:var(--an-pend)}
.stuck,.stuck .t{color:var(--an-bad)}
@media (prefers-reduced-motion:reduce){.mt b{transition:none}}
</style>
