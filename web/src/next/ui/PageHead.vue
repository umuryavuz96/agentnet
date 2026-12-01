<script setup lang="ts">
// The page head row (Theme.swift PageHead): 60 high, title 26 bold tracking -0.26, a summary (figures in mono via
// <b class="an-num">) in muted 14, actions at the right 10 apart. A narrow page drops the summary rather than cutting it.
import { onBeforeUnmount, onMounted, ref } from "vue";
defineProps<{ title: string }>();
const row = ref<HTMLElement | null>(null);
const hideSummary = ref(false);
let ro: ResizeObserver | undefined;
onMounted(() => {
  ro = new ResizeObserver(() => {
    const r = row.value; if (!r) return;
    hideSummary.value = false;
    requestAnimationFrame(() => { if (r.scrollWidth > r.clientWidth + 1) hideSummary.value = true; });
  });
  ro.observe(row.value!);
});
onBeforeUnmount(() => ro?.disconnect());
</script>

<template>
  <header ref="row" class="an-ph">
    <h1>{{ title }}</h1>
    <p v-if="$slots.summary && !hideSummary" class="sum"><slot name="summary" /></p>
    <div class="acts"><slot name="actions" /></div>
  </header>
</template>

<style scoped>
.an-ph{display:flex;align-items:center;gap:14px;height:var(--an-space-toolbar);min-width:0;flex:none;overflow:hidden}
h1{margin:0;font:var(--an-font-title);letter-spacing:var(--an-track-title);color:var(--an-ink);white-space:nowrap}
.sum{margin:0;font:var(--an-font-summary);color:var(--an-muted);white-space:nowrap}
.sum :deep(b){font:var(--an-font-summary-fig);color:var(--an-ink)}
.acts{display:flex;align-items:center;gap:10px;margin-left:auto;flex:none}
</style>
