<script setup lang="ts">
// A chat's work in its header: the key or title, the open questions, the per cent, and the status dot read live from the
// works store (one status for every surface). A narrow header keeps the key and the numbers and drops the words. A click
// opens the work in Sidekick, or dismisses Sidekick when that work is the one shown. A work an agent opened while Sidekick
// showed something else carries a "new" dot until it is opened (owner Q1). Two works, two chips.
import { computed } from "vue";
import { chipText, statusWord, type HeaderChip } from "../../works/view";
import { workHead, works } from "../../works/store";
import { shownWork, toggleWork } from "../../works/panel";

const props = defineProps<{ work: HeaderChip }>();
const t = computed(() => chipText(props.work.chip));
const head = computed(() => workHead(props.work.id));
const st = computed(() => (head.value ? statusWord(head.value) : null));
const fresh = computed(() => works.fresh.includes(props.work.id));
</script>

<template>
  <button type="button" class="wc an-glass" :data-work-chip="work.id" :data-status="head?.status" :title="`${work.title}${st ? ' · ' + st.label : ''}${t.sub ? ' · ' + t.sub : ''}${fresh ? ' · new' : ''}. Sidekick`" :aria-pressed="shownWork === work.id" @click="toggleWork(work.id)">
    <i v-if="st" class="wc-d" :data-tone="st.tone" aria-hidden="true" />
    <span class="wc-k">{{ t.label }}</span>
    <span v-if="work.chip.questions" class="wc-n num">{{ work.chip.questions }}<span class="wc-w"> open</span></span>
    <span v-if="work.chip.percent !== null" class="wc-n num">{{ Math.round(work.chip.percent) }}%</span>
    <i v-if="fresh" class="wc-new" aria-label="new" />
  </button>
</template>

<style scoped>
.wc{position:relative;flex:0 1 auto;display:inline-flex;align-items:center;gap:6px;min-width:0;max-width:220px;height:32px;padding:0 12px 0 10px;border:0;border-radius:999px;color:var(--an-ink);font:var(--an-font-chip);cursor:pointer;transition:background-color .15s ease-out}
.wc[aria-pressed="true"]{background:var(--an-ink-12)}
.wc:focus-visible{outline:2px solid var(--an-on);outline-offset:1px}
.wc-d{flex:none;width:7px;height:7px;border-radius:50%;background:var(--an-muted);transition:background-color .2s ease-out}
.wc-d[data-tone="amber"]{background:var(--an-pend)}
.wc-d[data-tone="blue"]{background:var(--an-on)}
.wc-d[data-tone="green"]{background:var(--an-ok,#2f9e5b)}
.wc-d[data-tone="red"]{background:var(--an-bad,#d6453d)}
.wc-d[data-tone="grey"]{background:var(--an-ink-18)}
.wc-k{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600}
.wc-n{flex:none;color:var(--an-muted)}
.wc-new{position:absolute;top:2px;right:4px;width:8px;height:8px;border-radius:50%;background:var(--an-on);box-shadow:0 0 0 2px var(--an-bg)}
@container (max-width:600px){.wc-w{display:none}}
@media (prefers-reduced-motion:reduce){.wc,.wc-d{transition:none}}
</style>
