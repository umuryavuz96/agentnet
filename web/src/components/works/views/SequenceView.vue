<script setup lang="ts">
// The Code tab's Flow view: one user action as a numbered sequence through the same types the Structure view draws, read
// from the code on request. Lanes are the types in the order the action reaches them; a step the approved plan does not
// have is red, with its difference number. The lanes and rows are computed (sequenceModel), never placed by hand.
import { computed, onBeforeUnmount, ref, watch } from "vue";
import Icon from "../../../ui/Icon.vue";
import Select from "../../../ui/Select.vue";
import Skel from "../../../ui/Skel.vue";
import ZoomMap from "../../ZoomMap.vue";
import { ago as agoS } from "../../../ui/api";
import { REFER_LABEL, referFrom, vRefer } from "../../../works/referMenu";
import { codeNodeRef, readGraph, sequenceModel, type GraphAnswer } from "./graphApi";
import type { ViewProps } from "./registry";

const props = defineProps<ViewProps>();
const ago = (ms: number | null | undefined) => agoS(ms ? ms / 1000 : null); // the works store keeps milliseconds
const data = ref<GraphAnswer | null>(null), loaded = ref(false), failed = ref(false);
const entry = ref<string | null>(null), sel = ref<number | null>(null);
let asked = 0;
async function load() {
  const n = ++asked;
  const g = await readGraph(props.workId, entry.value);
  if (n !== asked) return;
  if (g) { data.value = g; failed.value = false; entry.value = g.sequence?.entry ?? entry.value; } else failed.value = true;
  loaded.value = true;
}
watch(() => props.workId, () => { data.value = null; loaded.value = false; entry.value = null; sel.value = null; void load(); }, { immediate: true });
watch(() => props.rev, () => void load());
function start(id: string) { if (!id) return; entry.value = id; sel.value = null; void load(); }

const nodes = computed(() => new Map((data.value?.diff?.nodes ?? []).map((n) => [n.id, n])));
const nameOf = (id: string) => nodes.value.get(id)?.name ?? id.split("::").pop() ?? id;
const seq = computed(() => (data.value?.sequence ? sequenceModel(data.value.sequence.entry, data.value.sequence.steps, nameOf) : null));
const flowName = computed(() => data.value?.flows.find((f) => f.entry === entry.value)?.name ?? null);
/** Where an action can start: the plan's flows first, then the changed types, then the rest. */
const starts = computed(() => {
  const ns = [...(data.value?.diff?.nodes ?? [])].filter((n) => n.diff !== "missing");
  const rank = (s?: string) => (s === "changed" || s === "new" ? 0 : 1);
  return ns.sort((a, b) => rank(a.state) - rank(b.state) || a.name.localeCompare(b.name));
});
const options = computed(() => [
  ...(entry.value ? [] : [{ value: "", label: "Pick where the action starts" }]),
  ...(data.value?.flows ?? []).map((f) => ({ value: f.entry, label: f.name, hint: "plan" })),
  ...starts.value.map((n) => ({ value: n.id, label: n.name, ...(n.state === "changed" || n.state === "new" ? { hint: n.state } : {}) })),
]);
const step = computed(() => seq.value?.rows.find((r) => r.n === sel.value) ?? null);

// geometry from the model: equal lanes across the box's width (110 to 160 px each; more lanes are reached by panning, ZoomMap)
const ROW = 46, TOP = 44;
const box = ref<HTMLElement | null>(null), boxW = ref(520);
const ro = new ResizeObserver(([e]) => { if (e) boxW.value = e.contentRect.width; });
watch(box, (el, old) => { if (old) ro.unobserve(old); if (el) ro.observe(el); });
onBeforeUnmount(() => ro.disconnect());
const LANE = computed(() => Math.min(160, Math.max(110, Math.floor(boxW.value / Math.max(1, seq.value?.lanes.length ?? 1)))));
const width = computed(() => Math.max(1, seq.value?.lanes.length ?? 1) * LANE.value);
const height = computed(() => TOP + Math.max(1, seq.value?.rows.length ?? 0) * ROW + 16);
// opens at 100 %, from the first lane and step
const opens = () => 1;
const cx = (i: number) => i * LANE.value + LANE.value / 2;
// a step's label sits in the arrow's span after its number circle (12 px out, 9 px radius): 21 px, plus a gap
const LABEL_GAP = 30, MONO_CH = 6.6; // MONO_CH: width of one 11 px mono character
/** Shortens an SVG label to about `chars` characters; the full text is in the step detail and the lane title. */
const fit = (t: string, chars: number) => (t.length > chars ? t.slice(0, Math.max(3, Math.floor(chars) - 1)) + "…" : t);
const sha = (v?: string | null) => (v ? v.slice(0, 7) : "");
const stepRef = (id: string, line: number | null) => () => {
  const n = nodes.value.get(id);
  return (codeNodeRef(props.workId, { name: nameOf(id), file: n?.file, line: line ?? n?.line, endLine: line ?? n?.endLine }, data.value?.diff?.version ?? null, data.value?.at ?? Date.now()));
};
defineExpose({ reload: load });
</script>

<template>
  <div class="sv">
    <template v-if="!loaded"><Skel :lines="2" /><div class="sv-box sv-sk" aria-hidden="true" /></template>
    <template v-else-if="failed && !data"><p class="sv-none">Could not read the code. It tries again on the next change.</p><div class="sk-acts"><button type="button" class="sk-bn go" @click="load">Try again<kbd>↩</kbd></button></div></template>
    <p v-else-if="!data?.diff?.nodes.length" class="sv-none">{{ data?.note ?? "No code to follow yet: the flow is read from the code once the branch has changes." }}</p>
    <template v-else>
      <div class="sv-pick">
        <Select id="sv-start" label="Action" :model-value="entry ?? ''" :options="options" @update:model-value="start" />
      </div>
      <h3 class="sv-h">{{ flowName ?? (entry ? `From ${nameOf(entry)}` : "No action picked") }}<span class="sv-dim num">Read from the code at {{ sha(data.diff.version) }}</span></h3>

      <p v-if="seq && !seq.rows.length" class="sv-none">{{ nameOf(seq.lanes[0]!.id) }} calls no other type of this branch.</p>
      <div v-else-if="seq" ref="box" class="sv-box" :style="{ height: `${height + 46}px` }">
        <ZoomMap :w="width" :h="height" :title="flowName ?? 'Flow of the action'" :open="opens">
        <svg class="sv-svg" :width="width" :height="height" :viewBox="`0 0 ${width} ${height}`" role="group" aria-label="Sequence">
          <defs><marker id="sv-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L8,4 L0,8 z" fill="var(--ink)" /></marker>
            <marker id="sv-arrow-bad" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L8,4 L0,8 z" fill="var(--bad)" /></marker></defs>
          <g v-for="(l, i) in seq.lanes" :key="l.id" class="sv-lane">
            <line :x1="cx(i)" :x2="cx(i)" :y1="TOP - 8" :y2="height - 8" />
            <rect :x="cx(i) - LANE / 2 + 6" y="4" :width="LANE - 12" height="28" rx="7" />
            <text :x="cx(i)" y="23">{{ fit(l.name, (LANE - 20) / 7) }}<title>{{ l.name }}</title></text>
          </g>
          <g v-for="r in seq.rows" :key="r.n" v-refer="stepRef(r.from, r.line)" :class="['sv-step', r.diff, { on: sel === r.n }]" role="button" tabindex="0" :aria-label="`Step ${r.n}: ${nameOf(r.from)} to ${nameOf(r.to)}, ${r.label}`"
             @click="sel = sel === r.n ? null : r.n" @keydown.enter.prevent="sel = r.n" @contextmenu="sel = r.n">
            <rect class="sv-hit" :x="Math.min(cx(r.fromLane), cx(r.toLane)) - 14" :y="TOP + (r.n - 1) * ROW" :width="Math.abs(cx(r.toLane) - cx(r.fromLane)) + 28" :height="ROW" />
            <line :x1="cx(r.fromLane)" :x2="cx(r.toLane) + (r.toLane > r.fromLane ? -3 : 3)" :y1="TOP + (r.n - 1) * ROW + 30" :y2="TOP + (r.n - 1) * ROW + 30" :marker-end="r.diff === 'unplanned' ? 'url(#sv-arrow-bad)' : 'url(#sv-arrow)'" />
            <circle :cx="cx(r.fromLane) + (r.toLane > r.fromLane ? 12 : -12)" :cy="TOP + (r.n - 1) * ROW + 16" r="9" />
            <text class="sv-num" :x="cx(r.fromLane) + (r.toLane > r.fromLane ? 12 : -12)" :y="TOP + (r.n - 1) * ROW + 20">{{ r.n }}</text>
            <text class="sv-lbl" :x="(cx(r.fromLane) + cx(r.toLane)) / 2 + (r.toLane > r.fromLane ? 13 : -13)" :y="TOP + (r.n - 1) * ROW + 22">{{ fit(r.label, (Math.abs(cx(r.toLane) - cx(r.fromLane)) - LABEL_GAP) / MONO_CH) }}</text>
          </g>
        </svg>
        </ZoomMap>
      </div>

      <section v-if="step" class="sv-detail" :aria-label="`Step ${step.n}`">
        <header v-refer="stepRef(step.from, step.line)" class="sv-dh"><span class="sv-n num">{{ step.n }}</span><b>{{ nameOf(step.from) }} → {{ nameOf(step.to) }}</b>
          <button type="button" class="sv-btn" aria-haspopup="menu" @click="referFrom($event.currentTarget as HTMLElement)"><Icon name="message" :size="14" />{{ REFER_LABEL }}</button></header>
        <p><span class="sv-k">Uses</span>{{ step.names.join(", ") || nameOf(step.to) }}</p>
        <p class="num"><span class="sv-k">Where</span>{{ nodes.get(step.from)?.file }}:{{ step.line }}</p>
        <p><span class="sv-k">Plan</span>{{ step.diff === "unplanned" ? "Not in the plan you approved." : data.approved ? "In the plan, and built as planned." : "No approved plan yet." }}</p>
      </section>
      <p class="sv-foot num">Flow read from the code at {{ sha(data.diff.version) }} · {{ ago(data.at) }}</p>
    </template>
  </div>
</template>

<style scoped>
.sv{display:grid;gap:12px;min-width:0}
.sv-none{margin:0;color:var(--muted);font-size:13px}
.sv-dim{color:var(--muted);font:500 11.5px/1.3 var(--mono)}
.sv-pick{display:grid}
.sv-h{margin:0;display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 10px;color:var(--ink);font:600 13.5px/1.35 var(--body)}
.sv-box{display:flex;flex-direction:column;min-height:200px;max-height:min(62vh,606px);overflow:hidden;border:1px solid var(--line);border-radius:12px;background:var(--panel-2)}
.sv-sk{min-height:220px;background:linear-gradient(90deg,transparent,var(--track),transparent);background-size:200% 100%;animation:sv-sh 1.4s linear infinite}
@keyframes sv-sh{to{background-position:-200% 0}}
@media (prefers-reduced-motion:reduce){.sv-sk{animation:none}}
.sv-svg{display:block}
.sv-lane line{stroke:var(--line);stroke-dasharray:3 4}
.sv-lane rect{fill:var(--card);stroke:var(--line)}
.sv-lane text{fill:var(--ink);font:600 11.5px var(--body);text-anchor:middle}
.sv-step{cursor:pointer;outline:none}
.sv-hit{fill:transparent}
.sv-step.on .sv-hit,.sv-step:focus-visible .sv-hit{fill:var(--track)}
.sv-step line{stroke:var(--ink);stroke-width:1.4}
.sv-step circle{fill:var(--track);stroke:var(--line)}
.sv-num{fill:var(--ink);font:700 10.5px var(--mono);text-anchor:middle}
.sv-lbl{fill:var(--ink);font:500 11px var(--mono);text-anchor:middle}
.sv-step.unplanned line{stroke:var(--bad)}
.sv-step.unplanned circle{fill:var(--bad);stroke:var(--bad)}
.sv-step.unplanned .sv-num{fill:#fff}
.sv-step.unplanned .sv-lbl{fill:var(--bad)}
.sv-detail{display:grid;gap:6px;padding:12px;border:1px solid var(--line);border-radius:12px;background:var(--card);font-size:13px;color:var(--ink)}
.sv-detail p{margin:0;overflow-wrap:anywhere}
.sv-dh{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.sv-n{display:inline-grid;place-items:center;min-width:20px;height:20px;padding:0 5px;border-radius:999px;background:var(--track);font:700 11px/1 var(--mono)}
.sv-k{display:inline-block;min-width:52px;color:var(--muted);font:600 11.5px/1.3 var(--body)}
.sv-btn{margin-left:auto;display:inline-flex;align-items:center;gap:6px;min-height:32px;padding:0 12px;border:1px solid var(--line);border-radius:999px;background:transparent;color:var(--ink);font:600 12.5px/1 var(--body);cursor:pointer}
.sv-btn:hover{background:var(--track)}
.sv-foot{margin:0;color:var(--muted);font:500 11.5px/1.4 var(--mono)}
</style>
