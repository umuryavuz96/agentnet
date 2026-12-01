<script setup lang="ts">
// The selected card's popover (FiberMapView.swift:799-922): head, the plan around the active step, facts, the buttons.
// When the map caps its height the plan and the facts scroll; the head and the buttons stay.
import { computed, ref } from "vue";
import { net, type AgentRow } from "../../net";
import Icon from "../../ui/Icon.vue";
import Globe from "../pagekit/Globe.vue";
import AnButton from "../ui/AnButton.vue";
import { ago } from "../pagekit/format";
import { isBypass, modeText } from "../../permissionMode";
import { elapsed, family, isGone, planOf, ROOT, runningBg, stateColor, stateWord, stepMinutes, stepWindow, usd } from "./agent";

const p = defineProps<{ agent: AgentRow; team: string | null }>();
defineEmits<{ beside: []; window: []; details: []; close: [] }>();
const plan = computed(() => planOf(p.agent));
const win = computed(() => stepWindow(p.agent));
const busy = computed(() => runningBg(p.agent));
const facts = computed(() => {
  const a = p.agent, m = a.lastMsg;
  const all: [string, string | null, boolean?][] = [
    ["Model", [a.model ? family(a.model) : null, a.effort].filter(Boolean).join(" · ")],
    ["Permissions", modeText(a.permissionMode)],
    ["Context", a.context ? `${Math.round(a.context.pct)}%` : null, true],
    ["Cost so far", a.cost != null ? usd(a.cost) : null, true],
    ["Last message", m ? `${m.dir === "in" ? "from" : "to"} ${m.peer}, ${ago(m.at, net.now)}` : null],
    ["Boss", a.name === ROOT ? null : a.boss ?? ROOT],
    ["Team", p.team],
    ["Up for", a.spawnedAt ? ago(a.spawnedAt, net.now) : null],
  ];
  return all.filter((x): x is [string, string, boolean?] => !!x[1]);
});
const root = ref<HTMLElement | null>(null), mid = ref<HTMLElement | null>(null);
/** Its height with nothing cut, for the placement. */
defineExpose({ natural: () => (root.value && mid.value ? root.value.offsetHeight - mid.value.clientHeight + mid.value.scrollHeight : 0) });
</script>

<template>
  <div ref="root" class="pop an-glass" role="dialog" :aria-label="`${agent.name} summary`">
    <header>
      <div class="row"><Globe :name="agent.name" :size="22" /><b class="name">{{ agent.name }}</b><span v-if="plan" class="meta end">{{ plan.done }}/{{ plan.total }}</span></div>
      <div class="row"><b :style="{ color: busy ? 'var(--an-on)' : stateColor(agent) }">{{ busy && !agent.waitingOn ? "Running a command" : stateWord(agent) }}</b><span v-if="agent.stateSince" class="meta end">{{ elapsed(agent.stateSince, net.now) }}</span></div>
    </header>
    <div ref="mid" class="mid">
      <ul v-if="win" class="steps">
        <li v-if="win.before" class="muted">{{ win.before }} done before</li>
        <li v-for="s in win.steps" :key="s.n" :class="s.status">
          <span class="dot"><Icon v-if="s.status === 'done'" name="check" :size="11" /><i v-else /></span>
          <span class="meta">{{ win.job }}.{{ s.n }}</span>
          <span class="text">{{ s.text }}</span>
          <span v-if="stepMinutes(s)" class="meta">{{ stepMinutes(s) }}m</span>
        </li>
        <li v-if="win.after" class="muted">{{ win.after }} more after</li>
      </ul>
      <dl>
        <template v-for="[k, v, mono] in facts" :key="k"><dt>{{ k }}</dt><dd :class="{ mono, byp: k === 'Permissions' && isBypass(agent.permissionMode) }">{{ v }}</dd></template>
      </dl>
    </div>
    <footer>
      <AnButton small kind="primary" @click="$emit('beside')">Open chat beside</AnButton>
      <AnButton small @click="$emit('window')">Open in window</AnButton>
      <AnButton small @click="$emit('details')">Details</AnButton>
      <AnButton small kind="danger" :disabled="isGone(agent)" title="Close its terminal window; the agent keeps running" @click="$emit('close')">Close</AnButton>
    </footer>
  </div>
</template>

<style scoped>
.pop{display:flex;flex-direction:column;gap:10px;padding:14px;border-radius:var(--an-radius-map-card);font:var(--an-font-tool);cursor:default;--an-panel-glass:var(--an-pop-fill);--an-glass-shadow:var(--an-shadow-pop)}
header{display:flex;flex-direction:column;gap:10px}
.row{display:flex;align-items:center;gap:8px;min-width:0}
.name{font:var(--an-font-chat-title);min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.end{margin-left:auto}
.meta{font:var(--an-font-meta);color:var(--an-muted);white-space:nowrap}
.muted{color:var(--an-muted)}
.mid{display:flex;flex-direction:column;gap:10px;min-height:0;overflow-y:auto;overscroll-behavior:contain}
.steps{display:flex;flex-direction:column;gap:7px;margin:0;padding:0;list-style:none}
.steps li{display:flex;align-items:baseline;gap:8px}
.dot{display:inline-flex;justify-content:center;align-items:center;align-self:flex-start;height:1.4em;width:12px;flex:none;color:var(--an-on)}
.dot i{width:6px;height:6px;border-radius:50%;background:color-mix(in srgb,var(--an-muted) 50%,transparent)}
li.active .dot i{background:var(--an-on)}
.text{flex:1;min-width:0;overflow-wrap:anywhere;color:var(--an-muted)}
li.active .text{color:var(--an-ink);font-weight:600}
dl{display:grid;grid-template-columns:auto minmax(0,1fr);gap:5px 12px;margin:0;padding-top:10px;border-top:1px solid var(--an-ink-11)}
dt{color:var(--an-muted)}
dd{margin:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
dd.mono{font:var(--an-font-meta)}
dd.byp{color:var(--an-bad);font-weight:600;white-space:normal}
/* four buttons do not fit one row at 360: two rows of two */
footer{display:grid;grid-template-columns:1fr 1fr;gap:8px}
</style>
