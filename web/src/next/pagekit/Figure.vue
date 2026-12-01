<script setup lang="ts">
// A card's big figure with its words beside it (the Mac app's AN.Fonts.big + unit).
defineProps<{ value: string | number; bad?: boolean }>();
</script>

<template>
  <p class="an-figure"><b class="an-num" :class="{ bad }">{{ value }}</b><span><slot /></span></p>
</template>

<style scoped>
.an-figure{display:flex;align-items:baseline;flex-wrap:wrap;gap:8px;margin:0}
b{font:var(--an-font-big);white-space:nowrap}
b.bad{color:var(--an-bad)}
span{min-width:0;font:600 13px/1.3 var(--an-sans);color:var(--an-muted)} /* AN.Fonts.unit, Theme.swift:131 */
</style>
