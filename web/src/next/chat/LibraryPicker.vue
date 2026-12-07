<script setup lang="ts">
// The "$" picker above the message box (design board LibraryMention): the library's rows for what follows the "$". The
// message box keeps the focus and sends the keys here (Up, Down, Return, Esc); a click on a row picks it.
import { computed, nextTick, ref, watch } from "vue";
import Icon from "../../ui/Icon.vue";
import { filterItems, itemsOf, marks, mention, hue, type Item } from "../pagekit/library";
import { lib } from "../pagekit/libraryStore";

const props = defineProps<{ query: string }>();
const emit = defineEmits<{ pick: [Item]; close: [] }>();

const items = computed(() => (lib.data ? itemsOf(lib.data) : []));
const rows = computed(() => filterItems(items.value, { q: props.query, kind: "all", source: "all" }));
const at = ref(0);
watch(() => props.query, () => { at.value = 0; });
const list = ref<HTMLElement | null>(null);
watch(at, () => void nextTick(() => list.value?.querySelector(".cur")?.scrollIntoView({ block: "nearest" })));

/** The message box sends its keys here; true = taken. */
function key(e: KeyboardEvent): boolean {
  if (e.key === "Escape") { emit("close"); return true; }
  if (!rows.value.length) return false;
  if (e.key === "ArrowDown") { at.value = (at.value + 1) % rows.value.length; return true; }
  if (e.key === "ArrowUp") { at.value = (at.value - 1 + rows.value.length) % rows.value.length; return true; }
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { emit("pick", rows.value[at.value]!); return true; }
  return false;
}
defineExpose({ key });
const where = (i: Item) => (i.source === "mine" ? "" : i.plugin ?? "");
</script>

<template>
  <div class="pk" role="dialog" aria-label="Library" @mousedown.prevent>
    <p class="top"><Icon name="search" :size="14" /><span class="mono">${{ query }}</span><span class="sp" /><span class="n">{{ query ? `${rows.length} ${rows.length === 1 ? "hit" : "hits"}` : `${items.length} items` }}</span></p>
    <div ref="list" class="rows" role="listbox" aria-label="Skills and prompts">
      <p v-if="!lib.data && !lib.err" class="none">Loading the library…</p>
      <p v-else-if="lib.err" class="none">Could not load the library: {{ lib.err }}</p>
      <p v-else-if="!rows.length" class="none">Nothing matches “{{ query }}”.</p>
      <button v-for="(i, n) in rows" :key="i.key" type="button" role="option" class="r" :class="[i.kind, { cur: n === at }]" :aria-selected="n === at" @mouseenter="at = n" @click="emit('pick', i)">
        <span class="tile"><Icon :name="i.kind === 'prompt' ? 'message-square-text' : 'book-open'" :size="14" /></span>
        <span class="nm"><template v-for="(m, k) in marks(i.name, query)" :key="k"><mark v-if="m.hit">{{ m.t }}</mark><template v-else>{{ m.t }}</template></template></span>
        <span v-if="where(i)" class="pl">{{ where(i) }}</span>
        <span class="h mono">{{ mention(i) }}</span>
        <span v-if="i.category" class="cat" :style="{ '--th': hue(i.category) }">{{ i.category }}</span>
      </button>
    </div>
    <p class="keys"><kbd>↑</kbd><kbd>↓</kbd>move <kbd>↵</kbd>pick <kbd>esc</kbd>close<span class="sp" />Library</p>
  </div>
</template>

<style scoped>
.pk{position:absolute;left:0;bottom:calc(100% + 8px);z-index:30;display:flex;flex-direction:column;width:min(640px,100%);padding:4px;border-radius:14px;background:var(--an-sx-pop);box-shadow:inset 0 0 0 1px var(--an-sx-edge),var(--an-shadow-pop)}
.mono{font-family:var(--an-mono)}
.sp{flex:1}
.top{display:flex;align-items:center;gap:8px;margin:0;padding:8px 10px;font:var(--an-font-sx-v);color:var(--an-sx-soft)}
.top .mono{color:var(--an-ink)}
.rows{display:flex;flex-direction:column;max-height:288px;overflow:auto;overscroll-behavior:contain}
.r{display:flex;align-items:center;gap:10px;flex:none;height:40px;padding:0 10px;border:0;border-radius:10px;background:none;text-align:left;color:var(--an-ink);font:var(--an-font-sx-k);cursor:pointer}
.r.cur{background:color-mix(in srgb,var(--an-sel) 16%,transparent);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--an-sel) 50%,transparent)}
.r.skill.cur{background:color-mix(in srgb,var(--an-pend) 13%,transparent);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--an-pend) 45%,transparent)}
.tile{display:grid;place-items:center;flex:none;width:26px;height:26px;border-radius:8px;background:color-mix(in srgb,var(--an-sel) 16%,transparent);color:var(--an-sel)}
.skill .tile{background:color-mix(in srgb,var(--an-pend) 16%,transparent);color:var(--an-pend)}
.nm{flex:1;min-width:0;overflow-wrap:anywhere}
.pl{font:var(--an-font-sx-sub);color:var(--an-sx-dim)}
.h{max-width:260px;overflow-wrap:anywhere;font:var(--an-font-sx-mono);color:var(--an-sx-soft)}
.cat{display:inline-flex;align-items:center;height:20px;padding:0 8px;border-radius:6px;font:var(--an-font-sx-stc);color:hsl(var(--th,212) 60% var(--an-sx-title-l));background:hsl(var(--th,212) var(--an-hue-s) 55% / .2)}
mark{padding:0 1px;border-radius:3px;background:color-mix(in srgb,var(--an-pend) 30%,transparent);color:inherit}
.none{margin:0;padding:16px 10px;font:var(--an-font-sx-v);color:var(--an-sx-soft)}
.keys{display:flex;align-items:center;gap:6px;margin:0;padding:8px 10px 6px;border-top:1px solid var(--an-sx-rule);font:var(--an-font-sx-sub);color:var(--an-sx-soft)}
kbd{display:inline-grid;place-items:center;min-width:20px;height:20px;padding:0 5px;border-radius:5px;background:var(--an-sx-fill-2);font:var(--an-font-chip);color:var(--an-ink)}
</style>
