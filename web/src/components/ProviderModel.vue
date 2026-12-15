<script setup lang="ts">
// The one provider + model chip (AGENT-1218, rule A+B): "<provider> · <model>". Texts come from the snapshot row, never from an id in the web.
//  - The model label comes only from `modelInfo`, made by the row's OWN provider (src/runtime/index.ts rowCaps). A model that provider
//    does not run has modelInfo null: the chip says "CLI default". A row with no model says "default". A row of an old snapshot, with no
//    `modelInfo` key at all, keeps the neutral read of the id.
//  - The maker's mark comes from the provider (`providerMark`, declared by its runtime), never from the model.
//  - The provider is never cut: it keeps its width. The model part shrinks first, with an ellipsis.
import { computed } from "vue";
import ModelLabel from "./ModelLabel.vue";
import type { Mark, ModelInfo } from "../next/agents/agent";

const props = withDefaults(defineProps<{ row: { model?: string | null; modelInfo?: ModelInfo | null; provider?: string; providerLabel?: string; providerMark?: Mark | null } | null | undefined; size?: number }>(), { size: 11 });
const legacy = computed(() => !!props.row && props.row.modelInfo === undefined && !!props.row.model);
const text = computed(() => (legacy.value ? null : props.row?.modelInfo ? props.row.modelInfo.label.charAt(0).toUpperCase() + props.row.modelInfo.label.slice(1) : props.row?.model ? "CLI default" : "default"));
const mark = computed<Mark | null | undefined>(() => (props.row?.providerMark !== undefined ? props.row.providerMark : legacy.value ? undefined : (props.row?.modelInfo?.mark ?? null)));
const tip = computed(() => [props.row?.providerLabel, props.row?.model].filter(Boolean).join(" · "));
</script>

<template>
  <span v-if="row?.model || row?.providerLabel" class="pm" :title="tip">
    <span v-if="row?.providerLabel" class="pm-p">{{ row.providerLabel }}</span><span v-if="row?.providerLabel" class="pm-d" aria-hidden="true">·</span>
    <ModelLabel class="pm-m" :model="row?.model ?? null" :info="row?.modelInfo" :size="size" :text="text" :mark="mark" />
  </span>
</template>

<style scoped>
.pm{display:inline-flex;align-items:center;gap:4px;min-width:0;max-width:100%;white-space:nowrap}
.pm-p{flex:none;white-space:nowrap}
.pm-d{flex:none;opacity:.6}
.pm-m{flex:0 1 auto;min-width:0}
</style>
