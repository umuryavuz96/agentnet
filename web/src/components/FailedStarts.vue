<script setup lang="ts">
// AGENT-1273: the list of old failed starts behind the map's chip. Its own file: the map file never holds a scroll container
// (mapWheel.test.ts), and this list scrolls only inside itself.
import { startFailedWords } from "../startFailed";
defineProps<{ rows: readonly { id: string; name: string; startFailed?: string | null }[]; open: boolean; busy: string }>();
const emit = defineEmits<{ remove: [name: string] }>();
</script>

<template>
  <div :class="['ffl', { on: open }]" role="dialog" aria-label="Failed starts" :aria-hidden="open ? undefined : 'true'" :inert="!open">
    <div v-for="f in rows" :key="f.id" class="ffr"><span class="ffn">{{ f.name }}</span><span class="ffw" :title="startFailedWords(f.startFailed)">{{ startFailedWords(f.startFailed) }}</span><button type="button" class="ffx" :disabled="busy === f.name" @click="emit('remove', f.name)">Remove</button></div>
  </div>
</template>

<style scoped>
.ffl{position:absolute;right:calc(12px + var(--cover,0px));bottom:52px;z-index:7;width:520px;max-width:calc(100% - 24px);max-height:50%;overflow:auto;padding:4px;border-radius:12px;background:var(--cd);box-shadow:0 0 0 .75px var(--cdl),var(--nd);opacity:0;transform:translateY(4px);pointer-events:none;transition:opacity .16s ease,transform .16s ease}
.ffl.on{opacity:1;transform:none;pointer-events:auto}
.ffr{display:flex;align-items:center;gap:10px;min-height:44px;padding:6px 6px 6px 10px;border-radius:8px;font:500 12px/1.3 var(--body);color:var(--ink)}
.ffn{flex:none;max-width:140px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600}
.ffw{flex:1;min-width:0;overflow-wrap:anywhere;white-space:normal;color:var(--muted)}
.ffx{flex:none;height:32px;padding:0 12px;border:0;border-radius:8px;background:color-mix(in srgb,var(--ink) 10%,transparent);color:var(--ink);font:600 12px/1 var(--body);cursor:pointer}
.ffx:disabled{opacity:.5}
@media (prefers-reduced-motion:reduce){.ffl{transition:none}}
</style>
