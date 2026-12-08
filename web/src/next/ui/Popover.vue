<script setup lang="ts">
// A glass popover above everything (teleported to body): anchored under or beside an element, or at a point (a
// right-click). Esc, an outside click or a scroll that moves the anchor closes it; focus goes in and comes back to the anchor.
// Opens with scale .96 + opacity on the pop curve (AccountPicker.swift:288-292), instant under Reduce Motion.
import { nextTick, onBeforeUnmount, ref, watch } from "vue";
import { closesOnScroll } from "./popoverScroll";
const p = withDefaults(defineProps<{ /** a named look for the box ("soft": the Sidekick switcher, page 10) */ look?: string;
  open: boolean; anchor?: HTMLElement | null; at?: { x: number; y: number } | null;
  place?: "below" | "right"; width?: number; label?: string;
}>(), { place: "below" });
const emit = defineEmits<{ close: [] }>();
const box = ref<HTMLElement | null>(null);
const pos = ref({ left: 0, top: 0, origin: "top left" });
const GAP = 6, EDGE = 8;

function placeIt() {
  const el = box.value; if (!el) return;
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
const outside = (e: PointerEvent) => { const t = e.target as Node; if (!box.value?.contains(t) && !p.anchor?.contains(t)) emit("close"); };
const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); emit("close"); } };
const onScroll = (e: Event) => { const t = e.target as Node; if (!box.value?.contains(t) && closesOnScroll(t, p.at ? null : p.anchor)) emit("close"); };
function bind(on: boolean) {
  const f = on ? addEventListener : removeEventListener;
  f("pointerdown", outside as EventListener, true); f("keydown", key as EventListener, true); f("scroll", onScroll, true); f("resize", placeIt);
}
let back: HTMLElement | null = null;
watch(() => p.open, async (o) => {
  bind(o);
  if (o) {
    back = document.activeElement as HTMLElement | null;
    await nextTick(); placeIt();
    box.value?.querySelector<HTMLElement>("[autofocus],button:not(:disabled),[tabindex]:not([tabindex='-1']),input")?.focus();
  } else if (back && document.contains(back)) back.focus();
}, { immediate: true });
onBeforeUnmount(() => bind(false));
</script>

<template>
  <Teleport to="body">
    <Transition name="an-pop">
      <div v-if="open" ref="box" :class="['an-pop', 'an-glass', 'an-app', look]" role="dialog" :aria-label="label" :style="{ left: pos.left + 'px', top: pos.top + 'px', width: width ? width + 'px' : undefined, transformOrigin: pos.origin }">
        <slot />
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.an-pop{position:fixed;z-index:1000;min-width:180px;max-height:calc(100vh - 16px);overflow:auto;padding:6px;--an-r:var(--an-radius-card);--an-inset:6px;border-radius:var(--an-r);background:var(--an-glass-sheen),var(--an-pop-fill);box-shadow:var(--an-glass-edge),var(--an-shadow-pop)}
.an-pop-enter-active{transition:transform var(--an-dur-pop) var(--an-ease-pop),opacity var(--an-dur-pop) var(--an-ease-pop)}
.an-pop-leave-active{transition:opacity calc(var(--an-dur-pop) * .6) var(--an-ease-hover)}
.an-pop-enter-from{transform:scale(.96);opacity:0}
.an-pop-leave-to{opacity:0}
</style>
