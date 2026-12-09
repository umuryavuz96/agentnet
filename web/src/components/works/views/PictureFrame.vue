<script setup lang="ts">
// The Frame level of the Design tab (design page 10, S16; a changed design and a missing app screen: the owner's Flow board): the strip of the
// work's frames (FrameStrip, the owner's Level 2 board), the picture tile with Design/App, and beside it the coverage row (the owner's Level 2 board) over the element tiles.
// One frame's picture with its boxes, and the list of its elements by kind. Boxes come
// from the design file's layers (exact, cannot be moved) or were marked from the picture (approximate: corner brackets,
// a "?" when uncertain, handles to fix them). Hover lights a box and its row; the smallest nested box wins, Alt walks out
// to its parent. Tab moves through the boxes in reading order, Enter opens the row. Right-click refers in chat or corrects
// a box; dragging a rectangle refers to that area or adds it as an element. No per cent before a compare (job 4).
// A frame with links (the owner's Level 2 board) tags each linking box with its target's number and lists them under "Goes to".
// While a design change waits for "Compare again" the picture and its marks are those of the read before: changed boxes carry
// an amber flag, removed ones are dotted and crossed out. An owner's box carries a pin.
// The view fills the panel: the picture stays in view and only the list beside it scrolls.
// A frame with a before/after pair (G871) switches Design, Before, After in the same box and opens on After; "What changed" says it in one line.
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import Seg from "../../../next/ui/Seg.vue";
import Icon from "../../../ui/Icon.vue";
import { api, toast, url } from "../../../ui/api";
import { frameTitle } from "../../../works/flowMap";
import { REFER_LABEL, closeRefer, referFrom, referMenu, showRefer, vRefer, type ReferMark } from "../../../works/referMenu";
import {
  CAPTURE_WORDS, CHANGE_HEAD, boxAt, boxRef, byKind, changeLine, cropRef, frameRef, elementsLine, elementsOf, flip, goRows, markedLine, place, readingOrder, rectFrom, spoken, tagSide, toPicture,
  type BoxView, type FrameAnswer, type FrameSummary, type MixKey, type Rect,
} from "../../../works/pictures";
import CaptureHead from "../CaptureHead.vue";
import CoverageRow from "../CoverageRow.vue";
import FrameStrip from "../FrameStrip.vue";
import Tile from "../Tile.vue";

const props = defineProps<{ workId: number; pid: number; rev: number; frames: readonly FrameSummary[] }>();
const emit = defineEmits<{ back: []; open: [pid: number] }>();

const f = ref<FrameAnswer | null>(null), failed = ref(false);
/** the column moves only for a change on the frame already drawn: a first draw or another frame appears in place */
const moves = ref(false);
const base = () => `v1/panel/works/${props.workId}/pictures/${props.pid}`;
let asked = 0;
async function load() {
  const n = ++asked;
  try {
    const r = await api<FrameAnswer>(base());
    await painted(r);
    if (n !== asked) return;
    if (f.value && f.value.picture.id !== r.picture.id && list.value) list.value.scrollTop = 0;
    show(r); failed.value = false;
  } catch { if (n === asked) { failed.value = true; if (stale.value) f.value = null; } }
}
function show(r: FrameAnswer) { moves.value = f.value?.picture.id === r.picture.id; f.value = r; }
/** the picture before stays until the next one can paint, so a change of frame or of version moves no box and never blinks */
async function painted(r: FrameAnswer) {
  if (f.value?.imageUrl === r.imageUrl) return;
  const i = new Image(); i.src = src(r.imageUrl); await i.decode().catch(() => {});
}
/** the frame on screen is not yet the one asked for: it takes no input */
const stale = computed(() => !!f.value && f.value.picture.id !== props.pid);

const pic = computed(() => (f.value ? { w: f.value.version.w, h: f.value.version.h } : null));
const tall = computed(() => !!pic.value && pic.value.h > pic.value.w);
const live = computed(() => (f.value ? readingOrder(f.value.boxes.filter((b) => !b.ignored)) : []));
const leftOut = computed(() => (f.value ? f.value.boxes.filter((b) => b.ignored) : []));
const groups = computed(() => (f.value ? byKind(f.value.boxes) : []));
const marked = computed(() => (f.value ? markedLine(f.value) : null));
const change = computed(() => { const c = f.value?.change; return c && c.changed + c.gone + c.added > 0 ? c : null; });
const changedBoxes = computed(() => (f.value ? readingOrder(f.value.boxes.filter((b) => b.changed && !b.ignored)) : []));
// the legend's states that are off: their boxes fade out of the picture and take no pointer
const off = ref<Set<MixKey>>(new Set());
const isOff = (b: BoxView) => (off.value as ReadonlySet<string>).has(b.state);
const seen = () => f.value!.boxes.filter((b) => !isOff(b));
const gone = computed(() => (f.value ? f.value.gone.filter((b) => !b.ignored) : []));
const noApp = computed(() => !!f.value && !props.frames.find((x) => x.id === f.value!.picture.id)?.appScreen);
const changedTile = ref<HTMLElement | null>(null);
const showChanges = () => changedTile.value?.scrollIntoView({ block: "nearest", behavior: "smooth" });
const marking = computed(() => !!f.value && f.value.boxOrigin !== "tree" && !f.value.boxes.length && Date.now() - f.value.version.at < 90_000);
const editable = (b: BoxView | null | undefined) => !!b && b.origin !== "tree";
const byKey = (k: string | null) => (k ? f.value?.boxes.find((b) => b.key === k) ?? null : null);
const src = (u: string) => url(u.replace(/^\//, ""));

type Side = "design" | "before" | "after";
const SIDES: readonly (readonly [Side, string])[] = [["design", "Design"], ["before", "Before"], ["after", "After"]];
const side = ref<Side>("design");
const pair = computed(() => f.value?.pair ?? null);
// another frame, or a new after picture, opens on After; the owner's choice stays over other reads
watch(() => pair.value?.afterUrl, (u) => { side.value = u ? "after" : "design"; });

// where the frame's elements lead
const goes = computed(() => (f.value ? goRows(f.value.links, f.value.boxes, f.value.picture.name) : []));
const tags = computed(() => { const m = new Map<string, typeof goes.value>(); for (const g of goes.value) if (g.box) m.set(g.box, [...(m.get(g.box) ?? []), g]); return m; });
const showTags = ref(true);
// a link of the whole frame draws no tag: with no tagged box there is nothing to hide
const tagged = computed(() => live.value.some((b) => tags.value.has(b.key)));

// pointer: hover, select, drag a new area, move or resize a marked box
const hot = ref<string | null>(null), sel = ref<string | null>(null), fig = ref<HTMLElement | null>(null);
type Mode = "new" | "move" | "nw" | "ne" | "sw" | "se";
const drag = ref<{ mode: Mode; a: { x: number; y: number }; b: { x: number; y: number }; key: string | null; base: Rect | null; moved: boolean; cx: number; cy: number } | null>(null);
const at = (e: PointerEvent | MouseEvent) => toPicture(fig.value!.getBoundingClientRect(), pic.value!, e.clientX, e.clientY);
const preview = computed<Rect | null>(() => {
  const d = drag.value, p = pic.value;
  if (!d || !d.moved || !p) return null;
  if (d.mode === "new") return rectFrom(d.a, d.b, p);
  const r = d.base!, dx = d.b.x - d.a.x, dy = d.b.y - d.a.y;
  if (d.mode === "move") return { x: Math.round(Math.min(Math.max(0, r.x + dx), p.w - r.w)), y: Math.round(Math.min(Math.max(0, r.y + dy), p.h - r.h)), w: r.w, h: r.h };
  const x0 = d.mode === "nw" || d.mode === "sw" ? r.x + dx : r.x, x1 = d.mode === "ne" || d.mode === "se" ? r.x + r.w + dx : r.x + r.w;
  const y0 = d.mode === "nw" || d.mode === "ne" ? r.y + dy : r.y, y1 = d.mode === "sw" || d.mode === "se" ? r.y + r.h + dy : r.y + r.h;
  return rectFrom({ x: x0, y: y0 }, { x: x1, y: y1 }, p);
});
function down(e: PointerEvent) {
  if (e.button !== 0 || !pic.value || side.value !== "design") return;
  const p = at(e), h = (e.target as HTMLElement).dataset.h as Mode | undefined, s = byKey(sel.value);
  const inSel = s && p.x >= s.x && p.x < s.x + s.w && p.y >= s.y && p.y < s.y + s.h;
  const mode: Mode = h && editable(s) ? h : inSel && editable(s) ? "move" : "new";
  drag.value = { mode, a: p, b: p, key: mode === "new" ? null : s!.key, base: mode === "new" ? null : { x: s!.x, y: s!.y, w: s!.w, h: s!.h }, moved: false, cx: e.clientX, cy: e.clientY };
  fig.value!.setPointerCapture(e.pointerId);
  closeRefer(false);
}
function move(e: PointerEvent) {
  if (!pic.value || side.value !== "design") return;
  const d = drag.value;
  if (!d) { hot.value = boxAt(seen(), ...xy(at(e)), e.altKey ? 1 : 0)?.key ?? null; return; }
  d.b = at(e);
  if (!d.moved && Math.hypot(e.clientX - d.cx, e.clientY - d.cy) > 4) d.moved = true;
}
const xy = (p: { x: number; y: number }) => [p.x, p.y] as const;
async function up(e: PointerEvent) {
  const d = drag.value, r = preview.value;
  drag.value = null;
  if (!d) return;
  if (!d.moved) { const b = boxAt(seen(), ...xy(at(e)), e.altKey ? 1 : 0); sel.value = b?.key ?? null; if (b) rowInView(b.key); return; }
  if (!r || r.w < 4 || r.h < 4) return;
  if (d.mode === "new") { area.value = r; showRefer(areaMark(r), e.clientX, e.clientY, null, fig.value); return; }
  await patch(byKey(d.key)!, r);
}
function context(e: MouseEvent) {
  if (!pic.value || side.value !== "design") return;
  const b = boxAt(seen(), ...xy(at(e)), e.altKey ? 1 : 0);
  // no element under the pointer: the screen as a whole
  if (!b) { showRefer(screenMark, e.clientX, e.clientY, null, fig.value); return; }
  sel.value = b.key;
  showRefer(boxMark(b), e.clientX, e.clientY, null, null);
}

// right-click, Shift+F10 or a dragged area open the panel's one refer popover (works/referMenu.ts), with this view's own entries
/** the dragged area stays outlined while the popover is open for it */
const area = ref<Rect | null>(null);
const outline = computed<Rect | null>(() => preview.value ?? (referMenu.open ? area.value : null));
function boxMark(b: BoxView): ReferMark {
  return {
    make: () => (f.value ? boxRef(props.workId, f.value, b) : null),
    extra: () => [...(editable(b) ? [{ label: "Box is right", icon: "check" as const, run: () => void patch(b, { right: true }) }] : []), { label: "Not an element", icon: "x" as const, run: () => void patch(b, { ignored: true }) }],
  };
}
const areaMark = (r: Rect): ReferMark => ({ make: () => (f.value ? cropRef(props.workId, f.value, r) : null), extra: () => [{ label: "Add as element", icon: "plus", run: () => void post("boxes", r) }] });
const screenMark: ReferMark = { make: () => { const v = f.value; return v ? frameRef(props.workId, { id: v.picture.id, label: frameTitle(v.picture), sourceId: v.picture.sourceId, w: v.version.w, h: v.version.h, version: v.version }) : null; } };
function menuFor(b: BoxView, el: HTMLElement) { const r = el.getBoundingClientRect(); sel.value = b.key; showRefer(boxMark(b), r.left + 8, r.bottom + 4, null, el); }

// actions
async function patch(b: BoxView, body: object) {
  try { await api(`${base()}/boxes/${encodeURIComponent(b.key)}`, { method: "PATCH", body }); await load(); }
  catch (e) { toast((e as Error).message); }
}
async function post(path: string, body: unknown = {}) {
  try { const r = await api<FrameAnswer | BoxView>(`${base()}/${path}`, { body }); if ("version" in r) { const n = ++asked; await painted(r); if (n === asked) show(r); } else await load(); }
  catch (e) { toast((e as Error).message); }
}
async function capture() {
  busy.value = "capture";
  try { const r = await api<{ agent: string }>(`${base()}/capture`, { body: {} }); toast(CAPTURE_WORDS.asked(r.agent)); }
  catch (e) { toast((e as Error).message); await load(); } // no agent any more: the read says so and the button goes off
  busy.value = "";
}
const busy = ref<"" | "mark" | "read" | "capture">("");
async function again(kind: "mark" | "read") { busy.value = kind; await post(kind === "mark" ? "mark" : "compare"); busy.value = ""; }
// keyboard: boxes are buttons in reading order; Enter opens the row; Review steps through the uncertain ones
const list = ref<HTMLElement | null>(null), ov = ref<HTMLElement | null>(null);
function rowInView(key: string) { void nextTick(() => list.value?.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"] .pf-row`)?.scrollIntoView({ block: "nearest" })); }
function openRow(b: BoxView) { sel.value = b.key; void nextTick(() => list.value?.querySelector<HTMLElement>(`[data-key="${CSS.escape(b.key)}"] .pf-row`)?.focus()); }
function boxKey(e: KeyboardEvent, b: BoxView) {
  if (e.key === "Enter") { e.preventDefault(); openRow(b); }
  else if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) { e.preventDefault(); menuFor(b, e.currentTarget as HTMLElement); }
  else if (e.key === "Escape") sel.value = null;
}
function review() {
  const u = live.value.filter((b) => b.uncertain);
  if (!u.length) return;
  const i = u.findIndex((b) => b.key === sel.value), b = u[(i + 1) % u.length]!;
  sel.value = b.key; rowInView(b.key);
  void nextTick(() => ov.value?.querySelector<HTMLElement>(`[data-key="${CSS.escape(b.key)}"]`)?.focus());
}
watch(() => props.pid, () => { failed.value = false; hot.value = sel.value = null; off.value = new Set(); closeRefer(false); void load(); }, { immediate: true });
watch(() => props.rev, () => void load());
const stateOf = (b: BoxView) => (b.uncertain ? "uncertain" : b.changed ? "changed" : b.origin === "owner" ? "by you" : "");
const nameOf = (b: Pick<BoxView, "name" | "text" | "kind">) => b.name || b.text || b.kind;
</script>

<template>
  <div :class="['sk-grid pf', { tall }]">
    <FrameStrip :frames="frames" :pid="pid" @back="emit('back')" @open="emit('open', $event)" />

    <Tile v-if="(!f && failed) || marking" label="Frame">
      <p v-if="!f && failed" class="sk-nil">Could not read this frame. It tries again on the next change.</p>
      <p v-if="marking" class="sk-nil pf-mk"><Icon name="loader" :size="14" class="pf-spin" />Marking boxes from the picture…</p>
    </Tile>

    <div class="pf-two" :inert="stale || undefined">
      <section class="sk-t pf-pic" aria-label="Picture">
        <div class="pf-pt">
          <Seg v-if="pair" v-model="side" :items="SIDES" label="Picture" />
          <div v-else class="sk-seg sm" role="group" aria-label="Picture">
            <button type="button" class="cur" aria-pressed="true">Design</button>
            <button type="button" disabled title="No app screen is paired with this frame yet">App</button>
          </div>
          <button v-if="f && side === 'design'" v-refer="screenMark" type="button" class="sk-ib pf-rs" :aria-label="`${REFER_LABEL}: whole screen`" :title="`${REFER_LABEL}: whole screen`" aria-haspopup="menu" @click="referFrom($event.currentTarget as HTMLElement)"><Icon name="message" :size="15" /></button>
          <button v-if="tagged && side === 'design'" type="button" :class="['sk-ib pf-lk', { on: showTags }]" :aria-pressed="showTags" aria-label="Show where this frame links to" title="Show where this frame links to" @click="showTags = !showTags"><Icon name="link" :size="15" /></button>
        </div>
        <div v-if="!f" class="pf-fig pf-sk" :style="{ aspectRatio: '390 / 844' }" aria-hidden="true" />
        <div v-else ref="fig" :class="['pf-fig', { shot: side !== 'design' }]" :style="{ aspectRatio: `${pic!.w} / ${pic!.h}`, '--pf-ratio': pic!.w / pic!.h }" @pointerdown="down" @pointermove="move" @pointerup="up" @pointercancel="drag = null" @pointerleave="hot = drag ? hot : null" @contextmenu.prevent="context">
          <img :src="src(f.imageUrl)" :alt="`${f.picture.name}, the picture`" draggable="false" />
          <!-- both stay loaded over the design, so a switch shows at once and moves nothing -->
          <template v-if="pair">
            <img v-for="s in (['before', 'after'] as const)" :key="s" :class="['pf-ab', { on: side === s }]" :src="src(s === 'before' ? pair.beforeUrl : pair.afterUrl)" :alt="`${f.picture.name}, ${s} the change`" :aria-hidden="side !== s" draggable="false" />
          </template>
          <div ref="ov" class="pf-ov" :inert="side !== 'design' || undefined" role="group" :aria-label="`${f.picture.name}: ${elementsLine(live.length)}`">
            <button
              v-for="b in live" :key="b.key" type="button" :data-key="b.key"
              :class="['pf-box', b.origin, { hot: hot === b.key, sel: sel === b.key, unc: b.uncertain, chg: b.changed, moving: drag?.key === b.key && !!preview, hid: isOff(b) }]"
              :style="place(b, pic!)" :aria-label="spoken(b)" :aria-pressed="sel === b.key"
              @focus="sel = b.key; hot = b.key" @blur="hot = null" @keydown="boxKey($event, b)"
            >
              <i v-if="b.uncertain" :class="['pf-q', { r: b.changed }]" aria-hidden="true">?</i>
              <i v-if="b.changed" class="pf-fl chg" aria-hidden="true"><Icon name="refresh-cw" :size="9" /></i>
              <i v-if="b.origin === 'owner'" class="pf-fl pin" aria-hidden="true"><Icon name="pin" :size="9" /></i>
              <span v-if="tags.has(b.key)" :class="['pf-gos', tagSide(b, pic!), { off: !showTags }]" aria-hidden="true">
                <i v-for="(g, n) in tags.get(b.key)" :key="n" :class="['pf-go', { ext: g.to === null }]"><Icon :name="g.to === null ? 'arrow-up-right' : 'arrow-right'" :size="10" />{{ g.number }}</i>
              </span>
              <template v-if="sel === b.key && editable(b)"><i v-for="h in ['nw', 'ne', 'sw', 'se']" :key="h" class="pf-h" :data-h="h" aria-hidden="true" /></template>
            </button>
            <div v-for="b in gone" :key="b.key" class="pf-gone" :style="place(b, pic!)" role="img" :aria-label="`${nameOf(b)}, ${b.kind}: removed from the design`" />
            <div v-if="outline" class="pf-drag" :style="place(outline, pic!)" aria-hidden="true" />
          </div>
        </div>
      </section>

      <TransitionGroup :name="moves ? 'pf-mv' : 'pf-now'" :css="moves" tag="div" class="pf-col">
        <div v-if="change" key="ban" class="pf-ban" role="status">
          <span><b>{{ CHANGE_HEAD }}</b> {{ changeLine(change) }}</span>
          <div>
            <button type="button" class="sk-bn pri pf-cmp" :disabled="busy === 'read'" @click="again('read')"><Icon name="refresh-cw" :size="13" />Compare again</button>
            <button v-if="changedBoxes.length || gone.length" type="button" class="pf-what" @click="showChanges">what changed<Icon name="arrow-up-right" :size="11" /></button>
          </div>
        </div>
        <div v-if="f" key="head">
          <CaptureHead v-if="noApp" :count="elementsOf(f.counts)" :agent="f.captureBy" :busy="busy === 'capture'" @capture="capture" />
          <CoverageRow v-else :class="{ was: change }" :counts="f.counts" :percent="f.percent" :off="off" group="Show or hide boxes" @toggle="off = flip(off, $event)" />
        </div>
      <div key="side" ref="list" class="pf-side">
        <div v-if="change && (changedBoxes.length || gone.length)" ref="changedTile" class="pf-pair">
          <Tile v-if="changedBoxes.length" label="Changed in the design" :count="changedBoxes.length">
            <ul class="sk-ls"><li v-for="b in changedBoxes" :key="b.key" class="pf-cr"><b>{{ nameOf(b) }}</b><span>{{ b.kind }}</span></li></ul>
          </Tile>
          <Tile v-if="gone.length" label="Removed" :count="gone.length">
            <ul class="sk-ls"><li v-for="b in gone" :key="b.key" class="pf-cr"><b>{{ nameOf(b) }}</b><span>{{ b.kind }}</span></li></ul>
          </Tile>
        </div>
        <Tile v-if="pair && pair.summary" label="What changed">
          <p class="pf-sum">{{ pair.summary }}</p>
        </Tile>
        <template v-if="!f"><section class="sk-t"><i class="sk-skl" style="width:40%" /><i class="sk-skl" /><i class="sk-skl" /></section></template>
        <Tile v-if="marked" label="Marked from the picture" :tone="f!.uncertain ? 'amber' : null">
          <p class="sk-nil">{{ marked }}</p>
          <div class="sk-acts">
            <button v-if="f!.uncertain" type="button" class="sk-bn go" @click="review">Review {{ f!.uncertain }}<kbd>↩</kbd></button>
            <button type="button" class="sk-bn" :disabled="busy === 'mark' || !!change" :title="change ? 'Press Compare again first' : undefined" @click="again('mark')">Mark again</button>
          </div>
        </Tile>
        <Tile v-if="goes.length" label="Goes to" :count="goes.length">
          <ul class="pf-rows">
            <li v-for="(g, n) in goes" :key="n" :class="{ hot: !!g.box && hot === g.box }">
              <button type="button" class="pf-row pf-gr" :aria-label="g.label" :aria-disabled="g.to === null || undefined" @pointerenter="hot = g.box" @pointerleave="hot = null" @focus="hot = g.box" @blur="hot = null" @click="g.to !== null && emit('open', g.to)">
                <span class="pf-ar" aria-hidden="true"><Icon :name="g.to === null ? 'arrow-up-right' : 'arrow-right'" :size="12" /></span>
                <span class="pf-gm">
                  <span class="pf-src">{{ g.source }}</span>
                  <span :class="['pf-to', { mut: g.to === null }]"><i v-if="g.number">{{ g.number }}</i>{{ g.target }}</span>
                </span>
                <span :class="['pf-st', { mono: g.to !== null }]">{{ g.right }}</span>
              </button>
            </li>
          </ul>
        </Tile>
        <Tile v-for="g in groups" :key="g.kind" :label="g.label" :count="g.boxes.length" :fold="groups.length > 2 ? 'open' : undefined" :sum="`${g.boxes.length} not compared`" :id="`pf-${pid}-${g.kind}`">
          <template v-if="g.uncertain" #label><span class="pf-unc"><i>?</i>{{ g.uncertain }} uncertain</span></template>
          <ul class="pf-rows">
            <li v-for="b in g.boxes" :key="b.key" v-refer="boxMark(b)" :data-key="b.key" :class="{ hot: hot === b.key, sel: sel === b.key }">
              <button type="button" class="pf-row" :aria-label="spoken(b)" @pointerenter="hot = b.key" @pointerleave="hot = null" @focus="hot = b.key" @blur="hot = null" @click="sel = sel === b.key ? null : b.key" @contextmenu="sel = b.key">
                <span class="pf-nm">{{ nameOf(b) }}</span>
                <span :class="['pf-st', { warn: b.uncertain || b.changed }]">{{ stateOf(b) }}</span>
              </button>
              <button type="button" class="pf-ref" :aria-label="`${REFER_LABEL}: ${nameOf(b)}`" :title="REFER_LABEL" aria-haspopup="menu" @click="referFrom($event.currentTarget as HTMLElement)"><Icon name="message" :size="14" /></button>
              <div v-if="sel === b.key && b.uncertain" class="sk-acts pf-fix">
                <button type="button" class="sk-bn" @click="patch(b, { right: true })">Box is right</button>
                <button type="button" class="sk-bn" @click="patch(b, { ignored: true })">Not an element</button>
              </div>
            </li>
          </ul>
        </Tile>
        <Tile v-if="leftOut.length" label="Left out" :count="leftOut.length" fold="shut" :sum="nameOf(leftOut[0]!)" :id="`pf-${pid}-out`">
          <ul class="sk-ls">
            <li v-for="b in leftOut" :key="b.key" class="pf-cr out"><b>{{ nameOf(b) }}</b><button type="button" class="sk-more" @click="patch(b, { ignored: false })">Put back</button></li>
          </ul>
        </Tile>
        <Tile v-if="f && !change && f.gone.length" label="Removed from the design" :count="f.gone.length" fold="shut" :sum="nameOf(f.gone[0]!)" :id="`pf-${pid}-gone`">
          <ul class="sk-ls"><li v-for="b in f.gone" :key="b.key" class="pf-cr gone"><b>{{ nameOf(b) }}</b><span>{{ b.kind }}</span></li></ul>
        </Tile>
      </div>
      </TransitionGroup>
    </div>
  </div>
</template>

<style scoped>
.pf{container:pf / inline-size}
.pf-mk{display:flex;align-items:center;gap:8px}
.pf-spin{animation:pf-spin 1s linear infinite}
@keyframes pf-spin{to{transform:rotate(360deg)}}

.pf-two{grid-column:1 / -1;display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:8px;align-items:start}
.pf-col{position:relative;display:flex;flex-direction:column;gap:10px;min-width:0;overflow:clip;overflow-clip-margin:4px}
/* the banner (the board's skf-ban): it fades in and leaves at once, and what is under it slides to its new place */
.pf-ban{flex:none;display:flex;flex-direction:column;gap:8px;padding:9px 10px 10px;border-radius:7px;background:color-mix(in srgb,var(--pend) 11%,transparent);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--pend) 34%,transparent);font:400 12.5px/18px var(--body)}
.pf-ban b{font-weight:650}
.pf-ban div{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.pf-ban .pf-cmp{gap:6px;height:24px;padding:0 10px;font-size:12px}
.pf-what{display:inline-flex;align-items:center;gap:4px;height:20px;margin-left:auto;padding:0 4px 0 6px;border:0;border-radius:4px;background:none;color:var(--muted);font:500 11.5px/1 var(--mono);white-space:nowrap;cursor:pointer;transition:background-color .14s,color .14s}
.pf-what:hover{color:var(--ink);background:color-mix(in srgb,var(--ink) 10%,transparent)}
.pf-what:focus-visible{outline:2px solid var(--sel);outline-offset:1px}
.pf-mv-enter-active{transition:opacity .18s var(--ease)}
/* no fade out: the head slides up into the banner's place, and the two texts would lie on each other */
.pf-mv-leave-active{display:none}
.pf-mv-enter-from{opacity:0}
.pf-mv-move{transition:transform .18s var(--ease)}
.pf-side{display:flex;flex-direction:column;gap:8px;min-width:0}
/* side by side, the two columns take the height that is left: the picture fits it, the row stays and the list scrolls inside */
@container pf (min-width:441px){
  .pf-two{flex:1 1 0;min-height:240px;grid-template-rows:minmax(0,1fr);container-type:size}
  .pf-col{align-self:stretch;min-height:0}
  .pf-side{flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain;border-radius:var(--sk-r)}
  .pf-side > *{flex:none}
  .pf-fig:not(.pf-sk){width:min(100%,calc((100cqh - 46px - 2 * var(--sk-pad)) * var(--pf-ratio)));margin:0 auto}
}
@container pf (max-width:440px){.pf-two{grid-template-columns:minmax(0,1fr);padding-bottom:16px}}
.pf .pf-two > .sk-t,.pf .pf-side > .sk-t,.pf .pf-pair > .sk-t{grid-column:auto}
.pf-pair{display:flex;flex-direction:column;gap:8px}
.pf-pic{gap:14px}
.pf-pic .sk-seg button{padding:0 16px}
.pf-pic .sk-seg button:disabled{opacity:.6;cursor:default;background:none}
/* the picture's toolbar: as high as the switch, so the link button never moves the picture */
.pf-pt{display:flex;align-items:center;justify-content:space-between;gap:6px;height:32px}
.pf-pt .pf-lk,.pf-pt .pf-rs{width:28px;height:28px}
.pf-rs{margin-left:auto}
.pf-pt .pf-lk.on{background:color-mix(in srgb,var(--ink) 14%,transparent);color:var(--ink)}
.pf-fig{position:relative;width:100%;border-radius:12px;overflow:hidden;background:color-mix(in srgb,var(--ink) 8%,transparent);touch-action:none;user-select:none;cursor:crosshair}
@container pf (max-width:440px){.pf.tall .pf-fig{max-width:264px;margin:0 auto}}
.pf-sk{animation:pf-sk 1.4s ease-in-out infinite}
@keyframes pf-sk{50%{opacity:.5}}
.pf-fig img{position:absolute;inset:0;width:100%;height:100%;display:block;pointer-events:none}
.pf-ov{position:absolute;inset:0}
/* before and after: the shot sits whole inside the design's box (its shape may differ), over an opaque ground */
.pf-fig img.pf-ab{object-fit:contain;background:var(--bg);opacity:0;transition:opacity .12s var(--ease)}
.pf-fig img.pf-ab.on{opacity:1}
.pf-fig.shot{cursor:default}
.pf-fig.shot .pf-ov{visibility:hidden}
.pf-sum{margin:0;font:400 14px/20px var(--body);color:var(--ink);overflow-wrap:anywhere}
/* not compared: a neutral grey that reads on light and dark frames (green, amber and hatched stay for match, differ, not built) */
.pf-box{position:absolute;padding:0;border:0;border-radius:3px;background:rgb(120 130 150 / .12);pointer-events:none;box-shadow:0 0 0 1.5px rgb(120 130 150 / .85);transition:box-shadow .12s var(--ease),background-color .12s var(--ease),opacity .14s var(--ease),visibility .14s}
.pf-box.hid{opacity:0;visibility:hidden}
.pf-box.vision,.pf-box.owner{box-shadow:none;background-color:transparent;
  --c:rgb(255 255 255 / .8);
  background-image:linear-gradient(var(--c),var(--c)),linear-gradient(var(--c),var(--c)),linear-gradient(var(--c),var(--c)),linear-gradient(var(--c),var(--c)),
    linear-gradient(var(--c),var(--c)),linear-gradient(var(--c),var(--c)),linear-gradient(var(--c),var(--c)),linear-gradient(var(--c),var(--c));
  background-size:8px 1.5px,1.5px 8px,8px 1.5px,1.5px 8px,8px 1.5px,1.5px 8px,8px 1.5px,1.5px 8px;
  background-position:0 0,0 0,100% 0,100% 0,0 100%,0 100%,100% 100%,100% 100%;background-repeat:no-repeat}
.pf-box.owner{--c:var(--accent)}
.pf-box.hot{box-shadow:0 0 0 1.5px var(--accent),0 0 0 3px rgb(0 0 0 / .25);background-color:color-mix(in srgb,var(--accent) 14%,transparent)}
.pf-box.sel{box-shadow:0 0 0 2px var(--accent),0 0 0 4px rgb(0 0 0 / .3);background-color:color-mix(in srgb,var(--accent) 20%,transparent)}
.pf-box.moving{opacity:.25}
.pf-box:focus-visible{outline:2px solid var(--on);outline-offset:2px}
.pf-q{position:absolute;top:-7px;left:-7px;display:grid;place-items:center;width:14px;height:14px;border-radius:50%;background:var(--pend);color:#111;font:700 9.5px/1 var(--body);font-style:normal;box-shadow:0 0 0 1.5px rgb(0 0 0 / .35)}
.pf-q.r{left:auto;right:-7px}
/* the board's skf-fl: an amber flag on a box the design changed, a pin on the owner's */
.pf-fl{position:absolute;z-index:1;display:grid;place-items:center;width:14px;height:14px;border-radius:50%;font-style:normal;box-shadow:0 0 0 1px rgb(0 0 0 / .3);pointer-events:none}
.pf-fl svg{stroke-width:3}
.pf-fl.chg{left:-7px;top:-7px;background:var(--pend);color:var(--bg)}
.pf-fl.pin{right:-7px;bottom:-7px;background:var(--ink);color:var(--bg)}
/* a removed element at its old place (the board's skf-gone): dotted, crossed out */
.pf-gone{position:absolute;border:1.5px dotted rgb(120 130 150);border-radius:3px;opacity:.75;pointer-events:none;
  background:linear-gradient(to top right,transparent calc(50% - .75px),rgb(120 130 150) calc(50% - .75px),rgb(120 130 150) calc(50% + .75px),transparent calc(50% + .75px))}
/* links drawn on the frame: a tag with the number of the frame it goes to (the board's skf-go; the picture's own ink and paper) */
.pf-gos{position:absolute;z-index:1;top:50%;margin-top:-8px;display:flex;gap:3px;pointer-events:none;transition:opacity .14s var(--ease)}
.pf-gos.in{right:5px}
.pf-gos.out{left:calc(100% + 10px)}
.pf-gos.off{opacity:0}
.pf-go{display:inline-flex;align-items:center;gap:2px;height:16px;padding:0 5px 0 3px;border-radius:8px;background:#14161c;color:#fff;font:600 10.5px/16px var(--mono);font-style:normal;white-space:nowrap;box-shadow:0 0 0 1px rgb(255 255 255 / .7)}
.pf-go svg{stroke-width:2.6}
.pf-go.ext{padding:0 3px;background:#fff;color:#14161c;box-shadow:0 0 0 1px #14161c}
.pf-h{position:absolute;width:10px;height:10px;border-radius:2px;background:#fff;box-shadow:0 0 0 1.5px var(--accent);pointer-events:auto}
.pf-h::before{content:"";position:absolute;inset:-8px}
.pf-h[data-h=nw]{left:-5px;top:-5px;cursor:nwse-resize}.pf-h[data-h=se]{right:-5px;bottom:-5px;cursor:nwse-resize}
.pf-h[data-h=ne]{right:-5px;top:-5px;cursor:nesw-resize}.pf-h[data-h=sw]{left:-5px;bottom:-5px;cursor:nesw-resize}
.pf-drag{position:absolute;border:1.5px dashed var(--accent);background:color-mix(in srgb,var(--accent) 12%,transparent);border-radius:2px;pointer-events:none}

/* element rows: peers split by an edge-to-edge line, the state at the right */
.pf-unc{display:inline-flex;align-items:center;gap:4px;margin-left:auto;color:var(--pend);font:500 12px/1 var(--body)}
.pf-unc i{display:grid;place-items:center;width:13px;height:13px;border-radius:50%;background:var(--pend);color:#111;font:700 9px/1 var(--body);font-style:normal}
.pf-rows{list-style:none;margin:0;padding:0;display:flex;flex-direction:column}
.pf-rows li{position:relative;display:flex;flex-wrap:wrap;align-items:center;margin:0 -8px;border-radius:10px;transition:background-color .12s var(--ease)}
.pf-rows li + li{margin-top:9px}
.pf-rows li + li::before{content:"";position:absolute;left:-6px;right:-6px;top:-5px;height:1px;background:color-mix(in srgb,var(--ink) 11%,transparent);pointer-events:none}
.pf-rows li.hot,.pf-rows li.sel{background:color-mix(in srgb,var(--ink) 9%,transparent)}
.pf-rows li.sel{box-shadow:inset 2px 0 0 var(--accent)}
.pf-row{flex:1;min-width:0;display:flex;align-items:center;gap:10px;min-height:34px;padding:4px 8px;border:0;border-radius:10px;background:transparent;color:var(--ink);text-align:left;font:inherit;cursor:pointer}
.pf-row:focus-visible,.pf-ref:focus-visible{outline:2px solid var(--sel);outline-offset:-2px}
/* an element name wraps and its row grows: never an ellipsis (AGENT-953) */
.pf-nm{flex:1;min-width:0;font:600 14px/20px var(--body);overflow-wrap:anywhere}
.pf-st{flex:none;color:var(--muted);font-size:12.5px}
.pf-st.warn{color:var(--pend)}
/* a "Goes to" row: arrow, element, numbered target, per cent. Long names wrap; nothing is cut off. */
.pf-ar{flex:none;display:grid;place-items:center;width:12px;color:var(--muted)}
.pf-gm{flex:1;min-width:0;display:flex;flex-wrap:wrap;align-items:baseline;column-gap:8px;overflow-wrap:anywhere}
.pf-src{font:600 14px/20px var(--body)}
.pf-to{display:inline-flex;align-items:baseline;gap:5px;min-width:0;font:400 13.5px/20px var(--body)}
.pf-to.mut{color:var(--muted)}
.pf-to i{flex:none;font:500 11px var(--mono);font-style:normal;color:var(--muted)}
.pf-st.mono{font:500 12px/20px var(--mono)}
.pf-gr[aria-disabled]{cursor:default}
.pf-ref{flex:none;display:grid;place-items:center;width:30px;height:30px;margin-right:2px;border:0;border-radius:8px;background:transparent;color:var(--muted);cursor:pointer;opacity:0;transition:opacity .15s var(--ease)}
.pf-rows li:hover .pf-ref,.pf-rows li.sel .pf-ref,.pf-ref:focus-visible{opacity:1}
@media (hover:none){.pf-ref{opacity:1}}
.pf-fix{flex-basis:100%;padding:2px 8px 8px}
.pf-cr{display:flex;align-items:baseline;gap:10px}
.pf-cr b{flex:1;min-width:0;font:600 14px/20px var(--body);color:var(--ink);overflow-wrap:anywhere}
.pf-cr span{flex:none;font-size:12.5px;color:var(--muted)}
.pf-cr.gone b{color:var(--muted);text-decoration:line-through}
.pf-cr.out b{color:var(--muted)}
@media (prefers-reduced-motion:reduce){.pf-spin,.pf-sk{animation:none}.pf-fig img.pf-ab,.pf-box,.pf-gos,.pf-rows li,.pf-what,.pf-mv-enter-active,.pf-mv-move{transition:none}}
</style>
