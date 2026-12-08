<script setup lang="ts">
// "Create agent" on the map (AGENT-1021): a short form, then the server's normal spawn path (the router picks the model).
// The new card comes with no boss; the owner connects it by its docks.
import { computed, nextTick, onMounted, ref } from "vue";
import AnButton from "../next/ui/AnButton.vue";
import { api, toast } from "../ui/api";
import { vModal } from "../ui/modal";

const emit = defineEmits<{ close: []; created: [name: string] }>();
const who = ref(""), job = ref(""), goal = ref(""), busy = ref(false), err = ref("");
const el = ref<HTMLElement | null>(null);
const valid = computed(() => /^[a-z0-9][a-z0-9-]{1,39}$/.test(who.value.trim()));
const can = computed(() => valid.value && !!job.value.trim() && goal.value.trim().length >= 8 && !busy.value);
async function submit() {
  if (!can.value) return;
  busy.value = true; err.value = "";
  const w = who.value.trim();
  try {
    // "web-dev" is a role and the service numbers it; "web-dev-3" is a name
    const r = await api<{ name: string }>("v1/panel/map/spawn", { method: "POST", body: { [/-\d+$/.test(w) ? "name" : "role"]: w, job: job.value.trim(), goal: goal.value.trim() } });
    toast(`${r.name} is starting. Drag a dock on its card to connect it.`); emit("created", r.name); emit("close");
  } catch (e) { err.value = (e as Error).message; } finally { busy.value = false; }
}
onMounted(() => nextTick(() => el.value?.querySelector<HTMLInputElement>("input")?.focus()));
</script>

<template>
  <dialog v-modal class="mc-scrim" @click.self="emit('close')" @keydown.esc.stop.prevent="emit('close')">
    <form ref="el" class="mc" aria-label="Create agent" @submit.prevent="submit">
      <h2>Create agent</h2>
      <label><span>Role or name</span><input v-model="who" type="text" maxlength="40" placeholder="web-dev" autocomplete="off" spellcheck="false" :aria-invalid="!!who && !valid" /><small>Lowercase letters, digits and dashes.</small></label>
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
label span{color:var(--muted);font:600 12px/1.2 var(--body)}
small{color:var(--muted);font-size:11.5px}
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
