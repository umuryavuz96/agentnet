<script setup lang="ts">
// Thin bar (Theme.swift ANBar): track ink 9 %, fill in a colour, 6 (or 4) high. value 0..1. Grows by transform.
withDefaults(defineProps<{ value: number; color?: string; height?: number; label?: string }>(), { color: "var(--an-ink)", height: 6 });
</script>

<template>
  <div class="an-bar" :style="{ height: height + 'px' }" role="meter" :aria-valuenow="Math.round(Math.max(0, Math.min(1, value)) * 100)" aria-valuemin="0" aria-valuemax="100" :aria-label="label">
    <i :style="{ background: color, transform: `scaleX(${Math.max(0, Math.min(1, value))})` }" />
  </div>
</template>

<style scoped>
.an-bar{position:relative;width:100%;border-radius:999px;background:var(--an-ink-9);overflow:hidden}
.an-bar i{position:absolute;inset:0;border-radius:999px;transform-origin:left;transition:transform var(--an-dur-bar) var(--an-ease-bar)}
</style>
