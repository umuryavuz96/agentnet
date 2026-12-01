<script setup lang="ts">
// Empty state: an icon, one line that says what is missing, an optional hint and an action slot. Centred in its box.
import Icon from "../../ui/Icon.vue";
import type { IconName } from "../../ui/icons";
defineProps<{ title: string; hint?: string; icon?: IconName }>();
</script>

<template>
  <div class="an-empty" role="status">
    <Icon v-if="icon" :name="icon" :size="28" />
    <p class="t">{{ title }}</p>
    <p v-if="hint" class="h">{{ hint }}</p>
    <slot />
  </div>
</template>

<style scoped>
.an-empty{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;flex:1;min-height:120px;padding:24px;text-align:center;color:var(--an-muted)}
.t{margin:0;font:var(--an-font-card-title-lg);color:var(--an-ink)}
.h{margin:0;max-width:460px;font:var(--an-font-small)}
</style>
