<script setup lang="ts">
// A figure whose characters roll: a character that changes slides out upward while the new one slides in from below.
// Each place is a column as wide as its character (tabular figures), so the line never changes width while it rolls.
// Transform and opacity only; with reduced motion the character is swapped.
import { computed } from "vue";
import { costChars } from "../cardParts";
const props = defineProps<{ text: string }>();
const chars = computed(() => costChars(props.text));
</script>

<template>
  <span class="rt" :aria-label="text" role="text"><span v-for="(c, i) in chars" :key="i" class="rc" aria-hidden="true"><span class="rs">{{ c }}</span><Transition name="rr"><span :key="c" class="rv">{{ c }}</span></Transition></span></span>
</template>

<style scoped>
.rt{display:inline-flex;font-variant-numeric:tabular-nums;white-space:pre}
.rc{position:relative;display:inline-block;clip-path:inset(0);line-height:inherit}
.rs{visibility:hidden}
.rv{position:absolute;left:0;top:0}
.rr-enter-active,.rr-leave-active{transition:opacity .35s cubic-bezier(.23,1,.32,1),transform .35s cubic-bezier(.23,1,.32,1)}
.rr-enter-from{opacity:0;transform:translateY(70%)}
.rr-leave-to{opacity:0;transform:translateY(-70%)}
@media (prefers-reduced-motion:reduce){.rr-enter-active,.rr-leave-active{transition:none}.rr-enter-from,.rr-leave-to{transform:none}}
</style>
