<script setup lang="ts">
// A modal sheet over the app, a <dialog> in the top layer: the rest is inert, and popovers and menus go into the dialog.
// Esc and a click outside close it (not with `keep`). The caller gives the Mac app's sheet size. Opens with scale + opacity on the pop curve, instant under Reduce Motion.
// `fit`: the sheet takes the height of what it shows, at most `height`. A later change of its content (a next step, a picture that comes)
// moves the height smoothly; the first height is set before the first frame, so the sheet never opens at the wrong size.
import { nextTick, onBeforeUnmount, ref, watch } from "vue";
import { vModal } from "../../ui/modal";
/** `hidden`: open and mounted, but not shown (another sheet stands in for it meanwhile). `keep`: a click outside does not close it
 *  (work that must not get lost, such as a running sign-in); Esc and the sheet's own buttons still do. */
const p = defineProps<{ open: boolean; width: number; height: number; label: string; fit?: boolean; hidden?: boolean; keep?: boolean }>();
const emit = defineEmits<{ close: [] }>();
const box = ref<HTMLElement | null>(null), inner = ref<HTMLElement | null>(null), fitH = ref(0), moving = ref(false);
let seen: ResizeObserver | null = null;
watch(inner, (el) => {
  seen?.disconnect(); seen = null; fitH.value = 0; moving.value = false;
  if (!el || !p.fit) return;
  seen = new ResizeObserver(() => {
    // offsetHeight, not the bounding box: the sheet opens scaled to .97, and a scaled box measures 3 % too short, so the last line lost its padding
    const h = el.offsetHeight;
    if (h === fitH.value) return;
    // the first height is set at once; each later one moves, from the frame after the first
    if (fitH.value) moving.value = true;
    fitH.value = h;
  });
  seen.observe(el);
});
onBeforeUnmount(() => seen?.disconnect());
watch(() => p.open, async (o) => {
  if (o) { await nextTick(); if (!box.value?.contains(document.activeElement)) box.value?.focus(); }
}, { immediate: true });
</script>

<template>
  <Teleport to="body">
    <Transition name="an-sheet">
      <dialog v-if="open" v-modal class="an-sheet-wrap an-app" :class="{ hid: hidden }" @pointerdown.self="keep || emit('close')" @keydown.esc.stop.prevent="emit('close')">
        <div v-if="fit" ref="box" class="an-sheet fit" :class="{ moving }" role="dialog" aria-modal="true" :aria-label="label" tabindex="-1" :style="{ '--w': width + 'px', '--h': (fitH ? Math.min(fitH + 40, height) : height) + 'px' }"><div ref="inner" class="an-sheet-in"><slot /></div></div>
        <div v-else ref="box" class="an-sheet" role="dialog" aria-modal="true" :aria-label="label" tabindex="-1" :style="{ '--w': width + 'px', '--h': height + 'px' }"><slot /></div>
      </dialog>
    </Transition>
  </Teleport>
</template>

<style scoped>
.an-sheet-wrap{position:fixed;inset:0;z-index:50;display:grid;place-items:center;background:color-mix(in srgb,var(--an-shade) 38%,transparent)}
.an-sheet{display:flex;flex-direction:column;gap:12px;box-sizing:border-box;width:min(var(--w),calc(100vw - 32px));height:min(var(--h),calc(100dvh - 32px));min-height:0;padding:20px;--an-r:var(--an-radius-sheet);--an-inset:20px;border-radius:var(--an-r);background:var(--an-panel);box-shadow:inset 0 0 0 .75px var(--an-ink-12),0 24px 64px color-mix(in srgb,var(--an-shade) 35%,transparent);overflow:hidden;outline:0}
/* a sheet's footer buttons stand in its bottom corner: they take the sheet's inner radius, not the pill */
.an-sheet :deep(> :last-child > .an-btn){border-radius:var(--an-r-in)}
.an-sheet-wrap.hid{visibility:hidden}
/* fit: the inner column has its own height; the sheet follows it (padding 20 + 20) */
.an-sheet.fit{justify-content:flex-start}
.an-sheet-in{display:flex;flex-direction:column;gap:12px;flex:none;min-height:0}
.an-sheet.fit.moving{transition:height var(--an-dur-pop) var(--an-ease-pop)}
.an-sheet-enter-active,.an-sheet-leave-active{transition:opacity var(--an-dur-pop) var(--an-ease-pop)}
.an-sheet-enter-active .an-sheet,.an-sheet-leave-active .an-sheet{transition:transform var(--an-dur-pop) var(--an-ease-pop)}
.an-sheet-enter-from,.an-sheet-leave-to{opacity:0}
.an-sheet-enter-from .an-sheet,.an-sheet-leave-to .an-sheet{transform:scale(.97)}
@media (prefers-reduced-motion:reduce){.an-sheet.fit.moving,.an-sheet-enter-active,.an-sheet-leave-active,.an-sheet-enter-active .an-sheet,.an-sheet-leave-active .an-sheet{transition:none}}
</style>
