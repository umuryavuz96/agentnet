<script setup lang="ts">
// Search past work (agentnet-mac Sources/Screens/Feed/SearchScreen.swift): a search field over a list of three-line
// hits, the picked one in the reading pane. Notes and commits answer first, past sessions after typing stops.
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import "../pagekit/kit.css";
import PageFrame from "./PageFrame.vue";
import ReadingPane from "../pagekit/ReadingPane.vue";
import Reading from "../pagekit/Reading.vue";
import Rows from "../pagekit/Rows.vue";
import Toast from "../pagekit/Toast.vue";
import Seg from "../ui/Seg.vue";
import Empty from "../ui/Empty.vue";
import DetailRow from "../ui/DetailRow.vue";
import AnButton from "../ui/AnButton.vue";
import Icon from "../../ui/Icon.vue";
import type { MenuItem } from "../ui/menu";
import { api, toast } from "../../ui/api";
import { copy } from "../../ui/copy";
import { nextRoute } from "../router";
import { PANE } from "../pagekit/pane";
import { CATS, catOf, filesLine, inCat, label, marks, merge, word, type Cat, type Hit } from "../pagekit/search";

const q = ref(nextRoute.value.query.q ?? "");
watch(() => nextRoute.value.query.q, (v) => { if (v != null) q.value = v; });
const term = computed(() => q.value.trim());
const fts = ref<Hit[]>([]), sessions = ref<Hit[]>([]), loading = ref(false), err = ref(""), ranFor = ref(""), ms = ref<number | null>(null);
const cat = ref<"all" | Cat>("all"), picked = ref<string | null>(null);
const all = computed(() => merge(fts.value, sessions.value));
const shown = computed(() => inCat(all.value, cat.value));
const current = computed(() => shown.value.find((h) => h.id === picked.value) ?? shown.value[0] ?? null);
const segs = computed(() => CATS.map(([k, t]) => [k, k === "all" || !all.value.length ? t : `${t}  ${inCat(all.value, k).length}`] as const));
const icon = (h: Hit) => ({ note: "file-text", commit: "git-commit-horizontal", session: "history" })[catOf(h)] as "history";

let timers: ReturnType<typeof setTimeout>[] = [], run = 0, cassOn = true;
type Found = { hits?: Hit[]; ms?: number; cass?: boolean };
const search = (t: string, sources: string) => api<Found>(`v1/panel/trails/search?q=${encodeURIComponent(t)}&limit=20&sources=${sources}`);
watch(term, (t) => {
  timers.forEach(clearTimeout); const n = ++run; err.value = "";
  if (t.length < 3) { fts.value = []; sessions.value = []; loading.value = false; ms.value = null; return; }
  loading.value = true;
  timers = [setTimeout(async () => {
    try { const r = await search(t, "fts"); if (n !== run) return; fts.value = r.hits ?? []; ms.value = r.ms ?? null; sessions.value = sessions.value.filter(() => ranFor.value === t); ranFor.value = t; }
    catch (e) { if (n !== run) return; err.value = (e as Error).message; fts.value = []; }
    loading.value = false;
  }, 200), setTimeout(async () => {
    if (!cassOn) return;
    try { const r = await search(t, "cass"); if (n !== run) return; if (r.cass === false) cassOn = false; sessions.value = r.hits ?? []; ranFor.value = t; } catch { /* sessions are extra: notes and commits still show */ }
  }, 600)];
}, { immediate: true });
onBeforeUnmount(() => { timers.forEach(clearTimeout); run++; });

const input = ref<HTMLInputElement | null>(null);
onMounted(() => input.value?.focus({ preventScroll: true }));
const list = ref<{ move: (k: string) => void } | null>(null);
function onField(e: KeyboardEvent) {
  if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); list.value?.move(e.key); }
  else if (e.key === "Escape" && q.value) { e.preventDefault(); q.value = ""; }
}
async function put(text: string) { toast((await copy(text)) ? "Copied" : "Could not copy"); }
function menu(h: Hit): MenuItem[] {
  const out: MenuItem[] = [];
  if (h.commit) out.push({ label: "Copy Commit", icon: "copy", run: () => void put(h.commit) });
  if (h.repo) out.push({ label: "Copy Repo Path", run: () => void put(h.repo) });
  if (h.files?.length) out.push({ label: "Copy File Paths", run: () => void put(h.files.join("\n")) });
  out.push({ label: "Copy Snippet", run: () => void put(h.snippet || h.title) });
  return out;
}
</script>

<template>
  <PageFrame title="Search">
    <template #summary>
      <template v-if="term.length >= 3"><b class="an-num">{{ loading && !all.length ? "searching" : all.length }}</b><template v-if="!(loading && !all.length)"> hit{{ all.length === 1 ? "" : "s" }}<template v-if="ms != null"> · {{ Math.round(ms) }} ms</template></template></template>
      <template v-else>Find what the agents already did</template>
    </template>
    <template #actions><Seg v-model="cat" :items="segs" label="Kind" /></template>
    <ReadingPane :spec="PANE.search">
      <label class="field an-glass"><Icon name="search" :size="14" /><input ref="input" v-model="q" type="text" placeholder="Search notes, commits and past sessions" aria-label="Search notes, commits and past sessions" autocomplete="off" spellcheck="false" @keydown="onField" />
        <button v-if="q" type="button" aria-label="Clear" @click="q = ''; input?.focus()"><Icon name="circle-x" :size="14" /></button></label>
      <div class="an-k-list an-glass">
        <Rows ref="list" label="Hits" :rows="shown" :row-key="(h: Hit) => h.id" :selected="current?.id ?? null" :row-menu="menu" @update:selected="picked = $event">
          <template #default="{ row }">
            <div class="top"><Icon :name="icon(row)" :size="12" /><b>{{ row.agent || row.title }}</b><span class="chip">{{ word(row) }}</span><span class="end an-k-mono">{{ row.commit?.slice(0, 7) }}</span><span class="date an-k-mono">{{ row.date }}</span></div>
            <p class="snip"><template v-for="(m, i) in marks(row.snippet || row.title, ranFor)" :key="i"><mark v-if="m.m">{{ m.t }}</mark><template v-else>{{ m.t }}</template></template></p>
            <p v-if="row.files?.length" class="files an-k-mono">{{ filesLine(row.files) }}</p>
          </template>
          <template #empty>
            <Empty icon="search" :title="term.length < 3 ? 'Type at least 3 characters' : loading ? 'Searching' : err || `Nothing found for “${term}”`" hint="Decision notes, commits and past sessions. A hit may be stale: open the file to check." />
          </template>
        </Rows>
      </div>
      <template #pane>
        <Reading v-if="current" :key="current.id">
          <template #head><span class="an-k-grow">{{ label(current) }}</span><span>{{ current.date }}</span></template>
          <h2 class="an-k-title">{{ current.agent ? `${current.agent}: ${current.title}` : current.title }}</h2>
          <p v-if="current.snippet" class="an-k-body">{{ current.snippet }}</p>
          <div v-if="current.files?.length" class="paths"><span class="an-k-dim">Files that still exist</span><code v-for="f in current.files.slice(0, 4)" :key="f">{{ f }}</code><span v-if="current.files.length > 4" class="an-k-dim">and {{ current.files.length - 4 }} more</span></div>
          <div>
            <DetailRow v-if="current.repo" label="Repo">{{ current.repo }}</DetailRow>
            <DetailRow v-if="current.checkpoint" label="Checkpoint">{{ current.checkpoint }}</DetailRow>
            <DetailRow v-if="current.job" label="Job">{{ current.job }}</DetailRow>
          </div>
          <template #foot>
            <div class="an-k-row">
              <AnButton class="an-k-grow" kind="primary" icon="copy" :disabled="!current.repo" @click="put(current.repo)">Copy repo path</AnButton>
              <AnButton v-if="current.commit" @click="put(current.commit)">Copy commit</AnButton>
            </div>
          </template>
        </Reading>
        <Reading v-else><p class="an-k-muted">Pick a hit to see it here.</p></Reading>
      </template>
    </ReadingPane>
    <Toast />
  </PageFrame>
</template>

<style scoped>
.field{display:flex;align-items:center;gap:8px;flex:none;height:30px;padding:0 10px;border-radius:var(--an-radius-small);color:var(--an-muted)}
.field:focus-within{outline:2px solid var(--an-sel);outline-offset:0}
.field input{flex:1;min-width:0;height:100%;border:0;outline:0;background:none;color:var(--an-ink);font:var(--an-font-cell)}
.field input:focus-visible{outline:0}
.field button{display:inline-flex;padding:4px;border:0;background:none;color:var(--an-muted);cursor:pointer}
.top{display:flex;align-items:center;gap:8px;min-width:0;font:var(--an-font-cell);color:var(--an-muted)}
.top b{font-weight:600;color:var(--an-ink);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.chip{padding:1px 7px;border-radius:999px;background:var(--an-ink-8);font:var(--an-font-chip)}
.end{margin-left:auto;font-size:var(--an-text-fine)}
.date{font-size:var(--an-text-aux)}
.snip{display:-webkit-box;margin:4px 0 0;padding-left:20px;overflow:hidden;-webkit-box-orient:vertical;-webkit-line-clamp:2;font:var(--an-font-small);overflow-wrap:anywhere}
.snip mark{background:var(--an-soft-pend);color:inherit;border-radius:3px}
.files{margin:4px 0 0;padding-left:20px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:var(--an-text-fine);color:var(--an-muted)}
.paths{display:flex;flex-direction:column;align-items:flex-start;gap:6px}
code{padding:3px 8px;border-radius:6px;background:var(--an-ink-8);font:var(--an-font-chip);overflow-wrap:anywhere}
</style>
