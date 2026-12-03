<script setup lang="ts">
// The one "Refer in chat" popover of the Sidekick panel (web/src/works/referMenu.ts). It listens on the panel: right-click on a
// marked thing, a text selection inside one, or Shift+F10 / the menu key on a focused one opens it there. Its first entry
// holds the reference's chip above the composer; a mark's own entries follow. Esc closes it first (before the panel), and
// focus goes back to where it was. It sits on <body>, above sticky headers, and stays inside the window.
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import Icon from "../../ui/Icon.vue";
import { REFER_LABEL, closeRefer, markAt, referMenu, referNow, showRefer } from "../../works/referMenu";

const props = defineProps<{ root: HTMLElement | null }>();
const el = ref<HTMLElement | null>(null);
const W = 220, H = 44;
const extra = computed(() => referMenu.mark?.extra?.() ?? []);
const at = computed(() => {
  const h = H * (1 + extra.value.length) + 8;
  return { left: `${Math.max(8, Math.min(referMenu.x, innerWidth - W - 8))}px`, top: `${Math.max(8, Math.min(referMenu.y, innerHeight - h - 8))}px` };
});

/** The selected words, when the whole selection sits inside `inside`. */
function quoteIn(inside: Element): string | null {
  const s = getSelection();
  if (!s || s.isCollapsed || !s.rangeCount) return null;
  const r = s.getRangeAt(0);
  if (!inside.contains(r.commonAncestorContainer)) return null;
  const t = s.toString().trim();
  return t.length >= 2 ? t : null;
}
function onContext(e: MouseEvent) {
  const m = markAt(e.target as Element);
  if (!m) return;
  e.preventDefault();
  showRefer(m.mark, e.clientX, e.clientY, quoteIn(m.el), m.el.closest<HTMLElement>("button, [tabindex], a") ?? (m.el as HTMLElement));
}
function onKey(e: KeyboardEvent) {
  if (!(e.key === "ContextMenu" || (e.shiftKey && e.key === "F10"))) return;
  const m = markAt(e.target as Element);
  if (!m) return;
  e.preventDefault();
  const r = m.el.getBoundingClientRect();
  showRefer(m.mark, r.left + 8, r.bottom + 4, quoteIn(m.el), e.target as HTMLElement);
}
function onUp(e: MouseEvent) {
  if (e.button !== 0) return;
  setTimeout(() => { // the selection is final after the mouseup
    const m = markAt(e.target as Element), q = m ? quoteIn(m.el) : null;
    if (!m || !q) return;
    const r = getSelection()!.getRangeAt(0).getBoundingClientRect();
    showRefer(m.mark, r.right, r.bottom + 6, q, null);
  });
}
let bound: HTMLElement | null = null;
const bind = (r: HTMLElement | null) => {
  bound?.removeEventListener("contextmenu", onContext); bound?.removeEventListener("keydown", onKey); bound?.removeEventListener("mouseup", onUp);
  bound = r;
  r?.addEventListener("contextmenu", onContext); r?.addEventListener("keydown", onKey); r?.addEventListener("mouseup", onUp);
};
watch(() => props.root, bind, { immediate: true });

// Esc closes the popover before anything else hears it; a press outside closes it too
function esc(e: KeyboardEvent) { if (e.key === "Escape" && referMenu.open) { e.preventDefault(); e.stopPropagation(); closeRefer(); } }
function away(e: PointerEvent) { if (referMenu.open && !el.value?.contains(e.target as Node)) closeRefer(false); }
watch(() => referMenu.open, (o) => {
  if (o) { addEventListener("keydown", esc, true); addEventListener("pointerdown", away, true); void nextTick(() => el.value?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true })); }
  else { removeEventListener("keydown", esc, true); removeEventListener("pointerdown", away, true); }
});
onBeforeUnmount(() => { bind(null); closeRefer(false); removeEventListener("keydown", esc, true); removeEventListener("pointerdown", away, true); });
function move(e: KeyboardEvent, d: number) {
  const bs = [...(el.value?.querySelectorAll<HTMLElement>("button") ?? [])], i = bs.indexOf(e.target as HTMLElement);
  bs[(i + d + bs.length) % bs.length]?.focus();
}
function run(fn: () => void) { closeRefer(); fn(); }
</script>

<template>
  <Teleport to="body">
    <Transition name="skm-pop">
      <div v-if="referMenu.open" ref="el" class="skm" data-sidekick-refer role="menu" :aria-label="REFER_LABEL" :style="at" @keydown.down.prevent="move($event, 1)" @keydown.up.prevent="move($event, -1)" @keydown.tab.prevent="closeRefer()">
        <button type="button" role="menuitem" @click="referNow()"><Icon name="message" :size="14" />{{ REFER_LABEL }}</button>
        <button v-for="x in extra" :key="x.label" type="button" role="menuitem" @click="run(x.run)"><Icon :name="x.icon" :size="14" />{{ x.label }}</button>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.skm{position:fixed;z-index:1000;display:grid;width:220px;padding:4px;border:1px solid var(--line);border-radius:12px;background:var(--panel);box-shadow:0 12px 32px rgb(0 0 0 / .45);transform-origin:top left}
/* concentric: popover 12, border 1, padding 4 -> item 7 */
.skm button{display:flex;align-items:center;gap:10px;width:100%;min-height:44px;padding:0 10px;border:0;border-radius:7px;background:transparent;color:var(--ink);font:500 13px/1 var(--body);text-align:left;cursor:pointer}
.skm button:hover,.skm button:focus-visible{background:var(--track);outline:none}
.skm-pop-enter-active,.skm-pop-leave-active{transition:opacity .14s var(--ease),transform .14s var(--ease)}
.skm-pop-enter-from,.skm-pop-leave-to{opacity:0;transform:scale(.97)}
@media (prefers-reduced-motion:reduce){.skm-pop-enter-active,.skm-pop-leave-active{transition:opacity .1s linear}.skm-pop-enter-from,.skm-pop-leave-to{transform:none}}
</style>
