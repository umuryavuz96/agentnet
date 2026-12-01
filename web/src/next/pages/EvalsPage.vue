<script setup lang="ts">
// Evals (agentnet-mac Sources/Screens/Stats/EvalsScreen.swift): the whole-system saving on top, the brains as a list on
// the left, the picked brain's charts, arms and exam on the right. Read only; Command R reloads.
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from "vue";
import "../pagekit/kit.css";
import PageFrame from "./PageFrame.vue";
import Toast from "../pagekit/Toast.vue";
import ArmChart from "../pagekit/ArmChart.vue";
import Sheet from "../pagekit/Sheet.vue";
import Table from "../ui/Table.vue";
import Pill from "../ui/Pill.vue";
import Menu from "../ui/Menu.vue";
import Empty from "../ui/Empty.vue";
import Loading from "../ui/Loading.vue";
import AnButton from "../ui/AnButton.vue";
import type { Column } from "../ui/table";
import type { MenuItem } from "../ui/menu";
import { api, toast } from "../../ui/api";
import { copy } from "../../ui/copy";
import { ARM_TIME_HELP, armLabel, armName, armTime, cell, cellMeasured, cellMoney, current, examsOf, floors, gridArms, money, pairArms, percent, score, signed, state, verdict, type Arm, type Evals, type Exam } from "../pagekit/evals";

const data = ref<Evals | null>(null), err = ref(""), busy = ref(false);
async function load() {
  if (busy.value) return;
  busy.value = true;
  try { data.value = await api<Evals>("v1/panel/evals"); err.value = ""; } catch (e) { err.value = (e as Error).message; }
  finally { busy.value = false; }
}
const reload = () => void load().then(() => { if (!err.value) toast("Reloaded"); });
function key(e: KeyboardEvent) { if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === "r") { e.preventDefault(); reload(); } }
let timer: ReturnType<typeof setInterval> | undefined;
onMounted(() => { void load(); timer = setInterval(() => { if (!document.hidden) void load(); }, 60_000); addEventListener("keydown", key); });
onBeforeUnmount(() => { clearInterval(timer); removeEventListener("keydown", key); });

const picked = ref<string | null>(null), listEl = ref<HTMLElement | null>(null);
const brains = computed(() => data.value?.brains ?? []);
const brain = computed(() => (data.value ? current(data.value, picked.value) : null));
const arms = computed(() => (brain.value ? pairArms(brain.value) : []));
const exams = computed(() => (data.value && brain.value ? examsOf(data.value, brain.value.name) : []));
const allArms = computed(() => (brain.value && !brain.value.smoke ? brain.value.arms : []));
const armKey = (a: Arm) => `${a.version}|${a.lessons}|${a.arm}`;
const grid = computed(() => (data.value && brain.value ? gridArms(data.value, brain.value.name) : []));
const costTop = computed(() => Math.max(0.01, ...arms.value.map((a) => a.costPerPassed ?? 0)) * 1.25);
const put = (s: string) => void copy(s).then((ok) => toast(ok ? "Copied" : "Could not copy"));

function move(e: KeyboardEvent) {
  const d = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
  if (!d) return;
  e.preventDefault();
  const i = brains.value.findIndex((b) => b.name === brain.value?.name), n = Math.min(brains.value.length - 1, Math.max(0, i + d));
  picked.value = brains.value[n]!.name;
  void nextTick(() => listEl.value?.querySelectorAll<HTMLElement>("[role=option]")[n]?.focus());
}
const menuFor = ref<{ name: string; at: { x: number; y: number } } | null>(null);
function context(name: string, e: MouseEvent) { picked.value = name; menuFor.value = { name, at: { x: e.clientX, y: e.clientY } }; }
function listKey(name: string, e: KeyboardEvent) {
  if (e.key !== "ContextMenu" && !(e.shiftKey && e.key === "F10")) return;
  e.preventDefault();
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
  menuFor.value = { name, at: { x: r.left + 24, y: r.bottom - 8 } };
}

const armSel = ref<string | null>(null), examSel = ref<string | null>(null), open = ref<Exam | null>(null);
const ARM_COLS: Column<Arm>[] = [
  { key: "arm", title: "Arm", min: 120, sort: armLabel },
  { key: "mtime", title: "Median time", width: 100, min: 80, align: "right", sort: (a) => (a.measured ? a.medianTimeMs : a.medianWallMs) },
  { key: "mcost", title: "Median cost", width: 100, min: 80, align: "right", sort: (a) => a.medianCost },
  { key: "quality", title: "Quality", width: 80, min: 60, align: "right", sort: (a) => a.meanQuality },
  { key: "finished", title: "Finished", width: 80, min: 64, align: "right", sort: (a) => (a.measured ? a.finished / a.measured : null), droppable: true },
  { key: "tasks", title: "Tasks", width: 60, min: 50, align: "right", sort: (a) => a.tasks, droppable: true },
  { key: "tries", title: "Tries", width: 56, min: 44, align: "right", sort: (a) => a.tries, droppable: true },
  { key: "pass", title: "Pass", width: 60, min: 46, align: "right", sort: (a) => a.passRate },
  { key: "all", title: "All repeats", width: 90, min: 70, align: "right", sort: (a) => a.reliability, droppable: true },
  { key: "cost", title: "$ / passed", width: 88, min: 70, align: "right", sort: (a) => a.costPerPassed, droppable: true },
];
const examCols = computed<Column<Exam>[]>(() => [
  { key: "exam", title: "Exam", min: 160, sort: (e) => e.id },
  { key: "kind", title: "Kind", width: 80, min: 60, sort: (e) => e.kind, droppable: true },
  { key: "project", title: "Project", width: 100, min: 70, sort: (e) => e.project, droppable: true },
  { key: "checks", title: "Hidden checks", width: 106, min: 70, sort: (e) => e.checks, droppable: true },
  ...grid.value.map((arm, i): Column<Exam> => ({ key: `arm${i}`, title: arm, width: 128, min: 112, sort: (e) => { const c = cell(data.value!, e.brain, e.id, arm); return c ? c.pass / Math.max(1, c.tries) : null; } })),
]);
const taskText = (e: Exam) => [e.what, ...e.steps.map((s, i) => `${i + 1}. ${s}`)].join("\n");
const armMenu = (a: Arm): MenuItem[] => [{ label: "Copy Arm", icon: "copy", run: () => put(armName(a, allArms.value)) }];
const examMenu = (e: Exam): MenuItem[] => [{ label: "Show Task", icon: "info", run: () => { open.value = e; } }, { label: "Copy Exam ID", icon: "copy", run: () => put(e.id) }, { label: "Copy Task Text", icon: "file-text", run: () => put(taskText(e)) }];
</script>

<template>
  <PageFrame title="Evals">
    <template #summary><template v-if="brains.length"><b class="an-num">{{ brains.length }}</b> {{ brains.length === 1 ? "brain" : "brains" }} examined<template v-if="data!.system?.savedUsdEstimate != null"> · saved {{ signed(data!.system.savedUsdEstimate) }} (estimate)</template></template></template>
    <template #actions><AnButton icon="rotate-ccw" :disabled="busy" aria-keyshortcuts="Meta+R" @click="reload">Reload</AnButton></template>
    <Empty v-if="err && !data" icon="triangle-alert" title="Could not load the evals" :hint="err"><AnButton small @click="load">Try Again</AnButton></Empty>
    <Loading v-else-if="!data" :rows="8" />
    <div v-else-if="!brains.length" class="none an-glass"><Empty icon="flask" title="No exam run yet" hint="Run bun scripts/evals/run.ts <task> --brain <name> on the server and the charts appear here." /></div>
    <template v-else>
      <section v-if="data.system?.brains.length" class="strip an-glass" aria-label="Whole system">
        <div v-for="s in data.system.brains" :key="s.brain">
          <span>{{ s.brain }}: USD per passed try, base vs lessons</span>
          <template v-if="s.ready"><b class="an-num">{{ money(s.baseUsd) }} vs {{ money(s.lessonsUsd) }}</b><span>saved {{ signed(s.savedUsd) }} over {{ s.jobs }} real jobs</span></template>
          <template v-else><b class="wait">waiting for paired runs</b><span>{{ s.pairedTasks }} of {{ s.needed }} paired tasks</span></template>
        </div>
        <div><span>Saved so far (estimate)</span><b class="an-num">{{ data.system.savedUsdEstimate == null ? "waiting for paired runs" : signed(data.system.savedUsdEstimate) }}</b></div>
        <p>{{ data.system.basis }}.</p>
      </section>
      <div class="evals">
        <ul ref="listEl" class="brains an-glass" role="listbox" aria-label="Brains" @keydown="move">
          <li v-for="b in brains" :key="b.name" role="option" :aria-selected="b.name === brain?.name" :tabindex="b.name === brain?.name ? 0 : -1" @click="picked = b.name" @contextmenu.prevent="context(b.name, $event)" @keydown="listKey(b.name, $event)">
            <span><b>{{ b.name }}</b><small class="an-num" title="Frozen exam tasks">{{ examsOf(data, b.name).length }}</small></span>
            <small>{{ state(b) }}</small>
          </li>
        </ul>
        <section v-if="brain" :key="brain.name" class="detail an-glass" :aria-label="brain.name">
          <header>
            <h2>{{ brain.name }}</h2>
            <Pill v-if="brain.smoke" tone="neutral" :dot="false">smoke only, no verdict</Pill>
            <Pill v-else-if="!brain.paired.ready" tone="neutral" :dot="false">waiting for paired runs</Pill>
            <Pill v-if="brain.noiseBand != null" tone="neutral" :dot="false">A/A noise ±{{ Math.round(brain.noiseBand * 100) }}% cost</Pill>
            <Pill v-if="floors(brain.paired.effect)" tone="neutral" :dot="false">{{ floors(brain.paired.effect) }}</Pill>
            <Pill v-if="brain.paired.ready && brain.paired.effect" :tone="brain.paired.effect.verdict === 'better' ? 'ok' : brain.paired.effect.verdict === 'worse' ? 'bad' : 'neutral'">{{ verdict(brain.paired.effect.verdict) }}</Pill>
          </header>
          <p v-if="brain.smoke">Only hand-seeded smoke tasks ran for this brain. They are too easy to separate arms, so there are no charts.</p>
          <p v-else-if="!brain.paired.ready">{{ brain.paired.tasks }} of {{ brain.paired.needed }} tasks have both a base and a lessons run. Charts appear from {{ brain.paired.needed }} paired tasks.</p>
          <div v-else-if="arms.length" class="charts">
            <ArmChart title="Pass rate" :values="arms.map((a) => a.passRate)" :labels="arms.map(armLabel)" :top="1" :format="percent" :label="`Pass rate of ${brain.name} per arm`" />
            <ArmChart title="Cost per passed task" :values="arms.map((a) => a.costPerPassed)" :labels="arms.map(armLabel)" :top="costTop" :format="money" :noise="brain.noiseBand" :label="`Cost per passed task of ${brain.name} per arm`" />
          </div>
          <div v-if="allArms.length" class="arms" :style="{ height: 38 + allArms.length * 34 + 'px' }">
            <Table id="evals-arms" label="Arms" :rows="allArms" :columns="ARM_COLS" :row-key="armKey" :selected="armSel" :row-menu="armMenu" @update:selected="armSel = $event">
              <template #cell-arm="{ row }"><span class="an-k-mono">{{ armName(row, allArms) }}</span></template>
              <template #cell-mtime="{ row }"><span class="an-num" :title="ARM_TIME_HELP">{{ armTime(row) }}</span></template>
              <template #cell-mcost="{ row }"><span class="an-num">{{ money(row.medianCost) }}</span></template>
              <template #cell-quality="{ row }"><span class="an-num" title="Hidden checks passed and the grade against the reference fix, averaged">{{ score(row.meanQuality) }}</span></template>
              <template #cell-finished="{ row }"><span class="an-num">{{ row.measured ? `${row.finished}/${row.measured}` : "–" }}</span></template>
              <template #cell-tasks="{ row }"><span class="an-num">{{ row.tasks }}</span></template>
              <template #cell-tries="{ row }"><span class="an-num">{{ row.tries }}</span></template>
              <template #cell-pass="{ row }"><span class="an-num">{{ percent(row.passRate) }}</span></template>
              <template #cell-all="{ row }"><span class="an-num" title="Tasks that passed every try">{{ percent(row.reliability) }}</span></template>
              <template #cell-cost="{ row }"><span class="an-num">{{ money(row.costPerPassed) }}</span></template>
            </Table>
          </div>
          <p class="sub"><b>{{ brain.name }} exam</b> {{ exams.length }} frozen tasks</p>
          <div class="exam">
            <Table :id="`evals-exam-${brain.name}`" :label="`${brain.name} exam`" :rows="exams" :columns="examCols" :row-key="(e: Exam) => e.id" :selected="examSel" :row-menu="examMenu" roomy @update:selected="examSel = $event" @open="(e: Exam) => (open = e)">
              <template #cell-exam="{ row }"><div class="an-k-cell2" :title="taskText(row)"><b>{{ row.id }}</b><span class="an-k-dim">{{ row.what }}</span></div></template>
              <template #cell-kind="{ row }">{{ row.kind }}</template>
              <template #cell-project="{ row }">{{ row.project }}</template>
              <template #cell-checks="{ row }"><span class="an-num">{{ row.checks }}{{ row.proof ? " + proof" : "" }}</span></template>
              <template v-for="(arm, i) in grid" :key="arm" #[`cell-arm${i}`]="{ row }">
                <div v-if="cell(data!, row.brain, row.id, arm)" class="an-k-cell2 an-num" title="Passed tries and cost, then quality and time" :class="{ 'an-k-bad': !cell(data!, row.brain, row.id, arm)!.pass }"><span>{{ cell(data!, row.brain, row.id, arm)!.pass }}/{{ cell(data!, row.brain, row.id, arm)!.tries }} · {{ cellMoney(cell(data!, row.brain, row.id, arm)!) }}</span><span v-if="cellMeasured(cell(data!, row.brain, row.id, arm)!)">{{ cellMeasured(cell(data!, row.brain, row.id, arm)!) }}</span></div>
                <span v-else class="an-k-muted">–</span>
              </template>
              <template #empty><Empty icon="flask" :title="`No frozen exam tasks for ${brain.name}`" /></template>
            </Table>
          </div>
        </section>
      </div>
    </template>
    <Menu :open="!!menuFor" :at="menuFor?.at" :items="[{ label: 'Copy Name', icon: 'copy', run: () => put(menuFor!.name) }]" label="Brain" @close="menuFor = null" />
    <Sheet :open="!!open" :width="560" :height="460" label="Exam task" @close="open = null">
      <template v-if="open">
        <h2 class="an-k-title">{{ open.id }}</h2>
        <div class="task"><p class="an-k-body">{{ open.what }}</p><ol v-if="open.steps.length"><li v-for="(s, i) in open.steps" :key="i">{{ s }}</li></ol></div>
        <div class="foot"><AnButton icon="copy" @click="put(taskText(open))">Copy Task Text</AnButton><span class="an-k-grow" /><AnButton kind="primary" @click="open = null">Done</AnButton></div>
      </template>
    </Sheet>
    <Toast />
  </PageFrame>
</template>

<style scoped>
.none{flex:1;display:grid;place-items:center;border-radius:var(--an-radius-card)}
.strip{display:flex;align-items:flex-start;gap:28px;flex:none;min-width:0;padding:12px 16px;border-radius:var(--an-radius-card)}
.strip>div{display:flex;flex-direction:column;gap:2px;min-width:0}
.strip span{margin:0;font:var(--an-font-meta);color:var(--an-muted)}
.strip p,.detail>p{margin:0;font:var(--an-font-note);color:var(--an-muted)}
.strip b{font:700 20px/1.3 var(--an-sans)} /* EvalsScreen.swift systemStrip */
.strip b.wait{font-size:15px;color:var(--an-muted)}
.strip p{margin-left:auto;max-width:420px;text-align:right}
.evals{display:grid;grid-template-columns:clamp(220px,20%,300px) minmax(0,1fr);grid-template-rows:minmax(0,1fr);gap:var(--an-space-gap);flex:1;min-width:0;min-height:0}
.brains{display:flex;flex-direction:column;gap:2px;min-height:0;margin:0;padding:8px;overflow:auto;list-style:none;border-radius:var(--an-radius-card)}
.brains li{display:flex;flex-direction:column;gap:2px;flex:none;min-height:44px;padding:5px 10px;border-radius:8px;cursor:pointer}
.brains li:hover{background:var(--an-ink-6)}
.brains li[aria-selected="true"]{background:var(--an-soft-sel)}
.brains span{display:flex;align-items:center;gap:6px;font:var(--an-font-small)}
.brains b{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.brains small{font:var(--an-font-meta);color:var(--an-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
/* a short window: the detail scrolls inside itself and the exam table keeps a useful height */
.detail{display:flex;flex-direction:column;gap:12px;min-width:0;min-height:0;padding:16px;overflow:auto;border-radius:var(--an-radius-card)}
.detail>*{flex:none}
.detail header{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
h2{margin:0;font:var(--an-font-card-title)}
.charts{display:flex;gap:var(--an-space-gap)}
.arms{display:flex;flex-direction:column;min-height:0}
.detail>.sub{font-variant-numeric:tabular-nums}
.detail>.exam{display:flex;flex-direction:column;flex:1 0 220px;min-height:220px}
.task{flex:1;min-height:0;overflow:auto}
.task ol{margin:8px 0 0;padding-left:20px;font:var(--an-font-small);line-height:1.7}
.foot{display:flex;gap:8px}
</style>
