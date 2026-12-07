<script setup lang="ts">
// The Design tab in tiles (design page 10, S15). Two levels: a hero tile (per cent and the compare mix of the tracked frames, or
// their element count before any compare), then one tile per page of the design file with a print per frame; then one frame
// with its boxes (PictureFrame, S16 and S17). A work with one frame opens on it. A link to a page suggests its frames and waits
// for "Track all" or "Pick". A screenshot pasted here (or added) becomes a frame marked from its pixels. An agent adds frames
// with work_draft link. No per cent before a compare. The level switch is an opacity crossfade. A work with links (design.flows)
// gets a bar over the frames: Pages (the page tiles) or Flow (FlowMap), add frames, and read the design again.
import { computed, ref, watch } from "vue";
import Icon from "../../../ui/Icon.vue";
import { api, toast, url } from "../../../ui/api";
import { elementsLine, elementsOf, groupFrames, heroOf, openLevel, pendingSuggestion, printLine, two, type FrameAnswer, type OverviewAnswer } from "../../../works/pictures";
import MixBar from "../MixBar.vue";
import Tile from "../Tile.vue";
import PictureFrame from "./PictureFrame.vue";
import FlowMap from "./FlowMap.vue";
import { setFrame, up } from "../../../works/panel";
import { route } from "../../../router";
import type { ViewProps, ViewSay } from "./registry";

const props = defineProps<ViewProps>();
const emit = defineEmits<{ say: [ViewSay] }>();
const o = ref<OverviewAnswer | null>(null), failed = ref(false);
// the open frame is in the address (works/panel.ts), so Back leaves it; `only` is the one frame a one-frame work opens on
const only = ref<number | null>(null);
const pid = computed(() => { const p = Number(route.value.query.wframe) || only.value; return o.value?.frames.some((f) => f.id === p) ? p : null; });
const allFrames = () => { if (route.value.query.wframe) up(); only.value = null; };
let asked = 0, first = true;
async function load() {
  const n = ++asked;
  if (!o.value) failed.value = false; // a new first read shows loading, not the last error (api's deadline bounds it)
  try {
    const r = await api<OverviewAnswer>(`v1/panel/works/${props.workId}/pictures`);
    if (n !== asked) return;
    o.value = r; failed.value = false;
    if (first) { first = false; only.value = openLevel(r).frame; }
  } catch { if (n === asked) failed.value = true; }
}

const shown = computed(() => (o.value ? o.value.frames.filter((f) => f.membership.state === "tracked") : []));
const level = computed(() => (!o.value ? (failed.value ? "failed" : "load") : pid.value !== null ? "frame" : o.value.frames.length ? "frames" : "empty"));
const groups = computed(() => groupFrames(o.value?.frames ?? []));
const pend = computed(() => pendingSuggestion(o.value?.frames ?? []));
const elements = computed(() => shown.value.reduce((s, f) => s + elementsOf(f.counts), 0));
const hero = computed(() => (o.value ? heroOf(o.value.counts, o.value.percent) : null));
const heroLabel = computed(() => (!o.value || o.value.percent === null ? "Not compared yet" : o.value.percent >= 50 ? "Built and matching" : "Built, not matching yet"));
const hm = (t: number) => new Date(t).toTimeString().slice(0, 5);
// the footer: when the design was read last (the newest version of a tracked frame)
watch(o, (v) => { const t = Math.max(0, ...(v?.frames ?? []).map((f) => f.version.at)); emit("say", { foot: t ? `Design read at ${hm(t)}` : null }); });
const src = (u: string) => url(u.replace(/^\//, ""));

// Track all / Pick
const picking = ref(false), picked = ref<Set<number>>(new Set());
async function track(ids: number[]) {
  try { o.value = { ...(await api<OverviewAnswer>(`v1/panel/works/${props.workId}/pictures`, { body: { track: ids, state: "tracked" } })), note: o.value?.note ?? null }; picking.value = false; picked.value = new Set(); }
  catch (e) { toast((e as Error).message); }
}
function toggle(id: number) { const s = new Set(picked.value); if (s.has(id)) s.delete(id); else s.add(id); picked.value = s; }

// the Flow layout: only a work with links has it, and it opens on it
const layout = ref<"flow" | "pages">("flow");
const flows = computed(() => o.value?.flows ?? []);
const inFlow = computed(() => !!flows.value.length && layout.value === "flow");
const number = computed(() => groups.value[0]?.number ?? new Map<number, number>());
const addFrames = () => { if (pend.value) picking.value = true, layout.value = "pages"; else file.value?.click(); };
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
watch(() => props.workId, () => { o.value = null; only.value = null; first = true; picking.value = false; layout.value = "flow"; void load(); }, { immediate: true });
watch(() => props.rev, () => void load());
function chosen(e: Event) { const f = (e.target as HTMLInputElement).files?.[0]; if (f) void upload(f); (e.target as HTMLInputElement).value = ""; }
</script>

<template>
  <div :class="['pv', { fill: inFlow && level === 'frames' }]" data-tiles tabindex="-1" aria-label="Design" @paste="paste">
    <input ref="file" type="file" accept="image/png,image/jpeg,image/gif,image/webp" hidden @change="chosen" />
    <Transition name="pv-fade" mode="out-in">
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
          <div class="sk-acts"><button type="button" class="sk-bn go" :disabled="sending" @click="file?.click()">Add a screenshot<kbd>↩</kbd></button></div>
          <p v-if="failed || o?.note" class="sk-nil">{{ o?.note ?? "Could not read the design of this work. It tries again on the next change." }}</p>
        </Tile>
      </div>

      <PictureFrame v-else-if="level === 'frame'" key="frame" :work-id="workId" :pid="pid!" :rev="rev" :frames="shown.some((f) => f.id === pid) ? shown : o!.frames.filter((f) => f.id === pid)" @back="allFrames" @open="setFrame($event)" />

      <div v-else key="frames" class="sk-grid">
        <div v-if="flows.length" class="pv-bar">
          <div class="sk-seg sm" role="group" aria-label="Lay out the frames">
            <button type="button" :class="{ cur: layout === 'pages' }" :aria-pressed="layout === 'pages'" @click="layout = 'pages'">Pages</button>
            <button type="button" :class="{ cur: layout === 'flow' }" :aria-pressed="layout === 'flow'" @click="layout = 'flow'">Flow</button>
          </div>
          <button type="button" class="sk-bn pv-addf" :disabled="sending" @click="addFrames"><Icon name="plus" :size="13" />Add frames</button>
          <button v-if="readable.length" type="button" class="sk-ib" aria-label="Compare all frames again now" title="Compare all frames again now" :disabled="reading" @click="readAgain"><Icon name="refresh-cw" :size="14" /></button>
        </div>
        <Tile :label="heroLabel" :tone="hero?.tone ?? null" data-hero>
          <template #label><span class="pv-of">{{ o!.compared.n }} of {{ o!.compared.of }} {{ o!.compared.of === 1 ? "frame" : "frames" }} compared</span></template>
          <p class="pv-big"><b>{{ hero!.big }}</b><span>{{ hero!.line }}</span></p>
          <MixBar v-if="elements" :counts="o!.counts" legend />
          <p v-if="o!.note" class="sk-nil pv-note">{{ o!.note }}</p>
        </Tile>
        <Tile v-if="pend" label="Suggested" :count="pend.count" tone="amber">
          <p class="sk-big sm">{{ pend.reason }}. Track them in this work?</p>
          <div class="sk-acts">
            <template v-if="!picking">
              <button type="button" class="sk-bn go" @click="track(pend.ids)">Track all<kbd>↩</kbd></button>
              <button type="button" class="sk-bn" @click="picking = true">Pick</button>
            </template>
            <template v-else>
              <button type="button" class="sk-bn go" :disabled="!picked.size" @click="track([...picked])">Track {{ picked.size || "" }}<kbd>↩</kbd></button>
              <button type="button" class="sk-bn" @click="picking = false; picked = new Set()">Cancel</button>
            </template>
          </div>
        </Tile>
        <Tile v-for="g in (inFlow ? [] : groups)" :key="g.page?.id ?? ''" :label="g.page?.name ?? (g.frames.every((f) => f.boxOrigin !== 'tree') ? 'Screenshots' : 'Frames')" :count="g.frames.length">
          <ul class="pv-grid">
            <li v-for="f in g.frames" :key="f.id" :class="{ sug: f.membership.state === 'suggested' }">
              <button
                type="button" class="pv-print" :aria-pressed="picking && f.membership.state === 'suggested' ? picked.has(f.id) : undefined"
                :aria-label="`${two(g.number.get(f.id)!)} ${f.name}, ${printLine(f)}, ${elementsLine(elementsOf(f.counts))}`"
                @click="picking && f.membership.state === 'suggested' ? toggle(f.id) : setFrame(f.id)"
              >
                <span class="pv-img">
                  <img :src="src(f.thumbUrl)" alt="" loading="lazy" decoding="async" />
                  <i v-if="picking && f.membership.state === 'suggested'" :class="['pv-tick', { on: picked.has(f.id) }]" aria-hidden="true"><Icon v-if="picked.has(f.id)" name="check" :size="12" /></i>
                </span>
                <MixBar v-if="f.membership.state === 'tracked' && f.percent !== null" :counts="f.counts" thin />
                <span class="pv-cap">{{ f.name }}</span>
                <span :class="['pv-sub', { warn: f.changedCount }]">{{ printLine(f) }}</span>
              </button>
            </li>
          </ul>
        </Tile>
        <FlowMap v-if="inFlow" :key="workId" :frames="o!.frames" :flows="flows" :number="number" @open="setFrame($event)" />
        <button v-else type="button" class="sk-more pv-add" :disabled="sending" @click="file?.click()"><Icon name="plus" :size="13" />Add a screenshot (or paste one)</button>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.pv{display:grid;min-width:0;outline:none}
/* the Flow map fills the panel down to its footer */
.pv.fill{grid-template-rows:minmax(0,1fr);min-height:0}
.pv.fill > .sk-grid{display:flex;flex-direction:column;min-height:0}
.pv.fill > .sk-grid > :not(.flm){flex:none}
.pv-bar{grid-column:1 / -1;display:flex;align-items:center;gap:8px;min-width:0}
.pv-bar .sk-seg button{padding:0 16px}
.pv-addf{margin-left:auto}
.pv-of{margin-left:auto;font:400 12.5px/16px var(--body);color:var(--muted)}
.pv-big{display:flex;align-items:baseline;gap:12px;margin:2px 0 0}
.pv-big b{font:700 34px/1 var(--body);letter-spacing:-.5px;color:var(--ink)}
.pv-big span{font:500 13px/18px var(--body);color:var(--muted)}
.pv-note{color:var(--pend)}
.pv-grid{list-style:none;margin:0 -6px;padding:0;display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:4px}
.pv-print{display:flex;flex-direction:column;gap:8px;width:100%;padding:6px;border:0;border-radius:12px;background:transparent;color:var(--ink);text-align:left;font:inherit;cursor:pointer;transition:background-color .14s}
.pv-print:hover{background:color-mix(in srgb,var(--ink) 8%,transparent)}
.pv-print:focus-visible{outline:2px solid var(--sel);outline-offset:1px}
.pv-img{position:relative;display:block;width:100%;aspect-ratio:1 / 1;border-radius:8px;overflow:hidden;background:color-mix(in srgb,var(--ink) 8%,transparent)}
.pv-img img{position:absolute;inset:0;width:100%;height:100%;display:block;object-fit:cover;object-position:top center}
.pv-sk{animation:pv-sk 1.4s ease-in-out infinite}
@keyframes pv-sk{50%{opacity:.5}}
.sug .pv-img{background:none;box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--ink) 30%,transparent)}
.sug .pv-img img{opacity:.35}
.pv-tick{position:absolute;top:6px;right:6px;display:grid;place-items:center;width:20px;height:20px;border-radius:6px;background:rgb(0 0 0 / .55);box-shadow:inset 0 0 0 1.5px #fff;color:#fff}
.pv-tick.on{background:var(--accent);box-shadow:none}
.pv-cap{font:600 13.5px/18px var(--body);overflow-wrap:anywhere}
.pv-sub{margin-top:-6px;color:var(--muted);font-size:12.5px}
.pv-sub.warn{color:var(--pend)}
.pv-add{display:inline-flex;align-items:center;gap:6px;padding:2px 4px}
.pv-fade-enter-active,.pv-fade-leave-active{transition:opacity .14s var(--ease)}
.pv-fade-enter-from,.pv-fade-leave-to{opacity:0}
@media (prefers-reduced-motion:reduce){.pv-fade-enter-active,.pv-fade-leave-active{transition:none}.pv-sk{animation:none}}
</style>
