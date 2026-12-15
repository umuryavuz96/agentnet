<script setup lang="ts">
// The model and its effort in one control (AGENT-1260). The create panel uses it; the composer and the card panel reuse it (AGENT-1259).
// It reads the runtime registry (runtimes.ts) and names no provider: the effort list is the model's own (ModelInfo.efforts) and the
// control is not drawn for a model with none. A change of model drops an effort the new model does not list.
import { computed, watch } from "vue";
import PickField, { type PickOption } from "../../components/PickField.vue";
import { effortsOf, effortValue, modelHint, type RuntimeView } from "./runtimes";

const props = defineProps<{ runtimes: RuntimeView[]; kind: string; model: string; effort: string }>();
const emit = defineEmits<{ "update:model": [v: string]; "update:effort": [v: string] }>();
const view = computed(() => props.runtimes.find((r) => r.kind === props.kind));
const modelOpts = computed<PickOption[]>(() => [...(props.runtimes[0]?.kind === props.kind ? [{ value: "", label: "Automatic" }] : []), ...(view.value?.models ?? []).map((m) => ({ value: m.id, label: m.label, mark: m.mark ?? view.value?.mark, hint: modelHint(m, view.value?.connectKind) }))]);
const levels = computed(() => effortsOf(props.runtimes, props.kind, props.model));
const effortOpts = computed<PickOption[]>(() => [{ value: "", label: "Default" }, ...levels.value.map((e) => ({ value: e, label: e.charAt(0).toUpperCase() + e.slice(1) }))]);
// the model (or the kind) changed: an effort it does not list is dropped
watch(() => [props.kind, props.model] as const, () => { const v = effortValue(props.runtimes, props.kind, props.model, props.effort); if (v !== props.effort) emit("update:effort", v); });
</script>

<template>
  <!-- the effort column is always reserved: showing or hiding the control never resizes the model field -->
  <div class="mep">
    <div class="mep-f"><span>Model</span><PickField :model-value="model" :options="modelOpts" label="Model" @update:model-value="emit('update:model', $event)" /></div>
    <div class="mep-f mep-e"><template v-if="levels.length"><span>Effort</span><PickField :model-value="effort" :options="effortOpts" label="Effort" @update:model-value="emit('update:effort', $event)" /></template></div>
  </div>
</template>

<style scoped>
.mep{display:grid;grid-template-columns:minmax(0,1fr) 132px;gap:10px}
.mep-f{display:grid;gap:6px;min-width:0;align-content:start}
.mep-f > span{color:var(--muted);font:var(--an-font-note);font-weight:600}
@media (max-width:420px){.mep{grid-template-columns:minmax(0,1fr) 112px}}
</style>
