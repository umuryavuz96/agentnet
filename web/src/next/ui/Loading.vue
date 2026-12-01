<script setup lang="ts">
// Loading state: grey bars where rows will land (rows), so a table never flashes empty. Opacity pulse only, still under
// Reduce Motion. inline: a small spinner for a button or a line.
defineProps<{ rows?: number; inline?: boolean }>();
</script>

<template>
  <span v-if="inline" class="spin" role="status" aria-label="Loading" />
  <div v-else class="an-load" role="status" aria-label="Loading"><i v-for="n in rows ?? 4" :key="n" :style="{ width: n % 3 === 0 ? '62%' : n % 2 ? '100%' : '84%' }" /></div>
</template>

<style scoped>
.an-load{display:grid;gap:14px;padding:14px 16px}
.an-load i{display:block;height:12px;border-radius:6px;background:var(--an-ink-8);animation:p 1.4s ease-in-out infinite}
@keyframes p{50%{opacity:.45}}
.spin{display:inline-block;width:14px;height:14px;border-radius:50%;border:2px solid var(--an-ink-18);border-top-color:var(--an-ink);animation:r .8s linear infinite;flex:none}
@keyframes r{to{transform:rotate(1turn)}}
@media (prefers-reduced-motion:reduce){.an-load i{animation:none}.spin{animation-duration:2.4s}}
</style>
