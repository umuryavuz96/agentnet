<script setup lang="ts">
// Scores (agentnet-mac Sources/Screens/Stats/ScoresScreen.swift): grade, task discipline and models on the left, one
// ranking on the right (agents, roles, brains, or the trend charts).
import { computed, onBeforeUnmount, ref } from "vue";
import "../pagekit/kit.css";
import PageFrame from "./PageFrame.vue";
import Toast from "../pagekit/Toast.vue";
import Figure from "../pagekit/Figure.vue";
import Stats from "../pagekit/Stats.vue";
import DayBars from "../pagekit/DayBars.vue";
import MetricsTrend from "../../components/MetricsTrend.vue";
import Card from "../ui/Card.vue";
import Table from "../ui/Table.vue";
import Seg from "../ui/Seg.vue";
import Bar from "../ui/Bar.vue";
import Empty from "../ui/Empty.vue";
import Loading from "../ui/Loading.vue";
import type { Column } from "../ui/table";
import type { MenuItem } from "../ui/menu";
import { toast } from "../../ui/api";
import { copy } from "../../ui/copy";
import { DISCIPLINE_CHECKS, scores, useScores } from "../../net";
import { openAgent } from "../pagekit/open";
import { modelName, usd } from "../pagekit/usage";
import { average, band, byModel, costNote, disciplineDays, KINDS, rankScore, rankedAgents, rankedGroups, today, tone, weightsText, type Kind } from "../pagekit/scores";

onBeforeUnmount(useScores());
const kind = ref<Kind>("agents"), selected = ref<string | null>(null);
const d = computed(() => scores.data);
const avg = computed(() => (d.value ? average(d.value) : null));
const models = computed(() => (d.value ? byModel(d.value) : []));
const tasks = computed(() => (d.value?.agents ?? []).reduce((n, a) => n + a.tasks, 0));
const graded = computed(() => (d.value?.agents ?? []).reduce((n, a) => n + a.graded, 0));
const agents = computed(() => (d.value ? rankedAgents(d.value) : []));
const groups = computed(() => (d.value && (kind.value === "roles" || kind.value === "brains") ? rankedGroups(d.value, kind.value) : []));
const day = computed(() => (d.value ? today(d.value) : null));
const days = computed(() => (d.value ? disciplineDays(d.value) : []));
const checks = computed(() => DISCIPLINE_CHECKS.map(([k, label]) => { const v = day.value?.checks?.[k]; return { label, value: v == null ? "–" : Math.round(v) + "%", tone: v != null && v < 50 ? ("bad" as const) : undefined }; }));

type A = ReturnType<typeof rankedAgents>[number];
type G = ReturnType<typeof rankedGroups>[number];
const A_COLS: Column<A>[] = [
  { key: "rank", title: "#", width: 40, min: 34, sort: rankScore },
  { key: "agent", title: "Agent", min: 110, sort: (a) => a.agent },
  { key: "role", title: "Role", width: 130, min: 90, sort: (a) => a.role, droppable: true },
  { key: "model", title: "Model", width: 104, min: 80, sort: (a) => modelName(a.model) },
  { key: "score", title: "Score", width: 120, min: 76, sort: rankScore },
  { key: "graded", title: "Graded", width: 66, min: 52, align: "right", sort: (a) => a.graded, droppable: true },
  { key: "cost", title: "$ per task", width: 80, min: 64, align: "right", sort: (a) => a.costPerTask ?? -1, droppable: true },
];
const G_COLS = computed<Column<G>[]>(() => [
  { key: "rank", title: "#", width: 40, min: 34, sort: rankScore },
  { key: "key", title: kind.value === "roles" ? "Role" : "Brain", min: 120, sort: (g) => g.key },
  { key: "score", title: "Score", width: 120, min: 76, sort: rankScore },
  { key: "graded", title: "Graded", width: 66, min: 52, align: "right", sort: (g) => g.graded },
  { key: "cost", title: "$ per task", width: 80, min: 64, align: "right", sort: (g) => g.costPerTask ?? -1, droppable: true },
  { key: "rounds", title: "Rounds", width: 66, min: 52, align: "right", sort: (g) => g.avgRounds ?? -1, droppable: true },
]);
const put = (t: string) => void copy(t).then((ok) => toast(ok ? "Copied" : "Could not copy"));
const aMenu = (a: A): MenuItem[] => [{ label: `Show ${a.agent}`, icon: "panel-right", run: () => openAgent(a.agent) }, { label: "Copy Name", icon: "copy", run: () => put(a.agent) }];
const gMenu = (g: G): MenuItem[] => [{ label: "Copy Name", icon: "copy", run: () => put(g.key) }];
</script>

<template>
  <PageFrame title="Scores">
    <template #summary><template v-if="avg != null"><b class="an-num">{{ avg }}</b> average · <b class="an-num">{{ agents.length }}</b> agents</template></template>
    <template #actions><Seg v-model="kind" :items="KINDS" label="Show" /></template>
    <Empty v-if="scores.err && !d" icon="triangle-alert" title="Scores not available" :hint="scores.err" />
    <Loading v-else-if="!d" :rows="8" />
    <div v-else class="scores">
      <div class="left">
        <Card :title="`Graded work is ${avg != null ? band(avg) : 'not graded'}`" icon="gauge">
          <template #note>{{ graded.toLocaleString("en-GB") }} of {{ tasks.toLocaleString("en-GB") }}</template>
          <template v-if="avg != null">
            <Figure :value="avg">average grade</Figure>
            <div class="grade"><Bar :value="avg / 100" :color="tone(avg)" :height="10" label="Average grade" />
              <template v-for="[w, at] in ([['fair', 40], ['good', 60], ['great', 80]] as const)" :key="w"><i :style="{ left: at + '%' }" /><span :style="{ left: at + '%' }">{{ w }} {{ at }}</span></template></div>
          </template>
          <p>Root grades finished tasks: {{ weightsText(d) }}. An agent gets a score after {{ d.minGraded }} graded tasks.</p>
        </Card>
        <Card title="Task discipline" icon="circle-check">
          <template v-if="days.length" #note>last {{ days.length }} day{{ days.length === 1 ? "" : "s" }}</template>
          <Figure :value="day?.score != null ? Math.round(day.score) : '–'">today</Figure>
          <Stats class="habits" :items="checks" />
          <p v-if="day">Today {{ day.jobs ?? 0 }} jobs, {{ day.steps ?? 0 }} steps. Share of steps in closed jobs that kept each habit.</p>
        </Card>
        <Card title="By model" icon="cpu" class="models">
          <template v-if="costNote(d)" #note>{{ costNote(d) }}</template>
          <table>
            <thead><tr><th>Model</th><th>Grade</th><th>Graded</th><th>$ per task</th></tr></thead>
            <tbody>
              <tr v-for="m in models" :key="m.key"><th scope="row">{{ modelName(m.key) }}</th><td><b class="an-k-mono">{{ Math.round(m.score!) }}</b> <span :class="band(m.score!)">{{ band(m.score!) }}</span></td><td class="an-k-mono">{{ m.graded }}</td><td class="an-k-mono">{{ m.costPerTask != null ? usd(m.costPerTask) : "–" }}</td></tr>
            </tbody>
          </table>
        </Card>
      </div>
      <div v-if="kind === 'trends'" class="trends an-glass">
        <h2>Discipline by day</h2>
        <p v-if="!days.length">No graded days yet.</p>
        <template v-else><DayBars :days="days" /><p>Each bar is the share of steps in that day's closed jobs that kept every habit.</p></template>
        <h2>Is it improving?</h2>
        <MetricsTrend />
      </div>
      <div v-else class="an-k-list an-glass">
        <header class="th"><b>{{ kind === "agents" ? "Best scores" : kind === "roles" ? "Best roles" : "Brains" }}</b><span>{{ kind === "agents" ? `An agent gets a score after ${d.minGraded} graded tasks` : "Score, graded tasks, cost and rounds per task" }}</span></header>
        <Table v-if="kind === 'agents'" key="agents" id="scores-agents" label="Best scores" :rows="agents" :columns="A_COLS" :row-key="(a: A) => a.agent" :selected="selected" :row-menu="aMenu"
          @update:selected="selected = $event" @open="(a: A) => openAgent(a.agent)">
          <template #cell-rank="{ row }"><span class="an-k-dim an-num">{{ row.rank }}</span></template>
          <template #cell-agent="{ row }"><b :title="row.agent">{{ row.agent }}</b></template>
          <template #cell-role="{ row }"><span class="an-k-muted">{{ row.role || "–" }}</span></template>
          <template #cell-model="{ row }"><code>{{ modelName(row.model) }}</code></template>
          <template #cell-score="{ row }"><span class="score"><b class="an-num">{{ Math.round(row.score!) }}</b><Bar :value="row.score! / 100" :color="tone(row.score!)" :height="4" :label="`Score of ${row.agent}`" /></span></template>
          <template #cell-graded="{ row }"><span class="an-k-muted an-num">{{ row.graded }}/{{ row.tasks }}</span></template>
          <template #cell-cost="{ row }"><span class="an-num">{{ row.costPerTask != null ? usd(row.costPerTask) : "–" }}</span></template>
          <template #empty><Empty icon="trophy" title="Nothing scored yet" /></template>
        </Table>
        <Table v-else :key="kind" :id="`scores-${kind}`" :label="kind === 'roles' ? 'Best roles' : 'Brains'" :rows="groups" :columns="G_COLS" :row-key="(g: G) => g.key" :selected="selected" :row-menu="gMenu" @update:selected="selected = $event">
          <template #cell-rank="{ row }"><span class="an-k-dim an-num">{{ row.rank }}</span></template>
          <template #cell-key="{ row }"><span><b>{{ row.key }}</b> <code v-if="row.versions?.length">{{ row.versions.map((v: number) => "v" + v).join(", ") }}</code></span></template>
          <template #cell-score="{ row }"><span class="score"><b class="an-num">{{ row.score != null ? Math.round(row.score) : "–" }}</b><Bar v-if="row.score != null" :value="row.score / 100" :color="tone(row.score)" :height="4" :label="`Score of ${row.key}`" /></span></template>
          <template #cell-graded="{ row }"><span class="an-k-muted an-num">{{ row.graded }}/{{ row.tasks }}</span></template>
          <template #cell-cost="{ row }"><span class="an-num">{{ row.costPerTask != null ? usd(row.costPerTask) : "–" }}</span></template>
          <template #cell-rounds="{ row }"><span class="an-k-muted an-num">{{ row.avgRounds != null ? row.avgRounds.toFixed(1) : "–" }}</span></template>
          <template #empty><Empty icon="trophy" :title="kind === 'brains' ? 'No job from a brain has closed yet' : 'Nothing scored yet'" /></template>
        </Table>
      </div>
    </div>
    <Toast />
  </PageFrame>
</template>

<style scoped>
.scores{display:grid;grid-template-columns:minmax(340px,8fr) minmax(0,18fr);grid-template-rows:minmax(0,1fr);gap:var(--an-space-gap);flex:1;min-width:0;min-height:0}
/* a short window: the left column scrolls inside itself, every model row stays reachable */
.left{display:flex;flex-direction:column;gap:var(--an-space-gap);min-height:0;overflow:auto;scrollbar-width:none}
.left>*{flex:none}
.left>.models{flex:1 0 auto}
.left p,.trends p{margin:0;font:var(--an-font-note);color:var(--an-muted)}
.grade{position:relative;padding-bottom:22px}
.grade i{position:absolute;top:-3px;width:1.5px;height:16px;background:color-mix(in srgb,var(--an-ink) 55%,transparent)}
.grade span{position:absolute;top:18px;transform:translateX(-50%);font:var(--an-font-chip);color:var(--an-muted);white-space:nowrap}
.habits :deep(dd){font-size:var(--an-text-habit)}
.habits :deep(div){padding:0 8px}
.habits :deep(div:first-child){padding-left:0}
table{width:100%;border-collapse:collapse;font:var(--an-font-small)}
th,td{height:34px;padding:0 4px;border-top:1px solid var(--an-ink-8);text-align:right;white-space:nowrap}
thead th{height:30px;border:0;font:var(--an-font-meta);color:var(--an-muted)}
th:first-child{text-align:left}th:nth-child(2),td:nth-child(2){text-align:left}
.great{color:var(--an-on)}.poor{color:var(--an-bad)}.good,.fair{color:var(--an-muted)}
.trends{display:flex;flex-direction:column;gap:12px;min-width:0;min-height:0;padding:16px;overflow:auto;border-radius:var(--an-radius-card)}
.trends>*{flex:none}
h2{margin:0;font:var(--an-font-card-title);color:var(--an-muted)}
.th{display:flex;align-items:baseline;gap:10px;flex:none;min-width:0;padding:12px 16px 4px;font:var(--an-font-card-title);color:var(--an-muted);white-space:nowrap}
.th span{font:var(--an-font-note);min-width:0;overflow:hidden;text-overflow:ellipsis}
.score{display:flex;align-items:center;gap:8px}
.score b{width:26px;text-align:right}
.score>:last-child:not(b){flex:1}
code{padding:2px 7px;border-radius:5px;background:var(--an-ink-8);font:var(--an-font-chip)}
</style>
