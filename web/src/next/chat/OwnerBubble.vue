<script setup lang="ts">
// The owner's prompt (agentnet-mac Sources/Chat/Feed/FeedRowView.swift OwnerBubble): glass with one tight corner on the
// right, a long one folded to 12 lines under a 44 fade, its time
// under it.
import { computed, inject, onBeforeUnmount, onMounted, ref, useId, watch } from "vue";
import AgentnetChatBody from "../../components/AgentnetChatBody.vue";
import Icon from "../../ui/Icon.vue";
import { splitImages } from "../../chatFeed";
import type { KeyMap } from "../../chatLinks";
import type { OwnerRow } from "./useChat";
import { clock } from "./toolText";
import { chatCtx } from "./ctx";
import RowShell from "./RowShell.vue";
import { retryDelay, retrySrc } from "./picRetry";

const props = defineProps<{ row: OwnerRow; open: boolean; working: boolean; canSend: boolean; held: boolean; /** why a waiting prompt waits */ why?: string; agent: string; keys: KeyMap }>();
const emit = defineEmits<{ toggle: [box: HTMLElement]; retry: []; discard: [] }>();
const ctx = inject(chatCtx)!;
const parts = computed(() => splitImages(props.row.text));
// a picture of a still queued channel message answers 404 until the turn takes it: ask again, and again when the message changes state
const tries = ref<Record<string, number>>({}), timers = new Set<ReturnType<typeof setTimeout>>();
const picSrc = (p: string) => retrySrc(ctx.picUrl(p), tries.value[p] ?? 0);
function picFailed(p: string) {
  const n = tries.value[p] ?? 0, wait = retryDelay(n);
  if (wait === null) return;
  const t = setTimeout(() => { timers.delete(t); tries.value = { ...tries.value, [p]: n + 1 }; }, wait);
  timers.add(t);
}
watch(() => props.row.state, () => { tries.value = {}; });
onBeforeUnmount(() => { for (const t of timers) clearTimeout(t); });
const waiting = computed(() => props.row.state === "sending" || props.row.state === "sent");

// folds past 16 lines, down to 12 (OwnerFold)
const FOLD = 12, LIMIT = 16;
const body = ref<HTMLElement | null>(null), bubble = ref<HTMLElement | null>(null);
const long = ref(false), line = ref(26.25);
const clipId = useId();
let ro: ResizeObserver | undefined;
onMounted(() => {
  const el = body.value;
  if (!el) return;
  const measure = () => { line.value = parseFloat(getComputedStyle(el).lineHeight) || 26.25; long.value = el.scrollHeight > LIMIT * line.value + 0.5; };
  ro = new ResizeObserver(measure); ro.observe(el); measure();
});
onBeforeUnmount(() => ro?.disconnect());
const cut = computed(() => long.value && !props.open);
</script>

<template>
  <RowShell class="own">
    <article ref="bubble" class="bub an-glass" :class="{ failed: row.state === 'failed', sending: row.state === 'sending' }" :aria-label="row.state === 'sending' ? 'Your message, sending' : 'Your message'">
      <p v-if="parts.images.length" class="pics">
        <a v-for="p in parts.images" :key="p" :href="ctx.picUrl(p)" :data-pic="p" :data-src="ctx.picUrl(p)" target="_blank" rel="noopener" role="button" aria-haspopup="dialog" :title="p" @click="ctx.openPicture($event, ctx.picUrl(p), p)"><img :src="picSrc(p)" alt="Picture sent with this prompt" loading="lazy" @error="picFailed(p)" /></a>
      </p>
      <div v-if="parts.text" class="clip" :id="clipId" :class="{ cut }" :style="cut ? { maxHeight: FOLD * line + 'px' } : undefined">
        <div ref="body" class="words"><AgentnetChatBody :text="parts.text" :keys="keys" :open="true" /></div>
      </div>
      <button v-if="long" type="button" class="more" :aria-expanded="open" :aria-controls="clipId" @click="emit('toggle', bubble!)">{{ open ? "Show less" : "Show more" }}<Icon name="chevron-down" :size="12" /></button>
    </article>
    <p v-if="row.via" class="sub">via {{ row.via }}</p>
    <p v-else-if="held && waiting" class="sub" aria-live="polite">{{ working ? (why ?? "Queued") : `${agent} has no agentnet connection: its plugin or hooks are not loaded` }}</p>
    <p v-else-if="row.state === 'failed'" class="sub fail" role="alert">
      <span><Icon name="triangle-alert" :size="13" />Not sent{{ row.error ? `: ${row.error}` : "" }}</span>
      <template v-if="row.nonce"><button type="button" :disabled="!canSend" @click="emit('retry')"><Icon name="rotate-ccw" :size="12" />Retry</button><button type="button" class="drop" @click="emit('discard')">Discard</button></template>
    </p>
    <time class="at">{{ clock(row.at) }}</time>
  </RowShell>
</template>

<style scoped>
.own{display:flex;flex-direction:column;align-items:flex-end;gap:6px;min-width:0;padding-left:14px}
.bub{display:flex;flex-direction:column;gap:8px;min-width:0;max-width:680px;padding:9px 12px 10px;border-radius:var(--an-radius-card) var(--an-radius-card) 4px var(--an-radius-card)}
.bub{--an-r:var(--an-radius-card);--an-inset:13px}
/* a chip in the bubble (a pill or a plain chip) takes the bubble's inner corner: 14 - (border 1 + padding 12) = 13, so 7,
   never a full pill inside the rounded bubble */
.bub :deep(:is(.cx-chip[class],.agc)){border-radius:var(--an-r-in)}
.bub.sending{opacity:.7}
.bub.failed{box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--an-bad) 60%,transparent)}
.pics{display:flex;flex-wrap:wrap;gap:6px;margin:0}
.pics img{display:block;max-width:260px;max-height:180px;border-radius:var(--an-radius-field)}
/* the clip reaches into the bubble's 12 left padding: the numbers of a long list hang there, and the fold must not cut them */
.clip{min-width:0;margin-left:-12px;padding-left:12px}
.clip.cut{overflow:hidden;mask-image:linear-gradient(var(--an-shade) calc(100% - 44px),transparent)}
.words{font:var(--an-font-chat);line-height:var(--an-leading-chat)}
.words :deep(.ac-md){--fs:inherit;font:inherit;color:inherit}
.more{display:inline-flex;align-items:center;gap:5px;align-self:flex-start;min-height:22px;padding:0;border:0;background:none;color:var(--an-sel);font:var(--an-font-button-sm);cursor:pointer}
.more :deep(svg){transition:transform var(--an-dur-row) var(--an-ease-row)}
.more[aria-expanded="true"] :deep(svg){transform:rotate(180deg)}
.sub{display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-end;gap:8px;margin:0;font:var(--an-font-small);color:var(--an-muted)}
.fail > span{display:inline-flex;align-items:center;gap:5px;color:var(--an-bad)}
.fail button{display:inline-flex;align-items:center;gap:4px;height:24px;padding:0 10px;border:0;border-radius:var(--an-radius-small);background:var(--an-ink-9);color:var(--an-ink);font:var(--an-font-button-sm);cursor:pointer}
.fail button:disabled{opacity:.5;cursor:default}
.fail .drop{color:var(--an-bad)}
.at{font:var(--an-font-meta);color:var(--an-muted);font-variant-numeric:tabular-nums}
</style>
