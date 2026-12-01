<script setup lang="ts">
// One row of the chat (agentnet-mac Sources/Chat/Feed/FeedRowView.swift): the day line when the day changes, the time
// gutter (46) with the agent's mark at the head of a reply, then the reply, the owner's bubble, a run of calls or a note.
import AgentnetChatBody from "../../components/AgentnetChatBody.vue";
import Icon from "../../ui/Icon.vue";
import type { Row } from "../../chatFeed";
import type { KeyMap } from "../../chatLinks";
import Globe from "../pagekit/Globe.vue";
import HookBlockCard from "./HookBlockCard.vue";
import OwnerBubble from "./OwnerBubble.vue";
import ToolRun from "./ToolRun.vue";
import { clock, type ToolItem } from "./toolText";
import type { Pending, RunHook } from "./view";

defineProps<{ row: Row; agent: string; head: boolean; day: string | null; answer?: string | null; /** the questions answered by a tap */ tapped?: Record<string, string>; working: boolean; canSend: boolean; held: boolean; opened: ReadonlySet<string>; open: boolean; /** ticket addresses the chat knows up to this row */ keys: KeyMap; /** the step this run holds until its next call */ pending?: Pending | null; /** the hooks that run around a call of this run */ hook?: RunHook | null }>();
const emit = defineEmits<{
  /** a fold turns: its key, the part that grows, and how it moves */
  toggle: [key: string, box: HTMLElement, motion: "row" | "spring"];
  retry: []; discard: []; pick: [text: string]; edit: [text: string]; answer: [q: { qid: string; title: string }, send: string];
}>();
const fold = (e: Event, key: string) => emit("toggle", key, (e.currentTarget as HTMLElement).parentElement!, "row");
</script>

<template>
  <div class="row" :data-k="row.key" data-flip>
    <div v-if="day" class="day" role="heading" aria-level="3"><span>{{ day }}</span></div>
    <div class="line">
      <div class="gutter">
        <span v-if="row.type === 'assistant' && head" class="face"><Globe :name="agent" :size="26" still /></span>
        <time v-else-if="row.type === 'assistant' || row.type === 'hookblock'">{{ clock(row.at) }}</time>
      </div>
      <div class="body">
        <article v-if="row.type === 'assistant'" class="reply">
          <p v-if="head" class="who"><b>{{ agent }}</b><time>{{ clock(row.at) }}</time></p>
          <div class="words"><AgentnetChatBody :text="row.text" :keys="keys" :open="true" blocks :answer="answer" :item="row.key.slice(2)" :tapped="tapped" @answer="(q, s) => emit('answer', q, s)" :can-send="canSend" :from="agent" @pick="(t) => emit('pick', t)" @edit="(t) => emit('edit', t)" /></div>
        </article>
        <OwnerBubble v-else-if="row.type === 'owner'" :row="row" :keys="keys" :agent="agent" :open="open" :working="working" :can-send="canSend" :held="held" @toggle="(box) => emit('toggle', row.key, box, 'row')" @retry="emit('retry')" @discard="emit('discard')" />
        <ToolRun v-else-if="row.type === 'work'" :items="(row.items as ToolItem[])" :running="row.running" :pending="pending" :hook="hook" :ms="row.ms" :open="open" :opened="opened" @toggle="(box) => emit('toggle', row.key, box, 'spring')" @row="(id, box) => emit('toggle', 'row:' + id, box, 'row')" />
        <HookBlockCard v-else-if="row.type === 'hookblock'" :block="row.block" />
        <div v-else-if="row.type === 'note'" class="note">
          <button v-if="row.body" type="button" class="nh" :aria-expanded="open" @click="fold($event, row.key)"><Icon name="chevron-down" :size="12" /><span>{{ row.text }}</span></button>
          <p v-else class="nh">{{ row.text }}</p>
          <pre v-if="row.body && open" class="nb">{{ row.body }}</pre>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.row{min-width:0}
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
