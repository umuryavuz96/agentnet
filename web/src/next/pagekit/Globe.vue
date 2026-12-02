<script setup lang="ts">
// The one agent mark (canvas ".mark.g"): a dotted globe in the agent's hue whose motion is the agent's state. globe.ts
// draws it; this component holds the canvas and says which agent, which state, which size. A change of state is a
// change of size from the globe's centre (globeMotion.ts): the slot keeps its size, the canvas in it is scaled.
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { agentHue, nameHash } from "../../components/chat/agentHue";
import { net } from "../../net";
import { timing } from "../chat/motion";
import { globeBorn, globeState } from "./globeState";
import { calmMotion, lightTheme, mountGlobe, onBirth } from "./globeHost";
import { FADE_MS, SCALE, TOKEN, settle, transition, type Phase } from "./globeMotion";
import type { GlobeLook, GlobeState } from "./globe";

const props = withDefaults(defineProps<{
  name: string; size?: number;
  /** Set where the caller knows better than the live row (the map card's own state). */
  state?: GlobeState;
  /** Beside a moving mark (a feed turn beside the working line): never faster than idle, and never born. */
  still?: boolean;
}>(), { size: 15 });

const state = computed<GlobeState>(() => {
  const s = props.state ?? globeState(net.agents, props.name);
  return props.still && s === "running" ? "idle" : s;
});
// what the canvas draws: it follows `state` beat by beat (an idle globe stays idle until it has collapsed)
const drawn = ref<GlobeState>(state.value);
const look = computed<GlobeLook>(() => ({ hue: agentHue(props.name), state: drawn.value, light: lightTheme.value, seed: (nameHash(props.name) % 997) / 997 }));
// drawn at twice its size at least, so it stays sharp when the map zooms in
const px = computed(() => Math.round(props.size * Math.max(2, typeof devicePixelRatio === "number" ? devicePixelRatio : 2)));

type Layer = { canvas: HTMLCanvasElement; globe: ReturnType<typeof mountGlobe> };
const el = ref<HTMLElement>();
let top: Layer | null = null, run: Animation | null = null;
const sized = (scale: number) => `scale(${scale})`;

/** A fresh canvas in the slot, drawn as `drawn` at that state's size. */
function layer(): Layer {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = px.value;
  canvas.style.transform = sized(SCALE[drawn.value]);
  el.value!.append(canvas);
  return { canvas, globe: mountGlobe(el.value!, canvas, look.value) };
}
// a handed-over canvas cannot change size, so each size gets a fresh one
function mount() {
  run?.cancel(); run = null;
  top?.globe.drop();
  drawn.value = state.value;
  el.value!.replaceChildren();
  top = layer();
}

/** Runs the beats on the canvas from the size it has now (`from` 0: a globe that is born, `delay` ms from now), so a new
 *  state half way takes over without a jump. The canvas's own style is where it rests, whatever happens to a beat. */
function play(phases: Phase[], from?: number, delay = 0) {
  const { canvas } = top!;
  let at = from ?? new DOMMatrixReadOnly(getComputedStyle(canvas).transform).a;
  run?.cancel();
  canvas.style.transform = sized(SCALE[state.value]);
  const beat = (i: number, start?: number) => {
    const p = phases[i];
    if (!p) { run = null; return; }
    drawn.value = p.look;
    const a = canvas.animate([{ transform: sized(at) }, { transform: sized(p.scale) }], { ...timing(canvas, TOKEN[p.beat]), delay: i ? 0 : delay, fill: "both" });
    if (start !== undefined) a.startTime = start; // it began when the beat before ended, not a page frame later: two beats are one motion
    run = a; at = p.scale;
    // the next beat is on before this one lets go
    a.finished.then(() => { if (run === a) { beat(i + 1, a.startTime == null ? undefined : Number(a.startTime) + Number(a.effect!.getComputedTiming().endTime)); a.cancel(); } }, () => {});
  };
  beat(0);
}

const appear = (canvas: HTMLCanvasElement, delay = 0) => canvas.animate([{ opacity: 0 }, { opacity: 1 }], { duration: FADE_MS, easing: "ease", delay, fill: "backwards" });
/** The globe is born, `delay` ms from now: out of its centre as the working globe (Reduce Motion: it fades in). A mark
 *  beside a moving one is never born, and neither is a stopped agent's. */
function born(delay = 0) {
  if (!top || props.still || state.value === "stopped") return;
  if (calmMotion.value) appear(top.canvas, delay); else play(transition(null, state.value), 0, delay);
}
let unlist = () => {};
/** Reduce Motion: the old globe fades out over the new one fading in, each at its own size; nothing scales. */
function fade() {
  const old = top!.canvas, from = getComputedStyle(old).opacity;
  top!.globe.drop(); // its canvas keeps the last picture, which holds still here
  Object.assign(old.style, { position: "absolute", inset: "0" });
  const gone = () => old.remove();
  old.animate([{ opacity: from }, { opacity: 0 }], { duration: FADE_MS, easing: "ease", fill: "forwards" }).finished.then(gone, gone);
  drawn.value = state.value;
  top = layer();
  appear(top.canvas);
}

onMounted(() => {
  top = layer();
  unlist = onBirth(el.value!, born); // a card that comes in later says so (globeHost bearGlobes)
  if (globeBorn(net.agents, props.name)) born(); // a new agent: its session is starting
});
watch(px, mount, { flush: "post" });
watch(state, (to) => {
  if (!top) return;
  if (calmMotion.value) return fade();
  const phases = transition(drawn.value, to);
  if (phases.length) play(phases); else if (run) play([settle(to)]);
});
watch(() => [look.value.hue, look.value.state, look.value.light, look.value.seed].join(), () => top?.globe.look(look.value));
onBeforeUnmount(() => { unlist(); run?.cancel(); top?.globe.drop(); });
</script>

<template>
  <span ref="el" class="gl" :data-state="state" :data-hue="look.hue" :style="{ width: size + 'px', height: size + 'px' }" aria-hidden="true" />
</template>

<style scoped>
.gl{display:inline-block;position:relative;flex:none;border-radius:50%}
.gl :deep(canvas){display:block;width:100%;height:100%}
</style>
