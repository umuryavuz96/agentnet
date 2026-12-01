<script setup lang="ts">
// ⌘. asks, then stops (App.swift:166-185). It names the agent it is about to stop; nothing happens without one.
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { net } from "../../net";
import { api, toast } from "../../ui/api";
import Confirm from "../pagekit/Confirm.vue";
import Toast from "../pagekit/Toast.vue";
import { openTabs } from "../chat/openTabs";
import { shell } from "../shell/state";
import { isGone } from "./agent";
import { isStopKey, stopTarget } from "./stop";

const props = defineProps<{ windowAgent: string | null }>();
const chat = computed(() => (shell.chat ? (shell.chat.beside ? shell.chat.agent : openTabs.value.open ?? shell.chat.agent) : null));
const last = ref<string | null>(null);
watch(chat, (c) => { if (c) last.value = c; }, { immediate: true });
const asked = ref<string | null>(null);
function key(e: KeyboardEvent) {
  if (!isStopKey(e) || shell.palette) return;
  const inspected = shell.inspector?.kind === "agent" ? net.agents[shell.inspector.id]?.name ?? null : null;
  const name = stopTarget({ window: props.windowAgent, inspected, chat: chat.value, last: last.value });
  if (!name || !Object.values(net.agents).some((a) => a.name === name && !isGone(a))) return;
  e.preventDefault();
  asked.value = name;
}
async function stop() {
  const name = asked.value!;
  asked.value = null;
  try { await api(`v1/panel/agents/${encodeURIComponent(name)}/stop`, { method: "POST" }); toast(`Stopped ${name}`); }
  catch (e) { toast((e as Error).message); }
}
onMounted(() => addEventListener("keydown", key));
onBeforeUnmount(() => removeEventListener("keydown", key));
</script>

<template>
  <Confirm :open="!!asked" :title="`Stop ${asked}?`" :note="`This interrupts what ${asked} is doing now.`" action="Stop" danger @yes="stop" @close="asked = null" />
  <Toast v-if="windowAgent" />
</template>
