<script setup lang="ts">
// The mode ladder: normal, careful, eco, reserve as segments as wide as their share of the week, with the usage mark.
import { computed } from "vue";
import { modeSteps, type Mode } from "./routing";
const props = defineProps<{ mode: Mode }>();
const steps = computed(() => modeSteps(props.mode));
const text = computed(() => { const t = props.mode.thresholds; return `${Math.round(props.mode.usagePct)} percent used, mode ${props.mode.mode}; careful from ${t.careful}, eco from ${t.eco}, reserve from ${t.reserve}`; });
</script>

<template>
  <div class="an-track" role="meter" aria-label="Usage and routing mode" aria-valuemin="0" aria-valuemax="100" :aria-valuenow="Math.round(mode.usagePct)" :aria-valuetext="text">
    <div v-for="s in steps" :key="s.k" :class="{ on: s.k === mode.mode, last: s.k === 'reserve' }" :style="{ flexGrow: s.w }">
      <i><span v-if="s.fill > 0 && s.fill < 1" :style="{ left: s.fill * 100 + '%' }" /></i>
      <b>{{ s.k }}</b><small class="an-num">from {{ s.from }}%</small>
    </div>
  </div>
</template>

<style scoped>
.an-track{display:flex;gap:3px;padding-top:4px}
.an-track>div{display:flex;flex-direction:column;gap:4px;flex-basis:0;min-width:58px} /* RoutingScreen.swift segmentWidths: "from 30%" stays on one line */
i{position:relative;height:10px;border-radius:999px;background:var(--an-muted)}
.last i{background:var(--an-track)}
.on i{background:var(--an-pend)}
i span{position:absolute;top:-4px;width:2px;height:18px;margin-left:-1px;border-radius:1px;background:var(--an-ink)}
b{font:var(--an-font-mode);color:var(--an-muted);text-transform:capitalize}
.on b{color:var(--an-ink)}
small{font:var(--an-font-chip);color:var(--an-muted);white-space:nowrap}
</style>
