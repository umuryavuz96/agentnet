<script setup lang="ts">
// A line's baseline over its jobs (line) with each job's reward (dots) on the fixed 1-5 scale; hover shows one job.
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { chartGeom, nearest, r1, type SeriesPoint } from "../../lines";
const p = defineProps<{ series: SeriesPoint[]; label: string }>();
const box = ref<HTMLElement | null>(null), w = ref(360), hover = ref(-1);
let ro: ResizeObserver | undefined;
onMounted(() => { ro = new ResizeObserver(([e]) => (w.value = Math.max(200, Math.round(e.contentRect.width)))); ro.observe(box.value!); });
onBeforeUnmount(() => ro?.disconnect());
const g = computed(() => chartGeom(p.series, w.value, 150));
const hp = computed(() => p.series[hover.value] ?? null);
const day = (t: number) => new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
function move(e: PointerEvent) { hover.value = nearest(g.value.xs, e.clientX - (e.currentTarget as SVGElement).getBoundingClientRect().left); }
</script>

<template>
  <figure ref="box" class="an-chart">
    <figcaption class="an-k-dim">{{ hp ? `Gen ${hp.gen} · ${day(hp.at)} · reward ${r1(hp.reward)} · baseline ${r1(hp.baseline)}` : "Line: baseline. Dots: each job's reward." }}</figcaption>
    <svg :width="g.w" :height="g.h" role="img" :aria-label="label" @pointermove="move" @pointerleave="hover = -1">
      <template v-for="t in g.ticks" :key="t"><line class="grid" :x1="g.x0" :x2="g.x1" :y1="g.yOf(t)" :y2="g.yOf(t)" /><text :x="g.x0 - 8" :y="g.yOf(t) + 4" text-anchor="end">{{ t }}</text></template>
      <text :x="g.x0" :y="g.h - 4">{{ day(series[0]!.at) }}</text>
      <text v-if="series.length > 1" :x="g.x1" :y="g.h - 4" text-anchor="end">{{ day(series[series.length - 1]!.at) }}</text>
      <line v-if="hp" class="cross" :x1="g.xs[hover]" :x2="g.xs[hover]" :y1="g.y1" :y2="g.y0" />
      <circle v-for="(s, i) in series" :key="i" class="dot" :cx="g.xs[i]" :cy="g.yOf(s.reward)" :r="i === hover ? 5 : 3" />
      <path class="line" :d="g.path" />
    </svg>
  </figure>
</template>

<style scoped>
.an-chart{display:flex;flex-direction:column;gap:6px;margin:0;min-width:0}
figcaption{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
svg{display:block}
text{fill:var(--an-muted);font:var(--an-font-meta)}
.grid{stroke:var(--an-ink-8)}
.cross{stroke:var(--an-ink-20)}
.dot{fill:var(--an-muted)}
.line{fill:none;stroke:var(--an-on);stroke-width:2}
</style>
