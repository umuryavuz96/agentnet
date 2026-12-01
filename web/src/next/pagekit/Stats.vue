<script setup lang="ts">
// A row of big figures with a label under each (the Mac app's StatCell row).
defineProps<{ items: { value: string; label: string; tone?: "ok" | "warn" | "bad" }[] }>();
</script>

<template>
  <dl class="an-stats">
    <div v-for="s in items" :key="s.label"><dt>{{ s.label }}</dt><dd class="an-num" :class="s.tone">{{ s.value }}</dd></div>
  </dl>
</template>

<style scoped>
.an-stats{display:flex;flex-wrap:wrap;row-gap:10px;margin:0}
.an-stats div{display:flex;flex-direction:column-reverse;flex:1 1 0;min-width:min-content;padding:0 12px;border-left:1px solid var(--an-ink-8)}
.an-stats div:first-child{padding-left:0;border-left:0}
dt{font:var(--an-font-note);color:var(--an-muted)}
dd{margin:0;font:var(--an-font-stat)}
dd.ok{color:var(--an-on)}dd.warn{color:var(--an-pend)}dd.bad{color:var(--an-bad)}
</style>
