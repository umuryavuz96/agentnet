<script setup lang="ts">
// The fold key of a map node: how many cards hang under it, and a chevron that folds them away or shows them again. One
// control for every node that folds: an agent card (its reports) and a team's name card (its members), owner 11926.
import Icon from "../ui/Icon.vue";

const props = defineProps<{ n: number; folded: boolean; noun: string }>();
const emit = defineEmits<{ fold: [] }>();
const label = () => `${props.n} ${props.noun}${props.n === 1 ? "" : "s"}: ${props.folded ? "show" : "hide"}`;
</script>

<template>
  <button type="button" :class="['fkid', { off: folded }]" :aria-expanded="folded ? 'false' : 'true'" :aria-label="label()" @click.stop="emit('fold')" @keydown.stop @pointerdown.stop><b>{{ n }}</b><Icon name="chevron-down" :size="14" class="fcv" /></button>
</template>

<style scoped>
.fkid{flex:none;display:inline-flex;align-items:center;gap:2px;height:22px;padding:0 4px 0 8px;border:0;border-radius:7px;background:transparent;color:var(--muted);font:500 12px/20px var(--mono);font-variant-numeric:tabular-nums;cursor:pointer;transition:background-color .15s var(--he,cubic-bezier(.2,.8,.2,1)),color .15s var(--he,cubic-bezier(.2,.8,.2,1))}
.fkid b{font-weight:500}
.fkid:hover{background:var(--trk,color-mix(in srgb,var(--ink) 10%,transparent));color:var(--ink)}
.fkid:focus-visible{outline:2px solid var(--sel);outline-offset:1px}
.fcv{transition:transform .3s cubic-bezier(.23,1,.32,1)}
.fkid.off .fcv{transform:rotate(-90deg)}
@media (prefers-reduced-motion:reduce){.fcv{transition:none}}
</style>
