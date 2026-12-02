<script setup lang="ts">
// An answer the owner wrote in their own words, in the feed: their bubble, headed by the question it answers.
import Icon from "../../ui/Icon.vue";
import { clock } from "./toolText";
import RowShell from "./RowShell.vue";
import type { Answered } from "./view";

defineProps<{ reply: Answered }>();
defineEmits<{ open: [qid: string] }>();
</script>

<template>
  <RowShell class="own">
    <article class="qp-you" aria-label="Your answer">
      <button type="button" class="qp-re" :aria-label="`Open the question in the panel: ${reply.question}`" @click="$emit('open', reply.qid)"><Icon name="circle-question" :size="13" /><span>{{ reply.question }}</span></button>
      <p>{{ reply.answer }}</p>
    </article>
    <time>{{ clock(reply.at) }}</time>
  </RowShell>
</template>

<style scoped>
.own{display:flex;flex-direction:column;align-items:flex-end;gap:6px;min-width:0;padding-left:60px}
.qp-you{display:flex;flex-direction:column;gap:6px;min-width:0;max-width:min(680px,100%);padding:10px 14px;border-radius:var(--an-radius-map-card) var(--an-radius-map-card) 4px var(--an-radius-map-card);background:color-mix(in srgb,var(--an-sel) 22%,var(--an-sx-card));color:var(--an-ink)}
.qp-re{display:flex;align-items:center;gap:6px;min-width:0;padding:0 0 6px;border:0;border-bottom:1px solid var(--an-sx-edge-2);background:none;color:var(--an-sx-soft2);font:var(--an-font-small);text-align:left;cursor:pointer}
.qp-re :deep(svg){flex:none}
.qp-re span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
p{margin:0;font:var(--an-font-chat);white-space:pre-wrap;overflow-wrap:anywhere}
time{font:var(--an-font-meta);color:var(--an-muted);font-variant-numeric:tabular-nums}
</style>
