<script setup lang="ts">
// Map settings (AGENT-1024). Auto placement on: today's layout (a card dragged by hand stays). Off: the map moves no card.
// Switching it on again forgets the hand places, so the whole map is laid out as before.
import { ref } from "vue";
import AnButton from "../next/ui/AnButton.vue";
import Popover from "../next/ui/Popover.vue";
import Switch from "../next/ui/Switch.vue";
import { mapPrefs, saveMapPrefs } from "../mapPlaces";

const open = ref(false), anchor = ref<HTMLElement | null>(null);
const set = (on: boolean) => saveMapPrefs(on ? { auto: true, reset: true } : { auto: false });
</script>

<template>
  <span ref="anchor" class="ms"><AnButton small icon="settings" aria-label="Map settings" aria-haspopup="dialog" :aria-expanded="open" @click="open = !open"><span class="sl">Map settings</span></AnButton></span>
  <Popover :open="open" :anchor="anchor" label="Map settings" :width="280" @close="open = false">
    <div class="ms-row"><span><b>Auto placement</b><small>{{ mapPrefs.auto ? "The map arranges the cards." : "Cards stay where you put them." }}</small></span><Switch :model-value="mapPrefs.auto" label="Auto placement" @update:model-value="set" /></div>
  </Popover>
</template>

<style scoped>
.ms{display:inline-flex}
.ms-row{display:flex;align-items:center;gap:12px;padding:8px 10px}
.ms-row > span{flex:1;display:grid;gap:2px}
.ms-row b{font-size:13px}
.ms-row small{color:var(--muted);font-size:12px;min-height:2.8em}
</style>
