<script setup lang="ts">
// The Connections page's sheet around ConnectFlow.vue: the header (the service's logo, the flow's title, the close button) and the frame.
// `connected` and the slot `done` pass through to the flow (NeedConnect.vue uses them). It stays open, hidden, while a sign-in in a box shows its own large sheet, so the flow keeps its state.
import { computed, ref } from "vue";
import "./kit.css";
import Icon from "../../ui/Icon.vue";
import Logo from "../chat/Logos/Logo.vue";
import ConnectFlow from "./ConnectFlow.vue";
import Sheet from "./Sheet.vue";
import { logoOf } from "./catalogStore";
import type { Intent } from "./connections";
import { conn } from "./connectionsStore";

const p = defineProps<{ open: boolean; intent?: Intent | null }>();
const emit = defineEmits<{ close: []; connected: [string] }>();
const title = ref(""), big = ref(false), keep = ref(false);
/** The service whose logo the header shows: the one that the intent names. Another site, or a typed one, shows a globe. */
const service = computed(() => {
  const i = p.intent, id = !i ? null : i.kind === "new" || i.kind === "another" || i.kind === "add-tools" ? i.service : i.kind === "browser" || i.kind === "resignin" ? (i.typed ? null : i.service)
    : i.kind === "tools" ? conn.list.find((c) => c.name === i.name)?.service : i.kind === "show" ? conn.signIns[i.browser]?.service : null;
  return id ? conn.services.find((s) => s.id === id) ?? null : null;
});
</script>

<template>
  <Sheet :open="open" :hidden="big" :keep="keep" fit :width="520" :height="560" :label="title" @close="emit('close')">
    <header class="head">
      <Logo v-if="service" :server="service.id" :size="22" v-bind="logoOf(service)" />
      <Icon v-else name="globe" :size="20" />
      <h2 class="an-k-title">{{ title }}</h2>
      <button type="button" class="x" aria-label="Close" @click="emit('close')"><Icon name="x" :size="16" /></button>
    </header>
    <ConnectFlow :active="open" :intent="intent ?? null" @close="emit('close')" @title="title = $event" @big="big = $event" @keep="keep = $event" @connected="emit('connected', $event)"><template #done><slot name="done" /></template></ConnectFlow>
  </Sheet>
</template>

<style scoped>
.head{--an-r:var(--an-radius-sheet);--an-inset:20px;display:flex;align-items:center;gap:10px;flex:none;min-height:32px}
.head :deep(.letter){border-radius:var(--an-r-in)}
.head h2{flex:1;min-width:0;overflow-wrap:anywhere}
.x{flex:none;display:grid;place-items:center;width:32px;height:32px;padding:0;border:0;border-radius:50%;background:var(--an-ink-8);cursor:pointer}
</style>
