<script setup lang="ts">
// The one model label: the maker's mark (VendorMark.vue, declared by the runtime) and the name with its version (crewTree.ts modelName). The raw id is the tooltip.
import { computed } from "vue";
import { modelName } from "../crewTree";
import type { Mark, ModelInfo } from "../next/agents/agent";
import VendorMark from "./VendorMark.vue";

// `text` and `mark` override the reading of the id: the ProviderModel chip passes them (the mark is the provider's, the text may be "CLI default").
const props = withDefaults(defineProps<{ model: string | null; info?: ModelInfo | null; size?: number; text?: string | null; /** undefined: the mark of the id's catalog row; null: none */ mark?: Mark | null }>(), { size: 11 });
const mn = computed(() => {
  if (props.text != null) return { text: props.text, mark: props.mark ?? null };
  const r = modelName(props.model, props.info);
  return r && { text: r.text, mark: props.mark === undefined ? r.mark : props.mark };
});
</script>

<template>
  <span v-if="mn" class="ml" :title="model ?? undefined"><VendorMark :mark="mn.mark" :size="size" />{{ mn.text }}</span>
</template>

<style scoped>
.ml{display:inline-flex;align-items:center;gap:4px;min-width:0;max-width:100%;vertical-align:bottom;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
</style>
