<script setup lang="ts">
// The compare mix of a frame or a work: match, differ, not built and not checked, as one bar split in that order (the board's
// skd-bar). "Not checked" is an outline, so a frame nobody compared reads as empty, not as grey. One component: the coverage
// row (CoverageRow, which has the legend) and each Flow node use it.
import { computed } from "vue";
import { mixOf, type MixCounts } from "../../works/pictures";

const props = defineProps<{ counts: MixCounts; thin?: boolean }>();
const parts = computed(() => mixOf(props.counts));
</script>

<template>
  <div :class="['mx', { thin }]">
    <div class="mx-bar" role="img" :aria-label="parts.map((p) => `${p.n} ${p.label}`).join(', ') || 'no elements'">
      <i v-for="p in parts" :key="p.key" :class="p.key" :style="{ flexGrow: p.n }" />
    </div>
  </div>
</template>

<style scoped>
.mx{min-width:0}
.mx-bar{display:flex;gap:2px;height:6px}
.thin .mx-bar{height:4px}
.mx-bar i{flex-basis:0;min-width:4px;border-radius:3px;background:var(--c)}
.match{--c:var(--on)}
.differ{--c:var(--pend)}
.missing,.unchecked{--c:color-mix(in srgb,var(--ink) 46%,transparent)}
.mx-bar i.unchecked{background:none;box-shadow:inset 0 0 0 1px var(--c)}
</style>
