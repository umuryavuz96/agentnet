<script setup lang="ts">
// The question before a restart. Mounted once, at the app's root: the card menus and the chat headers open it. An agent that does not
// run (stopped or asleep) gets Start: nothing of it is cut off.
import { computed, ref, watch } from "vue";
import Sheet from "../pagekit/Sheet.vue";
import AnButton from "../ui/AnButton.vue";
import { director, restartAgent, restartAsk } from "./actions";
import { directorName, directorState } from "../../director";
import { rowOf } from "../chat/view";
import { runsNow } from "./agent";


// the name stays while the sheet leaves
const name = ref("");
watch(() => director.askRestart, (n) => { if (n) name.value = n; }, { immediate: true });
const ask = computed(() => restartAsk(name.value, runsNow(rowOf(directorState.agents, name.value)), name.value === directorName()));
const title = computed(() => ask.value.title);
</script>

<template>
  <Sheet :open="!!director.askRestart" :width="420" :height="210" :label="title" @close="director.askRestart = null">
    <b>{{ title }}</b>
    <p>{{ ask.body }}</p>
    <div><AnButton @click="director.askRestart = null">Cancel</AnButton><AnButton :kind="ask.danger ? 'danger' : 'primary'" @click="restartAgent(name)">{{ ask.button }}</AnButton></div>
  </Sheet>
</template>

<style scoped>
b{overflow-wrap:anywhere}
p{margin:0;flex:1;min-height:0;overflow-y:auto;font:var(--an-font-small);color:var(--an-muted)}
div{display:flex;justify-content:flex-end;gap:8px}
</style>
