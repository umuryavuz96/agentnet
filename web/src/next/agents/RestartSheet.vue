<script setup lang="ts">
// The question before a restart. Mounted once, at the app's root: the card menus and the chat headers open it.
import { computed, ref, watch } from "vue";
import Sheet from "../pagekit/Sheet.vue";
import AnButton from "../ui/AnButton.vue";
import { director, restartAgent } from "./actions";
import { directorName } from "../../director";


// the name stays while the sheet leaves
const name = ref("");
watch(() => director.askRestart, (n) => { if (n) name.value = n; }, { immediate: true });
const root = computed(() => name.value === directorName());
const title = computed(() => (root.value ? "Restart the director fresh?" : `Restart ${name.value}?`));
</script>

<template>
  <Sheet :open="!!director.askRestart" :width="420" :height="210" :label="title" @close="director.askRestart = null">
    <b>{{ title }}</b>
    <p v-if="root">It first writes a handoff note (up to 90 seconds). Then it stops for about a minute and starts again from that note. This conversation ends. Other agents keep running.</p>
    <p v-else>Its session stops and starts again with the same conversation, name, boss and team. What it is doing right now is cut off, including background commands. Messages sent meanwhile arrive afterwards.</p>
    <div><AnButton @click="director.askRestart = null">Cancel</AnButton><AnButton kind="danger" @click="restartAgent(name)">{{ root ? "Restart fresh" : "Restart" }}</AnButton></div>
  </Sheet>
</template>

<style scoped>
b{overflow-wrap:anywhere}
p{margin:0;flex:1;min-height:0;overflow-y:auto;font:var(--an-font-small);color:var(--an-muted)}
div{display:flex;justify-content:flex-end;gap:8px}
</style>
