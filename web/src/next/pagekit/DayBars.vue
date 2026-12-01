<script setup lang="ts">
// One bar per day on a fixed 0-100 scale, newest on the right.
import { tone } from "./scores";
defineProps<{ days: { day: string; score: number | null; jobs?: number }[] }>();
</script>

<template>
  <ol class="an-days">
    <li v-for="d in days" :key="d.day" :title="`${d.day}: ${d.score ?? '–'}${d.jobs != null ? `, ${d.jobs} jobs` : ''}`">
      <b class="an-num">{{ d.score == null ? "–" : Math.round(d.score) }}</b>
      <span><i :style="{ transform: `scaleY(${Math.max(0.02, (d.score ?? 0) / 100)})`, background: tone(d.score ?? 0) }" /></span>
      <small class="an-num">{{ d.day.slice(5) }}</small>
    </li>
  </ol>
</template>

<style scoped>
.an-days{display:flex;gap:6px;height:180px;flex:none;margin:0;padding:0;list-style:none}
li{display:flex;flex-direction:column;align-items:center;gap:4px;flex:1;min-width:0}
b,small{font:var(--an-font-chip);color:var(--an-muted);white-space:nowrap}
small{font-size:var(--an-text-micro)}
span{position:relative;flex:1;width:min(100%,28px)}
i{position:absolute;inset:0;border-radius:4px;opacity:.85;transform-origin:bottom;transition:transform var(--an-dur-bar) var(--an-ease-bar)}
</style>
