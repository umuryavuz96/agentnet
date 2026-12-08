<script setup lang="ts">
// The pane's own buttons, in both headers of WorkPanel: full screen and its own window in the main window, "Dock back" in the
// Sidekick window, and Hide.
import Icon from "../../ui/Icon.vue";

defineProps<{ sheet: boolean; full?: boolean; win?: boolean }>();
const emit = defineEmits<{ close: []; full: []; detach: []; dock: [] }>();
</script>

<template>
  <button v-if="win" type="button" class="sk-ib" data-sidekick-dock aria-label="Dock back" title="Dock back into the main window" @click="emit('dock')"><Icon name="panel-right" :size="16" /></button>
  <template v-else>
    <template v-if="!sheet">
      <button type="button" class="sk-ib" data-sidekick-full :aria-pressed="full" :aria-label="full ? 'Leave full screen' : 'Full screen'" :title="full ? 'Leave full screen (⌘⇧F or Esc)' : 'Full screen (⌘⇧F)'" @click="emit('full')"><Icon :name="full ? 'minimize' : 'maximize'" :size="16" /></button>
      <button type="button" class="sk-ib" data-sidekick-detach aria-label="Open in its own window" title="Open in its own window" @click="emit('detach')"><Icon name="external-link" :size="16" /></button>
    </template>
    <button type="button" class="sk-ib" data-sidekick-close aria-label="Hide Sidekick" title="Hide Sidekick" @click="emit('close')"><Icon name="panel-right" :size="16" /></button>
  </template>
</template>
