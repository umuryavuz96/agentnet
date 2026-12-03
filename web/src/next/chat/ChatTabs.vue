<script setup lang="ts">
// The main window's chat header (agentnet-mac Sources/Chat/Header/ChatTabsHeader.swift): no bar, only glass pills over
// the chat: Back (⌘[), the tab strip with "+", the view switcher and the details toggle. The strip hugs its tabs. When
// they do not fit, the names shrink with a fade down to a few letters; only then does the strip scroll inside itself.
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import Icon from "../../ui/Icon.vue";
import Menu from "../ui/Menu.vue";
import type { MenuItem } from "../ui/menu";
import { agentHue } from "../../components/chat/agentHue";
import { net } from "../../net";
import HeaderRound from "./HeaderRound.vue";
import Globe from "../pagekit/Globe.vue";
import { askLabel } from "./tabs";
import { rowOf, stateWord, toneColor } from "./view";
import QuestionsToggle from "./QuestionsToggle.vue";
import SessionMenu from "./SessionMenu.vue";
import WorkChip from "../../components/works/WorkChip.vue";
import { headerChips } from "../../works/store";
import { turnStart } from "../../works/turn";

const props = withDefaults(defineProps<{ tabs: string[]; current: string; others: string[]; details: boolean; full?: boolean; backTitle: string }>(), { full: undefined });
const emit = defineEmits<{ back: []; show: [name: string]; close: [name: string]; detach: [name: string]; details: []; full: [] }>();

const list = computed(() => props.tabs.map((name) => {
  const row = rowOf(net.agents, name), state = stateWord(row, net.now);
  const asks = Object.values(net.checks).filter((c) => c.agent === name && c.state === "pending").length;
  const pct = Math.min(100, Math.max(0, row?.context?.pct ?? 0));
  return { name, state, asks: askLabel(asks), pct, ctx: row?.context ? `Context ${Math.round(pct)}%` : "Context unknown", hue: `hsl(${agentHue(name)} var(--an-hue-s) var(--an-hue-l))` };
}));

const plus = ref<HTMLElement | null>(null), adding = ref(false);
const items = computed<MenuItem[]>(() => (props.others.length ? props.others.map((name) => ({ label: name, run: () => emit("show", name) })) : [{ label: "No other live agents", disabled: true, run: () => {} }]));

// with more tabs than fit, the one on screen is scrolled into the strip (the row only: never an outer box)
const row = ref<{ $el: HTMLElement } | null>(null);
watch(() => [props.current, props.tabs.length], async () => {
  await nextTick();
  const box = row.value?.$el, tab = box?.querySelector<HTMLElement>(".tab.current");
  if (box && tab) box.scrollLeft = Math.min(tab.offsetLeft, Math.max(box.scrollLeft, tab.offsetLeft + tab.offsetWidth - box.clientWidth));
}, { immediate: true });

const key = (e: KeyboardEvent) => { if (e.metaKey && e.key === "[" && !e.defaultPrevented) { e.preventDefault(); emit("back"); } };
addEventListener("keydown", key);
onBeforeUnmount(() => removeEventListener("keydown", key));
</script>

<template>
  <header class="tabs">
    <HeaderRound icon="arrow-right" :name="`Back to ${backTitle} (⌘[)`" flip @click="emit('back')" />
    <div class="strip an-glass">
      <TransitionGroup ref="row" name="tab" tag="div" class="row">
        <div v-for="t in list" :key="t.name" class="tab" :class="{ current: t.name === current }" :data-tab="t.name">
          <button type="button" class="show" :aria-current="t.name === current ? 'page' : undefined" :title="`${t.name}: ${t.state.text}`" :aria-label="[t.name, t.state.text, t.asks, t.ctx].filter(Boolean).join(', ')" @click="emit('show', t.name)">
            <Globe :name="t.name" :size="20" />
            <span class="name" :style="{ '--letters': Math.min(3, t.name.length) }">{{ t.name }}</span>
            <b v-if="t.asks" class="asks">{{ t.asks }}</b>
            <i v-else class="dot" :style="{ background: toneColor(t.state.tone) }" />
            <span v-if="t.name === current" class="bar" :title="t.ctx"><i :style="{ transform: `scaleX(${t.pct / 100})`, background: t.hue }" /></span>
          </button>
          <span class="act">
            <button type="button" :aria-label="`Detach ${t.name}'s chat into its own window`" title="Detach into its own window" @click="emit('detach', t.name)"><Icon name="external-link" :size="11" /></button>
            <button type="button" :aria-label="`Close ${t.name}'s tab`" title="Close tab" @click="emit('close', t.name)"><Icon name="x" :size="11" /></button>
          </span>
        </div>
      </TransitionGroup>
      <button ref="plus" type="button" class="plus" aria-label="Open another chat" title="Open another chat" aria-haspopup="menu" :aria-expanded="adding" @click="adding = !adding"><Icon name="plus" :size="14" /></button>
    </div>
    <span class="space" />
    <WorkChip v-for="w in headerChips(current, turnStart(current))" :key="w.id" :work="w" />
    <QuestionsToggle :agent="current" />
    <HeaderRound v-if="full !== undefined" class="fullb" :icon="full ? 'minimize' : 'maximize'" :name="full ? 'Show the page beside the chat (⌘⇧F or Esc)' : 'Full chat (⌘⇧F)'" @click="emit('full')" />
    <SessionMenu :agent="current" />
    <HeaderRound icon="panel-right" name="Details" :current="details" @click="emit('details')" />
    <Menu :open="adding" :anchor="plus" :items="items" label="Open another chat" @close="adding = false" />
  </header>
</template>

<style scoped>
.tabs{position:relative;z-index:16;display:flex;align-items:center;gap:8px;flex:none;height:var(--an-space-toolbar);min-width:0;container-type:inline-size}
/* a blurred fade the messages pass under (owner 10291); Chat.vue lets the list run up behind it */
.tabs::before{content:"";position:absolute;z-index:-1;top:0;left:-20px;right:-20px;height:calc(100% + 28px);background:linear-gradient(var(--an-bg) 35%,color-mix(in srgb,var(--an-bg) 60%,transparent) 70%,transparent);-webkit-backdrop-filter:blur(14px);backdrop-filter:blur(14px);-webkit-mask-image:linear-gradient(var(--an-shade) 55%,transparent);mask-image:linear-gradient(var(--an-shade) 55%,transparent);pointer-events:none}
.strip{display:flex;align-items:center;gap:2px;min-width:0;height:36px;padding:0 4px;border-radius:999px}
.row{position:relative;display:flex;align-items:center;gap:2px;min-width:0;overflow-x:auto;scrollbar-width:none}
.tab{display:flex;align-items:center;gap:7px;flex:0 1 auto;height:28px;padding:0 10px 0 4px;border-radius:999px;color:var(--an-muted)}
.tab:hover,.tab:focus-within,.tab.current{padding-right:6px}
.tab.current{background:var(--an-ink-14);color:var(--an-ink)}
.show{display:flex;align-items:center;gap:7px;height:28px;padding:0;border:0;background:none;color:inherit;cursor:pointer}
/* the grid column is the floor a name shrinks to; the padding holds the fade, so a name that fits is never faded */
.name{display:grid;grid-template-columns:minmax(calc(var(--letters) * 1ch),max-content);overflow:hidden;margin-right:-7px;padding-right:10px;font:var(--an-font-button-sm);line-height:16px;white-space:nowrap;-webkit-mask-image:linear-gradient(90deg,var(--an-ink) calc(100% - 10px),transparent);mask-image:linear-gradient(90deg,var(--an-ink) calc(100% - 10px),transparent)}
/* 10 semibold mono (ChatTabsHeader.swift TabPill) */
.asks{display:grid;place-items:center;height:16px;padding:0 5px;border-radius:999px;background:var(--an-pend);color:var(--an-need-ink);font:600 10px/1 var(--an-mono);white-space:nowrap}
.dot{width:7px;height:7px;border-radius:50%}
.bar{position:relative;width:28px;height:3px;border-radius:999px;overflow:hidden;background:var(--an-ink-12)}
.bar i{position:absolute;inset:0;transform-origin:left;transition:transform var(--an-dur-bar) var(--an-ease-bar)}
/* detach and close show on the current tab and on hover or focus */
.act{display:none;align-items:center;gap:1px}
.tab:hover .act,.tab:focus-within .act,.tab.current .act{display:flex}
.act button{display:grid;place-items:center;width:18px;height:18px;padding:0;border:0;border-radius:50%;background:none;color:var(--an-muted);cursor:pointer}
.act button:hover{background:var(--an-ink-12);color:var(--an-ink)}
.plus{display:grid;place-items:center;flex:none;width:28px;height:28px;padding:0;border:0;border-radius:50%;background:none;color:var(--an-ink);cursor:pointer}
.plus:hover{background:var(--an-ink-8)}
.space{flex:1}
/* a new tab slides in from the left and grows (ChatTabsHeader.swift:73-83) */
.tab-enter-active{transition:transform .6s cubic-bezier(.34,1.4,.5,1),opacity .6s cubic-bezier(.34,1.4,.5,1)}
.tab-enter-from{transform:translateX(-14px) scale(.85);opacity:0}
.tab-leave-active{position:absolute;transition:opacity var(--an-dur-hover) var(--an-ease-hover)}
.tab-leave-to{opacity:0}
.tab-move{transition:transform var(--an-dur-spring) var(--an-ease-spring)}
/* A narrow header (a chat beside a page): the tabs give up spacing so that names stay. The state dot sits on the mark,
   the context bar runs under the name, and a tab that is not on screen shows only Close, over its end, so nothing moves
   on hover. */
@container (max-width:760px){
  .tab,.show{gap:4px}
  .tab{position:relative}
  .tab:not(.current){padding-right:0}
  .tab.current{padding-right:4px}
  .show{position:relative}
  .name{margin-right:0}
  .name:has(+ .asks){margin-right:-4px}
  .asks{margin-right:6px}
  .dot{position:absolute;left:14px;bottom:3px;box-shadow:0 0 0 1.5px var(--an-bg)}
  .bar{position:absolute;left:24px;right:6px;bottom:1px;width:auto;height:2px}
  .tab:not(.current) .act{position:absolute;right:2px;top:5px;border-radius:999px;background:var(--an-card)}
  .tab:not(.current) .act button:first-child{display:none}
}
/* A phone: the session menu takes its room from the gaps, not from the tab's name. */
@media (max-width:420px){
  .tabs{gap:4px}
}
@media (prefers-reduced-motion:reduce){.tab-enter-active,.tab-leave-active,.tab-move{transition:none}}
</style>
