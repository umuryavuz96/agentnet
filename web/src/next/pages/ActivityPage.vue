<script setup lang="ts">
// Activity (agentnet-mac Sources/Screens/Feed/ActivityScreen.swift): every message on the network as a table, kind
// segments and an agent filter in the head, the picked message in the reading pane.
import { computed, onMounted, ref } from "vue";
import "../pagekit/kit.css";
import PageFrame from "./PageFrame.vue";
import ReadingPane from "../pagekit/ReadingPane.vue";
import Reading from "../pagekit/Reading.vue";
import Toast from "../pagekit/Toast.vue";
import Pick from "../pagekit/Pick.vue";
import Table from "../ui/Table.vue";
import Seg from "../ui/Seg.vue";
import Pill from "../ui/Pill.vue";
import Empty from "../ui/Empty.vue";
import AnButton from "../ui/AnButton.vue";
import type { Column } from "../ui/table";
import type { MenuItem } from "../ui/menu";
import { toast } from "../../ui/api";
import { copy } from "../../ui/copy";
import { loadTeams, net, teams } from "../../net";
import { agentHue } from "../../components/chat/agentHue";
import { PANE } from "../pagekit/pane";
import { ago, clock, dateTime } from "../pagekit/format";
import { openAgent, openChat } from "../pagekit/open";
import { agentCounts, byAgent, byKind, cap, feed, kindTone, KINDS, line, type Row } from "../pagekit/activity";

onMounted(() => { if (!teams.list.length) void loadTeams(); });
const kind = ref("all"), who = ref<string | null>(null), picked = ref<string | null>(null), order = ref<string[]>([]);
const all = computed(() => feed(net.messages));
const mine = computed(() => byAgent(all.value, who.value));
const rows = computed(() => byKind(mine.value, kind.value));
const current = computed(() => rows.value.find((r) => r.key === picked.value) ?? rows.value.find((r) => r.key === order.value[0]) ?? rows.value[0] ?? null);
const segs = computed(() => [["all", `All  ${mine.value.length}`] as const, ...KINDS.map((k) => [k, `${cap(k)}  ${byKind(mine.value, k).length}`] as const)]);
const agents = computed(() => agentCounts(all.value).map((a) => ({ value: a.name, label: a.name, note: String(a.count) })));
const span = computed(() => { const old = rows.value.length ? Math.min(...rows.value.map((r) => r.at)) : 0; const a = ago(old, net.now); return a && a !== "now" ? ` · last ${a}` : ""; });
const teamName = (id: string) => teams.list.find((t) => t.id === id)?.name ?? id;
const toText = (r: Row) => (r.team ? `${teamName(r.team)} · team` : r.to);
const today = (at: number) => new Date(at).toDateString() === new Date(net.now).toDateString();
const when = (at: number) => (today(at) ? clock(at) : dateTime(at).replace(",", ""));
const hue = (n: string) => `hsl(${agentHue(n)} var(--an-hue-s) var(--an-hue-l))`;
const COLS: Column<Row>[] = [
  { key: "time", title: "Time", width: 92, min: 56, sort: (r) => r.at },
  { key: "from", title: "From", width: 130, min: 90, sort: (r) => r.from },
  { key: "to", title: "To", width: 120, min: 70, sort: (r) => r.to, droppable: true },
  { key: "kind", title: "Kind", width: 84, min: 84, sort: (r) => r.kind, droppable: true },
  { key: "msg", title: "Message", min: 160, sort: (r) => r.subject },
];
async function copyBody(r: Row) { toast((await copy(r.body)) ? "Copied" : "Could not copy"); }
function menu(r: Row): MenuItem[] {
  const out: MenuItem[] = [{ label: `Open ${r.from}`, run: () => openChat(r.from) }];
  if (!r.team) out.push({ label: `Open ${r.to}`, run: () => openChat(r.to) });
  out.push({ label: `Show Only ${r.from}`, sep: true, run: () => { who.value = r.from; } }, { label: `Show Only ${cap(r.kind)}`, run: () => { kind.value = r.kind; } },
    { label: "Copy Message", icon: "copy", sep: true, run: () => void copyBody(r) });
  return out;
}
</script>

<template>
  <PageFrame title="Activity">
    <template #summary><b class="an-num">{{ rows.length }}</b> messages{{ span }}</template>
    <template #actions><Seg v-model="kind" :items="segs" label="Kind" /><Pick v-model="who" :items="agents" any="Any agent" label="Agent" /></template>
    <ReadingPane :spec="PANE.activity">
      <div class="an-k-list an-glass">
        <Table id="activity" label="Messages" :rows="rows" :columns="COLS" :row-key="(r: Row) => r.key" :selected="current?.key ?? null" :row-menu="menu"
          @update:selected="picked = $event" @order="order = $event" @open="(r: Row) => openChat(r.from)">
          <template #cell-time="{ row }"><span class="an-k-dim an-k-mono" :title="dateTime(row.at)">{{ when(row.at) }}</span></template>
          <template #cell-from="{ row }"><i class="an-k-dot" :style="{ '--c': hue(row.from) }" /><b>{{ row.from }}</b></template>
          <template #cell-to="{ row }"><span class="an-k-muted">{{ toText(row) }}</span></template>
          <template #cell-kind="{ row }"><Pill :tone="kindTone(row.kind)" :dot="false">{{ row.kind }}</Pill></template>
          <template #cell-msg="{ row }"><span :title="line(row.subject, row.body)">{{ line(row.subject, row.body) }}</span></template>
          <template #empty><Empty icon="activity" :title="net.connected ? (kind === 'all' && !who ? 'Nothing on the network yet' : 'Nothing matches the filter') : 'Connecting to the agent network'" /></template>
        </Table>
      </div>
      <template #pane>
        <Reading v-if="current" :key="current.key">
          <template #head>
            <div class="an-k-grow who"><b><i class="an-k-dot" :style="{ '--c': hue(current.from) }" />{{ current.from }}</b><span>to {{ current.team ? teamName(current.team) : current.to }} · {{ clock(current.at) }}</span></div>
            <Pill :tone="kindTone(current.kind)" :dot="false">{{ current.kind }}</Pill>
          </template>
          <h2 v-if="current.subject" class="an-k-title">{{ current.subject }}</h2>
          <p class="an-k-body">{{ current.body }}</p>
          <template #foot>
            <div class="an-k-row">
              <AnButton class="an-k-grow" kind="primary" @click="openAgent(current.from)">Open {{ current.from }}</AnButton>
              <AnButton v-if="!current.team" @click="openAgent(current.to)">Open {{ current.to }}</AnButton>
            </div>
          </template>
        </Reading>
        <Reading v-else><p class="an-k-muted">Pick a message</p></Reading>
      </template>
    </ReadingPane>
    <Toast />
  </PageFrame>
</template>

<style scoped>
.who{display:flex;flex-direction:column;font:var(--an-font-small)}
.who b{font-weight:600;color:var(--an-ink)}
.who span{color:var(--an-muted)}
</style>
