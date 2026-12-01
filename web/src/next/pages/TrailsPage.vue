<script setup lang="ts">
// Trails (agentnet-mac Sources/Screens/Stats/TrailsScreen.swift): do trails help and how hits arrive on the left; by
// agent, the latest hits and the top searches on the right. The server counts in the background and pushes when ready.
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import "../pagekit/kit.css";
import PageFrame from "./PageFrame.vue";
import Toast from "../pagekit/Toast.vue";
import Figure from "../pagekit/Figure.vue";
import Stats from "../pagekit/Stats.vue";
import CallBars from "../pagekit/CallBars.vue";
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
import { net, watchTopic } from "../../net";
import { openChat } from "../pagekit/open";
import { clock } from "../pagekit/format";
import { agentRows, CACHE_KEY, calls, cutQuery, firstDay, nf, pct, peakDay, shortDay, SOURCE, usedText, useRate, withHit, type TrailAgent, type TrailHit, type TrailStats } from "../pagekit/trails";

type View = "agents" | "latest" | "searches";
const VIEWS = [["agents", "Agents"], ["latest", "Latest"], ["searches", "Searches"]] as const;
const view = ref<View>("agents"), selected = ref<string | null>(null);
const d = ref<TrailStats | null>(null), at = ref(0), err = ref(""), loading = ref(false), counting = ref(false);
try { const c = JSON.parse(localStorage.getItem(CACHE_KEY) || "null"); if (c?.d && c.at) { d.value = c.d; at.value = c.at; } } catch { /* no cache */ }

async function load() {
  if (loading.value) return;
  loading.value = true;
  try {
    const r = await api<TrailStats & { computing?: boolean; at?: number; refreshing?: boolean }>("v1/panel/trails/stats?days=14");
    err.value = "";
    counting.value = !!(r.computing || r.refreshing);
    if (!r.computing) {
      d.value = r; at.value = r.at ?? Date.now();
      try { localStorage.setItem(CACHE_KEY, JSON.stringify({ d: r, at: at.value })); } catch { /* full */ }
    }
  } catch (e) { err.value = (e as Error).message; }
  finally { loading.value = false; }
}
watch(() => net.trailsReady, () => void load());
let timer: ReturnType<typeof setInterval> | undefined;
onMounted(() => { void load(); watchTopic("trails", true); timer = setInterval(() => { if (!document.hidden) void load(); }, 60_000); });
onBeforeUnmount(() => { watchTopic("trails", false); clearInterval(timer); });

const t = computed(() => d.value?.totals);
const funnel = computed(() => (d.value ? [
  { value: nf(calls(d.value)), label: "Calls" }, { value: nf(withHit(d.value)), label: "With a hit" },
  { value: nf(t.value!.checkable), label: "Could be checked" }, { value: nf(t.value!.used), label: "Used" }] : []));
const first = computed(() => (d.value ? firstDay(d.value) : null));
const peak = computed(() => (d.value ? peakDay(d.value) : null));
const got = computed(() => (d.value?.agents ?? []).filter((a) => a.injected > 0 || a.searches > 0).length);
const perDay = (n: number) => Math.round(n / Math.max(1, d.value?.days.length ?? 1));

const agents = computed(() => (d.value ? agentRows(d.value) : []));
const latest = computed(() => (d.value?.latest ?? []).map((h, i) => ({ ...h, id: `${h.ts}:${h.agent}:${i}` })));
type L = (typeof latest.value)[number];
type Q = { query: string; n: number };
const A_COLS: Column<TrailAgent>[] = [
  { key: "agent", title: "Agent", min: 110, sort: (a) => a.agent },
  { key: "searches", title: "Searches", width: 84, min: 62, align: "right", sort: (a) => a.searches, droppable: true },
  { key: "hits", title: "Hits", width: 78, min: 56, align: "right", sort: (a) => a.checkable },
  { key: "used", title: "Used", width: 160, min: 100, sort: (a) => useRate(a) },
];
const L_COLS: Column<L>[] = [
  { key: "time", title: "Time", width: 64, min: 52, sort: (h) => Date.parse(h.ts) },
  { key: "query", title: "Query", min: 140, sort: (h) => h.query },
  { key: "agent", title: "Agent", width: 120, min: 80, sort: (h) => h.agent },
  { key: "source", title: "From", width: 130, min: 90, sort: (h) => h.source, droppable: true },
  { key: "hits", title: "Hits", width: 52, min: 40, align: "right", sort: (h) => h.hits.length, droppable: true },
  { key: "used", title: "Used", width: 96, min: 80, sort: (h) => usedText(h, net.now).text },
];
const Q_COLS: Column<Q>[] = [
  { key: "query", title: "Query", min: 160, sort: (q) => q.query },
  { key: "n", title: "Times", width: 70, min: 50, align: "right", sort: (q) => q.n },
];
const put = (s: string) => void copy(s).then((ok) => toast(ok ? "Copied" : "Could not copy"));
const aMenu = (a: TrailAgent): MenuItem[] => [{ label: `Open ${a.agent}`, icon: "message", run: () => openChat(a.agent) }, { label: "Copy Name", icon: "copy", run: () => put(a.agent) }];
const lMenu = (h: TrailHit): MenuItem[] => [{ label: `Open ${h.agent}`, icon: "message", run: () => openChat(h.agent) }, { label: "Copy Query", icon: "copy", run: () => put(h.query) }, { label: "Copy Hits", icon: "file-text", disabled: !h.hits.length, run: () => put(h.hits.join("\n")) }];
const qMenu = (q: Q): MenuItem[] => [{ label: "Search For This", icon: "search", run: () => { location.hash = `#/next/search?q=${encodeURIComponent(q.query)}`; } }, { label: "Copy Query", icon: "copy", run: () => put(q.query) }];
</script>

<template>
  <PageFrame title="Trails">
    <template #summary><template v-if="t"><b class="an-num">{{ pct(t.usedRate) }}</b> of hits used · <b class="an-num">{{ nf(calls(d!)) }}</b> calls in 14 days</template></template>
    <template #actions>
      <span class="upd an-num" role="status"><template v-if="err && d">Could not update, figures from {{ clock(at) }}</template><template v-else-if="loading || counting">Updating</template><template v-else-if="at">Updated {{ clock(at) }}</template></span>
    </template>
    <Empty v-if="!d && err" icon="triangle-alert" title="Trail figures not available" :hint="`${err}. Retrying every minute.`" />
    <div v-else-if="!d" class="wait"><Loading :rows="6" /><p>The server is counting the trails</p></div>
    <div v-else class="trails">
      <div class="left">
        <Card title="Do trails help?" icon="history">
          <template #note>last 14 days</template>
          <Figure :value="pct(t!.usedRate)">of hits used</Figure>
          <Bar :value="t!.usedRate ?? 0" color="var(--an-on)" :height="10" label="Share of hits used" />
          <Stats :items="funnel" />
          <p>Used means the agent opened a file from the hit, or named its commit or note, within 30 min. {{ nf(t!.checkable - t!.used) }} checked hits were not used.</p>
        </Card>
        <Card title="How hits arrive" icon="activity" class="arrive">
          <template v-if="first" #note>No data before {{ shortDay(first) }}</template>
          <div class="rates">
            <div><b class="an-num">{{ pct(t!.injectRate) }}</b><Bar :value="t!.injectRate ?? 0" color="var(--an-ink)" :height="6" label="Hit shown at new work" /><p>of {{ nf(t!.injects) }} new tasks and spawns got a hit shown</p></div>
            <div><b class="an-num">{{ pct(t!.searchHitRate) }}</b><Bar :value="t!.searchHitRate ?? 0" color="var(--an-ink)" :height="6" label="Search found a hit" /><p>of {{ nf(t!.searches) }} agent searches found a hit</p></div>
          </div>
          <CallBars :days="d.days" />
          <p class="totals">Shown at new work <b class="an-num">{{ nf(t!.injects) }}</b> · Agent searches <b class="an-num">{{ nf(t!.searches) }}</b> · {{ nf(calls(d)) }} calls</p>
          <p>{{ got }} agents got at least one hit in {{ d.days.length }} days. Searches are rare: about {{ perDay(t!.searches) }} a day against {{ perDay(t!.injects) }} shown.<template v-if="peak"> Calls per day peaked at {{ peak.n }} on {{ shortDay(peak.day) }}.</template></p>
        </Card>
      </div>
      <div class="an-k-list an-glass">
        <header class="th"><b>{{ view === "agents" ? "By agent" : view === "latest" ? "Latest hits" : "Top searches" }}</b><span>{{ view === "agents" ? `${agents.length} agents` : view === "latest" ? "“Checking” means the 30 min window is still open" : "last 14 days" }}</span><Seg v-model="view" :items="VIEWS" label="List" /></header>
        <Table v-if="view === 'agents'" key="agents" id="trails-agents" label="By agent" :rows="agents" :columns="A_COLS" :row-key="(a: TrailAgent) => a.agent" :selected="selected" :row-menu="aMenu" @update:selected="selected = $event" @open="(a: TrailAgent) => openChat(a.agent)">
          <template #cell-agent="{ row }"><b :title="row.agent">{{ row.agent }}</b></template>
          <template #cell-searches="{ row }"><span class="an-num">{{ row.searches }}</span></template>
          <template #cell-hits="{ row }"><span class="an-k-muted an-num">{{ row.used }}/{{ row.checkable }}</span></template>
          <template #cell-used="{ row }"><span class="use"><Bar :value="useRate(row) ?? 0" color="var(--an-on)" :height="4" :label="`Hits used by ${row.agent}`" /><span class="an-num">{{ pct(useRate(row)) }}</span></span></template>
          <template #empty><Empty icon="users" title="No agent has a trail yet" /></template>
        </Table>
        <Table v-else-if="view === 'latest'" key="latest" id="trails-latest" label="Latest hits" :rows="latest" :columns="L_COLS" :row-key="(h: L) => h.id" :selected="selected" :row-menu="lMenu" @update:selected="selected = $event" @open="(h: L) => openChat(h.agent)">
          <template #cell-time="{ row }"><span class="an-k-muted an-num">{{ clock(Date.parse(row.ts)) }}</span></template>
          <template #cell-query="{ row }"><span :title="cutQuery(row.query)">{{ cutQuery(row.query) }}</span></template>
          <template #cell-agent="{ row }"><b>{{ row.agent }}</b></template>
          <template #cell-source="{ row }"><span class="an-k-muted">{{ SOURCE[row.source] ?? row.source }}</span></template>
          <template #cell-hits="{ row }"><span class="an-num">{{ row.hits.length }}</span></template>
          <template #cell-used="{ row }"><Pill :tone="usedText(row, net.now).tone">{{ usedText(row, net.now).text }}</Pill></template>
          <template #empty><Empty icon="activity" title="No hits yet" /></template>
        </Table>
        <Table v-else key="searches" id="trails-searches" label="Top searches" :rows="d.topQueries" :columns="Q_COLS" :row-key="(q: Q) => q.query" :selected="selected" :row-menu="qMenu" @update:selected="selected = $event">
          <template #cell-query="{ row }"><span :title="row.query">{{ row.query }}</span></template>
          <template #cell-n="{ row }"><b class="an-num">{{ row.n }}</b></template>
          <template #empty><Empty icon="search" title="No searches yet" /></template>
        </Table>
      </div>
    </div>
    <Toast />
  </PageFrame>
</template>

<style scoped>
.upd{min-width:0;font:var(--an-font-meta);color:var(--an-muted);white-space:nowrap}
.wait{display:flex;flex-direction:column;flex:1;min-width:0;gap:8px}
.wait p{text-align:center;color:var(--an-muted)}
.trails{display:grid;grid-template-columns:minmax(0,11fr) minmax(0,13fr);grid-template-rows:minmax(0,1fr);gap:var(--an-space-gap);flex:1;min-width:0;min-height:0}
.left{display:flex;flex-direction:column;gap:var(--an-space-gap);min-height:0;overflow:auto;scrollbar-width:none}
.left>*{flex:none}
.left>.arrive{flex:1 0 auto}
p{margin:0;font:var(--an-font-note);color:var(--an-muted)}
p b{color:var(--an-ink)}
.rates{display:grid;grid-template-columns:1fr 1fr;gap:20px}
.rates>div{display:flex;flex-direction:column;gap:8px}
.rates b{font:700 34px/1.1 var(--an-sans)} /* TrailsScreen.swift rateCol */
.th{display:flex;align-items:center;gap:10px;flex:none;min-width:0;padding:10px 12px 4px 16px;font:var(--an-font-card-title);color:var(--an-muted);white-space:nowrap}
.th span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;font:var(--an-font-note)}
.use{display:flex;align-items:center;gap:8px}
.use>:first-child{flex:1}
.use>span:last-child{width:40px;text-align:right}
</style>
