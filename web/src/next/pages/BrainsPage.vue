<script setup lang="ts">
// Brains (agentnet-mac Sources/Screens/Brains/BrainsScreen.swift): the brains in a table, the picked one in the pane.
// "Add from Catalog" opens the import sheet the old page uses.
import { computed, onMounted, ref } from "vue";
import "../pagekit/kit.css";
import PageFrame from "./PageFrame.vue";
import ReadingPane from "../pagekit/ReadingPane.vue";
import Reading from "../pagekit/Reading.vue";
import Toast from "../pagekit/Toast.vue";
import Stats from "../pagekit/Stats.vue";
import Chips from "../pagekit/Chips.vue";
import Table from "../ui/Table.vue";
import Bar from "../ui/Bar.vue";
import Pill from "../ui/Pill.vue";
import Empty from "../ui/Empty.vue";
import Loading from "../ui/Loading.vue";
import AnButton from "../ui/AnButton.vue";
import BrainImport from "../../components/BrainImport.vue";
import type { Column } from "../ui/table";
import type { MenuItem } from "../ui/menu";
import { api, toast } from "../../ui/api";
import { copy } from "../../ui/copy";
import { nextRoute } from "../router";
import { PANE } from "../pagekit/pane";
import { changeHead, changes, grade, gradeNote, homePath, totalSpawns, version, type BrainRow, type BrainsData } from "../pagekit/brains";

const data = ref<BrainsData | null>(null), err = ref(""), adding = ref(false);
async function load() { try { data.value = await api<BrainsData>("v1/panel/brains"); err.value = ""; } catch (e) { err.value = (e as Error).message; } }
onMounted(load);

const picked = ref<string | null>(nextRoute.value.query.brain ?? null), order = ref<string[]>([]);
const rows = computed(() => data.value?.brains ?? []);
const current = computed(() => rows.value.find((b) => b.name === picked.value) ?? rows.value.find((b) => b.name === order.value[0]) ?? rows.value[0] ?? null);
const COLS: Column<BrainRow>[] = [
  { key: "brain", title: "Brain", min: 180, sort: (b) => b.name },
  { key: "grade", title: "Grade", width: 120, min: 80, sort: (b) => b.grade_avg },
  { key: "spawns", title: "Spawns", width: 64, min: 56, align: "right", sort: (b) => b.uses, droppable: true },
  { key: "graded", title: "Graded", width: 68, min: 60, align: "right", sort: (b) => b.graded, droppable: true },
];
async function put(text: string) { toast((await copy(text)) ? "Copied" : "Could not copy"); }
const file = (b: BrainRow) => `${data.value?.dir ?? ""}/${b.name}.md`;
function menu(b: BrainRow): MenuItem[] {
  return [{ label: "Copy Name", icon: "copy", run: () => void put(b.name) }, { label: "Copy File Path", run: () => void put(file(b)) }];
}
async function added(name: string) { adding.value = false; toast(`Added ${name}`); await load(); picked.value = name; }
</script>

<template>
  <PageFrame title="Brains">
    <template #summary><template v-if="data"><b class="an-num">{{ rows.length }}</b> brains · <b class="an-num">{{ totalSpawns(rows) }}</b> spawns<template v-if="data.default"> · default {{ data.default }}</template></template></template>
    <template #actions><AnButton icon="plus" :disabled="!data" @click="adding = true">Add from Catalog…</AnButton></template>
    <ReadingPane :spec="PANE.brains">
      <div class="an-k-list an-glass">
        <header class="th"><b>Every spawn starts from one brain</b><span v-if="data" :title="homePath(data.dir)">Files live in {{ homePath(data.dir) }}</span></header>
        <p v-if="data?.error" class="warn an-k-bad" role="alert">{{ data.error }}</p>
        <Empty v-if="err && !data" icon="triangle-alert" title="Could not load the brains" :hint="err"><AnButton small @click="load">Try Again</AnButton></Empty>
        <Loading v-else-if="!data" :rows="8" />
        <Table v-else id="brains" label="Brains" :rows="rows" :columns="COLS" :row-key="(b: BrainRow) => b.name" :selected="current?.name ?? null" :row-menu="menu" roomy
          @update:selected="picked = $event" @order="order = $event">
          <template #cell-brain="{ row }">
            <div class="an-k-cell2">
              <span><b>{{ row.name }}</b> <code>{{ version(row) }}</code> <Pill v-if="row.name === data.default" tone="info" :dot="false">default</Pill></span>
              <span class="an-k-dim" :class="{ 'an-k-bad': row.error }" :title="row.error || row.description">{{ row.error || row.description }}</span>
            </div>
          </template>
          <template #cell-grade="{ row }"><span class="grade"><Bar :value="(row.grade_avg ?? 0) / 5" color="var(--an-on)" :height="4" :label="`Grade of ${row.name}`" /><span class="an-k-mono">{{ grade(row) }}</span></span></template>
          <template #cell-spawns="{ row }"><span class="an-k-mono">{{ row.uses }}</span></template>
          <template #cell-graded="{ row }"><span class="an-k-dim an-k-mono">{{ row.graded || "not yet" }}</span></template>
          <template #empty><Empty icon="cpu" title="Brains are off" :hint="`No brain files in ${homePath(data.dir)}. Add .md files and an index.json with a roles map.`" /></template>
        </Table>
      </div>
      <template #pane>
        <Reading v-if="current" :key="current.name">
          <template #head>
            <div class="an-k-grow id"><b>{{ current.name }}</b><span class="an-k-mono" :title="homePath(file(current))">{{ homePath(file(current)) }}</span></div>
            <code>{{ version(current) }}</code>
          </template>
          <p v-if="current.error" class="an-k-body an-k-bad">{{ current.error }}</p>
          <p v-else class="an-k-body">{{ current.description || "No description." }}</p>
          <Stats :items="[{ value: grade(current), label: gradeNote(current) }, { value: String(current.uses), label: current.uses === 1 ? 'spawn' : 'spawns' }, { value: String(current.lines), label: 'lines' }]" />
          <template v-if="current.roles.length"><h3>Roles</h3><Chips :items="current.roles" /></template>
          <template v-if="current.reads.length"><h3>Reads before work · {{ current.reads.length }}</h3><Chips :items="current.reads" column /></template>
          <template v-if="current.skills.length"><h3>Skills · {{ current.skills.length }}</h3><Chips :items="current.skills" /></template>
          <template v-if="current.changelog.length">
            <h3>Changelog · {{ current.changelog.length }}</h3>
            <ol><li v-for="(c, i) in changes(current)" :key="i"><span class="an-k-dim an-k-mono">{{ changeHead(c) || "undated" }}</span><p class="an-k-body">{{ c.change }}</p></li></ol>
          </template>
        </Reading>
        <Reading v-else><Empty icon="cpu" :title="data ? 'No brain' : 'Loading'" /></Reading>
      </template>
    </ReadingPane>
    <BrainImport :open="adding" :taken="rows.map((b) => b.name)" @close="adding = false" @added="added" />
    <Toast />
  </PageFrame>
</template>

<style scoped>
.th{display:flex;align-items:baseline;gap:10px;flex:none;min-width:0;padding:12px 16px 4px;font:var(--an-font-card-title);color:var(--an-muted);white-space:nowrap}
.th span{margin-left:auto;font:var(--an-font-note);min-width:0;overflow:hidden;text-overflow:ellipsis}
.warn{margin:0;padding:0 16px;font:var(--an-font-small)}
code{padding:2px 6px;border-radius:5px;background:var(--an-ink-8);font:var(--an-font-chip);color:var(--an-ink)}
.grade{display:flex;align-items:center;gap:8px}
.grade>:first-child{flex:1}
.id{display:flex;flex-direction:column}
.id b{font:var(--an-font-card-title-lg);color:var(--an-ink)}
.id span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
h3{margin:0;font:var(--an-font-meta);color:var(--an-muted)}
ol{display:flex;flex-direction:column;gap:8px;margin:0;padding:0;list-style:none}
</style>
