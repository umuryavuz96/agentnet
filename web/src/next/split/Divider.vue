<script setup lang="ts">
// The line between a page and the chat beside it (ChatSplit.swift: the system's thin divider). 1 px drawn, 9 px to
// grab, with a grip drawn over its middle that takes no width. Drag it, or focus it and use the left and right arrows; Home or a double click goes back to 640.
import { computed, ref } from "vue";
import { SPLIT } from "../shell/layout";
import { shell } from "../shell/state";
import { dragWidth, keyWidth, paneWidth } from "./split";

const props = defineProps<{ width: number; room: number }>();
const max = computed(() => paneWidth(SPLIT.max, props.room));
const from = ref<{ x: number; width: number } | null>(null);

function down(e: PointerEvent) {
  if (e.button !== 0) return;
  e.preventDefault(); // no text selection while dragging
  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  from.value = { x: e.clientX, width: props.width };
}
function move(e: PointerEvent) {
  // a click that does not move keeps the kept width, even in a window too narrow to show it
  if (from.value && e.clientX !== from.value.x) shell.splitWidth = dragWidth(from.value.width, from.value.x, e.clientX, props.room);
}
const up = () => { from.value = null; };
const reset = () => { shell.splitWidth = SPLIT.pane; };
function key(e: KeyboardEvent) {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const w = keyWidth(e.key, props.width, props.room);
  if (w === null) return;
  e.preventDefault();
  shell.splitWidth = w;
}
</script>

<template>
  <div class="div" :class="{ on: from }" role="separator" tabindex="0" aria-orientation="vertical" aria-label="Chat width"
    :aria-valuenow="width" :aria-valuemin="SPLIT.min" :aria-valuemax="max"
    @pointerdown="down" @pointermove="move" @pointerup="up" @pointercancel="up" @lostpointercapture="up" @dblclick="reset" @keydown="key"><span class="grip" aria-hidden="true" /></div>
</template>

<style scoped>
.div{position:absolute;z-index:2;top:0;bottom:0;left:-1px;width:1px;background:var(--an-ink-8);cursor:col-resize;touch-action:none;outline:none;-webkit-app-region:no-drag}
.div::before{content:"";position:absolute;top:0;bottom:0;left:-4px;width:9px}
.div::after{content:"";position:absolute;top:0;bottom:0;left:0;width:1px;background:var(--an-sel);opacity:0;pointer-events:none;transition:opacity var(--an-dur-hover) var(--an-ease-hover)}
.div.on::after,.div:focus-visible::after{opacity:1}
/* the grip: drawn over the 1 px line, centred on it on whole pixels (5 px = 2 + line + 2); absolute, so the divider stays 1 px wide in the layout (owner 10825) */
.grip{position:absolute;top:calc(50% - 20px);left:-2px;width:5px;height:40px;border-radius:2.5px;background:color-mix(in srgb,var(--an-ink) 34%,var(--an-bg));box-shadow:0 0 0 1px var(--an-bg);pointer-events:none;transition:background var(--an-dur-hover) var(--an-ease-hover)}
.div:hover .grip,.div.on .grip,.div:focus-visible .grip{background:var(--an-sel)}
</style>
