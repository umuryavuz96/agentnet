<script setup lang="ts">
// The standing setting of one agent or one team (POST standing): the agent panel and the team panel both draw this row.
import { ref, watch } from "vue";
import Switch from "../next/ui/Switch.vue";
import { api, toast } from "../ui/api";
import { loadTeams } from "../net";

const props = defineProps<{ on: boolean; agent?: string; team?: string }>();
const emit = defineEmits<{ saved: [] }>();
const label = () => (props.team ? "Standing team" : "Standing");
// the wished value until the stream or the team list says it
const wish = ref<boolean | null>(null);
watch(() => [props.on, props.agent, props.team], () => { wish.value = null; });
async function set(on: boolean) {
  wish.value = on;
  try {
    await api("v1/panel/standing", { method: "POST", body: { ...(props.team ? { team: props.team } : { agent: props.agent }), on } });
    if (props.team) await loadTeams();
    emit("saved");
  } catch (e) { wish.value = null; toast(`${label()} not changed: ${(e as Error).message}`); }
}
</script>

<template>
  <div class="stsw">
    <span><b>{{ label() }}</b> {{ team ? "Its agents, and later joiners, are not finished or put to sleep." : "Not finished or put to sleep." }}</span>
    <Switch :model-value="wish ?? on" :label="label()" @update:model-value="set" />
  </div>
</template>

<style scoped>
.stsw{display:flex;align-items:center;justify-content:space-between;gap:12px;color:var(--muted);font-size:13px;line-height:1.4}
.stsw b{color:var(--ink);font-weight:600}
</style>
