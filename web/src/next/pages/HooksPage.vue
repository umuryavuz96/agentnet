<script setup lang="ts">
// Hooks (agentnet-mac Sources/Screens/Admin/HooksScreen.swift): three cards, then one row per hook with its switch.
// A write backs settings.json up on the server; an Undo capsule stays for 10 s.
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import "../pagekit/kit.css";
import PageFrame from "./PageFrame.vue";
import Toast from "../pagekit/Toast.vue";
import Sheet from "../pagekit/Sheet.vue";
import HookDetail from "../pagekit/HookDetail.vue";
import HookAdd from "../pagekit/HookAdd.vue";
import Figure from "../pagekit/Figure.vue";
import Card from "../ui/Card.vue";
import Table from "../ui/Table.vue";
import Switch from "../ui/Switch.vue";
import Bar from "../ui/Bar.vue";
import Empty from "../ui/Empty.vue";
import Loading from "../ui/Loading.vue";
import AnButton from "../ui/AnButton.vue";
import type { Column } from "../ui/table";
import type { MenuItem } from "../ui/menu";
import { api, toast } from "../../ui/api";
import { copy } from "../../ui/copy";
import { net } from "../../net";
import { nextRoute } from "../router";
import { agoText } from "../pagekit/format";
import { failedText, groupHooks, msText, promptWait, runsOn, sourceText, timeText, type HookGroup, type HookInfo, type HooksData } from "../pagekit/hooks";

const data = ref<HooksData | null>(null), err = ref(""), busy = ref(false);
const take = (r: HooksData) => { data.value = { hooks: r.hooks, backups: r.backups, error: r.error }; err.value = ""; };
async function load() { try { take(await api<HooksData>("v1/panel/hooks")); } catch (e) { err.value = (e as Error).message; } }
let timer: ReturnType<typeof setInterval> | undefined;
onMounted(() => { void load(); timer = setInterval(() => { if (!busy.value) void load(); }, 30_000); });
onBeforeUnmount(() => { clearInterval(timer); clearTimeout(undoTimer); });

const groups = computed(() => groupHooks(data.value?.hooks ?? []));
const failing = computed(() => groups.value.filter((g) => g.failures));
const wait = computed(() => promptWait(groups.value));
const events = computed(() => new Set((data.value?.hooks ?? []).map((h) => h.event)).size);
const off = computed(() => groups.value.filter((g) => !g.enabled).length);
const sources = computed(() => [...new Set(groups.value.map(sourceText))].join(", "));

// ---------- writes, each with a 10 s Undo ----------
const undo = ref<{ text: string; run: () => Promise<void> } | null>(null);
let undoTimer: ReturnType<typeof setTimeout> | undefined;
function offer(text: string, run: () => Promise<void>) { undo.value = { text, run }; clearTimeout(undoTimer); undoTimer = setTimeout(() => (undo.value = null), 10_000); }
async function write(f: () => Promise<void>) {
  if (busy.value) return;
  busy.value = true; undo.value = null;
  try { await f(); } catch (e) { toast((e as Error).message); await load(); }
  busy.value = false;
}
async function rollbackNow() { const r = await api<HooksData & { restored: string }>("v1/panel/hooks/rollback", { body: {} }); take(r); toast(`Restored ${r.restored}`); }
const rollback = () => write(rollbackNow);
async function setEnabled(ids: string[], on: boolean) { for (const id of ids) take(await api<HooksData>(`v1/panel/hooks/${id}/enabled`, { body: { enabled: on } })); }
function toggle(g: HookGroup, on: boolean) {
  const ids = g.entries.filter((h) => h.enabled !== on).map((h) => h.id);
  void write(async () => { await setEnabled(ids, on); offer(`${g.name} switched ${on ? "on" : "off"}`, () => setEnabled(ids, !on)); });
}
function remove(h: HookInfo) {
  open.value = null;
  void write(async () => { take(await api<HooksData>(`v1/panel/hooks/${h.id}`, { method: "DELETE" })); offer("Hook deleted", rollbackNow); });
}
function undoNow() { const u = undo.value; if (u) void write(u.run); }

// ---------- sheets ----------
const open = ref<string | null>(null), adding = ref(nextRoute.value.query.starter === "1"), starter = ref(adding.value), selected = ref<string | null>(null);
const opened = computed(() => groups.value.find((g) => g.key === open.value) ?? null);
function added(r: HooksData, text: string) { take(r); adding.value = false; offer(text, rollbackNow); }
function closeAdd() { adding.value = false; starter.value = false; }

const COLS: Column<HookGroup>[] = [
  { key: "on", title: "On", width: 52, min: 48, sort: (g) => (g.enabled ? 1 : 0), hideable: false },
  { key: "name", title: "Hook", width: 190, min: 110, sort: (g) => g.name },
  { key: "about", title: "What it does", min: 140, sort: (g) => sourceText(g) },
  { key: "runs", title: "Runs on", width: 130, min: 90, sort: (g) => g.events.join(","), droppable: true },
  { key: "failed", title: "Failed", width: 96, min: 70, sort: (g) => (g.logged ? g.failures : null) },
  { key: "time", title: "Time, p95 and average", width: 210, min: 120, sort: (g) => g.p95Ms },
  { key: "last", title: "Last run", width: 90, min: 72, align: "right", sort: (g) => g.lastAt, droppable: true },
];
async function put(text: string) { toast((await copy(text)) ? "Copied" : "Could not copy"); }
function menu(g: HookGroup): MenuItem[] {
  return [{ label: "Show Runs and Entries…", icon: "file-text", run: () => { open.value = g.key; } },
    ...(g.readOnly ? [] : [{ label: g.enabled ? "Switch Off" : "Switch On", disabled: busy.value, run: () => toggle(g, !g.enabled) }]),
    { label: "Copy Command", icon: "copy", sep: true, run: () => void put(g.entries.map((h) => h.command).join("\n")) }];
}
const dot = (g: HookGroup) => (g.failures ? "var(--an-bad)" : g.logged ? "var(--an-on)" : "var(--an-ink-18)");
</script>

<template>
  <PageFrame title="Hooks">
    <template #summary><template v-if="data"><b class="an-num">{{ groups.length }}</b> hooks<template v-if="failing.length"> · <b class="an-num an-k-bad">{{ failing.length }}</b> failing</template></template></template>
    <template #actions>
      <AnButton icon="history" :disabled="busy || !data?.backups.length" :title="data?.backups[0] ? `Restore the last settings.json backup (of ${data.backups.length})` : 'No backup yet'" @click="rollback">Restore Backup</AnButton>
      <AnButton icon="plus" :disabled="busy || !data" @click="adding = true">Add Hook…</AnButton>
    </template>
    <Empty v-if="err && !data" icon="triangle-alert" title="Could not load the hooks" :hint="err"><AnButton small @click="load">Try Again</AnButton></Empty>
    <Loading v-else-if="!data" :rows="8" />
    <div v-else class="hooks">
      <p v-if="err || data.error" class="warn an-k-bad" role="alert">{{ err || data.error }}</p>
      <div class="cards">
        <Card title="What each prompt waits for" icon="clock">
          <Figure :value="msText(wait.slow?.p95Ms ?? null)">{{ wait.slow ? `${wait.slow.name}, p95 of ${wait.limit} s` : "no prompt hook logs a time" }}</Figure>
          <Bar :value="(wait.slow?.p95Ms ?? 0) / (wait.limit * 1000)" color="var(--an-pend)" label="Slowest prompt hook as a share of its time limit" />
          <p>The {{ wait.count }} prompt hooks run side by side, so a prompt waits for the slowest<template v-if="wait.slow">: {{ msText(wait.slow.p95Ms) }} at p95<template v-if="wait.slow.avgMs != null">, {{ msText(wait.slow.avgMs) }} on average</template></template>. {{ wait.logged }} of the {{ wait.count }} have a log.</p>
        </Card>
        <Card title="Failing" icon="triangle-alert">
          <Figure :value="failing.length" :bad="!!failing.length">of {{ groups.length }} hooks failed a run</Figure>
          <ul v-if="failing.length"><li v-for="f in failing.slice(0, 3)" :key="f.key"><span>{{ f.name }} <i>{{ sourceText(f) }}</i></span><b class="an-k-mono an-k-bad">{{ f.failures }} of {{ f.runs }}<template v-if="f.runs"> · {{ ((f.failures / f.runs) * 100).toFixed(1) }}%</template></b></li></ul>
          <p v-else>No hook failed a logged run.</p>
        </Card>
        <Card title="Set up" icon="settings">
          <template #note>{{ off ? `${off} switched off` : "All switched on" }}</template>
          <Figure :value="groups.length">hooks on {{ events }} events</Figure>
          <p>{{ data.hooks.length }} entries across {{ sources }}: a hook set on several events is one hook. {{ groups.filter((g) => g.logged).length }} of {{ groups.length }} write a log this page can read.</p>
        </Card>
      </div>
      <div class="an-k-list an-glass">
        <Table id="hooks" label="Hooks" :rows="groups" :columns="COLS" :row-key="(g: HookGroup) => g.key" :selected="selected" :row-menu="menu"
          @update:selected="selected = $event" @open="(g: HookGroup) => (open = g.key)">
          <template #cell-on="{ row }"><span @click.stop @dblclick.stop @keydown.stop><Switch :model-value="row.enabled" :label="`${row.name} on`" :disabled="row.readOnly || busy" :title="row.readOnly ? 'Read only (plugin hook)' : row.enabled ? 'Switch off' : 'Switch on'" @update:model-value="toggle(row, $event)" /></span></template>
          <template #cell-name="{ row }"><span :title="row.name"><i class="an-k-dot" :style="{ '--c': dot(row) }" /><b>{{ row.name }}</b></span></template>
          <template #cell-about="{ row }"><span :title="row.about || row.entries[0].command">{{ sourceText(row) }}<span class="an-k-muted"> · {{ row.about || row.entries[0].script }}</span></span></template>
          <template #cell-runs="{ row }"><code :title="row.events.join(', ')">{{ runsOn(row) }}</code></template>
          <template #cell-failed="{ row }"><span class="an-num" :class="row.failures ? 'an-k-bad' : 'an-k-muted'">{{ failedText(row) }}</span></template>
          <template #cell-time="{ row }"><span class="an-k-dim an-k-mono" :title="timeText(row)">{{ timeText(row) }}</span></template>
          <template #cell-last="{ row }"><span class="an-k-muted">{{ row.lastAt ? agoText(row.lastAt, net.now) : "never seen" }}</span></template>
          <template #empty><Empty icon="webhook" title="No hooks yet" hint="The starter set adds the recommended hooks in one step."><AnButton small @click="starter = true; adding = true">Review Starter Set</AnButton></Empty></template>
        </Table>
      </div>
    </div>
    <Transition name="an-undo">
      <div v-if="undo" class="undo an-glass" role="status"><span>{{ undo.text }}</span><AnButton small :disabled="busy" @click="undoNow">Undo</AnButton></div>
    </Transition>
    <Sheet :open="!!opened" :width="720" :height="560" :label="opened ? `Hook ${opened.name}` : 'Hook'" @close="open = null">
      <HookDetail v-if="opened" :hook="opened" :now="net.now" :busy="busy" @close="open = null" @remove="remove" />
    </Sheet>
    <Sheet :open="adding" :width="560" :height="600" label="Add Hook" @close="closeAdd">
      <HookAdd :starter="starter" @close="closeAdd" @added="added" />
    </Sheet>
    <Toast />
  </PageFrame>
</template>

<style scoped>
.hooks{display:flex;flex-direction:column;gap:var(--an-space-gap);flex:1;min-width:0;min-height:0}
.warn{margin:0;font:var(--an-font-small)}
.cards{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:var(--an-space-gap)}
.cards p,.cards li i{margin:0;font:var(--an-font-note);color:var(--an-muted)}
ul{margin:0;padding:0;list-style:none}
li{display:flex;align-items:center;gap:8px;min-height:28px;font:var(--an-font-small)}
li span{flex:1;min-width:0;overflow-wrap:anywhere}
li i{font-style:normal}
li b{white-space:nowrap}
code{padding:2px 7px;border-radius:5px;background:var(--an-ink-8);font:var(--an-font-chip)}
.undo.an-glass{position:fixed;left:50%;bottom:16px;z-index:40;display:flex;align-items:center;gap:12px;max-width:min(560px,90vw);padding:6px 8px 6px 16px;border-radius:999px;transform:translateX(-50%);font:var(--an-font-small)}
.an-undo-enter-active,.an-undo-leave-active{transition:opacity var(--an-dur-pop) var(--an-ease-pop),transform var(--an-dur-pop) var(--an-ease-pop)}
.an-undo-enter-from,.an-undo-leave-to{opacity:0;transform:translate(-50%,12px)}
</style>
