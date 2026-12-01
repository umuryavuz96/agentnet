<script setup lang="ts">
// A glass card (Theme.swift GlassCard + CardHead): pad 16, gap 10, r14. With a title it draws the card head: icon 13 +
// title 13/600 muted, a note at the right (slot "note"). The body is the default slot. flush: no padding (a table).
import Icon from "../../ui/Icon.vue";
import type { IconName } from "../../ui/icons";
defineProps<{ title?: string; icon?: IconName; flush?: boolean }>();
</script>

<template>
  <section class="an-card an-glass" :class="{ flush }">
    <header v-if="title" class="head"><Icon v-if="icon" :name="icon" :size="13" /><h2>{{ title }}</h2><slot name="count" /><span class="note"><slot name="note" /></span></header>
    <slot />
  </section>
</template>

<style scoped>
.an-card{display:flex;flex-direction:column;gap:var(--an-space-inner);min-width:0;min-height:0;padding:var(--an-space-card-pad);border-radius:var(--an-radius-card)}
.an-card.flush{padding:0;gap:0}
.an-card.flush .head{padding:16px 16px 6px}
.head{display:flex;align-items:center;gap:8px;min-width:0;color:var(--an-muted)}
h2{margin:0;font:var(--an-font-card-title);white-space:nowrap}
.note{margin-left:auto;font:var(--an-font-note);min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
</style>
