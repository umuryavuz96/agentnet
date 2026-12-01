<script setup lang="ts">
// A hook's sheet (HooksScreen.swift): each settings entry with its command and recent runs.
import { ref } from "vue";
import AnButton from "../ui/AnButton.vue";
import Pill from "../ui/Pill.vue";
import Confirm from "./Confirm.vue";
import { agoText } from "./format";
import { msText, sourceText, tilde, type HookGroup, type HookInfo } from "./hooks";

defineProps<{ hook: HookGroup; now: number; busy: boolean }>();
const emit = defineEmits<{ close: []; remove: [h: HookInfo] }>();
const ask = ref<{ h: HookInfo; anchor: HTMLElement } | null>(null);
function yes() { const a = ask.value; ask.value = null; if (a) emit("remove", a.h); }
</script>

<template>
  <header class="an-k-row">
    <h2 class="an-k-title">{{ hook.name }}</h2><span class="an-k-muted an-k-grow">{{ sourceText(hook) }}</span><AnButton autofocus @click="emit('close')">Done</AnButton>
  </header>
  <p v-if="hook.about" class="an-k-muted">{{ hook.about }}</p>
  <div class="entries" :class="{ one: hook.entries.length === 1 }">
    <section v-for="h in hook.entries" :key="h.id" class="entry an-glass">
      <div class="an-k-row">
        <code>{{ h.event }}<template v-if="h.matcher"> · {{ h.matcher }}</template></code>
        <Pill v-if="!h.enabled" tone="neutral" :dot="false">off</Pill>
        <span class="an-k-grow" />
        <AnButton v-if="!h.readOnly" small kind="danger" :disabled="busy" @click="ask = { h, anchor: $event.currentTarget as HTMLElement }">Delete…</AnButton>
      </div>
      <p class="cmd an-k-mono">{{ tilde(h.command) }}</p>
      <p class="an-k-dim">{{ [sourceText(h), h.timeout ? `timeout ${h.timeout} s` : "", h.avgMs != null ? `avg ${msText(h.avgMs)}` : "", h.readOnly ? "read only (plugin hook)" : ""].filter(Boolean).join(" · ") }}</p>
      <h3>Recent runs</h3>
      <p v-if="!h.recent.length" class="an-k-dim">{{ h.log ? "No recent runs" : "This hook keeps no log, so there are no run numbers." }}</p>
      <ol v-else class="runs">
        <li v-for="(r, i) in h.recent" :key="i"><span :class="r.ok ? 'ok' : 'an-k-bad'">{{ r.ok ? "ok" : "failed" }}</span><span class="an-num">{{ agoText(r.at, now) }}</span><span class="an-num an-k-dim">{{ msText(r.ms) }}</span><span class="text an-k-dim" :title="r.text">{{ tilde(r.text) }}</span></li>
      </ol>
    </section>
  </div>
  <p class="an-k-dim">A change applies to new sessions. Settings are backed up first.</p>
  <Confirm :open="!!ask" :anchor="ask?.anchor" title="Delete this hook?" :note="ask ? tilde(ask.h.command).slice(0, 160) : ''" action="Delete" danger @close="ask = null" @yes="yes" />
</template>

<style scoped>
p{margin:0}
.entries{display:flex;flex-direction:column;gap:10px;flex:1;min-height:0;overflow:auto}
.entry{display:flex;flex-direction:column;gap:6px;flex:none;max-height:360px;padding:14px;border-radius:var(--an-radius-card)}
.one .entry{flex:1;max-height:none;min-height:0}
.cmd{overflow-wrap:anywhere;max-height:5.6em;overflow:auto;flex:none;user-select:text}
code{padding:3px 8px;border-radius:6px;background:var(--an-ink-8);font:var(--an-font-chip)}
h3{margin:0;font:var(--an-font-meta);color:var(--an-muted)}
.runs{flex:1;min-height:0;overflow:auto;margin:0;padding:0;list-style:none}
.runs li{display:grid;grid-template-columns:48px 48px 64px minmax(0,1fr);gap:10px;align-items:center;min-height:26px;border-top:1px solid var(--an-ink-8);font:var(--an-font-small)}
.ok{color:var(--an-on)}
.text{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
</style>
