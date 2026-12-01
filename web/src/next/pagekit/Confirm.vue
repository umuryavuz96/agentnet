<script setup lang="ts">
// A short question before a write (the Mac app's confirmation dialog): a popover under the button that asked.
import Popover from "../ui/Popover.vue";
import AnButton from "../ui/AnButton.vue";
defineProps<{ open: boolean; anchor?: HTMLElement | null; title: string; note?: string; action: string; danger?: boolean }>();
defineEmits<{ yes: []; close: [] }>();
</script>

<template>
  <Popover :open="open" :anchor="anchor" :width="280" :label="title" @close="$emit('close')">
    <div class="an-confirm">
      <b>{{ title }}</b>
      <p v-if="note">{{ note }}</p>
      <div><AnButton small @click="$emit('close')">Cancel</AnButton><AnButton small autofocus :kind="danger ? 'danger' : 'primary'" @click="$emit('yes')">{{ action }}</AnButton></div>
    </div>
  </Popover>
</template>

<style scoped>
.an-confirm{display:flex;flex-direction:column;gap:8px;padding:8px;font:var(--an-font-small)}
.an-confirm b{font-weight:600;overflow-wrap:anywhere}
.an-confirm p{margin:0;color:var(--an-muted)}
.an-confirm div{display:flex;justify-content:flex-end;gap:8px}
</style>
