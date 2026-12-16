<script setup lang="ts">
// The Status tab's view, drawn as design page 10 "Work: Status" (gap rows W1-W10): one tile per section. Needs you first, amber
// (red when stuck), with the answers of the chat's question as buttons; Now with each agent's step and age ("no step for 41 min"
// when late); Next and Decisions share a row; Done is a folded strip. Every line cites where it came from; a click scrolls that
// chat to the message and lights it. The first read shows bars in the same tiles, replaced in place, so the panel never jumps.
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import AgentMark from "../../../next/pagekit/AgentMark.vue";
import { chats, openOn } from "../../../next/chat/questions";
import Tile from "../Tile.vue";
import Icon from "../../../ui/Icon.vue";
import { readItems, type ItemsAnswer } from "../../../works/detail";
import { ageWord, answerTarget, doneChip, groupItems, lineTarget, sourceLabel, type ItemView } from "../../../works/view";
import { citeLine, works } from "../../../works/store";
import { makeForItem } from "../../../works/refer";
import { REFER_LABEL, referFrom, vRefer } from "../../../works/referMenu";
import type { ViewProps } from "./registry";

const props = defineProps<ViewProps>();
const data = ref<ItemsAnswer | null>(null), loaded = ref(false), failed = ref(false);
let asked = 0;
async function load() {
  const n = ++asked, id = props.workId;
  const r = await readItems(id);
  if (n !== asked) return; // a newer read (another work, a newer rev) wins
  if (r) { data.value = r; failed.value = false; } else failed.value = true;
  loaded.value = true;
}
watch(() => props.workId, () => { data.value = null; loaded.value = false; void load(); }, { immediate: true });
watch(() => props.rev, () => void load());

// an empty section is not drawn, except Decisions (it says what it waits for); Decisions shows the 3 newest with "Show all"
const allDecisions = ref(false);
const CAP = 3;
const groups = computed(() => (data.value ? groupItems(data.value.items, data.value.sections).filter((g) => g.kind !== "question" && (g.items.length || g.kind === "decision")) : []));
// Needs you: the open owner questions of the work, with the button that answers them. Red when the work is stuck.
const needs = computed(() => { const g = data.value ? groupItems(data.value.items, data.value.sections).find((x) => x.kind === "question") : null; return g ? g.items.filter((i) => !g.closed.has(i.id)) : []; });
const stuck = computed(() => st.value?.header.health === "stuck");
const QUIET_MS = 30 * 60_000; // the server's QUIET_MS (workJobs.ts): a step older than this is late
const clock = ref(Date.now());
const timer = setInterval(() => { clock.value = Date.now(); }, 30_000);
onBeforeUnmount(() => clearInterval(timer));
const age = (since: number | null) => (since ? clock.value - since : null);
const hhmm = (t: number) => new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
const noDecisions = computed(() => { const h = st.value?.header; return h?.trackedAt ? `Your messages to ${h.tracker ?? "the chat"} from ${hhmm(h.trackedAt)} count.` : "Decisions you make in the chat show here."; });
const shown = (g: { kind: string; items: ItemView[] }) => (g.kind === "decision" && !allDecisions.value ? g.items.slice(0, CAP) : g.items);
const moreOf = (g: { kind: string; items: ItemView[] }) => (g.kind !== "decision" || g.items.length <= CAP ? null : allDecisions.value ? "Show less" : `+${g.items.length - CAP} more`);
const quiet = computed(() => st.value?.header.health === "quiet");
const agentsIn = computed(() => (st.value?.team.length ?? 0) > 0);
/** a Now row's age: "14 min", or "no step for 41 min" past the quiet line */
const ageOf = (since: number | null) => { const a = age(since); return a === null ? null : a > QUIET_MS ? { late: true, text: `no step for ${ageWord(a)}` } : { late: false, text: ageWord(a) }; };
/** the answers of a Needs-you line: the chat question's options when it waits there, else none (the line's "Answer" opens the chat) */
const choiceOf = (i: ItemView) => { const a = lineTarget(i)?.agent, t = answerTarget(i, a ? chats[a]?.questions.value ?? [] : []); return t?.to === "choice" ? chats[t.agent]?.questions.value.find((q) => q.qid === t.qid) ?? null : null; };
const pickChoice = (i: ItemView, send: string) => { const a = lineTarget(i)?.agent, q = choiceOf(i); if (a && q) void chats[a]?.answer(q, send); };
const doneSum = computed(() => (st.value?.done ?? []).slice(0, 2).map((d) => d.text).join(", "));
// Now and Next: one line per agent of the jobs joined to the work (15.4); a server of the last release sends only now/next
const st = computed(() => data.value?.status ?? null);
const nowLines = computed(() => st.value?.now ?? (data.value?.now ? [{ ...data.value.now, since: null }] : []));
const allNext = ref(false);
const nextAll = computed(() => st.value?.next ?? (data.value?.next ? [data.value.next] : []));
const nextLines = computed(() => (allNext.value ? nextAll.value : nextAll.value.slice(0, 3)));
const nextMore = computed(() => (nextAll.value.length <= 3 ? null : allNext.value ? "Show less" : `+${nextAll.value.length - 3} more`));
const DONE_CAP = 5;
const allDone = ref(false);
const done = computed(() => { const all = st.value?.done ?? []; return allDone.value ? all : all.slice(0, DONE_CAP); });
const open = (i: ItemView) => { const t = lineTarget(i); if (t) citeLine(t.agent, t.item); };
// Answer: the choices that line's own reply asked while they wait (the chat's Questions), else that reply in the chat
const answer = (i: ItemView) => {
  const a = lineTarget(i)?.agent, t = answerTarget(i, a ? chats[a]?.questions.value ?? [] : []);
  if (t?.to === "choice") openOn(t.agent, t.qid); else if (t) citeLine(t.agent, t.item);
};
// a reference chip opened this work at one of its lines: bring the line into view and light it once (after the first read)
const root = ref<HTMLElement | null>(null);
watch([() => works.line?.n, loaded], async () => {
  const o = works.line;
  if (!o?.line || o.id !== props.workId || !loaded.value) return;
  await nextTick();
  const el = root.value?.querySelector<HTMLElement>(`[data-item="${o.line}"]`);
  if (!el) return;
  el.scrollIntoView({ block: "nearest" });
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  el.animate([{ boxShadow: "0 0 0 2px var(--on)" }, { boxShadow: "0 0 0 2px transparent" }], { duration: still ? 1 : 1600, easing: "ease-out" });
}, { immediate: true });
defineExpose({ reload: load });
</script>

<template>
  <div ref="root" class="sk-grid lv">
    <template v-if="!loaded">
      <section class="sk-t" aria-hidden="true"><h3 class="sk-l">Now</h3><i class="sk-skl" /><i class="sk-skl" /></section>
      <section class="sk-t" aria-hidden="true"><h3 class="sk-l">Decisions</h3><i class="sk-skl" /><i class="sk-skl" /></section>
    </template>
    <template v-else>
      <Tile v-if="needs.length" label="Needs you" :count="needs.length" :tone="stuck ? 'red' : 'amber'" data-kind="needs">
        <div class="sk-ls">
          <div v-for="i in needs" :key="i.id" class="lv-need" :data-item="i.id">
            <p class="sk-q">{{ i.text }}</p>
            <div class="sk-acts">
              <button v-for="(o, k) in choiceOf(i)?.options ?? []" :key="o.label" type="button" :class="['sk-bn', { go: k === 0 }]" @click="pickChoice(i, o.send)">{{ o.label }}<kbd v-if="k === 0">↩</kbd></button>
              <button type="button" :class="['sk-bn', { go: !choiceOf(i) }]" @click="answer(i)">{{ choiceOf(i) ? "Reply…" : "Answer" }}<kbd v-if="!choiceOf(i)">↩</kbd></button>
            </div>
          </div>
        </div>
      </Tile>
      <Tile v-if="!agentsIn && !nowLines.length" label="Now" tone="green" data-kind="now">
        <p class="sk-big">No agent is on this yet.</p>
        <p class="sk-nil">An agent joins when its brief says <code>Work: W{{ workId }}</code>. Agents it spawns join too.</p>
      </Tile>
      <Tile v-else label="Now" :count="nowLines.length" :tone="quiet ? 'amber' : null" data-kind="now">
        <p v-if="!nowLines.length" class="sk-nil">No step is running. Agents on this work show here when they start one.</p>
        <div v-else class="sk-ls">
          <div v-for="l in nowLines" :key="'n' + l.agent + l.job" class="sk-nr">
            <b>{{ l.text }}</b>
            <span class="sk-nm"><span class="lv-ag"><AgentMark :name="l.agent" :size="16" still />{{ l.agent }}</span><span v-if="ageOf(l.since)" :class="{ late: ageOf(l.since)!.late }">{{ ageOf(l.since)!.text }}</span></span>
          </div>
        </div>
      </Tile>
      <Tile v-if="nextLines.length" label="Next" :count="nextAll.length" half data-kind="next">
        <div class="sk-ls"><div v-for="l in nextLines" :key="'x' + l.agent + l.job + '.' + l.n" class="sk-lr"><b>{{ l.text }}</b></div></div>
        <button v-if="nextMore" type="button" class="sk-more" @click="allNext = !allNext">{{ nextMore }}</button>
      </Tile>
      <p v-if="failed && !data" class="sk-nil lv-none">Could not read this work. It tries again on the next change.</p>
      <Tile v-for="g in groups" :key="g.kind" :label="g.label" :count="g.items.length - g.closed.size" :half="g.kind === 'decision' && (nextLines.length > 0 || !(st?.done.length))" :data-kind="g.kind">
        <p v-if="!g.items.length" class="sk-nil">{{ noDecisions }}</p>
        <ul v-else class="sk-ls">
          <li v-for="i in shown(g)" :key="i.id" v-refer="(q: string | null) => makeForItem(workId, i, q)" :class="['lv-row', { closed: g.closed.has(i.id) }]" :data-item="i.id">
            <button type="button" class="sk-lr lv-line" :title="lineTarget(i) ? 'Show this message in the chat' : undefined" :disabled="!lineTarget(i)" @click="open(i)">
              <b><Icon v-if="g.closed.has(i.id)" name="check" :size="14" class="lv-ic" />{{ i.text }}</b>
              <span v-if="sourceLabel(i) || (i.state && g.closed.has(i.id))" class="sk-o">{{ i.state && g.closed.has(i.id) ? i.state : "" }}{{ i.state && g.closed.has(i.id) && sourceLabel(i) ? " · " : "" }}{{ sourceLabel(i) }}</span>
            </button>
            <button type="button" class="lv-ref" :aria-label="`${REFER_LABEL}: ${i.text}`" :title="REFER_LABEL" aria-haspopup="menu" @click="referFrom($event.currentTarget as HTMLElement)"><Icon name="message" :size="14" /></button>
          </li>
        </ul>
        <button v-if="moreOf(g)" type="button" class="sk-more" @click="allDecisions = !allDecisions">{{ moreOf(g) }}</button>
      </Tile>
      <Tile v-if="st && !st.done.length" label="Done" :count="0" half data-kind="done"><p class="sk-nil">Nothing yet.</p></Tile>
      <Tile v-else-if="st" :id="`done-${workId}`" label="Done" :count="st.done.length" fold="shut" :sum="doneSum" data-kind="done">
        <div class="sk-ls">
          <div v-for="d in done" :key="'d' + d.agent + d.job + '.' + d.n" class="sk-lr"><b><Icon name="check" :size="14" class="lv-ic" />{{ d.text }}</b><span class="sk-o num" :title="d.proof ? d.proof.kind + ' ' + d.proof.value : undefined">{{ doneChip(d) }}</span></div>
        </div>
        <button v-if="st.done.length > DONE_CAP" type="button" class="sk-more" @click="allDone = !allDone">{{ allDone ? "Show less" : `+${st.done.length - DONE_CAP} more` }}</button>
      </Tile>
    </template>
  </div>
</template>

<style scoped>
/* the agent chip of a Now row: its logo and name */
.lv-ag{display:inline-flex;align-items:center;gap:6px;color:var(--ink);font-weight:500}
.lv-need{display:flex;flex-direction:column;gap:12px}
.lv-row{position:relative;display:flex;align-items:flex-start;gap:4px}
.lv-line{flex:1;min-width:0;margin:-4px -8px;padding:4px 8px;border:0;border-radius:10px;background:none;color:inherit;text-align:left;font:inherit;cursor:pointer;transition:background .14s}
.lv-line:disabled{cursor:default}
.lv-line:not(:disabled):hover{background:color-mix(in srgb,var(--ink) 9%,transparent)}
.lv-line:focus-visible,.lv-ref:focus-visible{outline:2px solid var(--sel);outline-offset:-2px}
.lv-ic{display:inline;margin-right:6px;vertical-align:-2px;color:var(--on)}
.closed b{color:var(--muted)}
.lv-ref{flex:none;display:grid;place-items:center;width:28px;height:28px;margin:-4px -8px 0 8px;border:0;border-radius:8px;background:transparent;color:var(--muted);cursor:pointer;opacity:0;transition:opacity .15s}
.lv-row:hover .lv-ref,.lv-ref:focus-visible{opacity:1}
.lv-none{grid-column:1 / -1}
@media (hover:none){.lv-ref{opacity:1}}
@media (prefers-reduced-motion:reduce){.lv-line,.lv-ref{transition:none}}
</style>
