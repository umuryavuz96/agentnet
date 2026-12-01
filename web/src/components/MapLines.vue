<script setup lang="ts">
// The 2D map's lines, drawn inside Vue Flow's transformed pane from the places the nodes are drawn at. It takes no props:
// the pane's own re-render on every camera move leaves it alone, and it renders only when a line really changes. Each path
// is memoised on its own values, so one agent's change patches that agent's line.
import { inject } from "vue";
import MapBeam from "./MapBeam.vue";
import { MAP } from "../mapCtx";

const { paths, ports, ghosts } = inject(MAP)!;
</script>

<template>
  <svg class="ffib" width="1" height="1" aria-hidden="true">
    <path v-for="p in paths" :key="p.key" v-memo="[p]" pathLength="1" :data-k="p.key" :data-up="p.up" :class="['fb', { tm: p.th != null, q: p.q }]" :style="p.th != null ? { '--th': p.th } : undefined" :d="p.d" />
    <path v-for="p in paths" :key="'h' + p.key" v-memo="[p.d, p.hot]" pathLength="1" :data-o="p.key" :class="['fbo', 'hot', { on: p.hot }]" :d="p.d" />
    <path v-for="p in paths" :key="'s' + p.key" v-memo="[p.d, p.sel]" pathLength="1" :data-o="p.key" :class="['fbo', 'sel', { on: p.sel }]" :d="p.d" />
    <circle v-for="q in ports" :key="q.k" v-memo="[q]" :data-k="q.k" :class="['fport', { tm: q.th != null }]" :style="q.th != null ? { '--th': q.th } : undefined" :cx="q.x" :cy="q.y" r="2.5" />
    <template v-for="q in ports" :key="'o' + q.k"><circle :data-o="q.k" :class="['fpo', 'hot', { on: q.hot }]" :cx="q.x" :cy="q.y" r="2.5" /><circle :data-o="q.k" :class="['fpo', 'sel', { on: q.sel }]" :cx="q.x" :cy="q.y" r="2.5" /></template>
    <path v-for="g in ghosts" :key="g.key" pathLength="1" :data-g="g.key" :class="['fb', 'gone', { tm: g.th != null }]" :style="g.th != null ? { '--th': g.th } : undefined" :d="g.d" />
    <MapBeam />
  </svg>
</template>

<style scoped>
.ffib{position:absolute;left:0;top:0;overflow:visible;pointer-events:none;z-index:1}
/* thin lines, round bends and ends; a team's lines take a pale step of its colour. Focus is an overlay that fades in, never a recolour. */
.fb{fill:none;stroke:var(--fiber);stroke-width:2;stroke-linecap:round;stroke-linejoin:round;transition:opacity .3s ease}
.fb.q{opacity:.45}
.fb.tm,.fport.tm{--tc:color-mix(in srgb,hsl(var(--th) var(--ts) var(--tl)) 62%,var(--cv))}
.fb.tm{stroke:var(--tc)}
.fbo{fill:none;stroke-width:2;stroke-linecap:round;stroke-linejoin:round;opacity:0;transition:opacity var(--hv-d) var(--hv-e)}
.fbo.hot{stroke:color-mix(in srgb,var(--ink) 75%,var(--cv))}.fbo.sel{stroke:var(--sel);stroke-width:2.5}
.fbo.on{opacity:1}
.fport{fill:var(--fiber)}
.fpo{opacity:0;transition:opacity var(--hv-d) var(--hv-e)}
.fpo.hot{fill:color-mix(in srgb,var(--ink) 75%,var(--cv))}.fpo.sel{fill:var(--sel)}
.fpo.on{opacity:1}
.fport.tm{fill:var(--tc)}
</style>
