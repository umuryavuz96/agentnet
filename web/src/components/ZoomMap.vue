<script setup lang="ts">
// A drawing of a known size on the 2D agents map's base: Vue Flow owns the pan (drag, touch pinch) and the transform, and the
// wheel is the shared map camera (mapWheel.ts): two fingers pan, a pinch zooms. The drawing is the default slot, at its natural
// size. A button, or a tap on the empty map, opens it large in the chat's focus view (FocusView); the slot gets `close` there.
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, useId, watch } from "vue";
import { VueFlow, useVueFlow } from "@vue-flow/core";
import "@vue-flow/core/dist/style.css";
import Icon from "../ui/Icon.vue";
import FocusView from "./chat/FocusView.vue";
import { openView, wheelView, zoomedAt, type View } from "../mapWheel";
import { fitZoom, largeBox, zoomStep, ZOOMS } from "../works/flowMap";
import type { Origin } from "./chat/picFocus";

const props = defineProps<{
  w: number; h: number; /** what the large view is called */ title: string;
  /** the zoom it opens at in the panel; without it, 100 % */ open?: (drawing: { w: number; h: number }, box: { w: number; h: number }) => number;
  /** where a drawing bigger than the box opens (drawing pixels) */ on?: { x: number; y: number } | null;
  /** this is the large view */ large?: boolean;
}>();
const KMIN = ZOOMS[0], KMAX = ZOOMS.at(-1)!;

const host = ref<HTMLElement | null>(null), stage = ref<HTMLElement | null>(null), size = shallowRef<{ w: number; h: number } | null>(null), ready = ref(false);
const id = `zm-${useId()}`, vf = useVueFlow(id);
const setView = (v: View) => void vf.setViewport(v);
const zoom = computed(() => vf.viewport.value.zoom);
let moved = false;
const start = () => {
  const s = size.value;
  if (!s || !vf.viewport.value || !ready.value) return;
  const d = { w: props.w, h: props.h };
  // large: as big as fits, at most 200 %, and never so small that the words are lost
  const k = props.large ? Math.max(0.75, fitZoom(d, s, 2)) : props.open?.(d, s) ?? 1;
  setView(openView(d, s, k, props.on));
};
vf.onPaneReady(() => { ready.value = true; start(); });
// a new box size sets the view again; a new drawing does only while the owner has not moved the map
watch(size, () => { moved = false; start(); });
watch(() => [props.w, props.h, props.on?.x, props.on?.y], () => { if (!moved) start(); });

const measure = () => {
  const el = stage.value;
  if (el?.clientWidth && el.clientHeight && (el.clientWidth !== size.value?.w || el.clientHeight !== size.value?.h)) size.value = { w: el.clientWidth, h: el.clientHeight };
};
// the large view is a picture's card: the map box has its size from the first frame, so the card grows at its real size
const win = shallowRef(props.large ? { w: window.innerWidth, h: window.innerHeight } : null);
const box = computed(() => { const b = win.value && largeBox({ w: props.w, h: props.h }, win.value); return b ? { width: `${b.w}px`, height: `${b.h}px` } : undefined; });
const resized = () => { win.value = { w: window.innerWidth, h: window.innerHeight }; };
let watcher: ResizeObserver | undefined, wait: ReturnType<typeof setTimeout> | undefined;
onMounted(() => {
  if (props.large) window.addEventListener("resize", resized);
  measure();
  watcher = new ResizeObserver(() => { clearTimeout(wait); wait = setTimeout(measure, size.value ? 150 : 0); });
  watcher.observe(stage.value!);
});
onBeforeUnmount(() => { watcher?.disconnect(); clearTimeout(wait); window.removeEventListener("resize", resized); });

const local = (e: { clientX: number; clientY: number }) => { const r = stage.value!.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
function onWheel(e: WheelEvent) {
  e.preventDefault(); e.stopPropagation(); moved = true;
  setView(wheelView(e, vf.viewport.value, local(e), size.value?.h ?? 0, KMIN, KMAX));
}
const step = (dir: 1 | -1) => {
  const s = size.value, v = vf.viewport.value;
  if (!s) return;
  moved = true; setView(zoomedAt(v, zoomStep(v.zoom, dir) / v.zoom, { x: s.w / 2, y: s.h / 2 }, KMIN, KMAX));
};
const fit = () => { const s = size.value, d = { w: props.w, h: props.h }; if (s) { moved = true; setView(openView(d, s, fitZoom(d, s, props.large ? 2 : 1))); } };
// a node reached with the keyboard comes into view: the camera moves, the box never scrolls
function onFocus(e: FocusEvent) {
  const t = e.target as Element, s = size.value;
  if (!s || !t.matches(":focus-visible")) return;
  const r = t.getBoundingClientRect(), a = local({ clientX: r.left, clientY: r.top }), v = vf.viewport.value;
  if (a.x >= 0 && a.y >= 0 && a.x + r.width <= s.w && a.y + r.height <= s.h) return;
  moved = true; setView({ x: v.x + s.w / 2 - a.x - r.width / 2, y: v.y + s.h / 2 - a.y - r.height / 2, zoom: v.zoom });
}
const unscroll = (e: Event) => { const t = e.target as HTMLElement; t.scrollTop = 0; t.scrollLeft = 0; };

const from = shallowRef<Origin | null>(null), isOpen = ref(false);
function openLarge() {
  if (props.large) return;
  const r = host.value!.getBoundingClientRect();
  from.value = { x: r.left, y: r.top, w: r.width, h: r.height }; isOpen.value = true;
}
const close = () => { isOpen.value = false; };
// a tap on the empty map opens it; the end of a drag is not a tap (Vue Flow drops that click)
vf.onPaneClick(() => openLarge());
function onTap(e: MouseEvent) { if (!(e.target as Element).closest("button,[role='button'],.zm-hit")) openLarge(); }
</script>

<template>
  <div ref="host" :class="['zm', { large }]">
    <div ref="stage" class="zm-stage" :style="box" @wheel.capture="onWheel" @pointerdown.capture="moved = true" @focusin="onFocus" @scroll.capture="unscroll">
      <VueFlow v-if="size" :id="id" :class="['zm-flow', { on: ready }]" :min-zoom="KMIN" :max-zoom="KMAX" :zoom-on-scroll="false" :pan-on-scroll="false" :zoom-on-double-click="false" :prevent-scrolling="true" :pane-click-distance="4" :nodes-draggable="false" :nodes-connectable="false" :elements-selectable="false" :disable-keyboard-a11y="true" :fit-view-on-init="false">
        <template #zoom-pane>
          <div class="zm-draw" :style="{ width: `${w}px`, height: `${h}px` }" @click.stop="onTap"><slot :close="close" :large="!!large" /></div>
        </template>
      </VueFlow>
    </div>
    <div class="zm-foot">
      <slot name="key" />
      <div class="zm-bar" role="group" aria-label="Zoom">
        <button type="button" aria-label="Zoom out" title="Zoom out" @click="step(-1)"><Icon name="minus" :size="13" /></button>
        <span class="zm-pc">{{ Math.round(zoom * 100) }} %</span>
        <button type="button" aria-label="Zoom in" title="Zoom in" @click="step(1)"><Icon name="plus" :size="13" /></button>
        <button type="button" class="zm-fit" aria-label="Fit the whole map" title="Fit the whole map" @click="fit">Fit</button>
        <button v-if="!large" type="button" aria-label="Open the map large" title="Open the map large" aria-haspopup="dialog" @click="openLarge"><Icon name="maximize" :size="13" /></button>
      </div>
    </div>
    <FocusView v-if="isOpen" :path="title" :origin="from" @close="close">
      <template #map>
        <ZoomMap large :w="w" :h="h" :title="title" :on="on">
          <template #default><slot :close="close" :large="true" /></template>
          <template #key><slot name="key" /></template>
        </ZoomMap>
      </template>
    </FocusView>
  </div>
</template>

<style scoped>
.zm{display:flex;flex-direction:column;flex:1;min-width:0;min-height:0}
.zm-stage{position:relative;flex:1;min-height:0;overflow:hidden;cursor:grab;touch-action:none}
.zm-stage:active{cursor:grabbing}
.zm.large .zm-stage{flex:0 1 auto;max-width:100%}
/* shown once the first view is set, so no frame draws at the wrong place */
.zm-flow{position:absolute;inset:0;opacity:0}
.zm-flow.on{opacity:1;transition:opacity .18s var(--ease)}
.zm-flow :deep(.vue-flow__pane){cursor:inherit}
.zm-draw{position:absolute;left:0;top:0;pointer-events:all;user-select:none;-webkit-user-select:none}
.zm-foot{flex:none;display:flex;flex-wrap:wrap-reverse;align-items:center;gap:8px 14px;padding:8px 10px;border-top:1px solid color-mix(in srgb,var(--ink) 10%,transparent)}
/* radii: map box 7, foot padding 8: bar 4, padding 3: button 2 */
.zm-bar{order:-1;display:flex;align-items:center;gap:2px;height:28px;padding:0 3px;border-radius:4px;background:var(--tile);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--ink) 14%,transparent)}
.zm-bar button{display:grid;place-items:center;min-width:22px;height:22px;padding:0;border:0;border-radius:2px;background:none;color:var(--ink);font:600 11.5px/1 var(--body);cursor:pointer}
.zm-bar .zm-fit{padding:0 6px}
.zm-bar button:hover{background:color-mix(in srgb,var(--ink) 10%,transparent)}
.zm-bar button:focus-visible{outline:2px solid var(--sel);outline-offset:-2px}
.zm-pc{min-width:48px;text-align:center;font:500 11.5px var(--mono);color:var(--muted);font-variant-numeric:tabular-nums}
@media (prefers-reduced-motion:reduce){.zm-flow.on{transition:none}}
</style>
