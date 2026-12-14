<script setup lang="ts">
// One agent's chat, in the three places it shows (docs/desktop-next/C-chat.md): over a page in the main window with
// its tab strip (3 chats kept alive), beside a page in a pane, and in its own window.
import { computed, watch } from "vue";
import { prefs } from "../../chatPrefs";
import { net } from "../../net";
import { shell } from "../shell/state";
import ChatBody from "./ChatBody.vue";
import ChatHeader from "./ChatHeader.vue";
import ChatTabs from "./ChatTabs.vue";
import { openTabs } from "./openTabs";
import { addable, backFromTabs, built, closeTab, showTab } from "./tabs";
import { rowOf } from "./view";
import { chatOwnerAt } from "./useChat";
import { startedBy } from "../pagekit/events";
import { openChatWindow, toggleFull } from "./windows";

const props = withDefaults(defineProps<{ agent: string; place: "main" | "pane" | "window"; full?: boolean }>(), { full: undefined });
const emit = defineEmits<{ close: []; detach: [] }>();
// the main window and the pane beside a page both keep a tab strip (owner 9725: chats add up as tabs); a window has one chat
const main = computed(() => props.place !== "window");

watch(() => props.agent, (a) => { if (main.value) openTabs.value = showTab(openTabs.value, a); }, { immediate: true });
const current = computed(() => (main.value ? openTabs.value.open ?? props.agent : props.agent));
/** "Started by event 412 (plane AGENT-1141)" while the last event is newer than the owner's last message. */
const byEvent = computed(() => startedBy(row.value?.lastEvent, chatOwnerAt[current.value]));
const alive = computed(() => (main.value ? built(openTabs.value) : [props.agent]));
const row = computed(() => rowOf(net.agents, current.value));

// ---------- the tabs (main window) ----------
const others = computed(() => addable(openTabs.value, [...new Set(Object.values(net.agents).filter((a) => a.life !== "gone" && a.life !== "failed").map((a) => a.name))].sort()));
const idOf = (name: string) => { const r = rowOf(net.agents, name); return r ? Object.keys(net.agents).find((k) => net.agents[k] === r) : undefined; };
const details = computed(() => shell.inspector?.kind === "agent" && shell.inspector.id === idOf(current.value));
function toggleDetails() { const id = idOf(current.value); shell.inspector = details.value || !id ? null : { kind: "agent", id }; }
function show(name: string) {
  const had = !!shell.inspector;
  openTabs.value = showTab(openTabs.value, name);
  // another tab keeps the chat where it is: beside, full, or covering a window too narrow for both
  shell.chat = { agent: name, beside: shell.chat?.beside ?? props.place === "pane" };
  if (had) { const id = idOf(name); if (id) shell.inspector = { kind: "agent", id }; }
}
function close(name: string) {
  const was = current.value;
  openTabs.value = closeTab(openTabs.value, name);
  if (!openTabs.value.open) emit("close"); else if (name === was) show(openTabs.value.open);
}
// a tab that moves to its own window leaves the strip; the other tabs stay
function detach(name: string) { openChatWindow(name); close(name); }
function back() { openTabs.value = backFromTabs(openTabs.value); emit("close"); }
</script>

<template>
  <section class="chat" :class="[place, 'size-' + prefs.size]" :aria-label="`Chat with ${current}`">
    <ChatTabs v-if="main" :tabs="openTabs.tabs" :current="current" :others="others" :details="details" :full="full" back-title="Agents" @full="toggleFull" @back="back" @show="show" @close="close" @detach="detach" @details="toggleDetails" />
    <ChatHeader v-else :agent="agent" :row="row" :place="place === 'window' ? 'window' : 'pane'" @detach="emit('detach')" @close="emit('close')" />
    <div class="stack">
      <span v-if="byEvent" class="byev" role="status" :title="row?.lastEvent?.title">{{ byEvent }}</span>
      <div v-for="name in alive" :key="name" class="slot" :class="{ hidden: name !== current }" :inert="name !== current">
        <ChatBody :agent="name" :place="place" :active="name === current" />
      </div>
    </div>
  </section>
</template>

<style scoped>
.chat{--chat-side:16px;--composer-side:16px;--chat-bottom:2px;flex:1;min-width:0;min-height:0;display:flex;flex-direction:column}
.chat.pane,.chat.window{--chat-side:10px;--composer-side:12px}
/* reading sizes (ChatPrefs.swift ChatTextSize): main window and chat window 13.5 / 15 / 16.5, pane 12.5 / 13.5 / 15 */
.chat.size-s{--an-font-chat:400 13.5px/1.55 var(--an-sans)}
.chat.size-l{--an-font-chat:400 16.5px/1.55 var(--an-sans)}
.chat.pane.size-s{--an-font-chat:400 12.5px/1.5 var(--an-sans)}
.chat.pane.size-m{--an-font-chat:400 13.5px/1.5 var(--an-sans)}
.chat.pane.size-l{--an-font-chat:400 15px/1.5 var(--an-sans)}
.stack{position:relative;flex:1;min-height:0}
/* floats over the top edge of the thread: it takes no room, so nothing moves when it shows */
.byev{position:absolute;z-index:2;top:6px;left:50%;transform:translateX(-50%);max-width:calc(100% - 32px);padding:3px 10px;border-radius:8px;background:var(--an-ink-9);font:var(--an-font-chip);color:var(--an-ink);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;pointer-events:none}
.chat:has(> .tabs) .byev{top:calc(var(--an-space-toolbar) + 6px)}
.slot{position:absolute;inset:0;display:flex;flex-direction:column}
/* with the tab header the messages scroll up behind it, under its blurred fade */
.chat:has(> .tabs) > .stack{margin-top:calc(-1 * var(--an-space-toolbar))}
.chat:has(> .tabs) :deep(.list){padding-top:var(--an-space-toolbar);mask-image:linear-gradient(var(--an-shade),var(--an-shade) calc(100% - 44px),transparent)}
.chat:has(> .tabs) :deep(.body > .top){top:var(--an-space-toolbar)}
/* a kept chat stays built, so a switch back shows it at once and where it was */
.slot.hidden{opacity:0;pointer-events:none;z-index:-1}
</style>
