<script setup lang="ts">
// The end of a background job's output in a box of one height, so lines arriving never resize the card. It follows
// the newest line until the reader scrolls up, and again once they are back at the end.
import { onMounted, ref, watch } from "vue";
import { follows, type Line } from "./tail";

const props = defineProps<{ lines: Line[]; /** said while there is no line */ empty: string }>();
const box = ref<HTMLElement | null>(null);
// Where the reader is gets read right before new lines are drawn, not from scroll events: those come a frame late,
// and a line landing in between would count as the reader having scrolled up.
let follow = true, placed = 0;
const place = () => { const b = box.value; if (!b) return; if (follow) b.scrollTop = b.scrollHeight; placed = b.scrollTop; };
onMounted(place);
watch(() => props.lines, () => { if (box.value) follow = follows(follow, box.value, placed); }, { flush: "pre" });
watch(() => props.lines, place, { flush: "post" });
</script>

<template>
  <div ref="box" class="log" role="log" aria-live="off" aria-label="Output" tabindex="0">
    <div v-for="l in lines" :key="l.n" class="ln">{{ l.text }}</div>
    <div v-if="!lines.length" class="none">{{ empty }}</div>
  </div>
</template>

<style scoped>
/* twelve lines; less in a short window, where the shelf must leave room for the thread */
.log{height:min(232px,30vh);box-sizing:border-box;margin:6px 0 4px;padding:8px 10px;overflow:hidden auto;overscroll-behavior:contain;scrollbar-width:thin;border-radius:var(--an-radius-tool);background:var(--an-card);box-shadow:inset 0 0 0 1px var(--an-ink-8);font:var(--an-font-code);line-height:18px;color:var(--an-ink)}
.ln{min-height:18px;white-space:pre-wrap;overflow-wrap:anywhere}
.none{color:var(--an-muted)}
</style>
