<script setup lang="ts">
// The message light: two paths and their gradient. The map moves them outside Vue, frame by frame.
import { inject } from "vue";
import { MAP } from "../mapCtx";

const { beamD, beamCol, beamEls } = inject(MAP)!;
</script>

<template>
  <g v-if="beamD" class="beam" :style="{ '--k': beamCol }">
    <defs><linearGradient id="fm-beam" :ref="(e) => { beamEls.grad = e as SVGLinearGradientElement | null; }" gradientUnits="userSpaceOnUse"><stop offset="0" class="b0" /><stop offset=".55" class="b1" /><stop offset="1" class="b2" /></linearGradient></defs>
    <path :ref="(e) => { beamEls.tailB = e as SVGPathElement | null; }" class="bt soft" :d="beamD" stroke="url(#fm-beam)" stroke-dasharray="0 9999" style="opacity:0" />
    <path :ref="(e) => { beamEls.tailA = e as SVGPathElement | null; }" class="bt" :d="beamD" stroke="url(#fm-beam)" stroke-dasharray="0 9999" style="opacity:0" />
  </g>
</template>

<style scoped>
/* a message: one beam in its kind's colour, bright at the tip and fading to nothing at the tail, over a soft wider copy of itself */
.beam{--tip:color-mix(in srgb,var(--k) 35%,#fff)}
.bt{fill:none;stroke-width:2.5;stroke-linecap:round;stroke-linejoin:round}
.bt.soft{stroke-width:7;stroke-opacity:.22}
.beam .b0{stop-color:var(--k);stop-opacity:0}.beam .b1{stop-color:var(--k);stop-opacity:.75}.beam .b2{stop-color:var(--tip);stop-opacity:1}
</style>
