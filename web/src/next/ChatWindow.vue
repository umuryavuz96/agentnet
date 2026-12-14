<script setup lang="ts">
// A chat's own window ("#/next/chat/<agent>", opened by the desktop app and by a click on an agent's name): theme, the
// live stream, the window's banner stack and the chat. A work chip there opens the Sidekick window (works/detached.ts). It is the only screen left under "next/" that is not a part of
// the web app's own pages.
import { computed, onBeforeUnmount, onMounted, watch } from "vue";
import { themePref } from "../theme";
import { useAgentnet, useUsage } from "../net";
import { nextRoute } from "./router";
import { shell } from "./shell/state";
import ChatPane from "./chat/ChatPane.vue";
import { openChatWindow } from "./chat/windows";
import { useDesktop } from "./desktop";
import StopKey from "./agents/StopKey.vue";
import RestartSheet from "./agents/RestartSheet.vue";
import NeedConnect from "./pagekit/NeedConnect.vue";
import StopSheet from "./agents/StopSheet.vue";
import BannerStack from "../ui/BannerStack.vue";
import Toast from "../ui/Toast.vue";
import { loadWorks } from "../works/store";
import { startChatWindow } from "../works/detached";

let stopNet: (() => void) | undefined, stopUsage: (() => void) | undefined;
onMounted(() => { stopNet = useAgentnet(); stopUsage = useUsage(); void loadWorks(); startChatWindow(); });
onBeforeUnmount(() => { stopNet?.(); stopUsage?.(); });
useDesktop(); // the desktop app's menus

// theme: the owner's choice, else the system (same store as the app)
const mq = matchMedia("(prefers-color-scheme: light)");
const applyTheme = () => { document.documentElement.dataset.theme = themePref.value !== "system" ? themePref.value : mq.matches ? "light" : "dark"; };
applyTheme(); mq.addEventListener("change", applyTheme); watch(themePref, applyTheme);
onBeforeUnmount(() => mq.removeEventListener("change", applyTheme));

const closeWindow = () => window.close();
const agent = computed(() => (nextRoute.value.kind === "chat" ? nextRoute.value.agent : ""));
// a chat window is named after its agent; a click on another agent's name there opens that agent's own window
watch(agent, (a) => { document.title = a || "agentnet"; }, { immediate: true });
watch(() => shell.chat, (c) => { if (c) { shell.chat = null; if (agent.value !== c.agent) openChatWindow(c.agent); } });
</script>

<template>
  <div class="an-app">
    <BannerStack />
    <div v-if="agent" class="win"><ChatPane :key="agent" :agent="agent" place="window" @close="closeWindow" /></div>
    <Toast />
    <StopKey :window-agent="agent || null" />
    <RestartSheet />
    <StopSheet />
    <NeedConnect />
  </div>
</template>

<style scoped>
.an-app{position:fixed;inset:0;display:flex}
/* a chat window's own air (ChatScreen.swift): the composer 16 from the sides and 12 from the foot, the head 10 */
.win{flex:1;min-width:0;min-height:0;display:flex;flex-direction:column;padding:0 4px 10px}
.win :deep(.chat.window .hd){padding:0 6px;--titlebar-at:10px}
</style>
