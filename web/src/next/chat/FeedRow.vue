<script setup lang="ts">
// One row of the chat (agentnet-mac Sources/Chat/Feed/FeedRowView.swift): the day line when the day changes, the time
// gutter (46) with the agent's mark at the head of a reply, then the reply, the owner's bubble, a run of calls or a note.
import { computed } from "vue";
import AgentnetChatBody from "../../components/AgentnetChatBody.vue";
import Icon from "../../ui/Icon.vue";
import type { Row } from "../../chatFeed";
import type { KeyMap } from "../../chatLinks";
import AgentMark from "../pagekit/AgentMark.vue";
import HookBlockCard from "./HookBlockCard.vue";
import OwnerBubble from "./OwnerBubble.vue";
import RowShell from "./RowShell.vue";
import ToolRun from "./ToolRun.vue";
import WaitBox from "./WaitBox.vue";
import { jobId, waitView } from "./waits";
import type { ShellJob } from "./tail";
import { clock, type ToolItem } from "./toolText";
import type { Pending, RunHook } from "./view";

const props = defineProps<{ /** the background shell jobs, for a wait that runs as one */ jobs?: ReadonlyMap<string, ShellJob>; row: Row; agent: string; head: boolean; day: string | null; answer?: string | null; /** the questions answered by a tap */ tapped?: Record<string, string>; working: boolean; /** why a waiting prompt waits */ why?: string; canSend: boolean; held: boolean; opened: ReadonlySet<string>; open: boolean; /** ticket addresses the chat knows up to this row */ keys: KeyMap; /** the step this run holds until its next call */ pending?: Pending | null; /** the hooks that run around a call of this run */ hook?: RunHook | null }>();
/** A call that waits for CI, read for its box; null: it shows as any other call. */
const wait = computed(() => {
  const r = props.row;
  if (r.type !== "work" || !r.wait) return null;
  const item = r.items[0] as ToolItem, id = jobId(item.out), job = id ? props.jobs?.get(id) : undefined;
  const view = waitView(item, job, Date.now());
  return view ? { item, job, view } : null;
});
const emit = defineEmits<{
  /** a fold turns: its key, the part that grows, and how it moves */
  toggle: [key: string, box: HTMLElement, motion: "row" | "spring"];
  retry: []; discard: []; pick: [text: string]; edit: [text: string]; answer: [q: { qid: string; title: string }, send: string];
}>();
const fold = (e: Event, key: string) => emit("toggle", key, (e.currentTarget as HTMLElement).parentElement!, "row");
</script>

<template>
  <RowShell class="row" :data-k="row.key">
    <div v-if="day" class="day" role="heading" aria-level="3"><span>{{ day }}</span></div>
    <div class="line">
      <div class="gutter">
        <span v-if="row.type === 'assistant' && head" class="face"><AgentMark :name="agent" :size="26" still /></span>
        <time v-else-if="row.type === 'assistant' || row.type === 'hookblock'">{{ clock(row.at) }}</time>
      </div>
      <div class="body">
        <article v-if="row.type === 'assistant'" class="reply">
          <p v-if="head" class="who"><b>{{ agent }}</b><time>{{ clock(row.at) }}</time><span v-if="row.summarized" class="sum">summarized</span></p>
          <div class="words"><AgentnetChatBody :text="row.text" :keys="keys" :open="true" blocks :answer="answer" :item="row.key.slice(2)" :tapped="tapped" @answer="(q, s) => emit('answer', q, s)" :can-send="canSend" :from="agent" @pick="(t) => emit('pick', t)" @edit="(t) => emit('edit', t)" /></div>
          <p v-if="row.summarized && !head" class="sum">summarized</p>
        </article>
        <OwnerBubble v-else-if="row.type === 'owner'" :row="row" :keys="keys" :agent="agent" :open="open" :working="working" :why="why" :can-send="canSend" :held="held" @toggle="(box) => emit('toggle', row.key, box, 'row')" @retry="emit('retry')" @discard="emit('discard')" />
        <WaitBox v-else-if="wait" :view="wait.view" :item="wait.item" :seen="wait.job?.next" :open="opened.has(wait.item.id)" :opened="opened" @toggle="(id, box) => emit('toggle', 'row:' + id, box, 'row')" />
        <ToolRun v-else-if="row.type === 'work'" :items="(row.items as ToolItem[])" :running="row.running" :pending="pending" :hook="hook" :ms="row.ms" :open="open" :opened="opened" @toggle="(box) => emit('toggle', row.key, box, 'spring')" @row="(id, box) => emit('toggle', 'row:' + id, box, 'row')" />
        <HookBlockCard v-else-if="row.type === 'hookblock'" :block="row.block" />
        <div v-else-if="row.type === 'note'" class="note">
          <button v-if="row.body" type="button" class="nh" :aria-expanded="open" @click="fold($event, row.key)"><Icon name="chevron-down" :size="12" /><span>{{ row.text }}</span></button>
          <p v-else class="nh">{{ row.text }}</p>
          <pre v-if="row.body && open" class="nb">{{ row.body }}</pre>
        </div>
      </div>
    </div>
  </RowShell>
</template>

<style scoped>
.row{min-width:0}
/* the question the open Questions panel is on */
.qp-hit .reply{position:relative}
.qp-hit .reply::before{content:"";position:absolute;left:-9px;top:2px;bottom:2px;width:3px;border-radius:3px;background:var(--an-pend)}
.day{display:flex;align-items:center;gap:12px;margin-bottom:18px;font:var(--an-font-meta);color:var(--an-muted)}
.day::before,.day::after{content:"";flex:1;height:1px;background:var(--an-ink-14)}
.line{display:grid;grid-template-columns:46px minmax(0,1fr)}
.gutter{height:calc(var(--an-leading-chat) * 15px);font:var(--an-font-meta);color:var(--an-muted);font-variant-numeric:tabular-nums}
.gutter time{display:block;line-height:calc(var(--an-leading-chat) * 15px)}
.face{display:block;padding-top:1px}
.body{min-width:0}
.reply{display:flex;flex-direction:column;gap:6px;min-width:0}
.who{display:flex;align-items:baseline;gap:8px;margin:0}
.who b{font:var(--an-font-who)}
.who time{font:var(--an-font-meta);color:var(--an-muted);font-variant-numeric:tabular-nums}
.sum{margin:0;font:var(--an-font-meta);color:var(--an-muted)}
/* the leading is set after the font, so every chat size keeps it */
.words{min-width:0;font:var(--an-font-chat);line-height:var(--an-leading-chat)}
.words :deep(.ac-md){--fs:inherit;font:inherit}
.note{min-width:0;font:var(--an-font-small);color:var(--an-muted)}
.nh{display:flex;align-items:center;gap:6px;min-width:0;margin:0;padding:0;border:0;background:none;color:inherit;font:inherit;text-align:left;overflow-wrap:anywhere}
button.nh{cursor:pointer}
button.nh :deep(svg){flex:none;transform:rotate(-90deg);transition:transform var(--an-dur-fold) var(--an-ease-fold)}
button.nh[aria-expanded="true"] :deep(svg){transform:none}
.nb{max-height:320px;margin:4px 0 0;overflow:auto;font:var(--an-font-code);white-space:pre-wrap;overflow-wrap:anywhere}
</style>
