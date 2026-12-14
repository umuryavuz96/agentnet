<script setup lang="ts">
// A project's head row on the Works list (works-projects mock "project row"): the fold chevron and id, the name, then a "project"
// tag, its folders (from ~, the full path on hover), its last activity (its newest goal), the count of its epics and its state; the ring counts the done leaves of its tree.
import Row from "./Row.vue";
import Ring from "./Ring.vue";
import Icon from "../../ui/Icon.vue";
import { lastWord } from "../../works/view";
import { shortPath } from "../../works/projects";
import { costLabel, type GoalRow } from "../../works/goals";

const props = defineProps<{ p: GoalRow; folders: readonly string[]; epics: number; last: number; open: boolean; cur?: boolean }>();
defineEmits<{ pick: []; fold: [] }>();
const WORDS: Record<string, string> = { open: "Open", doing: "Doing", stuck: "Stuck", done: "Done", dropped: "Dropped" };
const FOLDERS = 2; // folders on the row before "+N folders": a project with 40 folders stays one row high
const pct = () => (props.p.leaves.total ? (props.p.leaves.done / props.p.leaves.total) * 100 : 0);
</script>

<template>
  <Row :id="`G${p.id}`" :title="p.title" :last="lastWord(last)" :cur="cur" :open="open" :data-goal="p.id" data-level="project"
       :p-label="`${p.leaves.done} of ${p.leaves.total} done`" p-title="Done of all tickets" @pick="$emit('pick')" @fold="$emit('fold')">
    <span class="wk-un">project</span>
    <span v-for="f in folders.slice(0, FOLDERS)" :key="f" class="wk-fo" :title="f"><Icon name="folder" :size="12" />{{ shortPath(f) }}</span>
    <span v-if="folders.length > FOLDERS" :title="folders.slice(FOLDERS).join('\n')">+{{ folders.length - FOLDERS }} folders</span>
    <span>{{ epics }} {{ epics === 1 ? "epic" : "epics" }}</span>
    <span>{{ WORDS[p.status] ?? p.status }}</span>
    <span v-if="costLabel(p.cost_total_usd)" class="wk-un wk-cost" title="Summed job cost (USD): all goals in this project">{{ costLabel(p.cost_total_usd) }}</span>
    <template #p><Ring :value="pct()" />{{ p.leaves.done }}/{{ p.leaves.total }}</template>
  </Row>
</template>
