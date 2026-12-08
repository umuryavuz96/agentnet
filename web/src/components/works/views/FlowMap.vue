<script setup lang="ts">
// The Flow layout of the Design tab (the owner's Flow board): the same prints as the Pages layout, as nodes, and the work's
// links as right-angle arrows, placed by the layered layout the Code tab uses. Pointing at a node lights its links. A place
// outside the work is a dashed ghost. The drawing pans and zooms on the 2D map's base and opens large (ZoomMap). A node's
// title is the screen's description and always whole; a right-click or its button refers the whole screen in chat.
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from "vue";
import Icon from "../../../ui/Icon.vue";
import { url } from "../../../ui/api";
import FramePrint from "../FramePrint.vue";
import ZoomMap from "../../ZoomMap.vue";
import { loadElk, type Placed } from "./graphLayout";
import { CAPTION_W, flowModel, headOf, layFlow, openZoom, pathOf, startAt, type FlowArrow, type FlowNode } from "../../../works/flowMap";
import { frameRef, two, type FrameSummary } from "../../../works/pictures";
import { REFER_LABEL, referFrom, showRefer, vRefer, type ReferMark } from "../../../works/referMenu";

const props = defineProps<{ workId: number; frames: FrameSummary[]; flows: FlowArrow[]; number: Map<number, number> }>();
const emit = defineEmits<{ open: [number] }>();

const model = computed(() => flowModel(props.frames, props.flows));
const drawn = shallowRef<Placed<FlowNode> | null>(null), failed = ref(false), box = ref<HTMLElement | null>(null), over = ref<string | null>(null);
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
let run = 0;
watch([model, size], async ([m, s]) => {
  if (!s) return;
  const n = ++run;
  try {
    const p = await layFlow(m, await loadElk(), s);
    if (n === run) { drawn.value = p; failed.value = false; }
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
/** A node is as wide as its print, and never narrower than its title's column; it stays centred on the print. */
const at = (n: { x: number; y: number; w: number }) => { const w = Math.max(CAPTION_W, n.w); return { left: `${n.x + (n.w - w) / 2}px`, top: `${n.y}px`, width: `${w}px` }; };
const pct = (f: FrameSummary) => (f.percent === null ? "not yet" : `${f.percent} %`);
// the strip width, not the grid's: a print stays readable when the map is zoomed in
const src = (f: FrameSummary) => url(f.stripUrl.replace(/^\//, ""));
const summary = computed(() => `Frames of this work as a flow, ${model.value.nodes.filter((n) => n.frame).length} frames, ${model.value.edges.length} links`);
const markOf = (n: FlowNode): ReferMark => ({ make: () => frameRef(props.workId, { id: n.frame!.id, label: n.name, sourceId: n.frame!.sourceId, w: n.frame!.size.w, h: n.frame!.size.h, version: n.frame!.version }) });
// the panel's one popover does not reach the large view (it is outside the panel): close it, then open the popover
function context(e: MouseEvent, n: FlowNode, large: boolean, close: () => void) {
  if (!large) return;
  e.preventDefault(); close(); showRefer(markOf(n), e.clientX, e.clientY);
}
function open(n: FlowNode, close: () => void) { close(); emit("open", n.frame!.id); }
</script>

<template>
  <div class="flm" role="group" :aria-label="summary" :aria-busy="!drawn && !failed">
    <div ref="box" class="flm-pan">
      <p v-if="failed" class="flm-fail" role="alert">Could not lay out the flow. The Pages layout still shows the frames.</p>
      <ZoomMap v-else-if="drawn" :w="drawn.w" :h="drawn.h" title="Flow of the screens" :open="openZoom">
        <template #default="{ close, large }">
          <svg class="flm-svg" :width="drawn.w" :height="drawn.h">
            <g v-for="l in links" :key="l.id" :class="{ lit: l.lit, dim: l.dim }">
              <path class="flm-ed" :d="l.d" />
              <path class="flm-ah" :d="l.head" />
              <path v-if="l.label" class="flm-hit zm-hit" :d="l.d"><title>{{ l.label }}</title></path>
            </g>
          </svg>
          <template v-for="n in drawn.nodes" :key="n.id">
            <div v-if="n.frame" class="flm-at" :style="at(n)" @pointerenter="over = n.id" @pointerleave="over = null" @focusin="over = n.id" @focusout="over = null">
              <button
                v-refer="markOf(n)" type="button" :class="['flm-nd', { hv: over === n.id }]"
                :aria-label="`${two(number.get(n.frame.id)!)} ${n.name}: ${pct(n.frame)}`"
                @click="open(n, close)" @contextmenu="context($event, n, large, close)"
              >
                <FramePrint class="flm-th" :style="{ width: `${n.pw}px`, height: `${n.ph}px` }" :src="src(n.frame)" :size="n.frame.size" :marks="n.frame.marks" />
                <b>{{ n.name }}</b>
                <span class="flm-sub">{{ two(number.get(n.frame.id)!) }} · {{ pct(n.frame) }}</span>
              </button>
              <button v-if="!large" v-refer="markOf(n)" type="button" :class="['flm-ref', { on: over === n.id }]" :aria-label="`${REFER_LABEL}: ${n.name}`" :title="`${REFER_LABEL}: whole screen`" aria-haspopup="menu" @click="referFrom($event.currentTarget as HTMLElement)"><Icon name="message" :size="12" /></button>
            </div>
            <div v-else class="flm-at flm-nd gh" :style="at(n)" role="group" :aria-label="`${n.name}: a frame outside this work`" @pointerenter="over = n.id" @pointerleave="over = null">
              <span class="flm-th" :style="{ width: `${n.pw}px`, height: `${n.ph}px` }" aria-hidden="true" />
              <b>{{ n.name }}</b>
              <span class="flm-sub">outside</span>
            </div>
          </template>
        </template>
        <template #key>
          <div class="flm-key" aria-hidden="true">
            <span><svg viewBox="0 0 26 8"><path d="M1 4h24" /></svg>a link</span>
            <span><i />a frame outside this work</span>
          </div>
        </template>
      </ZoomMap>
    </div>
  </div>
</template>

<style scoped>
/* values of the board's skf- classes; radii 7 outer, 4 inner */
.flm{position:relative;display:flex;flex:1;min-height:240px;border-radius:7px;overflow:hidden;background:color-mix(in srgb,var(--ink) 7%,transparent);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--ink) 8%,transparent)}
.flm-pan{display:flex;flex-direction:column;flex:1;min-width:0;min-height:0}
.flm-svg{position:absolute;inset:0;overflow:visible;fill:none;stroke-linecap:round;stroke-linejoin:round}
.flm-ed{stroke:color-mix(in srgb,var(--ink) 34%,transparent);stroke-width:1.5}
.flm-ah{fill:color-mix(in srgb,var(--ink) 55%,transparent);stroke:none}
.lit .flm-ed{stroke:var(--ink)}
.lit .flm-ah{fill:var(--ink)}
.dim{opacity:.4}
.flm-hit{stroke:transparent;stroke-width:10;pointer-events:stroke}
.flm-at{position:absolute}
.flm-nd{display:flex;flex-direction:column;align-items:center;gap:4px;width:100%;margin:0;padding:0;border:0;border-radius:7px;background:none;color:var(--ink);font:inherit;text-align:center}
.flm-at.flm-nd{position:absolute}
button.flm-nd{cursor:pointer}
button.flm-nd:focus-visible{outline:2px solid var(--sel);outline-offset:1px}
.flm-th{position:relative;display:block;flex:none;margin-bottom:1px}
.flm-nd.hv .flm-th{box-shadow:0 0 0 2px var(--ink)}
.flm-nd b{max-width:100%;font:600 11px/15px var(--body);overflow-wrap:anywhere}
.flm-sub{font:500 11px/14px var(--mono);color:var(--muted)}
/* refer the whole screen: beside the print's top, shown on hover and focus */
.flm-ref{position:absolute;right:0;top:0;display:grid;place-items:center;width:22px;height:22px;padding:0;border:0;border-radius:7px;background:var(--tile);color:var(--ink);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--ink) 14%,transparent);cursor:pointer;opacity:0;transition:opacity .14s}
.flm-ref.on,.flm-ref:focus-visible{opacity:1}
.flm-ref:focus-visible{outline:2px solid var(--sel);outline-offset:1px}
.flm-nd.gh .flm-th{border-radius:4px;outline:1px dashed color-mix(in srgb,var(--ink) 50%,transparent);outline-offset:-1px}
.flm-nd.gh b{color:var(--muted)}
.flm-key{display:flex;flex-wrap:wrap;gap:5px 14px;font:400 12px/16px var(--body);color:var(--muted);white-space:nowrap}
.flm-key span{display:flex;align-items:center;gap:8px}
.flm-key svg{width:26px;height:8px;fill:none;stroke:color-mix(in srgb,var(--ink) 55%,transparent);stroke-width:1.5}
.flm-key i{width:12px;height:16px;margin:0 7px;border-radius:2px;outline:1px dashed color-mix(in srgb,var(--ink) 50%,transparent)}
.flm-fail{margin:auto;padding:16px;font:500 13px/18px var(--body);color:var(--muted);text-align:center}
@media (prefers-reduced-motion:reduce){.flm-ref{transition:none}}
</style>
