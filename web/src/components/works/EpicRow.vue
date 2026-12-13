<script setup lang="ts">
// An epic's row under its project (works-projects mock "epic row"): the fold chevron when it has tickets, the id and name, then its
// "epic" tag (first, as the kind tag on every row), its lead (a "lead" tag after it) or "no lead", its other agents, its state and an "epic" tag; the ring counts its done tickets.
// An epic with a tracked work is that work's row: its state, open count and key come from the work. A chip click opens that chat.
import { computed } from "vue";
import Row from "./Row.vue";
import Ring from "./Ring.vue";
import Chip from "../chat/Chip.vue";
import AgentRef from "../../next/pagekit/AgentRef.vue";
import { lastWord, workKey, type WorkView } from "../../works/view";
import { toolOf } from "../../works/tool";
import { works } from "../../works/store";
import { costLabel, type GoalRow, type ListRow } from "../../works/goals";

const props = defineProps<{ r: ListRow; agents: readonly string[]; open: boolean | null; cur?: boolean }>();
defineEmits<{ pick: []; fold: [] }>();
const SHOWN = 3; // agent chips before "+N" (mock: lead and two more)
const WORDS: Record<string, string> = { open: "Open", doing: "Doing", stuck: "Stuck", done: "Done", dropped: "Dropped", active: "Active", paused: "Paused" };
const g = computed(() => props.r.g as GoalRow);
const w = computed<WorkView | null>(() => (props.r.kind === "work" ? props.r.w : null));
const state = computed(() => WORDS[w.value?.state ?? g.value.status] ?? g.value.status);
const lead = computed(() => g.value.lead ?? g.value.agents?.find((a) => a.lead)?.name ?? null);
const last = computed(() => (w.value ? w.value.doneAt ?? w.value.updatedAt : g.value.updated_at));
const q = computed(() => w.value?.chip.questions ?? 0);
const pct = computed(() => (g.value.leaves.total ? (g.value.leaves.done / g.value.leaves.total) * 100 : 0));
const logo = (x: WorkView) => toolOf(works.byId[x.id] ?? null) ?? undefined;
</script>

<template>
  <Row class="wk-kid wk-ep" :id="`G${g.id}`" :title="w?.title ?? g.title" :last="lastWord(last)" :cur="cur" :open="open" :data-goal="g.id" data-level="epic"
       :n-label="q ? `${q} open questions` : undefined" :p-label="`${g.leaves.done} of ${g.leaves.total} tickets done`" p-title="Tickets done" @pick="$emit('pick')" @fold="$emit('fold')">
    <span class="wk-un">epic</span>
    <span v-if="!lead" class="wk-un">no lead</span>
    <template v-for="a in agents.slice(0, SHOWN)" :key="a"><AgentRef :name="a" /><span v-if="a === lead" class="wk-un">lead</span></template>
    <span v-if="agents.length > SHOWN">+{{ agents.length - SHOWN }}</span>
    <span>{{ state }}</span>
    <span v-if="costLabel(g.cost_total_usd)" class="wk-un wk-cost" title="Summed job cost (USD): this epic and its tickets">{{ costLabel(g.cost_total_usd) }}</span>
    <Chip v-if="w && workKey(w)" tone="ref" :logo="logo(w)" :text="workKey(w)!" />
    <template #n><template v-if="q"><i class="wk-dot" />{{ q }}</template></template>
    <template #p><Ring :value="pct" />{{ g.leaves.done }}/{{ g.leaves.total }}</template>
  </Row>
</template>
