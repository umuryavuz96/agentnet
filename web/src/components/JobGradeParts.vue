<script setup lang="ts">
// The five parts of a job's auto grade (proof, checks, verifier, estimate, rework) as points of the most each can give.
// The row opens to this above its steps. A part the row does not have shows a dash.
import { computed } from "vue";
import { DASH, estimateBasis, fmtNum, partCells, type JobGradeRow } from "../jobGrades";

const props = defineProps<{ row: JobGradeRow | null }>();
const cells = computed(() => partCells(props.row?.parts));
const share = (c: { value: number | null; max: number }) => `scaleX(${c.value == null ? 0 : Math.min(1, Math.abs(c.value) / Math.abs(c.max))})`;
const verifier = computed(() => { const p = props.row?.parts; if (!p) return DASH; const f = p.verify_fails ?? 0; return p.verify_pass ? (f ? `passed after ${f} ${f === 1 ? "fail" : "fails"}` : "passed") : f ? `${f} ${f === 1 ? "fail" : "fails"}, no pass` : "none"; });
const basis = computed(() => estimateBasis(props.row));
</script>

<template>
  <div class="gp" role="group" aria-label="Parts of the auto grade">
    <div v-for="c in cells" :key="c.k" :class="['gp-c', { neg: c.max < 0 }]">
      <span class="gp-l">{{ c.label }}</span>
      <span class="gp-v">{{ fmtNum(c.value) }}<small>/ {{ c.max }}</small></span>
      <span class="gp-b" aria-hidden="true"><i :style="{ transform: share(c) }" /></span>
    </div>
    <p class="gp-n">Verifier {{ verifier }}<template v-if="basis"> · estimate from {{ basis }}</template><template v-if="row?.est_router_min"> · router said {{ row.est_router_min }}m</template></p>
  </div>
</template>

<style scoped>
/* the job box is radius 12 with a 1px border and 12px padding: padding is not yet 2x the radius, so a cell takes half the outer radius (6) */
.gp{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:8px;padding-top:4px}
.gp-c{display:grid;gap:4px;padding:8px 10px;border-radius:6px;box-shadow:inset 0 0 0 1px var(--line);min-width:0}
.gp-l{font:600 10px/1.3 var(--mono);letter-spacing:.03em;text-transform:uppercase;color:var(--muted)}
.gp-v{font:600 14px/1.2 var(--mono);color:var(--ink)}
.gp-v small{margin-left:4px;font:500 11px/1 var(--mono);color:var(--muted)}
.gp-b{height:3px;border-radius:2px;background:color-mix(in srgb,var(--fiber) 35%,transparent);overflow:hidden}
.gp-b i{display:block;height:100%;width:100%;background:var(--lit);transform-origin:left;transition:transform .3s cubic-bezier(.2,.8,.2,1)}
.neg .gp-b i{background:var(--bad)}
.gp-n{grid-column:1/-1;margin:0;font:500 12px/1.4 var(--mono);color:var(--muted)}
@media (prefers-reduced-motion:reduce){.gp-b i{transition:none}}
</style>
