<script setup lang="ts">
// Usage: the live figures in two columns, then the agent's score (GET v1/panel/agents/{name}/score).
import { computed, onMounted, ref, watch } from "vue";
import { fetchAgentScore, net, type AgentRow, type AgentScore } from "../../net";
import { ctxView } from "../../ctx";
import DetailRow from "../ui/DetailRow.vue";
import Bar from "../ui/Bar.vue";
import { ago } from "../pagekit/format";
import { stateWord, tokensText, usd } from "../agents/agent";

const p = defineProps<{ agent: AgentRow }>();
const ctx = computed(() => ctxView(p.agent));
const stats = computed(() => [
  { label: "State", value: stateWord(p.agent), sub: `for ${ago(p.agent.stateSince, net.now)}` },
  { label: "Context", value: ctx.value ? `${Math.round(ctx.value.pct)}%` : "–", sub: ctx.value && p.agent.context ? `${tokensText(p.agent.context.tokens)} / ${tokensText(ctx.value.window)}` : "" },
  { label: "Cost", value: p.agent.cost != null ? usd(p.agent.cost) : "–", sub: "" },
  { label: "Weekly", value: p.agent.weekly ? `${Math.round(p.agent.weekly.pct)}%` : "–", sub: "" },
  { label: "Turns", value: String(p.agent.turns ?? "–"), sub: "" },
  { label: "Since", value: ago(p.agent.spawnedAt, net.now) || "–", sub: "" },
]);
const score = ref<AgentScore | null>(null);
async function load() { const n = p.agent.name, s = await fetchAgentScore(n); if (n === p.agent.name) score.value = s; }
onMounted(load);
watch(() => p.agent.name, () => { score.value = null; void load(); });
const SUBS = [["quality", "Quality"], ["firstTimeRight", "First time right"], ["efficiency", "Efficiency"], ["reliability", "Reliability"], ["rework", "Rework"]] as const;
const subs = computed(() => SUBS.flatMap(([k, label]) => { const v = score.value?.sub?.[k]; return v == null ? [] : [{ label, v }]; }));
</script>

<template>
  <dl class="stats">
    <div v-for="s in stats" :key="s.label"><dt>{{ s.label }}</dt><dd>{{ s.value }}</dd><dd v-if="s.sub" class="sub">{{ s.sub }}</dd></div>
  </dl>
  <section v-if="score">
    <h3>Score</h3>
    <div>
      <DetailRow label="Score"><span class="mono">{{ score.score != null ? Math.round(score.score) : "not graded yet" }}</span></DetailRow>
      <DetailRow label="Graded"><span class="mono">{{ score.graded }} of {{ score.tasks }}</span></DetailRow>
      <DetailRow v-if="score.costPerTask != null" label="Cost per task"><span class="mono">{{ usd(score.costPerTask) }}</span></DetailRow>
      <DetailRow v-for="s in subs" :key="s.label" :label="s.label"><span class="gauge"><Bar :value="s.v / 100" :height="4" :label="s.label" /></span><span class="mono">{{ Math.round(s.v) }}</span></DetailRow>
    </div>
  </section>
</template>

<style scoped>
.stats{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px 16px;margin:0}
.stats div{display:flex;flex-direction:column;gap:2px;min-width:0}
dt{font:var(--an-font-note);color:var(--an-muted)}
dd{margin:0;font:var(--an-font-stat);overflow-wrap:anywhere}
dd.sub{font:var(--an-font-meta);color:var(--an-muted)}
section{display:flex;flex-direction:column;gap:6px}
h3{margin:0;font:var(--an-font-chat-title)}
.mono{font:var(--an-font-cell-mono)}
.gauge{display:inline-block;width:96px;margin-right:8px;vertical-align:middle}
</style>
