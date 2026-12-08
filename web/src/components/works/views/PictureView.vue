<script setup lang="ts">
// The Design tab (design page 10, S15; the owner's Pages board). Two levels: the coverage row of the tracked frames
// (CoverageRow), then the frames by page of the design file (PagesMap); then one frame
// with its boxes (PictureFrame, S16 and S17), or the sheet that chooses the frames (FramesSheet). A work with one frame opens on
// it. A link to a page suggests its frames and waits for "Track all" or "Choose". A screenshot pasted here (or added) becomes a frame marked from its pixels. An agent adds frames
// with work_draft link. No per cent before a compare. The level switch is one paint, with no fade: a fade out before a fade in left the body blank. The bar over the frames
// adds frames and reads the design again; a work with links (design.flows) also switches Pages (PagesMap, the default) or Flow (FlowMap).
import { computed, ref, watch } from "vue";
import Icon from "../../../ui/Icon.vue";
import { api, toast, url } from "../../../ui/api";
import { flip, groupFrames, keepLayout, layoutOf, openLevel, pendingSuggestion, type FrameAnswer, type Layout, type MixKey, type OverviewAnswer } from "../../../works/pictures";
import CoverageRow from "../CoverageRow.vue";
import Tile from "../Tile.vue";
import PictureFrame from "./PictureFrame.vue";
import FramesSheet from "../FramesSheet.vue";
import FlowMap from "./FlowMap.vue";
import PagesMap from "./PagesMap.vue";
import { setFrame, up } from "../../../works/panel";
import { route } from "../../../router";
import type { ViewProps, ViewSay } from "./registry";

const props = defineProps<ViewProps>();
const emit = defineEmits<{ say: [ViewSay] }>();
const o = ref<OverviewAnswer | null>(null), failed = ref(false);
// the open level (a frame, or "add" for the sheet) is in the address (works/panel.ts), so Back leaves it; `only` is the one frame a one-frame work opens on
const only = ref<number | null>(null);
const pid = computed(() => { const p = Number(route.value.query.wframe) || only.value; return o.value?.frames.some((f) => f.id === p) ? p : null; });
const allFrames = () => { if (route.value.query.wframe) up(); only.value = null; };
// the reads asked, and the newest one on screen: an answer newer than the screen is applied even when a newer read is open,
// so `await load()` ends on data at least as new as its own read (saved() leaves the sheet then)
let asked = 0, applied = 0, first = true;
async function load() {
  const n = ++asked;
  if (!o.value) failed.value = false; // a new first read shows loading, not the last error (api's deadline bounds it)
  try {
    const r = await api<OverviewAnswer>(`v1/panel/works/${props.workId}/pictures`);
    if (n <= applied) return;
    applied = n; o.value = r;
    if (n === asked) failed.value = false;
    if (first) { first = false; only.value = openLevel(r).frame; }
  } catch { if (n === asked) failed.value = true; }
}

const shown = computed(() => (o.value ? o.value.frames.filter((f) => f.membership.state === "tracked") : []));
// the frames being read: shown until every tracked frame has its boxes; a change of the work reads it again (props.rev)
const progress = computed(() => { const r = o.value?.read; return r && r.n < r.of ? r : null; });
const adding = computed(() => route.value.query.wframe === "add");
const level = computed(() => (!o.value ? (failed.value ? "failed" : "load") : adding.value ? "add" : pid.value !== null ? "frame" : o.value.frames.length ? "frames" : "empty"));
const groups = computed(() => groupFrames(o.value?.frames ?? []));
const pend = computed(() => pendingSuggestion(o.value?.frames ?? []));
// the legend's states that are off: the frames that hold one are hidden in place
const off = ref<Set<MixKey>>(new Set());
const hm = (t: number) => new Date(t).toTimeString().slice(0, 5);
// the footer: when the design was read last (the newest version of a tracked frame). No build is stored with a read, so no sha.
watch(o, (v) => { const t = Math.max(0, ...(v?.frames ?? []).map((f) => f.version.at)); emit("say", { foot: t ? "Design read" : null, at: t ? hm(t) : null }); });

// "Track all" on the Suggested tile
async function track(ids: number[]) {
  try { o.value = { ...(await api<OverviewAnswer>(`v1/panel/works/${props.workId}/pictures`, { body: { track: ids, state: "tracked" } })), note: o.value?.note ?? null }; applied = asked; }
  catch (e) { toast((e as Error).message); }
}
// the sheet sent its ticks: show the work as it is now, then leave the sheet
async function saved() { await load(); allFrames(); }

// the Flow layout: only a work with links has it; the tab opens on Pages, and the owner's pick stays for the work
const layout = ref<Layout>("pages");
const pick = (v: Layout) => { layout.value = v; keepLayout(props.workId, v); };
const flows = computed(() => o.value?.flows ?? []);
const inFlow = computed(() => !!flows.value.length && layout.value === "flow");
const number = computed(() => groups.value[0]?.number ?? new Map<number, number>());
const addFrames = () => setFrame("add");
// only a frame with a design file behind it can be read again
const readable = computed(() => shown.value.filter((f) => f.boxOrigin === "tree"));
const reading = ref(false);
async function readAgain() {
  reading.value = true;
  try { for (const f of readable.value) await api(`v1/panel/works/${props.workId}/pictures/${f.id}/compare`, { method: "POST" }); await load(); }
  catch (e) { toast((e as Error).message); }
  reading.value = false;
}

// a pasted or chosen screenshot becomes a frame of this work
const file = ref<HTMLInputElement | null>(null), sending = ref(false);
async function upload(f: File) {
  sending.value = true;
  try {
    const r = await fetch(url(`v1/panel/works/${props.workId}/pictures`), { method: "POST", headers: { "Content-Type": f.type || "image/png" }, body: f });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error((j as { detail?: string }).detail ?? `HTTP ${r.status}`);
    await load();
    setFrame((j as FrameAnswer).picture.id);
  } catch (e) { toast(`Could not add the screenshot: ${(e as Error).message}`); }
  sending.value = false;
}
function paste(e: ClipboardEvent) {
  const f = [...(e.clipboardData?.files ?? [])].find((x) => x.type.startsWith("image/"));
  if (f) { e.preventDefault(); void upload(f); }
}
watch(() => props.workId, () => { o.value = null; only.value = null; first = true; off.value = new Set(); layout.value = layoutOf(props.workId); applied = asked; void load(); }, { immediate: true });
watch(() => props.rev, () => void load());
function chosen(e: Event) { const f = (e.target as HTMLInputElement).files?.[0]; if (f) void upload(f); (e.target as HTMLInputElement).value = ""; }
</script>

<template>
  <div :class="['pv', { fill: level === 'frames' || level === 'frame' || level === 'add' }]" data-tiles tabindex="-1" aria-label="Design" @paste="paste">
    <input ref="file" type="file" accept="image/png,image/jpeg,image/gif,image/webp" hidden @change="chosen" />
    <div v-if="level === 'load'" key="load" class="sk-grid" aria-busy="true" aria-label="Loading">
      <section class="sk-t"><i class="sk-skl" style="width:40%" /><i class="sk-skl" style="height:28px;width:30%" /><i class="sk-skl" /></section>
      <section class="sk-t"><i class="sk-skl" style="width:20%" /><div class="pv-grid"><span v-for="n in 4" :key="n" class="pv-img pv-sk" /></div></section>
    </div>

    <div v-else-if="level === 'failed'" key="failed" class="sk-grid" role="alert">
      <Tile label="Design" tone="red">
        <p class="sk-big">Could not read the design of this work.</p>
        <div class="sk-acts"><button type="button" class="sk-bn go" @click="load">Try again<kbd>↩</kbd></button></div>
      </Tile>
    </div>

    <div v-else-if="level === 'empty'" key="empty" class="sk-grid">
      <Tile label="Design">
        <p class="sk-big">No design in this work yet</p>
        <p class="sk-nil">Ask the agent to link the frames (it uses <code>work_draft link</code>), link a design frame in the chat, or paste a screenshot here (<code>⌘ V</code>). A screenshot is marked from its pixels; its boxes are approximate.</p>
        <div class="sk-acts"><button type="button" class="sk-bn go" :disabled="sending" @click="file?.click()">Add a screenshot<kbd>↩</kbd></button><button v-if="o!.removed" type="button" class="sk-bn" @click="addFrames">Add frames</button></div>
        <p v-if="failed || o?.note" class="sk-nil">{{ o?.note ?? "Could not read the design of this work. It tries again on the next change." }}</p>
      </Tile>
    </div>

    <FramesSheet v-else-if="level === 'add'" key="add" :work-id="workId" :rev="rev" @back="allFrames" @saved="saved" />

    <PictureFrame v-else-if="level === 'frame'" key="frame" :work-id="workId" :pid="pid!" :rev="rev" :frames="shown.some((f) => f.id === pid) ? shown : o!.frames.filter((f) => f.id === pid)" @back="allFrames" @open="setFrame($event)" />

    <div v-else key="frames" class="sk-grid">
      <div v-if="progress" class="pv-read" role="status">
        <span>{{ progress.n }}/{{ progress.of }} frames read<template v-if="progress.failed">, {{ progress.failed }} failed</template></span>
        <progress :value="progress.n" :max="progress.of" :aria-label="`${progress.n} of ${progress.of} frames read`" />
      </div>
      <div class="pv-bar">
        <div v-if="flows.length" class="sk-seg sm" role="group" aria-label="Lay out the frames">
          <button type="button" :class="{ cur: layout === 'pages' }" :aria-pressed="layout === 'pages'" @click="pick('pages')">Pages</button>
          <button type="button" :class="{ cur: layout === 'flow' }" :aria-pressed="layout === 'flow'" @click="pick('flow')">Flow</button>
        </div>
        <button type="button" class="sk-bn pv-addf" :disabled="sending" @click="addFrames"><Icon name="plus" :size="13" />Add frames</button>
        <button v-if="readable.length" type="button" class="sk-ib" aria-label="Compare all frames again now" title="Compare all frames again now" :disabled="reading" @click="readAgain"><Icon name="refresh-cw" :size="14" /></button>
      </div>
      <CoverageRow class="pv-cov" :counts="o!.counts" :percent="o!.percent" :frames="o!.compared" :off="off" group="Show or hide frames by what they hold" @toggle="off = flip(off, $event)" />
      <p v-if="o!.note" class="sk-nil pv-note">{{ o!.note }}</p>
      <Tile v-if="pend" label="Suggested" :count="pend.count" tone="amber">
        <p class="sk-big sm">{{ pend.reason }}. Track them in this work?</p>
        <div class="sk-acts">
          <button type="button" class="sk-bn go" @click="track(pend.ids)">Track all<kbd>↩</kbd></button>
          <button type="button" class="sk-bn" @click="addFrames">Choose</button>
        </div>
      </Tile>
      <FlowMap v-if="inFlow" :key="workId" :frames="o!.frames" :flows="flows" :number="number" :off="off" @open="setFrame($event)" />
      <PagesMap v-else :key="`p${workId}`" :frames="o!.frames" :flows="flows" :off="off" @open="setFrame($event)" />
      <button type="button" class="sk-more pv-add" :disabled="sending" @click="file?.click()"><Icon name="plus" :size="13" />Add a screenshot (or paste one)</button>
    </div>
  </div>
</template>

<style scoped>
.pv{display:grid;min-width:0;outline:none}
/* the Flow map, the Pages layout and one frame's columns fill the panel down to its footer, and scroll inside */
.pv.fill{grid-template-rows:minmax(0,1fr);min-height:0}
.pv.fill > .sk-grid{display:flex;flex-direction:column;min-height:0}
.pv.fill > .sk-grid > :not(.flm,.pgm,.pf-two){flex:none}
.pv-bar{grid-column:1 / -1;display:flex;align-items:center;gap:8px;min-width:0}
.pv-bar .sk-seg button{padding:0 16px}
.pv-addf{margin-left:auto}
.pv-cov,.pv-note{grid-column:1 / -1}
.pv-read{grid-column:1 / -1;display:flex;align-items:center;gap:10px;min-width:0;font-size:12.5px;color:var(--muted);font-variant-numeric:tabular-nums}
.pv-read progress{flex:1;min-width:0;height:4px;appearance:none;border:0;border-radius:2px;overflow:hidden;background:color-mix(in srgb,var(--ink) 12%,transparent)}
.pv-read progress::-webkit-progress-bar{background:transparent}
.pv-read progress::-webkit-progress-value{background:var(--sel)}
.pv-note{color:var(--pend)}
.pv-grid{margin:0;display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}
.pv-img{display:block;width:100%;aspect-ratio:1 / 1;border-radius:8px;background:color-mix(in srgb,var(--ink) 8%,transparent)}
.pv-sk{animation:pv-sk 1.4s ease-in-out infinite}
@keyframes pv-sk{50%{opacity:.5}}
.pv-add{display:inline-flex;align-items:center;gap:6px;padding:2px 4px}
@media (prefers-reduced-motion:reduce){.pv-sk{animation:none}}
</style>
