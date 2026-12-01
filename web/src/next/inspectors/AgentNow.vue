<script setup lang="ts">
// Now: the context figure, what blocks it and what it does, the live facts, open asks, its agents and background jobs.
import { computed, onMounted, ref, watch } from "vue";
import { net, type AgentRow } from "../../net";
import { openAsks } from "../../plan";
import { isBypass, modeText } from "../../permissionMode";
import { ctxView } from "../../ctx";
import { agentHue } from "../../components/chat/agentHue";
import { api } from "../../ui/api";
import Icon from "../../ui/Icon.vue";
import Bar from "../ui/Bar.vue";
import DetailRow from "../ui/DetailRow.vue";
import AgentChip from "../chat/AgentChip.vue";
import ModelChip from "../agents/ModelChip.vue";
import { doingLine } from "../agentRow";
import { bgKind, isGone, modelText, planOf, tokensText, usd } from "../agents/agent";
import { tab } from "./tab";

const p = defineProps<{ agent: AgentRow }>();
const ctx = computed(() => ctxView(p.agent));
const plan = computed(() => planOf(p.agent));
const asks = computed(() => openAsks(p.agent).length);
const doing = computed(() => doingLine(p.agent).replace(/\s*\n\s*/g, " "));
const kids = computed(() => Object.values(net.agents).filter((a) => a.boss === p.agent.name && a.name !== p.agent.name && !isGone(a)).map((a) => a.name).sort());

// the service's own jobs (renders, builds) that this agent owns sit beside the session's shells and subagents
interface ServiceJob { id: string; owner: string; desc: string; status: string }
const jobs = ref<ServiceJob[]>([]);
async function load() {
  const name = p.agent.name;
  try { const r = await api<ServiceJob[]>("v1/panel/bgjobs"); if (name === p.agent.name) jobs.value = r.filter((j) => j.owner === name); }
  catch { jobs.value = []; }
}
onMounted(load);
watch(() => p.agent.name, load);
const rows = computed(() => [
  ...(p.agent.bg ?? []).map((b) => ({ id: "b" + b.id, kind: bgKind(b), label: b.label, state: b.state as string })),
  ...jobs.value.map((j) => ({ id: "j" + j.id, kind: "Job", label: j.desc, state: j.status as string })),
]);
const tone = (s: string) => (s === "running" ? "var(--an-on)" : s === "failed" ? "var(--an-bad)" : "var(--an-muted)");
const fold = ref(false);
</script>

<template>
  <section>
    <h3>Context</h3>
    <p class="big"><b>{{ ctx ? Math.round(ctx.pct) : "–" }}</b><span v-if="ctx">% of {{ tokensText(ctx.window) }}</span></p>
    <Bar :value="ctx ? ctx.pct / 100 : 0" :color="`hsl(${agentHue(agent.name)} var(--an-hue-s) var(--an-hue-l))`" :height="4" label="Context used" />
  </section>
  <p v-if="agent.reported?.blockedOn" class="blocked"><Icon name="info" :size="14" />Blocked on {{ agent.reported.blockedOn }}</p>
  <p v-if="doing" class="doing">{{ doing }}</p>
  <dl>
    <DetailRow label="Plan">{{ plan ? `${plan.done} of ${plan.total} done` : "No plan yet" }}</DetailRow>
    <DetailRow v-if="agent.model" label="Model"><ModelChip :text="modelText(agent.model)" /></DetailRow>
    <DetailRow label="Permissions"><span :class="{ byp: isBypass(agent.permissionMode) }">{{ modeText(agent.permissionMode) }}</span></DetailRow>
    <DetailRow label="Cost, running now"><span class="mono">{{ agent.cost != null ? usd(agent.cost) : "–" }}</span></DetailRow>
    <DetailRow v-if="agent.weekly" label="Weekly share"><span class="mono">{{ Math.round(agent.weekly.pct) }} %</span></DetailRow>
    <DetailRow label="Turns"><span class="mono">{{ agent.turns ?? "–" }}</span></DetailRow>
  </dl>
  <button v-if="asks" type="button" class="link" @click="tab = 'trail'">{{ asks }} open {{ asks === 1 ? "ask" : "asks" }}</button>
  <section v-if="kids.length">
    <h3>Its agents</h3>
    <div class="chips"><AgentChip v-for="k in kids" :key="k" :name="k" /></div>
  </section>
  <section v-if="rows.length">
    <button type="button" class="fold" :aria-expanded="fold" @click="fold = !fold"><Icon name="chevron-down" :size="11" :class="{ shut: !fold }" />Background jobs <span>{{ rows.length }}</span></button>
    <ul v-if="fold" class="bg">
      <li v-for="r in rows" :key="r.id"><span class="kind">{{ r.kind }}</span><span class="label" :title="r.label">{{ r.label }}</span><span :style="{ color: tone(r.state) }">{{ r.state }}</span></li>
    </ul>
  </section>
</template>

<style scoped>
section{display:flex;flex-direction:column;gap:6px}
h3{margin:0;font:var(--an-font-nav-head);color:var(--an-muted)}
.big{display:flex;align-items:baseline;gap:6px;margin:0}
.big b{font:700 34px/1.1 var(--an-mono);font-variant-numeric:tabular-nums} /* AgentInspector.swift:150 */
.big span{font:var(--an-font-small);color:var(--an-muted)}
.blocked{display:flex;gap:6px;margin:0;font:var(--an-font-cell);color:var(--an-bad);overflow-wrap:anywhere}
.doing{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;margin:0;overflow:hidden;flex:none;font:var(--an-font-cell);overflow-wrap:anywhere}
dl{margin:0}
.mono{font:var(--an-font-cell-mono)}
.byp{color:var(--an-bad);font-weight:600}
.link{align-self:flex-start;padding:0;border:0;background:none;color:var(--an-sel);font:var(--an-font-button);cursor:pointer}
.chips{display:flex;flex-wrap:wrap;gap:6px}
.fold{display:flex;align-items:center;gap:6px;align-self:flex-start;min-height:28px;padding:0;border:0;background:none;font:var(--an-font-chat-title);cursor:pointer}
.fold span{font-weight:400;color:var(--an-muted)}
.fold :deep(svg){transition:transform var(--an-dur-pop) var(--an-ease-pop)}
.fold :deep(svg.shut){transform:rotate(-90deg)}
.bg{display:flex;flex-direction:column;gap:6px;margin:0;padding:0;list-style:none;font:var(--an-font-note);animation:in var(--an-dur-pop) var(--an-ease-pop)}
@keyframes in{from{opacity:0;transform:translateY(-4px)}}
.bg li{display:flex;gap:8px;min-width:0}
.kind{flex:none;width:48px;color:var(--an-muted)}
.label{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
@media (prefers-reduced-motion:reduce){.fold :deep(svg){transition:none}.bg{animation:none}}
</style>
