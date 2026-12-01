<script setup lang="ts">
// The week meter (bar 10 high) with the routing mode marks and their labels under it.
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import Bar from "../ui/Bar.vue";
import { MARK_CHAR, markLefts, markTexts } from "./usage";

const p = defineProps<{ pct: number; color: string; marks: { name: string; at: number }[]; label: string }>();
const box = ref<HTMLElement | null>(null), w = ref(300);
let ro: ResizeObserver | undefined;
onMounted(() => { ro = new ResizeObserver(([e]) => (w.value = e.contentRect.width)); ro.observe(box.value!); });
onBeforeUnmount(() => ro?.disconnect());
const placed = computed(() => {
  const text = markTexts(p.marks, w.value);
  const lefts = markLefts(p.marks.map((m) => (w.value * m.at) / 100), text.map((t) => t.length * MARK_CHAR), w.value);
  return p.marks.map((m, i) => ({ ...m, text: text[i], left: lefts[i] }));
});
</script>

<template>
  <div ref="box" class="an-week">
    <Bar :value="pct / 100" :color="color" :height="10" :label="label" />
    <template v-for="m in placed" :key="m.name"><i :style="{ left: m.at + '%' }" /><span :style="{ left: m.left + 'px' }">{{ m.text }}</span></template>
  </div>
</template>

<style scoped>
.an-week{position:relative;padding-bottom:22px}
i{position:absolute;top:-3px;width:1.5px;height:16px;margin-left:-.75px;background:color-mix(in srgb,var(--an-ink) 55%,transparent)}
span{position:absolute;top:18px;font:var(--an-font-chip);color:var(--an-muted);white-space:nowrap}
</style>
