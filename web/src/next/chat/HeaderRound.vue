<script setup lang="ts">
// A single header button on its own round glass (agentnet-mac ViewSwitcher.swift HeaderRound): 36 in the main window,
// 32 in a pane or a chat window. The name is the tooltip.
import Icon from "../../ui/Icon.vue";
import type { IconName } from "../../ui/icons";

defineProps<{ icon: IconName; name: string; small?: boolean; current?: boolean; flip?: boolean; /** the Sidekick panel's own button: 30 px, radius 8, a hairline instead of glass (page 10) */ square?: boolean }>();
</script>

<template>
  <button type="button" class="round" :class="{ small, square, 'an-glass': !square }" :aria-label="name" :title="name" :aria-pressed="current">
    <span><Icon :name="icon" :size="14" :class="{ flip }" /></span>
  </button>
</template>

<style scoped>
.round{display:grid;place-items:center;flex:none;width:36px;height:36px;padding:4px;border:0;border-radius:50%;color:var(--an-ink);cursor:pointer}
.round.small{width:32px;height:32px}
span{display:grid;place-items:center;width:100%;height:100%;border-radius:50%;transition:background var(--an-dur-hover) var(--an-ease-hover)}
.round:hover span{background:var(--an-ink-8)}
.round[aria-pressed="true"] span{background:var(--an-ink-14)}
.flip{transform:rotate(180deg)}
/* the panel's square button: 30 x 30 drawn, 44 x 44 to hit (the ::after), radius 8 */
.round.square{position:relative;width:30px;height:30px;padding:0;border:1px solid var(--line);border-radius:8px;background:transparent;color:var(--muted)}
.round.square::after{content:"";position:absolute;inset:-7px}
.round.square span{border-radius:7px}
.round.square:hover{color:var(--ink)}
</style>
