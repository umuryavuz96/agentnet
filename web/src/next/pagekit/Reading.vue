<script setup lang="ts">
// The reading pane's parts: a head line, the body that alone scrolls, and an optional pinned foot (answer, buttons).
</script>

<template>
  <div class="an-read">
    <header v-if="$slots.head" class="head"><slot name="head" /></header>
    <div class="scroll" tabindex="0"><slot /></div>
    <footer v-if="$slots.foot" class="foot"><slot name="foot" /></footer>
  </div>
</template>

<style scoped>
.an-read{flex:1;display:flex;flex-direction:column;gap:14px;min-height:0;padding:16px}
.head{display:flex;align-items:center;gap:10px;min-width:0;font:var(--an-font-meta);color:var(--an-muted)}
.scroll{flex:1;min-height:0;overflow:auto;display:flex;flex-direction:column;gap:14px;padding-bottom:16px;mask-image:linear-gradient(var(--an-shade) calc(100% - 16px),transparent);overflow-wrap:anywhere;outline-offset:-2px}
.scroll>:deep(*){flex:none}
.foot{display:flex;flex-direction:column;gap:10px;min-width:0}
</style>
