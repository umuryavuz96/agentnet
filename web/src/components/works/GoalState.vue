<script setup lang="ts">
// The owner's hand on a work's state (AGENT-992): Mark done and Drop for a live goal, Reopen for an ended one. It calls the goal
// paths (`agentnet goal done|drop|reopen`). A fixed-height row: it does not move the tabs when the state changes.
import { computed, ref, watch } from "vue";
import { api, toast } from "../../ui/api";
import { goalPanels, loadGoalPanel } from "../../works/goalPanel";
import { loadGoals } from "../../works/goals";

const props = defineProps<{ goal: number }>();
const status = computed(() => goalPanels.byId[props.goal]?.head.status ?? null);
const ended = computed(() => status.value === "done" || status.value === "dropped");
const busy = ref(false);
// a bind on a goal that is not shown drops its cached panel: read it again
watch(() => [props.goal, !!goalPanels.byId[props.goal]] as const, ([g, has]) => { if (!has) void loadGoalPanel(g); }, { immediate: true });
async function set(op: "done" | "drop" | "reopen") {
  busy.value = true;
  try { await api(`v1/panel/works/G${props.goal}/state`, { method: "POST", body: { op } }); await Promise.all([loadGoalPanel(props.goal), loadGoals()]); }
  catch (e) { toast((e as Error).message); }
  finally { busy.value = false; }
}
</script>

<template>
  <div class="gs" :data-goal-state="status">
    <template v-if="status">
      <span class="gs-w">G{{ goal }} {{ status }}</span>
      <button v-if="ended" type="button" class="sk-bn" :disabled="busy" @click="set('reopen')">Reopen</button>
      <template v-else>
        <button type="button" class="sk-bn" :disabled="busy" @click="set('done')">Mark done</button>
        <button type="button" class="sk-bn" :disabled="busy" @click="set('drop')">Drop</button>
      </template>
    </template>
  </div>
</template>

<style scoped>
.gs{display:flex;align-items:center;justify-content:flex-end;gap:8px;flex:none;height:44px;padding:0 12px}
.gs-w{margin-right:auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;color:var(--muted)}
</style>
