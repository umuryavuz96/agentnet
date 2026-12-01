<script setup lang="ts">
// A small grey chip (Chip in the Mac cards): the model family, or "Director".
defineProps<{ text: string }>();
</script>

<template><span class="chip">{{ text }}</span></template>

<style scoped>
.chip{display:inline-flex;align-items:center;height:20px;padding:0 8px;border-radius:999px;background:var(--an-ink-8);color:var(--an-muted);font:var(--an-font-pill);white-space:nowrap;flex:none}
</style>
