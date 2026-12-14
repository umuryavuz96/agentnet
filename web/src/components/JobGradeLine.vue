<script setup lang="ts">
// One line for a job: grade 4 · auto 3 (72 pts) · est 25m $2.10 · actual 41m $3.90 · x1.9 over.
// Used by the agent panel (Earlier jobs) and the goal panel. A value the row lacks shows a dash, never NaN.
// `estimateOnly` is the open job: only what the job is expected to take.
import { computed } from "vue";
import { DASH, estimateBasis, gradeLine, type Estimate, type JobGradeRow } from "../jobGrades";

const props = defineProps<{ row: JobGradeRow | null; eventGrade?: number | null; estimateOnly?: boolean; estimate?: Partial<Estimate> | null }>();
const g = computed(() => gradeLine(props.estimateOnly && props.estimate ? { ...props.estimate, agent_id: "", gen: 0, job: 0, outcome: "", closed_at: null, grade: null } : props.row, props.eventGrade ?? null));
const flagWord = computed(() => (g.value.flag ? g.value.flag : DASH));
</script>

<template>
  <span class="gl" :data-flag="g.flag ?? 'none'">
    <span v-if="!estimateOnly" class="gl-p">
      <span :class="['gl-g', { prov: g.provisional }]" :title="g.provisional ? 'Auto grade, root has not confirmed it' : undefined">grade {{ g.grade ?? DASH }}</span>
      <span>auto {{ g.auto ?? DASH }}<template v-if="g.points != null"> ({{ g.points }} pts)</template></span>
    </span>
    <span class="gl-p">
      <span :title="estimateBasis(estimate ?? row) ? 'Estimate from ' + estimateBasis(estimate ?? row) : undefined">est {{ g.est.dur }} {{ g.est.cost }}</span>
      <template v-if="!estimateOnly">
        <span>actual {{ g.actual.dur }} {{ g.actual.cost }}</span>
        <b :class="['gl-f', flagWord]">{{ g.ratioText }} {{ flagWord }}</b>
      </template>
    </span>
  </span>
</template>

<style scoped>
/* two groups (grade, then estimate against actual): in a narrow panel the second drops to its own line, a dot closes a part and never opens a line */
.gl{display:flex;flex-wrap:wrap;gap:0 14px;align-items:baseline;font:500 12px/1.5 var(--mono);color:var(--muted)}
.gl-p{display:flex;flex-wrap:wrap;min-width:0}
.gl-p>*{white-space:nowrap}
.gl-p>*:not(:last-child)::after{content:"·";margin-inline:6px;opacity:.7;font-weight:400}
.gl-g{color:var(--ink);font-weight:600}
.gl-g.prov{color:var(--pend)}
.gl-f{font-weight:600;color:var(--muted)}
.gl-f.over{color:var(--bad)}
.gl-f.on{color:var(--on)}
</style>
