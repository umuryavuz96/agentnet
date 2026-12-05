<script setup lang="ts">
// Kind `table`: rows to agree on under the agent's columns. Each cell edits in place; × removes a row; Alt+Up/Down moves it.
// A wide table scrolls inside its own box, never the panel's body sideways.
import { computed } from "vue";
import Icon from "../../../ui/Icon.vue";
import { changed, moveKey, revert, str } from "./edit";
import { makeForRow } from "../../../works/refer";
import { vRefer } from "../../../works/referMenu";
import type { KindEmits, KindProps } from "./types";

const props = defineProps<KindProps>();
const emit = defineEmits<KindEmits>();
const cols = computed(() => (Array.isArray(props.content.meta.columns) ? props.content.meta.columns.map(str) : []));
const rows = computed(() => props.content.items.map((r) => ({ id: r.id, cells: Array.isArray(r.cells) ? (r.cells as unknown[]).map(str) : [] })));
const grid = computed(() => `28px repeat(${cols.value.length}, minmax(96px, 1fr))${props.locked ? "" : " 32px"}`);
function save(key: string, cells: string[], at: number, e: Event) {
  const v = changed(e, cells[at] ?? "", true);
  if (v === null || props.locked) return;
  const next = [...cells]; next[at] = v;
  emit("edit", key, { cells: next });
}
const move = (key: string, at: number, e: KeyboardEvent) => { const to = moveKey(e, at, rows.value.length); if (to !== null && !props.locked) emit("move", key, to); };
</script>

<template>
  <div class="kr" data-kind="table">
    <p class="kr-meta"><b>{{ rows.length }} {{ rows.length === 1 ? "row" : "rows" }}</b> · {{ cols.length }} {{ cols.length === 1 ? "column" : "columns" }}</p>
    <div class="kt-scroll">
      <div class="kt-head kt-grid" :style="{ gridTemplateColumns: grid }" role="row">
        <span aria-hidden="true" />
        <span v-for="c in cols" :key="c" class="kt-th" role="columnheader">{{ c }}</span>
      </div>
      <TransitionGroup tag="ol" name="kr" class="kr-list kt-list" :aria-label="`${rows.length} rows`">
        <li v-for="(r, i) in rows" :key="r.id" class="kr-row kt-grid" :style="{ gridTemplateColumns: grid }" data-row v-refer="(q: string | null) => makeForRow(head.id, r.id, r.cells.join(' · '), q)" @keydown="move(r.id, i, $event)">
          <span class="kr-n" aria-hidden="true">{{ i + 1 }}</span>
          <input v-for="(c, k) in r.cells" :key="k" class="kr-in" :value="c" :readonly="locked" :aria-label="`Row ${i + 1}, ${cols[k] ?? 'column ' + (k + 1)}`" @change="save(r.id, r.cells, k, $event)" @keydown.enter="($event.target as HTMLInputElement).blur()" @keydown.esc="revert($event, c)" />
          <button v-if="!locked" type="button" class="kr-x" :aria-label="`Remove row ${i + 1}`" @click="emit('remove', r.id)"><Icon name="x" :size="14" /></button>
        </li>
      </TransitionGroup>
    </div>
  </div>
</template>

<style src="./kinds.css"></style>
<style scoped>
.kt-scroll{display:flex;flex-direction:column;gap:6px;min-width:0;overflow-x:auto;overscroll-behavior-x:contain}
.kt-grid{display:grid;align-items:center;gap:6px;min-width:min-content}
.kt-head{padding:0 12px}
.kt-th{padding:0 8px;font:var(--an-font-sx-lbl);color:var(--an-sx-soft);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.kt-list .kr-n{padding-top:0}
.kt-list .kr-x{margin-top:0}
</style>
