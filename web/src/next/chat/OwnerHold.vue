<script setup lang="ts">
// The owner interrupted this agent: it waits for the owner (its row's ownerHoldAt). Typing to it releases it too.
import { ref } from "vue";
import Icon from "../../ui/Icon.vue";
import { api, toast } from "../../ui/api";

const props = defineProps<{ agent: string }>();
const busy = ref(false);
async function resume() {
  busy.value = true;
  try { await api(`v1/panel/agents/${encodeURIComponent(props.agent)}/resume`, { method: "POST" }); }
  catch (e) { toast((e as Error).message); }
  finally { busy.value = false; }
}
</script>

<template>
  <div class="hold" role="status">
    <Icon name="hourglass" :size="14" />
    <span><b>Waiting for the owner.</b> New messages are held.</span>
    <button type="button" :disabled="busy" @click="resume">Resume</button>
  </div>
</template>

<style scoped>
.hold{display:flex;align-items:center;gap:8px;min-width:0;padding:6px 6px 6px 12px;border-radius:var(--an-radius-side);background:var(--an-sx-card);box-shadow:inset 0 0 0 1px var(--an-sx-edge);font:var(--an-font-small);color:var(--an-muted)}
.hold>:deep(svg){flex:none}
.hold span{flex:1;min-width:0}
.hold b{color:var(--an-ink);font-weight:600}
.hold button{flex:none;height:28px;padding:0 14px;border:0;border-radius:999px;background:var(--an-sx-fill);color:var(--an-ink);font:var(--an-font-button-sm);cursor:pointer}
.hold button:hover{background:var(--an-sx-fill-hover)}
.hold button:disabled{opacity:.5;cursor:default}
</style>
