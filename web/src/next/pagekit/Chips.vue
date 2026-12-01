<script setup lang="ts">
// Small mono chips that wrap.
defineProps<{ items: string[]; column?: boolean }>();
</script>

<template>
  <div class="an-chips" :class="{ column }"><code v-for="i in items" :key="i">{{ i }}</code></div>
</template>

<style scoped>
.an-chips{display:flex;flex-wrap:wrap;gap:6px}
.an-chips.column{flex-direction:column;align-items:flex-start}
code{padding:3px 8px;border-radius:6px;background:var(--an-ink-8);font:var(--an-font-chip);overflow-wrap:anywhere}
</style>
