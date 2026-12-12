<script setup lang="ts">
// Add or change one schedule. One field takes the time in words or as cron text; the box under it answers in the other form and
// with the next three runs. An example fills the field and selects the part you change. Save and Cancel sit in the panel's footer.
import { computed, nextTick, onMounted, ref, useId } from "vue";
import Icon from "../../ui/Icon.vue";
import { net } from "../../net";
import { cap, day, dur } from "./when";
import { errorsOf, type Form, type Schedules } from "./useSchedules";
const p = defineProps<{ s: Schedules; f: Form }>();
const uid = useId(), first = ref<HTMLInputElement>(), field = ref<HTMLInputElement>();
/** Cron text starts with a number or a star; words never do. */
const cron = computed(() => /^\s*[\d*]/.test(p.f.when));
const err = computed(() => { const e = errorsOf(p.f), l = p.f.left; return { name: l.name || p.f.name.trim() ? e.name : "", when: l.when ? e.when : "", prompt: l.prompt ? e.prompt : "" }; });
const PICK = [["Daily", "every day at 08:00", "08:00"], ["Weekdays", "weekdays at 08:00", "08:00"], ["Weekly", "every Monday at 08:00", "Monday"], ["Monthly", "every month on day 1 at 08:00", "1"], ["Every 2 hours", "every 2 hours", "2"]] as const;
function pick([, text, part]: (typeof PICK)[number]) {
  // keep a clock time that was already typed
  const t = /\b\d{1,2}:\d{2}\b/.exec(p.f.when)?.[0], v = t ? text.replace("08:00", t) : text;
  p.f.when = v; p.f.left.when = false;
  nextTick(() => { const i = field.value!, sel = part === "08:00" && t ? t : part, a = v.indexOf(sel); i.focus(); i.setSelectionRange(a, a + sel.length); });
}
onMounted(() => first.value?.focus({ preventScroll: true }));
</script>

<template>
  <form :id="`sf-${s.name}`" class="sf" :aria-label="f.id ? 'Edit schedule' : 'New schedule'" novalidate @submit.prevent="s.save()" @keydown.esc.stop="s.cancel()">
    <header><button type="button" class="back" aria-label="Back to the schedules" @click="s.cancel()"><Icon name="chevron-left" :size="18" /></button><h3>{{ f.id ? "Edit schedule" : "New schedule" }}</h3></header>
    <div class="f">
      <label :for="uid + '-name'">Name</label>
      <input :id="uid + '-name'" ref="first" v-model="f.name" type="text" autocomplete="off" placeholder="e.g. Morning link check" :aria-invalid="!!err.name" :aria-describedby="uid + '-name-e'" @blur="f.left.name = f.left.name || !!f.name" />
      <p v-if="err.name" :id="uid + '-name-e'" class="e" role="alert"><Icon name="circle-alert" :size="14" />{{ err.name }}</p>
    </div>
    <div class="f">
      <label :for="uid + '-when'">When</label>
      <input :id="uid + '-when'" ref="field" v-model="f.when" type="text" :class="{ cron }" autocomplete="off" spellcheck="false" placeholder="e.g. every day at 08:00" :aria-invalid="!!err.when" :aria-describedby="uid + '-when-p'" @blur="f.left.when = f.left.when || !!f.when" />
      <div class="pk" role="group" aria-label="Examples"><button v-for="x in PICK" :key="x[0]" type="button" class="btn sm" @click="pick(x)">{{ x[0] }}</button></div>
      <div :id="uid + '-when-p'" class="pv" aria-live="polite">
        <template v-if="f.answer && f.when.trim()">
          <p class="o"><span>{{ cron ? "In words" : "As cron text" }}</span><code v-if="!cron">{{ f.answer.cron }}</code><b v-else>{{ f.answer.text ? cap(f.answer.text) : "No short form" }}</b></p>
          <ol><li v-for="(t, i) in f.answer.next" :key="t"><span>{{ day(t, net.now, f.answer.tz) }}</span><time v-if="!i">in {{ dur(t - net.now) }}</time></li></ol>
          <p class="tz">Time zone {{ f.answer.tz }}</p>
        </template>
        <template v-else>
          <p v-if="err.when" class="e" role="alert"><Icon name="circle-alert" :size="14" />{{ err.when }}</p>
          <p v-else class="hint">The next three runs show here.</p>
          <p class="hint"><b>In words:</b> every day, weekdays, weekends, every Monday, every 15 minutes, every 2 hours, every month on day 1.</p>
          <p class="hint"><b>As cron text:</b> minute, hour, day, month, weekday, like <code>0 8 * * 1-5</code>.</p>
        </template>
      </div>
    </div>
    <div class="f">
      <label :for="uid + '-prompt'">Prompt</label>
      <textarea :id="uid + '-prompt'" v-model="f.prompt" rows="5" :placeholder="`What must ${s.name} do at each run?`" :aria-invalid="!!err.prompt" :aria-describedby="uid + '-prompt-h'" @blur="f.left.prompt = f.left.prompt || !!f.prompt" />
      <p v-if="err.prompt" :id="uid + '-prompt-h'" class="e" role="alert"><Icon name="circle-alert" :size="14" />{{ err.prompt }}</p>
      <p v-else :id="uid + '-prompt-h'" class="hint">{{ s.name }} gets this text at each run. A run waits up to 1 hour when the agent is busy.</p>
    </div>
  </form>
</template>

<style scoped>
.sf{display:grid;gap:16px}
header{display:flex;align-items:center;gap:4px;margin:-6px 0 -4px -8px}
h3{margin:0;font:600 15px/1.2 var(--body);color:var(--ink)}
.back{display:grid;place-items:center;width:32px;height:32px;border:0;border-radius:8px;background:none;color:var(--muted);cursor:pointer}
.back:hover{background:var(--track);color:var(--ink)}
.f{display:grid;gap:6px}
label{justify-self:start;color:var(--muted);font:600 12px/1.2 var(--body)}
input,textarea{width:100%;padding:10px 12px;border:1px solid var(--line);border-radius:10px;background:var(--track);color:var(--ink);font:400 14px/1.4 var(--body);resize:none}
input.cron{font:500 13.5px/1.45 var(--mono)}
::placeholder{color:var(--muted);opacity:1}
input[aria-invalid="true"],textarea[aria-invalid="true"]{border-color:var(--bad)}
input:focus-visible,textarea:focus-visible,.back:focus-visible,.pk .btn:focus-visible{outline:2px solid var(--on);outline-offset:1px}
.pk{display:flex;flex-wrap:wrap;gap:6px;margin-top:2px}
.pv{display:grid;align-content:start;gap:8px;min-height:146px;margin-top:4px;padding:12px;border-radius:10px;box-shadow:inset 0 0 0 1px var(--line);font:400 13px/1.4 var(--body)}
.pv p{margin:0}
.o{display:flex;align-items:baseline;justify-content:space-between;gap:12px;color:var(--muted)}.o code{color:var(--ink);font:500 13px/1.4 var(--mono)}.o b{color:var(--ink);font-weight:600}
ol{list-style:none;margin:0;padding:0;display:grid;gap:3px;color:var(--muted);font-variant-numeric:tabular-nums}
li{display:flex;justify-content:space-between;gap:12px}li:first-child{color:var(--ink);font-weight:600}
.tz,.hint{color:var(--muted);font-size:12.5px;line-height:1.4}.hint{margin:0}.hint b{font-weight:600;color:var(--ink)}.hint code{font:500 12px/1 var(--mono);color:var(--ink);white-space:nowrap}
.e{display:flex;gap:6px;margin:0;color:var(--bad);font:500 12.5px/1.4 var(--body)}.e .icon{flex:none;margin-top:1.5px}
</style>
