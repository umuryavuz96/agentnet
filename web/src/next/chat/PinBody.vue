<script setup lang="ts">
// A pin's body (agentnet-mac Sources/Chat/Shelf/ShelfView.swift PinBody). The body's height really moves on the pin
// spring, so the sheet around it (edge, corners, fill, shadow) grows and folds as one card and the chat above travels
// with the shelf (the feed holds its end as it gets shorter). What the body holds stays where it is, under the header:
// it is uncovered from the top down as it fades in, and fades out before it is covered. A pin may say something while
// folded (the `folded` slot): the two swap in the same box, one fading over the other, never one beside the other.
// A switch in mid-flight goes on from the height and fade on screen.
import { nextTick, onBeforeUnmount, ref, watch } from "vue";
import { reduced, timing } from "./motion";

const props = defineProps<{ open: boolean }>();
const box = ref<HTMLElement | null>(null), inner = ref<HTMLElement | null>(null), rest = ref<HTMLElement | null>(null);
/** in the page: shown, or still fading away */
const held = ref(props.open), resting = ref(!props.open);
/** which of the two is on its way out: it lies over the other, out of the flow */
const leaving = ref<"open" | "rest" | null>(null);
let runs: Animation[] = [];
const stop = () => { for (const a of runs) a.cancel(); runs = []; leaving.value = null; };
const seen = (el: HTMLElement | null) => (el ? getComputedStyle(el).opacity : "0");
watch(() => props.open, async (open) => {
  // read first: mid-flight these are the height and fades on screen
  const from = box.value?.getBoundingClientRect().height ?? 0, was = { open: seen(inner.value), rest: seen(rest.value) };
  stop();
  if (reduced()) { held.value = open; resting.value = !open; return; }
  held.value = resting.value = true;
  leaving.value = open ? "rest" : "open";
  await nextTick();
  if (props.open !== open || !box.value) return; // switched again, or gone
  const come = open ? inner.value : rest.value, go = open ? rest.value : inner.value;
  const how = timing(box.value, "pin"), ms = Number(how.duration) || 0;
  const grow = box.value.animate([{ height: `${from}px` }, { height: `${come?.offsetHeight ?? 0}px` }], { ...how, fill: "forwards" });
  runs = [grow];
  // the old words are gone in the first third; the new ones arrive as the card makes room for them
  if (go) runs.push(go.animate([{ opacity: open ? was.rest : was.open }, { opacity: 0 }], { duration: ms * 0.3, easing: "ease-out", fill: "forwards" }));
  if (come) runs.push(come.animate([{ opacity: open ? was.open : was.rest, transform: "translateY(-4px)" }, { opacity: 1, transform: "none" }], { duration: ms * 0.55, delay: ms * 0.1, easing: "cubic-bezier(.23,1,.32,1)", fill: "both" }));
  try { await grow.finished; } catch { return; } // cancelled by the next switch
  held.value = open; resting.value = !open;
  await nextTick();
  if (runs[0] === grow) stop();
});
onBeforeUnmount(stop);
</script>

<template>
  <div ref="box" class="pin-body" :class="{ moving: leaving }">
    <div v-if="resting && $slots.folded" ref="rest" class="pin-in" :class="{ gone: leaving === 'rest' }"><slot name="folded" /></div>
    <div v-if="held" ref="inner" class="pin-in" :class="{ gone: leaving === 'open' }"><slot /></div>
  </div>
</template>

<style scoped>
.pin-body{position:relative}
/* clipped only while it moves, so a resting body cuts no focus ring */
.moving{overflow:hidden}
/* its children's margins count in the height */
.pin-in{display:flow-root}
.gone{position:absolute;top:0;left:0;right:0;pointer-events:none}
</style>
