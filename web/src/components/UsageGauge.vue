<script setup lang="ts">
// One gauge for the Usage tab and the side menu: a label, a figure, a bar (a window's percent or requests against the
// cap) and the reset time. The bar only scales (transform), so a new reading never resizes the row.
import type { Gauge } from "../next/pagekit/providerUsage";
defineProps<{ g: Gauge; compact?: boolean }>();
</script>

<template>
  <div class="ug" :class="[g.tone, { compact }]" role="meter" :aria-label="g.label" :aria-valuenow="g.pct == null ? undefined : Math.round(g.pct)" aria-valuemin="0" aria-valuemax="100" :aria-valuetext="`${g.text}${g.reset ? ', ' + g.reset : ''}`">
    <span class="l">{{ g.label }}</span>
    <span class="v">{{ g.text }}</span>
    <span class="b"><b :style="{ transform: `scaleX(${Math.min(1, (g.pct ?? 0) / 100)})` }" /></span>
    <span class="r">{{ g.reset ?? "" }}</span>
  </div>
</template>

<style scoped>
.ug{display:grid;grid-template-columns:minmax(0,1fr) auto;grid-template-areas:"l v" "b b" "r r";gap:4px 8px;align-items:baseline;min-width:0}
.l{grid-area:l;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:600 13px var(--body);color:var(--ink)}
.v{grid-area:v;font:600 12.5px var(--mono);font-variant-numeric:tabular-nums;color:var(--ink)}
.b{grid-area:b;display:block;height:6px;overflow:hidden;border-radius:3px;background:color-mix(in srgb,var(--ink) 12%,transparent)}
.b b{display:block;width:100%;height:100%;border-radius:3px;background:var(--on);transform-origin:left;transition:transform .5s cubic-bezier(.2,.8,.2,1)}
.warn .b b{background:var(--pend)}.bad .b b{background:var(--bad)}
.r{grid-area:r;min-height:14px;font:500 11.5px var(--mono);color:var(--muted);white-space:nowrap}
.compact{grid-template-columns:auto minmax(0,1fr) auto;grid-template-areas:"l r v" "b b b"}
.compact .l{font-size:12.5px}.compact .r{min-height:0;overflow:hidden;text-overflow:ellipsis;font-size:11px}
@media (prefers-reduced-motion:reduce){.b b{transition:none}}
</style>
