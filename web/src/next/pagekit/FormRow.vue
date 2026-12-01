<script setup lang="ts">
// A row of a grouped form: label (and a second line) on the left, value or control on the right. It wraps, never cut.
defineProps<{ label?: string; hint?: string; code?: string }>();
</script>

<template>
  <div class="an-fr">
    <div v-if="label || hint || code" class="l"><span v-if="label">{{ label }}</span><small v-if="hint">{{ hint }}</small><code v-if="code">{{ code }}</code></div>
    <div v-if="$slots.default" class="v"><slot /></div>
  </div>
</template>

<style scoped>
.an-fr{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px 14px;min-height:44px;padding:6px 0;font:var(--an-font-small)}
.an-fr+.an-fr{border-top:1px solid var(--an-ink-8)}
.l{display:flex;flex-direction:column;gap:2px;flex:1 1 180px;min-width:0}
small{font:var(--an-font-note);color:var(--an-muted)}
code{font:var(--an-font-chip);color:var(--an-muted);overflow-wrap:anywhere}
.v{display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-end;gap:8px;min-width:0;max-width:100%;margin-left:auto;text-align:right;overflow-wrap:anywhere}
</style>
