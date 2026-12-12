<script setup lang="ts">
// The Schedules tab: what the owner set, what the agent set itself, what the computer's crontab runs. The form takes the
// place of the list inside the tab, with the tab's own slide.
import { computed, nextTick, ref, watch } from "vue";
import Icon from "../../ui/Icon.vue";
import Loading from "../../next/ui/Loading.vue";
import ScheduleForm from "./ScheduleForm.vue";
import ScheduleRow from "./ScheduleRow.vue";
import { net } from "../../net";
import { plainOf } from "../../../../src/net/scheduleTime";
import { cap, dayIn, dur } from "./when";
import type { Other, Schedules } from "./useSchedules";
const p = defineProps<{ s: Schedules }>();
const list = ref<HTMLElement>(), NOTE = {
  stopped: (n: string) => `${n} is stopped. Runs are missed until you start it.`,
  lost: (n: string) => `${n} does not run now. A run waits for it for 1 hour, then it is missed.`,
  gone: (n: string) => `${n} is gone. Its schedules are paused. Start an agent with this name, then switch them on.`,
};
// focus goes back to the row you came from, else to Add schedule: after the form closes and after the delete question
let from = 0;
watch(() => p.s.form, (f, was) => { from = f?.id || p.s.lit || was?.id || 0; });
watch(() => p.s.ask, (id, was) => { if (!id && !p.s.form) nextTick(() => focusRow(was)); });
function focusRow(id: number) { (list.value?.querySelector<HTMLElement>(`[data-job="${id}"] .h`) ?? list.value?.querySelector<HTMLElement>(".hh .btn, .em .btn"))?.focus({ preventScroll: true }); }
const jobs = computed(() => [...p.s.jobs].sort((a, b) => (a.nextAt ?? Infinity) - (b.nextAt ?? Infinity) || a.id - b.id));
const own = computed(() => p.s.others.filter((x) => x.kind !== "cron-job")), tabs = computed(() => p.s.others.filter((x) => x.kind === "cron-job"));
const live = (x: Other) => !!x.running || x.kind === "monitor";
const at = (x: Other) => (live(x) ? `running${x.startedAt ? ` ${dur(net.now - x.startedAt)}` : ""}` : !x.nextRunAt ? "no next run" : x.nextRunAt - net.now < 1000 ? "due now" : `in ${dur(x.nextRunAt - net.now)}`);
const how = (x: Other) => (x.kind === "monitor" ? "Monitor" : x.cron ? cap(plainOf(x.cron) ?? x.cron) : "");
</script>

<template>
  <div class="vw"><Transition :name="s.back ? 'bk' : 'fw'" @after-enter="!s.form && focusRow(from)">
    <ScheduleForm v-if="s.form" :s="s" :f="s.form" />
    <div v-else ref="list" class="st">
      <p v-if="s.agent !== 'ok'" class="nt"><Icon name="circle-alert" :size="16" /><span>{{ NOTE[s.agent](s.name) }}</span></p>
      <section aria-label="Set by you" :aria-busy="s.load === 'slow' || undefined">
        <template v-if="s.load === 'first' || s.load === 'slow'"><template v-if="s.load === 'slow'"><h3>Set by you</h3><Loading :rows="6" /></template></template>
        <div v-else-if="s.load === 'error'" class="em" role="alert"><b>The schedules did not load</b><p>The service did not answer. Runs go on as planned.</p><button type="button" class="btn sm" @click="s.retry()"><Icon name="refresh-cw" :size="14" /> Try again</button></div>
        <div v-else-if="!jobs.length" class="em"><b>No schedules yet</b><p>{{ s.name }} can do a job by itself: each morning, on weekdays, or every 2 hours.</p><button v-if="s.agent !== 'gone'" type="button" class="btn sm pri" @click="s.edit(null)"><Icon name="plus" :size="15" /> Add schedule</button></div>
        <template v-else>
          <div class="hh"><h3>Set by you <span>{{ jobs.length }}</span></h3><button v-if="s.agent !== 'gone'" type="button" class="btn sm" @click="s.edit(null)"><Icon name="plus" :size="15" /> Add schedule</button></div>
          <TransitionGroup tag="ul" name="rw"><ScheduleRow v-for="j in jobs" :key="j.id" :job="j" :s="s" /></TransitionGroup>
        </template>
      </section>
      <section v-if="own.length" :aria-label="`Set by ${s.name}`">
        <h3>Set by {{ s.name }} <span>{{ own.length }}</span></h3>
        <p class="why">Only the agent can change these. Send it a message to do so.</p>
        <ul class="ro"><li v-for="x in own" :key="x.id"><b>{{ x.label }}</b><span class="w">{{ how(x) }}</span><span :class="['n', { run: live(x) }]">{{ at(x) }}</span></li></ul>
      </section>
      <section v-if="tabs.length" aria-label="Crontab of this computer">
        <h3>Crontab of this computer <span>{{ tabs.length }}</span></h3>
        <ul class="ro"><li v-for="x in tabs" :key="x.id" :class="{ b: x.canRun }"><b>{{ x.label }}</b><span class="w">{{ how(x) }}<template v-if="x.lastRun && !x.lastRun.ok && !x.running">. Failed {{ dayIn(x.lastRun.at, net.now) }}</template></span><span :class="['n', { run: live(x) }]">{{ at(x) }}</span><button v-if="x.canRun" type="button" class="btn sm" :disabled="x.running || !!s.busy" :aria-label="`Run ${x.label} now`" @click="s.runCron(x)">{{ x.running ? "Running" : "Run now" }}</button></li></ul>
      </section>
    </div>
  </Transition></div>
</template>

<style scoped>
/* the list and the form share one cell and cross-fade, so the body is never empty between them */
.vw{display:grid;min-width:0}.vw>*{grid-area:1 / 1;align-self:start;min-width:0}
.st{display:grid;gap:22px}
h3{margin:0;color:var(--muted);font:600 13px/1.2 var(--body)}h3 span{margin-left:2px;color:var(--ink);opacity:.8;font-variant-numeric:tabular-nums}
.hh{display:flex;align-items:center;justify-content:space-between;gap:12px;margin:-4px 0 8px}
ul{list-style:none;margin:0;padding:0;display:grid;gap:6px}
.why{margin:4px 0 0;color:var(--muted);font:400 12.5px/1.4 var(--body)}
.ro{gap:0;margin-top:4px}
.ro li{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:2px 10px;align-items:baseline;padding:9px 0;font:400 12.5px/1.35 var(--body)}
.ro li+li{border-top:1px solid var(--line)}
.ro li.b{grid-template-columns:minmax(0,1fr) auto auto;align-items:center}.ro li.b .btn{grid-area:1 / 3 / 3}.ro li.b .n{grid-row:1 / 3}
.ro b{font:600 13px/1.35 var(--body);overflow-wrap:anywhere}
.w{grid-column:1;color:var(--muted)}
.n{grid-area:1 / 2;font:600 12.5px/1.35 var(--body);font-variant-numeric:tabular-nums;white-space:nowrap}.n.run{color:var(--on)}
.em{display:grid;justify-items:start;gap:4px;padding:4px 0}
.em b{font:600 15px/1.3 var(--body)}.em p{margin:0 0 10px;max-width:46ch;color:var(--muted);font:400 13px/1.45 var(--body)}
.nt{display:flex;gap:8px;margin:0;padding:10px 12px;border-radius:10px;background:var(--warn-bg);font:500 13px/1.4 var(--body)}.nt .icon{flex:none;margin-top:1px;color:var(--warn)}
.st :deep(.an-load){padding:14px 0}
.fw-enter-active,.bk-enter-active{transition:opacity .16s var(--ease),transform .16s cubic-bezier(.2,.8,.2,1)}.fw-leave-active,.bk-leave-active{pointer-events:none;transition:opacity .09s var(--ease),transform .09s var(--ease)}
.fw-enter-from,.bk-leave-to{opacity:0;transform:translateX(10px)}.fw-leave-to,.bk-enter-from{opacity:0;transform:translateX(-10px)}
.rw-leave-active{transition:opacity .2s var(--ease),transform .2s var(--ease)}.rw-leave-to{opacity:0;transform:scale(.97)}
.rw-move{transition:transform .28s cubic-bezier(.2,.8,.2,1)}
.btn:focus-visible{outline:2px solid var(--on);outline-offset:1px}
@media (prefers-reduced-motion:reduce){.fw-enter-from,.bk-leave-to,.fw-leave-to,.bk-enter-from,.rw-leave-to{transform:none}.rw-move{transition:none}}
</style>
