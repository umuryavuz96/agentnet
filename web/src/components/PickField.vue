<script setup lang="ts">
// A custom select (no native <select>): a field-looking button and the shared Menu under it. An option can be disabled and carry a
// reason as its hint (a runtime that cannot start agents yet).
import { computed, ref } from "vue";
import Icon from "../ui/Icon.vue";
import Menu from "../next/ui/Menu.vue";
import type { MenuItem } from "../next/ui/menu";
import type { Mark } from "../next/agents/agent";
import VendorMark from "./VendorMark.vue";

export interface PickOption { value: string; label: string; hint?: string; disabled?: boolean; /** the maker's mark a runtime declares */ mark?: Mark | null }
const props = defineProps<{ modelValue: string; options: PickOption[]; label: string; disabled?: boolean }>();
const emit = defineEmits<{ "update:modelValue": [v: string] }>();
const open = ref(false), btn = ref<HTMLElement | null>(null);
const picked = computed(() => props.options.find((o) => o.value === props.modelValue));
/** A menu whose rows carry a hint (a price) needs room for the label and the hint side by side; 300 px cut model names (AGENT-1226 P-3d-2). This is the
 *  least width only: the menu grows to its widest row (label plus hint), so no label is cut whatever the provider names its models (AGENT-1258). */
const HINT_WIDTH = 360;
const items = computed<MenuItem[]>(() => props.options.map((o) => ({ label: o.label, hint: o.hint, disabled: o.disabled, mark: o.mark, checked: o.value === props.modelValue, run: () => emit("update:modelValue", o.value) })));
</script>

<template>
  <span class="pf">
    <button ref="btn" type="button" class="pf-b" :disabled="disabled" :aria-label="label" aria-haspopup="menu" :aria-expanded="open" @click="open = !open"><span class="pf-v"><VendorMark :mark="picked?.mark" :size="14" />{{ picked?.label ?? "" }}</span><Icon name="chevron-down" :size="14" /></button>
    <Menu :open="open" :items="items" :anchor="btn" :label="label" :min-width="Math.max(props.options.some((o) => o.hint) ? HINT_WIDTH : 300, btn?.offsetWidth ?? 0)" @close="open = false" />
  </span>
</template>

<style scoped>
.pf{display:block;min-width:0}
/* concentric with the dialog panel: same 12 as the other fields */
.pf-b{display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;min-height:44px;padding:10px 12px;border:1px solid var(--line);border-radius:12px;background:var(--track);color:var(--ink);font:inherit;font-size:14px;line-height:1.4;text-align:left;cursor:pointer}
.pf-b:focus-visible{outline:2px solid var(--on);outline-offset:1px}
.pf-b:disabled{opacity:.5;cursor:default}
.pf-v{display:inline-flex;align-items:center;gap:8px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
</style>
