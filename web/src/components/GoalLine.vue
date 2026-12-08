<script setup lang="ts">
// The goal an agent works on, as one line: `G<n> <title>`. A lead that holds more shows `+<k>`; its tooltip lists them.
import { computed } from "vue";

const props = defineProps<{ held?: { goal: number; title: string }[] }>();
const name = (g: { goal: number; title: string }) => `G${g.goal} ${g.title}`;
const rest = computed(() => (props.held ?? []).slice(1));
</script>
<template>
  <span v-if="held?.length" class="gl" :title="name(held[0]!)">
    <span class="gt">{{ name(held[0]!) }}</span>
    <span v-if="rest.length" class="gm" :title="rest.map(name).join('\n')">+{{ rest.length }}</span>
  </span>
</template>
<style scoped>
.gl { display: flex; align-items: baseline; gap: 4px; min-width: 0; max-width: 100%; font-size: 11px; opacity: 0.7; white-space: nowrap; }
.gt { overflow: hidden; text-overflow: ellipsis; min-width: 0; }
.gm { flex: none; }
</style>
