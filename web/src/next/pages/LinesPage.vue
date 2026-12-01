<script setup lang="ts">
// Lines (agentnet-mac Sources/Screens/Lines/LinesScreen.swift): every agent line in a table, the picked line's detail in
// the reading pane beside it.
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import "../pagekit/kit.css";
import PageFrame from "./PageFrame.vue";
import ReadingPane from "../pagekit/ReadingPane.vue";
import Reading from "../pagekit/Reading.vue";
import Toast from "../pagekit/Toast.vue";
import LineDetail from "../pagekit/LineDetail.vue";
import Table from "../ui/Table.vue";
import Seg from "../ui/Seg.vue";
import Bar from "../ui/Bar.vue";
import Empty from "../ui/Empty.vue";
import Loading from "../ui/Loading.vue";
import AnButton from "../ui/AnButton.vue";
import type { Column } from "../ui/table";
import type { MenuItem } from "../ui/menu";
import { api, toast } from "../../ui/api";
import { copy } from "../../ui/copy";
import { agoMs, r1, STATUS, type LineRow, type LinesList } from "../../lines";
import { nextRoute } from "../router";
import { PANE } from "../pagekit/pane";
import { headFigures, ordered, ORDERS, roleNote, statusTone, type Order } from "../pagekit/lines";

const data = ref<LinesList | null>(null), err = ref("");
async function load() {
  try { data.value = await api<LinesList>("v1/panel/lines"); err.value = ""; } catch (e) { err.value = (e as Error).message; }
}
let timer: ReturnType<typeof setInterval> | undefined;
onMounted(() => { void load(); timer = setInterval(load, 30_000); });
onBeforeUnmount(() => clearInterval(timer));

const order = ref<Order>("role"), picked = ref<string | null>(nextRoute.value.query.line ?? null), table = ref<{ clearSort: () => void } | null>(null);
watch(order, () => table.value?.clearSort());
const rows = computed(() => ordered(data.value?.lines ?? [], order.value));
const n = computed(() => headFigures(rows.value));
const current = computed(() => rows.value.find((l) => l.line === picked.value) ?? null);
const color = (s: LineRow["status"]) => ({ ok: "var(--an-on)", warn: "var(--an-pend)", neutral: "var(--an-muted)" })[statusTone(s)];
const COLS: Column<LineRow>[] = [
  { key: "role", title: "Role", width: 180, min: 130, sort: (l) => l.role },
  { key: "line", title: "Line", min: 100, sort: (l) => l.line },
  { key: "version", title: "Version", width: 70, min: 56, sort: (l) => l.current, droppable: true },
  { key: "status", title: "Status", width: 94, min: 90, sort: (l) => l.status },
  { key: "baseline", title: "Baseline", width: 120, min: 90, sort: (l) => l.baseline },
  { key: "jobs", title: "Jobs", width: 48, min: 40, align: "right", sort: (l) => l.jobs, droppable: true },
  { key: "last", title: "Last", width: 48, min: 40, align: "right", sort: (l) => l.lastReward, droppable: true },
  { key: "pick", title: "Last pick", width: 96, min: 80, align: "right", sort: (l) => l.lastPick, droppable: true },
];
function menu(l: LineRow): MenuItem[] {
  return [{ label: "Show Details", icon: "panel-right", run: () => { picked.value = l.line; } },
    { label: "Copy Line Name", icon: "copy", run: () => void copy(l.line).then((ok) => toast(ok ? "Copied" : "Could not copy")) }];
}
function onKey(e: KeyboardEvent) { if (e.key === "Escape" && picked.value && !e.defaultPrevented && !(e.target as HTMLElement).closest("input")) { e.preventDefault(); picked.value = null; } }
const detail = ref<InstanceType<typeof LineDetail> | null>(null);
</script>

<template>
  <PageFrame title="Lines">
    <template #summary><template v-if="data"><b class="an-num">{{ n.live }}</b> live of <b class="an-num">{{ n.all }}</b> lines · <b class="an-num">{{ n.roles }}</b> roles<template v-if="n.probation"> · <b class="an-num">{{ n.probation }}</b> on probation</template></template></template>
    <template #actions><Seg v-model="order" :items="ORDERS" label="Order" /></template>
    <ReadingPane :spec="PANE.lines" @keydown="onKey">
      <div class="an-k-list an-glass">
        <header class="th"><b>Lines by role</b><span title="A line is one agent name across its jobs. Baseline is its grade to beat, out of 5.">A line is one agent name across its jobs. Baseline is its grade to beat, out of 5.</span></header>
        <Empty v-if="err && !data" icon="triangle-alert" title="Could not load the lines" :hint="err"><AnButton small @click="load">Try Again</AnButton></Empty>
        <Loading v-else-if="!data" :rows="8" />
        <Empty v-else-if="data.on === false" icon="layers" title="Lines are off on this server" hint="Start the service with AGENTNET_LINES=1 to turn lines on." />
        <Table v-else id="lines" ref="table" label="Lines" :rows="rows" :columns="COLS" :row-key="(l: LineRow) => l.line" :selected="picked" :row-menu="menu"
          @update:selected="picked = $event" @open="(l: LineRow) => (picked = l.line)">
          <template #cell-role="{ row }"><b :title="roleNote(rows, row.role)">{{ row.role || "no role" }}</b></template>
          <template #cell-line="{ row }"><span :title="row.line">{{ row.line }}</span></template>
          <template #cell-version="{ row }"><span class="an-k-mono">{{ row.current ? "v" + row.current : "–" }}</span></template>
          <template #cell-status="{ row }"><span :style="{ color: color(row.status) }"><i class="an-k-dot" :style="{ '--c': color(row.status) }" />{{ STATUS[row.status].label }}</span></template>
          <template #cell-baseline="{ row }"><span class="base"><Bar :value="(row.baseline ?? 0) / 5" color="var(--an-on)" :height="4" :label="`Baseline of ${row.line}`" /><span class="an-k-mono">{{ r1(row.baseline) }}</span></span></template>
          <template #cell-jobs="{ row }"><span class="an-k-mono">{{ row.jobs }}</span></template>
          <template #cell-last="{ row }"><span class="an-k-mono" :class="{ 'an-k-bad': (row.lastReward ?? 0) < 0 }">{{ r1(row.lastReward) }}</span></template>
          <template #cell-pick="{ row }"><span class="an-k-dim">{{ row.lastPick ? agoMs(row.lastPick) : "–" }}</span></template>
          <template #empty><Empty icon="layers" title="No lines yet" hint="A line starts the first time an agent is spawned with lines on." /></template>
        </Table>
      </div>
      <template #pane>
        <LineDetail v-if="current" :key="current.line" ref="detail" :name="current.line" @close="picked = null" @changed="load" />
        <Reading v-else><Empty icon="layers" title="Pick a line" hint="Its versions, picks and proposals show here." /></Reading>
      </template>
    </ReadingPane>
    <Toast />
  </PageFrame>
</template>

<style scoped>
.th{display:flex;align-items:baseline;gap:10px;flex:none;min-width:0;padding:12px 16px 4px;font:var(--an-font-card-title);color:var(--an-muted);white-space:nowrap}
.th span{font:var(--an-font-note);overflow:hidden;text-overflow:ellipsis}
.base{display:flex;align-items:center;gap:8px}
.base>:first-child{flex:1}
</style>
