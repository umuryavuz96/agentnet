<script setup lang="ts">
// A draft stored in an old chat, from before Sidekick (docs/plans/sidekick-architecture.md 9): a `draft` block, a `tickets` block
// still in draft state, or a `review` block. The chat does not draw live drafts any more (they are works in Sidekick), so an old
// one draws flat and read-only: what it said, the caption "Draft from before Sidekick", no buttons and no "Sent" flip.
// A posted review stays a one-line record of what was posted.
import { computed } from "vue";
import Icon from "../../ui/Icon.vue";
import type { IconName } from "../../ui/icons";
import type { Block } from "../../chatBlocks";

type Legacy = Extract<Block, { type: "draft" | "tickets" | "review" }>;
const props = defineProps<{ block: Legacy }>();
const FORMAT = { message: "Message", commit: "Commit", brief: "Brief", post: "Post" } as const;
const VERDICT = { comment: "Commented", changes: "Changes requested", approve: "Approved" } as const;
const view = computed((): { icon: IconName; head: string; title: string; lines: string[]; body: string; caption: string; mono: boolean } => {
  const b = props.block;
  if (b.type === "draft") return { icon: "pen-line", head: `${FORMAT[b.kind]}${b.to ? ` to ${b.to}` : ""}`, title: b.title, lines: [], body: b.body, caption: "Draft from before Sidekick", mono: b.kind === "commit" };
  if (b.type === "tickets") return { icon: "ticket", head: `Tickets · ${b.project}`, title: b.epic ? `${b.epic.key} ${b.epic.title}` : "", lines: b.tickets.map((t) => t.title), body: "", caption: "Draft from before Sidekick", mono: false };
  const pr = /github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)/.exec(b.pr), name = pr ? `${pr[1]} #${pr[2]}` : b.pr;
  if (b.state === "posted") return { icon: "git-pull-request", head: `Review · ${name}`, title: VERDICT[b.verdict ?? "comment"], lines: [], body: b.note ?? "", caption: "Review posted", mono: false };
  return { icon: "git-pull-request", head: `Review · ${name}`, title: b.title ?? "", lines: (b.findings ?? []).map((f) => `${f.kind}: ${f.text}`), body: b.what ?? "", caption: "Draft from before Sidekick", mono: false };
});
</script>

<template>
  <section class="lg" :data-legacy="block.type" :aria-label="`${view.caption}: ${view.head}`">
    <p class="lg-hd"><Icon :name="view.icon" :size="14" /><span>{{ view.head }}</span><span class="lg-cap">{{ view.caption }}</span></p>
    <b v-if="view.title" class="lg-t">{{ view.title }}</b>
    <p v-if="view.body" :class="['lg-b', { mono: view.mono }]">{{ view.body }}</p>
    <ul v-if="view.lines.length" class="lg-l"><li v-for="(l, i) in view.lines" :key="i">{{ l }}</li></ul>
  </section>
</template>

<style scoped>
.lg{display:flex;flex-direction:column;gap:6px;min-width:0;padding:10px 14px;border-radius:var(--an-radius-card);box-shadow:inset 0 0 0 1px var(--an-sx-edge);font:var(--an-font-reading);color:var(--an-ink);overflow-wrap:anywhere}
p,ul{margin:0}
.lg-hd{display:flex;flex-wrap:wrap;align-items:center;gap:6px;font:var(--an-font-sx-lbl);color:var(--an-sx-soft)}
.lg-cap{margin-left:auto;font:var(--an-font-sx-tag);color:var(--an-muted)}
.lg-t{font:var(--an-font-sx-kb)}
.lg-b{white-space:pre-wrap;color:var(--an-sx-soft)}
.lg-b.mono{font:500 12.5px/1.6 var(--an-mono)}
.lg-l{padding-left:18px;color:var(--an-sx-soft)}
</style>
