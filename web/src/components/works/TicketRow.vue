<script setup lang="ts">
// A ticket (lead-layer spec 4): a child row under its work or its epic, with the agent, the state, the job's step bar, the branch,
// the limit that holds a queued one, and the key of its tracked work. With a tracked work it shows that work's open count and percent.
import Row from "./Row.vue";
import Ring from "./Ring.vue";
import Chip from "../chat/Chip.vue";
import AgentRef from "../../next/pagekit/AgentRef.vue";
import { lastWord, workKey, type WorkView } from "../../works/view";
import { toolOf } from "../../works/tool";
import { works } from "../../works/store";
import { costLabel, type GoalRow } from "../../works/goals";

const props = defineProps<{ t: GoalRow; work?: WorkView; cur?: boolean }>();
defineEmits<{ pick: [] }>();
const WORDS: Record<string, string> = { open: "Open", doing: "Doing", stuck: "Stuck", done: "Done", dropped: "Dropped" };
const tone = (t: GoalRow) => (t.status === "done" ? "on" : t.status === "stuck" ? "bad" : t.ticket?.queued ? "pend" : "muted");
const pct = (s: { done: number; total: number }) => (s.total ? Math.round((s.done / s.total) * 100) : 0);
const logo = (w: WorkView) => toolOf(works.byId[w.id] ?? null) ?? undefined;
const q = () => props.work?.chip.questions ?? 0;
const built = () => props.work?.chip.percent ?? null;
</script>

<template>
  <Row class="wk-kid" :id="`G${t.id}`" :title="t.title" :last="lastWord(t.updated_at)" :cur="cur" :data-goal="t.id"
       :n-label="q() ? `${q()} open questions` : undefined" :p-label="built() == null ? undefined : `${Math.round(built()!)} percent built`" @pick="$emit('pick')">
    <AgentRef v-if="t.ticket?.agent" :name="t.ticket.agent" /><span v-else>no agent yet</span>
    <span class="wk-st" :data-tone="tone(t)"><i aria-hidden="true" />{{ WORDS[t.status] ?? t.status }}</span>
    <span v-if="t.ticket?.steps" class="wk-sb" :aria-label="`${t.ticket.steps.done} of ${t.ticket.steps.total} steps`"><span class="wk-bar" aria-hidden="true"><b :style="{ width: pct(t.ticket.steps) + '%' }" /></span>{{ t.ticket.steps.done }}/{{ t.ticket.steps.total }}</span>
    <span v-if="costLabel(t.cost_total_usd)" class="wk-un wk-cost" title="Summed job cost (USD)">{{ costLabel(t.cost_total_usd) }}</span>
    <span v-if="t.ticket?.branch" class="wk-br">{{ t.ticket.branch }}</span>
    <span v-if="t.ticket?.queued" class="wk-q-l">queued: {{ t.ticket.queued }}</span>
    <Chip v-if="work && workKey(work)" tone="ref" :logo="logo(work)" :text="workKey(work)!" />
    <template #n><template v-if="q()"><i class="wk-dot" />{{ q() }}</template></template>
    <template #p><template v-if="built() != null"><Ring :value="built()!" />{{ Math.round(built()!) }} %</template></template>
  </Row>
</template>
