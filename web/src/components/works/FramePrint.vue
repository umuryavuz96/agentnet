<script setup lang="ts">
// One small print of a frame with its element boxes (the owner's board, skf-th and skf-mb): match solid green, differ amber
// with a dot, not built dashed grey with hatching, not checked hollow. The Pages and the Flow layout both draw it. The parent
// sizes it; the boxes are placed in per cent of the picture, so they scale with it.
import { place } from "../../works/pictures";
import type { Mark } from "../../../../src/net/works/pictureTypes";

defineProps<{ src: string; size: { w: number; h: number }; marks: Mark[] }>();
</script>

<template>
  <span class="fp" aria-hidden="true">
    <img :src="src" alt="" loading="lazy" decoding="async" />
    <i v-for="(m, i) in marks" :key="i" :class="m.state" :style="place(m, size)" />
  </span>
</template>

<style scoped>
/* :where keeps the parent's position and size rules in front of these */
:where(.fp){position:relative;display:block}
.fp{border-radius:4px;overflow:hidden;background:#fff;box-shadow:0 0 0 1px color-mix(in srgb,var(--ink) 14%,transparent)}
.fp img{position:absolute;inset:0;width:100%;height:100%;display:block;object-fit:cover}
.fp i{position:absolute;box-sizing:border-box;border:1px solid var(--c);border-radius:1.5px;background:color-mix(in srgb,var(--c) 22%,transparent)}
.match{--c:var(--on)}
.differ{--c:var(--pend)}
.missing,.unchecked{--c:#6a6f7b} /* the print is the app's own light paper, in both themes */
.fp i.differ::after{content:"";position:absolute;right:-2px;top:-2px;width:4px;height:4px;border-radius:50%;background:var(--pend);box-shadow:0 0 0 1px rgb(0 0 0 / .3)}
.fp i.missing{border-style:dashed;background:repeating-linear-gradient(135deg,rgb(20 22 28 / .22) 0 1px,transparent 1px 4px)}
.fp i.unchecked{background:none}
</style>
