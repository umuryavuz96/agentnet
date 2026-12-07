<script setup lang="ts" generic="T extends { name: string; kids: T[] }">
// The one indented tree: rows under their boss, joined by lines. Lists nest, so a line runs from the boss
// to each report at any depth. The row itself is the slot.
defineProps<{ items: T[]; label?: string }>();
defineSlots<{ default(p: { item: T }): unknown }>();
</script>

<template>
  <ul class="tl" :aria-label="label">
    <li v-for="item in items" :key="item.name">
      <slot :item="item" />
      <TreeList v-if="item.kids.length" :items="item.kids">
        <template #default="p"><slot :item="p.item" /></template>
      </TreeList>
    </li>
  </ul>
</template>

<style scoped>
.tl{--tl-gap:6px;--tl-in:16px;--tl-at:21px;--tl-line:1.5px solid color-mix(in srgb,var(--ink) 28%,transparent);list-style:none;margin:0;padding:0;display:grid;grid-template-columns:minmax(0,1fr);gap:var(--tl-gap)}
.tl .tl{margin-top:var(--tl-gap);padding-left:var(--tl-in)}
.tl li{position:relative;min-width:0}
/* elbow: from the row above (over the gap) down to this row's name line */
.tl .tl > li::before{content:"";position:absolute;left:-9px;top:calc(-1 * var(--tl-gap));width:8px;height:calc(var(--tl-gap) + var(--tl-at));border-left:var(--tl-line);border-bottom:var(--tl-line);border-radius:0 0 0 6px}
/* the line goes on past this row and its reports to the next sibling */
.tl .tl > li:not(:last-child)::after{content:"";position:absolute;left:-9px;top:calc(var(--tl-at) - 6px);bottom:calc(-1 * var(--tl-gap));border-left:var(--tl-line)}
</style>
