<script setup lang="ts">
// Count badge (Theme.swift CountBadge, Sidebar.swift NeedBadge): mono 11, min 18. Quiet = ink 9 % with muted text;
// hot = amber pend fill with needInk text (it waits for the owner).
defineProps<{ text: string; hot?: boolean }>();
</script>

<template>
  <span class="an-cnt an-num" :class="{ hot }">{{ text }}</span>
</template>

<style scoped>
.an-cnt{display:inline-flex;align-items:center;justify-content:center;min-width:18px;height:18px;padding:0 6px;border-radius:999px;background:var(--an-ink-9);color:var(--an-muted);font:var(--an-font-badge);font-weight:600;flex:none}
.an-cnt.hot{padding:0 5px;background:var(--an-pend);color:var(--an-need-ink);font-weight:700}
</style>
