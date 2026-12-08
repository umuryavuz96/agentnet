<script setup lang="ts">
// The grip of a resize handle: 5 x 40 px, drawn over the handle's line and taking no width (owner 10825). One piece for the
// split divider and the Sidekick edge. A host marks itself `data-grip` and IS the line: 1 px wide on the last px left of its pane,
// 9 px to grab, the grip centred on it. No host moves the grip. The grip lights (--an-grab) while the host is hovered, focused or
// `.on` (a drag), or while a side panel is dragged or its edge is hot (ui/panelResize.ts); the line lights, 1 px, on a drag or focus.
// The host says only which colour the ring takes from the surface behind it (--grip-ring).
</script>

<template><span class="an-grip" aria-hidden="true" /></template>

<style>
[data-grip]{position:absolute;z-index:2;top:0;bottom:0;left:-1px;width:1px;outline:none;touch-action:none}
[data-grip][data-grip]:focus-visible{outline:none}
[data-grip]::before{content:"";position:absolute;top:0;bottom:0;left:-4px;width:9px}
[data-grip]::after{content:"";position:absolute;top:0;bottom:0;left:0;width:1px;background:var(--an-grab);opacity:0;pointer-events:none;transition:opacity var(--an-dur-hover) var(--an-ease-hover)}
[data-grip]:is(.on,:focus-visible)::after,.side-panel.sp-drag [data-grip]::after{opacity:1}
.an-grip{position:absolute;top:calc(50% - 20px);left:-2px;width:5px;height:40px;border-radius:2.5px;background:color-mix(in srgb,var(--an-ink) 34%,var(--an-bg));box-shadow:0 0 0 1px var(--grip-ring,var(--an-bg));pointer-events:none;transition:background var(--an-dur-hover) var(--an-ease-hover)}
[data-grip]:is(:hover,:focus-visible,.on) > .an-grip,.side-panel:is(.sp-edge,.sp-drag) [data-grip] > .an-grip{background:var(--an-grab)}
</style>
