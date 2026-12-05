<script setup lang="ts">
// The one "Refer in chat" popover of the Sidekick panel (web/src/works/referMenu.ts). It listens on the panel: right-click on a
// marked thing, a text selection inside one, or Shift+F10 / the menu key on a focused one opens it there. Its first entry
// holds the reference's chip above the composer; a mark's own entries follow. Esc closes it first (before the panel), and
// focus goes back to where it was. It sits on <body>, above sticky headers, and stays inside the window.
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import { LINK_LABEL, REFER_LABEL, SOURCE_LABEL, closeRefer, copyLinkNow, hasSource, markAt, openSourceNow, referMenu, referNow, showRefer } from "../../works/referMenu";

const props = defineProps<{ root: HTMLElement | null }>();
const el = ref<HTMLElement | null>(null);
const W = 260, H = 36;
const extra = computed(() => referMenu.mark?.extra?.() ?? []);
const at = computed(() => {
  const h = H * (3 + extra.value.length) + 8;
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
/** A right press on a marked row must not focus its field: the row's edit mode stays on a left click (page 10 S21). */
function onDown(e: MouseEvent) { if (e.button === 2 && markAt(e.target as Element)) e.preventDefault(); }
function onContext(e: MouseEvent) {
  const m = markAt(e.target as Element);
  if (!m) return;
  e.preventDefault();
  showRefer(m.mark, e.clientX, e.clientY, quoteIn(m.el), m.el.closest<HTMLElement>("button, [tabindex], a") ?? (m.el as HTMLElement));
}
/** the keys that open it on what has focus: the menu key, Shift+F10, and ⇧⌘R (Ctrl+Shift+R off a Mac; page 10 "Refer anything") */
const isReferKey = (e: KeyboardEvent) => e.key === "ContextMenu" || (e.shiftKey && e.key === "F10") || (e.shiftKey && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "r");
function onKey(e: KeyboardEvent) {
  if (!isReferKey(e)) return;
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
  bound?.removeEventListener("contextmenu", onContext); bound?.removeEventListener("keydown", onKey); bound?.removeEventListener("mouseup", onUp); bound?.removeEventListener("mousedown", onDown);
  bound = r;
  r?.addEventListener("contextmenu", onContext); r?.addEventListener("keydown", onKey); r?.addEventListener("mouseup", onUp); r?.addEventListener("mousedown", onDown);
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
        <button type="button" role="menuitem" class="cur" @click="referNow()"><span class="l">{{ REFER_LABEL }}</span><kbd>⇧⌘R</kbd></button>
        <button type="button" role="menuitem" @click="copyLinkNow()"><span class="l">{{ LINK_LABEL }}</span></button>
        <button type="button" role="menuitem" :disabled="!hasSource()" :title="hasSource() ? undefined : 'This has no chat message behind it'" @click="openSourceNow()"><span class="l">{{ SOURCE_LABEL }}</span></button>
        <button v-for="x in extra" :key="x.label" type="button" role="menuitem" @click="run(x.run)"><span class="l">{{ x.label }}</span></button>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
/* page 10 "Refer anything": 260 wide, radius 14, padding 6, the lifted tile fill; rows 36 at radius 10, 13.5 px, a key hint */
.skm{position:fixed;z-index:1000;display:flex;flex-direction:column;width:260px;padding:6px;border-radius:14px;background:var(--tile-hi);box-shadow:0 18px 50px rgba(0,0,0,.6);transform-origin:top left}
.skm button{display:flex;align-items:center;gap:10px;width:100%;height:36px;padding:0 10px;border:0;border-radius:10px;background:transparent;color:var(--ink);font:500 13.5px/1 var(--body);text-align:left;cursor:pointer}
.skm .l{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.skm button:disabled{color:var(--muted);cursor:default}
.skm kbd{flex:none;font:400 12.5px var(--body);color:var(--muted)}
.skm button:hover,.skm button:focus-visible,.skm:not(:focus-within) button.cur{background:color-mix(in srgb,var(--ink) 11%,transparent);outline:none}
.skm-pop-enter-active,.skm-pop-leave-active{transition:opacity .14s var(--ease),transform .14s var(--ease)}
.skm-pop-enter-from,.skm-pop-leave-to{opacity:0;transform:scale(.97)}
@media (prefers-reduced-motion:reduce){.skm-pop-enter-active,.skm-pop-leave-active{transition:opacity .1s linear}.skm-pop-enter-from,.skm-pop-leave-to{transform:none}}
</style>
