<script setup lang="ts">
// State pill (Theme.swift StatePill): 22 high, pad 9, 11.5 semibold, dot 6, the colour at 13 %.
// tone picks a token colour (Tones.swift): ok on, warn pend, bad bad, info sel, lock lock, neutral muted.
import { computed } from "vue";
const p = withDefaults(defineProps<{ tone?: "ok" | "warn" | "bad" | "info" | "lock" | "neutral"; dot?: boolean }>(), { tone: "neutral", dot: true });
const color = computed(() => ({ ok: "var(--an-on)", warn: "var(--an-pend)", bad: "var(--an-bad)", info: "var(--an-sel)", lock: "var(--an-lock)", neutral: "var(--an-muted)" })[p.tone]);
</script>

<template>
  <span class="an-pill" :style="{ '--c': color }"><i v-if="dot" /><slot /></span>
</template>

<style scoped>
.an-pill{display:inline-flex;align-items:center;gap:6px;height:22px;padding:0 9px;border-radius:999px;background:color-mix(in srgb,var(--c) 13%,transparent);color:var(--c);font:var(--an-font-pill);white-space:nowrap;flex:none}
.an-pill i{width:6px;height:6px;border-radius:50%;background:currentColor}
</style>
