<script setup lang="ts">
// Asks (agentnet-mac Sources/Screens/Asks/AsksScreen.swift): the agents' questions, the reports root has not answered
// and what the owner asked, in three segments; a table left, the picked ask in the reading pane. Pairing and paired
// devices stay on the old screens until the switch over.
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import "../pagekit/kit.css";
import PageFrame from "./PageFrame.vue";
import ReadingPane from "../pagekit/ReadingPane.vue";
import Reading from "../pagekit/Reading.vue";
import Toast from "../pagekit/Toast.vue";
import AskDetail from "../pagekit/AskDetail.vue";
import Table from "../ui/Table.vue";
import Seg from "../ui/Seg.vue";
import Pill from "../ui/Pill.vue";
import Empty from "../ui/Empty.vue";
import Loading from "../ui/Loading.vue";
import AnButton from "../ui/AnButton.vue";
import Icon from "../../ui/Icon.vue";
import type { Column } from "../ui/table";
import type { MenuItem } from "../ui/menu";
import { api, toast } from "../../ui/api";
import { copy } from "../../ui/copy";
import { net } from "../../net";
import { markRead, waitingItems } from "../../waiting";
import { agentHue } from "../../components/chat/agentHue";
import { nextRoute } from "../router";
import { PANE } from "../pagekit/pane";
import { agoText } from "../pagekit/format";
import { openAgent, openChat, openOld } from "../pagekit/open";
import { ASK_GROUPS, askRows, askText, counts, preview, questionsFirst, startGroup, tagTone, type AskGroup, type AskRow, type Goal } from "../pagekit/asks";

const goals = ref<Goal[] | null>(null), err = ref("");
async function load() {
  try { goals.value = (await api<{ goals: Goal[] }>("v1/panel/goals")).goals; err.value = ""; }
  catch (e) { err.value = "Could not load your requests: " + (e as Error).message; goals.value ??= []; }
}
let timer: ReturnType<typeof setInterval> | undefined;
onMounted(() => { void load(); timer = setInterval(load, 30_000); });
onBeforeUnmount(() => clearInterval(timer));

const rows = computed(() => askRows(waitingItems.value.flatMap((w) => (w.check ? [w.check] : [])), waitingItems.value.flatMap((w) => (w.msg ? [w.msg] : [])), goals.value ?? []));
const pairs = computed(() => waitingItems.value.filter((w) => w.pair).length);
const n = computed(() => counts(rows.value));
const chosen = ref<AskGroup | null>(null), picked = ref<string | null>(null), order = ref<string[]>([]);
const group = computed<AskGroup>({ get: () => chosen.value ?? startGroup(n.value), set: (g) => { chosen.value = g; picked.value = null; } });
const info = computed(() => ASK_GROUPS.find((g) => g.id === group.value)!);
const shown = computed(() => questionsFirst(rows.value.filter((r) => r.group === group.value)));
const current = computed(() => shown.value.find((r) => r.key === picked.value) ?? shown.value.find((r) => r.key === order.value[0]) ?? shown.value[0] ?? null);
/** ?check=<id> or ?goal=<id> opens that ask. */
watch(() => nextRoute.value.query, (q) => {
  if (Number(q.check)) { chosen.value = "answer"; picked.value = "c" + Number(q.check); }
  else if (Number(q.goal)) { picked.value = "g" + Number(q.goal); const g = goals.value?.find((x) => x.id === Number(q.goal)); chosen.value = g?.status === "done" ? "done" : "agent"; }
}, { immediate: true });

const segs = computed(() => ASK_GROUPS.map((g) => [g.id, `${g.short}  ${n.value[g.id]}`] as const));
const COLS: Column<AskRow>[] = [
  { key: "when", title: "When", width: 72, min: 56, sort: (r) => r.at },
  { key: "who", title: "From", width: 140, min: 90, sort: (r) => r.who },
  { key: "ask", title: "Ask", min: 120, sort: (r) => r.line },
  { key: "state", title: "State", width: 96, min: 90, sort: (r) => r.tag, droppable: true },
];
async function copyText(r: AskRow) { toast((await copy(askText(r))) ? "Copied" : "Could not copy"); }
function menu(r: AskRow): MenuItem[] {
  const out: MenuItem[] = [];
  if (r.who !== "You") out.push({ label: `Open ${r.who}`, run: () => openAgent(r.who) });
  const src = r.goal?.source;
  if (src && net.agents && Object.values(net.agents).some((a) => a.name === src)) out.push({ label: `Open the chat with ${src}`, run: () => openChat(src) });
  out.push({ label: "Copy Text", icon: "copy", run: () => void copyText(r) });
  if (r.msg?.id != null) out.push({ label: "Mark as Read", icon: "check", sep: true, run: () => read(r.msg!.id!) });
  return out;
}
function read(id: number) { markRead(id); picked.value = null; }
</script>

<template>
  <PageFrame title="Asks">
    <template #summary><b class="an-num">{{ n.answer }}</b> need your answer</template>
    <template #actions><Seg v-model="group" :items="segs" label="Group" /></template>
    <ReadingPane :spec="PANE.asks">
      <div v-if="n.answer === 0" class="bar an-glass" role="status">
        <Icon name="circle-check" :size="15" class="ok" /><b>Nothing needs your answer</b><span>Questions show here first, on the Dock icon and as a notification.</span>
      </div>
      <div class="bar an-glass">
        <Icon name="lock" :size="15" /><b>Pairing and devices</b><span>{{ pairs ? `${pairs} app${pairs > 1 ? "s ask" : " asks"} for access` : "Approve an app or revoke a device" }}</span>
        <AnButton small class="end" icon="arrow-up-right" @click="openOld('#/old/asks/pairing')">Open</AnButton>
      </div>
      <div class="an-k-list an-glass">
        <Loading v-if="!goals && !rows.length" :rows="6" />
        <Table v-else id="asks" label="Asks" :rows="shown" :columns="COLS" :row-key="(r: AskRow) => r.key" :selected="current?.key ?? null" :row-menu="menu" roomy
          @update:selected="picked = $event" @order="order = $event" @open="(r: AskRow) => r.who !== 'You' && openAgent(r.who)">
          <template #cell-when="{ row }"><span class="an-k-dim an-k-mono">{{ agoText(row.at, net.now) }}</span></template>
          <template #cell-who="{ row }"><i v-if="row.who !== 'You'" class="an-k-dot" :style="{ '--c': `hsl(${agentHue(row.who)} var(--an-hue-s) var(--an-hue-l))` }" /><b>{{ row.who }}</b></template>
          <template #cell-ask="{ row }"><div class="an-k-cell2" :title="askText(row)"><span>{{ row.line }}</span><span v-if="preview(row)" class="an-k-dim">{{ preview(row) }}</span></div></template>
          <template #cell-state="{ row }"><Pill v-if="row.goal?.status !== 'done'" :tone="tagTone(row.tag)" :dot="false">{{ row.tag }}</Pill></template>
          <template #empty><Empty :icon="'circle-check'" :title="err || 'Nothing in this group'" :hint="err ? undefined : info.note"><AnButton v-if="err" small @click="load">Try Again</AnButton></Empty></template>
        </Table>
      </div>
      <template #pane>
        <AskDetail v-if="current" :key="current.key" :row="current" @read="read" @answered="picked = null" @reload="load" @copy="copyText(current)" />
        <Reading v-else><Empty icon="circle-check" :title="goals ? 'Nothing here' : 'Loading'" /></Reading>
      </template>
    </ReadingPane>
    <Toast />
  </PageFrame>
</template>

<style scoped>
.bar{display:flex;align-items:center;gap:10px;flex:none;min-height:36px;padding:0 14px;border-radius:var(--an-radius-field);font:var(--an-font-small);white-space:nowrap;overflow:hidden}
.bar span{color:var(--an-muted);overflow:hidden;text-overflow:ellipsis;min-width:0}
.bar .ok{color:var(--an-on)}
.bar .end{margin-left:auto;height:26px;flex:none}
.bar b{font-weight:600}
</style>
