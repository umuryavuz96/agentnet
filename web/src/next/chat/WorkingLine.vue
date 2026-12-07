<script setup lang="ts">
// The activity line at the end of a chat (agentnet-mac Sources/Chat/Feed/WorkingLine.swift): the net mark in the
// gutter, what runs now (a hook, thinking, a tool) and for how long. Its slot is always there, so it comes and goes
// without moving a row: only opacity and transform change. What it says, if anything, is view.ts liveLine.
import { computed, ref, watch } from "vue";
import HookLine from "./HookLine.vue";
import { lineNames } from "./hooks";
import NetMark from "./NetMark.vue";
import RowShell from "./RowShell.vue";
import { duration } from "./toolText";
import { useNow } from "./useNow";
import type { LiveLine } from "./view";

const props = defineProps<{ line: LiveLine | null; /** a running tool run is on screen */ covered: boolean }>();
const show = computed(() => !!props.line);
// hidden, its mark and its light still made frames: they rest once the fade is over (.41 s) and go on the moment it shows
const rest = ref(!show.value);
let resting: ReturnType<typeof setTimeout> | undefined;
watch(show, (on) => { clearTimeout(resting); if (on) rest.value = false; else resting = setTimeout(() => (rest.value = true), 450); });
// while it fades out it keeps the words it had
const doing = ref<LiveLine>(props.line ?? { text: "", since: 0, mark: true });
watch(() => props.line, (l) => { if (l) doing.value = l; });
const since = computed(() => (show.value ? doing.value.since : 0));
const now = useNow(250, () => since.value > 0); // a new thing starts between two seconds: its count must not lag
const ms = computed(() => (since.value ? Math.max(0, now.value - since.value) : 0));
/** What the line says aloud: a hook by the same name its words show. */
const label = computed(() => (doing.value.hook?.names.length ? `Hook: ${lineNames(doing.value.hook.names)}` : doing.value.text));
const time = computed(() => {
  if (!since.value) return "";
  const s = Math.max(0, Math.floor((now.value - since.value) / 1000));
  return s < 60 ? `${s} s` : duration(s * 1000);
});
</script>

<template>
  <RowShell class="wk" :class="{ off: !show, rest, taken: !show && covered && doing.mark, under: !doing.mark }" role="status" :aria-label="show ? `Working: ${label}` : undefined" :aria-hidden="!show">
    <span class="gut"><NetMark /></span>
    <span :key="doing.text" class="txt">
      <HookLine v-if="doing.hook" :hook="doing.hook" :ms="ms" />
      <template v-else>
        <span class="words" :title="doing.text">{{ doing.text }}</span>
        <span v-if="time" class="time" aria-hidden="true">{{ time }}</span>
      </template>
    </span>
  </RowShell>
</template>

<style scoped>
/* a fixed slot; hiding waits a moment, so the gap between two things that run does not blink */
.wk{flex:none;display:grid;grid-template-columns:46px minmax(0,1fr);align-items:start;height:23px;transition:opacity .16s ease,transform .16s ease,visibility 0s}
.wk.off{opacity:0;transform:translateY(4px);visibility:hidden;transition:opacity .16s ease .25s,transform .16s ease .25s,visibility 0s .41s}
.wk.rest .words,.wk.rest :deep(.net *){animation-play-state:paused}
.gut{height:23px;margin-top:-2px;transition:opacity .16s ease}
/* under a running tool run the line is its second line: the run's net mark is the only one */
.wk.under .gut{opacity:0}
/* a run took over what the line said: it leaves at once, so the two never show together */
.wk.off.taken{transition:none}
.txt{display:flex;align-items:center;gap:10px;min-width:0;height:23px;animation:next .18s ease}
@keyframes next{from{opacity:0;transform:translateY(5px)}}
/* 14 medium with one light that passes over the words (canvas ".wk-txt") */
.words{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:var(--an-font-working);line-height:1.45;color:transparent;background:linear-gradient(90deg,var(--an-muted) 0 35%,var(--an-ink) 50%,var(--an-muted) 65% 100%) 0 0/300% 100%;-webkit-background-clip:text;background-clip:text;animation:shine 2.4s linear infinite}
.time{flex:none;font:var(--an-font-meta);color:var(--an-muted);font-variant-numeric:tabular-nums}
@keyframes shine{from{background-position:100% 0}to{background-position:0 0}}
@media (prefers-reduced-motion:reduce){.words{animation:none;background:none;color:var(--an-muted)}.txt{animation:none}.wk,.wk.off{transform:none}.gut{transition:none}}
</style>
