<script setup lang="ts">
// Search past work (design file "Search"): the kinds with their counts in the page head, the search bar, the hits, and the
// picked hit in the pane at the right (a half sheet on a phone). Data: GET v1/panel/trails/search, notes and commits first
// (fts), past sessions (cass) after typing stops. Kinds, merging and word marks: next/pagekit/search.ts.
import BasePage from "../next/pagekit/BasePage.vue";
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import Icon from "../ui/Icon.vue";
import Seg from "../next/ui/Seg.vue";
import AgentRef from "../next/pagekit/AgentRef.vue";
import { CATS, inCat, label, marks, merge, repoName, type Cat, type Hit } from "../next/pagekit/search";
import { listKeys } from "../next/pagekit/listKeys";
import { vMore } from "../next/pagekit/more";
import { openAgent } from "../next/pagekit/open";
import { net, useAgentnet } from "../net";
import { route } from "../router";
import { toast, url } from "../ui/api";

const stop = useAgentnet();
onUnmounted(stop);

const q = ref(typeof route.value.query.q === "string" ? route.value.query.q : "");
const fts = ref<Hit[]>([]), loading = ref(false), err = ref(""), ranFor = ref(""), ms = ref<number | null>(null);
const sessions = ref<Hit[]>([]), sLoading = ref(false), sFor = ref(""), sMs = ref<number | null>(null);
const cat = ref<"all" | Cat>("all");
const sel = ref<string | null>(null), sheet = ref(false), allFiles = ref(false);
const input = ref<HTMLInputElement | null>(null);
const term = computed(() => q.value.trim());
const searching = computed(() => term.value.length > 0);
const short = computed(() => term.value.length < 3);
const all = computed(() => (short.value ? [] : merge(fts.value, sessions.value)));
const rows = computed(() => inCat(all.value, cat.value));
const picked = computed(() => rows.value.find((h) => h.id === sel.value) ?? null);
const cats = computed(() => CATS.map(([id, l]) => [id, !all.value.length ? l : `${l} ${id === "session" && sLoading.value ? "…" : inCat(all.value, id).length}`] as const));
const first = () => { sel.value = rows.value[0]?.id ?? null; };
watch(rows, () => { if (!picked.value) { first(); sheet.value = false; } });
const det = ref<HTMLElement | null>(null);
watch(sel, () => { allFiles.value = false; void nextTick(() => det.value?.scrollTo({ top: 0 })); });

let timer: ReturnType<typeof setTimeout> | undefined, timer2: ReturnType<typeof setTimeout> | undefined, ctl: AbortController | null = null, ctl2: AbortController | null = null;
let cassOn = true;
async function runSessions(text: string) {
  if (!cassOn) { sLoading.value = false; return; }
  ctl2?.abort(); ctl2 = new AbortController(); sLoading.value = true;
  const t0 = performance.now();
  try {
    const r = await fetch(url(`v1/panel/trails/search?q=${encodeURIComponent(text)}&limit=20&sources=cass`), { signal: ctl2.signal });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const j = await r.json() as { hits?: Hit[]; cass?: boolean };
    if (j.cass === false) cassOn = false; // cass is not installed on this server: stop asking
    sessions.value = j.hits ?? []; sFor.value = text; sMs.value = performance.now() - t0; sLoading.value = false;
  } catch (e) { if ((e as Error).name !== "AbortError") { sessions.value = []; sLoading.value = false; } }
}
function stopSessions() { clearTimeout(timer2); ctl2?.abort(); sLoading.value = false; }
async function run(text: string) {
  ctl?.abort(); ctl = new AbortController(); loading.value = true; err.value = "";
  try {
    const r = await fetch(url(`v1/panel/trails/search?q=${encodeURIComponent(text)}&limit=20&sources=fts`), { signal: ctl.signal });
    if (!r.ok) throw new Error(r.status === 404 ? "Search is not available on this server yet" : `HTTP ${r.status}`);
    const j = await r.json() as { hits?: Hit[]; ms?: number };
    if (sFor.value !== text) sessions.value = []; // sessions of earlier words go; this word's come after
    fts.value = j.hits ?? []; ms.value = j.ms ?? null; ranFor.value = text; loading.value = false;
    first(); sheet.value = false;
  } catch (e) {
    if ((e as Error).name === "AbortError") return; // a newer request owns the loading state
    err.value = (e as Error).message; loading.value = false;
  }
}
watch(term, (t) => {
  clearTimeout(timer); stopSessions();
  if (t.length < 3) { ctl?.abort(); loading.value = false; err.value = ""; sessions.value = []; sel.value = null; sheet.value = false; if (!t) { fts.value = []; ranFor.value = ""; sFor.value = ""; } return; }
  loading.value = true; timer = setTimeout(() => run(t), 150);
  if (cassOn) { timer2 = setTimeout(() => runSessions(t), 400); sLoading.value = true; }
}, { immediate: true });
onUnmounted(() => { clearTimeout(timer); stopSessions(); ctl?.abort(); });

function dateAgo(d: string) {
  const t = Date.parse(d + (d.length === 10 ? "T12:00:00" : "")); if (Number.isNaN(t)) return d;
  const days = Math.round((net.now - t) / 86_400_000);
  return days <= 0 ? "today" : days === 1 ? "yesterday" : days < 31 ? `${days} d ago` : d;
}
const secs = (n: number | null) => (n == null ? "" : n < 1000 ? `${Math.round(n)} ms` : `${(n / 1000).toFixed(1)} s`);
const sessionsNote = computed(() => (!sLoading.value && sFor.value === ranFor.value && !all.value.some((h) => h.kind === "cass") && cassOn && ranFor.value ? `Past sessions: no match for "${ranFor.value}" (searched in ${secs(sMs.value)})` : ""));

// keyboard: the arrows move the pick while the words keep the focus
function pick(id: string) { sel.value = id; sheet.value = true; }
function move(d: number) {
  if (!rows.value.length) return;
  const i = rows.value.findIndex((h) => h.id === sel.value);
  sel.value = rows.value[(i + d + rows.value.length) % rows.value.length]!.id;
  void nextTick(() => document.querySelector(".sr .sx-r.cur")?.scrollIntoView({ block: "nearest" }));
}
function onKey(e: KeyboardEvent) {
  if (e.key === "ArrowDown") { e.preventDefault(); move(1); }
  else if (e.key === "ArrowUp") { e.preventDefault(); move(-1); }
  else if (e.key === "Escape") { e.preventDefault(); if (sheet.value && matchMedia("(max-width:760px)").matches) sheet.value = false; else if (q.value) q.value = ""; else input.value?.blur(); }
}
function onGlobal(e: KeyboardEvent) { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k" && e.shiftKey) { e.preventDefault(); input.value?.focus(); input.value?.select(); } }
onMounted(() => { input.value?.focus({ preventScroll: true }); addEventListener("keydown", onGlobal); });
onUnmounted(() => removeEventListener("keydown", onGlobal));

async function copy(t: string) { try { await navigator.clipboard.writeText(t); toast("Copied"); } catch { toast("Could not copy"); } }
</script>

<template>
  <BasePage class="sr" title="Search">
    <template #actions>
<Seg v-model="cat" class="cats" :items="cats" label="Kind" fill />
    </template>
    <div class="pg-q" :class="{ busy: loading }" role="search">
      <Icon name="search" :size="14" />
      <input ref="input" v-model="q" type="text" role="combobox" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search"
        placeholder="Search agent notes, commits and past sessions" aria-label="Search agent notes, commits and past sessions"
        aria-controls="hits" :aria-expanded="rows.length > 0" @keydown="onKey" />
      <button v-if="q" type="button" class="clr" aria-label="Clear search" @click="q = ''; input?.focus()"><Icon name="circle-x" :size="15" /></button>
      <i class="line" aria-hidden="true" />
    </div>

    <div class="sx-split">
      <div v-more id="hits" class="sx-card sx-fill" :class="{ stale: loading && ranFor !== term }" role="listbox" aria-label="Results" aria-live="polite" @keydown="listKeys">
        <p v-if="!searching" class="msg"><b>Find what the agents already did</b><span>Decision notes, commits and past sessions. Type at least 3 characters.</span><a href="#/activity">Watch what the network is doing now</a></p>
        <p v-else-if="short" class="msg"><span>Type at least 3 characters.</span></p>
        <p v-else-if="err" class="msg bad" role="alert"><b>Search failed</b><span>{{ err }}</span><button type="button" class="sx-b" @click="run(term)">Try again</button></p>
        <p v-else-if="loading && !rows.length" class="msg" role="status"><Icon name="loader" :size="20" class="spin" /><span>Searching…</span></p>
        <template v-else>
          <button v-for="h in rows" :key="h.id" type="button" role="option" class="sx-r pg-hit tab" :class="{ cur: sel === h.id }" :aria-selected="sel === h.id" :tabindex="sel === h.id ? 0 : -1" :title="h.title" @click="pick(h.id)">
            <span class="hd">
              <AgentRef v-if="h.agent" :name="h.agent" flat />
              <span class="soft">{{ label(h) }}</span>
              <span v-if="h.repo || h.commit" class="soft clip">{{ [repoName(h.repo), h.commit.slice(0, 7)].filter(Boolean).join(" · ") }}</span>
              <span class="grow" /><span class="pg-m d" :title="dateAgo(h.date)">{{ h.date.slice(0, 10) }}</span>
            </span>
            <span class="sn"><template v-for="(p, j) in marks(h.snippet || h.title, ranFor)" :key="j"><mark v-if="p.m">{{ p.t }}</mark><template v-else>{{ p.t }}</template></template></span>
            <span v-if="h.files.length" class="files"><span v-for="f in h.files.slice(0, 4)" :key="f" class="chip" :title="f">{{ f }}</span><span v-if="h.files.length > 4" class="plus">+{{ h.files.length - 4 }} more</span></span>
          </button>
          <p v-if="!rows.length && ranFor === term && !sLoading" class="msg"><b>Nothing found for "{{ term }}"</b><span>Try another word, a file name or an agent name.</span></p>
          <p v-if="sLoading" class="sess" role="status"><Icon name="loader" :size="14" class="spin" />Searching past sessions…</p>
        </template>
      </div>

      <section ref="det" class="sx-det" :class="{ open: sheet && !!picked }" :aria-label="picked ? 'Result: ' + picked.title : 'Result'">
        <template v-if="picked">
          <button type="button" class="sx-b ico close" aria-label="Close" @click="sheet = false"><Icon name="x" :size="14" /></button>
          <div class="hd">
            <AgentRef v-if="picked.agent" :name="picked.agent" /><span v-else class="soft">{{ label(picked) }}</span>
            <span class="grow" /><span class="pg-m d">{{ picked.date.slice(0, 10) }}</span>
          </div>
          <h3><template v-for="(p, j) in marks(picked.title, ranFor)" :key="j"><mark v-if="p.m">{{ p.t }}</mark><template v-else>{{ p.t }}</template></template></h3>
          <p v-if="picked.snippet" class="tx"><template v-for="(p, j) in marks(picked.snippet, ranFor)" :key="j"><mark v-if="p.m">{{ p.t }}</mark><template v-else>{{ p.t }}</template></template></p>
          <dl class="kv">
            <dt>Kind</dt><dd>{{ label(picked) }}</dd>
            <dt>Agent</dt><dd>{{ picked.agent || "not recorded" }}</dd>
            <dt>Project</dt><dd :title="picked.repo">{{ repoName(picked.repo) || "not recorded" }}</dd>
            <dt>Date</dt><dd>{{ dateAgo(picked.date) }}</dd>
            <template v-if="picked.commit"><dt>Commit</dt><dd class="mono">{{ picked.commit }}</dd></template>
            <template v-if="picked.checkpoint"><dt>Checkpoint</dt><dd class="mono">{{ picked.checkpoint }}</dd></template>
          </dl>
          <template v-if="picked.files.length">
            <span class="lbl">Files</span>
            <div class="files"><span v-for="f in allFiles ? picked.files : picked.files.slice(0, 4)" :key="f" class="chip wrap">{{ f }}</span><button v-if="!allFiles && picked.files.length > 4" type="button" class="plus" @click="allFiles = true">+{{ picked.files.length - 4 }} more</button></div>
          </template>
          <div v-if="picked.agent || picked.commit" class="btns">
            <button v-if="picked.agent" type="button" class="sx-b pri grow" @click="openAgent(picked.agent)">Open {{ picked.agent }}</button>
            <button v-if="picked.commit" type="button" class="sx-b" :class="{ grow: !picked.agent }" @click="copy(picked.commit)"><Icon name="copy" :size="14" />Copy commit</button>
          </div>
          <p class="soft">Past work can be stale: check the files before acting on it.</p>
        </template>
        <p v-else class="msg">Pick a hit to see it here.</p>
      </section>
    </div>
    <p class="sx-foot">
      <template v-if="ms != null && !short"><span>Notes and commits in <span class="mono">{{ secs(ms) }}</span></span><span v-if="sLoading">sessions …</span><span v-else-if="sessionsNote">{{ sessionsNote }}</span><span v-else-if="sMs != null">sessions in <span class="mono">{{ secs(sMs) }}</span></span></template>
    </p>
  </BasePage>
</template>

<style scoped>
/* the lower fade shows only while the list has more below */
.cats{width:420px;max-width:100%}
.cats :deep(button){font-variant-numeric:tabular-nums}
.pg-q{position:relative;overflow:hidden;font-family:var(--an-sans)}
.clr{display:grid;place-items:center;width:28px;height:28px;margin-right:-4px;padding:0;border:0;border-radius:50%;background:none;color:var(--an-sx-soft);cursor:pointer}.clr:hover{color:var(--an-ink)}
.line{position:absolute;left:0;bottom:0;width:100%;height:2px;background:linear-gradient(90deg,transparent,var(--an-sel),transparent);transform:translateX(-100%);opacity:0}
.busy .line{opacity:1;animation:sweep 1s linear infinite}@keyframes sweep{to{transform:translateX(100%)}}
.sx-fill{transition:opacity var(--an-dur-hover)}.stale{opacity:.6}
.sx-r.pg-hit{width:100%;font-family:var(--an-sans);content-visibility:auto;contain-intrinsic-size:auto 106px}
.sx-r.pg-hit:focus-visible{outline:2px solid var(--an-sel);outline-offset:-2px}
.hd{display:flex;align-items:center;gap:8px;min-width:0}
.soft{margin:0;font:var(--an-font-sx-sub);color:var(--an-sx-soft)}
.sn{overflow-wrap:anywhere}
.files{display:flex;flex-wrap:wrap;gap:6px;align-items:center;min-width:0}
.sx .files .chip{overflow:hidden;display:block;text-overflow:ellipsis}
.sx .files .chip.wrap{white-space:normal;overflow-wrap:anywhere;line-height:1.45;border-radius:var(--an-radius-card)}
.plus{padding:0;border:0;background:none;font:var(--an-font-sx-lbl);font-weight:400;color:var(--an-sx-soft)}
button.plus{min-height:24px;cursor:pointer}button.plus:hover{color:var(--an-ink)}
mark{padding:0 1px;border-radius:3px;background:color-mix(in srgb,var(--an-pend) 30%,transparent);color:inherit}
.msg{display:grid;justify-items:center;gap:8px;margin:0;padding:40px 16px;text-align:center;font:var(--an-font-sx-v);color:var(--an-sx-soft)}
.msg b{font:var(--an-font-sx-kb);color:var(--an-ink)}.msg.bad b{color:var(--an-bad)}.msg a{font-weight:600;color:var(--an-ink);text-underline-offset:3px}
.sess{display:flex;gap:8px;align-items:center;flex:none;margin:0;padding:12px 16px;border-top:1px solid var(--an-sx-rule);font:var(--an-font-sx-sub);color:var(--an-sx-soft)}
.tx{margin:0;font:var(--an-font-reading);line-height:1.6;overflow-wrap:anywhere}
.kv{display:grid;grid-template-columns:84px minmax(0,1fr);gap:4px 12px;margin:0;font:var(--an-font-sx-v)}
.kv dt{color:var(--an-sx-soft)}.kv dd{margin:0;overflow-wrap:anywhere}.kv .mono{font:var(--an-font-sx-mono)}
.btns{display:flex;flex-wrap:wrap;gap:8px;margin-top:4px}
.btns .sx-b{height:32px;max-width:100%}
.close{display:none}
.sx-foot{margin:0;min-height:17px}
button:focus-visible,.msg a:focus-visible{outline:2px solid var(--an-sel);outline-offset:2px}
.spin{animation:rot 1s linear infinite}@keyframes rot{to{transform:rotate(360deg)}}
@media (max-width:760px){
  .sx .sx-top{display:flex}
  .sx-top .acts{width:100%;margin:0}
  .sx-top .acts .cats{width:100%;height:44px}.cats :deep(button),.cats :deep(.knob){height:44px}
  .pg-q{height:44px}.pg-q input{font:var(--an-font-body)}.clr{width:44px;height:44px;margin-right:-12px}
  .hd{flex-wrap:wrap}.hd .pg-m{margin-left:auto}.sx-r.pg-hit{padding:12px 14px}
  /* a non-modal half sheet, only after a tap; the list stays usable behind it */
  .sx-split>.sx-det{position:fixed;left:0;right:0;bottom:calc(56px + env(safe-area-inset-bottom));z-index:40;height:56dvh;max-height:none;overflow:auto;border-radius:20px 20px 0 0;box-shadow:inset 0 0 0 1px var(--an-sx-edge-2),var(--an-shadow-pop);transform:translateY(calc(100% + 80px));visibility:hidden;transition:transform var(--an-dur-fold) var(--an-ease-fold),visibility 0s var(--an-dur-fold)}
  .sx-split>.sx-det.open{transform:none;visibility:visible;transition:transform var(--an-dur-fold) var(--an-ease-fold)}
  .close{display:inline-flex;align-self:flex-end}
  .btns .sx-b,.sx-b.close{height:44px}.sx-b.close{width:44px}
  .sx:has(.sx-det.open) .sx-fill{padding-bottom:56dvh}
}
@media (prefers-reduced-motion:reduce){.spin,.busy .line{animation:none}.sx-fill,.sx-split>.sx-det,.sx-split>.sx-det.open{transition:none}}
</style>
