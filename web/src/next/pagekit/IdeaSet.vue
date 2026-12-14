<script setup lang="ts" generic="C extends Card">
// One starter set of curated.json as a card: the logos, its name, its line, each entry's name with a tick when it is on, and one
// button for all of it. The discovery window (Discover.vue) and the setup window's Connections tab (ConnectionsTab.vue) show it;
// a click on the card opens the set's entries, the button does the page's one step for every entry that is not on yet.
import Icon from "../../ui/Icon.vue";
import type { Card } from "./discover";
import type { Idea } from "./ideas";

defineProps<{
  idea: Pick<Idea<C>, "label" | "about" | "cards">; on: (c: C) => boolean;
  /** the button's text, and whether there is nothing left for it to do */ act: string; done: boolean; cur?: boolean;
}>();
const emit = defineEmits<{ open: []; act: [] }>();
defineSlots<{ mark(p: { card: C }): unknown }>();
</script>

<template>
  <div class="set" :class="{ cur }" role="button" tabindex="0" :aria-pressed="cur ?? undefined" @click="emit('open')" @keydown.enter.self="emit('open')">
    <span class="lg"><span v-for="c in idea.cards.slice(0, 5)" :key="c.id" class="tile"><slot name="mark" :card="c" /></span></span>
    <b>{{ idea.label }}</b>
    <span class="ab">{{ idea.about }}</span>
    <span class="nm"><span v-for="c in idea.cards" :key="c.id" :class="{ ok: on(c) }"><Icon v-if="on(c)" name="check" :size="12" />{{ c.label }}</span></span>
    <button type="button" class="sx-b act" :class="{ pri: !done }" :disabled="done" @click.stop="emit('act')">{{ act }}</button>
  </div>
</template>

<style scoped>
/* a first-level box of its window: 13 corner (--dw-r), 1 edge, 16 inside → tiles and button take 7 */
.set{--an-r:var(--dw-r,13px);--an-inset:17px;box-sizing:border-box;display:flex;flex-direction:column;align-items:flex-start;gap:8px;min-width:0;min-height:232px;padding:16px;border-radius:var(--an-r);background:var(--an-sx-card);box-shadow:inset 0 0 0 1px var(--an-sx-edge);cursor:pointer;outline:0;transition:background var(--an-dur-hover),box-shadow var(--an-dur-hover)}
.set:hover{background:var(--an-sx-row-hover)}
.set:focus-visible,.set.cur{box-shadow:inset 0 0 0 2px var(--an-sel)}
.lg{display:flex;align-items:center;gap:8px;margin-bottom:4px}
.tile{flex:none;display:grid;place-items:center;width:40px;height:40px;border-radius:var(--an-r-in);background:var(--an-disc-tile);box-shadow:inset 0 0 0 1px var(--an-disc-tile-edge);color:var(--an-disc-tile-ink)}
.tile :deep(.logo.pic){--logo-r:5px;width:70% !important;height:70% !important;background:transparent}
.tile :deep(.logo.pic .icon){width:100%;height:100%}
.tile :deep(.letter){background:transparent;color:var(--an-disc-tile-ink)}
b{font:var(--an-font-sx-kb);color:var(--an-ink)}
/* the set's line shows whole (curated.json: at most 90 characters); the card grows, never the line shrinks */
.ab{flex:none;margin:0;font:var(--an-font-sx-sub);color:var(--an-sx-soft)}
.nm{display:flex;flex-wrap:wrap;gap:4px 10px;font:var(--an-font-sx-sub);color:var(--an-ink)}
.nm span{display:inline-flex;align-items:center;gap:3px}
.nm .ok{color:var(--an-ok)}
/* inside the card (13, 1 edge, 16 inside) the button takes 7; it wins over a window's rule for its free buttons */
.set .sx-b.act{margin-top:auto;height:32px;border-radius:var(--an-r-in)}
/* the main button in any window, also outside an .sx page */
.set .sx-b.act.pri{background:var(--an-ink);color:var(--an-bg)}
@media (prefers-reduced-motion:reduce){.set{transition:none}}
</style>
