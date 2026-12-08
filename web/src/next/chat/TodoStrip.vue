<script setup lang="ts">
// "Track as a work?" suggestions as a to-do strip over the composer (G611). It is an overlay: a zero-height anchor on the
// composer's top edge, so neither the feed box nor the composer changes size. It tells ChatBody its height, which the
// feed keeps free under its last row. At most 3 rows show; more of them scroll inside the strip.
import { nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from "vue";
import SuggestRow from "../../components/works/SuggestRow.vue";
import { suggestionsOf } from "../../works/store";
import { leave, reduced, timing } from "./motion";

const props = defineProps<{ agent: string }>();
const emit = defineEmits<{ room: [px: number] }>();
const SHOWN = 3;
const box = ref<HTMLElement | null>(null);
// `drawn` trails the store's list, so an answered row (from here or another window) is still on the page while it leaves
const drawn = shallowRef(suggestionsOf(props.agent));
const cap = ref<string>(), room = ref(0);

/** The height of the first SHOWN rows caps the list; the height of the strip is the room the feed keeps free. */
function measure() {
  const b = box.value; if (!b) return;
  const rows = [...b.querySelectorAll<HTMLElement>("[data-sg]")];
  cap.value = rows.length > SHOWN ? `${rows[SHOWN - 1]!.offsetTop + rows[SHOWN - 1]!.offsetHeight - rows[0]!.offsetTop + 14}px` : undefined; // 14: the top and bottom padding of .todo.many
  void nextTick(() => { const h = rows.length ? b.offsetHeight : 0; if (h !== room.value) emit("room", (room.value = h)); });
}

let turn = Promise.resolve();
watch(() => suggestionsOf(props.agent).map((s) => s.id).join(), () => {
  turn = turn.then(async () => {
    const next = suggestionsOf(props.agent), stay = new Set(next.map((s) => s.id)), had = new Set(drawn.value.map((s) => s.id));
    const row = (id: number) => box.value?.querySelector<HTMLElement>(`[data-sg="${id}"]`);
    const gone = [...had].filter((id) => !stay.has(id)).map(row).filter((e) => !!e);
    const came = next.filter((s) => !had.has(s.id));
    await leave(box.value, gone, () => { drawn.value = next; }, () => { measure(); if (came.length) void nextTick(() => { if (box.value) box.value.scrollTop = box.value.scrollHeight; }); });
    for (const s of came) {
      const el = row(s.id);
      el?.animate(reduced() ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 0, transform: "translateY(8px)" }, { opacity: 1, transform: "none" }], timing(el, "row"));
    }
  }).catch((e) => console.error(e));
});

let ro: ResizeObserver | undefined;
onMounted(() => { ro = new ResizeObserver(measure); ro.observe(box.value!); measure(); });
onBeforeUnmount(() => ro?.disconnect());
</script>

<template>
  <div class="anchor">
    <div ref="box" class="todo" :class="{ many: !!cap }" :style="{ maxHeight: cap }" role="region" aria-label="To do">
      <SuggestRow v-for="s in drawn" :key="s.id" :s="s" />
    </div>
  </div>
</template>

<style scoped>
/* no height of its own: the strip hangs up from the composer's top edge, over the end of the feed */
.anchor{position:relative;z-index:5;flex:none;height:0;width:100%;max-width:calc(var(--an-size-lane) + 2 * var(--composer-side));margin:0 auto}
.todo{container-type:inline-size;position:absolute;left:var(--composer-side);right:var(--composer-side);bottom:0;display:flex;flex-direction:column;gap:6px;pointer-events:none}
.todo>*{flex:none;pointer-events:auto}
.todo:not(:empty){padding-bottom:8px}
/* only a long list clips and scrolls: a short one lets a row glide past its edge. The padding holds the row shadows
   inside the clip, and the box grows by the same 14px each side so the rows stay in place. The top padding equals the
   row gap, so a scrolled-out row shows no sliver. A shadow reaches further down than the padding: the mask fades the top
   and bottom padding, so the clip draws no hard line. */
.todo.many{left:calc(var(--composer-side) - 14px);right:calc(var(--composer-side) - 14px);padding:6px 14px 8px;mask-image:linear-gradient(transparent,color-mix(in srgb,var(--an-shade) 20%,transparent) 6px,var(--an-shade) 6px,var(--an-shade) calc(100% - 8px),transparent);overflow:hidden auto;overscroll-behavior:contain;scrollbar-width:thin;pointer-events:auto}
</style>
