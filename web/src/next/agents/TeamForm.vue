<script setup lang="ts">
// The New team sheet (TeamInspector.swift:200-220): name, goal, project folder, members and the lead. Same checks and
// route as the old dialog (components/AgentnetTeamForm.vue).
import { computed, ref, watch } from "vue";
import { net, loadTeams } from "../../net";
import { api } from "../../ui/api";
import Sheet from "../pagekit/Sheet.vue";
import AnButton from "../ui/AnButton.vue";
import { isGone, ROOT } from "./agent";

const p = defineProps<{ open: boolean }>();
const emit = defineEmits<{ close: []; created: [string] }>();
const name = ref(""), goal = ref(""), project = ref(""), members = ref<string[]>([]), lead = ref(""), busy = ref(false), err = ref("");
watch(() => p.open, (o) => { if (o) { name.value = goal.value = project.value = lead.value = err.value = ""; members.value = []; } });
const agents = computed(() => Object.values(net.agents).filter((a) => !isGone(a) && a.name !== ROOT).map((a) => a.name).sort());
const can = computed(() => name.value.trim().length > 1 && goal.value.trim().length >= 8);
function toggle(n: string) {
  const i = members.value.indexOf(n);
  if (i < 0) members.value.push(n); else members.value.splice(i, 1);
  if (!members.value.includes(lead.value)) lead.value = "";
}
async function create() {
  if (!can.value || busy.value) return;
  busy.value = true; err.value = "";
  try {
    const r = await api<{ team: { id: string } }>("v1/panel/teams", { method: "POST", body: { name: name.value.trim(), goal: goal.value.trim(), lead: lead.value || undefined, members: members.value, project: project.value.trim() || undefined } });
    await loadTeams(); emit("created", r.team.id); emit("close");
  } catch (e) { err.value = (e as Error).message; }
  finally { busy.value = false; }
}
</script>

<template>
  <Sheet :open="open" :width="460" :height="520" label="New team" @close="emit('close')">
    <form class="form" @submit.prevent="create">
      <h2>New team</h2>
      <div class="fields">
        <label>Name<input v-model="name" autofocus placeholder="e.g. mac-app" maxlength="40" spellcheck="false" autocomplete="off" /></label>
        <label>Goal<input v-model="goal" placeholder="One line the team works toward" maxlength="200" autocomplete="off" /></label>
        <label>Project folder<input v-model="project" placeholder="Optional" spellcheck="false" autocomplete="off" /></label>
        <fieldset>
          <legend>Members</legend>
          <p v-if="!agents.length" class="muted">No live agents to add.</p>
          <div v-else class="chips"><button v-for="n in agents" :key="n" type="button" :aria-pressed="members.includes(n)" @click="toggle(n)">{{ n }}</button></div>
        </fieldset>
        <fieldset v-if="members.length">
          <legend>Lead</legend>
          <div class="chips" role="radiogroup" aria-label="Lead">
            <button type="button" role="radio" :aria-checked="!lead" @click="lead = ''">No lead</button>
            <button v-for="n in members" :key="n" type="button" role="radio" :aria-checked="lead === n" @click="lead = n">{{ n }}</button>
          </div>
        </fieldset>
      </div>
      <p v-if="err" class="err" role="alert">{{ err }}</p>
      <footer>
        <span class="muted">{{ can ? "" : "A name and a goal of at least 8 characters." }}</span>
        <AnButton @click="emit('close')">Cancel</AnButton>
        <AnButton type="submit" kind="primary" :disabled="!can || busy">{{ busy ? "Creating" : "Create" }}</AnButton>
      </footer>
    </form>
  </Sheet>
</template>

<style scoped>
.form{display:flex;flex-direction:column;gap:12px;flex:1;min-height:0}
h2{margin:0;font:var(--an-font-reading-title)}
.fields{display:flex;flex-direction:column;gap:12px;flex:1;min-height:0;overflow-y:auto;padding:2px}
label,legend{display:flex;flex-direction:column;gap:5px;font:var(--an-font-nav-head);color:var(--an-muted)}
input{height:36px;padding:0 11px;border:0;border-radius:var(--an-radius-field);background:var(--an-ink-7);color:var(--an-ink);font:var(--an-font-cell)}
fieldset{margin:0;padding:0;border:0;min-width:0}
legend{padding:0;margin-bottom:6px}
.chips{display:flex;flex-wrap:wrap;gap:6px}
.chips button{height:32px;padding:0 12px;border:0;border-radius:999px;background:var(--an-ink-7);font:var(--an-font-button-sm);cursor:pointer}
.chips button[aria-pressed="true"],.chips button[aria-checked="true"]{background:var(--an-ink);color:var(--an-bg)}
.muted{margin:0;font:var(--an-font-note);color:var(--an-muted)}
.err{margin:0;font:var(--an-font-small);color:var(--an-bad)}
footer{display:flex;align-items:center;gap:8px}
footer .muted{flex:1;min-width:0}
</style>
