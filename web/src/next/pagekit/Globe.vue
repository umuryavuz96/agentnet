<script setup lang="ts">
// The one agent mark (canvas ".mark.g"): a dotted globe in the agent's hue whose motion is the agent's state. globe.ts
// draws it; this component holds the canvas and says which agent, which state, which size.
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { agentHue, nameHash } from "../../components/chat/agentHue";
import { net } from "../../net";
import { globeState } from "./globeState";
import { lightTheme, mountGlobe } from "./globeHost";
import type { GlobeLook, GlobeState } from "./globe";

const props = withDefaults(defineProps<{
  name: string; size?: number;
  /** Set where the caller knows better than the live row (the map card's own state). */
  state?: GlobeState;
  /** Beside a moving mark (a feed turn beside the working line): never faster than idle. */
  still?: boolean;
}>(), { size: 15 });

const state = computed<GlobeState>(() => {
  const s = props.state ?? globeState(net.agents, props.name);
  return props.still && s === "running" ? "idle" : s;
});
const look = computed<GlobeLook>(() => ({ hue: agentHue(props.name), state: state.value, light: lightTheme.value, seed: (nameHash(props.name) % 997) / 997 }));
// drawn at twice its size at least, so it stays sharp when the map zooms in
const px = computed(() => Math.round(props.size * Math.max(2, typeof devicePixelRatio === "number" ? devicePixelRatio : 2)));

const el = ref<HTMLElement>();
let globe: ReturnType<typeof mountGlobe> | null = null;
// a handed-over canvas cannot change size, so each size gets a fresh one
function mount() {
  globe?.drop();
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = px.value;
  el.value!.replaceChildren(canvas);
  globe = mountGlobe(el.value!, canvas, look.value);
}
onMounted(mount);
watch(px, mount, { flush: "post" });
watch(() => [look.value.hue, look.value.state, look.value.light, look.value.seed].join(), () => globe?.look(look.value));
onBeforeUnmount(() => globe?.drop());
</script>

<template>
  <span ref="el" class="gl" :data-state="state" :data-hue="look.hue" :style="{ width: size + 'px', height: size + 'px' }" aria-hidden="true" />
</template>

<style scoped>
.gl{display:inline-block;flex:none;border-radius:50%}
.gl :deep(canvas){display:block;width:100%;height:100%}
</style>
