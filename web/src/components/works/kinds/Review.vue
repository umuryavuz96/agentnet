<script setup lang="ts">
// Kind `review`: a pull request review an agent prepared (owner 11947: "reviews can go into sidekick as well"). The Sidekick draws
// the Reviews page's own pane (reviews/DetailPane.vue) in its compact form, from the one store (reviews/store.ts): risk, findings
// with sure and unsure, evidence, approve or reject per finding, a note to the agent, the verdict and Post with its hold. Every
// change goes through that store, so the Reviews page shows it at once, and a change made there shows here. The detail is read
// again when the work's revision moves (an edit in another window, or the agent's update).
import { computed, watch } from "vue";
import "../../../reviews/reviews.css";
import DetailPane from "../../../reviews/DetailPane.vue";
import { followDetail, reviews } from "../../../reviews/store";
import { makeForRow } from "../../../works/refer";
import type { KindProps } from "./types";

const props = defineProps<KindProps>();
const detail = computed(() => reviews.details[props.head.id] ?? null);
watch(() => [props.head.id, props.head.rev] as const, ([id, rev]) => { void followDetail(id, rev); }, { immediate: true });
/** a finding as a reference in the chat (right-click it) */
const referOf = (f: Record<string, unknown>, q: string | null) => makeForRow(props.head.id, String(f.id), f.file ? `${String(f.file)}${typeof f.line === "number" ? `:${f.line}` : ""}` : String(f.text ?? "").slice(0, 40), q);
</script>

<template>
  <section class="kr kv" data-kind="review" :aria-label="`Review: ${head.title}`">
    <DetailPane v-if="detail" :id="head.id" :card="detail.card" :detail="detail" :can-skip="false" :now="reviews.now" :hold-after="0" compact :read-only="locked" :refer-of="referOf" />
    <p v-else class="kv-load" role="status">Reading the review…</p>
  </section>
</template>

<style scoped>
.kv{display:flex;flex-direction:column;min-width:0}
.kv-load{margin:0;padding:16px;color:var(--an-muted)}
</style>
