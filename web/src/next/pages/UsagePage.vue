<script setup lang="ts">
// Usage (agentnet-mac Sources/Screens/Stats/UsageScreen.swift): the week meter, the stop lines (the part the old page
// uses), the live cost, the model mix and one table of agents for the chosen window. Only the table scrolls.
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import "../pagekit/kit.css";
import PageFrame from "./PageFrame.vue";
import Toast from "../pagekit/Toast.vue";
import Figure from "../pagekit/Figure.vue";
import WeekBar from "../pagekit/WeekBar.vue";
import StopLines from "../../components/StopLines.vue";
import Card from "../ui/Card.vue";
import Table from "../ui/Table.vue";
import Seg from "../ui/Seg.vue";
import Bar from "../ui/Bar.vue";
import Pill from "../ui/Pill.vue";
import Empty from "../ui/Empty.vue";
import Loading from "../ui/Loading.vue";
import type { Column } from "../ui/table";
import type { MenuItem } from "../ui/menu";
import { api, toast } from "../../ui/api";
import { copy } from "../../ui/copy";
import { usage, useUsage } from "../../net";
import { agentHue } from "../../components/chat/agentHue";
import { openChat } from "../pagekit/open";
import { liveCosts, modelMix, modelName, modeRule, resetText, shareText, tokensText, usageRows, usd, weekMarks, WINS, type Mode, type UsageRow, type Win } from "../pagekit/usage";

onBeforeUnmount(useUsage());
const win = ref<Win>("weekly"), mode = ref<Mode | null>(null);
onMounted(async () => { try { mode.value = (await api<{ mode: Mode }>("v1/panel/routing")).mode; } catch { mode.value = null; } });

const d = computed(() => usage.data), agents = computed(() => d.value?.agents ?? []);
const pct = computed(() => d.value?.windows.weekly.accountPct ?? null);
const resets = computed(() => resetText(d.value?.windows.weekly.resetsAt));
const tint = computed(() => { const p = pct.value ?? 0; return p >= (mode.value?.thresholds.reserve ?? 95) ? "var(--an-bad)" : p >= (mode.value?.thresholds.eco ?? 50) ? "var(--an-pend)" : "var(--an-on)"; });
const since = computed(() => { const m = mode.value; return m ? (m.thresholds as Record<string, number>)[m.mode] : undefined; });
const running = computed(() => liveCosts(agents.value));
const mix = computed(() => modelMix(agents.value, win.value).slice(0, 4));
const fiveHour = computed(() => agents.value.reduce((n, a) => n + a.fiveHour.input + a.fiveHour.output, 0));
const SHADE = ["var(--an-ink)", "var(--an-muted)", "var(--an-ink-20)", "var(--an-ink-12)"];

const rows = computed(() => usageRows(agents.value, win.value));
const top = computed(() => rows.value[0]?.total || 1);
const selected = ref<string | null>(null);
const COLS: Column<UsageRow>[] = [
  { key: "rank", title: "#", width: 40, min: 34, sort: (r) => r.total }, // UsageScreen.swift:263 sorts "#" by tokens
  { key: "agent", title: "Agent", width: 200, min: 110, sort: (r) => r.a.agent },
  { key: "model", title: "Model", width: 110, min: 80, sort: (r) => modelName(r.a.model), droppable: true },
  { key: "bar", title: "Share of tracked tokens", min: 80 },
  { key: "share", title: "Share", width: 60, min: 50, align: "right", sort: (r) => r.share },
  { key: "tokens", title: "Tokens", width: 70, min: 56, align: "right", sort: (r) => r.total },
  { key: "turns", title: "Turns", width: 60, min: 46, align: "right", sort: (r) => r.turns, droppable: true },
  { key: "cost", title: "Cost now", width: 84, min: 66, align: "right", sort: (r) => (r.a.live ? r.a.costNow ?? 0 : -1) },
];
function menu(r: UsageRow): MenuItem[] {
  return [{ label: `Open ${r.a.agent}`, icon: "message", run: () => openChat(r.a.agent) },
    { label: "Copy Name", icon: "copy", run: () => void copy(r.a.agent).then((ok) => toast(ok ? "Copied" : "Could not copy")) }];
}
const hue = (n: string) => `hsl(${agentHue(n)} var(--an-hue-s) var(--an-hue-l))`;
</script>

<template>
  <PageFrame title="Usage">
    <template #summary><template v-if="pct != null"><b class="an-num">{{ Math.round(pct) }}%</b> of the week<template v-if="mode"> · {{ mode.mode }}</template></template></template>
    <template #actions><Seg v-model="win" :items="WINS" label="Window" /></template>
    <div class="usage">
      <div class="inner">
        <div class="cards">
          <Card title="This week" icon="chart-line" class="week">
            <template v-if="resets" #note>resets {{ resets }}</template>
            <template v-if="pct != null">
              <div class="an-k-wrap spread">
                <Figure :value="Math.round(pct)">% of the plan used</Figure>
                <Pill v-if="mode && mode.mode !== 'normal'" :tone="pct >= mode.thresholds.reserve ? 'bad' : 'warn'">{{ mode.mode[0].toUpperCase() + mode.mode.slice(1) }} mode<template v-if="since"> since {{ since }}%</template></Pill>
              </div>
              <WeekBar :pct="pct" :color="tint" :marks="weekMarks(mode)" label="Weekly plan used" />
              <p>{{ modeRule(mode) }}</p>
            </template>
            <p v-else-if="usage.err && !d" role="alert">Usage not available ({{ usage.err }}).</p>
            <Loading v-else-if="!d" :rows="3" />
            <p v-else>{{ d.account?.reason ?? "The plan reported no weekly percentage." }}</p>
          </Card>
          <div class="stop an-glass"><StopLines /></div>
          <Card title="Running now" icon="activity" class="second">
            <template #note>{{ running.rows.length }} live agent{{ running.rows.length === 1 ? "" : "s" }}, since they started</template>
            <Figure :value="usd(running.total)">so far</Figure>
            <ul><li v-for="r in running.rows.slice(0, 5)" :key="r.name"><i class="an-k-dot" :style="{ '--c': hue(r.name) }" /><span>{{ r.name }}</span><b class="an-k-mono">{{ usd(r.cost) }}</b></li></ul>
            <p v-if="running.rows.length > 5">{{ running.rows.length - 5 }} more in the table.</p>
          </Card>
          <Card :title="`By model, ${win === 'weekly' ? 'week' : '5 hours'}`" icon="cpu" class="second">
            <template v-if="mix.length">
              <div class="mix" role="img" :aria-label="mix.map((m) => `${m.model} ${Math.round(m.share)}%`).join(', ')"><i v-for="(m, i) in mix" :key="m.model" :style="{ flexGrow: m.share, background: SHADE[i] }" /></div>
              <ul><li v-for="(m, i) in mix" :key="m.model"><i class="an-k-dot" :style="{ '--c': SHADE[i] }" /><span>{{ m.model }}</span><b class="an-k-mono">{{ Math.round(m.share) }}%</b></li></ul>
              <p><b class="an-k-mono">{{ tokensText(fiveHour) }}</b> output + input tokens in the last 5 hours.</p>
            </template>
            <p v-else>{{ d ? "No model data in this window." : "Loading" }}</p>
          </Card>
        </div>
        <div class="an-k-list an-glass">
          <header class="th"><b>Who used it</b><span>Share of tracked input and output tokens; cache reads are not counted. Bars are scaled to the top agent.</span></header>
          <Empty v-if="usage.err && !d" icon="triangle-alert" title="Usage not available" :hint="usage.err" />
          <Loading v-else-if="!d" :rows="6" />
          <Table v-else id="usage" label="Who used it" :rows="rows" :columns="COLS" :row-key="(r: UsageRow) => r.a.agent" :selected="selected" :row-menu="menu"
            @update:selected="selected = $event" @open="(r: UsageRow) => openChat(r.a.agent)">
            <template #cell-rank="{ row }"><span class="an-k-dim an-num">{{ row.rank }}</span></template>
            <template #cell-agent="{ row }"><span :title="row.a.agent"><i class="an-k-dot" :style="{ '--c': hue(row.a.agent) }" /><b>{{ row.a.agent }}</b></span></template>
            <template #cell-model="{ row }"><code>{{ modelName(row.a.model) }}</code></template>
            <template #cell-bar="{ row }"><Bar :value="row.total / top" color="var(--an-ink)" :height="4" :label="`${row.a.agent} against the top agent`" /></template>
            <template #cell-share="{ row }"><span class="an-num">{{ shareText(row.share) }}</span></template>
            <template #cell-tokens="{ row }"><span class="an-num">{{ tokensText(row.total) }}</span></template>
            <template #cell-turns="{ row }"><span class="an-num">{{ row.turns }}</span></template>
            <template #cell-cost="{ row }"><span v-if="row.a.live && row.a.costNow != null" class="an-num">{{ usd(row.a.costNow) }}</span><span v-else class="an-k-dim">{{ row.a.live ? "–" : "ended" }}</span></template>
            <template #empty><Empty icon="users" title="No agent work in this window" /></template>
          </Table>
        </div>
      </div>
    </div>
    <Toast />
  </PageFrame>
</template>

<style scoped>
/* the page's own size picks the card rows (UsageScreen.swift: four in a row from 1150 wide, else two rows; a window under 760 high keeps one row) */
.usage{flex:1;min-width:0;min-height:0;container-type:size;display:flex;flex-direction:column}
.inner{flex:1;min-height:0;display:flex;flex-direction:column;gap:var(--an-space-gap)}
/* spans of 12: 5/7 + 6/6, and 3/4/3/2 in one row when wide */
.cards{display:grid;grid-template-columns:repeat(12,minmax(0,1fr));gap:var(--an-space-gap)}
.week{grid-column:span 5}.stop{grid-column:span 7}
.second{display:flex;grid-column:span 6}
/* short and narrow (the Mac shows its three top cards at 1000x640): all four in one row, none hidden */
@container (max-width:1117px) and (max-height:759px){
  /* the row may not push the table out of the window: a card that is taller than the room scrolls */
  .cards{flex:0 1 auto;min-height:0;grid-template-columns:minmax(0,22fr) minmax(0,30fr) minmax(0,18fr) minmax(0,15fr);grid-template-rows:minmax(0,1fr);--an-space-card-pad:var(--an-space-inner);--an-font-big:var(--an-font-big-compact)}
  .cards > *{grid-column:auto;overflow-y:auto}
  /* narrow cards: the head's note goes on its own line instead of being cut */
  .cards :deep(.head){flex-wrap:wrap;row-gap:0}
  .cards :deep(.note){margin-left:0;flex-basis:100%;white-space:normal}
  .stop :deep(.uc),.stop :deep(.wr){gap:6px}
}
@container (min-width:1118px){
  .week,.cards .second{grid-column:span 3}
  .stop{grid-column:span 4}
  .cards .second:last-child{grid-column:span 2}
}
.cards p{margin:0;font:var(--an-font-note);color:var(--an-muted)}
.cards p b{color:var(--an-ink)}
.spread{justify-content:space-between}
.stop{min-width:0;border-radius:var(--an-radius-card)}
.stop :deep(.uc){height:100%;box-sizing:border-box;background:none;box-shadow:none;padding:var(--an-space-card-pad)}
ul{margin:0;padding:0;list-style:none}
li{display:flex;align-items:center;min-height:26px;font:var(--an-font-small)}
li span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mix{display:flex;gap:2px;height:12px;flex:none;overflow:hidden;border-radius:999px}
.mix i{flex-basis:0;min-width:2px}
.an-k-list{min-height:200px}
.th{display:flex;align-items:baseline;gap:10px;flex:none;min-width:0;padding:12px 16px 4px;font:var(--an-font-card-title);color:var(--an-muted);white-space:nowrap}
.th span{font:var(--an-font-note);min-width:0;overflow:hidden;text-overflow:ellipsis}
code{padding:2px 7px;border-radius:5px;background:var(--an-ink-8);font:var(--an-font-chip)}
</style>
