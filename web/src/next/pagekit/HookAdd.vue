<script setup lang="ts">
// Add a hook (HookAddSheet in HooksScreen.swift, old pages/HookAddSheet.vue): a template or a custom event, matcher and
// command. Preview runs the same install as a dry run; nothing is written before "Add". The starter set stays here.
import { computed, onMounted, ref, watch } from "vue";
import AnButton from "../ui/AnButton.vue";
import Seg from "../ui/Seg.vue";
import Pill from "../ui/Pill.vue";
import Loading from "../ui/Loading.vue";
import Pick from "./Pick.vue";
import { api } from "../../ui/api";
import { customBody, customErrors, EVENTS, MATCHER_EVENTS, RISK_COST, type CustomHook, type HooksData, type Template } from "./hooks";

const p = defineProps<{ starter?: boolean }>();
const emit = defineEmits<{ close: []; added: [data: HooksData, message: string] }>();
const mode = ref<"template" | "custom">("template"), templates = ref<Template[] | null>(null), picked = ref<string | null>(null);
const custom = ref<CustomHook>({ event: "PreToolUse", matcher: "", command: "", timeout: 10 });
const preview = ref(""), error = ref(""), busy = ref(false), starterIds = ref<string[] | null>(null);
const template = computed(() => templates.value?.find((t) => t.id === picked.value) ?? null);
const ordered = computed(() => [...(templates.value ?? [])].sort((a, b) => Number(b.own) - Number(a.own) || a.category.localeCompare(b.category)));
const starterLeft = computed(() => (templates.value ?? []).filter((t) => t.starter && t.state === "available").length);
const errors = ref<ReturnType<typeof customErrors>>({});
const canRun = computed(() => (mode.value === "template" ? !!template.value && template.value.state === "available" && !template.value.missing.length : !!custom.value.command.trim()));
watch([mode, picked, custom], () => { preview.value = ""; starterIds.value = null; error.value = ""; errors.value = {}; }, { deep: true });
onMounted(async () => {
  try { templates.value = (await api<{ templates: Template[] }>("v1/panel/hooks/templates")).templates; if (p.starter && starterLeft.value) await reviewStarter(); }
  catch (e) { error.value = (e as Error).message; templates.value = []; }
});
type Installed = HooksData & { fragment: unknown };
async function guard(f: () => Promise<void>) { if (busy.value) return; busy.value = true; error.value = ""; try { await f(); } catch (e) { error.value = (e as Error).message; } busy.value = false; }
function body() {
  if (mode.value === "template") return { templateId: picked.value! };
  errors.value = customErrors(custom.value);
  return Object.keys(errors.value).length ? null : customBody(custom.value);
}
const run = (dry: boolean) => guard(async () => {
  const b = body(); if (!b) return;
  const r = await api<Installed>("v1/panel/hooks/install", { body: { ...b, dryRun: dry } });
  if (dry) { preview.value = JSON.stringify(r.fragment, null, 2) ?? "No change."; return; }
  emit("added", r, `${mode.value === "template" ? template.value!.name : "Custom hook"} added`);
});
const reviewStarter = () => guard(async () => {
  const r = await api<{ added: string[]; fragment: unknown }>("v1/panel/hooks/install-set", { body: { dryRun: true } });
  starterIds.value = r.added; picked.value = null; preview.value = JSON.stringify(r.fragment, null, 2);
});
const addStarter = () => guard(async () => {
  const ids = starterIds.value!;
  emit("added", await api<HooksData>("v1/panel/hooks/install-set", { body: { ids } }), `Starter set added (${ids.length} hooks)`);
});
</script>

<template>
  <h2 class="an-k-title">Add Hook</h2>
  <Seg v-model="mode" :items="[['template', 'Template'], ['custom', 'Custom']]" fill label="Kind" />
  <div class="body">
    <template v-if="mode === 'template'">
      <Loading v-if="!templates" :rows="5" />
      <p v-else-if="!templates.length && !error" class="an-k-muted">No templates found.</p>
      <template v-else>
        <div v-if="starterLeft" class="an-k-row"><span class="an-k-muted an-k-grow">Starter set: {{ starterLeft }} recommended hooks, one backup.</span><AnButton small :disabled="busy" @click="reviewStarter">Review Starter Set</AnButton></div>
        <ul role="listbox" aria-label="Templates">
          <li v-for="t in ordered" :key="t.id">
            <button type="button" role="option" :aria-selected="picked === t.id" @click="picked = t.id">
              <span class="an-k-wrap"><b>{{ t.name }}</b><code>{{ t.event }}</code><Pill v-if="t.risk !== 'read-only'" tone="warn" :dot="false">{{ t.risk }}</Pill><Pill v-if="t.state !== 'available'" tone="ok" :dot="false">{{ t.state === "installed" ? "installed" : "switched off" }}</Pill></span>
              <span class="an-k-dim">{{ t.about }}</span>
              <span v-if="t.missing.length" class="an-k-dim an-k-bad">Needs {{ t.missing.join(", ") }}. Not found on this machine.</span>
            </button>
          </li>
        </ul>
        <template v-if="template"><p class="an-k-muted">{{ RISK_COST[template.risk] }}</p><pre>{{ template.command }}</pre><p class="an-k-dim">Time limit {{ template.timeout }} s · <a :href="template.source.url" target="_blank" rel="noopener noreferrer">{{ template.source.name }}</a></p></template>
      </template>
    </template>
    <form v-else @submit.prevent="run(!preview)">
      <label><span>Event</span><Pick :model-value="custom.event" :items="EVENTS.map((e) => ({ value: e, label: e }))" label="Event" @update:model-value="custom.event = $event ?? custom.event" /></label>
      <label v-if="MATCHER_EVENTS.includes(custom.event)"><span>Matcher</span><input v-model="custom.matcher" class="an-k-field" placeholder="e.g. Bash or Edit|Write (optional)" /></label>
      <p v-if="errors.matcher" class="an-k-dim an-k-bad" role="alert">{{ errors.matcher }}</p>
      <label><span>Command</span><textarea v-model="custom.command" class="an-k-field an-k-mono" rows="3" placeholder="/path/to/script.sh" spellcheck="false" /></label>
      <p v-if="errors.command" class="an-k-dim an-k-bad" role="alert">{{ errors.command }}</p>
      <label><span>Timeout (s)</span><input v-model.number="custom.timeout" class="an-k-field" type="number" min="1" max="600" /></label>
      <p v-if="errors.timeout" class="an-k-dim an-k-bad" role="alert">{{ errors.timeout }}</p>
    </form>
    <template v-if="preview">
      <p class="an-k-muted">{{ starterIds ? `settings.json change for ${starterIds.length} hooks` : "settings.json fragment" }}</p>
      <pre>{{ preview }}</pre>
    </template>
  </div>
  <p v-if="error" class="an-k-muted an-k-bad" role="alert">{{ error }}</p>
  <footer>
    <AnButton @click="emit('close')">Cancel</AnButton><span class="an-k-grow" />
    <template v-if="starterIds"><AnButton kind="primary" :disabled="busy || !starterIds.length" @click="addStarter">Add {{ starterIds.length }} Hooks</AnButton></template>
    <template v-else><AnButton :disabled="busy || !canRun" @click="run(true)">Preview</AnButton><AnButton kind="primary" :disabled="busy || !canRun" @click="run(false)">Add</AnButton></template>
  </footer>
</template>

<style scoped>
p{margin:0}
.body{display:flex;flex-direction:column;gap:10px;flex:1;min-height:0;overflow:auto}
.body>*{flex:none}
ul{margin:0;padding:0;list-style:none;max-height:240px;overflow:auto;border-radius:var(--an-radius-field);box-shadow:inset 0 0 0 .75px var(--an-ink-12)}
ul button{display:flex;flex-direction:column;gap:3px;width:100%;padding:8px 12px;border:0;background:none;color:inherit;font:var(--an-font-body);text-align:left;cursor:pointer}
ul button:hover{background:var(--an-ink-8)}
ul button[aria-selected="true"]{background:var(--an-ink-12)}
ul button:focus-visible{outline:2px solid var(--an-on);outline-offset:-2px}
code{padding:2px 6px;border-radius:5px;background:var(--an-ink-8);font:var(--an-font-chip)}
pre{margin:0;padding:10px 12px;border-radius:var(--an-radius-field);background:var(--an-ink-8);font:var(--an-font-chip);white-space:pre-wrap;overflow-wrap:anywhere;user-select:text}
a{color:inherit}
form{display:flex;flex-direction:column;gap:8px}
label{display:grid;grid-template-columns:90px minmax(0,1fr);gap:10px;align-items:center;font:var(--an-font-small);color:var(--an-muted)}
textarea.an-k-field{height:auto;padding:8px 10px;resize:vertical}
footer{display:flex;gap:8px;align-items:center}
</style>
