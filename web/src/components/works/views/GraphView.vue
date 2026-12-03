<script setup lang="ts">
// The Code tab's Structure view: the types the branch changed, one level of untouched neighbours in grey, and the
// approved plan's differences, each with one number that is the same in the list, on the diagram and in the detail.
// Drawn from the code only (the server reads it at a commit); places come from elkjs. Before any code, the plan alone.
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import Icon from "../../../ui/Icon.vue";
import Skel from "../../../ui/Skel.vue";
import { ago as agoS } from "../../../ui/api";
import { readItems } from "../../../works/detail";
import { REFER_LABEL, referFrom, vRefer } from "../../../works/referMenu";
import type { ItemView } from "../../../works/view";
import { approvePlan, codeNodeRef, decisionsFor, readGraph, type GraphAnswer } from "./graphApi";
import { focusOf, graphModel, loadElk, place, type LNode, type Placed } from "./graphLayout";
import type { ViewProps } from "./registry";

const props = defineProps<ViewProps>();
const ago = (ms: number | null | undefined) => agoS(ms ? ms / 1000 : null); // the works store keeps milliseconds
const data = ref<GraphAnswer | null>(null), loaded = ref(false), failed = ref(false), busy = ref(false);
const items = ref<ItemView[]>([]);
const showUntouched = ref(false), sel = ref<string | null>(null);
const placed = shallowRef<Placed | null>(null);
let asked = 0;
async function load() {
  const n = ++asked, id = props.workId;
  const [g, it] = await Promise.all([readGraph(id), readItems(id)]);
  if (n !== asked) return;
  if (g) { data.value = g; failed.value = false; } else failed.value = true;
  items.value = it?.items ?? items.value;
  loaded.value = true;
}
watch(() => props.workId, () => { data.value = null; loaded.value = false; sel.value = null; placed.value = null; void load(); }, { immediate: true });
watch(() => props.rev, () => void load());

// the diagram keeps its natural size up to the panel's width; wider pictures shrink to 75 %, then scroll inside the box
const box = ref<HTMLElement | null>(null), boxW = ref(520);
const ro = new ResizeObserver(([e]) => { if (e) boxW.value = e.contentRect.width; });
watch(box, (el, old) => { if (old) ro.unobserve(old); if (el) ro.observe(el); });
onBeforeUnmount(() => ro.disconnect());
const BOX_H = 560; // the box's tallest height (.gv-box max-height)
const model = computed(() => (data.value ? graphModel(data.value, showUntouched.value) : null));
let laid = 0;
watch(model, async (m) => {
  const n = ++laid;
  if (!m || !m.nodes.length) { placed.value = null; return; }
  const p = await place(m, await loadElk(), boxW.value / BOX_H);
  if (n === laid) placed.value = p;
}, { immediate: true });

const zoom = computed(() => (placed.value ? Math.max(0.75, Math.min(1, boxW.value / Math.max(1, placed.value.w))) : 1));
// a new drawing bigger than the box opens on the touched boxes (focusOf), not on its top-left corner
watch(placed, async (p) => {
  await nextTick();
  const el = box.value;
  if (!p || !el) return;
  const f = focusOf(p);
  el.scrollTo({ left: f.x * zoom.value - el.clientWidth / 2, top: f.y * zoom.value - el.clientHeight / 2 });
});

const diff = computed(() => data.value?.diff ?? null);
const items$ = computed(() => diff.value?.items ?? []);
const pending = computed(() => (data.value?.plan && !data.value.plan.approvedAt ? data.value.plan : null));
const selNode = computed(() => model.value?.nodes.find((x) => x.id === sel.value) ?? null);
const selItem = computed(() => (selNode.value?.n ? items$.value.find((i) => i.n === selNode.value!.n) ?? null : null));
const planNode = computed(() => (selNode.value ? (data.value?.approved ?? data.value?.plan)?.graph.nodes.find((p) => p.name === selNode.value!.name) ?? null : null));
const decisions = computed(() => (selNode.value ? decisionsFor(selNode.value.name, items.value) : []));
const version = computed(() => diff.value?.version ?? null);

function pickItem(n: number) {
  const i = items$.value.find((x) => x.n === n);
  if (!i) return;
  const nodeId = i.on === "node" ? i.ref : model.value?.edges.find((e) => e.id === i.ref)?.from ?? null;
  sel.value = nodeId;
}
const nodeRef = (n: Pick<LNode, "name" | "file" | "line" | "endLine">) => () => codeNodeRef(props.workId, n, version.value, data.value?.at ?? Date.now());
async function approve() {
  busy.value = true;
  const p = await approvePlan(props.workId);
  busy.value = false;
  if (p) void load();
}
const path = (pts: { x: number; y: number }[]) => pts.map((p, i) => `${i ? "L" : "M"}${p.x},${p.y}`).join(" ");
const mid = (pts: { x: number; y: number }[]) => pts[Math.floor(pts.length / 2)]!;
const LEGEND = [["changed", "Changed"], ["new", "New"], ["untouched", "Untouched"], ["missing", "In the plan only"], ["unplanned", "In the code only"]] as const;
const PLAN_LEGEND = [["change", "Will change"], ["add", "Will add"], ["keep", "Stays as it is"]] as const;
const sha = (v: string | null) => (v ? v.slice(0, 7) : "");
defineExpose({ reload: load });
</script>

<template>
  <div class="gv">
    <section v-if="pending" class="gv-plan" aria-label="Plan waiting for approval">
      <p class="gv-plan-t"><Icon name="clipboard-list" :size="14" /><b>Plan{{ pending.rev > 1 ? ` revision ${pending.rev}` : "" }}, written before the code</b><span class="gv-dim">{{ pending.by }} · {{ ago(pending.at) }}</span></p>
      <p class="gv-dim">{{ pending.by }} waits for you before coding.</p>
      <ul v-if="pending.graph.notes?.length" class="gv-notes"><li v-for="(t, i) in pending.graph.notes" :key="i">{{ t }}</li></ul>
      <button type="button" class="gv-btn on" :disabled="busy" @click="approve">Approve plan</button>
    </section>

    <template v-if="!loaded">
      <Skel :lines="2" />
      <div class="gv-box gv-sk" aria-hidden="true" />
    </template>
    <p v-else-if="failed && !data" class="gv-none">Could not read the code graph. It tries again on the next change.</p>
    <template v-else-if="data">
      <section v-if="model?.mode === 'code' && data.approved" class="gv-diffs" aria-label="Differences from the plan">
        <h3 class="gv-h">{{ items$.length ? `${items$.length} difference${items$.length === 1 ? "" : "s"} from the plan you approved` : "Built as planned" }}<span class="gv-dim">{{ ago(data.approved.approvedAt) }}</span></h3>
        <ol v-if="items$.length" class="gv-list">
          <li v-for="i in items$" :key="i.n">
            <button type="button" :class="['gv-row', { on: selItem?.n === i.n }]" @click="pickItem(i.n)">
              <span class="gv-n num" :data-d="i.diff">{{ i.n }}</span>
              <span class="gv-rt"><b>{{ i.label }}</b>{{ i.on === "node" ? (i.diff === "missing" ? " is in the plan, not in the code" : " is in the code, not in the plan") : "" }}</span>
              <span v-if="i.file" class="gv-src num">{{ i.file.split("/").pop() }}:{{ i.line }}</span>
              <span v-else class="gv-src">plan</span>
            </button>
          </li>
        </ol>
      </section>
      <p v-else-if="model?.mode === 'code' && !data.plan" class="gv-dim">No plan from the agent yet: the diagram is the code alone.</p>

      <p v-if="model?.mode === 'empty'" class="gv-none">{{ data.note ?? "No changed types on this branch yet." }}</p>
      <div v-else ref="box" class="gv-box" :aria-label="model?.mode === 'plan' ? 'The plan as a diagram' : 'The code as a diagram'">
        <svg v-if="placed" class="gv-svg" :width="placed.w * zoom" :height="placed.h * zoom" :viewBox="`0 0 ${placed.w} ${placed.h}`" role="group">
          <defs>
            <marker id="gv-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L8,4 L0,8 z" fill="var(--muted)" /></marker>
            <marker id="gv-arrow-bad" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L8,4 L0,8 z" fill="var(--bad)" /></marker>
          </defs>
          <g v-for="g in placed.groups" :key="g.id" class="gv-grp">
            <rect :x="g.x" :y="g.y" :width="g.w" :height="g.h" rx="10" />
            <text :x="g.x + 12" :y="g.y + 18">{{ g.label }}</text>
          </g>
          <g v-for="e in placed.edges" :key="e.id" :class="['gv-edge', e.look]">
            <path :d="path(e.points)" :marker-end="e.look === 'plain' ? 'url(#gv-arrow)' : 'url(#gv-arrow-bad)'" />
          </g>
          <g v-for="n in placed.nodes" :key="n.id" v-refer="nodeRef(n)" :class="['gv-node', n.look, { on: sel === n.id }]" :transform="`translate(${n.x},${n.y})`" role="button" tabindex="0"
             :aria-label="`${n.name}, ${n.sub}${n.n ? `, difference ${n.n}` : ''}`" @click="sel = sel === n.id ? null : n.id" @keydown.enter.prevent="sel = n.id" @contextmenu="sel = n.id">
            <rect :width="n.w" :height="n.h" rx="8" />
            <text class="gv-nm" x="12" y="19">{{ n.name }}</text>
            <text class="gv-sub" x="12" y="35">{{ n.sub }}</text>
            <g v-if="n.n" class="gv-badge" :transform="`translate(${n.w},0)`"><circle r="9" /><text dy="4">{{ n.n }}</text></g>
          </g>
          <template v-for="e in placed.edges" :key="'b' + e.id">
            <g v-if="e.n && e.look === 'unplanned'" class="gv-badge" :transform="`translate(${mid(e.points).x},${mid(e.points).y})`"><circle r="9" /><text dy="4">{{ e.n }}</text></g>
          </template>
        </svg>
        <div v-else class="gv-sk" />
      </div>
      <div v-if="model && model.mode !== 'empty'" class="gv-legend">
        <span v-for="[k, l] in model.mode === 'plan' ? PLAN_LEGEND : LEGEND" :key="k" :class="['gv-key', k]"><i />{{ l }}</span>
        <button v-if="model.hidden || showUntouched" type="button" class="gv-link" @click="showUntouched = !showUntouched">{{ showUntouched ? "Hide untouched" : `Show ${model.hidden} untouched` }}</button>
      </div>

      <section v-if="selNode" class="gv-detail" :aria-label="`${selNode.name} detail`">
        <header v-refer="nodeRef(selNode)" class="gv-dh">
          <span v-if="selNode.n" class="gv-n num" :data-d="selNode.look === 'missing' ? 'missing' : 'unplanned'">{{ selNode.n }}</span>
          <h3 class="gv-dn">{{ selNode.name }}</h3>
          <span :class="['gv-tag', selNode.look]">{{ selNode.sub }}</span>
          <button type="button" class="gv-btn" aria-haspopup="menu" @click="referFrom($event.currentTarget as HTMLElement)"><Icon name="message" :size="14" />{{ REFER_LABEL }}</button>
        </header>
        <p v-if="selItem" class="gv-dline">{{ selItem.diff === "missing" ? `${selItem.label}: in the plan you approved, not in the code yet.` : `${selItem.label}: the code has it, the plan does not.` }}</p>
        <div v-if="selNode.file" class="gv-dsec">
          <h4>Files</h4>
          <p class="gv-file num"><span>{{ selNode.file }}:{{ selNode.line }}–{{ selNode.endLine }}</span><span v-if="selNode.added || selNode.removed"><b class="add">+{{ selNode.added ?? 0 }}</b> <b class="rem">−{{ selNode.removed ?? 0 }}</b></span></p>
        </div>
        <div class="gv-dsec">
          <h4>Decisions</h4>
          <p v-if="!decisions.length" class="gv-dim">No decision in this work names {{ selNode.name }}.</p>
          <ul v-else class="gv-notes"><li v-for="d in decisions" :key="d.id">{{ d.text }}<span class="gv-dim"> · {{ ago(d.at) }}</span></li></ul>
        </div>
        <div class="gv-dsec">
          <h4>Plan</h4>
          <p v-if="planNode" class="gv-dim">{{ planNode.change === "add" ? "Planned as new" : planNode.change === "keep" ? "Planned to stay as it is" : "Planned to change" }}{{ planNode.note ? `: ${planNode.note}` : "." }}</p>
          <p v-else class="gv-dim">Not in the plan.</p>
        </div>
      </section>

      <p class="gv-foot num">{{ model?.mode === "plan" ? `Plan from ${data.plan?.by ?? "the agent"}, nothing built yet` : `Drawn from the code at ${sha(version)}` }} · {{ ago(data.at) }}<template v-if="data.note"> · {{ data.note }}</template></p>
    </template>
  </div>
</template>

<style scoped>
.gv{display:grid;gap:12px;min-width:0}
.gv-dim{color:var(--muted);font-size:12.5px;font-weight:400}
.gv-none{margin:0;color:var(--muted);font-size:13px}
.gv-h{margin:0;display:flex;align-items:baseline;gap:8px;color:var(--ink);font:600 13.5px/1.35 var(--body)}
.gv-plan{display:grid;gap:6px;padding:12px;border:1px dashed var(--sel);border-radius:12px;background:color-mix(in srgb,var(--sel) 7%,transparent)}
.gv-plan p{margin:0}
.gv-plan-t{display:flex;align-items:center;gap:8px;color:var(--ink);font-size:13px}
.gv-plan .gv-btn{justify-self:start}
.gv-notes{margin:0;padding-left:18px;display:grid;gap:4px;color:var(--ink);font-size:13px;line-height:1.4}
.gv-btn{display:inline-flex;align-items:center;gap:6px;min-height:32px;padding:0 12px;border:1px solid var(--line);border-radius:999px;background:transparent;color:var(--ink);font:600 12.5px/1 var(--body);cursor:pointer;transition:background-color .15s var(--ease)}
.gv-btn:hover{background:var(--track)}
.gv-btn.on{background:var(--ink);border-color:var(--ink);color:var(--bg)}
.gv-btn:disabled{opacity:.5;cursor:default}
.gv-list{list-style:none;margin:0;padding:0;display:grid;gap:2px}
.gv-row{width:100%;display:grid;grid-template-columns:auto minmax(0,1fr) auto;align-items:center;gap:10px;min-height:36px;padding:4px 8px;border:0;border-radius:8px;background:transparent;color:var(--ink);font:400 13px/1.35 var(--body);text-align:left;cursor:pointer}
.gv-row:hover,.gv-row.on{background:var(--track)}
.gv-rt{overflow-wrap:anywhere}
.gv-src{color:var(--muted);font:500 11.5px/1 var(--mono)}
.gv-n{display:inline-grid;place-items:center;min-width:20px;height:20px;padding:0 5px;border-radius:999px;background:var(--bad);color:#fff;font:700 11px/1 var(--mono)}
.gv-box{min-height:220px;max-height:min(62vh,560px);overflow:auto;overscroll-behavior:contain;border:1px solid var(--line);border-radius:12px;background:var(--panel-2)}
.gv-sk{min-height:220px;background:linear-gradient(90deg,transparent,var(--track),transparent);background-size:200% 100%;animation:gv-sh 1.4s linear infinite}
@keyframes gv-sh{to{background-position:-200% 0}}
@media (prefers-reduced-motion:reduce){.gv-sk{animation:none}}
.gv-svg{display:block}
.gv-grp rect{fill:color-mix(in srgb,var(--ink) 3%,transparent);stroke:var(--line)}
.gv-grp text{fill:var(--muted);font:600 11px var(--body);letter-spacing:.02em}
.gv-edge path{fill:none;stroke:var(--muted);stroke-width:1.3;opacity:.7}
.gv-edge.missing path{stroke:var(--bad);stroke-dasharray:5 4;opacity:1}
.gv-edge.unplanned path{stroke:var(--bad);opacity:1;stroke-width:1.6}
.gv-node{cursor:pointer;outline:none}
.gv-node rect{fill:var(--card);stroke:var(--line);stroke-width:1.2;transition:stroke-width .15s var(--ease)}
.gv-node .gv-nm{fill:var(--ink);font:600 12.5px var(--body)}
.gv-node .gv-sub{fill:var(--muted);font:500 10.5px var(--mono)}
.gv-node.changed rect{stroke:var(--sel);stroke-width:1.6}
.gv-node.new rect{stroke:var(--on);stroke-width:1.6;fill:color-mix(in srgb,var(--on) 8%,var(--card))}
.gv-node.untouched rect{fill:var(--panel-2)}
.gv-node.untouched .gv-nm{fill:var(--muted)}
.gv-node.missing rect{stroke:var(--bad);stroke-dasharray:6 4;fill:transparent;stroke-width:1.6}
.gv-node.unplanned rect{stroke:var(--bad);stroke-width:2}
.gv-node.add rect,.gv-node.change rect{stroke:var(--sel);stroke-dasharray:6 4;fill:transparent;stroke-width:1.5}
.gv-node.keep rect{stroke:var(--muted);stroke-dasharray:6 4;fill:transparent}
.gv-node.on rect,.gv-node:focus-visible rect{stroke:var(--ink);stroke-width:2.4}
.gv-badge circle{fill:var(--bad)}
.gv-badge text{fill:#fff;font:700 10.5px var(--mono);text-anchor:middle}
.gv-legend{display:flex;flex-wrap:wrap;align-items:center;gap:6px 14px;color:var(--muted);font-size:12px}
.gv-key{display:inline-flex;align-items:center;gap:6px}
.gv-key i{width:14px;height:10px;border-radius:3px;border:1.5px solid var(--line);background:var(--card)}
.gv-key.changed i{border-color:var(--sel)}
.gv-key.new i{border-color:var(--on)}
.gv-key.untouched i{background:var(--panel-2)}
.gv-key.missing i{border:1.5px dashed var(--bad);background:transparent}
.gv-key.unplanned i{border:2px solid var(--bad)}
.gv-key.add i,.gv-key.change i{border:1.5px dashed var(--sel);background:transparent}
.gv-key.keep i{border:1.5px dashed var(--muted);background:transparent}
.gv-link{margin-left:auto;border:0;background:none;color:var(--sel);font:600 12px/1 var(--body);cursor:pointer;padding:6px 0}
.gv-detail{display:grid;gap:10px;padding:12px;border:1px solid var(--line);border-radius:12px;background:var(--card)}
.gv-dh{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.gv-dn{margin:0;color:var(--ink);font:700 15px/1.3 var(--body);overflow-wrap:anywhere}
.gv-dh .gv-btn{margin-left:auto}
.gv-tag{padding:2px 8px;border-radius:999px;background:var(--track);color:var(--muted);font:600 11px/1.4 var(--mono)}
.gv-tag.changed{color:var(--sel)}
.gv-tag.new{color:var(--on)}
.gv-tag.missing,.gv-tag.unplanned{color:var(--bad);background:var(--bad-bg)}
.gv-dline{margin:0;color:var(--ink);font-size:13px}
.gv-dsec{display:grid;gap:4px}
.gv-dsec h4{margin:0;color:var(--muted);font:600 11.5px/1.3 var(--body);text-transform:uppercase;letter-spacing:.04em}
.gv-dsec p{margin:0}
.gv-file{display:flex;justify-content:space-between;gap:12px;color:var(--ink);font:500 12px/1.4 var(--mono);overflow-wrap:anywhere}
.add{color:var(--on)} .rem{color:var(--bad)}
.gv-foot{margin:0;color:var(--muted);font:500 11.5px/1.4 var(--mono)}
</style>
