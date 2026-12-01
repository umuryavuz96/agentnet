<script setup lang="ts">
// One agent's chat under a header: the feed, the composer with its shelf, the offline banner and what opens over them
// (a picture or file in focus, a commit, a reference card, the closed-agent cover in a chat window). The focus view,
// reference chips and commit detail are the old chat's own parts, wrapped as they are.
import { computed, onBeforeUnmount, provide, ref, watch } from "vue";
import CommitDetail from "../../components/chat/CommitDetail.vue";
import FocusView from "../../components/chat/FocusView.vue";
import RefCard from "../../components/chat/RefCard.vue";
import { usePicFocus, type Origin } from "../../components/chat/picFocus";
import { useRefChips } from "../../components/chat/useRefChips";
import { agentHue } from "../../components/chat/agentHue";
import Icon from "../../ui/Icon.vue";
import { serviceDown } from "../../agentClosed";
import { chatTickets, messageTarget, planCard, planTarget } from "../../refLookup";
import type { FeedItem } from "../../chatFeed";
import { net } from "../../net";
import ClosedCover from "./ClosedCover.vue";
import Composer from "./Composer.vue";
import Feed from "./Feed.vue";
import { chatCtx } from "./ctx";
import { useChat } from "./useChat";
import { closedCover } from "./view";

const props = defineProps<{ agent: string; place: "main" | "pane" | "window"; /** the chat on screen */ active: boolean }>();
const chat = useChat(props.agent);
const root = ref<HTMLElement | null>(null), feed = ref<InstanceType<typeof Feed> | null>(null), composer = ref<InstanceType<typeof Composer> | null>(null);

// ---------- what opens over the chat ----------
const pf = usePicFocus();
const file = ref<{ path: string; origin: Origin | null } | null>(null), commit = ref<string | null>(null);
provide(chatCtx, {
  picUrl: chat.picUrl,
  openPicture: pf.open,
  reviews: chat.reviews,
  openFile(path, e) {
    const r = (e.currentTarget as HTMLElement | null)?.getBoundingClientRect();
    file.value = { path, origin: r ? { x: r.left, y: r.top, w: r.width, h: r.height } : null };
  },
});
const works = computed(() => chat.rows.value.filter((r) => r.type === "work") as { key: string; items: FeedItem[] }[]);
const tickets = computed(() => chatTickets(chat.rows.value.flatMap((r) => (r.type === "assistant" || r.type === "owner" ? [r.text] : []))));
const refs = useRefChips(root, {
  agent: () => props.agent,
  openCommit: (id) => { commit.value = id; },
  plan: (kind, id) => planCard(chat.agent.value?.jobs, kind, id),
  ticket: (key) => tickets.value.get(key) ?? null,
  local(kind, id) {
    if (kind === "msg") { const at = messageTarget(works.value, Number(id)); return at ? () => feed.value?.reveal(at.key, at.item) : null; }
    // a step or job of the plan on the shelf opens the shelf's plan
    const at = planTarget(chat.agent.value?.jobs, kind, id);
    return at && at.job === chat.job.value?.id ? () => composer.value?.openPlan() : null;
  },
}, () => [chat.rows.value, chat.agent.value?.jobs]);
const refCard = refs.card;

// the banner shows only when the service stream itself is down, and only after 1.5 s: a hidden tab reopens it on show
const offline = ref(false);
let t: ReturnType<typeof setTimeout> | undefined;
watch(() => serviceDown(net), (down) => { clearTimeout(t); if (!down) offline.value = false; else t = setTimeout(() => (offline.value = true), 1500); }, { immediate: true });
onBeforeUnmount(() => clearTimeout(t));

// --ag: the speaking agent's hue, for the working mark and the other speaker colour in the chat
const speaker = computed(() => `hsl(${agentHue(props.agent)} var(--an-hue-s) var(--an-hue-l))`);

const kept = ref(false);
const covered = computed(() => props.place === "window" && !kept.value && closedCover(net.connected, net.agents, props.agent));
const closeWindow = () => window.close();
watch(() => props.active, (on) => { if (on) composer.value?.focus(); }, { flush: "post" });
</script>

<template>
  <div ref="root" class="body" :style="{ '--ag': speaker }">
    <Transition name="drop">
      <p v-if="offline && !chat.gone.value" class="off an-glass" role="status"><Icon name="triangle-alert" :size="16" /><span><b>No connection to the agentnet service</b>Replies below are as of the last update. New ones show when the connection is back.</span></p>
    </Transition>
    <Feed ref="feed" :chat="chat" :active="active" />
    <Composer ref="composer" :chat="chat" :active="active" />
    <Transition name="drop">
      <aside v-if="commit" class="commit an-glass" aria-label="Commit"><CommitDetail :agent="agent" :id="commit" @close="commit = null" /></aside>
    </Transition>
    <RefCard :card="refCard" @enter="refs.keep" @leave="refs.hideSoon" />
    <FocusView v-if="pf.pic.value" :path="pf.pic.value.path" :image-src="pf.pic.value.src" :origin="pf.pic.value.origin" @close="pf.close" />
    <FocusView v-if="file" :path="file.path" :from="agent" :origin="file.origin" @close="file = null" />
    <ClosedCover v-if="covered" :agent="agent" @close="closeWindow" @keep="kept = true" />
  </div>
</template>

<style scoped>
.body{position:relative;flex:1;min-width:0;min-height:0;display:flex;flex-direction:column}
.off{position:absolute;z-index:20;top:4px;left:50%;translate:-50% 0;display:flex;align-items:flex-start;gap:10px;width:calc(100% - 2 * var(--chat-side));max-width:var(--an-size-lane);margin:0;padding:10px 14px;border-radius:var(--an-radius-card);background:var(--an-glass-sheen),var(--an-panel);color:var(--an-pend)}
.off span{display:flex;flex-direction:column;gap:2px;font:var(--an-font-small);color:var(--an-muted)}
.off b{font:var(--an-font-card-title);color:var(--an-pend)}
.commit{position:absolute;z-index:25;top:0;right:var(--chat-side);bottom:0;display:flex;flex-direction:column;width:min(420px,calc(100% - 2 * var(--chat-side)));overflow:auto;padding:var(--an-space-card-pad);border-radius:var(--an-radius-side);background:var(--an-glass-sheen),color-mix(in srgb,var(--an-panel) 94%,transparent)}
.drop-enter-active,.drop-leave-active{transition:opacity var(--an-dur-fold) var(--an-ease-fold),transform var(--an-dur-fold) var(--an-ease-fold)}
.drop-enter-from,.drop-leave-to{opacity:0;transform:translateY(-6px)}
</style>
