<script setup lang="ts">
// The Loaded tab of the details panel (AGENT-1088): what this agent has loaded and where each thing comes from. What is wrong
// first, then one group per kind that opens, and in it one part per source. Read when the tab opens, again two seconds later
// (the read itself asks the agent to say what it has), then every 15 s; rows are keyed, so an update moves nothing.
import { computed, onBeforeUnmount, onMounted, reactive, ref } from "vue";
import Icon from "../ui/Icon.vue";
import Loading from "../next/ui/Loading.vue";
import { api } from "../ui/api";
import { toHash } from "../router";
import { loadStanding, standing } from "../next/pagekit/standingStore";
import { canEdit } from "../next/pagekit/standing";
import { faultOf, faultsOf, fromWord, groupsOf, KINDS, nameOf, setupName, shortWord, stateWord, summaryOf, type Group, type Loaded, type LoadedRow } from "../loaded";

const props = defineProps<{ name: string }>();
const data = ref<Loaded | null>(null), err = ref(""), slow = ref(false), find = ref("");
let timer: ReturnType<typeof setTimeout> | undefined, off = false, reads = 0;
async function read() {
  clearTimeout(timer); const was = data.value?.at;
  try { data.value = await api<Loaded>(`v1/panel/agents/${encodeURIComponent(props.name)}/loaded`); err.value = ""; reads++; }
  catch (e) { err.value = (e as Error).message; }
  if (!off) timer = setTimeout(() => void read(), !err.value && reads < 4 && data.value?.at === was || reads === 1 ? 2_000 : 15_000);
}
const late = setTimeout(() => { slow.value = true; }, 300); // a quick answer shows no grey bars
onMounted(() => { void read(); if (!standing.loaded) void loadStanding(); });
/** A standing agent made from an identity has a setup to change: its modal on the Agents page. */
const setupHref = computed(() => (standing.rows.some((r) => r.name === props.name && canEdit(r)) ? toHash({ page: "agents", query: { open: props.name } }) : ""));
onBeforeUnmount(() => { off = true; clearTimeout(timer); clearTimeout(late); });

const faults = computed(() => faultsOf(data.value?.rows ?? []));
const groups = computed(() => groupsOf(data.value?.rows ?? [], find.value));
/** A short group starts open. What the owner opened or closed stays so; while a filter is set every group with a hit is open. */
const SHORT = 8, picked = reactive<Record<string, boolean>>({}), first: Record<string, boolean> = {};
const isOpen = (g: Group) => !!find.value.trim() || (picked[g.kind] ?? (first[g.kind] ??= g.n <= SHORT));
const oneOf = Object.fromEntries(KINDS.map((k) => [k.kind, k.one]));
const key = (r: LoadedRow) => `${r.kind} ${r.from} ${r.name}`;
const WRONG = [
  { id: "missing", title: "In the setup, not loaded" }, { id: "extra", title: "Loaded, not in the setup" },
] as const;
</script>

<template>
  <section class="ld" aria-label="Loaded" :aria-busy="!data && !err">
    <template v-if="data">
      <header class="ld-h">
        <p class="ld-s">{{ summaryOf(data) }}</p>
        <p v-if="data.setup || setupHref" class="ld-f" :title="data.setup ?? undefined"><template v-if="data.setup">Setup: <span class="mono">{{ setupName(data.setup) }}</span></template><a v-if="setupHref" class="ld-ch" :href="setupHref"><Icon name="sliders" :size="13" />Change the setup</a></p>
        <p v-if="err" class="ld-f" role="status">The last read failed: {{ err }}</p>
      </header>
      <template v-for="w in WRONG" :key="w.id">
        <section v-if="faults[w.id].length" class="ld-w" :aria-label="w.title">
          <h3><Icon name="triangle-alert" :size="14" />{{ w.title }}<span class="ap-num">{{ faults[w.id].length }}</span></h3>
          <ul><li v-for="r in faults[w.id]" :key="key(r)"><span class="k">{{ oneOf[r.kind] }}</span><span class="n"><b>{{ nameOf(r).name }}</b><small v-if="nameOf(r).folder">{{ nameOf(r).folder }}</small></span><span class="m">{{ fromWord(r.from) }}<template v-if="r.state"> · {{ stateWord(r.state) }}</template></span></li></ul>
        </section>
      </template>
      <label v-if="data.rows.length" class="ld-q"><Icon name="search" :size="14" /><input v-model="find" type="search" :placeholder="`Filter ${data.rows.length} by name or source`" aria-label="Filter what is loaded" spellcheck="false" autocomplete="off" @keydown.esc.stop="find = ''" /></label>
      <p v-if="!groups.length" class="none">{{ data.rows.length ? `Nothing has "${find.trim()}" in its name or source.` : "Nothing is named and nothing is loaded." }}</p>
      <section v-for="g in groups" :key="g.kind" class="ld-g">
        <button type="button" class="ld-b" :aria-expanded="isOpen(g)" :aria-controls="`ld-${g.kind}`" :disabled="!!find.trim()" @click="picked[g.kind] = !isOpen(g)">
          <b>{{ g.label }}</b><span class="ap-num">{{ g.n }}</span><span class="by">{{ g.parts.map((p) => `${shortWord(p.from)} ${p.rows.length}`).join(" · ") }}</span><Icon name="chevron-down" :size="16" class="cv" />
        </button>
        <div :id="`ld-${g.kind}`" class="ld-x" :class="{ 'is-open': isOpen(g) }" :inert="!isOpen(g) || undefined"><div>
          <p v-if="g.untold" class="none">{{ data.provider ?? "Claude Code" }} does not say which of these it loaded.</p>
          <section v-for="p in g.parts" :key="p.from" class="ld-p" :aria-label="`${g.label} from ${p.word}`">
            <h4>{{ p.word }}<span class="ap-num">{{ p.rows.length }}</span></h4>
            <ul><li v-for="r in p.rows" :key="key(r)" :class="{ bad: faultOf(r) }"><span class="n"><span :class="{ mono: r.kind === 'permission' || r.kind === 'hook' }">{{ nameOf(r).name }}</span><small v-if="nameOf(r).folder">{{ nameOf(r).folder }}</small></span><span v-if="faultOf(r) || r.state" class="m" :data-state="r.state">{{ faultOf(r) === "missing" ? "not loaded" : faultOf(r) === "extra" ? "not in the setup" : stateWord(r.state) }}</span></li></ul>
          </section>
        </div></div>
      </section>
    </template>
    <div v-else-if="err" class="ld-e" role="alert"><b>The list did not load</b><p>{{ err }}</p><button type="button" class="btn sm" @click="read"><Icon name="refresh-cw" :size="14" /> Try again</button></div>
    <Loading v-else-if="slow" :rows="8" />
  </section>
</template>

<style scoped>
.ld-ch{display:inline-flex;align-items:center;gap:4px;margin-left:10px;color:var(--an-sel);text-decoration:none;font-weight:600}
.ld-ch:hover{text-decoration:underline}
.ld-ch:focus-visible{outline:2px solid var(--an-sel);outline-offset:2px;border-radius:4px}
.ld{display:grid;gap:12px;min-width:0}
.ld p,.ld h3,.ld h4,.ld ul{margin:0}.ld ul{padding:0;list-style:none}
.ap-num{font-variant-numeric:tabular-nums}.mono{font-family:var(--mono);font-size:12px}
.none{color:var(--muted);font-size:13px;line-height:1.4}
.ld-h{display:grid;gap:4px}
.ld-s{font:600 15px/1.4 var(--body)}
.ld-f{color:var(--muted);font-size:12.5px;line-height:1.4;overflow-wrap:anywhere}
/* what is wrong: the panel's own warning tint; the rows below are plain */
.ld-w{padding:10px 12px;border-radius:14px;background:var(--warn-bg)}
.ld-w h3{display:flex;align-items:center;gap:7px;color:var(--warn);font:600 13px/20px var(--body)}
.ld-w h3 .ap-num{margin-left:auto}
.ld-w li{display:grid;grid-template-columns:76px minmax(0,1fr) auto;gap:0 10px;align-items:baseline;padding:6px 0;font-size:13px;line-height:18px}
.ld-w li+li{border-top:1px solid color-mix(in srgb,var(--warn) 16%,transparent)}
.ld-w ul{margin-top:4px}
.ld-w .k,.m{color:var(--muted);font-size:12px}
.n{min-width:0;overflow-wrap:anywhere}.n b{font-weight:600}.n small{display:block;color:var(--muted);font:500 11px/15px var(--mono)}
.m{max-width:170px;text-align:right}
.ld-q{display:flex;align-items:center;gap:8px;height:36px;padding:0 10px;border-radius:10px;background:color-mix(in srgb,var(--ink) 6%,transparent);color:var(--muted)}
.ld-q:focus-within{box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--ink) 55%,transparent)}
.ld-q input{flex:1;min-width:0;height:100%;padding:0;border:0;background:none;color:var(--ink);font:400 13px var(--body);outline:none}
.ld-q input::placeholder{color:var(--muted)}
.ld-g{border-top:1px solid var(--line)}
.ld-g + .ld-g{margin-top:-12px}
.ld-b{display:flex;align-items:center;gap:8px;width:100%;min-height:44px;padding:0;border:0;background:none;color:var(--ink);font:400 13px/1.3 var(--body);text-align:left;cursor:pointer}
.ld-b:disabled{cursor:default}
.ld-b b{flex:none;font-weight:600}.ld-b .ap-num{flex:none;color:var(--muted)}
.ld-b .by{flex:1;min-width:0;overflow:hidden;color:var(--muted);font-size:12px;text-align:right;text-overflow:ellipsis;white-space:nowrap}
.ld-b:focus-visible{outline:2px solid var(--on);outline-offset:1px}
.cv{flex:none;color:var(--muted);transition:transform .28s cubic-bezier(.2,.8,.2,1),opacity .2s var(--ease)}
.ld-b[aria-expanded="true"] .cv{transform:rotate(180deg)}
.ld-b:disabled .cv{opacity:0}
.ld-x{display:grid;grid-template-rows:0fr;opacity:0;transition:grid-template-rows .3s cubic-bezier(.2,.8,.2,1),opacity .24s var(--ease)}
.ld-x.is-open{grid-template-rows:1fr;opacity:1}
.ld-x > div{display:grid;gap:12px;overflow:hidden;visibility:hidden;transition:visibility 0s .3s}
.ld-x.is-open > div{visibility:visible;transition-delay:0s}
.ld-x > div::after{content:"";height:4px}
.ld-p h4{display:flex;gap:6px;padding-bottom:4px;color:var(--muted);font:600 12px/16px var(--body)}
.ld-p li{display:flex;align-items:baseline;gap:10px;padding:4px 0;font-size:13px;line-height:18px}
.ld-p .n{flex:1}
.ld-p li.bad .m{color:var(--warn)}
.ld-p .m[data-state="needs-auth"]{color:var(--lock)}.ld-p .m[data-state="failed"]{color:var(--bad)}
.ld-e{display:grid;gap:8px;justify-items:start;font-size:13px;line-height:1.45}.ld-e p{color:var(--muted)}
@media (prefers-reduced-motion:reduce){.cv,.ld-x,.ld-x > div{transition:none}}
</style>
