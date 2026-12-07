<script setup lang="ts">
// The Objects tab (design boards SidekickObjects, SidekickObjectsStates, SidekickObjectsNotes, 6 Dec): each value on a screen,
// traced by one line to the backend field behind it, directly or through a function. Expanded (the panel fills the window): the
// screen with its marked boxes, the function steps, the object panels, the detail of the selection; one line is one mapping.
// Colour is the object, style is the kind: direct solid; through a function solid to the amber step, dotted from it; object
// refers to object dash-dot grey right of the panels; static dotted grey, no line; not known yet dashed amber. In the panel
// (not expanded) it is a plain list: element, field path, function. Selection changes opacity and stroke width only, 140 ms;
// no box moves or resizes. The agent gives the mapping with work_draft link {objects}; a change reads it again (part "objects").
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import Icon from "../../../ui/Icon.vue";
import { api, toast } from "../../../ui/api";
import { place, boxRef, type FrameAnswer } from "../../../works/pictures";
import { refer } from "../../../works/refer";
import { tellAgent } from "../../../works/draft";
import { workHead } from "../../../works/store";
import { chainOf, countLines, elbow, fieldTip, folds, hueOf, listRows, litOf, objOf, spread, stepAt, useMark, type ObjElement, type ObjScreen, type ObjectsAnswer, type Selection } from "../../../works/objects";
import type { ViewProps, ViewSay } from "./registry";

const props = defineProps<ViewProps>();
const emit = defineEmits<{ say: [ViewSay] }>();
const o = ref<ObjectsAnswer | null>(null), failed = ref(false), frame = ref<number | null>(null);
let asked = 0;
// the selection is declared before the workId watch below, which clears it at once (immediate)
const sel = ref<Selection>(null), hover = ref<Selection>(null), openStep = ref<string | null>(null), usedOnly = ref(false), openObj = ref<string | null>(null);
async function load() {
  const n = ++asked;
  try {
    const r = await api<ObjectsAnswer>(`v1/panel/works/${props.workId}/objects`);
    if (n !== asked) return;
    o.value = r; failed.value = false;
    const ids = [...r.screens.map((s) => s.frame), ...r.unmapped.map((u) => u.frame)];
    if (frame.value === null || !ids.includes(frame.value)) frame.value = r.screens[0]?.frame ?? r.unmapped[0]?.frame ?? null;
  } catch { if (n === asked) failed.value = true; }
}
watch(() => props.workId, () => { o.value = null; frame.value = null; sel.value = null; void load(); }, { immediate: true });
watch(() => props.rev, () => void load());
// the notes board: Objects opens the Sidekick in its expanded mode
onMounted(() => { if (!props.wide) emit("say", { wide: true }); });

const tabsList = computed(() => (o.value ? [...o.value.screens.map((s) => ({ frame: s.frame, name: s.name })), ...o.value.unmapped].sort((a, b) => a.frame - b.frame) : []));
const s = computed<ObjScreen | null>(() => o.value?.screens.find((x) => x.frame === frame.value) ?? null);
const unmapped = computed(() => o.value?.unmapped.find((x) => x.frame === frame.value) ?? null);
const level = computed(() => (!o.value ? (failed.value ? "failed" : "load") : !tabsList.value.length ? "empty" : s.value ? "board" : "unmapped"));
const counts = computed(() => (s.value ? countLines(s.value.counts) : []));
const hm = (t: number) => new Date(t).toTimeString().slice(0, 5);
watch(s, (v) => emit("say", { foot: v ? `Mapping given by ${v.by}${v.build ? ` after build ${v.build}` : ""}, ${hm(v.at)}` : null }), { immediate: true });
const agent = computed(() => { const h = workHead(props.workId); return h?.agent ?? h?.chats[0]?.agent ?? null; });

// ---------- selection ----------
watch(frame, () => { sel.value = null; hover.value = null; openStep.value = null; openObj.value = null; });
const lit = computed(() => (s.value ? litOf(s.value, hover.value ?? sel.value) : null));
const dimEl = (l: string) => !!lit.value && !lit.value.els.has(l);
const dimField = (p: string) => !!lit.value && !lit.value.fields.has(p);
const selEl = computed(() => (sel.value?.kind === "el" && s.value ? s.value.elements.find((e) => e.label === (sel.value as { label: string }).label) ?? null : null));
const selField = computed(() => {
  if (sel.value?.kind !== "field" || !s.value) return null;
  const p = sel.value.path, ob = s.value.objects.find((x) => x.id === objOf(p)), f = ob?.fields.find((x) => `${ob.id}.${x.key}` === p);
  return ob && f ? { ob, f, path: p } : null;
});
function pickEl(l: string) { sel.value = sel.value?.kind === "el" && sel.value.label === l ? null : { kind: "el", label: l }; if (sel.value === null) openStep.value = null; }
function pickField(p: string) { sel.value = sel.value?.kind === "field" && sel.value.path === p ? null : { kind: "field", path: p }; openStep.value = null; }
function pickStep(l: string) { openStep.value = openStep.value === l ? null : l; sel.value = { kind: "el", label: l }; }
function esc(e: KeyboardEvent) { if (e.key === "Escape" && (sel.value || openStep.value)) { e.preventDefault(); sel.value = null; openStep.value = null; } }

// ---------- object panels ----------
const fold = computed(() => !!s.value && folds(s.value.objects.length));
const isOpen = (id: string) => !fold.value || (openObj.value ?? s.value!.objects[0]!.id) === id;
const hue = (id: string) => (s.value ? hueOf(s.value, id) : "#888");
const rows = (ob: ObjScreen["objects"][number]) => ob.fields.filter((f) => !usedOnly.value || f.uses.length || f.ref);
const usedOf = (ob: ObjScreen["objects"][number]) => `${ob.fields.filter((f) => f.uses.length).length}/${ob.fields.length} used`;
const tip = (ob: ObjScreen["objects"][number], f: ObjScreen["objects"][number]["fields"][number]) => (s.value ? fieldTip(s.value, ob, f) : "");
const elOf = (l: string) => s.value?.elements.find((e) => e.label === l) ?? null;
const valueOf = (p: string) => { const ob = s.value?.objects.find((x) => x.id === objOf(p)); return ob?.fields.find((f) => `${ob.id}.${f.key}` === p)?.value ?? ""; };
const labelOf = (id: string) => s.value?.objects.find((x) => x.id === id)?.label ?? id;
const firstHue = (e: ObjElement) => (e.fields[0] ? hue(objOf(e.fields[0])) : "#888");

// ---------- the steps column and the lines ----------
const nodes = computed(() => (s.value ? s.value.elements.filter((e) => e.kind === "via" || e.kind === "static" || e.kind === "pending") : []));
const bd = ref<HTMLElement | null>(null), stepsEl = ref<HTMLElement | null>(null), objsEl = ref<HTMLElement | null>(null), picArea = ref<HTMLElement | null>(null);
const picBox = ref({ w: 0, h: 0 }), stepY = ref<Record<string, number>>({}), paths = ref<{ k: string; d: string; c: string; cls: string; el: string; field?: string }[]>([]), svgBox = ref({ w: 0, h: 0 });
const NODE_H = 46, GAP = 8;
function fitPicture() {
  const a = picArea.value, sz = s.value?.size;
  if (!a || !sz?.w || !sz.h) return;
  const k = Math.min(a.clientWidth / sz.w, a.clientHeight / sz.h);
  picBox.value = { w: Math.floor(sz.w * k), h: Math.floor(sz.h * k) };
}
const q = (sel: string) => bd.value?.querySelector<HTMLElement>(sel) ?? null;
function rel(el: HTMLElement | null) {
  if (!el || !bd.value) return null;
  const B = bd.value.getBoundingClientRect(), r = el.getBoundingClientRect();
  return { l: r.left - B.left, r: r.right - B.left, t: r.top - B.top, b: r.bottom - B.top, cy: (r.top + r.bottom) / 2 - B.top };
}
/** Step 1: each step at the height of its element, pushed apart; step 2 (next frame): the lines from the drawn boxes. */
function placeSteps() {
  const col = rel(stepsEl.value);
  if (!col || !s.value) return;
  const want = nodes.value.map((e) => (rel(q(`[data-el="${e.label}"]`))?.cy ?? 0) - col.t);
  const ys = spread(want, NODE_H + GAP, NODE_H / 2, col.b - col.t - NODE_H / 2);
  stepY.value = Object.fromEntries(nodes.value.map((e, i) => [e.label, ys[i]!]));
  void nextTick(() => requestAnimationFrame(drawLines));
}
function fieldEnd(p: string) {
  const row = q(`[data-field="${p}"]`), objs = rel(objsEl.value);
  const r = rel(row && row.offsetParent ? row : q(`[data-obj="${objOf(p)}"]`));
  if (!r || !objs) return null;
  return { l: r.l, r: r.r, cy: Math.max(objs.t + 6, Math.min(objs.b - 6, r.cy)) };
}
function drawLines() {
  const sc = s.value, B = bd.value;
  if (!sc || !B) return;
  svgBox.value = { w: B.clientWidth, h: B.clientHeight };
  const out: typeof paths.value = [], objs = rel(objsEl.value);
  if (!objs) return;
  sc.elements.forEach((e, i) => {
    const a = rel(q(`[data-el="${e.label}"]`));
    if (!a) return;
    if (e.kind === "direct") {
      e.fields.forEach((p, j) => { const f = fieldEnd(p); if (f) out.push({ k: `${e.label}-${p}`, d: elbow(a.r, a.cy, f.l, f.cy, objs.l - 12 - ((i + j) % 8) * 6), c: hue(objOf(p)), cls: "direct", el: e.label, field: p }); });
    } else if (e.kind === "via" || e.kind === "pending") {
      const n = rel(q(`[data-step="${e.label}"]`));
      if (!n) return;
      const cx = (a.r + n.l) / 2 + ((i % 5) - 2) * 6;
      out.push({ k: `${e.label}-step`, d: elbow(a.r, a.cy, n.l, n.cy, cx), c: e.kind === "pending" ? "var(--pend)" : firstHue(e), cls: e.kind === "pending" ? "pending" : "direct", el: e.label });
      e.fields.forEach((p, j) => { const f = fieldEnd(p); if (f) out.push({ k: `${e.label}-${p}`, d: elbow(n.r, n.cy, f.l, f.cy, n.r + 14 + ((nodes.value.indexOf(e) + j) % 9) * 7), c: hue(objOf(p)), cls: "via", el: e.label, field: p }); });
    }
  });
  sc.refs.forEach((r, i) => {
    const a = fieldEnd(r.from), b = fieldEnd(r.to);
    if (a && b) out.push({ k: `ref-${i}`, d: elbow(a.r, a.cy, b.r + 4, b.cy, objs.r + 14 + i * 8), c: "var(--muted)", cls: "ref", el: "" });
  });
  paths.value = out;
}
const dimPath = (p: { el: string; field?: string; cls: string }) => (p.cls === "ref" ? !!lit.value : !!lit.value && (!lit.value.els.has(p.el) || (!!p.field && !lit.value.fields.has(p.field))));
let ro: ResizeObserver | undefined, raf = 0;
const redraw = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => { fitPicture(); void nextTick(placeSteps); }); };
onMounted(() => { ro = new ResizeObserver(redraw); });
onBeforeUnmount(() => { ro?.disconnect(); cancelAnimationFrame(raf); });
watch([bd, picArea], ([a, b], [pa, pb]) => { if (pa) ro?.unobserve(pa); if (pb) ro?.unobserve(pb); if (a) ro?.observe(a); if (b) ro?.observe(b); redraw(); }, { flush: "post" });
watch([s, usedOnly, openObj, () => props.wide], () => void nextTick(redraw), { flush: "post" });
watch(openStep, () => void nextTick(() => requestAnimationFrame(drawLines)));

// ---------- detail actions ----------
async function verdict(e: ObjElement, v: "right" | "wrong") {
  if (!s.value) return;
  const next = e.verdict === v ? null : v;
  try { o.value = await api<ObjectsAnswer>(`v1/panel/works/${props.workId}/objects/check`, { body: { frame: s.value.frame, box: e.box, verdict: next } }); }
  catch (err) { toast((err as Error).message); return; }
  if (next === "wrong" && agent.value) void tellAgent(agent.value, `The Objects tab mapping of ${e.label} (${e.shown ?? e.name}) on ${s.value.name} is wrong: it shows ${e.fields.join(", ") || "no field"}${e.via.length ? ` through ${chainOf(e.via)}` : ""}. Read the code again and send the mapping of this frame again with work_draft link {objects}.`);
}
async function referEl(e: ObjElement) {
  if (!s.value) return;
  try {
    const f = await api<FrameAnswer>(`v1/panel/works/${props.workId}/pictures/${s.value.frame}`), b = f.boxes.find((x) => x.key === e.box);
    if (b) await refer(boxRef(props.workId, f, b));
  } catch (err) { toast((err as Error).message); }
}
function askAgent() {
  const a = agent.value, name = unmapped.value?.name;
  if (!a) { toast("No agent is attached to this work"); return; }
  void tellAgent(a, name ? `Map the frame "${name}" on the Objects tab: for each marked box, the backend object field it shows, with work_draft link {objects}.` : "Link a design frame to this work, then map its elements on the Objects tab with work_draft link {objects}.");
  toast("Asked the agent");
}
const alsoFeeds = computed(() => (selEl.value && s.value ? s.value.elements.filter((x) => x.label !== selEl.value!.label && x.fields.some((p) => selEl.value!.fields.includes(p))) : []));
const kindWord = (e: ObjElement) => (e.kind === "via" ? `through ${e.via.length} ${e.via.length === 1 ? "function" : "functions"}` : e.kind === "direct" ? "direct" : e.kind === "static" ? "no object" : "not known yet");
const sourceOf = (id: string) => s.value?.objects.find((x) => x.id === id) ?? null;
const objsOfEl = (e: ObjElement) => [...new Set(e.fields.map(objOf))].map(sourceOf).filter((x): x is NonNullable<ReturnType<typeof sourceOf>> => !!x);
const narrow = computed(() => (s.value ? listRows(s.value) : []));
function openWide(l?: string) { if (l) sel.value = { kind: "el", label: l }; emit("say", { wide: true }); }
</script>

<template>
  <div class="ov" :class="{ wide }" data-tiles tabindex="-1" aria-label="Objects" @keydown="esc">
    <div v-if="level === 'load'" class="sk-grid" aria-busy="true" aria-label="Loading"><section class="sk-t"><i class="sk-skl" style="width:40%" /><i class="sk-skl" /><i class="sk-skl" /></section></div>
    <div v-else-if="level === 'failed'" class="sk-grid" role="alert"><section class="sk-t"><p class="ov-quiet">Could not read the mapping.</p><div class="sk-acts"><button type="button" class="sk-bn go" @click="load">Try again</button></div></section></div>
    <div v-else-if="level === 'empty'" class="ov-empty">
      <div class="ov-empty-in">
        <span class="ov-empty-ic"><Icon name="image" :size="20" /></span>
        <p class="ov-empty-t">No screen linked to this work</p>
        <p class="ov-quiet">Link a frame on the Design tab, or ask the agent to map one after its next build.</p>
        <div class="ov-acts"><button type="button" class="ov-btn" @click="emit('say', { tab: 'design' })"><Icon name="image" :size="14" />Open Design tab</button><button type="button" class="ov-btn go" @click="askAgent"><Icon name="message-circle" :size="14" />Ask the agent</button></div>
      </div>
    </div>
    <template v-else>
      <div class="ov-bar">
        <div class="ov-tabs" role="tablist" aria-label="Screens">
          <button v-for="t in tabsList" :key="t.frame" type="button" role="tab" :aria-selected="frame === t.frame" :class="{ cur: frame === t.frame }" @click="frame = t.frame"><Icon name="image" :size="14" />{{ t.name }}</button>
        </div>
        <span class="ov-sp" />
        <template v-if="s">
          <span v-for="c in counts" :key="c" class="ov-chip">{{ c }}</span>
          <div v-if="wide" class="ov-seg" role="group" aria-label="Fields"><button type="button" :aria-pressed="!usedOnly" :class="{ cur: !usedOnly }" @click="usedOnly = false">All fields</button><button type="button" :aria-pressed="usedOnly" :class="{ cur: usedOnly }" @click="usedOnly = true">Used only</button></div>
          <button v-else type="button" class="ov-btn" @click="openWide()"><Icon name="maximize" :size="14" />Expand</button>
        </template>
      </div>

      <div v-if="level === 'unmapped'" class="ov-empty">
        <div class="ov-empty-in">
          <span class="ov-empty-ic"><Icon name="braces" :size="20" /></span>
          <p class="ov-empty-t">{{ unmapped?.name }} is not mapped yet</p>
          <p class="ov-quiet">The agent gives the mapping after it reads the code: each marked box and the field behind it.</p>
          <div class="ov-acts"><button type="button" class="ov-btn go" @click="askAgent"><Icon name="message-circle" :size="14" />Ask the agent</button></div>
        </div>
      </div>

      <!-- the panel (620 pt): a plain list, element, field path, function; no lines -->
      <ul v-else-if="s && !wide" class="ov-list" aria-label="Elements and their fields">
        <li v-for="r in narrow" :key="r.label"><button type="button" :data-kind="r.kind" @click="openWide(r.label)">
          <span class="ov-lb">{{ r.label }}</span><span class="ov-ln">{{ r.name }}</span><code class="ov-lp">{{ r.path }}</code><code class="ov-lf">{{ r.fn }}</code>
        </button></li>
      </ul>

      <div v-else-if="s" ref="bd" class="ov-bd" :class="{ sel: !!lit }">
        <section class="ov-scr">
          <div class="ov-card ov-shot">
            <header class="ov-ch"><Icon name="image" :size="14" /><b>{{ s.name }}</b><span class="ov-sp" /><code>frame {{ s.frame }}</code></header>
            <div ref="picArea" class="ov-pic">
              <div class="ov-img" :style="{ width: picBox.w + 'px', height: picBox.h + 'px' }">
                <img :src="s.imageUrl.startsWith('/') ? s.imageUrl.slice(1) : s.imageUrl" alt="" draggable="false" @load="redraw" />
                <button v-for="e in s.elements" :key="e.box" type="button" class="ov-box" :data-el="e.label" :data-kind="e.kind"
                        :class="{ dim: dimEl(e.label), on: sel?.kind === 'el' && sel.label === e.label }" :style="{ ...place(e.rect, s.size), '--c': e.kind === 'direct' || e.kind === 'via' ? firstHue(e) : undefined }"
                        :aria-label="`${e.label} ${e.shown ?? e.name}: ${kindWord(e)}`" :aria-pressed="sel?.kind === 'el' && sel.label === e.label"
                        @click="pickEl(e.label)" @mouseenter="hover = { kind: 'el', label: e.label }" @mouseleave="hover = null" />
              </div>
            </div>
          </div>
          <div class="ov-card ov-legend" aria-label="What a line means">
            <p><svg width="46" height="10" aria-hidden="true"><circle cx="3" cy="5" r="2.5" fill="#5b9bff" /><path d="M3 5H46" stroke="#5b9bff" stroke-width="1.6" /></svg><b>Direct</b> field shown as is</p>
            <p><svg width="46" height="10" aria-hidden="true"><path d="M0 5H18" stroke="#5b9bff" stroke-width="1.6" /><rect x="18" y="1" width="8" height="8" rx="2" fill="none" stroke="var(--pend)" stroke-width="1.4" /><path d="M26 5H46" stroke="#5b9bff" stroke-width="1.6" stroke-dasharray="2 3" /></svg><b>Through a function</b> inputs dotted, result solid</p>
            <p><svg width="46" height="10" aria-hidden="true"><path d="M0 5H46" stroke="var(--muted)" stroke-width="1.4" stroke-dasharray="7 3 1.5 3" /></svg><b>Object refers to object</b></p>
            <p><svg width="46" height="10" aria-hidden="true"><rect x="1" y="1" width="16" height="8" rx="2" fill="none" stroke="var(--muted)" stroke-dasharray="1.5 2" /><rect x="24" y="1" width="16" height="8" rx="2" fill="none" stroke="var(--pend)" stroke-dasharray="3 2" /></svg><b>Static</b> dotted, <b>not known yet</b> dashed amber</p>
          </div>
        </section>

        <section ref="stepsEl" class="ov-steps" aria-label="Function steps">
          <template v-for="e in nodes" :key="e.label">
            <span v-if="e.kind === 'static'" class="ov-noobj" :data-step="e.label" :class="{ dim: dimEl(e.label) }" :style="{ top: (stepY[e.label] ?? 0) + 'px' }">no object</span>
            <div v-else-if="e.kind === 'pending'" class="ov-node pend" :data-step="e.label" :class="{ dim: dimEl(e.label) }" :style="{ top: (stepY[e.label] ?? 0) + 'px' }">
              <span class="ov-fn"><Icon name="braces" :size="13" /><i>Working out</i></span><small :title="e.reading ?? undefined">{{ e.reading ? `reading ${e.reading}` : "the agent reads the code" }}</small>
            </div>
            <button v-else type="button" class="ov-node" :data-step="e.label" :class="{ dim: dimEl(e.label), on: sel?.kind === 'el' && sel.label === e.label, open: openStep === e.label }"
                    :style="{ top: (stepY[e.label] ?? 0) + 'px' }" :aria-expanded="openStep === e.label" @click="pickStep(e.label)">
              <span class="ov-fn"><Icon name="braces" :size="13" /><i :title="chainOf(e.via)">{{ chainOf(e.via) }}</i></span><small :title="stepAt(e.via) ?? undefined">{{ stepAt(e.via) }}</small>
              <span v-if="openStep === e.label" class="ov-io">
                <span v-for="p in e.fields" :key="p" class="ov-in"><code :style="{ '--c': hue(objOf(p)) }">{{ p.slice(p.indexOf('.') + 1) }}</code><span>{{ valueOf(p) }}</span></span>
                <span class="ov-out">= {{ e.shown ?? e.name }}</span>
              </span>
            </button>
          </template>
        </section>

        <section ref="objsEl" class="ov-objs" aria-label="Objects" @scroll.passive="drawLines">
          <div v-for="ob in s.objects" :key="ob.id" class="ov-card ov-obj" :data-obj="ob.id" :style="{ '--c': hue(ob.id) }" :class="{ folded: !isOpen(ob.id) }">
            <component :is="isOpen(ob.id) ? 'header' : 'button'" :type="isOpen(ob.id) ? undefined : 'button'" class="ov-oh" @click="isOpen(ob.id) ? undefined : (openObj = ob.id)">
              <span class="ov-oi"><Icon :name="ob.id.includes('user') || ob.id.includes('customer') || ob.id.includes('agent') ? 'user' : 'box'" :size="14" /></span>
              <span class="ov-on"><b>{{ ob.label }}</b><code :title="ob.call ?? ob.source">{{ ob.call ?? ob.source }}</code></span>
              <span class="ov-used">{{ usedOf(ob) }}</span>
            </component>
            <ul v-if="isOpen(ob.id)" class="ov-fields">
              <li v-for="f in rows(ob)" :key="f.key">
                <button type="button" :data-field="`${ob.id}.${f.key}`" :title="tip(ob, f)"
                        :class="{ dim: dimField(`${ob.id}.${f.key}`), unused: !f.uses.length && !f.ref, on: lit?.fields.has(`${ob.id}.${f.key}`) }"
                        @click="pickField(`${ob.id}.${f.key}`)" @mouseenter="hover = { kind: 'field', path: `${ob.id}.${f.key}` }" @mouseleave="hover = null">
                  <code class="ov-k">{{ f.key }}</code><span class="ov-t">{{ f.type }}</span><span class="ov-v">{{ f.value }}</span><span class="ov-u">{{ useMark(f) }}</span>
                </button>
              </li>
            </ul>
          </div>
        </section>

        <svg class="ov-lines" :width="svgBox.w" :height="svgBox.h" aria-hidden="true">
          <defs><marker id="ov-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M8 0L0 4L8 8" fill="none" stroke="var(--muted)" stroke-width="1.4" /></marker></defs>
          <path v-for="p in paths" :key="p.k" :d="p.d" :class="[p.cls, { dim: dimPath(p), hi: !!lit && !dimPath(p) }]" :style="{ stroke: p.c }" :marker-start="p.cls === 'ref' ? 'url(#ov-arrow)' : undefined" />
        </svg>

        <aside class="ov-det ov-card" aria-label="Where it came from">
          <template v-if="selEl">
            <header class="ov-dh"><code class="ov-lb">{{ selEl.label }}</code><b>{{ selEl.name || selEl.text || selEl.boxKind }}</b><span class="ov-chip" :data-kind="selEl.kind">{{ kindWord(selEl) }}</span><span class="ov-sp" /><button type="button" class="sk-ib" aria-label="Close" @click="sel = null"><Icon name="x" :size="14" /></button></header>
            <div class="ov-dsc">
              <div class="ov-two"><div><small>On the screen</small><p class="ov-big">{{ selEl.shown ?? (selEl.text || selEl.name) }}</p></div><div class="ov-r"><small>Box in frame {{ s.frame }}</small><code>x {{ selEl.rect.x }}, y {{ selEl.rect.y }}, {{ selEl.rect.w }} by {{ selEl.rect.h }}</code></div></div>
              <small>Where it came from</small>
              <ol class="ov-src">
                <li><Icon name="image" :size="14" /><div><b>Text in the screen</b><code>{{ selEl.at ?? "the agent gave no file" }}</code></div></li>
                <li v-for="(v, i) in [...selEl.via].reverse()" :key="i"><Icon name="braces" :size="14" /><div><b class="mono">{{ v.fn }}()</b><span v-if="v.does">{{ " " + v.does }}</span><code>{{ v.at ?? "" }}</code>
                  <ul v-if="i === selEl.via.length - 1" class="ov-ins"><li v-for="p in selEl.fields" :key="p"><code :style="{ '--c': hue(objOf(p)) }">{{ p.slice(p.indexOf('.') + 1) }}</code><span>{{ labelOf(objOf(p)) }}</span><span class="ov-v">{{ valueOf(p) }}</span></li></ul></div></li>
                <li v-if="!selEl.via.length && selEl.fields.length"><Icon name="arrow-right" :size="14" /><div><b>Shown as is</b><ul class="ov-ins"><li v-for="p in selEl.fields" :key="p"><code :style="{ '--c': hue(objOf(p)) }">{{ p.slice(p.indexOf('.') + 1) }}</code><span>{{ labelOf(objOf(p)) }}</span><span class="ov-v">{{ valueOf(p) }}</span></li></ul></div></li>
                <li v-for="ob in objsOfEl(selEl)" :key="ob.id"><Icon name="box" :size="14" /><div><b>{{ ob.label }} loaded from {{ ob.source }}</b><code>{{ ob.call ?? ob.source }}<span v-if="ob.status" class="ov-chip">{{ ob.status }}</span></code></div></li>
                <li v-if="selEl.kind === 'static'"><Icon name="file-code" :size="14" /><div><b>No object</b>: static copy that lives only in the code</div></li>
                <li v-if="selEl.kind === 'pending' || selEl.kind === 'unknown'"><Icon name="hourglass" :size="14" /><div><b>Not known yet</b><span>{{ selEl.reading ? ` the agent reads ${selEl.reading}` : " no entry in the mapping" }}</span></div></li>
              </ol>
              <template v-if="alsoFeeds.length"><small>The same fields also feed</small><div class="ov-also"><button v-for="x in alsoFeeds" :key="x.label" type="button" class="ov-chip" @click="pickEl(x.label)">{{ x.label }} {{ x.shown ?? x.name }}</button></div></template>
              <template v-if="selEl.how"><small>How sure</small><div class="ov-sure" :class="{ guess: selEl.how === 'guessed' }"><Icon name="eye" :size="14" /><div><b>{{ selEl.how === "read" ? "Read from the code" : "Guessed" }}</b>{{ selEl.how === "read" ? ", not guessed" : " from a name match, not read" }}<code>{{ s.by }}<template v-if="s.build"> · build {{ s.build }}</template> <span class="ov-chip ok">checked {{ hm(s.at) }}</span></code></div></div></template>
            </div>
            <div class="ov-dact">
              <button type="button" class="ov-btn" :aria-pressed="selEl.verdict === 'right'" :class="{ on: selEl.verdict === 'right' }" @click="verdict(selEl, 'right')"><Icon name="check" :size="14" />Looks right</button>
              <button type="button" class="ov-btn" :aria-pressed="selEl.verdict === 'wrong'" :class="{ bad: selEl.verdict === 'wrong' }" @click="verdict(selEl, 'wrong')"><Icon name="flag" :size="14" />Mark as wrong</button>
              <button type="button" class="ov-btn go wide2" @click="referEl(selEl)"><Icon name="quote" :size="14" />Refer in chat</button>
            </div>
          </template>
          <template v-else-if="selField">
            <header class="ov-dh"><code class="ov-k" :style="{ '--c': hue(selField.ob.id) }">{{ selField.path }}</code><span class="ov-chip">feeds {{ selField.f.uses.length }} {{ selField.f.uses.length === 1 ? "element" : "elements" }}</span><span class="ov-sp" /><button type="button" class="sk-ib" aria-label="Close" @click="sel = null"><Icon name="x" :size="14" /></button></header>
            <div class="ov-dsc">
              <div class="ov-two"><div><small>Value</small><p class="ov-big">{{ selField.f.value }}</p></div><div class="ov-r"><small>Type</small><code>{{ selField.f.type || "value" }}</code></div></div>
              <small>Where it comes from</small>
              <ol class="ov-src">
                <li><Icon name="box" :size="14" /><div><b>{{ selField.ob.label }} loaded from {{ selField.ob.source }}</b><code>{{ selField.ob.call ?? selField.ob.source }}</code></div></li>
                <li v-if="selField.f.ref"><Icon name="link" :size="14" /><div><b>Joins {{ selField.f.ref }}</b></div></li>
              </ol>
              <small>What it feeds</small>
              <ol class="ov-src">
                <li v-for="l in selField.f.uses" :key="l"><Icon :name="elOf(l)?.via.length ? 'braces' : 'arrow-right'" :size="14" /><div><button type="button" class="ov-chip" @click="pickEl(l)">{{ l }} {{ elOf(l)?.shown ?? elOf(l)?.name }}</button>
                  <span>{{ elOf(l)?.via.length ? ` through ${chainOf(elOf(l)!.via)}` : " shown as is" }}</span><code v-if="elOf(l)?.via.length">{{ stepAt(elOf(l)!.via) }}</code></div></li>
                <li v-if="!selField.f.uses.length"><Icon name="minus" :size="14" /><div>Not on this screen</div></li>
              </ol>
            </div>
          </template>
          <div v-else class="ov-hint"><Icon name="braces" :size="18" /><p>Click an element on the screen to see where its value comes from, or a field to see what it feeds.</p>
            <p class="ov-quiet">{{ s.counts.unknown ? `${s.counts.unknown} ${s.counts.unknown === 1 ? "element is" : "elements are"} not known yet.` : "Every element is known." }}</p></div>
        </aside>
      </div>
    </template>
  </div>
</template>

<style scoped>
.ov{display:flex;flex-direction:column;min-height:0;height:100%;outline:none;--line:color-mix(in srgb,var(--ink) 9%,transparent)}
.ov-quiet{margin:0;font:400 13px/1.45 var(--body);color:var(--muted)}
.ov-sp{flex:1}
.ov-bar{flex:none;display:flex;align-items:center;gap:8px;margin:12px 16px 0;min-width:0}
.ov-tabs{display:flex;gap:6px;min-width:0;overflow:hidden}
.ov-tabs button{flex:none;display:flex;align-items:center;gap:8px;height:34px;padding:0 14px;border:1px solid var(--line);border-radius:10px;background:transparent;color:var(--muted);font:500 13px/1 var(--body);cursor:pointer;transition:background .14s,color .14s}
.ov-tabs button.cur{background:color-mix(in srgb,var(--ink) 8%,transparent);color:var(--ink);border-color:color-mix(in srgb,var(--ink) 18%,transparent)}
.ov-chip{flex:none;display:inline-flex;align-items:center;gap:6px;height:22px;padding:0 8px;border-radius:6px;background:color-mix(in srgb,var(--ink) 7%,transparent);color:var(--muted);font:500 12px/1 var(--mono);white-space:nowrap;border:0}
button.ov-chip{cursor:pointer}
.ov-chip[data-kind="via"]{background:color-mix(in srgb,var(--pend) 16%,transparent);color:var(--pend)}
.ov-chip.ok{background:color-mix(in srgb,#34d399 16%,transparent);color:#34d399}
.ov-seg{display:flex;gap:2px;padding:3px;border-radius:10px;background:color-mix(in srgb,var(--ink) 6%,transparent)}
.ov-seg button{height:28px;padding:0 14px;border:0;border-radius:8px;background:transparent;color:var(--muted);font:600 13px/1 var(--body);cursor:pointer}
.ov-seg button.cur{background:color-mix(in srgb,var(--ink) 12%,transparent);color:var(--ink)}
.ov-btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;height:32px;padding:0 14px;border:0;border-radius:10px;background:color-mix(in srgb,var(--ink) 8%,transparent);color:var(--ink);font:600 13px/1 var(--body);cursor:pointer;transition:background .14s}
.ov-btn:hover{background:color-mix(in srgb,var(--ink) 13%,transparent)}
.ov-btn.go{background:var(--ink);color:var(--panel, #111)}
.ov-btn.on{background:color-mix(in srgb,#34d399 22%,transparent)}
.ov-btn.bad{background:color-mix(in srgb,var(--bad) 24%,transparent)}
.ov-empty{flex:1;display:grid;place-items:center;margin:12px 16px 16px;border:1px solid var(--line);border-radius:14px}
.ov-empty-in{display:grid;justify-items:center;gap:10px;max-width:440px;text-align:center}
.ov-empty-ic{display:grid;place-items:center;width:44px;height:44px;border-radius:12px;background:color-mix(in srgb,var(--ink) 7%,transparent);color:var(--muted)}
.ov-empty-t{margin:6px 0 0;font:650 16px/1.3 var(--body);color:var(--ink)}
.ov-acts{display:flex;gap:8px;margin-top:8px}
/* the panel's plain list */
.ov-list{list-style:none;margin:10px 16px 16px;padding:0;display:grid;gap:2px}
.ov-list button{width:100%;display:grid;grid-template-columns:36px minmax(0,1fr);grid-template-areas:"l n" ". p" ". f";gap:2px 8px;padding:8px 10px;border:0;border-radius:10px;background:transparent;text-align:left;color:var(--ink);cursor:pointer}
.ov-list button:hover{background:color-mix(in srgb,var(--ink) 6%,transparent)}
.ov-lb{grid-area:l;font:600 12px/18px var(--mono);color:var(--muted)}
.ov-ln{grid-area:n;font:500 14px/18px var(--body);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ov-lp{grid-area:p;font:12px/16px var(--mono);color:#5b9bff;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ov-lf{grid-area:f;font:12px/16px var(--mono);color:var(--pend);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ov-list [data-kind="static"] .ov-lp,.ov-list [data-kind="static"] .ov-lf{color:var(--muted)}
/* the board: screen, steps, objects, detail; the lines sit over the first three */
.ov-bd{position:relative;flex:1;min-height:0;display:grid;grid-template-columns:minmax(300px,380px) minmax(220px,1fr) minmax(360px,420px) minmax(380px,448px);column-gap:40px;margin:12px 16px 12px;--dim:.22}
.ov-card{border:1px solid var(--line);border-radius:12px;background:color-mix(in srgb,var(--ink) 3%,transparent)}
.ov-scr{display:flex;flex-direction:column;gap:12px;min-height:0;position:relative;z-index:1}
.ov-shot{flex:1;min-height:0;display:flex;flex-direction:column;padding:0 10px 10px}
.ov-ch{flex:none;display:flex;align-items:center;gap:8px;height:40px;padding:0 4px;color:var(--ink);font:600 13px/1 var(--body)}
.ov-ch code{font:12px/1 var(--mono);color:var(--muted)}
.ov-pic{flex:1;min-height:0;display:grid;place-items:start center}
.ov-img{position:relative;border-radius:8px;overflow:hidden;background:#fff}
.ov-img img{display:block;width:100%;height:100%;user-select:none}
.ov-box{position:absolute;padding:0;border:1.5px solid color-mix(in srgb,var(--c,#5b9bff) 55%,transparent);border-radius:4px;background:color-mix(in srgb,var(--c,#5b9bff) 6%,transparent);cursor:pointer;transition:opacity .14s,border-color .14s,box-shadow .14s}
.ov-box[data-kind="static"]{--c:#9ca3af;border-style:dotted;background:transparent}
.ov-box[data-kind="pending"],.ov-box[data-kind="unknown"]{--c:var(--pend);border-style:dashed;background:transparent}
.ov-box:hover{border-color:var(--c,#5b9bff)}
.ov-box.on{border-color:var(--c,#5b9bff);box-shadow:0 0 0 3px color-mix(in srgb,var(--c,#5b9bff) 30%,transparent)}
.ov-box.dim{opacity:.3}
.ov-legend{flex:none;display:grid;gap:6px;padding:12px 14px;font:400 12px/1.3 var(--body);color:var(--muted)}
.ov-legend p{display:flex;align-items:center;gap:10px;margin:0}
.ov-legend b{color:var(--ink);font-weight:600}
.ov-steps{position:relative;min-height:0;z-index:2;pointer-events:none}
.ov-node,.ov-noobj{position:absolute;left:50%;translate:-50% -50%;pointer-events:auto;transition:opacity .14s}
.ov-node{display:grid;gap:3px;width:min(300px,100%);min-height:46px;padding:7px 12px;border:1px solid color-mix(in srgb,var(--pend) 45%,transparent);border-radius:10px;background:color-mix(in srgb,var(--pend) 7%,var(--panel,#16161a));text-align:left;cursor:pointer}
.ov-node.on{border-color:var(--pend);box-shadow:0 0 0 1px var(--pend)}
.ov-node.open{z-index:3;translate:-50% -23px}
.ov-node.pend{border-style:dashed;cursor:default}
.ov-node.dim,.ov-noobj.dim{opacity:var(--dim)}
.ov-fn{display:flex;align-items:center;gap:8px;min-width:0;font:600 12.5px/1.2 var(--mono);color:var(--ink);overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.ov-fn :deep(svg){flex:none;color:var(--pend)}
.ov-fn i{min-width:0;overflow:hidden;text-overflow:ellipsis;font-style:normal}
.ov-node small{padding-left:21px;font:11.5px/1.2 var(--mono);color:var(--muted);overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.ov-io{display:grid;gap:4px;margin-top:6px;padding-top:6px;border-top:1px solid var(--line)}
.ov-in{display:flex;justify-content:space-between;gap:8px;font:12px/1.4 var(--mono);color:var(--ink)}
.ov-in code,.ov-ins code{padding:1px 6px;border-radius:4px;background:color-mix(in srgb,var(--c) 22%,transparent);color:color-mix(in srgb,var(--c) 70%,var(--ink));font:600 12px/1.4 var(--mono)}
.ov-out{font:600 12px/1.4 var(--mono);color:var(--pend)}
.ov-noobj{padding:3px 8px;border-radius:6px;background:color-mix(in srgb,var(--ink) 6%,transparent);font:11.5px/1.2 var(--mono);color:var(--muted)}
.ov-objs{position:relative;z-index:1;min-height:0;overflow-y:auto;overflow-x:hidden;display:flex;flex-direction:column;gap:12px;scrollbar-width:thin}
.ov-obj{flex:none;transition:opacity .14s}
.ov-oh{display:flex;align-items:center;gap:10px;width:100%;padding:10px 12px;border:0;background:transparent;color:var(--ink);text-align:left;font:inherit}
button.ov-oh{cursor:pointer}
.ov-oi{display:grid;place-items:center;width:28px;height:28px;border-radius:8px;background:color-mix(in srgb,var(--c) 20%,transparent);color:var(--c)}
.ov-on{display:grid;min-width:0;flex:1}
.ov-on b{font:650 14px/1.25 var(--body)}
.ov-on code{font:11.5px/1.3 var(--mono);color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ov-used{font:11.5px/1 var(--mono);color:var(--muted);padding:4px 6px;border-radius:6px;background:color-mix(in srgb,var(--ink) 6%,transparent)}
.ov-fields{list-style:none;margin:0;padding:0 0 6px}
.ov-fields button{width:100%;display:grid;grid-template-columns:minmax(0,auto) minmax(0,1fr) minmax(0,auto) 34px;align-items:center;gap:10px;height:30px;padding:0 12px;border:0;background:transparent;color:var(--ink);text-align:left;cursor:pointer;transition:opacity .14s,background .14s}
.ov-fields button:hover,.ov-fields button.on{background:color-mix(in srgb,var(--c) 12%,transparent)}
.ov-fields button.unused{opacity:.5}
.ov-fields button.dim{opacity:var(--dim)}
.ov-k{padding:2px 6px;border-radius:4px;background:color-mix(in srgb,var(--c) 18%,transparent);color:color-mix(in srgb,var(--c) 65%,var(--ink));font:600 12px/1.3 var(--mono);white-space:nowrap}
.ov-t{font:11.5px/1 var(--mono);color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ov-v{font:12px/1 var(--mono);color:var(--ink);text-align:right;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:180px}
.ov-u{font:11.5px/1 var(--mono);color:var(--muted);text-align:right}
.ov-lines{position:absolute;inset:0;z-index:1;pointer-events:none;overflow:visible}
.ov-lines path{fill:none;stroke-width:1.5;opacity:.75;transition:opacity .14s,stroke-width .14s}
.ov-lines path.via{stroke-dasharray:2 3}
.ov-lines path.pending{stroke-dasharray:5 4}
.ov-lines path.ref{stroke-dasharray:7 3 1.5 3;stroke-width:1.2}
.ov-lines path.dim{opacity:.12}
.ov-lines path.hi{opacity:1;stroke-width:2.2}
/* the detail column */
.ov-det{position:relative;z-index:2;min-height:0;display:flex;flex-direction:column;overflow:hidden}
.ov-dh{flex:none;display:flex;align-items:center;gap:8px;padding:10px 10px 10px 14px;border-bottom:1px solid var(--line);color:var(--ink);font:600 14px/1.2 var(--body)}
.ov-dh .ov-lb{padding:2px 6px;border-radius:5px;background:color-mix(in srgb,var(--ink) 8%,transparent);color:var(--ink)}
.ov-dsc{flex:1;min-height:0;overflow-y:auto;display:flex;flex-direction:column;gap:10px;padding:12px 14px}
.ov-dsc > small{font:500 12.5px/1 var(--body);color:var(--muted);margin-top:4px}
.ov-two{display:flex;justify-content:space-between;gap:12px}
.ov-two small{font:500 12.5px/1.4 var(--body);color:var(--muted)}
.ov-r{display:grid;justify-items:end;align-content:start;gap:6px}
.ov-r code{font:12px/1.3 var(--mono);color:var(--muted)}
.ov-big{margin:4px 0 0;font:650 24px/1.2 var(--body);color:var(--ink);word-break:break-word}
.ov-src{list-style:none;margin:0;padding:0;display:grid;border:1px solid var(--line);border-radius:10px}
.ov-src > li{display:grid;grid-template-columns:16px minmax(0,1fr);gap:10px;padding:10px 12px;border-top:1px solid var(--line);font:400 13px/1.45 var(--body);color:var(--ink)}
.ov-src > li:first-child{border-top:0}
.ov-src > li > :deep(svg){margin-top:2px;color:var(--muted)}
.ov-src code{display:block;font:12px/1.5 var(--mono);color:var(--muted)}
.ov-src .mono{font-family:var(--mono)}
.ov-ins{list-style:none;margin:6px 0 0;padding:0;display:grid;gap:4px}
.ov-ins li{display:grid;grid-template-columns:auto 1fr auto;gap:10px;align-items:center;font:12px/1.4 var(--mono);color:var(--muted)}
.ov-also{display:flex;flex-wrap:wrap;gap:6px}
.ov-sure{display:grid;grid-template-columns:16px minmax(0,1fr);gap:10px;padding:10px 12px;border:1px solid var(--line);border-radius:10px;font:400 13px/1.45 var(--body);color:var(--ink)}
.ov-sure code{display:flex;align-items:center;gap:8px;margin-top:4px;font:12px/1.4 var(--mono);color:var(--muted)}
.ov-sure.guess{border-color:color-mix(in srgb,var(--pend) 50%,transparent)}
.ov-sure.guess b{color:var(--pend)}
.ov-dact{flex:none;display:grid;grid-template-columns:1fr 1fr;gap:8px;padding:12px 14px 14px}
.ov-dact .wide2{grid-column:1 / -1}
.ov-hint{display:grid;align-content:center;justify-items:center;gap:10px;height:100%;padding:24px;text-align:center;color:var(--muted)}
.ov-hint p{margin:0;max-width:300px;font:400 13.5px/1.5 var(--body);color:var(--ink)}
.ov-hint .ov-quiet{color:var(--muted)}
@media (prefers-reduced-motion:reduce){.ov-box,.ov-node,.ov-noobj,.ov-obj,.ov-fields button,.ov-lines path,.ov-btn{transition:none}}
</style>
