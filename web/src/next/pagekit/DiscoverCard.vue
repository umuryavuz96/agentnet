<script setup lang="ts">
// One entry of the discovery window (Discover.vue): its logo on a light tile, its name, one or two lines, and + or the "on" word
// ("Connected", "Added"). A click on the card opens the entry in the window; + starts the next step at once. One height for every
// card, so a grid never moves when an entry gets connected.
import Icon from "../../ui/Icon.vue";
import type { Card } from "./discover";

defineProps<{ card: Card; on: boolean; onWord: string; plus: string; line?: string; at?: boolean; optId?: string }>();
const emit = defineEmits<{ open: []; plus: [] }>();
defineSlots<{ mark(): unknown }>();
</script>

<template>
  <div :id="optId" class="dc" :class="{ at }" role="option" :aria-selected="at || undefined" tabindex="-1" @click="emit('open')">
    <span class="tile"><slot name="mark" /></span>
    <span class="tx">
      <b>{{ card.label }}</b>
      <span class="ab">{{ line ?? card.about }}</span>
    </span>
    <span v-if="on" class="stc ok on">{{ onWord }}</span>
    <button v-else type="button" class="pl" :aria-label="`${plus} ${card.label}`" :title="`${plus} ${card.label}`" @click.stop="emit('plus')"><Icon name="plus" :size="16" /></button>
  </div>
</template>

<style scoped>
/* card: 13 corner (the window's first level, Discover.vue --dw-r), 1 edge, 14 inside → its tile and + take 7 (13 - 1 - 14 is under half of 13) */
.dc{--an-r:var(--dw-r,13px);--an-inset:15px;position:relative;box-sizing:border-box;display:flex;align-items:center;gap:12px;min-height:84px;padding:14px;border-radius:var(--an-r);background:var(--an-sx-card);box-shadow:inset 0 0 0 1px var(--an-sx-edge);cursor:pointer;outline:0;transition:background var(--an-dur-hover),box-shadow var(--an-dur-hover)}
.dc:hover{background:var(--an-sx-row-hover)}
.dc.at{box-shadow:inset 0 0 0 2px var(--an-sel)}
/* the logo stands on a light tile in both themes, so a one-colour mark in its brand colour reads */
.tile{flex:none;display:grid;place-items:center;width:44px;height:44px;border-radius:var(--an-r-in);background:var(--an-disc-tile);box-shadow:inset 0 0 0 1px var(--an-disc-tile-edge);color:var(--an-disc-tile-ink)}
/* a maker's icon (Logo.vue .pic): the tile is its one plate, the icon 70 % of it; Logo's own plate (dark theme) is not drawn again */
.tile :deep(.logo.pic){--logo-r:5px;width:70% !important;height:70% !important;background:transparent}
.tile :deep(.logo.pic .icon){width:100%;height:100%}
.tile :deep(.letter){border-radius:var(--an-r-in2,6px);background:transparent;color:var(--an-disc-tile-ink);font:var(--an-font-disc-letter)}
.tx{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}
/* a long name wraps: it is never cut */
.tx b{font:var(--an-font-sx-kb);color:var(--an-ink);overflow-wrap:anywhere}
/* four lines: the longest line of the lists (110 characters, an identity) shows whole; a row of cards takes its tallest card */
.ab{display:-webkit-box;overflow:hidden;-webkit-line-clamp:4;-webkit-box-orient:vertical;font:var(--an-font-sx-sub);color:var(--an-sx-soft)}
.pl{flex:none;display:grid;place-items:center;width:32px;height:32px;padding:0;border:0;border-radius:var(--an-r-in);background:var(--an-sx-fill-2);color:var(--an-ink);cursor:pointer;transition:background var(--an-dur-hover),transform var(--an-dur-hover)}
.pl:hover{background:var(--an-sx-fill-hover)}
.pl:active{transform:scale(var(--an-press))}
.on{flex:none;border-radius:var(--an-r-in)}
@media (prefers-reduced-motion:reduce){.dc,.pl{transition:none}}
</style>
