<script setup lang="ts">
// The Questions panel (design: Questions panel): every open question of this agent, newest at the top, the current one
// open with its choices and the field for the owner's own words; under them the answered ones, folded. An answer goes
// the way the card's does (useChat answer).
import { computed, ref, watch } from "vue";
import Icon from "../../ui/Icon.vue";
import AnswerOptions from "./AnswerOptions.vue";
import type { PanelState } from "./questions";
import { clock } from "./toolText";
import type { ChatData } from "./useChat";
import type { Question } from "./view";

const props = defineProps<{ chat: ChatData; state: PanelState }>();
const emit = defineEmits<{ jump: [item: string] }>();
const open = computed(() => [...props.chat.questions.value].reverse());
const answered = computed(() => props.chat.answered.value);
const cur = computed(() => open.value.find((q) => q.qid === props.state.cur) ?? (answered.value.some((a) => a.qid === props.state.cur) ? null : open.value[0] ?? null));
// the feed marks the question the panel shows open
watch(() => cur.value?.qid, (qid) => { if (qid) props.state.cur = qid; }, { immediate: true });
const unfolded = ref(false);
// a marker of an answered question opens its list
watch(() => props.state.cur, (qid) => { if (qid && answered.value.some((a) => a.qid === qid) && !open.value.some((q) => q.qid === qid)) unfolded.value = true; }, { immediate: true });
const asked = (qid: string) => props.chat.asked.value.get(qid);
const when = (q: Question) => {
  const a = asked(q.qid);
  return [a ? `Asked ${clock(a.at)}` : "", q.qid !== cur.value?.qid && q.options[0] ? `suggested: ${q.options[0].label}` : ""].filter(Boolean).join(" · ");
};
const jump = (qid: string) => { const a = asked(qid); if (a) { props.state.cur = qid; emit("jump", a.item); } };
function answer(q: Question, send: string) {
  const at = open.value.findIndex((x) => x.qid === q.qid);
  props.state.cur = (open.value[at + 1] ?? open.value[at - 1])?.qid ?? null;
  void props.chat.answer(q, send);
}
</script>

<template>
  <aside class="qp-panel" :aria-label="`Questions from ${chat.name}`" @keydown.esc.stop.prevent="state.open = false">
    <div class="hd">
      <b>Questions</b><span v-if="open.length" class="n">{{ open.length }} open</span><span class="grow" />
      <button type="button" class="round" aria-label="Close panel" title="Close panel" @click="state.open = false"><Icon name="x" :size="14" /></button>
    </div>
    <div class="scroll">
      <p v-if="!open.length" class="empty">No open questions</p>
      <div v-for="q in open" :key="q.qid" :class="['it', { open: q.qid === cur?.qid }]">
        <div class="ih">
          <i class="dot" aria-hidden="true" />
          <h3 v-if="q.qid === cur?.qid">{{ q.title }}</h3>
          <button v-else type="button" class="pickq" aria-expanded="false" @click="state.cur = q.qid">{{ q.title }}</button>
          <button v-if="asked(q.qid)" type="button" class="round jump" aria-label="Show it in the chat" title="Show it in the chat" @click="jump(q.qid)"><Icon name="arrow-up-right" :size="14" /></button>
        </div>
        <span class="when">{{ when(q) }}</span>
        <AnswerOptions v-if="q.qid === cur?.qid" :q="q" pill @pick="(n) => answer(q, q.options[n]!.send)" @own="(t) => answer(q, t)" />
      </div>
      <template v-if="answered.length">
        <button type="button" class="sec" :aria-expanded="unfolded" @click="unfolded = !unfolded"><span>Answered</span><span class="n2">{{ answered.length }}</span><span class="grow" /><Icon name="chevron-down" :size="14" class="cv" /></button>
        <ul v-if="unfolded" class="done">
          <li v-for="a in answered" :key="a.qid" :class="{ on: a.qid === state.cur }">
            <Icon name="check" :size="13" class="ok" />
            <div class="txt"><span class="q" :title="a.question">{{ a.question }}</span><b>{{ a.answer }}</b></div>
            <span class="t">{{ clock(a.at) }}</span>
            <button v-if="asked(a.qid)" type="button" class="round jump" aria-label="Show it in the chat" title="Show it in the chat" @click="jump(a.qid)"><Icon name="arrow-up-right" :size="14" /></button>
          </li>
        </ul>
      </template>
    </div>
  </aside>
</template>

<style scoped>
.qp-panel{display:flex;flex-direction:column;gap:12px;min-height:0;padding:16px 0 0;border-left:1px solid var(--an-sx-rule);background:var(--an-panel)}
.hd{display:flex;align-items:center;gap:8px;padding:0 16px}
.hd b{font:var(--an-font-card-title-lg)}
.n{font:var(--an-font-button-sm);color:var(--an-pend)}
.grow{flex:1}
.round{display:grid;place-items:center;flex:none;width:28px;height:28px;padding:0;border:0;border-radius:50%;background:none;color:var(--an-sx-soft);cursor:pointer}
.round:hover{background:var(--an-sx-fill);color:var(--an-ink)}
.scroll{display:flex;flex-direction:column;gap:8px;flex:1;min-height:0;padding:0 16px 16px;overflow:hidden auto;overscroll-behavior:contain}
.scroll > *{flex:none}
.empty{margin:0;font:var(--an-font-small);color:var(--an-muted)}
.it{display:flex;flex-direction:column;gap:4px;padding:12px;border-radius:var(--an-radius-card);background:var(--an-sx-fill)}
.it:not(.open):hover{box-shadow:inset 0 0 0 1px var(--an-sx-edge-2)}
.it.open{gap:10px;background:var(--an-sx-card);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--an-pend) 50%,var(--an-sx-edge))}
.ih{display:flex;align-items:center;gap:8px;min-width:0}
.dot{flex:none;width:7px;height:7px;border-radius:50%;background:var(--an-pend);box-shadow:0 0 0 3px color-mix(in srgb,var(--an-pend) 22%,transparent)}
h3,.pickq{flex:1;min-width:0;margin:0;font:var(--an-font-sx-kb);color:var(--an-ink);overflow-wrap:anywhere}
h3{font:var(--an-font-card-title)}
.pickq{padding:0;border:0;background:none;text-align:left;cursor:pointer}
/* the whole closed card opens it */
.it{position:relative}
.pickq::after{content:"";position:absolute;inset:0;border-radius:var(--an-radius-card)}
.jump{position:relative;z-index:1;width:26px;height:26px}
.when{padding-left:15px;font:var(--an-font-meta);color:var(--an-muted)}
.it.open .when{margin-top:-6px}
.sec{display:flex;align-items:center;gap:8px;min-height:32px;margin-top:4px;padding:0 4px;border:0;border-radius:var(--an-radius-small);background:none;color:var(--an-sx-soft);font:var(--an-font-button-sm);text-align:left;cursor:pointer}
.sec:hover{background:var(--an-sx-row-hover)}
.n2{color:var(--an-sx-dim)}
.cv{transform:rotate(-90deg);transition:transform var(--an-dur-fold) var(--an-ease-fold)}
.sec[aria-expanded="true"] .cv{transform:none}
.done{display:flex;flex-direction:column;gap:2px;margin:0;padding:0;list-style:none}
.done li{display:flex;align-items:flex-start;gap:10px;padding:8px 10px;border-radius:var(--an-radius-field);font:var(--an-font-small)}
.done li.on{background:var(--an-sx-fill)}
.ok{flex:none;margin-top:2px;color:var(--an-on)}
.txt{display:flex;flex:1;flex-direction:column;gap:2px;min-width:0}
.q{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--an-muted)}
.txt b{font-weight:600;color:var(--an-ink);overflow-wrap:anywhere}
.t{flex:none;font:var(--an-font-meta);color:var(--an-muted);font-variant-numeric:tabular-nums}
.done .jump{margin:-4px -6px 0 -4px}
@media (pointer:coarse){.round{width:40px;height:40px}}
</style>
