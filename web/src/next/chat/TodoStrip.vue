<script setup lang="ts">
// "Track as a work?" suggestions as a to-do strip over the composer (G611). It is an overlay: a zero-height anchor on the
// composer's top edge, so neither the feed box nor the composer changes size. It tells ChatBody its height, which the
// feed keeps free under its last row. One card shows; the others wait behind it, as the question cards do (AGENT-995).
import { nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from "vue";
import SuggestRow from "../../components/works/SuggestRow.vue";
import { suggestionsOf } from "../../works/store";
import { leave, reduced, timing } from "./motion";

const props = defineProps<{ agent: string }>();
const emit = defineEmits<{ room: [px: number] }>();
const box = ref<HTMLElement | null>(null);
// `drawn` trails the store's list, so an answered row (from here or another window) is still on the page while it leaves
const drawn = shallowRef(suggestionsOf(props.agent));
const room = ref(0);

/** The height of the strip is the room the feed keeps free. */
function measure() {
  void nextTick(() => { const b = box.value; if (!b) return; const h = b.querySelector("[data-sg]") ? b.offsetHeight : 0; if (h !== room.value) emit("room", (room.value = h)); });
}

let turn = Promise.resolve();
watch(() => suggestionsOf(props.agent).map((s) => s.id).join(), () => {
  turn = turn.then(async () => {
    const next = suggestionsOf(props.agent), stay = new Set(next.map((s) => s.id)), had = new Set(drawn.value.map((s) => s.id));
    const row = (id: number) => box.value?.querySelector<HTMLElement>(`[data-sg="${id}"]`);
    const gone = [...had].filter((id) => !stay.has(id)).map(row).filter((e) => !!e);
    const front = drawn.value[0]?.id;
    await leave(box.value, gone, () => { drawn.value = next; }, measure);
    const now = next[0]?.id, el = now !== undefined && now !== front ? row(now) : null; // a new front card slides in
    el?.animate(reduced() ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 0, transform: "translateY(8px)" }, { opacity: 1, transform: "none" }], timing(el, "row"));
  }).catch((e) => console.error(e));
});

let ro: ResizeObserver | undefined;
onMounted(() => { ro = new ResizeObserver(measure); ro.observe(box.value!); measure(); });
onBeforeUnmount(() => ro?.disconnect());
</script>

<template>
  <div class="anchor">
    <div ref="box" class="todo" :class="{ two: drawn.length > 1, three: drawn.length > 2 }" role="region" aria-label="To do">
      <i v-if="drawn.length > 2" class="under far" aria-hidden="true" />
      <i v-if="drawn.length > 1" class="under" aria-hidden="true" />
      <SuggestRow v-if="drawn[0]" :key="drawn[0].id" :s="drawn[0]" />
      <span v-if="drawn.length > 1" class="n" aria-live="polite">1 of {{ drawn.length }}</span>
    </div>
  </div>
</template>

<style scoped>
/* no height of its own: the strip hangs up from the composer's top edge, over the end of the feed */
.anchor{position:relative;z-index:5;flex:none;height:0;width:100%;max-width:calc(var(--an-size-lane) + 2 * var(--composer-side));margin:0 auto}
.todo{container-type:inline-size;position:absolute;left:var(--composer-side);right:var(--composer-side);bottom:0;display:flex;flex-direction:column;pointer-events:none}
.todo>:not(.under,.n){position:relative;flex:none;pointer-events:auto}
.todo:not(:empty){padding-bottom:8px}
.todo.two{padding-top:6px}
.todo.three{padding-top:12px}
/* the requests behind this one show as the edges of their cards (radius 16, as the card) */
.under{position:absolute;left:10px;right:10px;top:0;height:24px;border-radius:16px 16px 0 0;background:var(--an-card);box-shadow:inset 0 0 0 .75px var(--an-ink-12)}
.three .under{top:6px}
.three .under.far{left:20px;right:20px;top:0}
.n{align-self:flex-end;padding:2px 12px 0;font:var(--an-font-sx-tag);color:var(--muted);font-variant-numeric:tabular-nums}
</style>
