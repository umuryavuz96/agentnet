<script setup lang="ts" generic="R">
// A native-style list of tall rows (the Mac app's List): click selects, up/down/Home/End move, Return opens,
// right-click or Shift+F10 opens the row menu. Only the rows scroll. The slot draws a row.
import { computed, ref } from "vue";
import Menu from "../ui/Menu.vue";
import type { MenuItem } from "../ui/menu";
import { moveSelection } from "../ui/table";
const p = defineProps<{ rows: readonly R[]; rowKey: (r: R) => string; selected: string | null; rowMenu?: (r: R) => MenuItem[]; label: string }>();
const emit = defineEmits<{ "update:selected": [string]; open: [R] }>();
const list = ref<HTMLElement | null>(null);
const keys = computed(() => p.rows.map(p.rowKey));
const menu = ref<{ items: MenuItem[]; at: { x: number; y: number } } | null>(null);
const el = (k: string) => [...(list.value?.querySelectorAll<HTMLElement>("[data-key]") ?? [])].find((e) => e.dataset.key === k);
function menuAt(r: R, at: { x: number; y: number }) {
  emit("update:selected", p.rowKey(r));
  const items = p.rowMenu?.(r) ?? [];
  if (items.length) menu.value = { items, at };
}
function move(key: string) {
  const k = moveSelection(keys.value, p.selected, key);
  if (!k) return;
  emit("update:selected", k);
  requestAnimationFrame(() => el(k)?.scrollIntoView({ block: "nearest" }));
}
function onKey(e: KeyboardEvent) {
  const r = p.rows.find((x) => p.rowKey(x) === p.selected);
  if (["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) { e.preventDefault(); move(e.key); }
  else if (e.key === "Enter" && r) emit("open", r);
  else if (((e.key === "F10" && e.shiftKey) || e.key === "ContextMenu") && r) { e.preventDefault(); const b = el(p.rowKey(r))?.getBoundingClientRect(); if (b) menuAt(r, { x: b.left + 24, y: b.top + 24 }); }
}
defineExpose({ move });
</script>

<template>
  <div ref="list" class="an-rows" role="listbox" :aria-label="label" tabindex="0" @keydown="onKey">
    <div v-for="r in rows" :key="rowKey(r)" :data-key="rowKey(r)" role="option" class="row" :class="{ sel: rowKey(r) === selected }" :aria-selected="rowKey(r) === selected"
      @click="emit('update:selected', rowKey(r))" @dblclick="emit('open', r)" @contextmenu.prevent="menuAt(r, { x: $event.clientX, y: $event.clientY })">
      <slot :row="r" />
    </div>
    <slot v-if="!rows.length" name="empty" />
    <Menu :open="!!menu" :items="menu?.items ?? []" :at="menu?.at" label="Row menu" @close="menu = null" />
  </div>
</template>

<style scoped>
.an-rows{flex:1;display:flex;flex-direction:column;min-height:0;min-width:0;overflow:auto;padding:4px 6px;outline-offset:-2px}
.row{flex:none;min-width:0;padding:8px 10px;border-radius:8px;border-bottom:1px solid var(--an-ink-6);cursor:default}
.row:hover:not(.sel){background:var(--an-ink-5)}
.row.sel{background:var(--an-soft-sel);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--an-sel) 30%,transparent)}
</style>
