<script setup lang="ts" generic="C extends Card">
// The discovery page of one kind of the public catalog (docs/api.md "Public catalog"): a search with focus at once, the categories at
// the left, the cards as a grid that alone scrolls, and an optional pane at the right (`detail`). Arrow keys move over the cards and
// Enter chooses one; the focus stays in the search. The owner's own cards come first while nothing is typed. The page that uses it
// says what a choice does. Model: discover.ts. Nothing changes size while the owner types or the list loads.
import { computed, nextTick, onMounted, ref, watch } from "vue";
import Icon from "../../ui/Icon.vue";
import { categoriesOf, find, fromWhen, step, type Card } from "./discover";
import type { CatalogView } from "../../../../src/net/catalog/types";

const props = defineProps<{
  title: string; back: string; placeholder: string; cards: readonly C[]; categories: readonly { id: string; label: string }[];
  /** the list as the server answered it; null while it is read for the first time */
  view: Pick<CatalogView, "source" | "fetched" | "error"> | null;
  loading: boolean; refreshing: boolean; err?: string;
  /** what the groups are called when nothing is typed */
  topLabel: string; listLabel: string;
  /** the card that the pane at the right shows */
  picked?: string | null;
}>();
const emit = defineEmits<{ back: []; refresh: []; choose: [card: C] }>();
defineSlots<{ mark(p: { card: C }): unknown; chip(p: { card: C }): unknown; none(p: { q: string }): unknown; detail(): unknown }>();

const q = ref(""), cat = ref("all"), at = ref(-1);
const input = ref<HTMLInputElement | null>(null), grid = ref<HTMLElement | null>(null);
const catLabel = (id: string) => props.categories.find((c) => c.id === id)?.label ?? id;
const cats = computed(() => categoriesOf(props.cards, props.categories));
const inCat = computed(() => (cat.value === "all" ? props.cards : cat.value === "top" ? props.cards.filter((c) => c.group === "top") : props.cards.filter((c) => c.category === cat.value && c.group !== "top")));
const hits = computed(() => find(q.value, inCat.value, catLabel));
/** A search with no hit in the chosen category counts the hits in All, so the owner is not told that nothing matches. */
const elsewhere = computed(() => (cat.value !== "all" && q.value.trim() && !hits.value.length ? find(q.value, props.cards, catLabel).length : 0));
const catName = computed(() => (cat.value === "top" ? props.topLabel : catLabel(cat.value)));
/** Groups as they show: the own cards, then the list, then what cannot be chosen yet. A search shows one group, the best first. */
const groups = computed(() => {
  if (q.value.trim()) return hits.value.length ? [{ key: "hits", label: "", cards: hits.value }] : [];
  const by = (g: Card["group"]) => hits.value.filter((c) => c.group === g);
  return [
    { key: "top", label: props.topLabel, cards: by("top") },
    { key: "list", label: cat.value === "all" || cat.value === "top" ? props.listLabel : catLabel(cat.value), cards: by("list") },
    { key: "end", label: "Not possible yet", cards: by("end") },
  ].filter((g) => g.cards.length);
});
/** The cards that the arrow keys move over, in the order on the screen. */
const flat = computed(() => groups.value.flatMap((g) => g.cards).filter((c) => !c.off));
const cur = computed(() => flat.value[at.value] ?? null);
const optId = (c: Card) => `dv-${c.group}-${c.id}`;
watch([q, cat], () => { at.value = q.value.trim() && flat.value.length ? 0 : -1; grid.value?.scrollTo({ top: 0 }); });

const cols = () => { const g = grid.value?.querySelector<HTMLElement>(".dv-grid"); return g ? getComputedStyle(g).gridTemplateColumns.split(" ").filter(Boolean).length : 1; };
function key(e: KeyboardEvent) {
  if (["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight"].includes(e.key)) {
    if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && at.value < 0) return; // the caret moves in the text
    e.preventDefault(); at.value = step(at.value, e.key, flat.value.length, cols());
    void nextTick(() => document.getElementById(cur.value ? optId(cur.value) : "")?.scrollIntoView({ block: "nearest" }));
  } else if (e.key === "Enter") { e.preventDefault(); if (cur.value) emit("choose", cur.value); }
  else if (e.key === "Escape" && q.value) { e.preventDefault(); q.value = ""; }
}
function choose(c: C) { if (c.off) return; at.value = flat.value.indexOf(c); emit("choose", c); }
onMounted(() => input.value?.focus());

/** One line at the right of the head: where the list comes from, kept one width so nothing moves when it changes. */
const status = computed(() => {
  const v = props.view;
  if (!v) return props.err ? { tone: "bad", text: "Could not read the list" } : { tone: "", text: "Reading the list…" };
  if (v.source === "none") return { tone: "bad", text: "No list yet" };
  if (v.error) return { tone: "warn", text: `Offline · list from ${fromWhen(v.fetched)}` };
  return { tone: "", text: `List from ${fromWhen(v.fetched)}` };
});
defineExpose({ focus: () => input.value?.focus() });
</script>

<template>
  <div class="sx dv" :class="{ det: !!$slots.detail }">
    <div class="sx-top">
      <button type="button" class="sx-b ico dv-back" :aria-label="back" :title="back" @click="emit('back')"><Icon name="chevron-left" :size="16" /></button>
      <h1>{{ title }}</h1>
      <label class="pg-q dv-q">
        <Icon name="search" :size="15" />
        <input ref="input" v-model="q" type="search" role="combobox" aria-autocomplete="list" aria-expanded="true" aria-controls="dv-res" :aria-activedescendant="cur ? optId(cur) : undefined"
          :placeholder="placeholder" :aria-label="placeholder" autocomplete="off" spellcheck="false" @keydown="key" />
        <button v-show="q" type="button" class="dv-x" aria-label="Clear the search" @click="q = ''; input?.focus()"><Icon name="x" :size="13" /></button>
      </label>
      <div class="acts">
        <span class="dv-from" role="status"><span v-if="status.tone" class="stc" :class="status.tone">{{ status.tone === "warn" ? "Offline" : "Not read" }}</span><span class="clip">{{ status.tone === "warn" ? status.text.replace("Offline · ", "") : status.text }}</span></span>
        <button type="button" class="sx-b" :disabled="refreshing || loading" @click="emit('refresh')"><Icon name="refresh-cw" :size="13" :class="{ spin: refreshing }" />Refresh</button>
      </div>
    </div>

    <div class="dv-body">
      <nav class="sx-card dv-cats" aria-label="Categories">
        <button type="button" class="sx-r tab" :class="{ cur: cat === 'all' }" :aria-pressed="cat === 'all'" @click="cat = 'all'"><span class="grow">All</span><span class="n mono">{{ cards.length }}</span></button>
        <button v-if="cards.some((c) => c.group === 'top')" type="button" class="sx-r tab" :class="{ cur: cat === 'top' }" :aria-pressed="cat === 'top'" @click="cat = 'top'"><span class="grow">{{ topLabel }}</span><span class="n mono">{{ cards.filter((c) => c.group === "top").length }}</span></button>
        <button v-for="c in cats" :key="c.id" type="button" class="sx-r tab" :class="{ cur: cat === c.id }" :aria-pressed="cat === c.id" @click="cat = c.id"><span class="grow clip">{{ c.label }}</span><span class="n mono">{{ c.n }}</span></button>
      </nav>

      <div id="dv-res" ref="grid" class="sx-fill dv-res" role="listbox" :aria-label="title" :aria-busy="loading">
        <div v-if="view?.source === 'none' || (err && !view)" class="sx-ban dv-ban" role="alert"><Icon name="wifi-off" :size="15" /><span class="grow">agentnet could not read the list{{ view?.error || err ? `: ${view?.error || err}` : "" }}. Your own ones still work.</span></div>
        <template v-for="g in groups" :key="g.key">
          <h2 v-if="g.label" class="sx-h dv-h">{{ g.label }}<span class="cnt2">{{ g.cards.length }}</span></h2>
          <div class="dv-grid">
            <div v-for="c in g.cards" :id="optId(c)" :key="c.id" role="option" class="dv-c" :class="{ at: cur === c, off: c.off, pk: picked === c.id }" :aria-selected="picked === c.id || cur === c" :aria-disabled="c.off || undefined"
              @click="choose(c)" @mousemove="!c.off && (at = flat.indexOf(c))">
              <span class="mk"><slot name="mark" :card="c"><b class="lt">{{ c.label.slice(0, 1).toUpperCase() }}</b></slot></span>
              <span class="tx">
                <span class="k"><b class="clip">{{ c.label }}</b><slot name="chip" :card="c" /></span>
                <span v-if="c.maker" class="mk2 clip">{{ c.maker }}</span>
                <span class="ab">{{ c.off && c.note ? c.note : c.about }}</span>
              </span>
            </div>
          </div>
        </template>
        <div v-if="loading && !view" class="dv-grid" aria-hidden="true"><div v-for="i in 12" :key="i" class="dv-c sk"><span class="mk" /><span class="tx"><i /><i /></span></div></div>
        <div v-else-if="!groups.length && elsewhere" class="dv-none"><p>Nothing in {{ catName }} matches "{{ q.trim() }}".</p><button type="button" class="sx-b" @click="cat = 'all'">Show {{ elsewhere }} in All</button></div>
        <div v-else-if="!groups.length && q.trim()" class="dv-none"><slot name="none" :q="q.trim()"><p>Nothing matches "{{ q.trim() }}".</p></slot></div>
      </div>

      <slot name="detail" />
    </div>
  </div>
</template>

<style scoped>
/* the whole page; it does not clip, because the head goes 8 px over it and the search field's edge is there. Only the list scrolls. */
.sx.dv{overflow:visible}
.dv-back{width:32px;height:32px}
.dv-q{flex:0 1 560px;min-width:240px}
.dv-q input::-webkit-search-cancel-button{display:none}
.dv-x{display:grid;place-items:center;width:24px;height:24px;padding:0;border:0;border-radius:50%;background:var(--an-sx-fill-2);color:var(--an-sx-soft);cursor:pointer}
/* one width for every status, so Refresh never moves */
.dv-from{display:inline-flex;align-items:center;justify-content:flex-end;gap:8px;width:300px;font:var(--an-font-sx-sub);color:var(--an-sx-soft)}
.spin{animation:dv-spin 1s linear infinite}
@keyframes dv-spin{to{transform:rotate(360deg)}}
.dv-body{flex:1;min-height:0;display:grid;grid-template-columns:220px minmax(0,1fr);grid-template-rows:minmax(0,1fr);gap:24px}
.dv.det .dv-body{grid-template-columns:220px minmax(0,1fr) minmax(480px,38%)}
.dv-cats{align-self:start;max-height:100%;overflow:auto}
.dv-cats .sx-r{min-height:40px;font:var(--an-font-sx-v)}
.dv-cats .n{color:var(--an-sx-soft)}
.dv-res{display:flex;flex-direction:column;gap:10px;align-content:start}
.dv-h{margin-top:6px}
.dv-h:first-child,.dv-ban+.dv-h{margin-top:0}
.dv-ban{border-radius:16px}
/* 4 columns at 1920: a line of the list (90 characters at most) fits in its 2 lines */
.dv-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(360px,1fr));gap:12px}
/* a card: 14 corner, 1 edge and 14 inside, so its parts take 7 (concentric: 14 - 1 - 14 is under half of 14) */
.dv-c{--an-r:14px;--an-inset:14px;box-sizing:border-box;display:flex;gap:12px;height:108px;padding:14px;border-radius:14px;background:var(--an-sx-card);box-shadow:inset 0 0 0 1px var(--an-sx-edge);cursor:pointer;transition:background var(--an-dur-hover),box-shadow var(--an-dur-hover)}
.dv-c:hover,.dv-c.at{background:var(--an-sx-row-hover)}
.dv-c.at{box-shadow:inset 0 0 0 2px var(--an-sel)}
.dv-c.pk{background:color-mix(in srgb,var(--an-sel) 16%,transparent)}
.dv-c.off{cursor:default;opacity:.6}
.dv-c.off:hover{background:var(--an-sx-card)}
.mk{--logo-r:max(calc(var(--an-r-in) - 6px),calc(var(--an-r-in) / 2));flex:none;display:grid;place-items:center;width:36px;height:36px;border-radius:var(--an-r-in);background:var(--an-sx-fill)}
.lt{font:var(--an-font-sx-h);color:var(--an-sx-soft2)}
.tx{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}
.k{display:flex;align-items:center;gap:8px;min-width:0;height:20px;font:var(--an-font-sx-kb);color:var(--an-ink)}
.k :deep(.stc){border-radius:var(--an-r-in);margin-left:auto}
.mk2{font:var(--an-font-sx-mono);color:var(--an-sx-soft)}
.ab{display:-webkit-box;overflow:hidden;-webkit-line-clamp:2;-webkit-box-orient:vertical;font:var(--an-font-sx-sub);color:var(--an-sx-soft)}
.sk{cursor:default}
.sk .tx i{display:block;height:10px;width:60%;border-radius:5px;background:var(--an-sx-fill)}
.sk .tx i+i{width:85%;margin-top:10px}
.sk .mk,.sk .tx i{animation:dv-pulse 1.4s ease-in-out infinite}
@keyframes dv-pulse{50%{opacity:.5}}
.dv-none{display:flex;flex-direction:column;align-items:flex-start;gap:12px;padding:8px 6px;font:var(--an-font-sx-v);color:var(--an-sx-soft)}
.dv-none :deep(p){margin:0}
@media (prefers-reduced-motion:reduce){.spin,.sk .mk,.sk .tx i{animation:none}.dv-c{transition:none}}
</style>
