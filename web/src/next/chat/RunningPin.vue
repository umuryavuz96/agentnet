<script setup lang="ts">
// Background work on the shelf (agentnet-mac Sources/Chat/Shelf/RunningPin.swift): its name, kind, a live dot and
// the time; open, the command. A shell job also shows its output: folded, the latest line under the name; open, the
// end of the log. Once it ends the card says how (exit code, stopped, orphaned) and keeps the last lines.
import { computed } from "vue";
import Icon from "../../ui/Icon.vue";
import type { BgRow } from "../../net";
import JobLog from "./JobLog.vue";
import PinBody from "./PinBody.vue";
import { latestLine, logLines, shown, type ShellJob } from "./tail";
import { duration } from "./toolText";
import { useNow } from "./useNow";

const props = defineProps<{ row: BgRow; open: boolean; /** the shell job's output and state, once the feed sent it */ job?: ShellJob }>();
const emit = defineEmits<{ toggle: [] }>();
const shell = computed(() => props.row.kind === "shell");
const s = computed(() => shown(props.row, props.job));
const now = useNow(1000, () => s.value.ticking);
const time = computed(() => {
  if (s.value.ticking) return duration(Math.max(0, Math.floor((now.value - props.row.startedAt) / 1000)) * 1000);
  return s.value.ranMs == null ? "" : duration(s.value.ranMs);
});
const cmd = computed(() => props.row.cmd ?? props.job?.cmd ?? props.row.label);
const lines = computed(() => (props.job ? logLines(props.job) : []));
const last = computed(() => latestLine(props.job));
const none = computed(() => (s.value.state === "running" || s.value.state === "orphaned" ? "No output yet" : "No output"));
</script>

<template>
  <div class="run" :class="s.tone" :data-state="s.state">
    <button type="button" class="head" :aria-expanded="open" :aria-label="`${row.label}, ${row.kind}, ${s.word || s.state}`" @click="emit('toggle')">
      <Icon :name="row.kind === 'subagent' ? 'bot' : 'square-terminal'" :size="15" class="ic" />
      <span class="name" :title="row.label">{{ row.label }}</span>
      <span class="meta">{{ row.kind }}</span>
      <i v-if="s.tone === 'run' || s.tone === 'warn'" class="dot" />
      <span v-if="s.word" class="meta word">{{ s.word }}</span>
      <span class="space" />
      <span v-if="time" class="meta time" aria-hidden="true">{{ time }}</span>
      <Icon name="chevron-down" :size="14" class="cv" />
    </button>
    <PinBody :open="open">
      <!-- one line of a fixed height, there from the start: output arriving moves nothing -->
      <template v-if="shell" #folded><div class="last" :title="last">{{ last || none }}</div></template>
      <pre class="cmd">{{ cmd }}</pre>
      <JobLog v-if="shell" :lines="lines" :empty="none" />
    </PinBody>
  </div>
</template>

<style scoped>
.run{--tone:var(--an-sel);min-width:0}
.run.ok{--tone:var(--an-on)}
.run.bad{--tone:var(--an-bad)}
.run.warn{--tone:var(--an-pend)}
.run.off{--tone:var(--an-muted)}
.head{display:flex;align-items:center;gap:8px;width:100%;min-height:32px;padding:0;border:0;background:none;color:var(--an-muted);font:var(--an-font-small);text-align:left;cursor:pointer}
.ic{flex:none;color:var(--tone)}
.name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--an-ink)}
.meta{flex:none;font:var(--an-font-meta);font-variant-numeric:tabular-nums}
.word{color:var(--tone)}
.dot{flex:none;width:6px;height:6px;margin:0 3px;border-radius:50%;background:var(--tone);box-shadow:0 0 0 3px color-mix(in srgb,var(--tone) 25%,transparent)}
.space{flex:1}
.cv{flex:none;transform:rotate(180deg);transition:transform var(--an-dur-pin) var(--an-ease-pin)}
.head[aria-expanded="true"] .cv{transform:none}
/* under the name, past the icon */
.last{height:18px;overflow:hidden;padding-left:23px;font:var(--an-font-meta);line-height:18px;color:var(--an-muted);text-overflow:ellipsis;white-space:pre}
.cmd{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:6;margin:6px 0 4px;overflow:hidden;font:var(--an-font-code);color:var(--an-muted);white-space:pre-wrap;overflow-wrap:anywhere}
</style>
