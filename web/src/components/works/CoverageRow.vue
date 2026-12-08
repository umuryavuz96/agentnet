<script setup lang="ts">
// The coverage row of the Design tab (the owner's Pages board, skd-sum): the per cent, the line, the bar of the four states and a
// legend of toggles. One component for both levels (all frames, one frame). The parent holds which states are off and hides the
// frames or boxes that hold them.
import { computed } from "vue";
import MixBar from "./MixBar.vue";
import { coverageOf, type MixCounts, type MixKey } from "../../works/pictures";

const props = defineProps<{ counts: MixCounts; percent: number | null; frames?: { n: number; of: number }; off: ReadonlySet<MixKey>; group: string }>();
const emit = defineEmits<{ toggle: [MixKey] }>();
const row = computed(() => coverageOf(props.counts, props.percent, props.frames));
</script>

<template>
  <div :class="['cov', { all: frames }]">
    <p class="cov-pct"><b>{{ row.big }}</b><span>{{ row.line }}</span></p>
    <MixBar :counts="counts" />
    <div class="cov-leg" role="group" :aria-label="group">
      <button v-for="p in row.parts" :key="p.key" type="button" :class="['cov-lk', p.key]" :aria-pressed="!off.has(p.key)" @click="emit('toggle', p.key)"><i aria-hidden="true" />{{ p.n }} {{ p.label }}</button>
    </div>
  </div>
</template>

<style scoped>
/* values of the board's skd-sum, skd-pct, skd-leg, skd-lk and skd-g; no card around it. A narrow column wraps, nothing is cut. */
.cov{display:flex;flex-direction:column;gap:8px;min-width:0;min-height:72px}
.cov-pct{display:flex;flex-wrap:wrap;align-items:baseline;column-gap:10px;min-height:30px;margin:0}
.cov-pct b{font:700 26px/30px var(--body);letter-spacing:-.4px;font-variant-numeric:tabular-nums;white-space:nowrap;color:var(--ink)}
.cov-pct span{font:400 12.5px/18px var(--body);color:var(--muted)}
.cov.was .cov-pct b{color:color-mix(in srgb,var(--ink) 60%,transparent)}
.cov-leg{display:flex;flex-wrap:wrap;gap:2px;min-height:20px;margin-left:-4px}
.cov.all .cov-leg{column-gap:6px}
.cov-lk{display:inline-flex;align-items:center;gap:6px;height:20px;margin:0;padding:0 7px 0 4px;border:0;border-radius:4px;background:none;color:var(--ink);font:400 12px/20px var(--body);white-space:nowrap;cursor:pointer;transition:background-color .14s,opacity .14s}
.cov-lk:hover{background:color-mix(in srgb,var(--ink) 8%,transparent)}
.cov-lk[aria-pressed="false"]{opacity:.45}
.cov-lk:focus-visible{outline:2px solid var(--sel);outline-offset:1px}
.cov-lk i{flex:none;box-sizing:border-box;width:12px;height:10px;border-radius:2px;border:1.5px solid var(--c);background:color-mix(in srgb,var(--c) 13%,transparent)}
.match{--c:var(--on)}
.differ{--c:var(--pend)}
.missing,.unchecked{--c:color-mix(in srgb,var(--ink) 46%,transparent)}
.cov-lk.missing i{border-style:dashed}
.cov-lk.unchecked i{border-width:1px;background:none}
@media (prefers-reduced-motion:reduce){.cov-lk{transition:none}}
</style>
