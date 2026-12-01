<script setup lang="ts">
// The mark of a hook (design ".hk-z"): a filled bolt in the colour of its line.
defineProps<{ size?: number }>();
</script>

<template>
  <svg :width="size ?? 13" :height="size ?? 13" viewBox="0 0 24 24" aria-hidden="true"><path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z" /></svg>
</template>

<style scoped>
svg{flex:none;fill:currentColor}
</style>
