<script setup lang="ts">
// The Sidekick's own window ("#/next/sidekick", opened by the pane's header button or its menu): theme, the live stream, the
// banner stack and the one panel over the whole window. Closing it, or "Dock back", gives the pane to the main window
// (works/detached.ts). Full screen of this window is the system's.
import { computed, onBeforeUnmount, onMounted, watch } from "vue";
import { themePref } from "../theme";
import { useAgentnet, useUsage } from "../net";
import BannerStack from "../ui/BannerStack.vue";
import Toast from "../ui/Toast.vue";
import WorkPanel from "../components/works/WorkPanel.vue";
import { HOME, lastKey, openWork, shownKey } from "../works/panel";
import { dockBack, startPaneWindow } from "../works/detached";
import { loadWorks } from "../works/store";
import { startReviews } from "../reviews/store";
import { useDesktop } from "./desktop";

let stops: (() => void)[] = [];
onMounted(() => {
  stops = [useAgentnet(), useUsage(), startReviews()];
  void loadWorks();
  if (shownKey.value === null) openWork(lastKey() ?? HOME, { focus: false });
  startPaneWindow();
});
onBeforeUnmount(() => stops.forEach((s) => s()));
useDesktop();

const mq = matchMedia("(prefers-color-scheme: light)");
const applyTheme = () => { document.documentElement.dataset.theme = themePref.value !== "system" ? themePref.value : mq.matches ? "light" : "dark"; };
applyTheme(); mq.addEventListener("change", applyTheme); watch(themePref, applyTheme);
onBeforeUnmount(() => mq.removeEventListener("change", applyTheme));

const target = computed(() => shownKey.value ?? HOME);
document.title = "Sidekick";
const closeWindow = () => window.close();
</script>

<template>
  <div class="an-app">
    <BannerStack />
    <WorkPanel :target="target" :sheet="false" win @close="closeWindow" @dock="dockBack" />
    <Toast />
  </div>
</template>

<style scoped>
.an-app{position:fixed;inset:0;display:flex}
.an-app > :deep(.side-panel.side-panel){position:relative;inset:auto;flex:1;width:auto;max-width:none;border:0;border-radius:0;box-shadow:none}
/* the desktop app moves the window by the panel's head, past the system's close buttons; its buttons take clicks */
.an-app :deep(.wp-hd){-webkit-app-region:drag}
.an-app :deep(.wp-hd button){-webkit-app-region:no-drag}
:global(html.in-app) .an-app :deep(.wp-hd){padding-top:34px}
</style>
