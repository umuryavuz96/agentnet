<script setup lang="ts">
// A section of a grouped form (System Settings): icon and title, the rows in a rounded box, a note under it.
import Icon from "../../ui/Icon.vue";
import type { IconName } from "../../ui/icons";
defineProps<{ title: string; icon: IconName; danger?: boolean }>();
</script>

<template>
  <section class="an-fs" :class="{ danger }" :aria-label="title">
    <h2><Icon :name="icon" :size="13" />{{ title }}</h2>
    <div class="box"><slot /></div>
    <p v-if="$slots.note" class="note"><slot name="note" /></p>
  </section>
</template>

<style scoped>
.an-fs{display:flex;flex-direction:column;gap:6px;flex:none;min-width:0}
h2{display:flex;align-items:center;gap:7px;margin:0;padding:0 4px;font:var(--an-font-card-title);color:var(--an-muted)}
.danger h2{color:var(--an-bad)}
.box{display:flex;flex-direction:column;padding:2px 12px;border-radius:12px;background:var(--an-ink-6)}
.note{margin:0;padding:0 4px;font:var(--an-font-small);color:var(--an-muted)}
</style>
