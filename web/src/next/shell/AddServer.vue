<script setup lang="ts">
// Add a server (desktop app only): the address, then the pairing code to approve on that server (agentnet-mac
// Sources/Shell/Model.swift runPairing; canvas "Pair"). The app does the pairing and keeps the token; this sheet shows
// its state.
// Approved: the app saves the server and loads it, and the sheet goes. One size for every step, so nothing jumps.
import { computed, nextTick, ref, watch } from "vue";
import "../pagekit/kit.css";
import Sheet from "../pagekit/Sheet.vue";
import AnButton from "../ui/AnButton.vue";
import Loading from "../ui/Loading.vue";
import { bridge } from "../desktop";
import { servers, takeState } from "./servers";

const app = bridge()?.servers;
const address = ref(""), failed = ref(""), sending = ref(false), copied = ref(false);
const field = ref<HTMLInputElement | null>(null);
const pairing = computed(() => servers.state?.pairing ?? null);
const code = computed(() => (pairing.value?.phase === "code" ? pairing.value : null));
const busy = computed(() => sending.value || pairing.value?.phase === "starting");
const error = computed(() => failed.value || (pairing.value?.phase === "failed" ? pairing.value.message : ""));

watch(() => servers.adding, async (open) => {
  if (!open) return;
  address.value = ""; failed.value = "";
  await nextTick(); field.value?.focus();
});
async function add() {
  if (!app || busy.value) return;
  sending.value = true; failed.value = "";
  try { takeState(await app.add(address.value)); }
  catch (e) { failed.value = (e as Error).message || "The app did not answer."; }
  finally { sending.value = false; }
}
watch(() => code.value?.code, () => { copied.value = false; });
/** The server's pairing sheet, where the code is approved: in the browser (the app sends other origins there). */
function openThere() {
  const at = code.value?.address;
  if (at) window.open(`${at.startsWith("https://") ? at : `http://${at}`}/#/pair?code=${encodeURIComponent(code.value?.code ?? "")}`, "_blank", "noopener");
}
const copy = () => navigator.clipboard.writeText(code.value?.code ?? "").then(() => { copied.value = true; }, () => {});
/** Closing ends a waiting request: nobody is watching its code. */
function close() {
  servers.adding = false;
  void app?.cancel().then(takeState, () => {});
}
</script>

<template>
  <Sheet v-if="app" :open="servers.adding" :width="440" :height="340" :label="code ? 'Approve this Mac' : 'Add server'" @close="close">
    <div v-if="code" class="body wait">
      <h2>Approve this Mac</h2>
      <p class="muted">Open agentnet at <span class="at">{{ code.address }}</span> and approve this code.</p>
      <div class="pc" role="img" :aria-label="`Pairing code ${code.code}`">
        <span v-for="(ch, i) in code.code" :key="i" :class="ch === '-' ? 'gap' : 'box'">{{ ch === "-" ? "" : ch }}</span>
      </div>
      <span class="sx-st warn" role="status">Waiting for approval</span>
      <div class="two">
        <AnButton kind="primary" @click="openThere">Open agentnet</AnButton>
        <AnButton class="cp" @click="copy">{{ copied ? "Copied" : "Copy code" }}</AnButton>
      </div>
      <button type="button" class="plink" @click="close">Cancel</button>
    </div>
    <h2 v-if="!code" class="an-k-title">Add server</h2>
    <form v-if="!code" id="add-server" class="body" @submit.prevent="add">
      <label for="server-address">Address</label>
      <input id="server-address" ref="field" v-model="address" type="text" inputmode="url" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="host name or URL" :disabled="busy" :aria-invalid="!!error || undefined" aria-describedby="server-hint" />
      <p id="server-hint" class="muted">A host name gets the default port. A URL keeps its own port.</p>
      <p v-if="busy" class="muted busy" role="status"><Loading inline />Asking for a code…</p>
      <p v-else-if="error" class="why" role="alert">{{ error }}</p>
    </form>
    <div v-if="!code" class="act">
      <AnButton @click="close">Cancel</AnButton>
      <AnButton kind="primary" type="submit" form="add-server" :disabled="busy || !address.trim()">{{ error ? "Try again" : "Add" }}</AnButton>
    </div>
  </Sheet>
</template>

<style scoped>
.body{display:flex;flex-direction:column;gap:8px;flex:1;min-height:0;margin:0;overflow:auto}
label{font:var(--an-font-card-title)}
input{box-sizing:border-box;width:100%;height:40px;padding:0 12px;border:0;border-radius:var(--an-radius-field);background:var(--an-ink-7);color:var(--an-ink);font:var(--an-font-body);outline:0}
input:focus-visible{box-shadow:inset 0 0 0 2px var(--an-sel)}
p{margin:0;font:var(--an-font-small);overflow-wrap:anywhere}
.muted{color:var(--an-muted)}
.why{color:var(--an-bad);user-select:text}
.busy{display:flex;align-items:center;gap:8px}
.wait{align-items:center;justify-content:center;gap:16px;text-align:center}
.wait h2{margin:0;font:var(--an-font-pair-title)}
.at{font-family:var(--an-mono);color:var(--an-ink)}
.pc{display:flex;align-items:center;justify-content:center;gap:6px;width:100%;user-select:all}
.box{display:grid;place-items:center;flex:0 1 40px;min-width:0;height:52px;border-radius:var(--an-radius-tool);background:var(--an-ink-8);box-shadow:inset 0 0 0 1px var(--an-ink-12);font:var(--an-font-pair-code)}
.gap{flex:none;width:10px;height:2px;border-radius:2px;background:color-mix(in srgb,var(--an-ink) 30%,transparent)}
.two{display:flex;gap:8px}
.cp{min-width:104px}
.plink{min-height:24px;padding:0 8px;border:0;background:none;color:var(--an-muted);font:var(--an-font-sx-kb);cursor:pointer}
.plink:hover{color:var(--an-ink)}
.plink:focus-visible{outline:2px solid var(--an-sel);outline-offset:2px}
.act{display:flex;justify-content:flex-end;gap:8px}
</style>
