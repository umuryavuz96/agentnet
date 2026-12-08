<script setup lang="ts">
// A chat's own window ("#/next/chat/<agent>", opened by the desktop app and by a click on an agent's name): theme, the
// live stream, the window's banner stack, the chat and its Sidekick panel. It is the only screen left under "next/" that is not a part of
// the web app's own pages.
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { themePref } from "../theme";
import { useAgentnet, useUsage } from "../net";
import { nextRoute } from "./router";
import { shell } from "./shell/state";
import ChatPane from "./chat/ChatPane.vue";
import DockSlot from "./split/DockSlot.vue";
import { windowDockMax, windowDocks } from "./split/split";
import { openChatWindow } from "./chat/windows";
import { useDesktop } from "./desktop";
import StopKey from "./agents/StopKey.vue";
import RestartSheet from "./agents/RestartSheet.vue";
import StopSheet from "./agents/StopSheet.vue";
import BannerStack from "../ui/BannerStack.vue";
import Toast from "../ui/Toast.vue";
import WorkPanel from "../components/works/WorkPanel.vue";
import { dismiss, shownKey } from "../works/panel";
import { loadWorks } from "../works/store";

let stopNet: (() => void) | undefined, stopUsage: (() => void) | undefined;
onMounted(() => { stopNet = useAgentnet(); stopUsage = useUsage(); void loadWorks(); });
onBeforeUnmount(() => { stopNet?.(); stopUsage?.(); });
useDesktop(); // the desktop app's menus

// theme: the owner's choice, else the system (same store as the app)
const mq = matchMedia("(prefers-color-scheme: light)");
const applyTheme = () => { document.documentElement.dataset.theme = themePref.value !== "system" ? themePref.value : mq.matches ? "light" : "dark"; };
applyTheme(); mq.addEventListener("change", applyTheme); watch(themePref, applyTheme);
onBeforeUnmount(() => mq.removeEventListener("change", applyTheme));

// Sidekick takes room beside the chat where both fit (next/split), else it floats over the chat's right side
const room = ref(innerWidth), taken = ref(560);
const docks = computed(() => windowDocks(room.value));
const measure = () => { room.value = innerWidth; };
addEventListener("resize", measure);
onBeforeUnmount(() => removeEventListener("resize", measure));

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
    <Transition name="side">
      <DockSlot v-if="shownKey !== null" class="sk" :docked="docks" :max="windowDockMax(room)" :style="{ '--an-slot': taken + 'px' }" @width="taken = $event">
        <WorkPanel :target="shownKey" :sheet="false" @close="dismiss" />
      </DockSlot>
    </Transition>
    <Toast />
    <StopKey :window-agent="agent || null" />
    <RestartSheet />
    <StopSheet />
  </div>
</template>

<style scoped>
.an-app{position:fixed;inset:0;display:flex}
/* a chat window's own air (ChatScreen.swift): the composer 16 from the sides and 12 from the foot, the head 10 */
.win{flex:1;min-width:0;min-height:0;display:flex;flex-direction:column;padding:0 4px 10px}
.win :deep(.chat.window .hd){padding:0 6px}
/* the desktop app moves the window by its head: the panel over it takes clicks */
.an-app :deep(.side-panel){-webkit-app-region:no-drag}
/* too narrow for both: the slot is a clear box over the window and the panel floats at its right side */
.sk:not(.an-dock){position:absolute;inset:0;z-index:20;pointer-events:none}
.sk:not(.an-dock) > :deep(.side-panel){position:absolute;pointer-events:auto}
/* docked it travels as the split's panes do (split.css .an-slot); floating it slides a little and fades */
.sk.an-dock.side-leave-active{--an-slot-out:1}
.sk:not(.an-dock):is(.side-enter-active,.side-leave-active){transition:transform .3s cubic-bezier(.2,.8,.2,1),opacity .2s ease}
.sk:not(.an-dock):is(.side-enter-from,.side-leave-to){transform:translateX(24px);opacity:0}
@media (prefers-reduced-motion:reduce){
  .sk.an-dock.side-leave-active{--an-slot-out:0;opacity:0}
  .sk:not(.an-dock):is(.side-enter-active,.side-leave-active){transition:opacity .15s}
  .sk:not(.an-dock):is(.side-enter-from,.side-leave-to){transform:none}
}
</style>
