<script setup lang="ts">
// The pins over the composer (agentnet-mac Sources/Chat/Shelf/ShelfView.swift): permission prompts, open asks, sign-ins it needs, running work and the plan,
// stacked sheets that run down behind the box. Each pin opens and folds on its own; a new one slides up from behind it.
import { computed, nextTick, ref, shallowRef, watch } from "vue";
import Icon from "../../ui/Icon.vue";
import { net } from "../../net";
import { waitsToStart } from "../../director";
import { openTerminal } from "../agents/actions";
import NeedSignIn from "../../components/NeedSignIn.vue";
import AskPin from "./AskPin.vue";
import PermitPin from "./PermitPin.vue";
import PinSheet from "./PinSheet.vue";
import ProgressPin from "./ProgressPin.vue";
import QueuePin from "./QueuePin.vue";
import RunningPin from "./RunningPin.vue";
import { depth, foldPins, jobPin, moreLine, shelfPins } from "./shelf";
import { reduced, timing } from "./motion";
import type { ChatData } from "./useChat";
import { can, runsNow } from "../agents/agent";

const props = defineProps<{ chat: ChatData }>();
const c = props.chat;
// a runtime with no permission dialog has no permit pins to show
const permits = computed(() => (can(c.agent.value, "permissions") ? c.permits.value : []));
const pins = computed(() => {
  if (!c.loaded.value) return []; // the shelf draws with the message list (useChat: the first draw)
  const checks = Object.values(net.checks);
  const asks = checks.filter((k) => k.agent === c.name && k.state === "pending").length + permits.value.length;
  const shells = { jobs: c.jobs.value, ownerAt: c.loaded.value ? c.ownerAt.value : undefined };
  // a gone agent has no asks to answer and no plan in work; what became of its shell jobs is still worth
  // saying, and so is the sign-in that a refused start waits for
  if (c.gone.value) return shelfPins(c.name, [], [], null, shells, [], waitsToStart(c.agent.value) ? c.agent.value!.needs : []);
  return shelfPins(c.name, checks, c.agent.value?.bg ?? [], jobPin(c.job.value, asks, c.working.value || !!c.agent.value?.waitingOn, c.ownerAt.value), shells, permits.value, c.agent.value?.needs ?? []);
});
const open = shallowRef(new Set<string>()), all = ref(false);
const split = computed(() => foldPins(pins.value, all.value));
const queued = computed(() => c.loaded.value && c.queue.value.length > 0);
const count = computed(() => split.value.shown.length + (split.value.more.length ? 1 : 0) + (queued.value ? 1 : 0));
function toggle(key: string) { const s = new Set(open.value); if (!s.delete(key)) s.add(key); open.value = s; }
// A pin comes out from behind the sheet in front (or the message box) and goes back under it (ShelfView.swift:78-85):
// its bottom margin takes it from no height of its own to its place, so the chat above travels with it.
// A pin that comes with the chat's first load is not new: it stands in its place at once. Vue queues this watcher's job
// before the patch queues the enter hooks of the same flush, so the shelf settles only when that flush has ended.
const ready = () => c.loaded.value && !!c.agent.value;
let settled = ready();
watch(ready, (r) => { if (r) void nextTick(() => { settled = true; }); }, { flush: "post" });
function travel(el: Element, done: () => void, arriving: boolean) {
  const e = el as HTMLElement;
  const was = getComputedStyle(e), here = { marginBottom: was.marginBottom, opacity: was.opacity };
  for (const a of e.getAnimations()) a.cancel(); // turned back in mid-flight: go on from where it is
  if (reduced() || (arriving && !settled)) return done();
  const under = { marginBottom: `${-e.offsetHeight}px`, opacity: "0" }, rest = getComputedStyle(e).marginBottom;
  const frames = arriving ? [under, { marginBottom: rest, opacity: "1" }] : [here, under];
  e.animate(frames, { ...timing(e, "pin"), fill: arriving ? "none" : "forwards" }).finished.then(done, () => {});
}
defineExpose({ openPlan() { if (!open.value.has("job") && pins.value.some((p) => p.key === "job")) toggle("job"); } });
</script>

<template>
  <div class="roll" :class="{ empty: !pins.length && !queued }">
  <div class="shelf">
    <TransitionGroup name="pin" :css="false" @enter="(el: Element, done: () => void) => travel(el, done, true)" @leave="(el: Element, done: () => void) => travel(el, done, false)">
      <PinSheet v-for="(p, i) in split.shown" :key="p.key" :depth="depth(i, count, open.has(p.key))" :tint="p.kind === 'ask' || p.kind === 'permit'" :last="i === count - 1" :data-pin="p.key">
        <PermitPin v-if="p.kind === 'permit'" :permit="p.permit" :answer="(option: string, values?: Record<string, unknown>) => c.permit(p.permit.id, option, values)" :open-terminal="can(c.agent.value, 'screen') ? () => void openTerminal(c.name) : null" />
        <AskPin v-else-if="p.kind === 'ask'" :ask="p.ask" :open="open.has(p.key)" @toggle="toggle(p.key)" />
        <NeedSignIn v-else-if="p.kind === 'need'" class="need" :agent="c.name" :live="c.agent.value?.life === 'live'" :runs="runsNow(c.agent.value)" :need="p.need" />
        <RunningPin v-else-if="p.kind === 'run'" :row="p.row" :job="p.job" :open="open.has(p.key)" @toggle="toggle(p.key)" />
        <ProgressPin v-else :job="p.job" :open="open.has(p.key)" :last="i === count - 1" @toggle="toggle(p.key)" />
      </PinSheet>
      <PinSheet v-if="split.more.length" key="more" :depth="depth(split.shown.length, count, false)" :last="!queued">
        <button type="button" class="more" :title="moreLine(split.more)" @click="all = true">
          <Icon name="layers" :size="13" /><span>{{ moreLine(split.more) }}</span><Icon name="chevron-down" :size="14" class="cv" />
        </button>
      </PinSheet>
      <PinSheet v-if="queued" key="queue" :depth="depth(count - 1, count, false)" last data-pin="queue">
        <QueuePin :items="c.queue.value" :busy="c.queueBusy.value" :error="c.queueError.value" @now="c.sendNow" @cancel="c.cancel" />
      </PinSheet>
    </TransitionGroup>
  </div>
  </div>
</template>

<style scoped>
/* a short window with many asks scrolls the shelf, so the message box stays on screen; the paddings and the margins
   that take them back leave room for shadows and the spring above, and the 20 that run down behind the box */
.roll{flex:0 1 auto;min-height:0;overflow:hidden auto;overscroll-behavior:contain;scrollbar-width:thin;margin:-12px 0 -20px;padding-top:12px}
.roll.empty{pointer-events:none}
/* inset 16 from the composer's sides; clipped top and bottom, so what runs on below a sheet adds no scroll.
   The pins' spring is ShelfView.swift:41 .spring(duration: 0.45, bounce: 0.25), sampled over the 0.65 s it settles in */
.shelf{--an-dur-pin:.65s;--an-ease-pin:cubic-bezier(.3,1.15,.5,1);position:relative;display:flex;flex-direction:column;min-width:0;margin:-12px 16px 0;padding:12px 0 20px;overflow-y:clip}
@supports (animation-timing-function:linear(0, 1)){.shelf{--an-ease-pin:linear(0,.035,.12,.234,.357,.48,.594,.695,.781,.851,.907,.949,.98,1.002,1.016,1.024,1.028,1.028,1.027,1.024,1.021,1.017,1.014,1.011,1.008,1.006,1.004,1.002,1.001,1,1,.999,1)}}
.more{display:flex;align-items:center;gap:8px;width:100%;min-height:32px;padding:0;border:0;background:none;color:var(--an-muted);font:var(--an-font-small);text-align:left;cursor:pointer}
.more span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cv{transform:rotate(180deg)}
/* a sign-in it needs; its field and button take the shelf's own control corner */
.need{--nb-r:var(--an-radius-small);--ink:var(--an-ink);--bg:var(--an-bg);padding:6px 0 4px}
/* with Reduce Motion the sheets take their places at once */
@media (prefers-reduced-motion:reduce){.shelf{--an-dur-pin:.01ms}}
</style>
