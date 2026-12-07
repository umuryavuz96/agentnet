<script setup lang="ts">
// The list of one chat (agentnet-mac Sources/Chat/Feed): the 780 lane, older pages as the reader scrolls up, the end
// that follows new output until the reader scrolls away, and the "Latest" pill with ⌘↓. Only this list scrolls.
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from "vue";
import Icon from "../../ui/Icon.vue";
import FeedRow from "./FeedRow.vue";
import QuestionReply from "./QuestionReply.vue";
import WorkingLine from "./WorkingLine.vue";
import SuggestRow from "../../components/works/SuggestRow.vue";
import { suggestionsOf } from "../../works/store";
import { placeAfter, rowOfItem } from "../../works/feedLink";
import { openOn, panels, questionsOpen } from "./questions";
import { prefs } from "../../chatPrefs";
import { answersAfter, dayLabel, emptyState, emptyWords, needsMore, latestPill, liveLine, queuedWhy, runHook, runLive, runPending, sameDay, sendingSince, typedReplies } from "./view";
import { filter } from "./filter";
import { glide, leave, reduced, timing } from "./motion";
import type { KeyMap } from "../../chatLinks";
import { keysOf } from "../../md";
import type { ChatData } from "./useChat";

const props = defineProps<{ chat: ChatData; /** the chat on screen: ⌘↓ answers there only */ active: boolean }>();

const rows = computed(() => props.chat.rows.value);
// a reply heads its turn when the day is new or the owner spoke last; each row knows the ticket addresses linked in the
// replies and prompts up to it, which make its bare keys links
const layout = computed(() => {
  const now = Date.now(), out: { day: string | null; head: boolean; keys: KeyMap }[] = [];
  let spoke: boolean | null = null, at: number | null = null, keys: KeyMap = {};
  for (const r of rows.value) {
    const day = at === null || !sameDay(at, r.at);
    at = r.at;
    if (r.type === "assistant" || r.type === "owner") keys = keysOf(r.text, keys);
    out.push({ day: day ? dayLabel(r.at, now) : null, head: r.type === "assistant" ? day || spoke !== true : true, keys });
    if (r.type === "assistant") spoke = true; else if (r.type === "owner") spoke = false;
  }
  return out;
});
const answers = computed(() => answersAfter(rows.value));
/** Sidekick's "Track as a work?" rows, each after the row of the message that named the key (none while the service has no works routes). */
// `drawn` trails the store's list, so an answered card (from here or another window) is still on the page while it leaves
const drawn = shallowRef(suggestionsOf(props.chat.name));
const suggest = computed(() => placeAfter(rows.value, drawn.value));
const replies = computed(() => typedReplies(rows.value, props.chat.asked.value, props.chat.answered.value));
/** The row whose question the open panel is on: marked at its side. */
const asking = computed(() => { const p = panels[props.chat.name]; const q = questionsOpen(props.chat.name) && p?.cur ? props.chat.asked.value.get(p.cur) : undefined; return q ? `a:${q.item}` : null; });
const empty = computed(() => emptyWords(filter.value === "terminal", props.chat.name, props.chat.gone.value));
const emptyNow = computed(() => emptyState(props.chat.fed.value, rows.value.length, props.chat.working.value || !!props.chat.activity.value));
// the activity line under the last row; a running tool run shows its own live line, and holds the model's step until
// the next call (view.ts liveLine, runPending)
const sending = computed(() => sendingSince(rows.value, (n) => props.chat.waits.value.has(n)));
const now = computed(() => ({ activity: props.chat.activity.value, sending: sending.value, working: props.chat.working.value, gone: props.chat.gone.value }));
const line = computed(() => liveLine(rows.value, now.value));
const pending = computed(() => runPending(rows.value, now.value));
const around = computed(() => runHook(rows.value, now.value));
const why = computed(() => queuedWhy(props.chat.name, props.chat.activity.value));
const covered = computed(() => runLive(rows.value) || !!pending.value || !!around.value);

// ---------- a new row ----------
// A row that arrives at the end rises 8 pt in 280 ms (canvas "Motion"). A sent message that comes back from the service
// keeps its nonce, so it never rises twice; the first load, an older page and a change of the filter move nothing.
const idOf = (r: (typeof rows.value)[number]) => (r.type === "owner" && r.nonce) || r.key;
let known: Set<string> | null = null, shown = filter.value;
watch([rows, filter], () => {
  const last = rows.value.at(-1);
  const fresh = known && shown === filter.value && last && !known.has(idOf(last)) ? last : null;
  known = props.chat.loaded.value ? new Set(rows.value.map(idOf)) : null;
  shown = filter.value;
  if (fresh && !reduced()) void nextTick(() => {
    const el = inner.value?.querySelector<HTMLElement>(`:scope > [data-k="${CSS.escape(fresh.key)}"]`);
    el?.animate([{ opacity: 0, transform: "translateY(8px)" }, { opacity: 1, transform: "none" }], timing(el, "row"));
  });
}, { immediate: true });

// ---------- suggestion cards that come and go ----------
let turn = Promise.resolve();
watch(() => suggestionsOf(props.chat.name).map((s) => s.id).join(), () => {
  turn = turn.then(async () => {
    const next = suggestionsOf(props.chat.name), stay = new Set(next.map((s) => s.id)), had = new Set(drawn.value.map((s) => s.id));
    const apply = () => { drawn.value = next; };
    if (!props.chat.loaded.value) return apply();
    const card = (id: number) => inner.value?.querySelector<HTMLElement>(`[data-sg="${id}"]`);
    const gone = [...had].filter((id) => !stay.has(id)).map(card).filter((e) => !!e);
    await leave(list.value, gone, apply, () => { if (stuck.value) toEnd(); });
    if (!reduced()) for (const s of next) if (!had.has(s.id)) { const el = card(s.id); el?.animate([{ opacity: 0 }, { opacity: 1 }], timing(el, "row")); }
  }).catch((e) => console.error(e));
});

// ---------- folds ----------
const turned = shallowRef(new Set<string>()); // folds the reader turned away from their default
const openedRows = shallowRef(new Set<string>());
// "Tool calls start expanded" sets the default; a change of it resets what was turned by hand
watch(() => prefs.toolsOpen, () => { turned.value = new Set(); });
const isOpen = (key: string, type: string) => (type === "work" && prefs.toolsOpen) !== turned.value.has(key);
const flip = (set: Set<string>, key: string) => { const s = new Set(set); if (!s.delete(key)) s.add(key); return s; };
function toggle(key: string, box: HTMLElement, motion: "row" | "spring") {
  const y = topOf(box);
  const h0 = box.offsetHeight;
  void glide(list.value, box, motion, () => {
    if (key.startsWith("row:")) openedRows.value = flip(openedRows.value, key.slice(4)); else turned.value = flip(turned.value, key);
  }, () => holdAt(box, y)).then(() => { if (box.offsetHeight > h0 + 1) showEnd(box); }); // it grew: it opened
}
/** An opened box: scroll down until its end is in view, never so far that its top leaves the window. */
function showEnd(box: HTMLElement) {
  const l = list.value; if (!l || !box.isConnected) return;
  const lr = l.getBoundingClientRect(), br = box.getBoundingClientRect(), pad = 16;
  const below = br.bottom - (lr.bottom - pad), room = br.top - (lr.top + pad);
  const by = Math.min(below, room);
  if (by > 1) l.scrollBy({ top: by, behavior: reduced() ? "auto" : "smooth" });
}

// ---------- the end of the list ----------
const list = ref<HTMLElement | null>(null), inner = ref<HTMLElement | null>(null);
// Room that keeps a row where it is when a fold turns: `fill` over a chat shorter than the window (it holds the rows
// at the end, and its least height stops them rising when a box opens), `tail` under the end (a box that closed there
// would pull every row down). New output and scrolling away take the room back, where it cannot be seen.
const fill = ref<HTMLElement | null>(null), tail = ref<HTMLElement | null>(null);
let fillMin = 0, tailH = 0, rowsH = 0;
const setFill = (n: number) => { fillMin = n < 0.5 ? 0 : n; if (fill.value) fill.value.style.minHeight = `${fillMin}px`; };
const setTail = (n: number) => { tailH = n < 0.5 ? 0 : n; if (tail.value) tail.value.style.height = `${tailH}px`; };
const rowsHeight = () => (inner.value?.offsetHeight ?? 0) - (fill.value?.offsetHeight ?? 0);
/** Where an element is laid out in the window, whatever glide it is on. */
function topOf(el: HTMLElement): number {
  const l = list.value!;
  let y = l.getBoundingClientRect().top + l.clientTop - l.scrollTop;
  for (let e: HTMLElement | null = el; e && e !== l; e = e.offsetParent as HTMLElement | null) y += e.offsetTop;
  return y;
}
/** A fold turned: the part the reader clicked stays at `y`, so a box only ever grows and shrinks downward. */
function holdAt(el: HTMLElement, y: number) {
  const l = list.value;
  if (!l || !el.isConnected) return;
  const off = () => topOf(el) - y;
  if (Math.abs(off()) >= 0.5) l.scrollTop += off();
  const d = off();
  if (d >= 0.5) { setTail(tailH + d); l.scrollTop += d; } // closed near the end: the list cannot scroll that far down
  else if (d <= -0.5 && fill.value) setFill(fill.value.offsetHeight - d); // opened in a short chat: its rows sat at the end
  trim();
  rowsH = rowsHeight(); // this change is not new output
  // the end follows new output only while the reader is on it; a box opened there reaches past it
  stuck.value = gap() < 2;
  if (stuck.value) unseen.value = 0;
}
/** Take back the room no one sees: the tail under the window's end, the fill over its top. */
function trim() {
  const l = list.value;
  if (!l) return;
  if (tailH) setTail(tailH - Math.min(tailH, gap()));
  if (fillMin && l.scrollTop > 0 && fill.value && fill.value.offsetHeight <= fillMin + 0.5) { const x = Math.min(fillMin, l.scrollTop); setFill(fillMin - x); l.scrollTop -= x; }
}
const stuck = ref(true), unseen = ref(0), nearTop = ref(false);
let touched = 0, holding = false;
const byHand = () => { touched = Date.now(); };
const gap = () => { const l = list.value!; return l.scrollHeight - l.scrollTop - l.clientHeight; };
const toEnd = () => { const l = list.value; if (l) l.scrollTop = l.scrollHeight; };
function onScroll() {
  const l = list.value;
  if (!l) return;
  trim();
  nearTop.value = l.scrollTop < 40;
  if (gap() < 48) { stuck.value = true; unseen.value = 0; } else if (Date.now() - touched < 1500) stuck.value = false;
  if (!holding && l.scrollTop < l.clientHeight * 1.5) void older();
}
function latest() {
  const l = list.value;
  if (!l) return;
  stuck.value = true; unseen.value = 0;
  l.scrollTo({ top: l.scrollHeight, behavior: !reduced() && gap() < l.clientHeight * 1.5 ? "smooth" : "auto" });
}
/** Load the page above and keep the row the reader looks at where it is. */
async function older() {
  const l = list.value;
  if (!l || !props.chat.loaded.value || !l.clientHeight) return;
  const more = await props.chat.loadOlder(async (apply) => {
    // a run of calls may take the new page's items and change its key, so another row holds the place
    const els = [...l.querySelectorAll<HTMLElement>("[data-k]")];
    const at = els.find((e) => !e.dataset.k!.startsWith("w:") && e.getBoundingClientRect().bottom > l.getBoundingClientRect().top) ?? els.at(-1);
    const key = at?.dataset.k, y = at?.getBoundingClientRect().top ?? 0, end = stuck.value;
    holding = true;
    apply();
    await nextTick();
    const hold = () => {
      const el = key ? l.querySelector<HTMLElement>(`[data-k="${CSS.escape(key)}"]`) : null;
      if (end) toEnd(); else if (el) l.scrollTop += el.getBoundingClientRect().top - y;
    };
    hold();
    const until = performance.now() + 600; // the page's pictures and blocks settle over a few frames
    const tick = () => { if (performance.now() < until && touched < until - 600) { hold(); requestAnimationFrame(tick); } else holding = false; };
    requestAnimationFrame(tick);
  });
  // a page of calls can fold into one run box and add no height: no resize, no scroll, so nothing asks again; ask here
  if (more && props.chat.older.value === "idle" && needsMore(l.scrollHeight, l.clientHeight)) void nextTick(older);
}
watch(() => rows.value.at(-1)?.key, (key, was) => {
  if (!key || !was || key === was || stuck.value) return;
  const from = rows.value.findIndex((r) => r.key === was);
  if (from >= 0) unseen.value += rows.value.slice(from + 1).filter((r) => r.type === "assistant" || r.type === "owner").length;
});
// a prompt the owner just sent brings the list to the end
watch(() => rows.value.filter((r) => r.type === "owner" && r.state === "sending").length, (n, was) => { if (n > was) { stuck.value = true; unseen.value = 0; void nextTick(toEnd); } });

let ro: ResizeObserver | undefined;
onMounted(() => {
  ro = new ResizeObserver(() => {
    // new output takes the room a closed fold left under the end, so nothing moves until that is used up
    const h = rowsHeight(), grew = h - rowsH;
    rowsH = h;
    if (grew > 0 && tailH && !holding) setTail(tailH - Math.min(tailH, grew));
    if (stuck.value && !holding) toEnd(); else if (list.value && !holding && list.value.scrollHeight <= list.value.clientHeight * 1.5) void older();
  });
  ro.observe(list.value!); ro.observe(inner.value!);
  toEnd();
});
watch(() => props.chat.loaded.value, () => { void nextTick(() => { toEnd(); void older(); }); });
const key = (e: KeyboardEvent) => { if (props.active && e.key === "ArrowDown" && e.metaKey && !stuck.value && !e.defaultPrevented) { e.preventDefault(); latest(); } };
addEventListener("keydown", key);
onBeforeUnmount(() => { ro?.disconnect(); removeEventListener("keydown", key); });
/** Open the run that holds a message and bring that call into view. */
async function reveal(key: string, item: string) {
  stuck.value = false;
  if (!isOpen(key, "work")) turned.value = flip(turned.value, key);
  await nextTick();
  list.value?.querySelector<HTMLElement>(`[data-row="${CSS.escape(item)}"]`)?.scrollIntoView({ block: "center", behavior: reduced() ? "auto" : "smooth" });
}
/** Bring one row into view. */
function show(key: string) {
  stuck.value = false;
  list.value?.querySelector<HTMLElement>(`[data-k="${CSS.escape(key)}"]`)?.scrollIntoView({ block: "center", behavior: reduced() ? "auto" : "smooth" });
}
/** A Sidekick line cites a message: bring its row into view (opening the run it is in) and light it once. */
async function cite(item: string): Promise<boolean> {
  const at = rowOfItem(rows.value, item);
  if (!at) return false;
  if (at.inRun) await reveal(at.key, item); else show(at.key);
  await nextTick();
  const el = at.inRun ? list.value?.querySelector<HTMLElement>(`[data-row="${CSS.escape(item)}"]`) : inner.value?.querySelector<HTMLElement>(`:scope > [data-k="${CSS.escape(at.key)}"]`);
  el?.animate([{ boxShadow: "0 0 0 2px var(--an-on)", borderRadius: "12px" }, { boxShadow: "0 0 0 2px transparent", borderRadius: "12px" }], { duration: reduced() ? 1 : 1600, easing: "ease-out" });
  return true;
}
defineExpose({ latest, reveal, show, cite });
</script>

<template>
  <div class="feed">
    <div ref="list" class="list" tabindex="0" role="log" :aria-label="`Chat with ${chat.name}`" :aria-busy="!chat.loaded.value" @scroll.passive="onScroll" @wheel.passive="byHand" @touchmove.passive="byHand" @pointerdown="byHand" @keydown="byHand">
      <div class="hold">
        <div ref="inner" class="lane">
          <div ref="fill" class="fill" aria-hidden="true" />
          <div v-if="emptyNow === 'wait' && !chat.working.value && !chat.activity.value" class="note">Loading the chat…</div>
          <div v-else-if="emptyNow === 'empty'" class="note none"><b>{{ empty.title }}</b>{{ empty.line }}</div>
          <div v-else-if="chat.older.value === 'none'" class="note">Start of the chat</div>
          <template v-for="(r, i) in rows" :key="r.key">
            <FeedRow :class="{ 'qp-hit': asking === r.key }" :row="r" :agent="chat.name" :head="layout[i]!.head" :day="layout[i]!.day" :keys="layout[i]!.keys" :answer="answers.get(r.key)" :tapped="chat.answers.value" @answer="chat.answer" :jobs="chat.jobs.value" :working="chat.working.value" :why="why" :can-send="!chat.gone.value" :held="r.type === 'owner' && chat.waits.value.has(r.nonce ?? '')" :open="isOpen(r.key, r.type)" :opened="openedRows" :pending="pending?.key === r.key ? pending : null" :hook="around?.key === r.key ? around : null" @toggle="toggle" @retry="r.type === 'owner' && chat.retry(r)" @discard="r.type === 'owner' && chat.discard(r)" @pick="chat.pick" @edit="(t: string) => (chat.text.value = t)" />
            <QuestionReply v-for="a in replies.get(r.key)" :key="a.qid" :reply="a" @open="(qid: string) => openOn(chat.name, qid)" />
            <SuggestRow v-for="s in suggest.get(r.key)" :key="'sg' + s.id" :s="s" />
          </template>
          <WorkingLine :line="line" :covered="covered" />
        </div>
        <div ref="tail" class="tail" aria-hidden="true" />
      </div>
    </div>
    <Transition name="fade">
      <p v-if="nearTop && chat.older.value !== 'none' && rows.length" class="earlier an-glass-pill" :aria-label="chat.older.value === 'busy' ? 'Loading older messages' : undefined"><i v-if="chat.older.value === 'busy'" class="spin" />{{ chat.older.value === "busy" ? "Loading earlier messages" : "Earlier messages load as you scroll up" }}</p>
    </Transition>
    <Transition name="fade">
      <button v-if="!stuck && rows.length" type="button" class="latest an-glass-pill" :aria-label="unseen ? `${unseen} new messages, jump to latest` : 'Jump to latest'" title="Jump to latest (⌘↓)" @click="latest"><Icon name="arrow-up" :size="13" class="down" />{{ latestPill(unseen) }}</button>
    </Transition>
  </div>
</template>

<style scoped>
.feed{position:relative;flex:1;min-height:96px;display:flex;flex-direction:column}
/* the rows fade out under the header's edge and above the composer (24 and 44, the Mac edge fades) */
.list{container-type:inline-size;position:relative;flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain;overflow-anchor:none;padding:0 var(--chat-side);mask-image:linear-gradient(transparent,var(--an-shade) 24px,var(--an-shade) calc(100% - 44px),transparent)}
.list:focus-visible{outline:2px solid var(--an-sel);outline-offset:-2px;border-radius:var(--an-radius-card)}
.lane{display:flex;flex-direction:column;gap:18px;width:100%;max-width:var(--an-size-lane);flex:1 0 auto;margin:0 auto;padding:24px 0 44px}
/* a row on its glide, or a card's growing copy, may reach past the end of the list: cut there, it adds no scroll */
.hold{display:flex;flex-direction:column;min-height:100%;overflow-y:clip}
.tail{flex:none}
/* a short chat sits at the end of the list: the fill takes the room over it */
.fill{flex:1 0 auto;margin-bottom:-18px}
.note{align-self:center;font:var(--an-font-small);color:var(--an-muted)}
.note.none{align-self:stretch;display:flex;flex-direction:column;gap:3px}
.note.none b{font:var(--an-font-card-title);color:var(--an-ink)}
.earlier,.latest{position:absolute;display:inline-flex;align-items:center;gap:6px;height:24px;margin:0;padding:0 10px;white-space:nowrap}
.earlier{top:6px;left:50%;translate:-50% 0;font:var(--an-font-meta);color:var(--an-muted);pointer-events:none}
/* 64 right of the lane's middle, and as far in from the edge in a narrow chat */
.latest{bottom:8px;left:max(50%,min(calc(50% + var(--an-size-lane) / 2 + 64px),calc(100% - 128px)));height:30px;border:0;color:var(--an-ink);font:var(--an-font-button-sm);font-variant-numeric:tabular-nums;cursor:pointer}
.down{rotate:180deg}
.spin{width:10px;height:10px;border-radius:50%;border:1.5px solid var(--an-ink-18);border-top-color:var(--an-sel);animation:turn .8s linear infinite}
@keyframes turn{to{transform:rotate(360deg)}}
.fade-enter-active,.fade-leave-active{transition:opacity var(--an-dur-hover) var(--an-ease-hover)}
.fade-enter-from,.fade-leave-to{opacity:0}
@media (prefers-reduced-motion:reduce){.spin{animation:none}}
</style>
