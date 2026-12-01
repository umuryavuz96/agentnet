<script setup lang="ts">
// The connection states over the page area (agentnet-mac Sources/Shell/Views.swift:488-571 Busy, Message): a centred
// column, gap 14, symbol 34, text up to 520, then the buttons. Fades in and out; the page under it stays as it was.
import { Power } from "lucide-vue-next";
import Icon from "../../ui/Icon.vue";
import AnButton from "../ui/AnButton.vue";
import Loading from "../ui/Loading.vue";
import type { ConnectionState } from "./connection";

defineProps<{ state: ConnectionState | null; host: string }>();
defineEmits<{ retry: []; settings: [] }>();
const origin = location.host;
const TEXT = {
  unreachable: { title: "agentnet is not answering", text: `Nothing answers at ${origin}. Start agentnet on that machine; this page comes back by itself.` },
  stopped: { title: "agentnet is stopped", text: `The address ${origin} answers, but agentnet behind it does not run. Start it, then Retry.` },
  failed: { title: "Could not open agentnet", text: `Something answers at ${origin}, but it gives no live data. Check that agentnet runs there and is up to date, then Retry.` },
} as const;
</script>

<template>
  <Transition name="an-conn">
    <div v-if="state" class="conn" :data-state="state" role="status">
      <template v-if="state === 'connecting'">
        <Loading inline /><p class="busy">Connecting to {{ host }}…</p>
      </template>
      <template v-else>
        <Power v-if="state === 'stopped'" class="sym" :size="34" :stroke-width="1.8" aria-hidden="true" />
        <Icon v-else class="sym" :name="state === 'unreachable' ? 'wifi-off' : 'triangle-alert'" :size="34" />
        <h2>{{ TEXT[state].title }}</h2>
        <p>{{ TEXT[state].text }}</p>
        <div class="actions">
          <AnButton kind="primary" @click="$emit('retry')">Retry</AnButton>
          <AnButton @click="$emit('settings')">Open Settings</AnButton>
        </div>
      </template>
    </div>
  </Transition>
</template>

<style scoped>
/* a gap wider than the page box on three sides, so no card shadow shows around the cover */
.conn{position:absolute;top:0;bottom:calc(-1 * var(--an-space-page-bottom));right:calc(-1 * var(--an-space-gap));left:calc(var(--lead) - var(--an-space-gap));z-index:15;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;padding:32px;text-align:center;background:var(--an-bg)}
.sym{color:var(--an-muted)}
h2{margin:0;font:600 17px/1.3 var(--an-sans)} /* .title2, Views.swift:565 */
p{margin:0;max-width:520px;font:var(--an-font-small);color:var(--an-muted);user-select:text;overflow-wrap:anywhere}
.actions{display:flex;gap:10px;margin-top:6px}
.actions :deep(.an-btn){min-width:96px;height:40px} /* large controls, Views.swift:567 */
.an-conn-enter-active,.an-conn-leave-active{transition:opacity var(--an-dur-page) var(--an-ease-page)}
.an-conn-enter-from,.an-conn-leave-to{opacity:0}
</style>
