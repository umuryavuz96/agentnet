<script setup lang="ts">
// The action line of a map card while a hook runs or has said no (design ".hm-act" and ".hm-hk"). 20 high, like the
// line it takes the place of.
import HookBolt from "../chat/HookBolt.vue";
import type { HookCard } from "../chat/hooks";

defineProps<{ hook: HookCard }>();
</script>

<template>
  <span class="act" :class="hook.lineTone" :title="hook.line">
    <HookBolt v-if="!hook.chip" :size="12" /><span class="label">{{ hook.line }}</span><span v-if="hook.time" class="t">{{ hook.time }}</span>
    <span v-if="hook.chip" class="chip" :class="hook.chip.tone" :title="hook.chip.name"><HookBolt :size="10" /><span class="label">{{ hook.chip.name }}</span><span class="t">{{ hook.chip.time }}</span></span>
  </span>
</template>

<style scoped>
.act{display:flex;flex:none;align-items:center;gap:6px;min-width:0;height:20px;overflow:hidden;white-space:nowrap;font:var(--an-font-button-sm);color:var(--an-hook);animation:in .18s ease}
.act.slow{color:var(--an-pend)}.act.bad{color:var(--an-bad)}.act.dim{color:var(--an-muted)}
.label{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis}
.t{flex:none;font:var(--an-font-meta);font-variant-numeric:tabular-nums;opacity:.85}
.chip{display:inline-flex;flex:0 1 auto;align-items:center;gap:5px;min-width:0;height:20px;padding:0 8px;border-radius:999px;color:var(--an-hook);background:var(--an-hook-soft)}
.chip.slow{color:var(--an-pend);background:var(--an-soft-pend)}.chip.bad{color:var(--an-bad);background:var(--an-soft-bad)}
@keyframes in{from{opacity:0;transform:translateY(4px)}}
@media (prefers-reduced-motion:reduce){.act{animation:none}}
</style>
