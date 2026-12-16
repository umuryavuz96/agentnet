<script setup lang="ts">
// A connector's mark on a tool row (Connectors.swift ConnectorTile): the bundled logo drawn in its brand colour on a
// clear ground, else the server's first letter on a small tile. 16 in a row, 17 side by side, 18 alone in a capsule.
// `icon`: the maker's own icon of a service of the public catalog, drawn as a picture in its own colours. It wins over the rest. In
// the dark theme it sits on a light plate, so that a black mark shows. A picture that does not load gives way to the logo, then the letter.
// The default slot replaces the letter: a host that has one neutral mark for a thing with no logo (RowLogo.vue).
import { computed, ref, watch } from "vue";
import { connectorName, logoKey } from "../toolText";
import { brandOf } from "../../../../../plugin/shared/providers";

const FILES = import.meta.glob<string>("./*.svg", { query: "?url", import: "default", eager: true });
/** `src` and `color`: a logo that is not bundled, such as one of the public catalog (served by agentnet as a plain picture). */
const props = withDefaults(defineProps<{ server: string; size?: number; src?: string | null; color?: string; icon?: string | null }>(), { size: 18, src: null, color: undefined, icon: null });
const broken = ref(false);
watch(() => props.icon, () => { broken.value = false; });
const pic = computed(() => (props.icon && !broken.value ? props.icon : null));
const key = computed(() => logoKey(props.server));
const src = computed(() => FILES[`./connector-${key.value}.svg`] ?? props.src ?? null);
const mask = computed(() => ({ maskImage: `url("${src.value}")`, WebkitMaskImage: `url("${src.value}")`, background: brandOf(key.value) ?? props.color ?? "var(--an-ink)" }));
</script>

<template>
  <span class="logo" :class="{ pic }" :style="{ width: size + 'px', height: size + 'px', '--logo-r0': size / 4 + 'px' }" :title="connectorName(server)" aria-hidden="true">
    <img v-if="pic" class="icon" :src="pic" alt="" draggable="false" decoding="async" @error="broken = true">
    <i v-else-if="src" class="mark" :style="mask" />
    <slot v-else><b class="letter">{{ connectorName(server).slice(0, 1).toUpperCase() }}</b></slot>
  </span>
</template>

<style scoped>
.logo{display:inline-grid;place-items:center;flex:none}
.mark{display:block;width:calc(100% - 2px);height:calc(100% - 2px);-webkit-mask-size:contain;mask-size:contain;-webkit-mask-repeat:no-repeat;mask-repeat:no-repeat;-webkit-mask-position:center;mask-position:center}
/* the plate: the same box in both themes, so a theme switch moves nothing; its ground is light only in the dark theme.
   Its radius is --logo-r: a host tile that holds it sets it to its own inner radius (concentric corners). */
.pic{--r:var(--logo-r,var(--logo-r0));border-radius:var(--r);transition:background-color var(--an-dur-hover)}
:root:not([data-theme="light"]) .pic{background:var(--an-logo-plate)}
.icon{display:block;width:calc(100% - 4px);height:calc(100% - 4px);object-fit:contain;border-radius:max(calc(var(--r) - 2px),calc(var(--r) / 2))}
.letter{display:grid;place-items:center;width:100%;height:100%;border-radius:5px;background:var(--an-ink-14);font:var(--an-font-badge);color:var(--an-ink)}
</style>
