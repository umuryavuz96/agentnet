<script setup lang="ts">
// One agent's chat under a header: the feed, the composer with its shelf, the offline banner and what opens over them
// (a picture or file in focus, a commit, a reference card, the closed-agent cover in a chat window). The focus view,
// reference chips and commit detail are the old chat's own parts, wrapped as they are.
import { computed, nextTick, onBeforeUnmount, provide, ref, watch, watchEffect } from "vue";
import CommitDetail from "../../components/chat/CommitDetail.vue";
import FocusView from "../../components/chat/FocusView.vue";
import RefCard from "../../components/chat/RefCard.vue";
import { usePicFocus, type Origin } from "../../components/chat/picFocus";
import { useRefChips } from "../../components/chat/useRefChips";
import { agentHue } from "../../components/chat/agentHue";
import { chatTickets, messageTarget, planCard, planTarget } from "../../refLookup";
import type { FeedItem } from "../../chatFeed";
import { net } from "../../net";
import ClosedCover from "./ClosedCover.vue";
import Composer from "./Composer.vue";
import Feed from "./Feed.vue";
import TodoStrip from "./TodoStrip.vue";
import { chats, openOn, panelOf, questionsOpen } from "./questions";
import { chatCtx } from "./ctx";
import { useChat } from "./useChat";
import { closedCover, rowOf } from "./view";
import { works as sidekick } from "../../works/store";
/** Moves when any work's head changes: the chat's work chips paint their status again. */
const workRevs = () => Object.values(sidekick.byId).map((h) => `${h.id}:${h.rev}:${h.status}`).join(",");
import { openRef } from "../../works/refer";

const props = defineProps<{ agent: string; place: "main" | "pane" | "window"; /** the chat on screen */ active: boolean }>();
const chat = useChat(props.agent);
const root = ref<HTMLElement | null>(null), feed = ref<InstanceType<typeof Feed> | null>(null), composer = ref<InstanceType<typeof Composer> | null>(null);

// ---------- the Questions section (it lives in the side panel) ----------
const asks = panelOf(props.agent);
chats[props.agent] = chat;
onBeforeUnmount(() => { if (chats[props.agent] === chat) delete chats[props.agent]; });
watchEffect(() => {
  const waiting = chat.questions.value.length, any = waiting > 0 || chat.answered.value.length > 0;
  asks.count = waiting; asks.any = any;
  asks.rowId = rowOf(net.agents, props.agent)?.id ?? null;
});
/** Show the reply that asked, when the section's jump button is pressed. */
watch(() => asks.jump?.n, async () => { if (!asks.jump) return; await nextTick(); feed.value?.show(`a:${asks.jump.item}`); });

/** A Sidekick line was clicked: this chat shows that message once its rows have it. */
watch([() => sidekick.cite?.n, () => chat.loaded.value], async () => {
  const c = sidekick.cite; if (!c || c.agent !== props.agent || !chat.loaded.value) return;
  await nextTick();
  if (await feed.value?.cite(c.item)) sidekick.cite = null;
}, { immediate: true });

// ---------- what opens over the chat ----------
const pf = usePicFocus();
const file = ref<{ path: string; origin: Origin | null } | null>(null), commit = ref<string | null>(null);
provide(chatCtx, {
  picUrl: chat.picUrl,
  openPicture: pf.open,
  asked: chat.asked,
  onQuestion: computed(() => (questionsOpen(props.agent) ? asks.cur : null)),
  openQuestion: (qid) => openOn(props.agent, qid),
  openFile(path, e) {
    const r = (e.currentTarget as HTMLElement | null)?.getBoundingClientRect();
    file.value = { path, origin: r ? { x: r.left, y: r.top, w: r.width, h: r.height } : null };
  },
});
const works = computed(() => chat.rows.value.filter((r) => r.type === "work") as { key: string; items: FeedItem[] }[]);
/** The map opened a background child here: show the tool call that started it, once the feed has it. A call that left the feed is dropped. */
watch([() => asks.tool?.n, () => chat.loaded.value, works], async () => {
  const t = asks.tool; if (!t || !chat.loaded.value) return;
  const w = works.value.find((r) => r.items.some((i) => i.id === t.item)); asks.tool = null;
  if (w) { await nextTick(); feed.value?.reveal(w.key, t.item); }
}, { immediate: true });
const tickets = computed(() => chatTickets(chat.rows.value.flatMap((r) => (r.type === "assistant" || r.type === "owner" ? [r.text] : []))));
const refs = useRefChips(root, {
  agent: () => props.agent,
  openCommit: (id) => { commit.value = id; },
  plan: (kind, id) => planCard(chat.agent.value?.jobs, kind, id),
  ticket: (key) => tickets.value.get(key) ?? null,
  local(kind, id) {
    if (kind === "ref") return sidekick.enabled ? () => void openRef(id) : null;
    if (kind === "msg") { const at = messageTarget(works.value, Number(id)); return at ? () => feed.value?.reveal(at.key, at.item) : null; }
    // a step or job of the plan on the shelf opens the shelf's plan
    const at = planTarget(chat.agent.value?.jobs, kind, id);
    return at && at.job === chat.job.value?.id ? () => composer.value?.openPlan() : null;
  },
}, () => [chat.rows.value, chat.agent.value?.jobs, workRevs()]);
const refCard = refs.card;

// --ag: the speaking agent's hue, for the working mark and the other speaker colour in the chat
const speaker = computed(() => `hsl(${agentHue(props.agent)} var(--an-hue-s) var(--an-hue-l))`);

/** px of the feed the to-do strip covers */
const todo = ref(0);

const kept = ref(false);
const covered = computed(() => props.place === "window" && !kept.value && closedCover(net.connected, net.agents, props.agent));
const closeWindow = () => window.close();
watch(() => props.active, (on) => { if (on) composer.value?.focus(); }, { flush: "post" });
</script>

<template>
  <div ref="root" class="body" :style="{ '--ag': speaker }">
    <Feed ref="feed" :chat="chat" :active="active" :room="todo" />
    <TodoStrip :agent="agent" @room="(px: number) => (todo = px)" />
    <Composer ref="composer" :chat="chat" :active="active" />
    <Transition name="drop">
      <aside v-if="commit" class="commit an-glass" aria-label="Commit"><CommitDetail :agent="agent" :id="commit" @close="commit = null" /></aside>
    </Transition>
    <RefCard :card="refCard" @enter="refs.keep" @leave="refs.hideSoon" />
    <FocusView v-if="pf.pic.value" :path="pf.pic.value.path" :image-src="pf.pic.value.src" :list="pf.pic.value.list" :at="pf.pic.value.at" :origin="pf.pic.value.origin" @close="pf.close" />
    <FocusView v-if="file" :path="file.path" :from="agent" :origin="file.origin" @close="file = null" />
    <ClosedCover v-if="covered" :agent="agent" @close="closeWindow" @keep="kept = true" />
  </div>
</template>

<style scoped>
.body{position:relative;flex:1;min-width:0;min-height:0;display:flex;flex-direction:column}
.commit{position:absolute;z-index:25;top:0;right:var(--chat-side);bottom:0;display:flex;flex-direction:column;width:min(420px,calc(100% - 2 * var(--chat-side)));overflow:auto;padding:var(--an-space-card-pad);border-radius:var(--an-radius-side);background:var(--an-glass-sheen),var(--an-panel)}
.drop-enter-active,.drop-leave-active{transition:opacity var(--an-dur-fold) var(--an-ease-fold),transform var(--an-dur-fold) var(--an-ease-fold)}
.drop-enter-from,.drop-leave-to{opacity:0;transform:translateY(-6px)}
</style>
