<script setup lang="ts">
// A hook that runs now, as a row of the opened run box, in the place its finished row will take (HookRow.vue).
import { computed } from "vue";
import HookBolt from "./HookBolt.vue";
import RowShell from "./RowShell.vue";
import { hookNames, hookWhen, pace, runText, type HookLive } from "./hooks";
import { useNow } from "./useNow";

const props = defineProps<{ hook: HookLive; since: number }>();
const now = useNow(250, () => true);
const ms = computed(() => Math.max(0, now.value - props.since));
const state = computed(() => pace(ms.value, props.hook.usualMs));
const name = computed(() => hookNames(props.hook.names));
</script>

<template>
  <RowShell class="hr" :class="state" role="status" :aria-label="`Hook running: ${name}, ${hookWhen(hook.event, hook.tool)}`" grow>
    <span class="br">
      <span class="bi"><HookBolt /></span>
      <b :title="name">{{ name }}</b>
      <span class="w">{{ hookWhen(hook.event, hook.tool) }}, running</span>
      <span class="grow" />
      <span class="t">{{ runText(ms) }}</span>
    </span>
  </RowShell>
</template>

<style scoped>
.hr{min-width:0}
.br{display:flex;align-items:center;gap:8px;width:100%;height:34px;padding:0 10px;font:var(--an-font-small)}
.bi{display:grid;place-items:center;width:15px;color:var(--an-hook)}
.slow .bi{color:var(--an-pend)}
.stuck .bi{color:var(--an-bad)}
.br b{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:var(--an-font-button)}
.w{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--an-muted)}
.grow{flex:1}
.t{flex:none;font:var(--an-font-meta);color:var(--an-muted);font-variant-numeric:tabular-nums}
.bi{animation:beat 1.4s ease-in-out infinite}
@keyframes beat{50%{opacity:.45}}
@media (prefers-reduced-motion:reduce){.bi{animation:none}}
</style>
