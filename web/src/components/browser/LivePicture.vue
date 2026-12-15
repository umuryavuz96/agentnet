<script setup lang="ts">
// A live picture of an agent's tab: an <img> on the multipart picture route. Two things the browser does on its own break it:
// it reuses the image it already has for the same address (an old, still picture), and it keeps loading a multipart image after the
// <img> leaves the page (the server then counts a viewer that is gone). So each picture gets its own address, and it ends its load
// when it goes. The tab and the take-over sheet use this one component.
// The size of the picture box (device pixels) goes with the request, so the server makes frames no bigger than the box shows. The size
// comes from a ResizeObserver (liveSize.ts): the stream starts when the box is stable and restarts after a real resize. The new picture
// loads in a second hidden <img>; the old one stays until the new one shows its first frame (no blank flash).
import { onBeforeUnmount, onMounted, ref } from "vue";
import { url } from "../../ui/api";
import { requestSize, sizeRule } from "./liveSize";

const p = defineProps<{ path: string; alt: string }>();
/** live: a picture came; gone: the route refused or ended */
const emit = defineEmits<{ live: []; gone: [] }>();
interface Slot { id: number; src: string }
const slots = ref<Slot[]>([]), shown = ref(0), els = new Map<number, HTMLImageElement>();
let n = 0, rule: ReturnType<typeof sizeRule> | null = null, ro: ResizeObserver | null = null, box: HTMLElement | null = null;
const anchor = ref<HTMLElement | null>(null);
/** The element the viewer reads (RemotePage maps clicks with it): the shown picture. */
const setEl = (id: number) => (e: unknown) => { if (e) els.set(id, e as HTMLImageElement); else els.delete(id); };

function start(size: { w: number; h: number }) {
  const id = ++n;
  slots.value = [...slots.value.filter((s) => s.id === shown.value), { id, src: url(p.path) + (p.path.includes("?") ? "&" : "?") + "view=" + Math.random().toString(36).slice(2, 10) + `&w=${size.w}&h=${size.h}` }];
}
function loaded(id: number) {
  if (shown.value !== id) {
    const old = els.get(shown.value); if (old) old.src = "data:,"; // ends the old stream
    shown.value = id; slots.value = slots.value.filter((s) => s.id === id);
  }
  emit("live");
}
const read = () => box && rule?.read(requestSize(box.clientWidth || box.getBoundingClientRect().width, box.clientHeight || box.getBoundingClientRect().height, window.devicePixelRatio || 1));
onMounted(() => {
  box = anchor.value?.parentElement ?? null;
  if (!box) { start({ w: 0, h: 0 }); return; }
  rule = sizeRule(start, { set: (fn, ms) => setTimeout(fn, ms), clear: (t) => clearTimeout(t as number) });
  ro = new ResizeObserver(read); ro.observe(box); read();
});
onBeforeUnmount(() => { ro?.disconnect(); rule?.stop(); for (const e of els.values()) e.src = "data:,"; });
defineExpose({ get img() { return els.get(shown.value) ?? null; } });
</script>

<template>
  <span ref="anchor" class="live-anchor" hidden />
  <img v-for="s in slots" :key="s.id" :ref="setEl(s.id)" :src="s.src" :alt="alt" draggable="false" :class="{ pending: s.id !== shown }" :style="s.id !== shown ? 'position:absolute;inset:0;opacity:0;pointer-events:none' : undefined" @load="loaded(s.id)" @error="s.id === shown && emit('gone')" />
</template>
