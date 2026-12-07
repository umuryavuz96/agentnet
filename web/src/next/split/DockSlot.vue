<script setup lang="ts">
// The pane a side panel takes beside a chat: the attached chat (components/ChatDock.vue) and a chat's own window
// (next/ChatWindow.vue) draw it with this one slot. `docked: false` leaves the panel as its host places it.
import { onBeforeUnmount, onMounted, ref } from "vue";
import "./split.css";

withDefaults(defineProps<{ docked?: boolean; /** the widest the panel may be dragged or kept at */ max?: number }>(), { docked: true, max: undefined });
const emit = defineEmits<{ width: [px: number] }>();
const el = ref<HTMLElement | null>(null);
let ro: ResizeObserver | undefined;
// a hidden pane measures 0: the last width stays
onMounted(() => { ro = new ResizeObserver(() => { const w = el.value?.offsetWidth; if (w) emit("width", w); }); ro.observe(el.value!); });
onBeforeUnmount(() => ro?.disconnect());
</script>

<template>
  <div ref="el" :class="docked && ['an-dock', 'an-slot']" :data-max="docked ? max : undefined" :style="docked && max !== undefined ? { '--dock-max': max + 'px' } : undefined"><slot /></div>
</template>

<style scoped>
.an-dock{flex:none;display:flex;min-width:0;min-height:0;padding-right:12px}
.an-dock > :deep(.side-panel.side-panel){position:relative;inset:auto;width:var(--sp-w,440px);max-width:var(--dock-max)}
/* a panel that declares itself flush (data-surface) is not a card: it continues the chat's surface from the chat's right
   edge to the window's, top to bottom, with a hairline between (it has no gap, radius, shadow or close box of its own;
   the chat header's chip closes it). Agent and team panels do not declare it and keep their card. */
.an-dock:has(> .side-panel[data-surface="flush"]){margin-block:calc(-1 * var(--pad-y,0px));padding:0} /* margin-right stays the slot's own, so its slide still moves it */
.an-dock > :deep(.side-panel.side-panel[data-surface="flush"]){border:0;border-left:1px solid var(--an-ink-8);border-radius:0;background:var(--an-bg);box-shadow:none}
.an-dock > :deep(.side-panel[data-surface="flush"] [data-close]){display:none}
</style>
