<script setup lang="ts">
// The plan's progress (agentnet-mac Sources/Chat/Shelf/ProgressPin.swift): a ring with the step's number, the step in
// work, "N of M" and the time, over a soft fill that reaches as far as the plan has; open, every step.
import { displayStep } from "../../plan";
import { computed } from "vue";
import Icon from "../../ui/Icon.vue";
import PinBody from "./PinBody.vue";
import { duration } from "./toolText";
import type { JobPin } from "./shelf";
import { useNow } from "./useNow";

const props = defineProps<{ job: JobPin; open: boolean; /** the sheet on the composer */ last: boolean }>();
const emit = defineEmits<{ toggle: [] }>();
const now = useNow(1000, () => props.job.endedAt == null && props.job.state !== "done");
const time = computed(() => {
  const j = props.job;
  if (j.state === "waiting") return "waiting";
  return j.openedAt ? duration(Math.max(0, Math.floor(((j.endedAt ?? now.value) - j.openedAt) / 1000)) * 1000) : "";
});
const done = computed(() => props.job.steps.filter((s) => s.status === "done").length / props.job.total);
const current = computed(() => props.job.state === "stopped" || props.job.steps.some((s) => s.status === "active"));
// a closed step says how long it took; the step in work counts up while the job is open (ProgressPin.swift:92-100)
function took(s: JobPin["steps"][number]): string {
  if (!s.activatedAt) return "";
  if (s.closedAt) return duration(Math.max(0, s.closedAt - s.activatedAt));
  return s.status === "active" && props.job.endedAt == null ? duration(Math.max(0, Math.floor((now.value - s.activatedAt) / 1000)) * 1000) : "";
}
const count = computed(() => `${props.job.number} of ${props.job.total}`);
const stopped = computed(() => props.job.state === "stopped");
</script>

<template>
  <div class="job" :class="[job.state, { open, last, tall: last && !open }]">
    <span class="fill" aria-hidden="true" :style="{ transform: `scaleX(${job.fill})` }" />
    <!-- a ring of light blooms from the step ring across the fill while the step runs (PinRipple.swift) -->
    <span v-if="job.state === 'working'" class="wave" aria-hidden="true" :style="{ width: `${job.fill * 100}%` }" />
    <button type="button" class="head" :aria-expanded="open" :aria-label="`Plan: ${job.title}, ${job.number} of ${job.total}`" @click="emit('toggle')">
      <span class="ring" aria-hidden="true">
        <svg class="dial" viewBox="0 0 24 24" width="24" height="24">
          <circle class="track" cx="12" cy="12" r="8.7" />
          <!-- a full ring draws without a dash: a "1 1" dash leaves a seam where the path starts and ends -->
          <circle v-if="done" class="arc" cx="12" cy="12" r="8.7" pathLength="1" :stroke-dasharray="done >= 1 ? undefined : `${done} 1`" />
          <circle v-if="current && job.state !== 'done'" class="slice" :class="{ pulse: job.state === 'working' }" cx="12" cy="12" r="8.7" pathLength="1" :stroke-dasharray="`${1 / job.total} 1`" :stroke-dashoffset="-done" />
        </svg>
        <Icon v-if="job.state === 'done'" name="check" :size="11" class="mid ok" />
        <Icon v-else-if="stopped" name="x" :size="11" class="mid no" />
        <b v-else class="mid">{{ job.number }}</b>
      </span>
      <span class="title"><Transition name="slide"><span :key="job.title" :title="job.title">{{ job.title }}</span></Transition></span>
      <span class="meta count"><Transition name="slide"><span :key="count">{{ count }}</span></Transition></span>
      <span class="meta" aria-hidden="true">{{ time }}</span>
      <Icon name="chevron-down" :size="14" class="cv" />
    </button>
    <PinBody :open="open">
    <ol class="steps">
      <li v-for="s in job.steps" :key="s.n" :class="[s.status, { stop: stopped && s.unfinished && s.activatedAt != null }]">
        <span class="si" role="img" :aria-label="s.status">
          <Icon v-if="s.status === 'done'" name="check" :size="14" class="ok" />
          <Icon v-else-if="(stopped && s.unfinished && s.activatedAt != null) || s.status === 'dropped'" name="x" :size="14" class="no" />
          <i v-else-if="s.status === 'active'" class="now" />
          <i v-else class="todo" />
        </span>
        <span class="n">{{ s.n }}</span>
        <span class="t">{{ displayStep(s) }}</span>
        <span class="meta">{{ took(s) }}</span>
      </li>
    </ol>
    </PinBody>
  </div>
</template>

<style scoped>
/* the pin fills its sheet to the end (PinSheet's 24 under the content), so the fill and the edge run on behind the sheet
   in front: another pin may lie there, or the message box, where the sheet is 2 longer */
.job{position:relative;margin:-6px -14px -24px;padding:6px 14px 24px;overflow:hidden;border-radius:18px 18px 0 0}
.job.last{margin-bottom:-26px;padding-bottom:26px}
/* the pin's own edge, over the fill: one line round the whole card, folded and open */
.job::after{content:"";position:absolute;inset:0;border-radius:inherit;box-shadow:inset 0 .75px 0 var(--an-ink-12),inset 1.5px 0 0 var(--an-ink-12),inset -1.5px 0 0 var(--an-ink-12);pointer-events:none}
/* The fill runs the whole height of the card, so it is there as the card opens and nothing has to grow after it:
   full behind the header (44, or 70 beside the box, ProgressPin.swift:30-33), then thinning out behind the steps. */
.fill{--down:44px;position:absolute;inset:0;background:linear-gradient(90deg,color-mix(in srgb,var(--an-on) 14%,transparent),color-mix(in srgb,var(--an-sel) 20%,transparent));transform-origin:left;transition:transform .6s var(--an-ease-spring)}
.fill,.wave{pointer-events:none;--across:linear-gradient(90deg,var(--an-shade) 35%,color-mix(in srgb,var(--an-shade) 82%,transparent) 55%,color-mix(in srgb,var(--an-shade) 55%,transparent) 72%,color-mix(in srgb,var(--an-shade) 28%,transparent) 86%,color-mix(in srgb,var(--an-shade) 10%,transparent) 95%,transparent);mask-image:var(--across)}
.fill{mask-image:var(--across),linear-gradient(var(--an-shade) var(--down),color-mix(in srgb,var(--an-shade) 55%,transparent) calc(var(--down) + 40px),color-mix(in srgb,var(--an-shade) 26%,transparent) calc(var(--down) + 150px),color-mix(in srgb,var(--an-shade) 12%,transparent));-webkit-mask-composite:source-in;mask-composite:intersect}
.wave{height:44px}
.tall .fill{--down:70px}
.tall .wave{height:70px}
.wave{position:absolute;left:0;top:0;overflow:hidden;container-type:inline-size;transition:width .6s var(--an-ease-spring),height var(--an-dur-pin) var(--an-ease-pin)}
/* twice the fill's width, centred on the step ring: it grows from nothing and thins out, every 3.4 s */
.wave::before{content:"";position:absolute;left:26px;top:22px;width:200cqw;height:200cqw;margin:-100cqw 0 0 -100cqw;background:radial-gradient(circle farthest-corner,color-mix(in srgb,var(--an-sheen) 2%,transparent) 0,color-mix(in srgb,var(--an-sheen) 8%,transparent) 30%,color-mix(in srgb,var(--an-sheen) 14%,transparent) 48%,color-mix(in srgb,var(--an-sheen) 6%,transparent) 60%,color-mix(in srgb,var(--an-sheen) 2%,transparent) 68%,transparent 76%);opacity:0;transform:scale(.001);animation:ripple-grow 3.4s cubic-bezier(.3,.45,.45,1) infinite,ripple-fade 3.4s linear infinite}
@keyframes ripple-grow{to{transform:scale(2.5)}}
@keyframes ripple-fade{8%,62%{opacity:1}82%{opacity:.45}to{opacity:0}}
.stopped .fill{background:linear-gradient(90deg,color-mix(in srgb,var(--an-on) 14%,transparent),color-mix(in srgb,var(--an-bad) 20%,transparent))}
.done .fill{--across:linear-gradient(var(--an-shade),var(--an-shade));background:color-mix(in srgb,var(--an-on) 14%,transparent)}
.head{position:relative;display:flex;align-items:center;gap:8px;width:100%;min-height:32px;padding:0;border:0;background:none;color:var(--an-muted);font:var(--an-font-small);text-align:left;cursor:pointer;transition:min-height var(--an-dur-pin) var(--an-ease-pin)}
.tall .head{min-height:44px}
.ring{position:relative;display:grid;place-items:center;flex:none;width:24px;height:24px}
/* only the dial: the check or x inside is an svg too, and this rule pinned it to the corner, turned on its side */
.ring .dial{position:absolute;inset:0;transform:rotate(-90deg)}
.ring circle{fill:none;stroke-width:2.6}
.track{stroke:var(--an-ink-14)}
.arc{stroke:var(--an-on)}
.slice{stroke:var(--an-sel)}
.stopped .slice{stroke:var(--an-bad)}
.pulse{animation:pulse 1.4s ease-in-out infinite}
@keyframes pulse{50%{opacity:.4}}
.mid{position:relative;font:var(--an-font-badge);color:var(--an-ink)}
.ok{color:var(--an-on)}
.no{color:var(--an-bad)}
/* the title shows whole and wraps; the leaving one is out of flow, so the new one alone sets the pin's height. It stays
   centred on that box and is at least as high, so its slide takes it fully out. The title slides by keyframes, which
   start in the frame of the swap (a class transition waits two frames) */
.title{position:relative;display:grid;grid-template-columns:minmax(0,1fr);flex:1;min-width:0;overflow:hidden;color:var(--an-ink);font:var(--an-font-card-title);line-height:18px}
.title span{grid-area:1/1;overflow-wrap:anywhere}
.title .slide-enter-active{transition:none;animation:title-in var(--an-dur-spring) var(--an-ease-row)}
.title .slide-leave-active{transition:none;animation:title-out var(--an-dur-spring) var(--an-ease-row) forwards;position:absolute;inset:0;display:grid;align-content:center;height:fit-content;min-height:100%;margin-block:auto}
.stopped .title{color:var(--an-bad)}
.meta{flex:none;font:var(--an-font-meta);color:var(--an-muted);font-variant-numeric:tabular-nums}
/* old and new count share one cell, so one slides out as the other slides in (SlidingText) */
.count{display:grid;overflow:hidden}
.count span{grid-area:1/1;text-align:right}
.cv{flex:none;transform:rotate(180deg);transition:transform var(--an-dur-pin) var(--an-ease-pin)}
.job.open .cv{transform:none}
.steps{position:relative;max-height:240px;margin:6px 0 2px;padding:0;overflow-y:auto;overscroll-behavior:contain;list-style:none}
.steps li{display:flex;align-items:flex-start;gap:12px;padding:6px 2px;font:var(--an-font-small);color:var(--an-muted)}
.si{display:grid;place-items:center;flex:none;width:16px;height:18px}
.now{display:grid;place-items:center;width:14px;height:14px;border-radius:50%;box-shadow:inset 0 0 0 1.5px var(--an-sel)}
.now::after{content:"";width:6px;height:6px;border-radius:50%;background:var(--an-sel)}
.todo{width:14px;height:14px;border-radius:50%;box-shadow:inset 0 0 0 1.5px color-mix(in srgb,var(--an-ink) 26%,transparent)}
.n{flex:none;width:14px;font:var(--an-font-meta);line-height:18px;text-align:right}
.t{flex:1;min-width:0;overflow-wrap:anywhere}
li.active .t{color:var(--an-ink);font-weight:600}
li.dropped .t{text-decoration:line-through}
.slide-enter-active,.slide-leave-active{transition:transform var(--an-dur-spring) var(--an-ease-row)}
.slide-enter-from{transform:translateY(100%)}
.slide-leave-to{transform:translateY(-100%)}
@keyframes title-in{from{transform:translateY(100%)}to{transform:none}}
@keyframes title-out{from{transform:none}to{transform:translateY(-100%)}}
@media (prefers-reduced-motion:reduce){.pulse{animation:none}.wave{display:none}.head,.fill,.slide-enter-active,.slide-leave-active{transition:none}.title .slide-enter-active,.title .slide-leave-active{animation:none}}
</style>
