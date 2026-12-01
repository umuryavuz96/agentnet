<script setup lang="ts">
// A list beside its reading pane (Mail's preview): the list takes what is left, the pane min(max, max(min, share * w))
// (pane.ts). The widths follow the page box, never the picked row, so a selection never resizes them.
import { onBeforeUnmount, onMounted, ref } from "vue";
import { paneWidth, type PaneSpec } from "./pane";
defineProps<{ spec: PaneSpec }>();
const root = ref<HTMLElement | null>(null);
const width = ref(1100);
let ro: ResizeObserver | undefined;
onMounted(() => { ro = new ResizeObserver(([e]) => (width.value = e.contentRect.width)); ro.observe(root.value!); });
onBeforeUnmount(() => ro?.disconnect());
</script>

<template>
  <div ref="root" class="an-split">
    <div class="list"><slot /></div>
    <aside class="pane an-glass" :style="{ width: paneWidth(width, spec) + 'px' }"><slot name="pane" /></aside>
  </div>
</template>

<style scoped>
.an-split{display:flex;gap:var(--an-space-gap);flex:1;min-height:0;min-width:0}
.list{flex:1;min-width:0;min-height:0;display:flex;flex-direction:column;gap:var(--an-space-inner)}
.pane{flex:none;min-height:0;display:flex;flex-direction:column;overflow:hidden}
</style>
