<script setup lang="ts">
// A label / value row of a details list (Theme.swift DetailRow): 36 high, a hairline on top (ink 6 %), 13.5 text.
defineProps<{ label: string }>();
</script>

<template>
  <div class="an-dr"><span class="l">{{ label }}</span><span class="v"><slot /></span></div>
</template>

<style scoped>
.an-dr{display:flex;align-items:center;gap:8px;min-height:36px;border-top:1px solid var(--an-ink-6);font:var(--an-font-cell)}
.l{color:var(--an-muted);flex:none}
.v{margin-left:auto;min-width:0;text-align:right;overflow-wrap:anywhere}
</style>
