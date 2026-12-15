<script setup lang="ts">
// A person's tile (canvas DotTile, still): a 3x3 dot pattern in a hue, for a ticket's assignee. An agent's own mark is the maker's logo
// mark (next/pagekit/AgentMark.vue).
import { computed } from "vue";

const props = withDefaults(defineProps<{ hue?: number; pattern?: string }>(), { hue: 307, pattern: "111101111" });
const dots = computed(() => Array.from({ length: 9 }, (_, i) => props.pattern[i] === "1"));
</script>

<template>
  <span class="dt" :style="{ '--dt-h': hue }" aria-hidden="true">
    <span class="g"><i v-for="(on, i) in dots" :key="i" :class="{ on }" /></span>
  </span>
</template>

<style scoped>
.dt{--dt-ac:hsl(var(--dt-h) 78% 62%);--dt-hair:rgba(255,255,255,.1);box-sizing:border-box;flex:none;width:20px;height:20px;border-radius:6px;display:grid;place-items:center;
  background:color-mix(in srgb,var(--dt-ac) 10%,var(--card,var(--panel)));box-shadow:inset 0 0 0 .75px var(--dt-hair),inset 0 1px 0 rgba(255,255,255,.08),0 1px 2px rgba(0,0,0,.45),0 6px 12px -5px rgba(0,0,0,.5),0 9px 14px -8px color-mix(in srgb,var(--dt-ac) 55%,transparent)}
:root[data-theme="light"] .dt{--dt-ac:hsl(var(--dt-h) 78% 52%);--dt-hair:rgba(0,0,0,.09);box-shadow:inset 0 0 0 .75px var(--dt-hair),0 1px 2px rgba(22,22,26,.08),0 6px 12px -5px rgba(22,22,26,.14),0 9px 14px -8px color-mix(in srgb,var(--dt-ac) 45%,transparent)}
.g{display:grid;grid-template-columns:repeat(3,2.5px);gap:1.5px}
.g i{width:2.5px;height:2.5px;border-radius:1.2px;background:var(--dt-ac);opacity:.16}
.g i.on{opacity:.55}
</style>
