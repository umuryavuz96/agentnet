<script setup lang="ts">
// The one maker's mark: a runtime declares it (src/runtime/types.ts Mark) and the API sends it. This draws the paths and names no maker.
// A path with no fill, or "currentColor", takes the text colour, so it reads in light and dark.
import type { Mark } from "../next/agents/agent";
defineProps<{ mark: Mark | null | undefined; size: number }>();
</script>

<template>
  <svg v-if="mark" class="vm" :style="{ width: `${size}px`, height: `${size}px` }" :viewBox="mark.viewBox" aria-hidden="true" focusable="false"><path v-for="(p, i) in mark.paths" :key="i" :d="p.d" :fill="p.fill ?? 'currentColor'" /></svg>
</template>

<style scoped>
.vm{flex:none;display:block}
</style>
