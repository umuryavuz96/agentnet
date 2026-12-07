<script setup lang="ts">
// The Code tab in tiles (design page 10, S18 against the plan, S19 the plan before coding): the differences from the approved plan
// (red, with Ask to fix and Accept as built, which tell the work's agent), the Structure tile (parts by layer as chips), the flows,
// and the diagram folded below: the types the branch changed, one level of untouched neighbours in grey, each difference with one
// number that is the same in the list, on the diagram and in the detail. Drawn from the code only (the server reads it at a
// commit); places come from elkjs. Before any code, the plan alone, with Your call (Approve plan, Change).
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import Icon from "../../../ui/Icon.vue";
import Skel from "../../../ui/Skel.vue";
import { ago as agoS } from "../../../ui/api";
import { readItems } from "../../../works/detail";
import { REFER_LABEL, referFrom, vRefer } from "../../../works/referMenu";
import type { ItemView } from "../../../works/view";
import { tellAgent } from "../../../works/draft";
import { workById } from "../../../works/store";
import Tile from "../Tile.vue";
import { approvePlan, codeNodeRef, decisionsFor, layersOf, readGraph, type GraphAnswer } from "./graphApi";
import { focusOf, graphModel, loadElk, place, planModel, type LNode, type Placed } from "./graphLayout";
import type { ViewProps, ViewSay } from "./registry";

const props = defineProps<ViewProps>();
const emit = defineEmits<{ say: [ViewSay] }>();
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

// the tiles
// a plan that waits for the owner is what the Structure tile shows (S19), even when the branch already has code
const layers = computed(() => (pending.value ? layersOf(planModel(pending.value.graph).nodes) : model.value ? layersOf(model.value.nodes) : []));
const parts = computed(() => layers.value.reduce((s, l) => s + l.nodes.length, 0));
const asPlanned = computed(() => (diff.value ? diff.value.nodes.filter((n) => n.diff === "ok" && n.state !== "neighbour").length : 0));
const structureNote = computed(() => (pending.value ? (model.value?.mode === "plan" ? "nothing is written yet" : `${parts.value} parts planned`) : data.value?.approved ? `${parts.value} parts, ${asPlanned.value} as planned` : `${parts.value} parts`));
// a layer is a folder: its last two parts, the whole path on hover
const shortLayer = (l: string) => l.split("/").slice(-2).join("/");
const steps = computed(() => (data.value?.approved ?? data.value?.plan)?.graph.notes ?? []);
const allSteps = ref(false), allDiffs = ref(false);
const chipLook = (n: LNode) => (pending.value ? (n.look === "keep" ? "keep" : "plan") : n.look === "missing" ? "bad" : n.look === "unplanned" || n.look === "new" ? "new" : "");
const agent = computed(() => workById(props.workId)?.chats[0]?.agent ?? null);
const told = ref<"" | "fix" | "accept" | "change">("");
async function tell(kind: "fix" | "accept" | "change", text: string) {
  if (!agent.value || !(await tellAgent(agent.value, text))) return;
  told.value = kind;
}
const askFix = () => tell("fix", `Fix the ${items$.value.length} differences from the plan I approved (Code tab of work ${props.workId}): ${items$.value.map((i) => `${i.n}. ${i.label}${i.on === "node" ? (i.diff === "missing" ? " is in the plan, not in the code" : " is in the code, not in the plan") : ""}`).join("; ")}.`);
const accept = () => tell("accept", `Accept as built: the code of work ${props.workId} is right. Send the plan again to match it, with work_draft link {id: ${props.workId}, plan}.`);
const changing = ref(false), change = ref("");
async function sendChange() { if (change.value.trim()) { await tell("change", `Change the plan of work ${props.workId}: ${change.value.trim()}`); change.value = ""; changing.value = false; } }
const showDiagram = () => { const t = box.value?.closest("section"); t?.scrollIntoView({ block: "nearest", behavior: "smooth" }); };
// what the panel says while this tab is open: the plan waits for the owner, or when the code was read
watch([data, pending], () => {
  if (!data.value) return;
  if (pending.value) emit("say", { meta: { label: "Waiting for your OK", tone: "amber" }, foot: "Coding starts after your OK" });
  else emit("say", { foot: version.value ? `Code read at ${sha(version.value)}` : data.value.plan ? `Plan from ${data.value.plan.by ?? "the agent"}, nothing built yet` : null });
}, { immediate: true });
defineExpose({ reload: load });
</script>

<template>
  <div class="sk-grid gv" data-tiles>
    <template v-if="!loaded">
      <section class="sk-t" aria-busy="true"><i class="sk-skl" style="width:40%" /><i class="sk-skl" /><i class="sk-skl" style="width:70%" /></section>
      <section class="sk-t"><i class="sk-skl" style="width:25%" /><i class="sk-skl" /></section>
    </template>
    <Tile v-else-if="failed && !data" label="Code" tone="red"><p class="sk-big sm">Could not read the code graph. It tries again on the next change.</p><div class="sk-acts"><button type="button" class="sk-bn go" @click="load">Try again<kbd>↩</kbd></button></div></Tile>
    <template v-else-if="data">
      <!-- S18: the code against the plan the owner approved -->
      <Tile v-if="model?.mode === 'code' && data.approved && items$.length" label="Differs from the plan" :count="items$.length" tone="red" data-differs>
        <ol class="sk-ls gv-ds">
          <li v-for="i in (allDiffs ? items$ : items$.slice(0, 5))" :key="i.n">
            <button type="button" :class="['gv-d', { on: selItem?.n === i.n }]" @click="pickItem(i.n)">
              <b>{{ i.label }}{{ i.on === "node" ? (i.diff === "missing" ? " is in the plan, not in the code yet." : " was added and is not in the plan.") : "" }}</b>
              <span class="gv-dm"><span v-if="agent" class="gv-ag"><Icon name="globe" :size="12" />{{ agent }}</span><span>{{ i.file ? `${i.file.split("/").pop()}:${i.line}` : i.diff === "unplanned" ? "new" : "plan" }}</span></span>
            </button>
          </li>
        </ol>
        <button v-if="items$.length > 5" type="button" class="sk-more" @click="allDiffs = !allDiffs">{{ allDiffs ? "Show less" : `+${items$.length - 5} more` }}</button>
        <div class="sk-acts">
          <button type="button" class="sk-bn go" :disabled="!agent || told === 'fix'" @click="askFix">{{ told === "fix" ? "Asked" : "Ask to fix" }}<kbd>↩</kbd></button>
          <button type="button" class="sk-bn" :disabled="!agent || told === 'accept'" @click="accept">{{ told === "accept" ? "Told the agent" : "Accept as built" }}</button>
        </div>
      </Tile>
      <Tile v-else-if="model?.mode === 'code' && data.approved" label="Built as planned" tone="green">
        <p class="sk-big sm">The code matches the plan you approved {{ ago(data.approved.approvedAt) }}.</p>
      </Tile>

      <Tile v-if="model?.mode === 'empty'" label="Code">
        <p class="sk-big sm">{{ data.note ?? "No changed types on this branch yet." }}</p>
        <p class="sk-nil">The agent sends its plan before coding (<code>work_draft link</code> with a plan). It shows here for your OK.</p>
      </Tile>
      <Tile v-else :label="pending ? 'Planned structure' : 'Structure'" data-structure>
        <template #label><span class="gv-of">{{ structureNote }}</span></template>
        <ul class="sk-ls gv-ly">
          <li v-for="l in layers" :key="l.label">
            <span class="gv-lb" :title="l.label">{{ shortLayer(l.label) }}</span>
            <span class="gv-cs">
              <button v-for="n in l.nodes" :key="n.id" type="button" :class="['gv-c', chipLook(n), { on: sel === n.id }]" :title="n.sub" :aria-pressed="sel === n.id" @click="sel = sel === n.id ? null : n.id; showDiagram()"><i v-if="chipLook(n) === 'bad' || chipLook(n) === 'new'" aria-hidden="true" />{{ n.name }}</button>
            </span>
          </li>
        </ul>
        <p v-if="model?.mode === 'code' && !data.plan" class="sk-nil">No plan from the agent yet: this is the code alone.</p>
      </Tile>

      <!-- S19: the plan before coding -->
      <Tile v-if="steps.length" label="Steps" :count="steps.length">
        <ul class="sk-ls"><li v-for="(t, k) in (allSteps ? steps : steps.slice(0, 3))" :key="k" class="gv-st">{{ t }}</li></ul>
        <button v-if="steps.length > 3" type="button" class="sk-more" @click="allSteps = !allSteps">{{ allSteps ? "Show less" : `+${steps.length - 3} more` }}</button>
      </Tile>
      <Tile v-if="pending" label="Your call" tone="amber" data-your-call>
        <p class="sk-nil">Plan{{ pending.rev > 1 ? ` revision ${pending.rev}` : "" }} from {{ pending.by ?? "the agent" }}, {{ ago(pending.at) }}. It waits for you before coding.</p>
        <div class="sk-acts">
          <button type="button" class="sk-bn go" :disabled="busy" @click="approve">Approve plan<kbd>↩</kbd></button>
          <button type="button" class="sk-bn" :disabled="!agent" :aria-expanded="changing" @click="changing = !changing">{{ told === "change" ? "Sent, change again…" : "Change…" }}</button>
        </div>
        <form v-if="changing" class="gv-chg" @submit.prevent="sendChange">
          <textarea v-model="change" rows="2" placeholder="What to change in the plan" aria-label="What to change in the plan" @keydown.enter.exact.prevent="sendChange" />
          <button type="submit" class="sk-bn go" :disabled="!change.trim()">Send<kbd>↩</kbd></button>
        </form>
      </Tile>

      <Tile v-if="data.flows.length" label="Flow" :count="data.flows.length" fold="shut" :sum="data.flows.map((f) => f.name).join(', ')" :id="`gv-${workId}-flow`">
        <ul class="sk-ls"><li v-for="f in data.flows" :key="f.name" class="gv-st">{{ f.name }}<span class="gv-of num">{{ model?.nodes.find((n) => n.id === f.entry)?.name ?? "" }}</span></li></ul>
      </Tile>

      <section v-if="selNode" class="sk-t gv-detail" :aria-label="`${selNode.name} detail`">
        <header v-refer="nodeRef(selNode)" class="gv-dh">
          <span v-if="selNode.n" class="gv-n num" :data-d="selNode.look === 'missing' ? 'missing' : 'unplanned'">{{ selNode.n }}</span>
          <h3 class="gv-dn">{{ selNode.name }}</h3>
          <span :class="['gv-tag', selNode.look]">{{ selNode.sub }}</span>
          <button type="button" class="sk-bn" aria-haspopup="menu" @click="referFrom($event.currentTarget as HTMLElement)"><Icon name="message" :size="14" />{{ REFER_LABEL }}</button>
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

      <Tile v-if="model && model.mode !== 'empty'" label="Diagram" fold="shut" :sum="`${model.nodes.length} parts, ${model.edges.length} links`" :id="`gv-${workId}-diagram`">
        <div ref="box" class="gv-box" :aria-label="model?.mode === 'plan' ? 'The plan as a diagram' : 'The code as a diagram'">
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
        <div class="gv-legend">
          <span v-for="[k, l] in model.mode === 'plan' ? PLAN_LEGEND : LEGEND" :key="k" :class="['gv-key', k]"><i />{{ l }}</span>
          <button v-if="model.hidden || showUntouched" type="button" class="gv-link" @click="showUntouched = !showUntouched">{{ showUntouched ? "Hide untouched" : `Show ${model.hidden} untouched` }}</button>
        </div>
        <p class="gv-foot num">{{ model.mode === "plan" ? `Plan from ${data.plan?.by ?? "the agent"}, nothing built yet` : `Drawn from the code at ${sha(version)}` }} · {{ ago(data.at) }}<template v-if="data.note"> · {{ data.note }}</template></p>
      </Tile>
    </template>
  </div>
</template>

<style scoped>
.gv-of{margin-left:auto;font:400 12.5px/16px var(--body);color:var(--muted);white-space:nowrap}
/* differences: the sentence, then the agent chip and the place */
.gv-d{display:flex;flex-direction:column;gap:7px;width:calc(100% + 16px);margin:-4px -8px;padding:4px 8px;border:0;border-radius:10px;background:none;color:inherit;text-align:left;font:inherit;cursor:pointer;transition:background .14s}
.gv-d:hover,.gv-d.on{background:color-mix(in srgb,var(--ink) 9%,transparent)}
.gv-d b{font:600 14.5px/21px var(--body);color:var(--ink);overflow-wrap:anywhere}
.gv-dm{display:flex;align-items:center;gap:10px;font-size:12.5px;color:var(--muted)}
.gv-ag{display:inline-flex;align-items:center;gap:5px;height:22px;padding:0 9px 0 6px;border-radius:999px;background:color-mix(in srgb,var(--sel) 22%,transparent);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--sel) 45%,transparent);font:600 12px/1 var(--body);color:var(--ink)}
.gv-ds{margin-bottom:2px}
/* structure: a layer label, then the parts as mono chips (red dot differs, amber dot new; outline = planned, not written) */
.gv-ly li{display:grid;grid-template-columns:84px minmax(0,1fr);align-items:center;gap:10px}
.gv-lb{font-size:13px;color:var(--muted);overflow-wrap:anywhere}
.gv-cs{display:flex;flex-wrap:wrap;gap:6px}
.gv-c{display:inline-flex;align-items:center;gap:6px;height:26px;padding:0 10px;border:0;border-radius:999px;background:color-mix(in srgb,var(--ink) 10%,transparent);color:var(--ink);font:500 12.5px/1 var(--mono);cursor:pointer;transition:background .14s}
.gv-c:hover{background:color-mix(in srgb,var(--ink) 18%,transparent)}
.gv-c.on{box-shadow:inset 0 0 0 1.5px var(--ink)}
.gv-c i{width:6px;height:6px;border-radius:50%}
.gv-c.bad{background:color-mix(in srgb,var(--bad) 24%,transparent)}
.gv-c.bad i{background:var(--bad)}
.gv-c.new{background:color-mix(in srgb,var(--pend) 22%,transparent)}
.gv-c.new i{background:var(--pend)}
.gv-c.plan{background:none;box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--ink) 30%,transparent);color:color-mix(in srgb,var(--ink) 80%,transparent)}
.gv-st{display:flex;align-items:baseline;gap:10px;font:600 14px/20px var(--body);color:var(--ink)}
.gv-chg{display:flex;align-items:flex-end;gap:8px}
.gv-chg textarea{flex:1;min-width:0;resize:vertical;padding:8px 10px;border:0;border-radius:10px;background:color-mix(in srgb,var(--ink) 9%,transparent);color:var(--ink);font:400 13.5px/1.4 var(--body)}
.gv-chg textarea:focus-visible{outline:2px solid var(--sel);outline-offset:0}
.gv-detail{gap:10px}
.gv-dim{color:var(--muted);font-size:12.5px;font-weight:400}
.gv-notes{margin:0;padding-left:18px;display:grid;gap:4px;color:var(--ink);font-size:13px;line-height:1.4}
.gv-n{display:inline-grid;place-items:center;min-width:20px;height:20px;padding:0 5px;border-radius:999px;background:var(--bad);color:#fff;font:700 11px/1 var(--mono)}
.gv-box{min-height:220px;max-height:min(62vh,560px);overflow:auto;overscroll-behavior:contain;border-radius:12px;background:color-mix(in srgb,var(--ink) 4%,transparent)}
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
.gv-dh{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.gv-dn{margin:0;color:var(--ink);font:700 15px/1.3 var(--body);overflow-wrap:anywhere}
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
