<script setup lang="ts">
// The floating header of a chat beside a page and of a chat's own window (agentnet-mac Sources/Chat/Header/
// ChatHeader.swift): the name pill with the context bar inside, the view switcher, and the model (window) or the
// close button (pane; its own-window action is in the ... menu). A narrow header drops the chips and the state before the switcher.
import { computed } from "vue";
import { ctxLabel, ctxView } from "../../ctx";
import type { AgentRow } from "../../net";
import HeaderRound from "./HeaderRound.vue";
import AgentMark from "../pagekit/AgentMark.vue";
import { useNow } from "./useNow";
import { chatActivity, chatSending } from "./useChat";
import { modelFamily, stateWord, toneColor } from "./view";
import { providerModelText } from "../agents/agent";
import { agentHue } from "../../components/chat/agentHue";
import SessionMenu from "./SessionMenu.vue";
import GoalLine from "../../components/GoalLine.vue";

const props = defineProps<{ agent: string; row: AgentRow | undefined; place: "pane" | "window" }>();
defineEmits<{ detach: []; close: [] }>();
const act = computed(() => chatActivity[props.agent] ?? null);
const sending = computed(() => chatSending[props.agent] ?? null);
const now = useNow(1000, () => props.row?.state === "working" || !!act.value?.hook || sending.value !== null);
const state = computed(() => stateWord(props.row, now.value, act.value, sending.value));
const model = computed(() => (modelFamily(props.row?.model, props.row?.modelInfo) ? providerModelText(props.row, "family") : ""));
const view = computed(() => ctxView(props.row));
const pct = computed(() => Math.min(100, Math.max(0, view.value?.pct ?? 0)));
const ctx = computed(() => ctxLabel(view.value));
const hue = computed(() => `hsl(${agentHue(props.agent)} var(--an-hue-s) var(--an-hue-l))`);
</script>

<template>
  <header class="hd" :class="place" :data-titlebar="place === 'window' ? 'drag start row' : undefined">
    <div class="idp an-glass">
      <AgentMark :name="agent" :size="22" />
      <h1 :title="agent">{{ agent }}</h1>
      <GoalLine class="full" :held="row?.held" />
      <span v-if="place === 'pane' && model" class="chip full">{{ model }}</span>
      <span v-if="place === 'window'" class="state full"><i :style="{ background: toneColor(state.tone) }" />{{ state.text }}<span v-if="state.for" class="for">{{ state.for }}</span></span>
      <span class="bar" role="img" :aria-label="ctx" :title="ctx"><i :style="{ transform: `scaleX(${pct / 100})`, background: hue }" /></span>
    </div>
    <span class="space" />
    <span v-if="place === 'window' && model" class="model an-glass full">{{ model }}</span>
    <SessionMenu :agent="agent" small :detachable="place === 'pane'" @detach="$emit('detach')" />
    <HeaderRound v-if="place === 'pane'" icon="x" name="Close the chat pane" small @click="$emit('close')" />
  </header>
</template>

<style scoped>
.hd{display:flex;align-items:center;gap:8px;flex:none;height:var(--an-space-toolbar);min-width:0;container-type:inline-size}
.idp{display:flex;align-items:center;gap:8px;min-width:0;height:32px;padding:0 12px 0 5px;border-radius:999px}
/* 14 beside a page, 13 in a window (ChatHeader.swift NamePill) */
h1{min-width:0;margin:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:var(--an-font-chat-title)}
.window h1{font:var(--an-font-card-title)}
.chip{flex:none;padding:3px 7px;border-radius:999px;background:var(--an-ink-9);font:var(--an-font-chip);color:var(--an-muted)}
.state{display:flex;align-items:center;gap:5px;flex:none;font:var(--an-font-small);color:var(--an-muted)}
.state i{width:7px;height:7px;border-radius:50%}
.for{font:var(--an-font-meta);font-variant-numeric:tabular-nums}
.bar{position:relative;flex:none;width:28px;height:3px;border-radius:999px;overflow:hidden;background:var(--an-ink-12)}
.bar i{position:absolute;inset:0;transform-origin:left;transition:transform var(--an-dur-bar) var(--an-ease-bar)}
/* the spacer takes no gap of its own, so a 440 pane keeps the whole name */
.space{flex:1;margin-left:-8px}
.model{display:flex;align-items:center;flex:none;height:32px;padding:0 12px;border-radius:999px;font:var(--an-font-chip);color:var(--an-muted)}
@container (max-width:600px){.full{display:none}}
@container (max-width:400px){.bar{display:none}}
</style>
