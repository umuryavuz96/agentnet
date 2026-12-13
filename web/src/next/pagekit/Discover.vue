<script setup lang="ts" generic="C extends Card">
// The discovery window of one kind of the public catalog (docs/api.md "Public catalog"): about 1040 px wide and 80 % of the height, the
// same size in every tab and step; only the list inside scrolls. The search on top has the focus at once; typing shows the results in
// place of the tabs, and Esc or clearing goes back. Tabs: For you (picks, uses, starter sets, what goes with what the owner uses, the
// large categories; from curated.json), Categories, All, and Your own. An entry opens in the same window; its next step (connecting,
// adding) is the next view of the same window with a way back, never a window over a window. The address keeps the place (discover.ts
// whereOf), so a link or a reload opens the same tab, category, search or entry, and Back of the browser closes the window.
// The page that uses it says what an entry is: its mark, its body, its next step and what "on" means. Model: discover.ts.
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import Icon from "../../ui/Icon.vue";
import { route, toHash } from "../../router";
import DiscoverCard from "./DiscoverCard.vue";
import Sheet from "./Sheet.vue";
import { because as becauseRows, bigCategories, categoryCards, counts, find, fromWhen, queryOf, shelfCards, WHERE_KEYS, step as stepKey, whereOf, type Card, type Filter, type Tab, type Where } from "./discover";
import type { CatalogView, Category, Curated, Shelf } from "../../../../src/net/catalog/types";
import "./kit.css";

const props = defineProps<{
  open: boolean; title: string; placeholder: string; cards: readonly C[]; categories: readonly Category[]; curated: Curated | null;
  /** the list as the server answered it; null while it is read for the first time */
  view: Pick<CatalogView, "source" | "fetched" | "error"> | null;
  loading: boolean; refreshing: boolean; err?: string;
  /** whether the owner has this entry already, and the word for it ("Connected", "Added") */
  on: (c: C) => boolean; onWord: string;
  /** The end view's word, tone and line for an entry; without it the end view says onWord. */
  endOf?: (c: C) => { tone: string; word: string; line: string } | null;
  /** the verb of + ("Connect", "Add") and where + goes: a next step, or the entry itself (where its own Add is) */
  plus: string; plusTo: "step" | "item";
  /** "What do you want to do?", "Because you use" */
  usesLabel: string; becauseLabel: string;
  /** the tab of the owner's own entries (cards of group "top"); left out when there are none */
  ownLabel?: string;
  /** the filters of a category, with their numbers */
  filters?: readonly Filter<C>[];
}>();
const emit = defineEmits<{ close: []; refresh: []; agents: [id: string] }>();
defineSlots<{
  mark(p: { card: C }): unknown;
  /** the entry's own body in its view: what connecting asks for, or the whole text and Add. `done` when it was added there. */
  body(p: { card: C; done: (id: string) => void; next: () => void }): unknown;
  /** the next step of an entry (connecting): the page puts its flow here and tells the window what happens in it */
  step(p: { card: C; title: (t: string) => void; big: (b: boolean) => void; done: (id: string) => void; close: () => void }): unknown;
  /** the side of the next step: what it asks for and where to get it */
  side(p: { card: C }): unknown;
  /** a line about the entry once it is on (its tools, its rights) */
  end(p: { card: C }): unknown;
  /** nothing matches the search */
  none(p: { q: string }): unknown;
}>();

// ---- the place: kept in the address beside the page's own keys ----------------------------------------------------------------
const w = reactive<Where>(whereOf(route.value.query));
let writing: ReturnType<typeof setTimeout> | undefined;
function writeAddress() {
  clearTimeout(writing); writing = undefined;
  if (!props.open) return;
  const r = { page: route.value.page, query: queryOf(route.value.query, w) };
  history.replaceState(history.state, "", toHash(r)); route.value = r;
}
// a search is written a moment after the last key, the rest at once
watch(() => ({ ...w }), (now, was) => { if (now.q !== was.q && Object.keys(now).every((k) => k === "q" || now[k as keyof Where] === was[k as keyof Where])) { clearTimeout(writing); writing = setTimeout(writeAddress, 300); } else writeAddress(); });
onBeforeUnmount(() => clearTimeout(writing));
// an address that changes from outside while the window is open (a link, Forward of the browser) moves the window there
watch(() => route.value.query, (q) => {
  if (!props.open || writing) return;
  const n = whereOf(q);
  if (WHERE_KEYS.some((k) => n[k] !== w[k])) { Object.assign(w, n); ended.value = ""; queue.value = []; }
});

// ---- what shows -----------------------------------------------------------------------------------------------------------------
const own = computed(() => props.cards.filter((c) => c.group === "top"));
const list = computed(() => props.cards.filter((c) => c.group !== "top"));
const tabs = computed(() => [
  ...(props.curated ? [{ id: "for-you" as const, label: "For you" }] : []),
  { id: "categories" as const, label: "Categories" }, { id: "all" as const, label: "All" },
  ...(own.value.length && props.ownLabel ? [{ id: "own" as const, label: props.ownLabel }] : []),
]);
const tab = computed<Tab>(() => (tabs.value.some((t) => t.id === w.tab) ? (w.tab as Tab) : tabs.value[0]!.id));
const catLabel = (id: string) => props.categories.find((c) => c.id === id)?.label ?? id;
const byId = computed(() => new Map(props.cards.map((c) => [c.id, c])));
const item = computed(() => (w.item ? byId.value.get(w.item) ?? null : null));
const endView = computed(() => (item.value && props.endOf?.(item.value)) || { tone: "ok", word: props.onWord, line: `${item.value?.label ?? ""} is ${props.onWord.toLowerCase()}.` });
const queue = ref<string[]>([]), ended = ref(""), big = ref(false), flowTitle = ref("");
type Mode = "results" | "end" | "step" | "item" | "shelf" | "cat" | Tab;
const mode = computed<Mode>(() => (w.item && ended.value === w.item ? "end" : w.item && w.step === "connect" ? "step" : w.item ? "item" : w.q.trim() ? "results" : w.shelf ? "shelf" : tab.value === "categories" && w.cat ? "cat" : tab.value));
const depth = computed(() => ["end", "step", "item", "shelf", "cat"].includes(mode.value));
/** The tab that shows as chosen: none on an entry that the search found. */
const shownTab = computed<Tab | null>(() => (w.q.trim() ? null : tab.value));

// For you
const cur = computed<Curated>(() => props.curated ?? { picks: [], uses: [], sets: [], goesWith: {} });
const picks = computed(() => cur.value.picks.flatMap((p) => { const c = byId.value.get(p.id); return c ? [{ card: c, why: p.why }] : []; }));
const allUses = ref(false), allSets = ref(false);
const uses = computed(() => cur.value.uses.map((u) => ({ ...u, cards: shelfCards(u.items, props.cards) })).filter((u) => u.cards.length));
const sets = computed(() => cur.value.sets.map((s) => ({ ...s, cards: shelfCards(s.items, props.cards) })).filter((s) => s.cards.length > 1));
const rows = computed(() => becauseRows(cur.value.goesWith, props.on, list.value));
const big4 = computed(() => bigCategories(props.cards, props.categories, 4).map((c) => ({ ...c, cards: list.value.filter((x) => x.category === c.id) })));
const cats = computed(() => categoryCards(props.cards, props.categories));
const sorted = computed(() => [...list.value].sort((a, b) => a.label.localeCompare(b.label)));

// a category, with its filters
const inCat = computed(() => list.value.filter((c) => c.category === w.cat));
const nums = computed(() => counts(inCat.value, props.filters ?? []));
const filter = computed(() => props.filters?.find((f) => f.id === w.f) ?? null);
const catShown = computed(() => (filter.value ? inCat.value.filter(filter.value.test) : inCat.value));

// a shelf: "use:<id>", "set:<id>", "with:<id>", "picks"
const shelf = computed<{ kind: string; label: string; about: string; cards: C[]; set?: Shelf } | null>(() => {
  const [k, id = ""] = w.shelf.split(":");
  if (k === "picks") return { kind: k, label: "Picks", about: "Chosen by hand, each with one line why.", cards: picks.value.map((p) => p.card) };
  if (k === "use") { const u = cur.value.uses.find((x) => x.id === id); return u ? { kind: k, label: u.label, about: u.about, cards: shelfCards(u.items, props.cards) } : null; }
  if (k === "set") { const s = cur.value.sets.find((x) => x.id === id); return s ? { kind: k, label: s.label, about: s.about, cards: shelfCards(s.items, props.cards), set: s } : null; }
  if (k === "with") { const c = byId.value.get(id); return c ? { kind: k, label: `${props.becauseLabel} ${c.label}`, about: "These go well with it.", cards: shelfCards(cur.value.goesWith[id] ?? [], props.cards) } : null; }
  return null;
});
const whyOf = (id: string) => cur.value.picks.find((p) => p.id === id)?.why;
const goesWith = computed(() => (item.value ? shelfCards(cur.value.goesWith[item.value.id] ?? [], props.cards) : []));

// the search: results in place of the tabs; the arrow keys move over them, Enter opens one
const hits = computed(() => find(w.q, props.cards.filter((c) => !c.off), catLabel));
const at = ref(-1);
const optId = (c: Card) => `dw-${c.id}`;
watch(() => w.q, () => { at.value = w.q.trim() && hits.value.length ? 0 : -1; });
const cols = () => { const g = body.value?.querySelector<HTMLElement>(".dw-grid"); return g ? getComputedStyle(g).gridTemplateColumns.split(" ").filter(Boolean).length : 1; };
function key(e: KeyboardEvent) {
  if (mode.value === "results" && ["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight"].includes(e.key)) {
    if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && at.value < 0) return; // the caret moves in the text
    e.preventDefault(); at.value = stepKey(at.value, e.key, hits.value.length, cols());
    void nextTick(() => document.getElementById(hits.value[at.value] ? optId(hits.value[at.value]!) : "")?.scrollIntoView({ block: "nearest" }));
  } else if (e.key === "Enter" && mode.value === "results") { e.preventDefault(); const c = hits.value[at.value]; if (c) openItem(c); }
  else if (e.key === "Escape" && mode.value === "results") { e.preventDefault(); e.stopPropagation(); w.q = ""; }
}

// ---- moving in the window -------------------------------------------------------------------------------------------------------
const input = ref<HTMLInputElement | null>(null), body = ref<HTMLElement | null>(null);
// each open starts where the address says, with the search focused
watch(() => props.open, (o) => { if (o) { Object.assign(w, whereOf(route.value.query)); queue.value = []; ended.value = ""; void nextTick(() => input.value?.focus()); } }, { immediate: true });
const go = (to: Partial<Where>) => Object.assign(w, { q: "", item: "", step: "", ...to });
function setTab(t: Tab) { queue.value = []; ended.value = ""; go({ tab: t, cat: "", f: "", shelf: "" }); }
function openItem(c: C) { ended.value = ""; go({ shelf: w.shelf, cat: w.cat, f: w.f, tab: w.tab, q: w.q, item: c.id }); }
/** Typing leaves the entry: the results show in its place. */
function typed() { if (w.item) { ended.value = ""; queue.value = []; w.item = ""; w.step = ""; } }
function plusOf(c: C) { ended.value = ""; go({ shelf: w.shelf, cat: w.cat, f: w.f, tab: w.tab, q: w.q, item: c.id, step: props.plusTo === "step" ? "connect" : "" }); }
function startSet(s: { items: string[] }) { queue.value = s.items.filter((id) => { const c = byId.value.get(id); return c && !props.on(c); }); const first = byId.value.get(queue.value[0] ?? ""); if (first) plusOf(first); }
/** One level up: the step to its entry, the entry to where it was opened, a shelf or a category to its tab. */
function back() {
  if (mode.value === "end") { ended.value = ""; queue.value = []; w.item = ""; w.step = ""; }
  else if (mode.value === "step") { w.step = ""; queue.value = []; }
  else if (mode.value === "item") w.item = "";
  else if (mode.value === "shelf") w.shelf = "";
  else if (mode.value === "cat") { w.cat = ""; w.f = ""; }
}
const tabLabel = computed(() => tabs.value.find((t) => t.id === tab.value)?.label ?? "the list");
const backLabel = computed(() => {
  if (mode.value === "step") return `Back to ${item.value?.label ?? "the entry"}`;
  if (mode.value === "end") return "Back to the list";
  if (mode.value === "item") return w.q.trim() ? "Back to the results" : w.shelf ? `Back to ${shelf.value?.label ?? "the list"}` : w.cat ? `Back to ${catLabel(w.cat)}` : `Back to ${tabLabel.value}`;
  return `Back to ${tabLabel.value}`;
});
/** The step says the entry is on: the end view, with the next entry of a starter set. */
function done(id: string) { big.value = false; queue.value = queue.value.filter((x) => x !== id); ended.value = id; if (w.item !== id) w.item = id; }
const nextUp = computed(() => byId.value.get(queue.value[0] ?? "") ?? null);
const nextOne = () => { const n = nextUp.value; if (n) plusOf(n); };
function stepClosed() { big.value = false; if (mode.value === "step") { w.step = ""; queue.value = []; } }
/** Esc goes up one level. A letter typed anywhere in the window goes to the search (the focus moves before the key lands). */
function keys(e: KeyboardEvent) {
  if (e.key === "Escape" && depth.value) { e.preventDefault(); e.stopPropagation(); back(); return; }
  const t = e.target as HTMLElement | null;
  if (e.key.length === 1 && e.key !== " " && !e.ctrlKey && !e.metaKey && !e.altKey && t && !t.closest("input, textarea, select, [contenteditable]") && !t.closest(".dw-flow, .dw-main")) input.value?.focus();
}

// the list scrolls to its top when the view changes, never while the same view gets new data
const viewKey = computed(() => `${mode.value}|${w.cat}|${w.f}|${w.shelf}|${w.item}|${w.step}`);
watch(viewKey, () => void nextTick(() => body.value?.scrollTo({ top: 0 })));
/** After a view enters: the focus stays in the window when the control that had it left with the old view, so Esc and the
 *  letters still work here. */
function keepFocus() {
  const a = document.activeElement;
  if (!a || a === document.body || !a.isConnected || !body.value?.closest("dialog")?.contains(a)) body.value?.focus({ preventScroll: true });
}

// ---- the size: 1040 x 80 % of the window, the same in every view ---------------------------------------------------------------
const winH = ref(typeof innerHeight === "number" ? innerHeight : 900);
const onResize = () => { winH.value = innerHeight; };
onMounted(() => addEventListener("resize", onResize));
onBeforeUnmount(() => removeEventListener("resize", onResize));
const height = computed(() => Math.max(560, Math.round(winH.value * 0.8)));

/** One line beside the tabs: where the list comes from, one width so nothing moves when it changes. */
const status = computed(() => {
  const v = props.view;
  if (!v) return props.err ? { tone: "bad", text: "Could not read the list" } : { tone: "", text: "Reading the list…" };
  if (v.source === "none") return { tone: "bad", text: "No list yet" };
  if (v.error) return { tone: "warn", text: `Offline · list from ${fromWhen(v.fetched)}` };
  return { tone: "", text: `List from ${fromWhen(v.fetched)}` };
});
const skeleton = computed(() => props.loading && !props.view);
/** The page can start the step of an entry (another site with the typed address). */
defineExpose({ connect: (id: string) => { const c = byId.value.get(id); if (c) plusOf(c); }, focus: () => input.value?.focus() });
</script>

<template>
  <Sheet :open="open" :hidden="big" :width="1040" :height="height" :label="title" @close="emit('close')">
    <div class="sx dw" @keydown="keys">
      <header class="dw-top">
        <h2>{{ title }}</h2>
        <label class="pg-q dw-q">
          <Icon name="search" :size="15" />
          <input ref="input" v-model="w.q" type="search" @input="typed" role="combobox" aria-autocomplete="list" :aria-expanded="mode === 'results'" aria-controls="dw-body" :aria-activedescendant="mode === 'results' && hits[at] ? optId(hits[at]!) : undefined"
            :placeholder="placeholder" :aria-label="placeholder" autocomplete="off" spellcheck="false" @keydown="key" />
          <button v-show="w.q" type="button" class="dw-x" aria-label="Clear the search" @click="w.q = ''; input?.focus()"><Icon name="x" :size="13" /></button>
        </label>
        <button type="button" class="dw-ic" aria-label="Close" title="Close" @click="emit('close')"><Icon name="x" :size="18" /></button>
      </header>

      <!-- one row of one height: the tabs, or the number of results while a search is typed -->
      <div class="dw-bar">
        <nav v-if="mode !== 'results'" class="dw-tabs" aria-label="Views">
          <button v-for="t in tabs" :key="t.id" type="button" class="dw-tab" :class="{ cur: shownTab === t.id }" :aria-current="shownTab === t.id ? 'page' : undefined" @click="setTab(t.id)">{{ t.label }}</button>
        </nav>
        <p v-else class="dw-n" role="status">{{ hits.length ? `${hits.length} ${hits.length === 1 ? "result" : "results"} for "${w.q.trim()}"` : `Nothing matches "${w.q.trim()}"` }}<span>Esc goes back</span></p>
        <span class="dw-from" role="status"><span v-if="status.tone" class="stc" :class="status.tone">{{ status.tone === "warn" ? "Offline" : "Not read" }}</span><span class="clip">{{ status.tone === "warn" ? status.text.replace("Offline · ", "") : status.text }}</span>
          <button type="button" class="dw-ic sm" :disabled="refreshing || loading" aria-label="Read the list again" title="Read the list again" @click="emit('refresh')"><Icon name="refresh-cw" :size="14" :class="{ spin: refreshing }" /></button></span>
      </div>

      <div id="dw-body" ref="body" class="dw-body" tabindex="-1" :role="mode === 'results' ? 'listbox' : undefined" :aria-label="mode === 'results' ? 'Results' : undefined" :aria-busy="loading">
        <div v-if="view?.source === 'none' || (err && !view)" class="dw-ban" role="alert"><Icon name="wifi-off" :size="15" /><span class="grow">agentnet could not read the list{{ view?.error || err ? `: ${view?.error || err}` : "" }}.{{ own.length ? " Your own ones still work." : "" }}</span></div>
        <!-- a Refresh that was refused or could not reach the list says so; the copy on screen stays -->
        <div v-else-if="err || view?.error" class="dw-ban" role="alert"><Icon name="triangle-alert" :size="15" /><span class="grow">The list was not read again: {{ err || view?.error }}. You see the copy from {{ fromWhen(view?.fetched ?? null) }}.</span></div>

        <div v-if="skeleton" class="dw-grid" aria-hidden="true"><div v-for="i in 12" :key="i" class="dw-sk"><span /><b><i /><i /></b></div></div>

        <Transition v-else name="dw-v" mode="out-in" @after-enter="keepFocus">
          <!-- the search -->
          <div v-if="mode === 'results'" key="results" class="dw-v">
            <div v-if="hits.length" class="dw-grid">
              <DiscoverCard v-for="(c, i) in hits" :key="c.id" :opt-id="optId(c)" :card="c" :at="i === at" :on="on(c)" :on-word="onWord" :plus="plus" :line="whyOf(c.id)" @open="openItem(c)" @plus="plusOf(c)" @mousemove="at = i"><template #mark><slot name="mark" :card="c" /></template></DiscoverCard>
            </div>
            <div v-else class="dw-none"><slot name="none" :q="w.q.trim()"><p>Nothing matches "{{ w.q.trim() }}". Try another word, or look in Categories.</p></slot></div>
          </div>

          <!-- the end of a step: on, who uses it, the next of a set, back to the list -->
          <div v-else-if="mode === 'end' && item" key="end" class="dw-v dw-end">
            <span class="tile big"><slot name="mark" :card="item" /></span>
            <span class="stc" :class="endView.tone">{{ endView.word }}</span>
            <p class="hd">{{ endView.line }}</p>
            <slot name="end" :card="item" />
            <div class="acts">
              <button v-if="plusTo === 'step'" type="button" class="sx-b" :class="{ pri: !nextUp }" @click="emit('agents', item.id)"><Icon name="users" :size="14" />Choose agents</button>
              <button v-if="nextUp" type="button" class="sx-b pri" @click="nextOne"><Icon name="arrow-right" :size="14" />Next: {{ nextUp.label }}</button>
              <button type="button" class="sx-b" :class="{ pri: !nextUp && plusTo !== 'step' }" @click="back">Back to the list</button>
            </div>
          </div>

          <!-- the next step of an entry, in this window -->
          <div v-else-if="mode === 'step' && item" key="step" class="dw-v dw-dk">
            <button type="button" class="dw-back" @click="back"><Icon name="chevron-left" :size="15" />{{ backLabel }}</button>
            <div class="dw-step">
            <section class="dw-flow" :aria-label="flowTitle || `${plus} ${item.label}`">
              <header class="fh"><span class="tile"><slot name="mark" :card="item" /></span><h3>{{ flowTitle || `${plus} ${item.label}` }}</h3></header>
              <div class="fb"><slot name="step" :card="item" :title="(t: string) => (flowTitle = t)" :big="(b: boolean) => (big = b)" :done="done" :close="stepClosed" /></div>
            </section>
            <aside class="dw-side">
              <template v-if="queue.length > 1 || (queue.length && queue[0] !== item.id)">
                <h4>Starter set</h4>
                <ol class="q"><li v-for="id in [item.id, ...queue.filter((x) => x !== item!.id)]" :key="id" :class="{ cur: id === item.id }"><span class="tile sm"><slot name="mark" :card="byId.get(id)!" /></span>{{ byId.get(id)?.label }}</li></ol>
                <p class="s">Each one is connected after the one before. You can stop at any time.</p>
              </template>
              <slot v-else name="side" :card="item">
                <h4>{{ item.label }}</h4>
                <p class="s">{{ item.about }}</p>
                <p v-if="item.maker" class="s mono">{{ item.maker }}</p>
              </slot>
            </aside>
            </div>
          </div>

          <!-- an entry -->
          <div v-else-if="mode === 'item' && item" key="item" class="dw-v dw-dk">
            <button type="button" class="dw-back" @click="back"><Icon name="chevron-left" :size="15" />{{ backLabel }}</button>
            <div class="dw-item">
            <section class="dw-main">
              <header class="ih">
                <span class="tile big"><slot name="mark" :card="item" /></span>
                <div class="tx"><h3>{{ item.label }}</h3><p class="s">{{ catLabel(item.category) }}<template v-if="item.maker"> · <span class="mono">{{ item.maker }}</span></template></p></div>
                <span v-if="on(item)" class="stc ok">{{ onWord }}</span>
                <button v-else-if="plusTo === 'step'" type="button" class="sx-b pri" @click="plusOf(item)"><Icon name="plus" :size="14" />{{ plus }}</button>
              </header>
              <p class="ab">{{ whyOf(item.id) ?? item.about }}</p>
              <slot name="body" :card="item" :done="done" :next="() => plusOf(item!)" />
            </section>
            <aside class="dw-side">
              <h4>Goes well with</h4>
              <template v-if="goesWith.length">
                <button v-for="c in goesWith" :key="c.id" type="button" class="mini" @click="openItem(c)"><span class="tile sm"><slot name="mark" :card="c" /></span><span class="clip">{{ c.label }}</span><span v-if="on(c)" class="stc ok">{{ onWord }}</span></button>
              </template>
              <p v-else class="s">Nothing named yet.</p>
            </aside>
            </div>
          </div>
          <div v-else-if="mode === 'item' || mode === 'step' || mode === 'end'" key="gone" class="dw-v dw-none"><p>The list has no entry "{{ w.item }}" now.</p><button type="button" class="sx-b" @click="go({ tab: w.tab })">Back to the list</button></div>

          <!-- a shelf: picks, a use, a starter set, what goes with what you use -->
          <div v-else-if="mode === 'shelf' && shelf" key="shelf" class="dw-v dw-dk">
            <button type="button" class="dw-back" @click="back"><Icon name="chevron-left" :size="15" />{{ backLabel }}</button>
            <header class="sh"><div><h3>{{ shelf.label }}</h3><p class="s">{{ shelf.about }}</p></div>
              <button v-if="shelf.set" type="button" class="sx-b pri" :disabled="shelf.cards.every(on)" @click="startSet(shelf.set!)"><Icon name="plus" :size="14" />{{ shelf.cards.every(on) ? `All ${onWord.toLowerCase()}` : `${plus} ${shelf.cards.filter((c) => !on(c)).length}` }}</button></header>
            <div class="dw-grid"><DiscoverCard v-for="c in shelf.cards" :key="c.id" :card="c" :on="on(c)" :on-word="onWord" :plus="plus" :line="shelf.kind === 'picks' ? whyOf(c.id) : undefined" @open="openItem(c)" @plus="plusOf(c)"><template #mark><slot name="mark" :card="c" /></template></DiscoverCard></div>
          </div>
          <div v-else-if="mode === 'shelf'" key="noshelf" class="dw-v dw-none"><p>The list has no such group now.</p><button type="button" class="sx-b" @click="w.shelf = ''">Back</button></div>

          <!-- a category, with its filters -->
          <div v-else-if="mode === 'cat'" key="cat" class="dw-v dw-sec dw-dk">
            <button type="button" class="dw-back" @click="back"><Icon name="chevron-left" :size="15" />{{ backLabel }}</button>
            <header class="sh"><div><h3>{{ catLabel(w.cat) }}</h3><p class="s">{{ inCat.length }} in this category</p></div></header>
            <div v-if="filters?.length" class="dw-fil" role="group" aria-label="Filter">
              <button type="button" :class="{ cur: !filter }" :aria-pressed="!filter" @click="w.f = ''">All<span class="mono">{{ nums.all }}</span></button>
              <button v-for="f in filters" :key="f.id" type="button" :class="{ cur: filter?.id === f.id }" :aria-pressed="filter?.id === f.id" :disabled="!nums[f.id]" @click="w.f = f.id">{{ f.label }}<span class="mono">{{ nums[f.id] }}</span></button>
            </div>
            <div class="dw-grid"><DiscoverCard v-for="c in catShown" :key="c.id" :card="c" :on="on(c)" :on-word="onWord" :plus="plus" @open="openItem(c)" @plus="plusOf(c)"><template #mark><slot name="mark" :card="c" /></template></DiscoverCard></div>
          </div>

          <!-- For you -->
          <div v-else-if="mode === 'for-you'" key="for-you" class="dw-v">
            <section v-if="picks.length" class="dw-sec">
              <header class="sh"><div><h3>Picks</h3><p class="s">Chosen by hand, each with one line why.</p></div></header>
              <div class="dw-grid"><DiscoverCard v-for="p in picks.slice(0, 6)" :key="p.card.id" :card="p.card" :on="on(p.card)" :on-word="onWord" :plus="plus" :line="p.why" @open="openItem(p.card)" @plus="plusOf(p.card)"><template #mark><slot name="mark" :card="p.card" /></template></DiscoverCard></div>
            </section>
            <section v-if="uses.length" class="dw-sec">
              <header class="sh"><div><h3>{{ usesLabel }}</h3></div><button v-if="uses.length > 8" type="button" class="lnk" @click="allUses = !allUses">{{ allUses ? "Show fewer" : `Show all ${uses.length}` }}</button></header>
              <div class="dw-uses">
                <button v-for="u in allUses ? uses : uses.slice(0, 8)" :key="u.id" type="button" class="use" @click="go({ tab: w.tab, shelf: `use:${u.id}` })">
                  <b class="clip">{{ u.label }}</b>
                  <span class="lg"><span v-for="c in u.cards.slice(0, 4)" :key="c.id" class="tile sm"><slot name="mark" :card="c" /></span><span v-if="u.cards.length > 4" class="more mono">+{{ u.cards.length - 4 }}</span></span>
                </button>
              </div>
            </section>
            <section v-if="sets.length" class="dw-sec">
              <header class="sh"><div><h3>Starter sets</h3><p class="s">They work well together. {{ plus }} them one after the other.</p></div><button v-if="sets.length > 3" type="button" class="lnk" @click="allSets = !allSets">{{ allSets ? "Show fewer" : `Show all ${sets.length}` }}</button></header>
              <div class="dw-grid">
                <div v-for="s in allSets ? sets : sets.slice(0, 3)" :key="s.id" class="set" role="button" tabindex="0" @click="go({ tab: w.tab, shelf: `set:${s.id}` })" @keydown.enter.self="go({ tab: w.tab, shelf: `set:${s.id}` })">
                  <span class="lg"><span v-for="c in s.cards.slice(0, 5)" :key="c.id" class="tile"><slot name="mark" :card="c" /></span></span>
                  <b>{{ s.label }}</b>
                  <span class="s ab">{{ s.about }}</span>
                  <span class="nm"><span v-for="c in s.cards" :key="c.id" :class="{ ok: on(c) }"><Icon v-if="on(c)" name="check" :size="12" />{{ c.label }}</span></span>
                  <button type="button" class="sx-b" :class="{ pri: !s.cards.every(on) }" :disabled="s.cards.every(on)" @click.stop="startSet(s)">{{ s.cards.every(on) ? `All ${onWord.toLowerCase()}` : `${plus} ${s.cards.filter((c) => !on(c)).length}` }}</button>
                </div>
              </div>
            </section>
            <section v-for="r in rows" :key="`with-${r.id}`" class="dw-sec">
              <header class="sh"><div><h3>{{ becauseLabel }} {{ r.label }}</h3><p class="s">These go well with it.</p></div><button v-if="r.cards.length > 3" type="button" class="lnk" @click="go({ tab: w.tab, shelf: `with:${r.id}` })">Show all {{ r.cards.length }}</button></header>
              <div class="dw-grid"><DiscoverCard v-for="c in r.cards.slice(0, 3)" :key="c.id" :card="c" :on="on(c)" :on-word="onWord" :plus="plus" @open="openItem(c)" @plus="plusOf(c)"><template #mark><slot name="mark" :card="c" /></template></DiscoverCard></div>
            </section>
            <section v-for="g in big4" :key="`cat-${g.id}`" class="dw-sec">
              <header class="sh"><div><h3>{{ g.label }}</h3></div><button type="button" class="lnk" @click="go({ tab: 'categories', cat: g.id })">Show all {{ g.n }}</button></header>
              <div class="dw-grid"><DiscoverCard v-for="c in g.cards.slice(0, 3)" :key="c.id" :card="c" :on="on(c)" :on-word="onWord" :plus="plus" @open="openItem(c)" @plus="plusOf(c)"><template #mark><slot name="mark" :card="c" /></template></DiscoverCard></div>
            </section>
          </div>

          <!-- Categories -->
          <div v-else-if="mode === 'categories'" key="categories" class="dw-v">
            <div class="dw-grid">
              <button v-for="c in cats" :key="c.id" type="button" class="cat" @click="go({ tab: 'categories', cat: c.id })">
                <span class="ci"><Icon :name="c.icon" :size="18" /></span>
                <span class="tx"><span class="k"><b class="clip">{{ c.label }}</b><span class="mono n">{{ c.n }}</span></span><span class="s">{{ c.names.join(" · ") }}</span></span>
              </button>
            </div>
          </div>

          <!-- All -->
          <div v-else-if="mode === 'all'" key="all" class="dw-v">
            <div class="dw-grid"><DiscoverCard v-for="c in sorted" :key="c.id" :card="c" :on="on(c)" :on-word="onWord" :plus="plus" @open="openItem(c)" @plus="plusOf(c)"><template #mark><slot name="mark" :card="c" /></template></DiscoverCard></div>
          </div>

          <!-- Your own -->
          <div v-else-if="mode === 'own'" key="own" class="dw-v">
            <div class="dw-grid"><DiscoverCard v-for="c in own" :key="c.id" :card="c" :on="on(c)" :on-word="onWord" :plus="plus" @open="openItem(c)" @plus="plusOf(c)"><template #mark><slot name="mark" :card="c" /></template></DiscoverCard></div>
          </div>
        </Transition>
      </div>
    </div>
  </Sheet>
</template>

<style scoped>
/* the window: the Sheet gives 26 corner and 20 inside; the parts that touch its corner take its inner radius (13, half of 26) */
/* every box of the first level in the window: 26 corner − 20 inside = 6, under half of 26, so 13; their tiles: 13 − 1 − 14 < 6.5, so 7 */
.dw{--an-r:var(--an-radius-sheet);--an-inset:20px;--dw-r:13px;flex:1;min-height:0;display:flex;flex-direction:column;gap:12px;overflow:visible}
.dw-top{display:flex;align-items:center;gap:12px;flex:none;height:40px}
.dw-top h2{margin:0;font:var(--an-font-disc-title);color:var(--an-ink);white-space:nowrap}
.dw-ic{flex:none;display:grid;place-items:center;width:36px;height:36px;padding:0;border:0;border-radius:var(--an-r-in);background:var(--an-sx-fill-2);color:var(--an-ink);cursor:pointer;transition:background var(--an-dur-hover),opacity var(--an-dur-hover)}
.dw-ic:hover{background:var(--an-sx-fill-hover)}
.dw-ic.sm{width:28px;height:28px;background:transparent}
.dw-ic.sm:hover{background:var(--an-sx-fill-2)}
.dw-ic:disabled{opacity:.45;pointer-events:none}
.dw-q{flex:1;min-width:0;height:40px;border-radius:var(--an-r-in)}
.dw-q input::-webkit-search-cancel-button{display:none}
/* the field shows the focus with its own ring (sx.css .pg-q:focus-within); the input inside draws none */
.dw-q input:focus-visible{outline:0}
.dw-x{display:grid;place-items:center;width:24px;height:24px;padding:0;border:0;border-radius:6px;background:var(--an-sx-fill-2);color:var(--an-sx-soft);cursor:pointer}
.dw-bar{flex:none;display:flex;align-items:center;gap:12px;height:36px;box-shadow:inset 0 -1px 0 var(--an-sx-rule)}
.dw-tabs{display:flex;gap:4px;height:100%}
.dw-tab{position:relative;height:100%;padding:0 12px;border:0;background:none;font:var(--an-font-sx-h);color:var(--an-sx-soft);cursor:pointer}
.dw-tab:hover{color:var(--an-ink)}
.dw-tab.cur{color:var(--an-ink)}
.dw-tab::after{content:"";position:absolute;left:10px;right:10px;bottom:0;height:2px;border-radius:1px;background:var(--an-ink);transform:scaleX(0);transition:transform var(--an-dur-hover)}
.dw-tab.cur::after{transform:scaleX(1)}
.dw-n{margin:0;display:flex;align-items:baseline;gap:12px;padding:0 4px;font:var(--an-font-sx-h);color:var(--an-ink)}
.dw-n span{font:var(--an-font-sx-sub);color:var(--an-sx-soft)}
/* one width for every status, so nothing beside it moves */
.dw-from{margin-left:auto;display:inline-flex;align-items:center;justify-content:flex-end;gap:8px;width:300px;font:var(--an-font-sx-sub);color:var(--an-sx-soft)}
.dw-from .stc{border-radius:6px}
.spin{animation:dw-spin 1s linear infinite}
@keyframes dw-spin{to{transform:rotate(360deg)}}

/* only this scrolls; the scrollbar sits in the window's padding, so the cards keep their width */
.dw-body:focus{outline:0}
.dw-body{flex:1;min-height:0;overflow:auto;overscroll-behavior:contain;margin:0 -14px -20px;padding:4px 14px 20px;scrollbar-gutter:stable}
/* a button that stands free in the window (a shelf's Connect N, the end view, a page's slot) is of its first level: 13, never a pill */
.dw :deep(.sx-b){border-radius:var(--dw-r)}
/* inside the connect card (13, padding 20) a button is 13 - 20, at least half: 6.5 */
.dw-flow :deep(.sx-b),.dw-flow :deep(.an-btn),.dw-flow :deep(.an-seg),.dw-flow :deep(.an-seg button){border-radius:var(--an-r-in)}
.dw-v{display:flex;flex-direction:column;gap:28px}
/* a view one level down starts with its way back, at the left edge of the list */
.dw-v.dw-dk{gap:12px}
.dw-back{align-self:flex-start;display:inline-flex;align-items:center;gap:4px;height:28px;margin:-4px 0 0 -8px;padding:0 10px 0 6px;border:0;border-radius:var(--an-r-in);background:none;font:var(--an-font-sx-h);color:var(--an-sx-soft);cursor:pointer;transition:background var(--an-dur-hover),color var(--an-dur-hover)}
.dw-back:hover{background:var(--an-sx-fill-2);color:var(--an-ink)}
.dw-sec{display:flex;flex-direction:column;gap:12px}
.dw-v.dw-sec{gap:12px}
.dw-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}
.sh{display:flex;align-items:flex-end;justify-content:space-between;gap:16px;min-height:24px}
.sh h3{margin:0;font:var(--an-font-sx-det);color:var(--an-ink)}
.s{margin:2px 0 0;font:var(--an-font-sx-sub);color:var(--an-sx-soft)}
.mono{font-family:var(--an-mono);font-variant-numeric:tabular-nums}
.lnk{flex:none;padding:0;border:0;background:none;font:var(--an-font-sx-h);color:var(--an-sel);cursor:pointer}
.lnk:hover{text-decoration:underline}
.dw-ban{display:flex;align-items:center;gap:10px;min-height:40px;margin-bottom:16px;padding:8px 14px;border-radius:var(--an-r-in);font:var(--an-font-sx-v);color:var(--an-ink);background:color-mix(in srgb,var(--an-pend) 16%,transparent)}
.dw-ban>.icon{flex:none;color:var(--an-pend)}
.dw-none{display:flex;flex-direction:column;align-items:flex-start;gap:12px;padding:8px 4px;font:var(--an-font-sx-v);color:var(--an-sx-soft)}
.dw-none :deep(p){margin:0}

/* the logo tile, as on a card (DiscoverCard.vue) */
.tile{flex:none;display:grid;place-items:center;width:44px;height:44px;border-radius:10px;background:var(--an-disc-tile);box-shadow:inset 0 0 0 1px var(--an-disc-tile-edge);color:var(--an-disc-tile-ink)}
.tile.sm{width:28px;height:28px;border-radius:7px}
.tile.big{width:64px;height:64px;border-radius:16px}
/* the page draws its mark for a 44 px tile; the 64 px tile shows it larger */
.tile.big>:deep(:not(.pic)){transform:scale(1.45)}
/* a maker's icon (Logo.vue .pic): the tile is its one plate, the icon 70 % of it; Logo's own plate (dark theme) is not drawn again */
.tile :deep(.logo.pic){--logo-r:5px;width:70% !important;height:70% !important;background:transparent}
.tile.sm :deep(.logo.pic){--logo-r:4px}
.tile.big :deep(.logo.pic){--logo-r:8px}
.tile :deep(.logo.pic .icon){width:100%;height:100%}
.tile :deep(.letter){background:transparent;color:var(--an-disc-tile-ink)}

/* uses: 13 corner, 1 edge, 14 inside → its tiles take 7 */
.dw-uses{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px}
.use{--an-r:var(--dw-r);--an-inset:15px;box-sizing:border-box;display:flex;flex-direction:column;align-items:flex-start;justify-content:space-between;gap:12px;height:96px;padding:14px;border:0;border-radius:var(--an-r);text-align:left;background:var(--an-sx-card);box-shadow:inset 0 0 0 1px var(--an-sx-edge);cursor:pointer;transition:background var(--an-dur-hover)}
.use:hover,.set:hover,.cat:hover{background:var(--an-sx-row-hover)}
.use b{max-width:100%;font:var(--an-font-sx-kb);color:var(--an-ink)}
.lg{display:flex;align-items:center;gap:6px}
.use .tile.sm{border-radius:var(--an-r-in)}
.more{font:var(--an-font-sx-sub);color:var(--an-sx-soft)}
/* starter sets: 13 corner, 1 edge, 16 inside → tiles 7 */
.set{--an-r:var(--dw-r);--an-inset:17px;box-sizing:border-box;display:flex;flex-direction:column;align-items:flex-start;gap:8px;min-height:232px;padding:16px;border-radius:var(--an-r);background:var(--an-sx-card);box-shadow:inset 0 0 0 1px var(--an-sx-edge);cursor:pointer;transition:background var(--an-dur-hover)}
.set .lg{gap:8px;margin-bottom:4px}
.set .tile{width:40px;height:40px;border-radius:var(--an-r-in)}
.set b{font:var(--an-font-sx-kb);color:var(--an-ink)}
/* the set's line shows whole (curated.json: at most 90 characters); the card grows, never the line shrinks */
.set .ab{flex:none;margin:0}
.set .nm{display:flex;flex-wrap:wrap;gap:4px 10px;font:var(--an-font-sx-sub);color:var(--an-ink)}
.set .nm span{display:inline-flex;align-items:center;gap:3px}
.set .nm .ok{color:var(--an-ok)}
.set .sx-b{margin-top:auto;height:32px;border-radius:var(--an-r-in)}
/* categories: 13 corner, 1 edge, 14 inside → icon 7 */
.cat{--an-r:var(--dw-r);--an-inset:15px;box-sizing:border-box;display:flex;align-items:center;gap:12px;min-height:76px;padding:14px;border:0;border-radius:var(--an-r);text-align:left;background:var(--an-sx-card);box-shadow:inset 0 0 0 1px var(--an-sx-edge);cursor:pointer;transition:background var(--an-dur-hover)}
.ci{flex:none;display:grid;place-items:center;width:44px;height:44px;border-radius:var(--an-r-in);color:var(--an-sel);background:color-mix(in srgb,var(--an-sel) 14%,transparent)}
.cat .tx{flex:1;min-width:0;display:flex;flex-direction:column;gap:3px}
.cat .k{display:flex;align-items:baseline;gap:8px;min-width:0}
.cat .k b{font:var(--an-font-sx-kb);color:var(--an-ink)}
.cat .n{margin-left:auto;font:var(--an-font-sx-sub);color:var(--an-sx-soft)}
/* its three names show whole: the line wraps and the card grows from 76 px; a row takes its tallest card */
.cat .s{margin:0}
.dw-fil{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:4px}
.dw-fil button{display:inline-flex;align-items:center;gap:8px;height:32px;padding:0 12px;border:0;border-radius:8px;font:var(--an-font-sx-small);color:var(--an-ink);background:var(--an-sx-fill-2);cursor:pointer}
.dw-fil button .mono{font:var(--an-font-sx-mono);color:var(--an-sx-soft)}
.dw-fil button.cur{background:var(--an-ink);color:var(--an-bg)}
.dw-fil button.cur .mono{color:inherit;opacity:.7}
.dw-fil button:disabled{opacity:.45;cursor:default}

/* an entry and its step: the main part and a side of one width */
.dw-item,.dw-step{display:grid;grid-template-columns:minmax(0,1fr) 280px;gap:28px;align-items:start;min-height:100%}
.dw-main{display:flex;flex-direction:column;gap:16px;min-width:0}
.ih{display:flex;align-items:center;gap:16px}
.ih .tx{flex:1;min-width:0}
.ih h3{margin:0;font:var(--an-font-disc-name);color:var(--an-ink)}
.ih .stc{border-radius:6px}
.ih .sx-b{height:36px;padding:0 16px}
.ab{margin:0;font:var(--an-font-reading,var(--an-font-sx-v));color:var(--an-ink);max-width:64ch}
.dw-side{--an-r:var(--dw-r);--an-inset:16px;position:sticky;top:0;display:flex;flex-direction:column;gap:8px;padding:16px;border-radius:var(--an-r);background:var(--an-sx-det);box-shadow:inset 0 0 0 1px var(--an-sx-edge)}
.dw-side h4{margin:0 0 4px;font:var(--an-font-sx-h);color:var(--an-ink)}
.mini{display:flex;align-items:center;gap:10px;min-height:40px;padding:6px 8px;margin:0 -8px;border:0;border-radius:var(--an-r-in);background:none;text-align:left;font:var(--an-font-sx-k);color:var(--an-ink);cursor:pointer}
.mini:hover{background:var(--an-sx-row-hover)}
.mini .clip{flex:1}
.mini .stc{border-radius:6px}
.q{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:6px;counter-reset:q}
.q li{display:flex;align-items:center;gap:10px;font:var(--an-font-sx-k);color:var(--an-sx-soft)}
.q li.cur{color:var(--an-ink);font-weight:600}
.dw-flow{--an-r:var(--dw-r);--an-inset:20px;display:flex;flex-direction:column;gap:16px;padding:20px;border-radius:var(--an-r);background:var(--an-sx-card);box-shadow:inset 0 0 0 1px var(--an-sx-edge)}
.fh{display:flex;align-items:center;gap:12px}
.fh h3{margin:0;font:var(--an-font-sx-det);color:var(--an-ink)}
.fh .tile{width:36px;height:36px;border-radius:var(--an-r-in)}
/* the flow's buttons stand right under its last field: the card has the height of its content, not of the window */
.fb{display:flex;flex-direction:column}
.dw-end{align-items:center;justify-content:center;gap:14px;min-height:100%;text-align:center}
.dw-end .hd{margin:0;font:var(--an-font-disc-name);color:var(--an-ink)}
.dw-end .stc{border-radius:6px}
.dw-end .acts{display:flex;gap:10px;margin-top:8px}
.dw-end .sx-b{height:36px;padding:0 16px}

/* a card's place while the list is read: the same size as a card, so nothing moves when it comes */
.dw-sk{display:flex;align-items:center;gap:12px;height:84px;padding:14px;box-sizing:border-box;border-radius:var(--dw-r);background:var(--an-sx-card);box-shadow:inset 0 0 0 1px var(--an-sx-edge)}
.dw-sk span{width:44px;height:44px;border-radius:7px;background:var(--an-sx-fill)}
.dw-sk b{flex:1;display:flex;flex-direction:column;gap:10px}
.dw-sk i{display:block;height:10px;width:50%;border-radius:5px;background:var(--an-sx-fill)}
.dw-sk i+i{width:80%}
.dw-sk span,.dw-sk i{animation:dw-pulse 1.4s ease-in-out infinite}
@keyframes dw-pulse{50%{opacity:.5}}

.dw-v-enter-active,.dw-v-leave-active{transition:opacity 120ms var(--an-ease-pop)}
.dw-v-enter-from,.dw-v-leave-to{opacity:0}
@media (prefers-reduced-motion:reduce){.spin,.dw-sk span,.dw-sk i{animation:none}.dw-v-enter-active,.dw-v-leave-active,.dw-tab::after,.use,.set,.cat,.dw-ic{transition:none}}
</style>
