<script setup lang="ts">
// The Events tab: what wakes this agent. One card per rule (source and kind from the server's menus, filters, a limit per hour,
// a start text) with a Try button that asks the server who the rule hits, and below the last events this agent got with the
// state of each route. The rules live in the draft (`own.events`) and save with the rest of the setup.
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import Icon from "../../ui/Icon.vue";
import Select from "../../ui/Select.vue";
import AnButton from "../ui/AnButton.vue";
import { timeLabel } from "../pagekit/eventTime";
import {
  EVENTS_POLL_MS, eventsStore, filtersOf, freeFields, hitsWord, kindChoices, loadAgentEvents, loadSources, newRule, pollWhile, ROUTE_TONE, routeWhy, rulesOf, tryRule,
  withField, withFilters, withSource, type EventRow, type EventRule,
} from "../pagekit/events";
import type { Draft, Level } from "../pagekit/standing";

const p = defineProps<{ level: Level; id: string; draft: Draft; errs: Record<string, string>; /** the server's reason the file is not good (SetupView.error) */ fileError?: string; /** the draft has changes the server has not seen: Try reads the saved rules */ dirty?: boolean }>();
/** The file reason shows here when it names the events field (the server writes "has bad fields: events ..."). */
const fileWhy = computed(() => (p.fileError && /bad fields?: events\b/.test(p.fileError) ? p.fileError : ""));
const sources = computed(() => eventsStore.sources);
const rules = computed(() => rulesOf(p.draft.own.events));
const srcOf = (r: EventRule) => sources.value.find((s) => s.id === r.source);
function put(list: EventRule[]) { if (list.length) p.draft.own.events = list; else delete p.draft.own.events; }
const set = (i: number, r: EventRule) => put(rules.value.map((x, k) => (k === i ? r : x)));
const add = () => put([...rules.value, newRule(sources.value)]);
const remove = (i: number) => { put(rules.value.filter((_, k) => k !== i)); delete tried[i]; };
const sourceMenu = computed(() => sources.value.map((s) => ({ value: s.id, label: s.label })));
function setSource(i: number, r: EventRule, id: string) { const s = sources.value.find((x) => x.id === id); if (s && s.id !== r.source) set(i, withSource(r, s)); }
function setFilter(i: number, r: EventRule, k: number, field: string, value: string) {
  set(i, withFilters(r, filtersOf(r).map((f, n) => (n === k ? ([field, value] as [string, string]) : f))));
}
function addFilter(i: number, r: EventRule) { const f = freeFields(srcOf(r), r)[0]; if (f) set(i, withFilters(r, [...filtersOf(r), [f, ""]])); }
function removeFilter(i: number, r: EventRule, k: number) { set(i, withFilters(r, filtersOf(r).filter((_, n) => n !== k))); }
function fieldMenu(r: EventRule, now: string) { return [...new Set([now, ...freeFields(srcOf(r), r)])].map((f) => ({ value: f, label: f })); }
function perHour(i: number, r: EventRule, v: string) { const n = Math.round(Number(v)); set(i, withField(r, "perHour", v.trim() && Number.isFinite(n) ? n : undefined)); }

// ---------- Try ----------
const tried = reactive<Record<number, { busy: boolean; text: string; bad: boolean; warn?: boolean }>>({});
async function tryIt(i: number, r: EventRule) {
  tried[i] = { busy: true, text: "", bad: false };
  try { const t = await tryRule(r, srcOf(r)); tried[i] = { busy: false, text: hitsWord(t.agents, t.unread), bad: false, warn: t.unread.length > 0 }; }
  catch (e) { tried[i] = { busy: false, text: (e as Error).message, bad: true }; }
}

// ---------- the last events of this agent (an agent only: an identity or the base has no events of its own) ----------
const events = ref<EventRow[]>([]), listErr = ref(""), loaded = ref(false);
async function loadList() {
  if (p.level !== "agent") return;
  try { events.value = await loadAgentEvents(p.id, 20); listErr.value = ""; } catch (e) { listErr.value = (e as Error).message; } finally { loaded.value = true; }
}
// the list follows new events while the tab is open and the page is visible; rows keep their key, so nothing jumps
let stopPoll = () => {};
onMounted(() => { void loadSources(); void loadList(); stopPoll = pollWhile(loadList, EVENTS_POLL_MS, () => document.visibilityState === "visible"); });
onBeforeUnmount(() => stopPoll());
watch(() => p.id, () => { loaded.value = false; void loadList(); });
/** The server's reasons for a refused rule, with the field it names (events[0].where.foo). */
const refused = computed(() => Object.entries(p.errs).filter(([k]) => k === "events" || k.startsWith("events.") || k.startsWith("events[")));
</script>

<template>
  <div class="ev">
    <section class="as-card" aria-label="Rules">
      <h3 class="as-h">When this happens, start work <span class="n">{{ rules.length }} {{ rules.length === 1 ? "rule" : "rules" }}</span></h3>
      <p class="as-sub">{{ level === "agent" ? "A matching event wakes this agent and gives it the text below." : "Every agent of this identity gets these rules, unless it has its own list." }}</p>
      <p v-if="fileWhy" class="as-bad" role="alert">{{ fileWhy }}</p>
      <p v-for="[k, why] in refused" :key="k" class="as-bad" role="alert">{{ k }}: {{ why }}</p>
      <p v-if="eventsStore.err" class="as-bad" role="alert">{{ eventsStore.err }}</p>
      <p v-if="!rules.length && eventsStore.loaded" class="as-none">No rule yet. Add one to wake this agent on an event.</p>
      <div v-for="(r, i) in rules" :key="i" class="rl" :aria-label="`Rule ${i + 1}`">
        <div class="ln">
          <span class="as-lbl w">When</span>
          <Select class="sel" :model-value="r.source" :options="sourceMenu" :label="`Rule ${i + 1} source`" :id="`ev-src-${i}`" @update:model-value="setSource(i, r, $event)" />
          <Select class="sel" :model-value="r.kind" :options="kindChoices(srcOf(r), r.kind)" :label="`Rule ${i + 1} kind`" :id="`ev-kind-${i}`" @update:model-value="set(i, { ...r, kind: $event })" />
          <button type="button" class="as-x" :aria-label="`Remove rule ${i + 1}`" title="Remove the rule" @click="remove(i)"><Icon name="trash" :size="15" /></button>
        </div>
        <div v-for="([f, v], k) in filtersOf(r)" :key="k" class="ln">
          <span class="as-lbl w">{{ k === 0 ? "with this filter" : "and" }}</span>
          <Select class="sel fld" :model-value="f" :options="fieldMenu(r, f)" :label="`Rule ${i + 1} filter ${k + 1} field`" :id="`ev-f-${i}-${k}`" @update:model-value="setFilter(i, r, k, $event, v)" />
          <input class="as-in val" :value="v" :aria-label="`Rule ${i + 1} filter ${k + 1} value`" placeholder="Equals this text" @change="setFilter(i, r, k, f, ($event.target as HTMLInputElement).value)" />
          <button type="button" class="as-x" :aria-label="`Remove filter ${k + 1}`" title="Remove the filter" @click="removeFilter(i, r, k)"><Icon name="x" :size="15" /></button>
        </div>
        <div class="ln">
          <span class="as-lbl w">{{ filtersOf(r).length ? "" : "with no filter" }}</span>
          <AnButton small icon="plus" :disabled="!freeFields(srcOf(r), r).length" @click="addFilter(i, r)">Add a filter</AnButton>
        </div>
        <div class="ln">
          <span class="as-lbl w">limit per hour</span>
          <input class="as-in num" inputmode="numeric" :value="r.perHour ?? ''" placeholder="6" :aria-label="`Rule ${i + 1} limit per hour`" @change="perHour(i, r, ($event.target as HTMLInputElement).value)" />
          <span class="as-sub">1 to 60. Empty: 6.</span>
        </div>
        <div class="ln top">
          <span class="as-lbl w">start with this text</span>
          <textarea class="as-in" rows="2" maxlength="2000" :value="r.prompt ?? ''" placeholder="Optional. Told to the agent with the event." :aria-label="`Rule ${i + 1} start text`" @change="set(i, withField(r, 'prompt', ($event.target as HTMLTextAreaElement).value.trim()))" />
        </div>
        <div class="ln">
          <span class="as-lbl w" />
          <AnButton small icon="play" :disabled="tried[i]?.busy || !r.source" @click="tryIt(i, r)">{{ tried[i]?.busy ? "Trying…" : "Try" }}</AnButton>
          <span v-if="tried[i]?.text" class="try" :class="{ bad: tried[i]?.bad, warn: tried[i]?.warn }" role="status">{{ tried[i]?.text }}</span>
          <span v-else class="as-sub">Sends a sample event. Nothing runs.</span>
          <span v-if="dirty" class="as-sub">Try reads the saved rules: save first.</span>
        </div>
      </div>
      <div><AnButton small icon="plus" :disabled="!sources.length" @click="add">Add a rule</AnButton></div>
    </section>

    <section v-if="level === 'agent'" class="as-card" aria-label="Last events">
      <h3 class="as-h">Last events of this agent <span class="n">{{ events.length }}</span></h3>
      <p v-if="listErr" class="as-bad" role="alert">{{ listErr }}</p>
      <p v-else-if="!loaded" class="as-none">Reading the events…</p>
      <p v-else-if="!events.length" class="as-none">No event reached this agent yet.</p>
      <ul v-else class="as-rows" aria-label="Events">
        <li v-for="e in events" :key="e.id" class="as-row el">
          <span class="tm">{{ timeLabel(e.at) }}</span>
          <span class="tx">
            <span class="nm"><b>{{ e.source }}</b> {{ e.kind }} · {{ e.subject }}</span>
            <span class="ab" :title="e.title">{{ e.title }}</span>
            <template v-for="rt in e.routes" :key="rt.agent"><span v-if="routeWhy(rt)" class="ab why">{{ routeWhy(rt) }}</span></template>
          </span>
          <span v-for="rt in e.routes" :key="rt.agent" class="as-tag" :class="ROUTE_TONE[rt.state] === 'ok' ? 'new' : ROUTE_TONE[rt.state]" :title="rt.detail">{{ rt.state }}</span>
        </li>
      </ul>
    </section>
  </div>
</template>

<style scoped>
.ev{display:flex;flex-direction:column;gap:12px}
.rl{display:flex;flex-direction:column;gap:8px;padding:10px 0 0;border-top:1px solid var(--an-sx-edge)}
.ln{display:flex;align-items:center;gap:8px;min-width:0}
.ln.top{align-items:flex-start}
.w{flex:none;width:130px}
.sel{flex:1 1 0;min-width:0}
.num{width:90px;flex:none}
.fld{flex:0 0 calc(50% - 4px - 65px)}
.val{flex:1 1 0}
.try{font:var(--an-font-sx-v);color:var(--an-ink);overflow-wrap:anywhere}
.try.bad{color:var(--an-bad)}
.try.warn{color:var(--an-warn)}
.el{align-items:flex-start}
.tm{flex:none;width:92px;font:var(--an-font-sx-sub);color:var(--an-sx-soft);font-variant-numeric:tabular-nums}
.why{color:var(--an-ink)}
</style>
