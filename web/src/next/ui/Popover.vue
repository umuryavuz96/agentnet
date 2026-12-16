<script setup lang="ts">
// A glass popover in the browser's top layer (popover="auto"): anchored under or beside an element with CSS anchor
// positioning, or at a point (a right-click). The browser closes it on Esc and on an outside click. A scroll that moves the
// anchor also closes it; focus goes in and comes back to the anchor. Opens with scale .96 + opacity on the pop curve
// (AccountPicker.swift:288-292), instant under Reduce Motion.
import { nextTick, onBeforeUnmount, ref, useId, watch } from "vue";
import { modals } from "../../ui/modal";
import { closesOnScroll } from "./popoverScroll";
const p = withDefaults(defineProps<{ /** a named look for the box ("soft": the Sidekick switcher, page 10) */ look?: string;
  open: boolean; anchor?: HTMLElement | null; at?: { x: number; y: number } | null;
  place?: "below" | "right"; width?: number; /** a least width in px: the box grows to its widest row past it, so no label is cut (AGENT-1258) */ minWidth?: number; label?: string;
}>(), { place: "below" });
const emit = defineEmits<{ close: [] }>();
const box = ref<HTMLElement | null>(null);
const pos = ref<{ left?: number; top?: number; origin: string }>({ origin: "top left" });
const host = ref<HTMLElement | string>("body");
const tied = ref(false); // CSS places the box against its anchor
const name = "--an-pop-" + useId().replace(/[^\w-]/g, "");
const GAP = 6, EDGE = 8;
let held: HTMLElement | null = null;

/** The numbers, for a popover at a point or with no anchor, and for a browser with no anchor positioning. */
function placeByHand(el: HTMLElement) {
  const w = el.offsetWidth, h = el.offsetHeight;
  let left: number, top: number;
  if (p.at) { left = p.at.x; top = p.at.y; }
  else if (p.anchor) {
    const r = p.anchor.getBoundingClientRect();
    if (p.place === "right") { left = r.right + GAP + 4; top = r.top; } else { left = r.left; top = r.bottom + GAP; }
  } else { left = (innerWidth - w) / 2; top = (innerHeight - h) / 3; }
  const flipUp = top + h > innerHeight - EDGE;
  left = Math.max(EDGE, Math.min(left, innerWidth - w - EDGE));
  top = flipUp ? Math.max(EDGE, (p.at ? p.at.y : p.anchor ? p.anchor.getBoundingClientRect().top - GAP : top) - h) : top;
  pos.value = { left, top, origin: `${flipUp ? "bottom" : "top"} left` };
}
async function show() {
  tied.value = !p.at && !!p.anchor && CSS.supports("anchor-name: --a");
  pos.value = { origin: "top left" };
  await nextTick();
  const el = box.value; if (!el || !p.open) return;
  if (tied.value) { held = p.anchor!; held.style.setProperty("anchor-name", name); el.style.setProperty("position-anchor", name); }
  // source: a popover opened from inside another one nests in it, so the first one stays open
  (el.showPopover as (o: { source?: HTMLElement }) => void).call(el, { source: p.anchor ?? undefined });
  if (tied.value) {
    el.style.setProperty("--an-w", el.offsetWidth + "px"); // the CSS keeps this width inside the window
    if (el.getBoundingClientRect().top < p.anchor!.getBoundingClientRect().top) pos.value = { origin: "bottom left" };
  } else { placeByHand(el); await nextTick(); }
  el.querySelector<HTMLElement>("[autofocus],button:not(:disabled),[tabindex]:not([tabindex='-1']),input")?.focus();
}
function untie() { if (held?.style.getPropertyValue("anchor-name") === name) held.style.removeProperty("anchor-name"); held = null; }
const toggled = (e: Event) => { if ((e as ToggleEvent).newState === "closed" && p.open && e.target === box.value) emit("close"); };
// the browser closes on Esc; the key goes no further, so a sheet or a page below does not act on it too
const key = (e: KeyboardEvent) => { if (e.key === "Escape") e.stopPropagation(); };
const onScroll = (e: Event) => { const t = e.target as Node; if (!box.value?.contains(t) && closesOnScroll(t, p.at ? null : p.anchor)) emit("close"); };
const onResize = () => { if (!tied.value && box.value) placeByHand(box.value); };
function bind(on: boolean) {
  const f = on ? addEventListener : removeEventListener;
  f("keydown", key as EventListener, true); f("scroll", onScroll, true); f("resize", onResize);
}
let back: HTMLElement | null = null;
watch(() => p.open, (o) => {
  bind(o);
  if (o) {
    back = document.activeElement as HTMLElement | null;
    host.value = p.anchor?.closest<HTMLElement>("dialog") ?? modals.value.at(-1) ?? "body"; // outside a modal it is inert
    void show();
  } else {
    // leave the top layer now; display stays, so the leave transition still draws
    if (box.value?.matches(":popover-open")) box.value.hidePopover();
    if (back && document.contains(back)) back.focus();
  }
}, { immediate: true });
// a second right click moves the point while the box stays open
watch(() => [p.at?.x, p.at?.y], () => { if (p.open && p.at && box.value) placeByHand(box.value); }, { flush: "post" });
onBeforeUnmount(() => { bind(false); untie(); });
</script>

<template>
  <Teleport :to="host">
    <Transition name="an-pop" @after-leave="untie">
      <div v-if="open" ref="box" popover="auto" :class="['an-pop', 'an-glass', 'an-app', look, tied && 'tied', tied && place]" role="dialog" :aria-label="label" :style="{ left: pos.left === undefined ? undefined : pos.left + 'px', top: pos.top === undefined ? undefined : pos.top + 'px', width: width ? width + 'px' : undefined, minWidth: minWidth ? minWidth + 'px' : undefined, transformOrigin: pos.origin }" @toggle="toggled">
        <slot />
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
/* inset, margin, border, size and display take the browser's [popover] look away; display:block lets a closed one fade out */
.an-pop{position:fixed;inset:auto;display:block;margin:0;border:0;width:max-content;height:fit-content;z-index:1000;min-width:180px;max-width:calc(100vw - 16px);max-height:calc(100vh - 16px);overflow:auto;padding:6px;--an-r:var(--an-radius-card);--an-inset:6px;border-radius:var(--an-r);background:var(--an-glass-sheen),var(--an-pop-fill);box-shadow:var(--an-glass-edge),var(--an-shadow-pop)}
/* under or beside the anchor, 8 px inside the window; it goes above when there is no room, else to the top edge */
.tied{left:max(8px,min(anchor(left),100vw - var(--an-w,0px) - 8px));top:calc(anchor(bottom) + 6px);margin-bottom:8px;position-try-fallbacks:--an-pop-above,--an-pop-edge}
.tied.right{left:max(8px,min(anchor(right) + 10px,100vw - var(--an-w,0px) - 8px));top:anchor(top)}
@position-try --an-pop-above{top:auto;bottom:calc(anchor(top) + 6px);margin-bottom:0}
@position-try --an-pop-edge{top:8px;bottom:auto}
.an-pop-enter-active{transition:transform var(--an-dur-pop) var(--an-ease-pop),opacity var(--an-dur-pop) var(--an-ease-pop)}
.an-pop-leave-active{transition:opacity calc(var(--an-dur-pop) * .6) var(--an-ease-hover)}
.an-pop-enter-from{transform:scale(.96);opacity:0}
.an-pop-leave-to{opacity:0}
</style>
