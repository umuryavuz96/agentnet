<script setup lang="ts">
// The Design tab (job 3). Two levels: every frame of the work as a small print grouped by the design file's page, then one
// frame with its boxes (PictureFrame). A work with one frame opens on it. A link to a page suggests its frames and waits
// for "Track all" or "Pick". A screenshot pasted here (or added with the button) becomes a frame marked from its pixels.
// No per cent anywhere before a compare. The level switch is an opacity crossfade; prints keep their real aspect, so the
// grid does not move when the pictures arrive.
import { computed, ref, watch } from "vue";
import Icon from "../../../ui/Icon.vue";
import { api, toast, url } from "../../../ui/api";
import { elementsLine, elementsOf, groupFrames, openLevel, pendingSuggestion, two, type FrameAnswer, type OverviewAnswer } from "../../../works/pictures";
import PictureFrame from "./PictureFrame.vue";
import type { ViewProps } from "./registry";

const props = defineProps<ViewProps>();
const o = ref<OverviewAnswer | null>(null), failed = ref(false), pid = ref<number | null>(null);
let asked = 0, first = true;
async function load() {
  const n = ++asked;
  try {
    const r = await api<OverviewAnswer>(`v1/panel/works/${props.workId}/pictures`);
    if (n !== asked) return;
    o.value = r; failed.value = false;
    if (first) { first = false; pid.value = openLevel(r).frame; }
    if (pid.value !== null && !r.frames.some((f) => f.id === pid.value)) pid.value = null;
  } catch { if (n === asked) failed.value = true; }
}

const shown = computed(() => (o.value ? o.value.frames.filter((f) => f.membership.state === "tracked") : []));
const level = computed(() => (!o.value ? "load" : pid.value !== null ? "frame" : o.value.frames.length ? "frames" : "empty"));
const groups = computed(() => groupFrames(o.value?.frames ?? []));
const pend = computed(() => pendingSuggestion(o.value?.frames ?? []));
const elements = computed(() => shown.value.reduce((s, f) => s + elementsOf(f.counts), 0));
const src = (u: string) => url(u.replace(/^\//, ""));

// Track all / Pick
const picking = ref(false), picked = ref<Set<number>>(new Set());
async function track(ids: number[]) {
  try { o.value = { ...(await api<OverviewAnswer>(`v1/panel/works/${props.workId}/pictures`, { body: { track: ids, state: "tracked" } })), note: o.value?.note ?? null }; picking.value = false; picked.value = new Set(); }
  catch (e) { toast((e as Error).message); }
}
function toggle(id: number) { const s = new Set(picked.value); if (s.has(id)) s.delete(id); else s.add(id); picked.value = s; }

// a pasted or chosen screenshot becomes a frame of this work
const file = ref<HTMLInputElement | null>(null), sending = ref(false);
async function upload(f: File) {
  sending.value = true;
  try {
    const r = await fetch(url(`v1/panel/works/${props.workId}/pictures`), { method: "POST", headers: { "Content-Type": f.type || "image/png" }, body: f });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error((j as { detail?: string }).detail ?? `HTTP ${r.status}`);
    pid.value = (j as FrameAnswer).picture.id;
    await load();
  } catch (e) { toast(`Could not add the screenshot: ${(e as Error).message}`); }
  sending.value = false;
}
function paste(e: ClipboardEvent) {
  const f = [...(e.clipboardData?.files ?? [])].find((x) => x.type.startsWith("image/"));
  if (f) { e.preventDefault(); void upload(f); }
}
watch(() => props.workId, () => { o.value = null; pid.value = null; first = true; picking.value = false; void load(); }, { immediate: true });
watch(() => props.rev, () => void load());
function chosen(e: Event) { const f = (e.target as HTMLInputElement).files?.[0]; if (f) void upload(f); (e.target as HTMLInputElement).value = ""; }
</script>

<template>
  <div class="pv" tabindex="-1" aria-label="Design" @paste="paste">
    <input ref="file" type="file" accept="image/png,image/jpeg,image/gif,image/webp" hidden @change="chosen" />
    <Transition name="pv-fade" mode="out-in">
      <div v-if="level === 'load'" key="load" class="pv-frames" aria-hidden="true">
        <div class="pv-head"><p class="pv-sum">&nbsp;</p></div>
        <ul class="pv-grid"><li v-for="n in 4" :key="n"><span class="pv-img pv-sk" /><span class="pv-cap">&nbsp;</span></li></ul>
      </div>

      <div v-else-if="level === 'empty'" key="empty" class="pv-empty">
        <Icon name="image" :size="28" />
        <p class="pv-e1">No design in this work yet</p>
        <p class="pv-e2">Link a design frame in the chat, or paste a screenshot here (<kbd>⌘</kbd> <kbd>V</kbd>). A screenshot is marked from its pixels; its boxes are approximate.</p>
        <button type="button" class="pv-btn" :disabled="sending" @click="file?.click()"><Icon name="plus" :size="14" />Add a screenshot</button>
        <p v-if="failed" class="pv-e2">Could not read the design of this work. It tries again on the next change.</p>
      </div>

      <PictureFrame v-else-if="level === 'frame'" key="frame" :work-id="workId" :pid="pid!" :rev="rev" :frames="shown.some((f) => f.id === pid) ? shown : o!.frames.filter((f) => f.id === pid)" @back="pid = null" @open="pid = $event" />

      <div v-else key="frames" class="pv-frames">
        <div class="pv-head">
          <p class="pv-sum"><b class="num">{{ shown.length }}</b> {{ shown.length === 1 ? "frame" : "frames" }} · {{ elementsLine(elements) }}<span>Not compared yet</span></p>
          <button type="button" class="pv-btn" :disabled="sending" @click="file?.click()"><Icon name="plus" :size="14" />Add a screenshot</button>
        </div>
        <div v-if="pend" class="pv-sug" role="status">
          <p>{{ pend.reason }}. Track them in this work?</p>
          <template v-if="!picking">
            <button type="button" class="pv-btn on" @click="track(pend.ids)">Track all</button>
            <button type="button" class="pv-btn" @click="picking = true">Pick</button>
          </template>
          <template v-else>
            <button type="button" class="pv-btn on" :disabled="!picked.size" @click="track([...picked])">Track {{ picked.size || "" }}</button>
            <button type="button" class="pv-btn" @click="picking = false; picked = new Set()">Cancel</button>
          </template>
        </div>
        <section v-for="g in groups" :key="g.page?.id ?? ''" class="pv-sec">
          <h3 class="pv-h">{{ g.page?.name ?? "Screenshots" }}<span class="num">{{ g.frames.length }}</span></h3>
          <ul class="pv-grid">
            <li v-for="f in g.frames" :key="f.id" :class="{ sug: f.membership.state === 'suggested' }">
              <button
                type="button" class="pv-print" :aria-pressed="picking && f.membership.state === 'suggested' ? picked.has(f.id) : undefined"
                :aria-label="`${two(g.number.get(f.id)!)} ${f.name}, ${f.membership.state === 'suggested' ? 'suggested' : elementsLine(elementsOf(f.counts))}`"
                @click="picking && f.membership.state === 'suggested' ? toggle(f.id) : (pid = f.id)"
              >
                <span class="pv-img" :style="{ aspectRatio: `${f.size.w} / ${f.size.h}` }">
                  <img :src="src(f.thumbUrl)" alt="" loading="lazy" decoding="async" />
                  <i v-if="picking && f.membership.state === 'suggested'" :class="['pv-tick', { on: picked.has(f.id) }]" aria-hidden="true"><Icon v-if="picked.has(f.id)" name="check" :size="12" /></i>
                </span>
                <span class="pv-cap"><span class="num">{{ two(g.number.get(f.id)!) }}</span>{{ f.name }}</span>
                <span :class="['pv-sub', { warn: f.changedCount }]">{{ f.membership.state === "suggested" ? "suggested" : f.changedCount ? "design changed" : elementsLine(elementsOf(f.counts)) }}</span>
              </button>
            </li>
          </ul>
        </section>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.pv{display:grid;min-width:0;outline:none}
.pv-frames{display:grid;gap:14px;align-content:start}
.pv-head{display:flex;align-items:center;gap:10px;min-height:36px}
.pv-sum{flex:1;margin:0;color:var(--muted);font-size:13px}
.pv-sum b{color:var(--ink);font:700 24px/1 var(--mono);margin-right:4px}
.pv-sum span{margin-left:10px;color:var(--muted)}
.pv-btn{flex:none;display:inline-flex;align-items:center;gap:6px;min-height:36px;padding:0 14px;border:1px solid var(--line);border-radius:999px;background:transparent;color:var(--ink);font:600 12.5px/1 var(--body);cursor:pointer;transition:background-color .15s var(--ease)}
.pv-btn:not(:disabled):hover{background:var(--track)}
.pv-btn.on{background:var(--ink);color:var(--bg);border-color:var(--ink)}
.pv-btn.on:not(:disabled):hover{background:color-mix(in srgb,var(--ink) 85%,transparent)}
.pv-btn:disabled{opacity:.5;cursor:default}
.pv-btn:focus-visible,.pv-print:focus-visible{outline:2px solid var(--on);outline-offset:2px}
.pv-sug{display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:8px 10px;border:1px solid var(--line);border-radius:12px;background:var(--panel-2)}
.pv-sug p{flex:1;min-width:180px;margin:0;color:var(--ink);font-size:13px;line-height:1.4}
.pv-sec{display:grid;gap:8px}
.pv-h{margin:0;display:flex;align-items:baseline;gap:8px;color:var(--ink);font:700 13px/1.3 var(--body);text-transform:none}
.pv-h .num{color:var(--muted);font:500 11.5px/1 var(--mono)}
.pv-grid{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(112px,1fr));gap:14px 12px;align-items:start}
.pv-print{display:grid;gap:6px;width:100%;padding:6px;border:0;border-radius:12px;background:transparent;color:var(--ink);text-align:left;font:inherit;cursor:pointer;transition:background-color .15s var(--ease)}
.pv-print:hover{background:var(--track)}
.pv-img{position:relative;display:block;width:100%;border-radius:6px;overflow:hidden;background:var(--panel-2);box-shadow:0 0 0 1px var(--line)}
.pv-img img{position:absolute;inset:0;width:100%;height:100%;display:block}
.pv-sk{aspect-ratio:390/844;animation:pv-sk 1.4s ease-in-out infinite}
@keyframes pv-sk{50%{opacity:.5}}
.sug .pv-img img{opacity:.55;filter:grayscale(1)}
.pv-tick{position:absolute;top:6px;right:6px;display:grid;place-items:center;width:20px;height:20px;border-radius:6px;background:rgb(0 0 0 / .55);box-shadow:inset 0 0 0 1.5px #fff;color:#fff}
.pv-tick.on{background:var(--accent);box-shadow:none}
.pv-cap{display:flex;gap:6px;font:600 12.5px/1.3 var(--body);overflow-wrap:anywhere}
.pv-cap .num{flex:none;white-space:nowrap;color:var(--muted);font:500 11px/1.4 var(--mono)}
.pv-sub{margin-top:-4px;color:var(--muted);font-size:12px}
.pv-sub.warn{color:var(--warn)}
.pv-empty{display:grid;justify-items:center;gap:10px;padding:48px 16px;text-align:center;color:var(--muted)}
.pv-e1{margin:0;color:var(--ink);font:700 15px/1.3 var(--body)}
.pv-e2{margin:0;max-width:44ch;font-size:13px;line-height:1.5}
.pv-e2 kbd{padding:1px 5px;border:1px solid var(--line);border-radius:5px;font:500 11px/1 var(--mono)}
.pv-fade-enter-active,.pv-fade-leave-active{transition:opacity .14s var(--ease)}
.pv-fade-enter-from,.pv-fade-leave-to{opacity:0}
@media (prefers-reduced-motion:reduce){.pv-fade-enter-active,.pv-fade-leave-active{transition:none}.pv-sk{animation:none}}
</style>
