<script setup lang="ts">
// "Create agent" on the map (AGENT-1021): a short form, then the server's normal spawn path (the router picks the model).
// The new card comes with no boss; the owner connects it by its docks. The provider and its model come from the runtime registry
// (GET /v1/panel/runtimes); a kind the server cannot start yet is listed disabled with its reason (AGENT-1218).
import { computed, nextTick, onMounted, ref, watch } from "vue";
import AnButton from "../next/ui/AnButton.vue";
import PickField, { type PickOption } from "./PickField.vue";
import ModelEffortPicker from "../next/agents/ModelEffortPicker.vue";
import { defaultModel, firstSpawnable, loadRuntimes, modesOf, spawnFields, type RuntimeView } from "../next/agents/runtimes";
import { api, toast } from "../ui/api";
import { vModal } from "../ui/modal";

const emit = defineEmits<{ close: []; created: [name: string] }>();
const who = ref(""), job = ref(""), goal = ref(""), busy = ref(false), err = ref("");
const runtimes = ref<RuntimeView[]>([]), provider = ref(""), model = ref(""), effort = ref(""), mode = ref("");
const providerOpts = computed<PickOption[]>(() => runtimes.value.map((r) => ({ value: r.kind, label: r.label, mark: r.mark, disabled: !r.spawn.ok, hint: r.spawn.reason ?? undefined })));
const modes = computed(() => modesOf(runtimes.value, provider.value));
const modeOpts = computed<PickOption[]>(() => modes.value.map((m) => ({ value: m.value, label: m.label, hint: m.hint })));
const danger = computed(() => modes.value.find((m) => m.value === mode.value && m.danger) ?? null);
watch(provider, (k) => { model.value = defaultModel(runtimes.value, k); effort.value = ""; mode.value = modesOf(runtimes.value, k)[0]?.value ?? ""; });
const el = ref<HTMLElement | null>(null);
const valid = computed(() => /^[a-z0-9][a-z0-9-]{1,39}$/.test(who.value.trim()));
const can = computed(() => valid.value && !!job.value.trim() && goal.value.trim().length >= 8 && !busy.value);
async function submit() {
  if (!can.value) return;
  busy.value = true; err.value = "";
  const w = who.value.trim();
  try {
    // "web-dev" is a role and the service numbers it; "web-dev-3" is a name
    const r = await api<{ name: string }>("v1/panel/map/spawn", { method: "POST", body: { [/-\d+$/.test(w) ? "name" : "role"]: w, job: job.value.trim(), goal: goal.value.trim(), ...spawnFields(runtimes.value, provider.value, model.value, effort.value, mode.value) } });
    toast(`${r.name} is starting. Drag a dock on its card to connect it.`); emit("created", r.name); emit("close");
  } catch (e) { err.value = (e as Error).message; } finally { busy.value = false; }
}
onMounted(() => {
  void nextTick(() => el.value?.querySelector<HTMLInputElement>("input")?.focus());
  loadRuntimes().then((l) => { runtimes.value = l; provider.value = firstSpawnable(l)?.kind ?? ""; }).catch(() => { /* no registry: the dialog spawns as before */ });
});
</script>

<template>
  <dialog v-modal class="mc-scrim" @click.self="emit('close')" @keydown.esc.stop.prevent="emit('close')">
    <form ref="el" class="mc" aria-label="Create agent" @submit.prevent="submit">
      <h2>Create agent</h2>
      <label><span>Role or name</span><input v-model="who" type="text" maxlength="40" placeholder="web-dev" autocomplete="off" spellcheck="false" :aria-invalid="!!who && !valid" /><small>Lowercase letters, digits and dashes.</small></label>
      <div v-if="runtimes.length" class="mc-pm">
        <div class="mc-f"><span>Provider</span><PickField v-model="provider" :options="providerOpts" label="Provider" /></div>
        <ModelEffortPicker v-model:model="model" v-model:effort="effort" :runtimes="runtimes" :kind="provider" />
        <div v-if="modes.length" class="mc-f"><span>Start mode</span><PickField v-model="mode" :options="modeOpts" label="Start mode" /><small v-if="danger" class="mc-bad" role="note">{{ danger.hint }}</small></div>
      </div>
      <label><span>Job</span><input v-model="job" type="text" maxlength="500" placeholder="What it works on" autocomplete="off" /></label>
      <label><span>Goal</span><textarea v-model="goal" rows="2" maxlength="500" placeholder="What does done look like?" /><small>At least 8 characters.</small></label>
      <p v-if="err" class="mc-err" role="alert">{{ err }}</p>
      <footer><AnButton @click="emit('close')">Cancel</AnButton><AnButton type="submit" kind="primary" :disabled="!can">{{ busy ? "Starting…" : "Create agent" }}</AnButton></footer>
    </form>
  </dialog>
</template>

<style scoped>
.mc-scrim{position:fixed;inset:0;z-index:70;display:grid;place-items:center;padding:16px;border:0;width:100%;height:100%;max-width:none;max-height:none;background:rgba(0,0,0,.5);animation:mcin .2s var(--ease)}
.mc{width:min(440px,100%);max-height:88dvh;overflow-y:auto;display:grid;gap:14px;padding:16px;border:1px solid var(--line);border-radius:24px;background:var(--panel);box-shadow:0 24px 64px rgba(0,0,0,.5);animation:mcup .28s cubic-bezier(.2,.8,.2,1)}
h2{margin:0;font:700 18px/1.2 var(--body);color:var(--ink)}
label{display:grid;gap:6px}
.mc-pm{display:grid;gap:10px}
.mc-f{display:grid;gap:6px;min-width:0}
.mc-f > span{color:var(--muted);font:600 12px/1.2 var(--body)}
label span{color:var(--muted);font:600 12px/1.2 var(--body)}
small{color:var(--muted);font-size:11.5px}
.mc-bad{color:var(--bad)}
/* concentric: panel 24, border 1, padding 16: past 2x no rule, so half the outer radius (12) */
input,textarea{min-width:0;padding:10px 12px;border:1px solid var(--line);border-radius:12px;background:var(--track);color:var(--ink);font:inherit;font-size:14px;line-height:1.4;resize:none}
input:focus-visible,textarea:focus-visible{outline:2px solid var(--on);outline-offset:1px}
.mc-err{margin:0;color:var(--bad);font-size:12.5px;white-space:pre-wrap;overflow-wrap:anywhere}
footer{display:flex;justify-content:flex-end;gap:8px}
/* no full pill inside the rounded panel: same 12 as the fields */
footer :deep(button){border-radius:12px}
@keyframes mcin{from{opacity:0}}
@keyframes mcup{from{opacity:0;transform:translateY(12px) scale(.98)}}
@media (prefers-reduced-motion:reduce){.mc-scrim,.mc{animation:none}}
</style>
