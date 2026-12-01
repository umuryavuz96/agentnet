<script setup lang="ts">
// A glass capsule group of buttons (Theme.swift Caps): 36 high, 4 side pad, items 2 apart. Put CapButton inside.
</script>

<template>
  <div class="an-caps an-glass an-glass-pill" role="group"><slot /></div>
</template>

<style scoped>
.an-caps{display:inline-flex;align-items:center;gap:2px;height:36px;padding:0 4px;flex:none}
</style>
