<script setup lang="ts">
// "New agent": pick an identity, give a name, say what it is for. Makes the files only (nothing starts); the caller then
// opens the agent's setup modal. A refused field shows the server's reason at that field.
import "./setup.css";
import { computed, ref, watch } from "vue";
import Sheet from "../pagekit/Sheet.vue";
import AnButton from "../ui/AnButton.vue";
import Select from "../../ui/Select.vue";
import { IDENTITY_WORD, nameProblem } from "../pagekit/standing";
import { makeAgent, refusalOf, standing } from "../pagekit/standingStore";

const p = defineProps<{ open: boolean; identities: readonly { name: string; description: string }[]; identity?: string }>();
const emit = defineEmits<{ close: []; made: [name: string] }>();
const identity = ref(""), name = ref(""), description = ref(""), busy = ref(false), errs = ref<Record<string, string>>({}), err = ref("");
watch(() => p.open, (o) => {
  if (!o) return;
  identity.value = p.identity ?? p.identities[0]?.name ?? ""; name.value = ""; description.value = ""; errs.value = {}; err.value = "";
}, { immediate: true });
const options = computed(() => p.identities.map((i) => ({ value: i.name, label: i.name, hint: i.description })));
/** the chosen identity's one line, shown under the closed choice */
const about = computed(() => p.identities.find((i) => i.name === identity.value)?.description ?? "");
const nameErr = computed(() => nameProblem(name.value.trim(), standing.rows.map((r) => r.name)));
const ready = computed(() => !!identity.value && !!name.value.trim() && !nameErr.value && !!description.value.trim() && !busy.value);
async function make() {
  if (!ready.value) return;
  busy.value = true; errs.value = {}; err.value = "";
  try {
    const n = name.value.trim();
    await makeAgent({ name: n, identity: identity.value, description: description.value.trim() });
    emit("made", n);
  } catch (e) {
    const r = refusalOf(e);
    if (r.stale) errs.value = { name: r.reason };
    else if (r.field && ["name", "identity", "description"].includes(r.field)) errs.value = { [r.field]: r.reason };
    else err.value = r.reason;
  } finally { busy.value = false; }
}
</script>

<template>
  <Sheet :open="open" :width="560" :height="480" label="New agent" @close="emit('close')">
    <header class="hd">
      <h2>New agent</h2>
      <p class="as-sub">A standing agent keeps its name and its setup. It starts from them each time, and you change them here.</p>
    </header>
    <form class="fm" @submit.prevent="make">
      <div class="as-field">
        <span class="as-lbl">Identity</span>
        <p class="as-sub">{{ IDENTITY_WORD }}</p>
        <Select v-model="identity" :options="options" label="Identity" id="na-identity" :invalid="!!errs.identity" />
        <p v-if="about" class="as-sub about" >{{ about }}</p>
        <p v-if="errs.identity" class="as-bad" role="alert">{{ errs.identity }}</p>
      </div>
      <label class="as-field">
        <span class="as-lbl">Name</span>
        <input v-model="name" class="as-in" :class="{ bad: nameErr || errs.name }" placeholder="shop-helper" autocomplete="off" spellcheck="false" maxlength="40" />
        <p v-if="nameErr || errs.name" class="as-bad" role="alert">{{ nameErr || errs.name }}</p>
      </label>
      <label class="as-field">
        <span class="as-lbl">What it is for</span>
        <textarea v-model="description" class="as-in" :class="{ bad: errs.description }" rows="3" placeholder="Answers questions about the shop" />
        <p v-if="errs.description" class="as-bad" role="alert">{{ errs.description }}</p>
      </label>
      <p v-if="err" class="as-bad" role="alert">{{ err }}</p>
    </form>
    <footer class="ft">
      <span class="as-sub grow">Nothing starts yet. Its setup opens next.</span>
      <AnButton @click="emit('close')">Cancel</AnButton>
      <AnButton kind="primary" :disabled="!ready" @click="make">{{ busy ? "Making…" : "Make the agent" }}</AnButton>
    </footer>
  </Sheet>
</template>

<style scoped>
.hd h2{margin:0 0 4px;font:var(--an-font-card-title-lg);color:var(--an-ink)}
.hd{flex:none}
.fm{display:flex;flex-direction:column;gap:14px;flex:1;min-height:0;overflow:auto}
.ft{display:flex;align-items:center;gap:8px;flex:none}
.grow{flex:1;min-width:0}
/* the chosen identity's line, whole: room for two lines always, so most choices move nothing; the window keeps its size */
.about{min-height:2lh;color:var(--an-ink)}
</style>
