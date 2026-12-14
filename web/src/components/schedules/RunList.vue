<script setup lang="ts">
// The last runs of one schedule: mark, when, what happened; a reason on its own line only when a run went wrong.
import { computed } from "vue";
import Icon from "../../ui/Icon.vue";
import { net } from "../../net";
import { cap, day, dayIn, took } from "./when";
import type { Run } from "./useSchedules";
/** `runs` undefined: the service has not answered yet. */
const p = defineProps<{ runs?: Run[]; all: boolean; tz: string }>();
defineEmits<{ all: [] }>();
const ICON = { waiting: "clock", running: "loader", ran: "check", missed: "circle-alert", failed: "circle-x" } as const;
const FEW = 4;
const shown = computed(() => (p.all ? p.runs : p.runs?.slice(0, FEW)));
const word = (r: Run) => (r.state === "missed" && r.times > 1 ? `Missed ${r.times} times` : cap(r.state));
const at = (r: Run) => (r.times > 1 ? "last " + dayIn(r.dueAt, net.now, p.tz) : day(r.dueAt, net.now, p.tz));
const fig = (r: Run) => (r.state === "running" || r.state === "waiting" ? took(net.now - (r.startedAt ?? r.dueAt)) : r.ms != null ? took(r.ms) : "");
</script>

<template>
  <div class="rl">
    <h4>Last runs</h4>
    <ul v-if="runs?.length">
      <li v-for="r in shown" :key="r.id" :class="r.state">
        <Icon :name="ICON[r.state]" :size="14" :class="{ spin: r.state === 'running' }" />
        <b>{{ word(r) }}</b>
        <span class="at">{{ at(r) }}<template v-if="r.by === 'owner'">, by you</template></span>
        <time>{{ fig(r) }}</time>
        <p v-if="r.detail">{{ r.detail }}</p>
      </li>
    </ul>
    <p v-else class="none">{{ runs ? "It did not run yet." : "Reading the runs…" }}</p>
    <button v-if="runs && runs.length > FEW" type="button" class="more" :aria-expanded="all" @click="$emit('all')">{{ all ? "Show fewer" : `Show all ${runs.length}` }}<Icon name="chevron-down" :size="14" /></button>
  </div>
</template>

<style scoped>
h4{margin:0 0 4px;color:var(--muted);font:600 12px/1.2 var(--body)}
ul{list-style:none;margin:0;padding:0;display:grid}
li{display:grid;grid-template-columns:14px auto minmax(0,1fr) auto;align-items:center;column-gap:8px;padding:5px 0;font:400 12.5px/1.35 var(--body)}
li .icon{color:var(--muted)}li b{font-weight:600}
li.failed .icon{color:var(--bad)}li.missed .icon{color:var(--warn)}li.running .icon,li.running b{color:var(--on)}
.at,time{color:var(--muted);font-variant-numeric:tabular-nums}
li p{grid-column:2 / -1;margin:1px 0 0;color:var(--muted);line-height:1.4}
.none{margin:0;color:var(--muted);font-size:12.5px;line-height:1.4}
.more{display:inline-flex;align-items:center;gap:4px;min-height:32px;padding:0;border:0;background:none;color:var(--muted);font:600 12.5px/1 var(--body);cursor:pointer}
.more:hover{color:var(--ink)}.more:focus-visible{outline:2px solid var(--on);outline-offset:2px;border-radius:6px}
.more .icon{transition:transform .28s cubic-bezier(.2,.8,.2,1)}.more[aria-expanded="true"] .icon{transform:rotate(180deg)}
.spin{animation:r 1.1s linear infinite}@keyframes r{to{transform:rotate(1turn)}}
@media (prefers-reduced-motion:reduce){.spin{animation:none}.more .icon{transition:none}}
</style>
