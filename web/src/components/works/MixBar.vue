<script setup lang="ts">
// The compare mix of a frame or a work (design page 10, S15-S17): match, differ, not built and not compared, as one bar split
// in that order, with an optional legend. "Not compared" is an outline, so a frame nobody compared reads as empty, not as grey.
// One component: the Design tab's hero, each print and the frame tile use it.
import { computed } from "vue";
import { mixOf, type MixCounts } from "../../works/pictures";

const props = defineProps<{ counts: MixCounts; legend?: boolean; thin?: boolean }>();
const parts = computed(() => mixOf(props.counts));
</script>

<template>
  <div :class="['mx', { thin }]">
    <div class="mx-bar" role="img" :aria-label="parts.map((p) => `${p.n} ${p.label}`).join(', ') || 'no elements'">
      <i v-for="p in parts" :key="p.key" :class="p.key" :style="{ flexGrow: p.n }" />
    </div>
    <p v-if="legend" class="mx-lg"><span v-for="p in parts" :key="p.key" :class="p.key"><i aria-hidden="true" />{{ p.n }} {{ p.label }}</span></p>
  </div>
</template>

<style scoped>
.mx{display:flex;flex-direction:column;gap:12px;min-width:0}
.mx-bar{display:flex;gap:3px;height:6px}
.thin .mx-bar{height:4px;gap:2px}
.mx-bar i{flex-basis:0;min-width:4px;border-radius:3px}
.match{--c:var(--on)}
.differ{--c:var(--pend)}
.missing{--c:color-mix(in srgb,var(--ink) 38%,transparent)}
.mx-bar i{background:var(--c)}
.mx-bar i.unchecked{background:none;box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--ink) 30%,transparent)}
.mx-lg{display:flex;flex-wrap:wrap;gap:6px 16px;margin:0;font:500 12.5px/16px var(--body);color:var(--muted)}
.mx-lg span{display:inline-flex;align-items:center;gap:6px}
.mx-lg i{width:7px;height:7px;border-radius:2px;background:var(--c)}
.mx-lg .unchecked i{background:none;box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--ink) 40%,transparent)}
</style>
