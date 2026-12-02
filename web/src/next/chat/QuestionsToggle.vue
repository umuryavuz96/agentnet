<script setup lang="ts">
// "Questions 2" in a chat's header: opens and closes the Questions panel of that chat. It shows once the agent has
// asked something; the count is of the questions that wait.
import { computed } from "vue";
import Icon from "../../ui/Icon.vue";
import { panels, questionsOpen, toggleQuestions } from "./questions";

const props = defineProps<{ agent: string }>();
const p = computed(() => panels[props.agent]);
const on = computed(() => questionsOpen(props.agent));
</script>

<template>
  <button v-if="p?.any" type="button" :class="['qp-tg', 'an-glass', { on, none: !p.count }]" :aria-pressed="on" :aria-label="p.count ? `Questions, ${p.count} open` : 'Questions'" title="Questions" @click="toggleQuestions(agent)">
    <Icon name="circle-question" :size="15" /><span>Questions</span><b v-if="p.count">{{ p.count }}</b>
  </button>
</template>

<style scoped>
.qp-tg{display:inline-flex;flex:none;align-items:center;gap:6px;height:32px;padding:0 6px 0 12px;border:0;border-radius:999px;color:var(--an-ink);font:var(--an-font-button-sm);cursor:pointer}
.qp-tg.none{padding-right:12px}
.qp-tg:hover,.qp-tg.on{--an-panel-glass:var(--an-ink-18)}
.qp-tg b{display:grid;place-items:center;min-width:20px;height:20px;padding:0 6px;border-radius:999px;background:var(--an-pend);color:var(--an-need-ink);font:var(--an-font-badge);font-variant-numeric:tabular-nums}
/* a narrow header keeps the mark and the count */
@container (max-width:760px){.qp-tg{padding:0 6px 0 9px;gap:4px}.qp-tg.none{padding-right:9px}.qp-tg span{display:none}}
</style>
