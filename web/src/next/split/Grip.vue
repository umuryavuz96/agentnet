<script setup lang="ts">
// The grip of a resize handle: 5 x 40 px, drawn over the handle's line and taking no width (owner 10825). One piece for the
// split divider and the Sidekick edge. A host marks itself `data-grip`; the grip lights (--an-grab) while the host is hovered,
// focused or `.on` (a drag), or while a side panel is dragged or its edge is hot (ui/panelResize.ts). The host says where the grip
// sits across the line (--grip-x) and which colour its ring takes from the surface behind it (--grip-ring).
</script>

<template><span class="an-grip" aria-hidden="true" /></template>

<style>
.an-grip{position:absolute;top:calc(50% - 20px);left:var(--grip-x,-2px);width:5px;height:40px;border-radius:2.5px;background:color-mix(in srgb,var(--an-ink) 34%,var(--an-bg));box-shadow:0 0 0 1px var(--grip-ring,var(--an-bg));pointer-events:none;transition:background var(--an-dur-hover) var(--an-ease-hover)}
[data-grip]:is(:hover,:focus-visible,.on) > .an-grip,.side-panel:is(.sp-edge,.sp-drag) [data-grip] > .an-grip{background:var(--an-grab)}
</style>
