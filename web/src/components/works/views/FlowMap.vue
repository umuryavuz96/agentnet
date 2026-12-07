<script setup lang="ts">
// The Flow layout of the Design tab (the owner's Flow board): the same prints as the Pages layout, as nodes, and the work's
// links as right-angle arrows, placed by the layered layout the Code tab uses. Pointing at a node lights its links. A place
// outside the work is a dashed ghost. The map keeps its size while the layout runs and pans inside itself.
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from "vue";
import Icon from "../../../ui/Icon.vue";
import { url } from "../../../ui/api";
import MixBar from "../MixBar.vue";
import { loadElk, type Placed } from "./graphLayout";
import { fitZoom, flowModel, headOf, layFlow, openZoom, pathOf, startAt, zoomStep, type FlowArrow, type FlowNode } from "../../../works/flowMap";
import { two, type FrameSummary } from "../../../works/pictures";

const props = defineProps<{ frames: FrameSummary[]; flows: FlowArrow[]; number: Map<number, number> }>();
const emit = defineEmits<{ open: [number] }>();

const model = computed(() => flowModel(props.frames, props.flows));
const drawn = shallowRef<Placed<FlowNode> | null>(null), failed = ref(false), box = ref<HTMLElement | null>(null), zoom = ref(1), over = ref<string | null>(null);
const fit = () => { const el = box.value, d = drawn.value; if (el && d) zoom.value = fitZoom(d, { w: el.clientWidth, h: el.clientHeight }); };
// the box's size, read again a moment after it stops changing
const size = shallowRef<{ w: number; h: number } | null>(null);
const measure = () => {
  const el = box.value;
  if (el?.clientWidth && el.clientHeight && (el.clientWidth !== size.value?.w || el.clientHeight !== size.value?.h)) size.value = { w: el.clientWidth, h: el.clientHeight };
};
let watcher: ResizeObserver | undefined, wait: ReturnType<typeof setTimeout> | undefined;
onMounted(() => {
  measure();
  watcher = new ResizeObserver(() => { clearTimeout(wait); wait = setTimeout(measure, 150); });
  watcher.observe(box.value!);
});
onBeforeUnmount(() => { watcher?.disconnect(); clearTimeout(wait); });
let run = 0, opened: { w: number; h: number } | null = null;
watch([model, size], async ([m, s]) => {
  if (!s) return;
  const n = ++run;
  try {
    const p = await layFlow(m, await loadElk(), s);
    if (n !== run) return;
    // a new box size sets the zoom again; a re-read of the same work keeps the owner's zoom and place
    if (opened !== s) { zoom.value = openZoom(p, s); opened = s; }
    drawn.value = p; failed.value = false;
  } catch { if (n === run) failed.value = true; }
}, { immediate: true });

const links = computed(() => {
  const d = drawn.value;
  if (!d) return [];
  const byId = new Map(d.nodes.map((n) => [n.id, n])), mine = new Map(model.value.edges.map((e) => [e.id, e]));
  return d.edges.map((e) => {
    const l = mine.get(e.id), from = byId.get(e.from);
    const points = l?.at != null && from ? startAt(e.points, from.y + l.at) : e.points;
    return { id: e.id, from: e.from, to: e.to, label: l?.label ?? "", d: pathOf(points), head: headOf(points), lit: over.value === e.from || over.value === e.to, dim: !!over.value && over.value !== e.from && over.value !== e.to };
  });
});
/** A node is as wide as its print, and never narrower than the name lines; it stays centred on the print. */
const at = (n: { x: number; y: number; w: number }) => { const w = Math.max(96, n.w); return { left: `${n.x + (n.w - w) / 2}px`, top: `${n.y}px`, width: `${w}px` }; };
const pct = (f: FrameSummary) => (f.percent === null ? "not yet" : `${f.percent} %`);
const src = (u: string) => url(u.replace(/^\//, ""));
const mark = (m: { x: number; y: number; w: number; h: number }, s: { w: number; h: number }) => ({ left: `${(100 * m.x) / s.w}%`, top: `${(100 * m.y) / s.h}%`, width: `${(100 * m.w) / s.w}%`, height: `${(100 * m.h) / s.h}%` });
const summary = computed(() => `Frames of this work as a flow, ${model.value.nodes.filter((n) => n.frame).length} frames, ${model.value.edges.length} links`);
</script>

<template>
  <div class="flm" role="group" :aria-label="summary" :aria-busy="!drawn && !failed">
    <div ref="box" class="flm-pan">
      <p v-if="failed" class="flm-fail" role="alert">Could not lay out the flow. The Pages layout still shows the frames.</p>
      <div v-else-if="drawn" :key="`${drawn.w}x${drawn.h}`" class="flm-size" :style="{ width: `${drawn.w * zoom}px`, height: `${drawn.h * zoom}px` }">
        <div class="flm-draw" :style="{ width: `${drawn.w}px`, height: `${drawn.h}px`, transform: `scale(${zoom})` }">
          <svg :width="drawn.w" :height="drawn.h">
            <g v-for="l in links" :key="l.id" :class="{ lit: l.lit, dim: l.dim }">
              <path class="flm-ed" :d="l.d" />
              <path class="flm-ah" :d="l.head" />
              <path v-if="l.label" class="flm-hit" :d="l.d"><title>{{ l.label }}</title></path>
            </g>
          </svg>
          <template v-for="n in drawn.nodes" :key="n.id">
            <button
              v-if="n.frame" type="button" :class="['flm-nd', { hv: over === n.id }]" :style="at(n)"
              :aria-label="`${two(number.get(n.frame.id)!)} ${n.name}: ${pct(n.frame)}`" :title="n.name"
              @click="emit('open', n.frame.id)" @pointerenter="over = n.id" @pointerleave="over = null" @focus="over = n.id" @blur="over = null"
            >
              <span class="flm-th" :style="{ width: `${n.pw}px`, height: `${n.ph}px` }" aria-hidden="true">
                <img :src="src(n.frame.thumbUrl)" alt="" decoding="async" />
                <i v-for="(m, i) in n.frame.marks" :key="i" :style="mark(m, n.frame.size)" />
              </span>
              <b>{{ n.name }}</b>
              <span class="flm-sub">{{ two(number.get(n.frame.id)!) }} · {{ pct(n.frame) }}</span>
              <MixBar :counts="n.frame.counts" thin class="flm-bar" />
            </button>
            <div v-else class="flm-nd gh" :style="at(n)" role="group" :aria-label="`${n.name}: a frame outside this work`" @pointerenter="over = n.id" @pointerleave="over = null">
              <span class="flm-th" :style="{ width: `${n.pw}px`, height: `${n.ph}px` }" aria-hidden="true" />
              <b>{{ n.name }}</b>
              <span class="flm-sub">outside</span>
            </div>
          </template>
        </div>
      </div>
    </div>
    <div class="flm-key" aria-hidden="true">
      <span><svg viewBox="0 0 26 8"><path d="M1 4h24" /></svg>a link</span>
      <span><i />a frame outside this work</span>
    </div>
    <div class="flm-zm">
      <button type="button" class="sk-ib" aria-label="Zoom out" @click="zoom = zoomStep(zoom, -1)"><Icon name="minus" :size="13" /></button>
      <span class="flm-pc">{{ Math.round(zoom * 100) }} %</span>
      <button type="button" class="sk-ib" aria-label="Zoom in" @click="zoom = zoomStep(zoom, 1)"><Icon name="plus" :size="13" /></button>
      <button type="button" class="sk-ib" aria-label="Fit all frames" @click="fit"><Icon name="maximize" :size="13" /></button>
    </div>
  </div>
</template>

<style scoped>
/* values of the board's skf- classes; radii 7 outer, 4 inner */
.flm{position:relative;flex:1;min-height:240px;border-radius:7px;overflow:hidden;background:color-mix(in srgb,var(--ink) 7%,transparent);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--ink) 8%,transparent)}
.flm-pan{position:absolute;inset:0 0 84px;overflow:auto;overscroll-behavior:contain}
.flm-size{position:relative;animation:flm-in .18s var(--ease)}
@keyframes flm-in{from{opacity:0}}
.flm-draw{position:absolute;left:0;top:0;transform-origin:0 0}
.flm-draw>svg{position:absolute;inset:0;fill:none;stroke-linecap:round;stroke-linejoin:round}
.flm-ed{stroke:color-mix(in srgb,var(--ink) 34%,transparent);stroke-width:1.5}
.flm-ah{fill:color-mix(in srgb,var(--ink) 55%,transparent);stroke:none}
.lit .flm-ed{stroke:var(--ink)}
.lit .flm-ah{fill:var(--ink)}
.dim{opacity:.4}
.flm-hit{stroke:transparent;stroke-width:10;pointer-events:stroke}
.flm-nd{position:absolute;display:flex;flex-direction:column;align-items:center;gap:4px;margin:0;padding:0;border:0;border-radius:7px;background:none;color:var(--ink);font:inherit;text-align:center}
button.flm-nd{cursor:pointer}
button.flm-nd:focus-visible{outline:2px solid var(--sel);outline-offset:1px}
.flm-th{position:relative;display:block;flex:none;margin-bottom:1px;border-radius:4px;overflow:hidden;background:color-mix(in srgb,var(--ink) 8%,transparent);box-shadow:0 0 0 1px color-mix(in srgb,var(--ink) 14%,transparent)}
.flm-th img{position:absolute;inset:0;width:100%;height:100%;display:block;object-fit:cover}
.flm-th i{position:absolute;box-sizing:border-box;border:1px solid rgb(122 127 139 / .85);border-radius:1.5px}
.flm-nd.hv .flm-th{box-shadow:0 0 0 2px var(--ink)}
.flm-nd b{max-width:100%;font:600 11px/15px var(--body);overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow-wrap:anywhere}
.flm-sub{font:500 11px/14px var(--mono);color:var(--muted)}
.flm-bar{width:52px}
.flm-nd.gh .flm-th{background:none;box-shadow:none;outline:1px dashed color-mix(in srgb,var(--ink) 50%,transparent);outline-offset:-1px}
.flm-nd.gh b{color:var(--muted)}
.flm-key{position:absolute;left:10px;bottom:48px;display:flex;flex-direction:column;gap:5px;font:400 12px/16px var(--body);color:var(--muted);white-space:nowrap;pointer-events:none}
.flm-key span{display:flex;align-items:center;gap:8px}
.flm-key svg{width:26px;height:8px;fill:none;stroke:color-mix(in srgb,var(--ink) 55%,transparent);stroke-width:1.5}
.flm-key i{width:12px;height:16px;margin:0 7px;border-radius:2px;outline:1px dashed color-mix(in srgb,var(--ink) 50%,transparent)}
.flm-zm{position:absolute;left:10px;bottom:10px;display:flex;align-items:center;gap:2px;height:28px;padding:0 3px;border-radius:7px;background:var(--tile);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--ink) 14%,transparent)}
.flm-zm .sk-ib{width:22px;height:22px;border-radius:4px}
.flm-pc{min-width:48px;text-align:center;font:500 11.5px var(--mono);color:var(--muted)}
.flm-fail{margin:auto;padding:16px;font:500 13px/18px var(--body);color:var(--muted);text-align:center}
@media (prefers-reduced-motion:reduce){.flm-size{animation:none}}
</style>
