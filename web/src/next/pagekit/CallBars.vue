<script setup lang="ts">
// Calls per day, stacked: shown at new work below, agent searches on top. Heights move by transform only.
import { computed } from "vue";
import { labelled, shortDay } from "./trails";
const props = defineProps<{ days: { day: string; searches: number; injects: number }[] }>();
const max = computed(() => Math.max(1, ...props.days.map((d) => d.searches + d.injects)));
</script>

<template>
  <div class="an-calls">
    <div class="key"><span><i />Shown at new work</span><span><i class="s" />Agent searches</span><span class="max an-num">max {{ max.toLocaleString("en-GB") }}</span></div>
    <ol :aria-label="`Calls per day for ${days.length} days`">
      <li v-for="(d, n) in days" :key="d.day" :title="`${d.day}: ${d.injects} shown at new work, ${d.searches} searches`">
        <span>
          <i :style="{ transform: `scaleY(${d.injects / max})` }" />
          <i class="s" :style="{ transform: `translateY(${-(d.injects / max) * 100}%) scaleY(${d.searches / max})` }" />
        </span>
        <small class="an-num">{{ labelled(n, days.length) ? shortDay(d.day) : "" }}</small>
      </li>
    </ol>
  </div>
</template>

<style scoped>
.an-calls{display:flex;flex-direction:column;gap:6px;flex:1;min-height:90px}
.key{display:flex;gap:14px;font:var(--an-font-meta);color:var(--an-muted)}
.key span{display:flex;align-items:center;gap:6px}
.key i{width:9px;height:9px;border-radius:2px;background:color-mix(in srgb,var(--an-ink) 80%,transparent)}
.key i.s{background:var(--an-sel)}
.max{margin-left:auto}
ol{display:flex;gap:4px;flex:1;min-height:0;margin:0;padding:0;list-style:none}
li{display:flex;flex-direction:column;gap:4px;flex:1;min-width:0}
li span{position:relative;flex:1;margin:0 18%}
li i{position:absolute;inset:0;background:color-mix(in srgb,var(--an-ink) 80%,transparent);transform-origin:bottom;transition:transform var(--an-dur-bar) var(--an-ease-bar)}
li i.s{background:var(--an-sel)}
small{height:14px;display:flex;justify-content:center;font-size:var(--an-text-micro);line-height:14px;color:var(--an-muted);white-space:nowrap}
</style>
