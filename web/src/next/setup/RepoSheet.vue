<script setup lang="ts">
// "Connect repo" from the map: the same form as the first-run window, in a sheet.
import Sheet from "../pagekit/Sheet.vue";
import Icon from "../../ui/Icon.vue";
import RepoConnect from "./RepoConnect.vue";

defineProps<{ open: boolean; mac?: boolean }>();
const emit = defineEmits<{ close: [] }>();
</script>

<template>
  <Sheet :open="open" :width="560" :height="280" label="Connect a repo" @close="emit('close')">
    <header class="head">
      <div class="titles"><h2>Connect a repo</h2><p>It shows on the map as a team. The director starts its agents in their own git worktrees.</p></div>
      <button type="button" class="x" aria-label="Close" @click="emit('close')"><Icon name="x" :size="16" /></button>
    </header>
    <RepoConnect :mac="mac" />
  </Sheet>
</template>

<style scoped>
.head{display:flex;align-items:flex-start;gap:12px;flex:none}
.titles{flex:1;min-width:0}
h2{margin:0;font:var(--an-font-cover-title)}
p{margin:2px 0 0;font:var(--an-font-small);color:var(--an-muted)}
.x{flex:none;display:grid;place-items:center;width:32px;height:32px;padding:0;border:0;border-radius:50%;background:var(--an-ink-8);cursor:pointer}
</style>
