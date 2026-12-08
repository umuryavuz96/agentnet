<script setup lang="ts">
// The strip over one frame (the owner's Level 2 board, skf-strip): back to all frames, one small print per frame of the work in
// the order of Pages, "1 of 6" and the arrows. The current print is wider: name, per cent and the bar of its states. The strip
// scrolls inside itself and keeps the current print in view. Left and Right move while a print has the focus.
import { computed, nextTick, onMounted, ref, watch } from "vue";
import Icon from "../../ui/Icon.vue";
import { url } from "../../ui/api";
import FramePrint from "./FramePrint.vue";
import MixBar from "./MixBar.vue";
import { printPath, stripOf, type FrameSummary } from "../../works/pictures";

const props = defineProps<{ frames: readonly FrameSummary[]; pid: number }>();
const emit = defineEmits<{ back: []; open: [pid: number] }>();
const at = computed(() => stripOf(props.frames, props.pid));
const many = computed(() => props.frames.length > 1);

const rail = ref<HTMLElement | null>(null);
const cur = () => rail.value?.querySelector<HTMLElement>("[aria-pressed='true']") ?? null;
/** Scrolls the rail only, never the panel. */
function inView() {
  const r = rail.value, c = cur();
  if (!r || !c) return;
  const left = c.offsetLeft - 3, right = c.offsetLeft + c.offsetWidth + 3;
  if (left < r.scrollLeft) r.scrollLeft = left;
  else if (right > r.scrollLeft + r.clientWidth) r.scrollLeft = right - r.clientWidth;
}
onMounted(inView);
watch(() => [props.pid, props.frames.length], () => void nextTick(inView));

async function key(e: KeyboardEvent) {
  const to = e.key === "ArrowLeft" ? at.value.prev : e.key === "ArrowRight" ? at.value.next : undefined;
  if (to === undefined) return;
  e.preventDefault();
  if (to === null) return;
  emit("open", to);
  // the address changes first, then the new print takes the focus
  const stop = watch(() => props.pid, () => { stop(); void nextTick(() => cur()?.focus({ preventScroll: true })); });
}
</script>

<template>
  <div class="fs">
    <button v-if="many" type="button" class="fs-back" aria-label="Back to all frames" @click="emit('back')"><Icon name="chevron-left" :size="13" />Frames</button>
    <div ref="rail" class="fs-ths" role="group" aria-label="Frames of this work" @keydown="key">
      <button
        v-for="f in frames" :key="f.id" type="button" :class="['fs-s', { cur: f.id === pid }]" :aria-pressed="f.id === pid" :tabindex="f.id === pid ? 0 : -1"
        :aria-label="f.id === pid ? `${f.name}, ${f.percent === null ? 'not compared' : at.pct}, open` : f.name" :title="f.name" @click="emit('open', f.id)"
      >
        <FramePrint class="fs-th" :style="{ '--a': f.size.w / f.size.h }" :src="url(printPath(f))" :size="f.size" :marks="[]" />
        <span v-if="f.id === pid" class="fs-sc">
          <b>{{ f.name }}</b><span class="fs-pct">{{ at.pct }}</span>
          <MixBar class="fs-bar" :counts="f.counts" thin />
        </span>
      </button>
    </div>
    <template v-if="many">
      <span class="fs-cnt" :style="{ minWidth: `${stripOf(frames, frames.at(-1)!.id).index.length}ch` }">{{ at.index }}</span>
      <button type="button" class="sk-ib fs-ib" aria-label="Previous frame" :disabled="at.prev === null" @click="emit('open', at.prev!)"><Icon name="chevron-left" :size="15" /></button>
      <button type="button" class="sk-ib fs-ib" aria-label="Next frame" :disabled="at.next === null" @click="emit('open', at.next!)"><Icon name="chevron-right" :size="15" /></button>
    </template>
  </div>
</template>

<style scoped>
/* values of the board's skf-strip, sx-b, skf-ths, skf-s, skf-th, skf-sc and skf-cnt. Rail radius 7, padding 3: print button 4. */
.fs{grid-column:1 / -1;display:flex;align-items:center;gap:8px;height:46px;min-width:0}
.fs-back{flex:none;display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 12px 0 8px;border:0;border-radius:999px;background:color-mix(in srgb,var(--ink) 11%,transparent);color:var(--ink);font:600 12.5px/1 var(--body);white-space:nowrap;cursor:pointer;transition:background-color .14s}
.fs-back:hover{background:color-mix(in srgb,var(--ink) 18%,transparent)}
.fs-ths{position:relative;flex:0 1 auto;min-width:0;display:flex;align-items:center;gap:2px;height:46px;padding:0 3px;border-radius:7px;background:color-mix(in srgb,var(--ink) 9%,transparent);overflow-x:auto;overflow-y:hidden;overscroll-behavior-x:contain;scrollbar-width:none;scroll-behavior:smooth}
.fs-s{flex:none;display:flex;align-items:center;gap:8px;height:40px;padding:0 4px;border:0;border-radius:4px;background:none;color:var(--ink);text-align:left;font:inherit;cursor:pointer;transition:background-color .14s}
.fs-s:hover{background:color-mix(in srgb,var(--ink) 9%,transparent)}
.fs-s.cur{padding:0 10px 0 4px;background:color-mix(in srgb,var(--ink) 13%,transparent);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--ink) 24%,transparent)}
.fs-s:focus-visible,.fs-back:focus-visible{outline:2px solid var(--sel);outline-offset:1px}
/* one height for every print; the width follows the frame (a phone frame is the board's 16 px) */
.fs-th{flex:none;height:35px;width:calc(35px * var(--a));border-radius:2px}
.fs-sc{display:grid;grid-template-columns:auto auto;align-items:baseline;gap:3px 8px;font-size:13px;line-height:16px;animation:fs-in .14s var(--ease)}
/* a long name takes two lines; the whole name is in the tooltip */
.fs-sc b{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;max-width:200px;font-weight:600;overflow-wrap:anywhere}
.fs-pct{font:500 11.5px var(--mono);white-space:nowrap}
.fs-bar{grid-column:1 / -1;width:96px}
@keyframes fs-in{from{opacity:0}}
.fs-cnt{margin-left:auto;font:500 11.5px var(--mono);color:var(--muted);white-space:nowrap;text-align:right}
.fs .fs-ib{width:28px;height:28px}
.fs-ib:disabled{opacity:.35;cursor:default}
@media (prefers-reduced-motion:reduce){.fs-back,.fs-s{transition:none}.fs-ths{scroll-behavior:auto}.fs-sc{animation:none}}
</style>
