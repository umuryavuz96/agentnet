<script setup lang="ts">
// The search that adds to one list of the setup modal: it finds in the library what the list does not have yet.
// `free` also takes a typed name the library does not have (a rule, a key name). Arrow keys move, Enter adds, Esc clears.
import { computed, nextTick, ref } from "vue";
import Icon from "../../ui/Icon.vue";
import RowLogo from "../pagekit/RowLogo.vue";
import type { LibItem } from "../pagekit/standing";

const p = defineProps<{ lib: readonly LibItem[]; have: readonly string[]; placeholder: string; label: string; free?: RegExp; freeNote?: string; /** each hit starts with the logo of its service (RowLogo.vue) */ logos?: boolean }>();
const emit = defineEmits<{ add: [name: string] }>();
const q = ref(""), at = ref(0), focused = ref(false);
const hits = computed(() => {
  const t = q.value.trim(), low = t.toLowerCase(), have = new Set(p.have);
  if (!t) return [];
  const l = p.lib.filter((i) => !have.has(i.name) && [i.name, i.label ?? "", i.about].some((x) => x.toLowerCase().includes(low))).slice(0, 6);
  return p.free?.test(t) && !have.has(t) && !l.some((i) => i.name === t) ? [...l, { name: t, about: p.freeNote ?? "Add it by this name" }] : l;
});
const input = ref<HTMLInputElement | null>(null);
/** Put a pattern in the field with the part to change selected (an example such as "Read a folder"). */
function fill(text: string, from: number, to: number) { q.value = text; at.value = 0; void nextTick(() => { input.value?.focus(); input.value?.setSelectionRange(from, to); }); }
defineExpose({ fill });
function add(name: string) { emit("add", name); q.value = ""; at.value = 0; }
function key(e: KeyboardEvent) {
  const n = hits.value.length;
  if (e.key === "ArrowDown" && n) { e.preventDefault(); at.value = (at.value + 1) % n; }
  else if (e.key === "ArrowUp" && n) { e.preventDefault(); at.value = (at.value - 1 + n) % n; }
  else if (e.key === "Enter" && n) { e.preventDefault(); add(hits.value[Math.min(at.value, n - 1)]!.name); }
  else if (e.key === "Escape" && q.value) { e.preventDefault(); e.stopPropagation(); q.value = ""; }
}
const listId = `af-${Math.random().toString(36).slice(2, 8)}`;
</script>

<template>
  <div class="af">
    <Icon name="search" :size="14" class="ic" />
    <input ref="input" v-model="q" class="as-in" type="search" :placeholder="placeholder" :aria-label="label" role="combobox" autocomplete="off"
      :aria-expanded="focused && hits.length > 0" :aria-controls="listId" @keydown="key" @focus="focused = true" @blur="focused = false" @input="at = 0" />
    <ul v-show="focused && hits.length" :id="listId" class="hits" :class="{ logos }" role="listbox">
      <li v-for="(h, i) in hits" :key="h.name" role="option" :aria-selected="i === at" :class="{ at: i === at }" @pointerdown.prevent="add(h.name)" @pointermove="at = i">
        <RowLogo v-if="logos" small :name="h.name" :label="('label' in h && h.label) || ''" />
        <span class="nm">{{ "label" in h && h.label ? h.label : h.name }}</span><span class="ab">{{ h.about }}</span>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.af{position:relative;display:flex;align-items:center}
.af .ic{position:absolute;left:10px;color:var(--an-sx-soft);pointer-events:none}
.af .as-in{padding-left:30px}
.af .as-in::-webkit-search-cancel-button{display:none}
.hits{position:absolute;top:40px;left:0;right:0;z-index:5;margin:0;padding:4px;list-style:none;border-radius:var(--an-r-in);background:var(--an-panel);box-shadow:inset 0 0 0 1px var(--an-sx-edge-2),var(--an-shadow-pop)}
.hits li{display:flex;align-items:baseline;gap:10px;min-height:36px;box-sizing:border-box;padding:8px 10px;border-radius:calc(var(--an-r-in) / 2);cursor:pointer;font:var(--an-font-sx-v)}
.hits.logos li{align-items:center}
.hits li.at{background:var(--an-sx-row-hover)}
.hits .nm{flex:none;font-weight:600;color:var(--an-ink)}
.hits .ab{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--an-sx-soft)}
</style>
