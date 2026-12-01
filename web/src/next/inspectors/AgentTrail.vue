<script setup lang="ts">
// Trail: the current job's plan rail (else the old task list), the open asks, and the earlier jobs folded.
import { computed, ref } from "vue";
import { net, type AgentRow } from "../../net";
import { curJob, earlierJobs, openAsks } from "../../plan";
import Icon from "../../ui/Icon.vue";
import Empty from "../ui/Empty.vue";
import { ago } from "../pagekit/format";
import { planOf } from "../agents/agent";
import StepRail from "./StepRail.vue";

const p = defineProps<{ agent: AgentRow }>();
const job = computed(() => curJob(p.agent));
const plan = computed(() => planOf(p.agent));
const asks = computed(() => openAsks(p.agent));
const earlier = computed(() => earlierJobs(p.agent));
const folded = ref(false), openJob = ref<number | null>(null);
</script>

<template>
  <section v-if="job">
    <div class="head"><h3>Job {{ job.id }} · plan</h3><span v-if="plan" class="mono">{{ plan.done }} of {{ plan.total }} done</span></div>
    <p v-if="job.goal" class="goal">{{ job.goal }}</p>
    <StepRail :job="job" />
  </section>
  <ul v-else-if="agent.tasks.length" class="tasks">
    <li v-for="t in agent.tasks" :key="t.id" :class="t.status"><Icon :name="t.status === 'done' ? 'circle-check' : t.status === 'in_progress' ? 'loader' : 'circle'" :size="13" /><span>{{ t.text }}</span></li>
  </ul>
  <Empty v-else icon="user" title="No plan yet" :hint="`${agent.name} has not set a plan.`" />
  <section v-if="asks.length">
    <h3>Open asks</h3>
    <p class="note">An ask closes when {{ agent.name }} replies to that message.</p>
    <ul class="asks">
      <li v-for="k in asks" :key="k.id"><span class="mono">#{{ k.id }}</span><span class="sub">{{ k.subject }}</span><span class="note">{{ k.from }} · {{ ago(k.at, net.now) }}</span></li>
    </ul>
  </section>
  <section v-if="earlier.length">
    <button type="button" class="fold" :aria-expanded="folded" @click="folded = !folded"><Icon name="chevron-down" :size="11" :class="{ shut: !folded }" />Earlier jobs ({{ earlier.length }})</button>
    <ul v-if="folded" class="old">
      <li v-for="j in earlier" :key="j.id">
        <button type="button" class="row" :aria-expanded="openJob === j.id" @click="openJob = openJob === j.id ? null : j.id">
          <Icon name="chevron-down" :size="10" :class="{ shut: openJob !== j.id }" /><b>Job {{ j.id }}</b><span class="sub">{{ j.goal ?? j.brief ?? "No goal written" }}</span>
          <span :class="j.outcome === 'done' ? 'note' : 'pend'">{{ j.outcome ?? "open" }}</span>
        </button>
        <StepRail v-if="openJob === j.id" :job="j" class="nested" />
      </li>
    </ul>
  </section>
</template>

<style scoped>
section{display:flex;flex-direction:column;gap:8px;min-width:0}
.head{display:flex;align-items:baseline;justify-content:space-between;gap:8px}
h3{margin:0;font:var(--an-font-chat-title)}
.mono{flex:none;font:var(--an-font-meta);color:var(--an-muted)}
.goal{margin:0;font:var(--an-font-small);color:var(--an-muted);overflow-wrap:anywhere}
.note{margin:0;font:var(--an-font-note);color:var(--an-muted);flex:none}
.pend{font:var(--an-font-note);color:var(--an-pend);flex:none}
ul{display:flex;flex-direction:column;gap:6px;margin:0;padding:0;list-style:none;font:var(--an-font-small)}
.tasks li{display:flex;gap:8px;overflow-wrap:anywhere}
.tasks li :deep(svg){flex:none;margin-top:2px}
.tasks li.done{color:var(--an-muted)}
.asks li{display:flex;align-items:baseline;gap:8px;min-width:0}
.sub{flex:1;min-width:0;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;overflow-wrap:anywhere;text-align:left}
.fold,.row{display:flex;align-items:center;gap:6px;min-height:28px;padding:0;border:0;background:none;cursor:pointer;text-align:left}
.fold{align-self:flex-start;font:var(--an-font-chat-title)}
.row{width:100%;font:var(--an-font-note)}
.row .sub{-webkit-line-clamp:1}
.fold :deep(svg),.row :deep(svg){flex:none;transition:transform var(--an-dur-pop) var(--an-ease-pop)}
.fold :deep(svg.shut),.row :deep(svg.shut){transform:rotate(-90deg)}
.old,.nested{animation:in var(--an-dur-pop) var(--an-ease-pop)}
.nested{padding:6px 0 0 16px}
@keyframes in{from{opacity:0;transform:translateY(-4px)}}
@media (prefers-reduced-motion:reduce){.fold :deep(svg),.row :deep(svg){transition:none}.old,.nested{animation:none}}
</style>
