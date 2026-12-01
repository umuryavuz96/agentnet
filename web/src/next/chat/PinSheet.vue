<script setup lang="ts">
// One sheet of the shelf (agentnet-mac Sources/Chat/Shelf/ShelfView.swift PinSheet): solid, round on top, running down
// behind the sheet in front. Each sheet nearer the composer lies over the one above and is a step darker
// (a very small step in light, where grey sheets read muddy).
import type { Depth } from "./shelf";

defineProps<{ depth: Depth; tint?: boolean; /** runs behind the composer by its tuck */ last?: boolean }>();
</script>

<template>
  <div class="sheet" :class="{ tint, last }" :style="{ marginLeft: depth.inset + 'px', marginRight: depth.inset + 'px', zIndex: depth.z, '--dark': depth.darken }">
    <slot />
  </div>
</template>

<style scoped>
.sheet{position:relative;min-width:0;padding:6px 14px 24px;border-radius:18px 18px 0 0;background:linear-gradient(color-mix(in srgb,var(--an-shade) calc(var(--dark) * var(--an-sheet-veil) * 100%),transparent),color-mix(in srgb,var(--an-shade) calc(var(--dark) * var(--an-sheet-veil) * 100%),transparent)),linear-gradient(color-mix(in srgb,var(--an-sheen) 4%,transparent),transparent 80px),var(--an-card);box-shadow:inset 0 .75px 0 var(--an-ink-12),inset 1.5px 0 0 var(--an-ink-12),inset -1.5px 0 0 var(--an-ink-12),0 -3px 8px color-mix(in srgb,var(--an-shade) var(--an-sheet-shadow),transparent);margin-bottom:-18px;transition:margin-left var(--an-dur-pin) var(--an-ease-pin),margin-right var(--an-dur-pin) var(--an-ease-pin)}
.sheet.tint{background:linear-gradient(color-mix(in srgb,var(--an-shade) calc(var(--dark) * var(--an-sheet-veil) * 100%),transparent),color-mix(in srgb,var(--an-shade) calc(var(--dark) * var(--an-sheet-veil) * 100%),transparent)),linear-gradient(color-mix(in srgb,var(--an-pend) 16%,transparent),color-mix(in srgb,var(--an-pend) 16%,transparent)),linear-gradient(color-mix(in srgb,var(--an-sheen) 4%,transparent),transparent 80px),var(--an-card)}
/* the sheet runs on behind the ones in front, so no gap opens while a folding sheet travels down; the shelf clips it */
.sheet::after{content:"";position:absolute;left:0;right:0;top:calc(100% - 1px);height:600px;background:linear-gradient(color-mix(in srgb,var(--an-shade) calc(var(--dark) * var(--an-sheet-veil) * 100%),transparent),color-mix(in srgb,var(--an-shade) calc(var(--dark) * var(--an-sheet-veil) * 100%),transparent)),var(--an-card);pointer-events:none}
.sheet.tint::after{background:linear-gradient(color-mix(in srgb,var(--an-shade) calc(var(--dark) * var(--an-sheet-veil) * 100%),transparent),color-mix(in srgb,var(--an-shade) calc(var(--dark) * var(--an-sheet-veil) * 100%),transparent)),linear-gradient(color-mix(in srgb,var(--an-pend) 16%,transparent),color-mix(in srgb,var(--an-pend) 16%,transparent)),var(--an-card)}
/* the front sheet runs 20 down behind the composer */
.sheet.last{padding-bottom:26px;margin-bottom:-20px}
@media (prefers-reduced-motion:reduce){.sheet{transition:none}}
</style>
