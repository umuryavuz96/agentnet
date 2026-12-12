<script setup lang="ts">
// A modal sheet over the app, a <dialog> in the top layer: the rest is inert, and popovers and menus go into the dialog.
// Esc and a click outside close it. The caller gives the Mac app's sheet size. Opens with scale + opacity on the pop curve, instant under Reduce Motion.
import { nextTick, ref, watch } from "vue";
import { vModal } from "../../ui/modal";
const p = defineProps<{ open: boolean; width: number; height: number; label: string }>();
const emit = defineEmits<{ close: [] }>();
const box = ref<HTMLElement | null>(null);
watch(() => p.open, async (o) => {
  if (o) { await nextTick(); if (!box.value?.contains(document.activeElement)) box.value?.focus(); }
}, { immediate: true });
</script>

<template>
  <Teleport to="body">
    <Transition name="an-sheet">
      <dialog v-if="open" v-modal class="an-sheet-wrap an-app" @pointerdown.self="emit('close')" @keydown.esc.stop.prevent="emit('close')">
        <div ref="box" class="an-sheet" role="dialog" aria-modal="true" :aria-label="label" tabindex="-1" :style="{ '--w': width + 'px', '--h': height + 'px' }"><slot /></div>
      </dialog>
    </Transition>
  </Teleport>
</template>

<style scoped>
.an-sheet-wrap{position:fixed;inset:0;z-index:50;display:grid;place-items:center;background:color-mix(in srgb,var(--an-shade) 38%,transparent)}
.an-sheet{display:flex;flex-direction:column;gap:12px;box-sizing:border-box;width:min(var(--w),calc(100vw - 32px));height:min(var(--h),calc(100dvh - 32px));min-height:0;padding:20px;--an-r:var(--an-radius-sheet);--an-inset:20px;border-radius:var(--an-r);background:var(--an-panel);box-shadow:inset 0 0 0 .75px var(--an-ink-12),0 24px 64px color-mix(in srgb,var(--an-shade) 35%,transparent);overflow:hidden;outline:0}
/* a sheet's footer buttons stand in its bottom corner: they take the sheet's inner radius, not the pill */
.an-sheet :deep(> :last-child > .an-btn){border-radius:var(--an-r-in)}
.an-sheet-enter-active,.an-sheet-leave-active{transition:opacity var(--an-dur-pop) var(--an-ease-pop)}
.an-sheet-enter-active .an-sheet,.an-sheet-leave-active .an-sheet{transition:transform var(--an-dur-pop) var(--an-ease-pop)}
.an-sheet-enter-from,.an-sheet-leave-to{opacity:0}
.an-sheet-enter-from .an-sheet,.an-sheet-leave-to .an-sheet{transform:scale(.97)}
@media (prefers-reduced-motion:reduce){.an-sheet-enter-active,.an-sheet-leave-active,.an-sheet-enter-active .an-sheet,.an-sheet-leave-active .an-sheet{transition:none}}
</style>
