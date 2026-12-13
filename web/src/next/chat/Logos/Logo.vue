<script setup lang="ts">
// A connector's mark on a tool row (Connectors.swift ConnectorTile): the bundled logo drawn in its brand colour on a
// clear ground, else the server's first letter on a small tile. 16 in a row, 17 side by side, 18 alone in a capsule.
import { computed } from "vue";
import { connectorName, logoKey } from "../toolText";
import { brandOf } from "../../../../../plugin/hooks/providers";

const FILES = import.meta.glob<string>("./*.svg", { query: "?url", import: "default", eager: true });
/** `src` and `color`: a logo that is not bundled, such as one of the public catalog (served by agentnet as a plain picture). */
const props = withDefaults(defineProps<{ server: string; size?: number; src?: string | null; color?: string }>(), { size: 18, src: null, color: undefined });
const key = computed(() => logoKey(props.server));
const src = computed(() => FILES[`./connector-${key.value}.svg`] ?? props.src ?? null);
const mask = computed(() => ({ maskImage: `url("${src.value}")`, WebkitMaskImage: `url("${src.value}")`, background: brandOf(key.value) ?? props.color ?? "var(--an-ink)" }));
</script>

<template>
  <span class="logo" :style="{ width: size + 'px', height: size + 'px' }" :title="connectorName(server)" aria-hidden="true">
    <i v-if="src" class="mark" :style="mask" />
    <b v-else class="letter">{{ connectorName(server).slice(0, 1).toUpperCase() }}</b>
  </span>
</template>

<style scoped>
.logo{display:inline-grid;place-items:center;flex:none}
.mark{display:block;width:calc(100% - 2px);height:calc(100% - 2px);-webkit-mask-size:contain;mask-size:contain;-webkit-mask-repeat:no-repeat;mask-repeat:no-repeat;-webkit-mask-position:center;mask-position:center}
.letter{display:grid;place-items:center;width:100%;height:100%;border-radius:5px;background:var(--an-ink-14);font:var(--an-font-badge);color:var(--an-ink)}
</style>
