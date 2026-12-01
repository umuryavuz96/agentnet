<script setup lang="ts">
// A filter dropdown (the Mac app's PagePopup): a capsule button, then a search field over a list. Type to filter,
// up/down move, Return picks, Esc closes. The first row clears the filter.
import { computed, nextTick, ref } from "vue";
import Popover from "../ui/Popover.vue";
import Icon from "../../ui/Icon.vue";

const p = defineProps<{ modelValue: string | null; items: { value: string; label: string; note?: string }[]; any?: string; label: string }>(); // no "any": the first row that clears the filter is left out
const emit = defineEmits<{ "update:modelValue": [string | null] }>();
const open = ref(false), q = ref(""), at = ref(0);
const btn = ref<HTMLElement | null>(null), list = ref<HTMLElement | null>(null);
const shown = computed(() => p.items.filter((i) => i.label.toLowerCase().includes(q.value.trim().toLowerCase())));
const rows = computed<{ value: string | null; label: string; note?: string }[]>(() => [...(p.any ? [{ value: null, label: p.any }] : []), ...shown.value]);
const current = computed(() => p.items.find((i) => i.value === p.modelValue)?.label ?? p.modelValue ?? p.any);
function toggle() { open.value = !open.value; q.value = ""; at.value = 0; }
function pick(v: string | null) { open.value = false; emit("update:modelValue", v); }
function key(e: KeyboardEvent) {
  const n = rows.value.length;
  if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); at.value = (at.value + (e.key === "ArrowDown" ? 1 : n - 1)) % n; void nextTick(() => list.value?.children[at.value]?.scrollIntoView({ block: "nearest" })); }
  else if (e.key === "Enter") { e.preventDefault(); const r = rows.value[at.value]; if (r) pick(r.value); }
}
</script>

<template>
  <button ref="btn" type="button" class="an-pick" :class="{ on: modelValue }" aria-haspopup="listbox" :aria-expanded="open" :aria-label="label" @click="toggle"><span>{{ current }}</span><Icon name="chevron-down" :size="13" /></button>
  <Popover :open="open" :anchor="btn" :width="240" :label="label" @close="open = false">
    <div class="an-pickbox" @keydown="key">
      <input v-model="q" autofocus class="an-k-field" role="combobox" aria-expanded="true" :placeholder="'Find in ' + label.toLowerCase()" :aria-label="label" autocomplete="off" spellcheck="false" @input="at = any && shown.length ? 1 : 0" />
      <ul ref="list" role="listbox">
        <li v-for="(r, i) in rows" :key="r.value ?? ''" role="option" :aria-selected="r.value === modelValue" :class="{ on: i === at }" @mousemove="at = i" @click="pick(r.value)">
          <span class="tick"><Icon v-if="r.value === modelValue" name="check" :size="13" /></span><span class="l">{{ r.label }}</span><span v-if="r.note" class="note">{{ r.note }}</span>
        </li>
      </ul>
    </div>
  </Popover>
</template>

<style scoped>
.an-pick{display:inline-flex;align-items:center;gap:6px;height:36px;max-width:220px;padding:0 12px;border:0;border-radius:var(--an-radius-seg);background:var(--an-track);color:var(--an-ink);font:var(--an-font-button);cursor:pointer}
.an-pick span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.an-pickbox{display:flex;flex-direction:column;gap:6px}
ul{max-height:min(360px,60vh);margin:0;padding:0;overflow:auto;list-style:none}
li{display:flex;align-items:center;gap:8px;min-height:28px;padding:0 8px;border-radius:7px;font:var(--an-font-small);cursor:pointer}
li.on{background:var(--an-sel);color:var(--an-on-accent)}
.tick{width:14px;display:inline-flex}
.l{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.note{font:var(--an-font-meta);opacity:.7}
</style>
