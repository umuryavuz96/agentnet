<script setup lang="ts">
// The question before a stop. Mounted once, beside RestartSheet: the chat headers' "Stop Agent…" item opens it. The
// words and the call are stop.ts's, the inspector panel's inline confirm uses the same.
import { computed, ref, watch } from "vue";
import Sheet from "../pagekit/Sheet.vue";
import AnButton from "../ui/AnButton.vue";
import { net } from "../../net";
import { rowOf } from "../chat/view";
import { director } from "./actions";
import { stopAgent, stopText } from "./despawn";

// the name stays while the sheet leaves
const name = ref(""), busy = ref(false);
watch(() => director.askStop, (n) => { if (n) name.value = n; }, { immediate: true });
const text = computed(() => stopText(rowOf(net.agents, name.value)));
async function stop() {
  if (busy.value) return; busy.value = true;
  try { const n = name.value; if (await stopAgent(n)) director.askStop = null; } finally { busy.value = false; }
}
</script>

<template>
  <Sheet :open="!!director.askStop" :width="420" :height="210" :label="`Stop ${name}?`" @close="director.askStop = null">
    <b>Stop {{ name }}?</b>
    <p>{{ text }}</p>
    <div><AnButton :disabled="busy" @click="director.askStop = null">Cancel</AnButton><AnButton kind="danger" :disabled="busy" @click="stop">Stop agent</AnButton></div>
  </Sheet>
</template>

<style scoped>
b{overflow-wrap:anywhere}
p{margin:0;flex:1;min-height:0;overflow-y:auto;font:var(--an-font-small);color:var(--an-muted)}
div{display:flex;justify-content:flex-end;gap:8px}
</style>
