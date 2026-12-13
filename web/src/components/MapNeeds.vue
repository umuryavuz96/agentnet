<script setup lang="ts">
// The strip under a map card's bottom edge: what its agent needs the owner to sign in to (NeedSignIn.vue). It stands under the
// capsule of a question (MapAsk.vue) when both wait, outside the node's box, so no card moves when it comes or goes.
// Radii: the strip is 14, padding 7, no border, so its button is 7.
import NeedSignIn from "./NeedSignIn.vue";
import { needKey, type Need } from "../needs";
defineProps<{ agent: string; live: boolean; runs: boolean; needs: readonly Need[] }>();
const emit = defineEmits<{ open: []; token: [] }>();
</script>

<template>
  <TransitionGroup name="mneed">
    <div v-for="n in needs" :key="needKey(n)" class="mapneed" @click.stop="emit('open')" @pointerdown.stop @dblclick.stop>
      <div class="mnin"><NeedSignIn compact :agent="agent" :live="live" :runs="runs" :need="n" @token="emit('token')" /></div>
    </div>
  </TransitionGroup>
</template>

<style scoped>
.mapneed{overflow:hidden;padding-bottom:8px;cursor:pointer;text-align:left}
.mnin{--nb-r:7px;--bg:var(--cd);padding:7px;border-radius:0 0 14px 14px;background:color-mix(in srgb,var(--lock) 13%,var(--cd));box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--lock) 45%,transparent)}
.mnin :deep(:is(.nt,.nx,.ne)){padding:0 4px}
:is(.mapask,.mapneed) + .mapneed .mnin{border-radius:14px}
.mneed-enter-active .mnin{transition:transform .24s cubic-bezier(.23,1,.32,1),opacity .24s cubic-bezier(.23,1,.32,1)}
.mneed-leave-active .mnin{transition:transform .16s cubic-bezier(.23,1,.32,1),opacity .16s ease}
.mneed-enter-active{transition:opacity .24s linear}.mneed-leave-active{pointer-events:none;transition:opacity .16s linear}
.mneed-enter-from .mnin,.mneed-leave-to .mnin{transform:translateY(-100%);opacity:0}
.mneed-enter-from,.mneed-leave-to{opacity:.99}
@media (prefers-reduced-motion:reduce){.mneed-enter-from .mnin,.mneed-leave-to .mnin{transform:none}}
</style>
