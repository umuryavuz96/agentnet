<script setup lang="ts">
// The one provider + model chip (AGENT-1218): the adapter's label of the agent's runtime, then its model through ModelLabel. Both texts come
// from the snapshot row (`providerLabel`, `modelInfo`: src/runtime/index.ts rowCaps), never from an id or a provider name in the web.
// The model keeps its room; the provider label shrinks first and cuts with an ellipsis.
import ModelLabel from "./ModelLabel.vue";
import type { ModelInfo } from "../next/agents/agent";

withDefaults(defineProps<{ row: { model?: string | null; modelInfo?: ModelInfo | null; provider?: string; providerLabel?: string } | null | undefined; size?: number }>(), { size: 11 });
</script>

<template>
  <span v-if="row?.model || row?.providerLabel" class="pm" :title="[row?.providerLabel, row?.model].filter(Boolean).join(' · ')">
    <span v-if="row?.providerLabel" class="pm-p">{{ row.providerLabel }}</span><span v-if="row?.providerLabel && row?.model" class="pm-d" aria-hidden="true">·</span>
    <ModelLabel v-if="row?.model" class="pm-m" :model="row.model" :info="row.modelInfo" :size="size" />
  </span>
</template>

<style scoped>
.pm{display:inline-flex;align-items:center;gap:4px;min-width:0;max-width:100%;white-space:nowrap}
.pm-p{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis}
.pm-d{flex:none;opacity:.6}
.pm-m{flex:none;max-width:100%}
</style>
