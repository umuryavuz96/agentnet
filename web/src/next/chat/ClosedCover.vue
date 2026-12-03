<script setup lang="ts">
// Covers a chat window whose agent has ended (agentnet-mac Sources/Chat/ChatScreen.swift ClosedAgentOverlay): the
// history stays dimmed behind. "Close window" (Esc) or "Keep reading".
import { onBeforeUnmount, onMounted, ref } from "vue";
import AnButton from "../ui/AnButton.vue";
import AgentChip from "./AgentChip.vue";

defineProps<{ agent: string }>();
const emit = defineEmits<{ close: []; keep: [] }>();
const box = ref<HTMLElement | null>(null);
const key = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); emit("close"); } };
onMounted(() => { addEventListener("keydown", key); box.value?.querySelector("button")?.focus(); });
onBeforeUnmount(() => removeEventListener("keydown", key));
</script>

<template>
  <div class="cover" role="dialog" aria-modal="true" :aria-label="`${agent}: this agent is closed`">
    <div ref="box" class="sheet an-glass">
      <span class="power" aria-hidden="true"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 3v8M6.3 7.2a8 8 0 1 0 11.4 0" /></svg></span>
      <h2>This agent is closed</h2>
      <p><AgentChip :name="agent" flat /> has ended. You can read its chat, but a message would reach no one.</p>
      <div class="acts">
        <AnButton kind="primary" @click="emit('close')">Close window</AnButton>
        <AnButton @click="emit('keep')">Keep reading</AnButton>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* a flat dim, not a blur: the history stays readable behind */
.cover{position:absolute;inset:0;z-index:30;display:grid;place-items:center;padding:20px;background:color-mix(in srgb,var(--an-bg) 60%,transparent)}
.sheet{--an-r:var(--an-radius-sheet);--an-inset:22px;display:flex;flex-direction:column;gap:10px;width:400px;max-width:100%;padding:22px;border-radius:var(--an-radius-sheet)}
.power{display:grid;place-items:center;width:30px;height:30px;border-radius:var(--an-r-in);background:var(--an-ink-8);color:var(--an-muted)}
/* 18 bold and 13.5 (ChatScreen.swift:324-327) */
h2{margin:6px 0 0;font:var(--an-font-cover-title)}
p{margin:0;font:var(--an-font-cover-text);color:var(--an-muted)}
.acts{display:flex;gap:10px;margin-top:6px}
.acts :deep(.an-btn){border-radius:var(--an-r-in)}
</style>
