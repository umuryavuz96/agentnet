<script setup lang="ts">
// The action line of an agent card while a hook runs or has said no (design ".hm-act" and ".hm-hk"). 20 high.
// A list of names that does not fit takes the chat's short form; the text is shortened in code, so the box never cuts it.
// Every name is in the tooltip.
import HookBolt from "../next/chat/HookBolt.vue";
import { fitNames, LINE_ROOM, type HookCard } from "../next/chat/hooks";
import { shortenAt } from "../cardParts";

defineProps<{ hook: Omit<HookCard, "bar"> }>();
/** Characters the line holds at the narrow card width (280), and a hook's name in its chip. */
const LINE = LINE_ROOM, NAME = 18;
</script>

<template>
  <span class="hkact" :class="hook.lineTone" :title="hook.all ?? hook.line">
    <HookBolt v-if="!hook.chip" :size="12" /><span class="label">{{ shortenAt(fitNames(hook.line, hook.short ?? hook.line, LINE - (hook.time?.length ?? 0)), LINE - (hook.time?.length ?? 0)) }}</span><span v-if="hook.time" class="t">{{ hook.time }}</span>
    <span v-if="hook.chip" class="chip" :class="hook.chip.tone" :title="hook.chip.all"><HookBolt :size="10" /><span class="label">{{ shortenAt(fitNames(hook.chip.name, hook.chip.short, NAME), NAME) }}</span><span class="t">{{ hook.chip.time }}</span></span>
  </span>
</template>

<style scoped>
.hkact{display:flex;align-items:center;gap:6px;min-width:0;height:20px;overflow:hidden;white-space:nowrap;font:var(--an-font-button-sm);color:var(--an-hook);animation:in .18s ease}
.hkact.slow{color:var(--an-pend)}.hkact.bad{color:var(--an-bad)}.hkact.dim{color:var(--an-muted)}
.label{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis}
.t{flex:none;font:var(--an-font-meta);font-variant-numeric:tabular-nums;opacity:.85}
.chip{display:inline-flex;flex:0 1 auto;align-items:center;gap:5px;min-width:0;height:20px;padding:0 8px;border-radius:999px;color:var(--an-hook);background:var(--an-hook-soft)}
.chip.slow{color:var(--an-pend);background:var(--an-soft-pend)}.chip.bad{color:var(--an-bad);background:var(--an-soft-bad)}
@keyframes in{from{opacity:0;transform:translateY(4px)}}
@media (prefers-reduced-motion:reduce){.hkact{animation:none}}
</style>
