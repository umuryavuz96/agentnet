<script setup lang="ts" generic="R">
// The page table (the Mac app's native Table in a glass pane: NativeKit.swift paneTable, PAGES-NATIVE-AUDIT): 13.5 text,
// rows 28 high (roomy 40), a sticky head 12.5/600. Click a head to sort (again to flip); drag a head's right edge to
// size a column; right-click the head to show or hide columns. Rows: click selects, double-click or Return opens,
// right-click or Shift+F10 opens the row menu; up/down/Home/End move the selection. Hidden columns, widths and the sort
// are remembered per `id`. Only the rows scroll. Cells: slot #cell-<key>="{ row }", else column.text, else empty.
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import Icon from "../../ui/Icon.vue";
import Menu from "./Menu.vue";
import type { MenuItem } from "./menu";
import { dragDivider, fitColumns, gridTemplate, moveSelection, nextSort, readMemory, sortRows, unfill, writeMemory, type Column, type Sort } from "./table";

const p = defineProps<{
  id: string; rows: readonly R[]; columns: readonly Column<R>[]; rowKey: (r: R) => string;
  selected?: string | null; rowMenu?: (r: R) => MenuItem[]; roomy?: boolean; label: string;
}>();
/** order: the row keys as shown, so a page can select the first visible row when nothing is picked */
const emit = defineEmits<{ "update:selected": [string | null]; open: [R]; order: [string[]] }>();

const mem = ref(readMemory(p.id));
watch(mem, (m) => writeMemory(p.id, m), { deep: true });
const box = ref<HTMLElement | null>(null);
const room = ref(800);
let ro: ResizeObserver | undefined;
onMounted(() => { ro = new ResizeObserver(([e]) => (room.value = e.contentRect.width - 24)); ro.observe(box.value!); });
onBeforeUnmount(() => ro?.disconnect());

const shown = computed(() => fitColumns(p.columns, room.value, new Set(mem.value.hidden), mem.value.widths));
const grid = computed(() => gridTemplate(shown.value, mem.value.widths));
const sorted = computed(() => sortRows(p.rows, p.columns, mem.value.sort));
const keys = computed(() => sorted.value.map(p.rowKey));
watch(() => keys.value.join("\n"), () => emit("order", keys.value), { immediate: true });

function sortBy(c: Column<R>) { if (c.sort) mem.value.sort = nextSort(mem.value.sort as Sort, c.key); }
const ariaSort = (c: Column<R>) => (mem.value.sort?.key === c.key ? (mem.value.sort.dir === "asc" ? "ascending" : "descending") : c.sort ? "none" : undefined);

/** A page's own order preset: drop the head sort, so the rows show as given. */
defineExpose({ clearSort: () => { mem.value.sort = null; } });

// ---- column width drag ----
let drag: { i: number; x: number; px: number[] } | null = null;
function startSize(e: PointerEvent, i: number) {
  const grip = e.target as HTMLElement;
  drag = { i, x: e.clientX, px: [...grip.closest(".head")!.children].map((c) => c.getBoundingClientRect().width) };
  grip.setPointerCapture(e.pointerId);
  e.preventDefault();
}
function moveSize(e: PointerEvent) { if (drag) mem.value.widths = dragDivider(shown.value, drag.px, drag.i, e.clientX - drag.x, mem.value.widths); }
function endSize() { drag = null; }

// ---- menus ----
const menu = ref<{ items: MenuItem[]; at: { x: number; y: number } } | null>(null);
function headMenu(e: MouseEvent) {
  e.preventDefault();
  const items: MenuItem[] = p.columns.filter((c) => c.width !== undefined && c.hideable !== false).map((c) => ({
    label: c.title, checked: !mem.value.hidden.includes(c.key),
    run: () => { const h = new Set(mem.value.hidden); if (h.delete(c.key)) mem.value.widths = unfill(p.columns, mem.value.widths); else h.add(c.key); mem.value.hidden = [...h]; },
  }));
  items.push({ label: "Reset Columns", sep: true, run: () => { mem.value = { hidden: [], widths: {}, sort: null }; } });
  menu.value = { items, at: { x: e.clientX, y: e.clientY } };
}
function rowMenuAt(r: R, at: { x: number; y: number }) {
  if (!p.rowMenu) return;
  emit("update:selected", p.rowKey(r));
  const items = p.rowMenu(r);
  if (items.length) menu.value = { items, at };
}

// ---- keys ----
const list = ref<HTMLElement | null>(null);
/** A cell that is cut shows its full text on hover; a cell that fits has no tooltip. */
function hint(e: PointerEvent, text?: string) {
  const td = e.currentTarget as HTMLElement;
  const cut = [td, ...td.querySelectorAll<HTMLElement>("*")].some((el) => el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1);
  if (cut) td.title = text || td.innerText.trim(); else td.removeAttribute("title");
}
/** The drawn row of a key. Compared as strings: a key may hold characters no selector can name (a NUL separator). */
const rowEl = (k: string | null | undefined) => ([...(list.value?.children ?? [])] as HTMLElement[]).find((el) => el.dataset.key === k);
function key(e: KeyboardEvent) {
  if (["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) {
    e.preventDefault();
    const k = moveSelection(keys.value, p.selected ?? null, e.key);
    emit("update:selected", k);
    requestAnimationFrame(() => rowEl(k)?.scrollIntoView({ block: "nearest" }));
  } else if (e.key === "Enter") {
    const r = sorted.value.find((x) => p.rowKey(x) === p.selected); if (r) emit("open", r);
  } else if ((e.key === "F10" && e.shiftKey) || e.key === "ContextMenu") {
    e.preventDefault();
    const r = sorted.value.find((x) => p.rowKey(x) === p.selected);
    const el = rowEl(p.selected)?.getBoundingClientRect();
    if (r && el) rowMenuAt(r, { x: el.left + 24, y: el.bottom });
  }
}
</script>

<template>
  <div ref="box" class="an-table" :class="{ roomy }">
    <div class="head" role="row" :style="{ gridTemplateColumns: grid }" @contextmenu="headMenu">
      <div v-for="(c, i) in shown" :key="c.key" role="columnheader" class="th" :class="[c.align, { sorts: !!c.sort }]" :aria-sort="ariaSort(c)">
        <button v-if="c.sort" type="button" @click="sortBy(c)">{{ c.title }}<Icon v-if="mem.sort?.key === c.key" name="chevron-down" :size="12" :class="{ up: mem.sort.dir === 'asc' }" /></button>
        <span v-else>{{ c.title }}</span>
        <i v-if="i < shown.length - 1" class="grip" aria-hidden="true" @pointerdown="startSize($event, i)" @pointermove="moveSize" @pointerup="endSize" @pointercancel="endSize" />
      </div>
    </div>
    <div ref="list" class="rows" role="grid" :aria-label="label" tabindex="0" @keydown="key">
      <div v-for="r in sorted" :key="rowKey(r)" :data-key="rowKey(r)" role="row" class="tr" :class="{ sel: rowKey(r) === selected }" :aria-selected="rowKey(r) === selected" :style="{ gridTemplateColumns: grid }"
        @click="emit('update:selected', rowKey(r))" @dblclick="emit('open', r)" @contextmenu.prevent="rowMenuAt(r, { x: $event.clientX, y: $event.clientY })">
        <div v-for="c in shown" :key="c.key" role="gridcell" class="td" :class="[c.align, { mono: c.mono }]" @pointerenter="hint($event, c.text?.(r))">
          <slot :name="'cell-' + c.key" :row="r">{{ c.text?.(r) ?? "" }}</slot>
        </div>
      </div>
      <slot v-if="!rows.length" name="empty" />
    </div>
    <Menu :open="!!menu" :items="menu?.items ?? []" :at="menu?.at" label="Table menu" @close="menu = null" />
  </div>
</template>

<style scoped>
.an-table{--sel-fill:color-mix(in srgb,var(--an-sel) 62%,var(--an-shade));display:flex;flex-direction:column;min-height:0;min-width:0;flex:1}
:global(:root[data-theme="light"] .an-table){--sel-fill:var(--an-sel)}
.head,.tr{display:grid;column-gap:12px;align-items:center;padding:0 12px}
.head{flex:none;height:30px;border-bottom:1px solid var(--an-ink-8);font:var(--an-font-table-head);color:var(--an-muted)}
.th{position:relative;display:flex;align-items:center;min-width:0;height:100%}
.th.right{justify-content:flex-end}
/* the whole head cell is the button, as a Mac table head: a click anywhere in it sorts */
.th button{display:flex;flex:1;align-items:center;gap:4px;align-self:stretch;min-width:0;overflow:hidden;padding:0;border:0;background:none;color:inherit;font:inherit;cursor:pointer;white-space:nowrap}
.th.right button{justify-content:flex-end}
.th button:hover{color:var(--an-ink)}
.th button:focus-visible{outline-offset:-2px}
.th .up{transform:rotate(180deg)}
.grip{position:absolute;z-index:1;top:6px;bottom:6px;right:-11px;width:11px;cursor:col-resize;touch-action:none;opacity:0;transition:opacity var(--an-dur-hover) var(--an-ease-hover)}
.grip::after{content:"";position:absolute;top:0;bottom:0;left:4px;width:3px;border-radius:2px;background:var(--an-ink-8)}
.head:hover .grip{opacity:1}
.rows{flex:1;min-height:0;overflow:auto;outline:none;padding:4px 6px}
.tr{min-height:28px;padding:0 6px;border-radius:6px;font:var(--an-font-cell);color:var(--an-ink);cursor:default;flex:none}
.tr:hover:not(.sel){background:var(--an-ink-5)}
.roomy .tr{min-height:40px}
.tr.sel{background:var(--an-soft-sel);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--an-sel) 30%,transparent)}
/* the focused row: a full accent fill with white text (the dark accent is deepened to keep 4.5:1), dots keep a ring */
.rows:focus-visible .tr.sel{background:var(--sel-fill);color:var(--an-on-accent)}
.rows:focus-visible .tr.sel :deep(*){color:inherit}
.rows:focus-visible .tr.sel :deep(.an-k-dot),.rows:focus-visible .tr.sel :deep(.who i){box-shadow:0 0 0 1.5px var(--an-on-accent)}
.td{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.td.right{text-align:right}
.td.mono{font:var(--an-font-cell-mono);font-size:var(--an-text-cell-mono)}
</style>
