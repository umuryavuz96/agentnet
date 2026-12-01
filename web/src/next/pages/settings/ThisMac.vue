<script setup lang="ts">
// Settings, This Mac (agentnet-mac Sources/Shell/ThisMacSettings.swift:16-181, ServiceCard.swift), desktop app only.
// The service on the left, the app and the asks note on the right. While the app shows another server, the service
// controls give way to a note: that service belongs to that server's own Mac.
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import "../../pagekit/kit.css";
import FormSection from "../../pagekit/FormSection.vue";
import FormRow from "../../pagekit/FormRow.vue";
import Confirm from "../../pagekit/Confirm.vue";
import Pill from "../../ui/Pill.vue";
import AnButton from "../../ui/AnButton.vue";
import { bridge, type ServiceStatus } from "../../desktop";
import { serviceButtons, serviceTone, serviceWord, type Control } from "./service";
import { LOCAL, remoteServer, servers, takeState } from "../../shell/servers";

const app = bridge()!;
const status = ref<ServiceStatus | null>(null), acting = ref(false), failed = ref("");
const buttons = computed(() => serviceButtons(status.value, acting.value));
const s = computed(() => status.value);
const remote = computed(() => remoteServer(servers.state));
const appVersion = computed(() => (remote.value ? servers.state?.appVersion : s.value?.appVersion) || "–");
const toThisMac = () => void app.servers?.switch(LOCAL).then(takeState, () => {});

async function call(control: keyof typeof app.service) {
  if (remote.value) return; // the app answers these for this Mac's own pages only
  try { status.value = await app.service[control](); failed.value = ""; }
  catch (e) { failed.value = (e as Error).message || "The app did not answer."; }
}
async function act(control: Control) {
  acting.value = true;
  const done = call(control);
  setTimeout(() => { if (acting.value) void call("status"); }, 200); // shows Starting or Stopping at once
  try { await done; } finally { acting.value = false; }
}
let timer: ReturnType<typeof setInterval> | undefined;
onMounted(() => { void call("status"); timer = setInterval(() => { if (!document.hidden) void call("status"); }, 2000); });
onBeforeUnmount(() => clearInterval(timer));

// Stop and Restart ask first (ServiceCard.swift confirmationDialog)
const ASK = {
  stop: { title: "Stop agentnet?", note: "Agents lose their connection until you start it again.", action: "Stop" },
  restart: { title: "Restart agentnet?", note: "agentnet stops and starts again; agents reconnect by themselves.", action: "Restart" },
} as const;
const asking = ref<keyof typeof ASK | null>(null);
const anchor = ref<HTMLElement | null>(null);
function press(what: Control, e: MouseEvent) {
  if (what === "start") return void act(what);
  anchor.value = e.currentTarget as HTMLElement; asking.value = what;
}
function yes() { const what = asking.value; asking.value = null; if (what) void act(what); }
const LOOK = { start: { word: "Start", kind: "primary" }, stop: { word: "Stop", kind: "danger" }, restart: { word: "Restart", kind: "plain" } } as const;
</script>

<template>
  <div class="cols">
    <div class="form an-glass">
      <FormSection v-if="remote" title="Service" icon="cpu">
        <FormRow label="Shown server"><b>{{ remote.name }}</b></FormRow>
        <FormRow label="Address"><code>{{ remote.address }}</code></FormRow>
        <p class="text">The agentnet service of {{ remote.name }} belongs to that server's own Mac. Start and stop it there.</p>
        <div class="act"><span class="an-k-grow" /><AnButton small @click="toThisMac">Switch to This Mac</AnButton></div>
      </FormSection>
      <FormSection v-else title="Service" icon="cpu">
        <FormRow label="State"><span role="status"><Pill :tone="serviceTone(s)">{{ serviceWord(s) }}</Pill></span></FormRow>
        <FormRow label="Version"><span class="an-num">{{ s?.version ?? "–" }}</span></FormRow>
        <FormRow label="Process"><span class="an-num">{{ s?.pid ? `pid ${s.pid}` : "–" }}</span></FormRow>
        <FormRow label="Address"><code>{{ s?.address ?? "–" }}</code></FormRow>
        <FormRow label="Data folder"><code class="path">{{ s?.home ?? "–" }}</code></FormRow>
        <FormRow label="Log"><code class="path">{{ s?.logPath ?? "–" }}</code></FormRow>
        <div class="act">
          <AnButton v-for="b in buttons" :key="b.id" small :kind="LOOK[b.id].kind" :disabled="!b.on" @click="press(b.id, $event)">{{ LOOK[b.id].word }}</AnButton>
          <span class="an-k-grow" />
          <AnButton small icon="file-text" :disabled="!s" @click="call('openLog')">Open Logs</AnButton>
        </div>
        <p v-if="failed || s?.note" class="why" role="alert">{{ failed || s?.note }}</p>
        <template #note>{{ s?.state === "external"
          ? "This app did not start the server on this port. It uses it and never starts, stops or restarts it. Quitting leaves it running."
          : "The app runs agentnet as its own service. On quit it asks whether to keep it running." }}</template>
      </FormSection>
    </div>
    <div class="form an-glass">
      <FormSection title="App" icon="app-window">
        <FormRow label="Version"><b class="an-num">{{ appVersion }}</b></FormRow>
        <FormRow label="App updates"><span class="an-k-muted">Not in this build</span></FormRow>
        <template #note>Check for Updates in the app menu checks agentnet itself.</template>
      </FormSection>
      <FormSection title="Asks on this Mac" icon="circle-check">
        <p class="text">An ask that needs your answer shows as a badge on the Dock icon and as a notification with its answers. Whether notifications show is set in System Settings; the app does not change it.</p>
      </FormSection>
    </div>
    <Confirm :open="!!asking" :anchor="anchor" :title="ASK[asking ?? 'stop'].title" :note="ASK[asking ?? 'stop'].note" :action="ASK[asking ?? 'stop'].action" danger @yes="yes" @close="asking = null" />
  </div>
</template>

<style scoped>
/* the two forms of the agentnet scope (SettingsPage.vue): each scrolls inside itself, the head never moves */
.cols{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);grid-template-rows:minmax(0,1fr);gap:var(--an-space-gap);flex:1;min-width:0;min-height:0}
.form{display:flex;flex-direction:column;gap:16px;min-height:0;padding:16px;overflow:auto;overscroll-behavior:contain;border-radius:var(--an-radius-card)}
.act{display:flex;flex-wrap:wrap;align-items:center;gap:8px;min-height:44px;border-top:1px solid var(--an-ink-8)}
.why{margin:0;padding:6px 0;font:var(--an-font-note);color:var(--an-bad);overflow-wrap:anywhere;user-select:text}
.text{margin:0;padding:10px 0;font:var(--an-font-small);color:var(--an-muted)}
code{font:var(--an-font-chip);overflow-wrap:anywhere}
.path{user-select:all}
</style>
