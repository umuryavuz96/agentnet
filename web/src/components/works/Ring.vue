<script setup lang="ts">
// The Works list's progress ring (board ".wk-ring"): a 14 px track and the done part, 0 to 100. The number beside it is the caller's.
defineProps<{ value: number }>();
</script>

<template>
  <svg class="wk-ring" viewBox="0 0 16 16" aria-hidden="true"><circle class="tk" cx="8" cy="8" r="6" /><circle class="vl" cx="8" cy="8" r="6" pathLength="100" :stroke-dasharray="`${Math.round(value)} 100`" /></svg>
</template>
