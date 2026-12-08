<script setup lang="ts">
// The Add frames sheet of the Design tab (the owner's Add frames board): every frame the work knows as a row with a tick, in
// groups, each saying why it is offered. A tick only changes the sheet; the footer button sends it. Untick removes the frame
// from the work and keeps its versions and boxes. The rows scroll inside; the bar and the footer stay.
import { computed, ref, watch } from "vue";
import Icon from "../../ui/Icon.vue";
import { api, toast, url } from "../../ui/api";
import { offerGroups, sheetChange, sourceLine, two, type FrameOffer } from "../../works/pictures";
import FramePrint from "./FramePrint.vue";

const props = defineProps<{ workId: number; rev: number }>();
const emit = defineEmits<{ back: []; saved: [] }>();

const base = () => `v1/panel/works/${props.workId}/pictures`;
const offers = ref<FrameOffer[]>([]), failed = ref(false), sending = ref(false), read = ref(false); // read: the first answer is here
// only what the owner changed: a read while the sheet is open keeps it
const ticks = ref<Map<number, boolean>>(new Map());
let asked = 0;
async function load() {
  const n = ++asked;
  try { const r = await api<{ offers: FrameOffer[] }>(`${base()}/offers`); if (n === asked) { offers.value = r.offers; failed.value = false; read.value = true; } }
  catch { if (n === asked) failed.value = true; }
}
watch(() => [props.workId, props.rev], () => void load(), { immediate: true });

const groups = computed(() => offerGroups(offers.value));
const change = computed(() => sheetChange(offers.value, ticks.value));
const on = (o: FrameOffer) => ticks.value.get(o.id) ?? o.state === "tracked";
const tick = (o: FrameOffer) => { ticks.value = new Map(ticks.value).set(o.id, !on(o)); };

async function send() {
  sending.value = true;
  const { add, remove } = change.value;
  try {
    if (add.length) await api(base(), { body: { track: add, state: "tracked" } });
    if (remove.length) await api(base(), { body: { track: remove, state: "removed" } });
    emit("saved");
  } catch (e) { toast((e as Error).message); await load(); }
  sending.value = false;
}
</script>

<template>
  <div class="fsh">
    <div class="fsh-bar">
      <button type="button" class="sk-back" aria-label="Back to all frames" @click="emit('back')"><Icon name="chevron-left" :size="13" />Frames</button>
      <b class="fsh-t">Frames of this work</b>
      <span class="fsh-src">{{ sourceLine(offers) }}</span>
    </div>
    <p class="fsh-note"><Icon name="link" :size="14" /><span>A frame joins by its own link in the chat, or when you tick it. Never by itself.</span></p>
    <div class="fsh-rows">
      <p v-if="failed" class="sk-nil" role="alert">Could not read the frames of this work. <button type="button" class="sk-more" @click="load">Try again</button></p>
      <section v-for="g in groups" :key="g.key" :aria-label="g.title">
        <h3 class="fsh-h">{{ g.title }}<b>{{ g.rows.length }}</b></h3>
        <button v-for="o in g.rows" :key="o.id" type="button" class="fsh-r" role="checkbox" :aria-checked="on(o)" @click="tick(o)">
          <i :class="['fsh-ck', { on: on(o) }]" aria-hidden="true"><Icon v-if="on(o)" name="check" :size="11" /></i>
          <FramePrint class="fsh-th" :style="{ '--a': o.size.w / o.size.h }" :src="url(o.thumbUrl.replace(/^\//, ''))" :size="o.size" :marks="[]" />
          <i class="fsh-no">{{ o.number ? two(o.number) : "" }}</i>
          <span class="fsh-nm">{{ o.name }}</span>
          <span class="fsh-why">{{ o.why }}</span>
        </button>
      </section>
    </div>
    <div class="fsh-acts">
      <button type="button" class="sk-bn pri fsh-go" :disabled="sending || (!change.add.length && !change.remove.length)" @click="send">{{ change.button }}</button>
      <button type="button" class="sk-bn" @click="emit('back')">Cancel</button>
      <span class="fsh-sum" aria-live="polite">{{ read ? change.line : "" }}</span>
    </div>
  </div>
</template>

<style scoped>
/* values of the board's skf-bar, skf-note, skf-pk, sk-h, skf-r, skf-ck, skf-no, skf-rs and skf-acts. A row is radius 7, padding 4. */
.fsh{display:flex;flex-direction:column;gap:10px;min-width:0;min-height:0;padding:8px 16px 16px}
.fsh-bar{flex:none;display:flex;align-items:center;gap:8px;min-height:28px;min-width:0}
.fsh-t{flex:none;font:650 14px/18px var(--body)}
.fsh-src{margin-left:auto;min-width:0;text-align:right;font:500 11.5px/14px var(--mono);color:var(--muted);overflow-wrap:anywhere}
.fsh-note{flex:none;display:flex;align-items:center;gap:8px;min-height:28px;margin:0;padding:5px 6px 5px 10px;border-radius:7px;background:color-mix(in srgb,var(--ink) 10%,transparent);font:400 12.5px/18px var(--body)}
.fsh-note svg{flex:none;color:var(--muted)}
.fsh-rows{flex:1;min-height:0;overflow:hidden auto;overscroll-behavior:contain;display:flex;flex-direction:column;gap:8px}
.fsh-rows section{flex:none}
.fsh-h{display:flex;align-items:center;gap:7px;height:24px;margin:0;padding:0 4px;font:600 12px/16px var(--body);color:var(--muted)}
.fsh-h b{font:600 11px var(--mono);color:var(--ink)}
.fsh-r{display:flex;align-items:center;gap:10px;width:100%;min-height:40px;margin:0;padding:2px 4px;border:0;border-radius:7px;background:none;color:var(--ink);font:400 13.5px/18px var(--body);text-align:left;cursor:pointer;transition:background-color .14s}
.fsh-r:hover{background:color-mix(in srgb,var(--ink) 13%,transparent)}
.fsh-r:focus-visible{outline:2px solid var(--sel);outline-offset:-2px}
.fsh-ck{flex:none;display:grid;place-items:center;width:16px;height:16px;border-radius:4px;box-shadow:inset 0 0 0 1.5px color-mix(in srgb,var(--ink) 40%,transparent)}
.fsh-ck.on{background:var(--ink);box-shadow:none;color:var(--bg)}
.fsh-ck svg{stroke-width:3}
.fsh-th{flex:none;width:16px;aspect-ratio:var(--a);max-height:35px;border-radius:2px}
.fsh-no{flex:none;width:16px;font:500 11px var(--mono);font-style:normal;color:var(--muted)}
/* names show whole: a long one wraps and its row grows */
.fsh-nm{min-width:0;overflow-wrap:anywhere}
.fsh-why{flex:none;margin-left:auto;max-width:45%;text-align:right;font-size:12px;line-height:16px;color:var(--muted);overflow-wrap:break-word}
.fsh-acts{flex:none;display:flex;align-items:center;gap:8px;min-width:0}
/* the board's skf-acts: its buttons are 28 high; the shared .sk-bn stays 32 */
.fsh-acts .sk-bn{height:28px}
/* one width for both words of the button, so Cancel stays where it is when a tick changes them */
.fsh-go{justify-content:center;min-width:184px}
.fsh-sum{margin-left:auto;min-width:0;text-align:right;font-size:12px;line-height:16px;color:var(--muted)}
@media (prefers-reduced-motion:reduce){.fsh-r{transition:none}}
</style>
