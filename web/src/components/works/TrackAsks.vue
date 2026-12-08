<script setup lang="ts">
// "Track as a work?" asks of every agent, in the main window (AGENT-1004): one card over the page, the others as edges and a
// count. It is a fixed overlay, so it moves no layout. The Sidekick home lists the same rows under "Needs you". A chat's own
// window does not draw it.
import { computed, ref, shallowRef, watch } from "vue";
import SuggestRow from "./SuggestRow.vue";
import AgentRef from "../../next/pagekit/AgentRef.vue";
import { works } from "../../works/store";
import { leave, reduced, timing } from "../../next/chat/motion";
import "../../next/tokens.css";

const asks = computed(() => works.suggestions.filter((s) => s.state === "open"));
const box = ref<HTMLElement | null>(null);
// `drawn` trails the store's list, so an answered row (from here or another window) is still on the page while it leaves
const drawn = shallowRef(asks.value);

let turn = Promise.resolve();
watch(() => asks.value.map((s) => s.id).join(), () => {
  turn = turn.then(async () => {
    const next = asks.value, stay = new Set(next.map((s) => s.id)), had = new Set(drawn.value.map((s) => s.id));
    const row = (id: number) => box.value?.querySelector<HTMLElement>(`[data-sg="${id}"]`);
    const gone = [...had].filter((id) => !stay.has(id)).map(row).filter((e) => !!e);
    const front = drawn.value[0]?.id;
    await leave(box.value, gone, () => { drawn.value = next; });
    const now = next[0]?.id, el = now !== undefined && now !== front ? row(now) : null; // a new front card slides in
    el?.animate(reduced() ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 0, transform: "translateY(-8px)" }, { opacity: 1, transform: "none" }], timing(el, "row"));
  }).catch((e) => console.error(e));
});
</script>

<template>
  <div ref="box" class="ta-asks" :class="{ two: drawn.length > 1, three: drawn.length > 2 }" role="region" aria-label="Track requests">
    <template v-if="drawn[0]">
      <div class="who"><AgentRef :name="drawn[0].agent" /><span v-if="drawn.length > 1" class="n" aria-live="polite">1 of {{ drawn.length }}</span></div>
      <div class="stack">
        <i v-if="drawn.length > 2" class="under far" aria-hidden="true" />
        <i v-if="drawn.length > 1" class="under" aria-hidden="true" />
        <SuggestRow :key="drawn[0].id" :s="drawn[0]" />
      </div>
    </template>
  </div>
</template>

<style scoped>
.ta-asks{position:fixed;z-index:48;top:12px;left:calc(var(--side-w,0px) + 8px);width:min(400px,calc(100vw - var(--side-w,0px) - 24px));display:flex;flex-direction:column;gap:6px;container-type:inline-size;pointer-events:none}
.who,.stack > :not(.under){pointer-events:auto}
.who{display:flex;align-items:center;gap:8px;align-self:flex-start}
.n{font:var(--an-font-sx-tag);color:var(--muted);font-variant-numeric:tabular-nums}
.stack{position:relative;display:flex;flex-direction:column}
.stack > :not(.under){position:relative}
.two .stack{padding-bottom:6px}
.three .stack{padding-bottom:12px}
/* the asks behind this one show as the edges of their cards (radius 16, as the card) */
.under{position:absolute;left:10px;right:10px;bottom:0;height:24px;border-radius:0 0 16px 16px;background:var(--an-card);box-shadow:inset 0 0 0 .75px var(--an-ink-12)}
.three .under{bottom:6px}
.three .under.far{left:20px;right:20px;bottom:0}
@media (max-width:760px){.ta-asks{top:calc(var(--bar-h,52px) + 8px);left:12px;width:calc(100vw - 24px)}}
</style>
