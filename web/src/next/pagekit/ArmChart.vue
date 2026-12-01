<script setup lang="ts">
// A value per arm as dots joined by a line, on a fixed scale from 0; the grey band is the A/A noise.
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { plot } from "./evals";
const p = defineProps<{ title: string; values: (number | null)[]; labels: string[]; top: number; format: (v: number) => string; noise?: number | null; label: string }>();
const box = ref<HTMLElement | null>(null), w = ref(360), H = 136;
let ro: ResizeObserver | undefined;
onMounted(() => { ro = new ResizeObserver(([e]) => (w.value = Math.max(180, Math.round(e!.contentRect.width)))); ro.observe(box.value!); });
onBeforeUnmount(() => ro?.disconnect());
const g = computed(() => plot(p.values, p.labels, p.top, p.format, w.value, H, p.noise ?? null));
</script>

<template>
  <figure ref="box" class="an-arms">
    <figcaption>{{ title }}</figcaption>
    <svg :width="w" :height="H" role="img" :aria-label="label">
      <rect v-if="g.band" class="band" x="48" :width="w - 56" :y="g.band.y" :height="g.band.h" />
      <line class="grid" x1="48" :x2="w - 8" y1="18" y2="18" /><line class="grid" x1="48" :x2="w - 8" :y1="H - 18" :y2="H - 18" />
      <text x="42" y="22" text-anchor="end">{{ format(top) }}</text><text x="42" :y="H - 14" text-anchor="end">{{ format(0) }}</text>
      <polyline class="line" :points="g.points.map((q) => `${q.x},${q.y}`).join(' ')" />
      <g v-for="(q, i) in g.points" :key="i"><circle :cx="q.x" :cy="q.y" r="3.5" /><text :x="q.x" :y="q.y - 8" text-anchor="middle">{{ q.text }}</text><text :x="q.x" :y="H - 3" text-anchor="middle">{{ q.label }}</text></g>
    </svg>
  </figure>
</template>

<style scoped>
.an-arms{display:flex;flex-direction:column;gap:4px;flex:1;min-width:0;margin:0}
figcaption{font:var(--an-font-chart-title);color:var(--an-muted)}
svg{display:block;overflow:visible}
text{fill:var(--an-muted);font:var(--an-font-chip)}
.grid{stroke:var(--an-ink-8)}
.band{fill:var(--an-ink-8)}
.line{fill:none;stroke:var(--an-ink);stroke-width:2}
circle{fill:var(--an-ink)}
</style>
