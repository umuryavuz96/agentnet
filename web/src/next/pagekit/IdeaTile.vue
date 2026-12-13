<script setup lang="ts" generic="C extends Card">
// One use of curated.json as a tile ("Answer my mail"): its name and the logos of its first four entries. The discovery window
// (Discover.vue) and the setup window's Connections tab (ConnectionsTab.vue) show it; a click opens the use's entries.
import type { Card } from "./discover";
import type { Idea } from "./ideas";

defineProps<{ idea: Pick<Idea<C>, "label" | "cards">; cur?: boolean }>();
const emit = defineEmits<{ open: [] }>();
defineSlots<{ mark(p: { card: C }): unknown }>();
</script>

<template>
  <button type="button" class="use" :class="{ cur }" :aria-pressed="cur ?? undefined" @click="emit('open')">
    <b>{{ idea.label }}</b>
    <span class="lg"><span v-for="c in idea.cards.slice(0, 4)" :key="c.id" class="tile"><slot name="mark" :card="c" /></span><span v-if="idea.cards.length > 4" class="more">+{{ idea.cards.length - 4 }}</span></span>
  </button>
</template>

<style scoped>
/* a first-level box of its window: 13 corner (--dw-r), 1 edge, 14 inside → its tiles take 7 (13 - 15 is under half of 13) */
.use{--an-r:var(--dw-r,13px);--an-inset:15px;box-sizing:border-box;display:flex;flex-direction:column;align-items:flex-start;justify-content:space-between;gap:12px;min-width:0;height:96px;padding:14px;border:0;border-radius:var(--an-r);text-align:left;background:var(--an-sx-card);box-shadow:inset 0 0 0 1px var(--an-sx-edge);cursor:pointer;transition:background var(--an-dur-hover),box-shadow var(--an-dur-hover)}
.use:hover{background:var(--an-sx-row-hover)}
.use:focus-visible{outline:0;box-shadow:inset 0 0 0 2px var(--an-sel)}
.use.cur{box-shadow:inset 0 0 0 2px var(--an-sel)}
.use b{max-width:100%;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:var(--an-font-sx-kb);color:var(--an-ink)}
.lg{display:flex;align-items:center;gap:6px}
.tile{flex:none;display:grid;place-items:center;width:28px;height:28px;border-radius:var(--an-r-in);background:var(--an-disc-tile);box-shadow:inset 0 0 0 1px var(--an-disc-tile-edge);color:var(--an-disc-tile-ink)}
.tile :deep(.logo.pic){--logo-r:4px;width:70% !important;height:70% !important;background:transparent}
.tile :deep(.logo.pic .icon){width:100%;height:100%}
.tile :deep(.letter){background:transparent;color:var(--an-disc-tile-ink)}
.more{font:var(--an-font-sx-sub);font-family:var(--an-mono);font-variant-numeric:tabular-nums;color:var(--an-sx-soft)}
@media (prefers-reduced-motion:reduce){.use{transition:none}}
</style>
