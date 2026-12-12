<script setup lang="ts">
// One schedule: name, when in words, next run, the pause switch. A last run that went wrong adds one line; a row opens to the
// prompt, its actions and its runs.
import { computed, onMounted, ref, useId } from "vue";
import Icon from "../../ui/Icon.vue";
import Switch from "../../next/ui/Switch.vue";
import RunList from "./RunList.vue";
import { net } from "../../net";
import { cap, dayIn, dur, took } from "./when";
import type { Job, Schedules } from "./useSchedules";
const p = defineProps<{ job: Job; s: Schedules }>();
const uid = useId(), el = ref<HTMLElement>();
const last = computed(() => p.job.lastRun);
const open = computed(() => p.s.open === p.job.id);
const next = computed(() => {
  if (last.value?.state === "running") return `running ${took(net.now - (last.value.startedAt ?? last.value.dueAt))}`;
  if (last.value?.state === "waiting") return "waiting";
  if (p.job.state === "paused") return "paused";
  return p.job.nextAt == null ? "" : p.job.nextAt - net.now < 1000 ? "due now" : `in ${dur(p.job.nextAt - net.now)}`;
});
const bad = computed(() => {
  if (p.job.pausedWhy && p.s.agent !== "gone") return { k: "missed", t: `Paused by agentnet. ${p.job.pausedWhy}` };
  const r = last.value; if (!r || (r.state !== "missed" && r.state !== "failed")) return null;
  return { k: r.state, t: `${r.times > 1 ? `Missed ${r.times} times` : `${cap(r.state)} ${dayIn(r.dueAt, net.now, p.job.tz)}`}. ${r.detail ?? ""}` };
});
// a new or changed row is lit once
onMounted(() => { if (p.s.lit !== p.job.id) return; p.s.lit = 0; el.value?.animate([{ backgroundColor: "color-mix(in srgb,var(--sel) 26%,transparent)" }, { backgroundColor: "transparent" }], { duration: 1600, easing: "ease-out" }); });
</script>

<template>
  <li ref="el" :data-job="job.id" :class="['sr', { off: job.state === 'paused' || s.agent !== 'ok' }]">
    <div class="top">
      <button type="button" class="h" :aria-expanded="open" :aria-controls="uid" @click="s.toggle(job.id)">
        <b>{{ job.name }}<Icon name="chevron-down" :size="14" class="cv" /></b>
        <span class="w">{{ job.text ? cap(job.text) : "Cron" }}<code v-if="!job.text">{{ job.cron }}</code></span>
        <span class="n" :class="{ run: last?.state === 'running' }">{{ next }}</span>
        <span v-if="bad && !open" :class="['bad', bad.k]"><Icon :name="bad.k === 'failed' ? 'circle-x' : 'circle-alert'" :size="14" /><span>{{ bad.t }}</span></span>
      </button>
      <Switch class="sw1" data-own-radius :model-value="job.state === 'on'" :disabled="s.agent === 'gone'" :label="`${job.name}: ${job.state === 'on' ? 'on' : 'paused'}`" @update:model-value="s.turn(job, $event)" />
    </div>
    <div :id="uid" class="fb" :class="{ 'is-open': open }" :inert="!open || undefined"><div>
      <p class="pr">{{ job.prompt }}</p>
      <div class="acts">
        <button type="button" class="btn sm" :disabled="!s.canRun(job)" @click="s.runNow(job)"><Icon name="play" :size="14" /> Run now</button>
        <button type="button" class="btn sm" @click="s.edit(job)"><Icon name="pen" :size="14" /> Edit</button>
        <button type="button" class="btn sm ghost del" :aria-expanded="s.ask === job.id" @click="s.askDelete(job.id)"><Icon name="trash" :size="14" /> Delete</button>
      </div>
      <RunList :runs="s.runs[job.id]" :all="s.all" :tz="job.tz" @all="s.all = !s.all" />
    </div></div>
  </li>
</template>

<style scoped>
.sr{border-radius:10px;box-shadow:inset 0 0 0 1px var(--line);background:color-mix(in srgb,var(--ink) 4%,transparent)}
.top{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:start}
.h{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:3px 10px;width:100%;padding:10px 8px 10px 12px;border:0;border-radius:10px;background:none;color:var(--ink);text-align:left;cursor:pointer;font:400 12.5px/1.35 var(--body)}
.h b{font:600 13.5px/1.35 var(--body);overflow-wrap:anywhere}
.cv{display:inline-block;margin-left:4px;vertical-align:-2px;color:var(--muted);transition:transform .28s cubic-bezier(.2,.8,.2,1)}
.h[aria-expanded="true"] .cv{transform:rotate(180deg)}
.h:hover .cv{color:var(--ink)}
.h:focus-visible{outline:2px solid var(--on);outline-offset:-2px}
.w{grid-column:1;color:var(--muted)}.w code{margin-left:6px;font:500 12px/1 var(--mono)}
.n{grid-area:1 / 2;font:600 12.5px/1.45 var(--body);font-variant-numeric:tabular-nums;white-space:nowrap}
.off .n{color:var(--muted);font-weight:500}.n.run{color:var(--on)}
.bad{grid-column:1 / -1;display:flex;gap:6px;margin-top:3px;color:var(--ink)}.bad .icon{flex:none;margin-top:1.5px}
.bad.failed .icon{color:var(--bad)}.bad.missed .icon{color:var(--warn)}
.sw1{margin:10px 12px 0}
.fb{display:grid;grid-template-rows:0fr;opacity:0;transition:grid-template-rows .3s cubic-bezier(.2,.8,.2,1),opacity .24s var(--ease)}
.fb.is-open{grid-template-rows:1fr;opacity:1}
.fb>div{overflow:hidden;display:grid;gap:12px;padding:0 12px;visibility:hidden;transition:padding .3s cubic-bezier(.2,.8,.2,1),visibility 0s .3s}
.fb.is-open>div{padding-bottom:12px;visibility:visible;transition-delay:0s}
.pr{margin:0;max-height:118px;overflow-y:auto;font:400 13px/1.5 var(--body);white-space:pre-wrap;overflow-wrap:anywhere}
.acts{display:flex;gap:6px}.sr .acts .btn{border-radius:5px}.acts .btn:focus-visible{outline:2px solid var(--on);outline-offset:-2px}
.del{margin-left:auto}.sr .acts .btn.del{background:none;color:var(--bad)}.sr .acts .btn.del:hover{background:color-mix(in srgb,var(--bad) 12%,transparent)}
@media (prefers-reduced-motion:reduce){.cv,.fb,.fb>div{transition:none}}
</style>
