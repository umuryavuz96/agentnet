<script setup lang="ts">
// The Frame level of the Design tab: one frame's picture with its boxes, and the list of its elements by kind. Boxes come
// from the design file's layers (exact, cannot be moved) or were marked from the picture (approximate: corner brackets,
// a "?" when uncertain, handles to fix them). Hover lights a box and its row; the smallest nested box wins, Alt walks out
// to its parent. Tab moves through the boxes in reading order, Enter opens the row. Right-click refers in chat or corrects
// a box; dragging a rectangle refers to that area or adds it as an element. No per cent before a compare (job 4).
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import Icon from "../../../ui/Icon.vue";
import Skel from "../../../ui/Skel.vue";
import { api, toast, url } from "../../../ui/api";
import { refer } from "../../../works/refer";
import {
  boxAt, boxRef, byKind, changeLine, cropRef, elementsLine, markedLine, place, readingOrder, rectFrom, spoken, toPicture, two,
  type BoxView, type FrameAnswer, type FrameSummary, type Rect,
} from "../../../works/pictures";

const props = defineProps<{ workId: number; pid: number; rev: number; frames: readonly FrameSummary[] }>();
const emit = defineEmits<{ back: []; open: [pid: number] }>();

const f = ref<FrameAnswer | null>(null), failed = ref(false);
const base = () => `v1/panel/works/${props.workId}/pictures/${props.pid}`;
let asked = 0;
async function load() {
  const n = ++asked;
  try { const r = await api<FrameAnswer>(base()); if (n === asked) { f.value = r; failed.value = false; } }
  catch { if (n === asked) failed.value = true; }
}

const pic = computed(() => (f.value ? { w: f.value.version.w, h: f.value.version.h } : null));
const tall = computed(() => !!pic.value && pic.value.h > pic.value.w);
const live = computed(() => (f.value ? readingOrder(f.value.boxes.filter((b) => !b.ignored)) : []));
const leftOut = computed(() => (f.value ? f.value.boxes.filter((b) => b.ignored) : []));
const groups = computed(() => (f.value ? byKind(f.value.boxes) : []));
const marked = computed(() => (f.value ? markedLine(f.value) : null));
const change = computed(() => (f.value ? changeLine(f.value.change) : null));
const marking = computed(() => !!f.value && f.value.boxOrigin !== "tree" && !f.value.boxes.length && Date.now() - f.value.version.at < 90_000);
const here = computed(() => props.frames.findIndex((x) => x.id === props.pid));
const editable = (b: BoxView | null | undefined) => !!b && b.origin !== "tree";
const byKey = (k: string | null) => (k ? f.value?.boxes.find((b) => b.key === k) ?? null : null);
const src = (u: string) => url(u.replace(/^\//, ""));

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
  if (e.button !== 0 || !pic.value) return;
  const p = at(e), h = (e.target as HTMLElement).dataset.h as Mode | undefined, s = byKey(sel.value);
  const inSel = s && p.x >= s.x && p.x < s.x + s.w && p.y >= s.y && p.y < s.y + s.h;
  const mode: Mode = h && editable(s) ? h : inSel && editable(s) ? "move" : "new";
  drag.value = { mode, a: p, b: p, key: mode === "new" ? null : s!.key, base: mode === "new" ? null : { x: s!.x, y: s!.y, w: s!.w, h: s!.h }, moved: false, cx: e.clientX, cy: e.clientY };
  fig.value!.setPointerCapture(e.pointerId);
  menu.value = null;
}
function move(e: PointerEvent) {
  if (!pic.value) return;
  const d = drag.value;
  if (!d) { hot.value = boxAt(f.value!.boxes, ...xy(at(e)), e.altKey ? 1 : 0)?.key ?? null; return; }
  d.b = at(e);
  if (!d.moved && Math.hypot(e.clientX - d.cx, e.clientY - d.cy) > 4) d.moved = true;
}
const xy = (p: { x: number; y: number }) => [p.x, p.y] as const;
async function up(e: PointerEvent) {
  const d = drag.value, r = preview.value;
  drag.value = null;
  if (!d) return;
  if (!d.moved) { const b = boxAt(f.value!.boxes, ...xy(at(e)), e.altKey ? 1 : 0); sel.value = b?.key ?? null; if (b) rowInView(b.key); return; }
  if (!r || r.w < 4 || r.h < 4) return;
  if (d.mode === "new") { menu.value = { kind: "area", rect: r, x: e.clientX, y: e.clientY }; return; }
  await patch(byKey(d.key)!, r);
}
function context(e: MouseEvent) {
  if (!pic.value) return;
  const b = boxAt(f.value!.boxes, ...xy(at(e)), e.altKey ? 1 : 0);
  if (!b) return;
  sel.value = b.key;
  menu.value = { kind: "box", key: b.key, x: e.clientX, y: e.clientY };
}

// the menu: over everything (teleported), closes on Escape or a click elsewhere
type Menu = { kind: "box"; key: string; x: number; y: number } | { kind: "area"; rect: Rect; x: number; y: number };
const menu = ref<Menu | null>(null), menuEl = ref<HTMLElement | null>(null);
const menuAt = computed(() => (menu.value ? { left: `${Math.min(menu.value.x, innerWidth - 220)}px`, top: `${Math.min(menu.value.y, innerHeight - 180)}px` } : {}));
/** the dragged area stays outlined while its menu is open */
const outline = computed<Rect | null>(() => preview.value ?? (menu.value?.kind === "area" ? menu.value.rect : null));
const menuBox = computed(() => (menu.value?.kind === "box" ? byKey(menu.value.key) : null));
function away(e: PointerEvent) { if (menu.value && !menuEl.value?.contains(e.target as Node)) menu.value = null; }
function esc(e: KeyboardEvent) { if (e.key === "Escape" && menu.value) { menu.value = null; e.stopPropagation(); } }
watch(menu, (m) => {
  if (m) { addEventListener("pointerdown", away, true); addEventListener("keydown", esc, true); void nextTick(() => menuEl.value?.querySelector<HTMLElement>("button")?.focus()); }
  else { removeEventListener("pointerdown", away, true); removeEventListener("keydown", esc, true); }
});
onBeforeUnmount(() => { removeEventListener("pointerdown", away, true); removeEventListener("keydown", esc, true); });
function menuFor(b: BoxView, el: HTMLElement) { const r = el.getBoundingClientRect(); sel.value = b.key; menu.value = { kind: "box", key: b.key, x: r.left + 8, y: r.bottom + 4 }; }

// actions
async function patch(b: BoxView, body: object) {
  try { await api(`${base()}/boxes/${encodeURIComponent(b.key)}`, { method: "PATCH", body }); await load(); }
  catch (e) { toast((e as Error).message); }
}
async function post(path: string, body: unknown = {}) {
  try { const r = await api<FrameAnswer | BoxView>(`${base()}/${path}`, { body }); if ("version" in r) f.value = r; else await load(); }
  catch (e) { toast((e as Error).message); }
}
const busy = ref<"" | "mark" | "read">("");
async function again(kind: "mark" | "read") { busy.value = kind; await post(kind === "mark" ? "mark" : "compare"); busy.value = ""; }
function act(what: "refer" | "right" | "ignore" | "add") {
  const m = menu.value, frame = f.value;
  menu.value = null;
  if (!m || !frame) return;
  if (m.kind === "area") { if (what === "refer") void refer(cropRef(props.workId, frame, m.rect)); else void post("boxes", m.rect); return; }
  const b = byKey(m.key);
  if (!b) return;
  if (what === "refer") void refer(boxRef(props.workId, frame, b));
  else if (what === "right") void patch(b, { right: true });
  else void patch(b, { ignored: true });
}
const referBox = (b: BoxView) => { if (f.value) void refer(boxRef(props.workId, f.value, b)); };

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
watch(() => props.pid, () => { f.value = null; hot.value = sel.value = null; menu.value = null; void load(); }, { immediate: true });
watch(() => props.rev, () => void load());
const stateOf = (b: BoxView) => (b.uncertain ? "uncertain" : b.changed ? "changed" : b.origin === "owner" ? "by you" : "");
const nameOf = (b: Pick<BoxView, "name" | "text" | "kind">) => b.name || b.text || b.kind;
</script>

<template>
  <div :class="['pf', { tall }]">
    <div class="pf-bar">
      <button v-if="frames.length > 1" type="button" class="pf-back" @click="emit('back')"><Icon name="chevron-left" :size="16" />Frames</button>
      <ol v-if="frames.length > 1" class="pf-strip" aria-label="Frames">
        <li v-for="(x, i) in frames" :key="x.id">
          <button type="button" :class="{ on: x.id === pid }" :aria-current="x.id === pid || undefined" :aria-label="`${two(i + 1)} ${x.name}`" :title="x.name" @click="emit('open', x.id)">
            <img :src="src(x.thumbUrl)" alt="" :style="{ aspectRatio: `${x.size.w} / ${x.size.h}` }" decoding="async" />
            <span v-if="x.id === pid" class="pf-strip-nm">{{ x.name }}</span>
          </button>
        </li>
      </ol>
      <p v-else class="pf-title">{{ f?.picture.name ?? "" }}</p>
      <span v-if="frames.length > 1" class="pf-of num">{{ here + 1 }} of {{ frames.length }}</span>
      <button v-if="frames.length > 1" type="button" class="pf-ic" aria-label="Previous frame" :disabled="here <= 0" @click="emit('open', frames[here - 1]!.id)"><Icon name="chevron-left" :size="16" /></button>
      <button v-if="frames.length > 1" type="button" class="pf-ic" aria-label="Next frame" :disabled="here >= frames.length - 1" @click="emit('open', frames[here + 1]!.id)"><Icon name="chevron-right" :size="16" /></button>
    </div>

    <p v-if="failed && !f" class="pf-none">Could not read this frame. It tries again on the next change.</p>
    <div v-if="change" class="pf-note warn" role="status">
      <p>{{ change }}</p>
      <button type="button" class="pf-btn" :disabled="busy === 'read'" @click="again('read')"><Icon name="refresh-cw" :size="14" />Read again</button>
    </div>
    <div v-else-if="marking" class="pf-note" role="status"><Icon name="loader" :size="14" class="pf-spin" /><p>Marking boxes from the picture…</p></div>
    <div v-else-if="marked" class="pf-note" role="status">
      <Icon name="square" :size="14" />
      <p>{{ marked }}</p>
      <button v-if="f!.uncertain" type="button" class="pf-btn" @click="review">Review {{ f!.uncertain }}</button>
      <button type="button" class="pf-btn" :disabled="busy === 'mark'" @click="again('mark')">Mark again</button>
    </div>

    <div class="pf-body">
      <div class="pf-left">
        <div v-if="!f" class="pf-fig pf-sk" :style="{ aspectRatio: '390 / 844' }" aria-hidden="true" />
        <div v-else ref="fig" class="pf-fig" :style="{ aspectRatio: `${pic!.w} / ${pic!.h}` }" @pointerdown="down" @pointermove="move" @pointerup="up" @pointercancel="drag = null" @pointerleave="hot = drag ? hot : null" @contextmenu.prevent="context">
          <img :src="src(f.imageUrl)" :alt="`${f.picture.name}, the picture`" draggable="false" />
          <div ref="ov" class="pf-ov" role="group" :aria-label="`${f.picture.name}: ${elementsLine(live.length)}`">
            <button
              v-for="b in live" :key="b.key" type="button" :data-key="b.key"
              :class="['pf-box', b.origin, { hot: hot === b.key, sel: sel === b.key, unc: b.uncertain, chg: b.changed, moving: drag?.key === b.key && !!preview }]"
              :style="place(b, pic!)" :aria-label="spoken(b)" :aria-pressed="sel === b.key"
              @focus="sel = b.key; hot = b.key" @blur="hot = null" @keydown="boxKey($event, b)"
            >
              <i v-if="b.uncertain" class="pf-q" aria-hidden="true">?</i>
              <i v-else-if="b.changed" class="pf-q chg" aria-hidden="true"><Icon name="refresh-cw" :size="9" /></i>
              <template v-if="sel === b.key && editable(b)"><i v-for="h in ['nw', 'ne', 'sw', 'se']" :key="h" class="pf-h" :data-h="h" aria-hidden="true" /></template>
            </button>
            <div v-if="outline" class="pf-drag" :style="place(outline, pic!)" aria-hidden="true" />
          </div>
        </div>
      </div>

      <div ref="list" class="pf-list">
        <p class="pf-count"><b class="num">{{ f ? live.length : "" }}</b><template v-if="f"> {{ live.length === 1 ? "element" : "elements" }}</template></p>
        <p class="pf-sub">Not compared yet: no app screen is paired with this frame.</p>
        <template v-if="!f"><Skel :lines="4" /></template>
        <section v-for="g in groups" :key="g.kind" class="pf-sec">
          <h4 class="pf-h4">{{ g.label }}<span class="num">{{ g.boxes.length }}</span><span v-if="g.uncertain" class="pf-unc"><i>?</i>{{ g.uncertain }} uncertain</span></h4>
          <ul class="pf-rows">
            <li v-for="b in g.boxes" :key="b.key" :data-key="b.key" :class="{ hot: hot === b.key, sel: sel === b.key }">
              <button type="button" class="pf-row" :aria-label="spoken(b)" @pointerenter="hot = b.key" @pointerleave="hot = null" @focus="hot = b.key" @blur="hot = null" @click="sel = sel === b.key ? null : b.key" @contextmenu.prevent="menu = { kind: 'box', key: b.key, x: $event.clientX, y: $event.clientY }; sel = b.key">
                <i :class="['pf-sq', b.origin, { unc: b.uncertain }]" aria-hidden="true" />
                <span class="pf-nm">{{ nameOf(b) }}</span>
                <span class="pf-kd">{{ b.kind }}</span>
                <span :class="['pf-st', { warn: b.uncertain || b.changed }]">{{ stateOf(b) }}</span>
              </button>
              <button type="button" class="pf-ref" :aria-label="`Refer in chat: ${nameOf(b)}`" title="Refer in chat" @click="referBox(b)"><Icon name="message" :size="14" /></button>
              <div v-if="sel === b.key && b.uncertain" class="pf-fix">
                <button type="button" class="pf-btn" @click="patch(b, { right: true })"><Icon name="check" :size="14" />Box is right</button>
                <button type="button" class="pf-btn" @click="patch(b, { ignored: true })"><Icon name="x" :size="14" />Not an element</button>
              </div>
            </li>
          </ul>
        </section>
        <section v-if="f && f.gone.length" class="pf-sec">
          <h4 class="pf-h4">Removed from the design<span class="num">{{ f.gone.length }}</span></h4>
          <ul class="pf-rows"><li v-for="b in f.gone" :key="b.key" class="gone"><span class="pf-row"><i class="pf-sq gone" aria-hidden="true" /><span class="pf-nm">{{ nameOf(b) }}</span><span class="pf-kd">{{ b.kind }}</span></span></li></ul>
        </section>
        <section v-if="leftOut.length" class="pf-sec">
          <h4 class="pf-h4">Left out<span class="num">{{ leftOut.length }}</span></h4>
          <ul class="pf-rows">
            <li v-for="b in leftOut" :key="b.key" class="out"><span class="pf-row"><i class="pf-sq" aria-hidden="true" /><span class="pf-nm">{{ nameOf(b) }}</span><span class="pf-kd">{{ b.kind }}</span></span>
              <button type="button" class="pf-btn sm" @click="patch(b, { ignored: false })">Put back</button></li>
          </ul>
        </section>
      </div>
    </div>

    <Teleport to="body">
      <Transition name="pf-pop">
        <div v-if="menu" ref="menuEl" class="pf-menu" role="menu" :style="menuAt" @keydown.down.prevent="($event.target as HTMLElement).parentElement?.nextElementSibling?.querySelector('button')?.focus()" @keydown.up.prevent="($event.target as HTMLElement).parentElement?.previousElementSibling?.querySelector('button')?.focus()">
          <template v-if="menu.kind === 'box'">
            <div><button type="button" role="menuitem" @click="act('refer')"><Icon name="message" :size="14" />Refer in chat</button></div>
            <div v-if="editable(menuBox)"><button type="button" role="menuitem" @click="act('right')"><Icon name="check" :size="14" />Box is right</button></div>
            <div><button type="button" role="menuitem" @click="act('ignore')"><Icon name="x" :size="14" />Not an element</button></div>
          </template>
          <template v-else>
            <div><button type="button" role="menuitem" @click="act('refer')"><Icon name="message" :size="14" />Refer in chat</button></div>
            <div><button type="button" role="menuitem" @click="act('add')"><Icon name="plus" :size="14" />Add as element</button></div>
          </template>
        </div>
      </Transition>
    </Teleport>
  </div>
</template>

<style scoped>
.pf{display:grid;gap:12px;container-type:inline-size}
.pf-bar{display:flex;align-items:center;gap:8px;min-height:44px}
.pf-back{flex:none;display:inline-flex;align-items:center;gap:4px;min-height:36px;padding:0 12px 0 8px;border:1px solid var(--line);border-radius:999px;background:transparent;color:var(--ink);font:600 13px/1 var(--body);cursor:pointer}
.pf-back:hover,.pf-ic:not(:disabled):hover,.pf-btn:not(:disabled):hover{background:var(--track)}
.pf-strip{flex:1;display:flex;align-items:center;gap:4px;margin:0;padding:2px;list-style:none;overflow-x:auto;overscroll-behavior:contain;scrollbar-width:none}
.pf-strip button{display:flex;align-items:center;gap:8px;height:40px;padding:3px;border:1px solid transparent;border-radius:8px;background:transparent;color:var(--ink);cursor:pointer}
.pf-strip button.on{border-color:var(--line);background:var(--track);padding-right:10px}
.pf-strip img{display:block;height:32px;width:auto;border-radius:3px;background:var(--panel-2)}
.pf-strip-nm{font:600 12.5px/1 var(--body);white-space:nowrap}
.pf-title{flex:1;margin:0;color:var(--ink);font:600 14px/1.3 var(--body)}
.pf-of{flex:none;color:var(--muted);font:500 12px/1 var(--mono)}
.pf-ic{flex:none;display:grid;place-items:center;width:36px;height:36px;border:0;border-radius:10px;background:transparent;color:var(--ink);cursor:pointer}
.pf-ic:disabled{color:var(--muted);opacity:.4;cursor:default}
.pf-note{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:8px 10px;border:1px solid var(--line);border-radius:10px;background:var(--panel-2);color:var(--muted);font-size:13px}
.pf-note p{flex:1;margin:0;min-width:180px;line-height:1.45}
.pf-note.warn{border-color:color-mix(in srgb,var(--warn) 45%,transparent);background:var(--warn-bg);color:var(--ink)}
.pf-btn{display:inline-flex;align-items:center;gap:6px;white-space:nowrap;min-height:32px;padding:0 12px;border:1px solid var(--line);border-radius:999px;background:transparent;color:var(--ink);font:600 12.5px/1 var(--body);cursor:pointer;transition:background-color .15s var(--ease)}
.pf-btn:disabled{opacity:.5;cursor:default}
.pf-btn.sm{min-height:28px;padding:0 10px}
.pf-spin{animation:pf-spin 1s linear infinite}
@keyframes pf-spin{to{transform:rotate(360deg)}}
.pf-none{margin:0;color:var(--muted);font-size:13px}

.pf-body{display:grid;grid-template-columns:minmax(0,1fr);gap:16px;align-items:start}
.pf.tall .pf-left{justify-self:center;width:min(100%,264px)}
@container (min-width:520px){.pf.tall .pf-body{grid-template-columns:264px minmax(0,1fr)}.pf.tall .pf-left{width:264px}}
.pf-fig{position:relative;width:100%;border-radius:8px;overflow:hidden;background:var(--panel-2);box-shadow:0 0 0 1px var(--line);touch-action:none;user-select:none;cursor:crosshair}
.pf-sk{animation:pf-sk 1.4s ease-in-out infinite}
@keyframes pf-sk{50%{opacity:.5}}
.pf-fig img{position:absolute;inset:0;width:100%;height:100%;display:block;pointer-events:none}
.pf-ov{position:absolute;inset:0}
.pf-box{position:absolute;padding:0;border:0;border-radius:2px;background:transparent;pointer-events:none;box-shadow:0 0 0 1px rgb(255 255 255 / .38),0 0 0 2px rgb(0 0 0 / .22);transition:box-shadow .12s var(--ease),background-color .12s var(--ease)}
.pf-box.vision,.pf-box.owner{box-shadow:none;
  --c:rgb(255 255 255 / .7);
  background:linear-gradient(var(--c),var(--c)) 0 0/8px 1.5px no-repeat,linear-gradient(var(--c),var(--c)) 0 0/1.5px 8px no-repeat,
    linear-gradient(var(--c),var(--c)) 100% 0/8px 1.5px no-repeat,linear-gradient(var(--c),var(--c)) 100% 0/1.5px 8px no-repeat,
    linear-gradient(var(--c),var(--c)) 0 100%/8px 1.5px no-repeat,linear-gradient(var(--c),var(--c)) 0 100%/1.5px 8px no-repeat,
    linear-gradient(var(--c),var(--c)) 100% 100%/8px 1.5px no-repeat,linear-gradient(var(--c),var(--c)) 100% 100%/1.5px 8px no-repeat}
.pf-box.owner{--c:var(--accent)}
.pf-box.hot{box-shadow:0 0 0 1.5px var(--accent),0 0 0 3px rgb(0 0 0 / .25);background-color:color-mix(in srgb,var(--accent) 14%,transparent)}
.pf-box.sel{box-shadow:0 0 0 2px var(--accent),0 0 0 4px rgb(0 0 0 / .3);background-color:color-mix(in srgb,var(--accent) 20%,transparent)}
.pf-box.moving{opacity:.25}
.pf-box:focus-visible{outline:2px solid var(--on);outline-offset:2px}
.pf-q{position:absolute;top:-7px;left:-7px;display:grid;place-items:center;width:14px;height:14px;border-radius:50%;background:var(--warn);color:#111;font:700 9.5px/1 var(--body);font-style:normal;box-shadow:0 0 0 1.5px rgb(0 0 0 / .35)}
.pf-q.chg{left:auto;right:-7px}
.pf-h{position:absolute;width:10px;height:10px;border-radius:2px;background:#fff;box-shadow:0 0 0 1.5px var(--accent);pointer-events:auto}
.pf-h::before{content:"";position:absolute;inset:-8px}
.pf-h[data-h=nw]{left:-5px;top:-5px;cursor:nwse-resize}.pf-h[data-h=se]{right:-5px;bottom:-5px;cursor:nwse-resize}
.pf-h[data-h=ne]{right:-5px;top:-5px;cursor:nesw-resize}.pf-h[data-h=sw]{left:-5px;bottom:-5px;cursor:nesw-resize}
.pf-drag{position:absolute;border:1.5px dashed var(--accent);background:color-mix(in srgb,var(--accent) 12%,transparent);border-radius:2px;pointer-events:none}

.pf-list{display:grid;align-content:start;gap:10px;min-width:0}
.pf-count{margin:0;color:var(--muted);font-size:13px}
.pf-count b{color:var(--ink);font:700 24px/1 var(--mono);margin-right:2px}
.pf-sub{margin:-6px 0 0;color:var(--muted);font-size:12.5px;line-height:1.4}
.pf-sec{display:grid;gap:2px}
.pf-h4{margin:4px 0 2px;display:flex;align-items:baseline;gap:8px;color:var(--ink);font:700 12.5px/1.3 var(--body);text-transform:none}
.pf-h4 .num{color:var(--muted);font:500 11.5px/1 var(--mono)}
.pf-unc{display:inline-flex;align-items:center;gap:4px;color:var(--muted);font:500 11.5px/1 var(--body)}
.pf-unc i{display:grid;place-items:center;width:13px;height:13px;border-radius:50%;background:var(--warn);color:#111;font:700 9px/1 var(--body);font-style:normal}
.pf-rows{list-style:none;margin:0;padding:0;display:grid;gap:1px}
.pf-rows li{position:relative;display:flex;flex-wrap:wrap;align-items:center;border-radius:8px;transition:background-color .12s var(--ease)}
.pf-rows li.hot,.pf-rows li.sel{background:var(--track)}
.pf-rows li.sel{box-shadow:inset 2px 0 0 var(--accent)}
.pf-row{flex:1;display:flex;align-items:center;gap:8px;min-height:36px;padding:4px 8px;border:0;border-radius:8px;background:transparent;color:var(--ink);text-align:left;font:inherit;cursor:pointer}
span.pf-row{cursor:default}
.pf-row:focus-visible,.pf-ref:focus-visible,.pf-btn:focus-visible,.pf-back:focus-visible,.pf-ic:focus-visible,.pf-strip button:focus-visible{outline:2px solid var(--on);outline-offset:-2px}
.pf-sq{flex:none;width:11px;height:11px;border-radius:2px;box-shadow:inset 0 0 0 1.5px var(--muted)}
.pf-sq.vision,.pf-sq.owner{box-shadow:none;background:linear-gradient(var(--muted),var(--muted)) 0 0/4px 1.5px no-repeat,linear-gradient(var(--muted),var(--muted)) 0 0/1.5px 4px no-repeat,linear-gradient(var(--muted),var(--muted)) 100% 100%/4px 1.5px no-repeat,linear-gradient(var(--muted),var(--muted)) 100% 100%/1.5px 4px no-repeat}
.pf-sq.owner{--muted:var(--accent)}
.pf-sq.gone{box-shadow:inset 0 0 0 1.5px var(--muted);opacity:.5}
.pf-nm{flex:0 1 auto;min-width:0;font-size:13px;line-height:1.35;overflow-wrap:anywhere}
.pf-kd{flex:none;color:var(--muted);font:500 11px/1 var(--mono)}
.pf-st{flex:none;margin-left:auto;color:var(--muted);font-size:12px}
.pf-st.warn{color:var(--warn)}
.gone .pf-nm,.out .pf-nm{color:var(--muted)}
.gone .pf-nm{text-decoration:line-through}
.out .pf-btn{margin-right:4px}
.pf-ref{flex:none;display:grid;place-items:center;width:36px;height:36px;border:0;border-radius:8px;background:transparent;color:var(--muted);cursor:pointer;opacity:0;transition:opacity .15s var(--ease)}
.pf-rows li:hover .pf-ref,.pf-rows li.sel .pf-ref,.pf-ref:focus-visible{opacity:1}
@media (hover:none){.pf-ref{opacity:1}}
.pf-fix{flex-basis:100%;display:flex;flex-wrap:wrap;gap:6px;padding:2px 8px 8px 27px}

.pf-menu{position:fixed;z-index:1000;min-width:200px;padding:4px;border:1px solid var(--line);border-radius:12px;background:var(--panel);box-shadow:0 12px 32px rgb(0 0 0 / .45);transform-origin:top left}
.pf-menu button{display:flex;align-items:center;gap:10px;width:100%;min-height:36px;padding:0 10px;border:0;border-radius:7px;background:transparent;color:var(--ink);font:500 13px/1 var(--body);text-align:left;cursor:pointer}
.pf-menu button:hover,.pf-menu button:focus-visible{background:var(--track);outline:none}
.pf-pop-enter-active,.pf-pop-leave-active{transition:opacity .12s var(--ease),transform .12s var(--ease)}
.pf-pop-enter-from,.pf-pop-leave-to{opacity:0;transform:scale(.96)}
@media (prefers-reduced-motion:reduce){
  .pf-pop-enter-active,.pf-pop-leave-active{transition:opacity .12s linear}
  .pf-pop-enter-from,.pf-pop-leave-to{transform:none}
  .pf-spin,.pf-sk{animation:none}
  .pf-box,.pf-rows li{transition:none}
}
</style>
