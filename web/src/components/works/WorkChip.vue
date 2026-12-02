<script setup lang="ts">
// A chat's work in its header: the key, the open questions and the per cent (only when a frame was compared). A narrow
// header keeps the key and the numbers and drops the words. A click opens the work's panel. Two works, two chips.
// An open draft is a work too (Sidekick draft mode): its chip toggles its panel the same way.
import { computed } from "vue";
import { chipText, type HeaderChip } from "../../works/view";
import { toggleWork, works } from "../../works/store";

const props = defineProps<{ work: HeaderChip }>();
const t = computed(() => chipText(props.work.chip));
</script>

<template>
  <button type="button" class="wc an-glass" :title="`${work.title}${t.sub ? ' · ' + t.sub : ''}. Sidekick panel`" :aria-pressed="works.shown === work.id" @click="toggleWork(work.id)">
    <span class="wc-k">{{ t.label }}</span>
    <span v-if="work.chip.questions" class="wc-n num">{{ work.chip.questions }}<span class="wc-w"> open</span></span>
    <span v-if="work.chip.percent !== null" class="wc-n num">{{ Math.round(work.chip.percent) }}%</span>
  </button>
</template>

<style scoped>
.wc{flex:0 1 auto;display:inline-flex;align-items:center;gap:6px;min-width:0;max-width:220px;height:32px;padding:0 12px;border:0;border-radius:999px;color:var(--an-ink);font:var(--an-font-chip);cursor:pointer;transition:background-color .15s ease-out}
.wc[aria-pressed="true"]{background:var(--an-ink-12)}
.wc:focus-visible{outline:2px solid var(--an-on);outline-offset:1px}
.wc-k{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600}
.wc-n{flex:none;color:var(--an-muted)}
@container (max-width:600px){.wc-w{display:none}}
</style>
