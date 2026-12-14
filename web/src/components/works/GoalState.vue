<script setup lang="ts">
// The owner's hand on a work's state (AGENT-992): Mark done and Drop for a live goal, Reopen for an ended one. It calls the goal
// paths (`agentnet goal done|drop|reopen`). A fixed-height row: it does not move the tabs when the state changes.
// Projects (AGENT-1161): the row names the level ("G120 project · doing"). A live project has New epic and Archive (as done or as
// dropped); a top goal has Move to project. An epic (AGENT-1161 part 2) has Assign a lead (a live lead, or a new one) or, once a
// lead holds it, Move to another lead; a refusal shows the server's words. They call the panel's project routes (works/projects.ts).
import { computed, ref, watch } from "vue";
import { api, toast } from "../../ui/api";
import Menu from "../../next/ui/Menu.vue";
import type { MenuItem } from "../../next/ui/menu";
import NewEpic from "./NewEpic.vue";
import { goalPanels, loadGoalPanel } from "../../works/goalPanel";
import { goals, levelOf, loadGoals } from "../../works/goals";
import { archiveProject, assignLead, liveLeads, loadProjects, moveLead, moveToProject, projects } from "../../works/projects";
import { net } from "../../net";

const props = defineProps<{ goal: number }>();
const status = computed(() => goalPanels.byId[props.goal]?.head.status ?? null);
const ended = computed(() => status.value === "done" || status.value === "dropped");
const busy = ref(false);
const byId = computed(() => new Map(goals.list.map((g) => [g.id, g])));
const row = computed(() => byId.value.get(props.goal) ?? null);
if (goals.enabled === null) void loadGoals(); // the level word waits for the goal list, so it never changes after it shows
const level = computed(() => (row.value ? levelOf(row.value, byId.value) : null));
const word = computed(() => (level.value === "project" || level.value === "epic" ? `G${props.goal} ${level.value} · ${status.value}` : `G${props.goal} ${status.value}`));
// a bind on a goal that is not shown drops its cached panel: read it again
watch(() => [props.goal, !!goalPanels.byId[props.goal]] as const, ([g, has]) => { if (!has) void loadGoalPanel(g); }, { immediate: true });
async function run(f: () => Promise<unknown>) {
  busy.value = true;
  try { await f(); await loadGoalPanel(props.goal); }
  catch (e) { toast((e as Error).message); }
  finally { busy.value = false; }
}
const set = (op: "done" | "drop" | "reopen") => run(async () => { await api(`v1/panel/works/G${props.goal}/state`, { method: "POST", body: { op } }); await loadGoals(); });

// New epic, Archive and Move to project: one menu or form open at a time, under its button
const menu = ref<"archive" | "move" | "epic" | "lead" | null>(null), at = ref<HTMLElement | null>(null);
const show = (m: "archive" | "move" | "epic" | "lead", e: MouseEvent) => { at.value = e.currentTarget as HTMLElement; menu.value = menu.value === m ? null : m; if (m === "move" && !projects.read) void loadProjects(); };
const archiveItems = computed<MenuItem[]>(() => [
  { label: "Archive as done", icon: "circle-check", run: () => void run(() => archiveProject(props.goal, "done")) },
  { label: "Archive as dropped", icon: "circle-x", danger: true, run: () => void run(() => archiveProject(props.goal, "drop")) },
]);
// the epic's lead: from the goal list (the server's holder), else the lead among its agents
const lead = computed(() => row.value?.lead ?? row.value?.agents?.find((a) => a.lead)?.name ?? null);
const leadItems = computed<MenuItem[]>(() => {
  const names = liveLeads(Object.values(net.agents), lead.value);
  const to = names.map((n) => ({ label: n, icon: "bot" as const, run: () => void run(() => (lead.value ? moveLead(props.goal, n) : assignLead(props.goal, n))) }));
  if (lead.value) return to.length ? to : [{ label: "No other live lead", disabled: true, run: () => {} }];
  return [{ label: "Start a new lead", icon: "plus" as const, run: () => void run(() => assignLead(props.goal, null)) }, ...to];
});
const moveItems = computed<MenuItem[]>(() => {
  const live = Object.values(projects.byId).filter((p) => p.status !== "done" && p.status !== "dropped" && p.id !== props.goal);
  if (!live.length) return [{ label: projects.read ? "No project yet: make one with New project" : "Reading the projects…", disabled: true, run: () => {} }];
  return live.map((p) => ({ label: `G${p.id} ${p.title}`, icon: "folder" as const, checked: row.value?.parent_id === p.id, run: () => void run(() => moveToProject(props.goal, p.id)) }));
});
</script>

<template>
  <div class="gs" :data-goal-state="status" :data-level="level ?? undefined">
    <template v-if="status && goals.enabled !== null">
      <span class="gs-w">{{ word }}</span>
      <button v-if="ended" type="button" class="sk-bn" :disabled="busy" @click="set('reopen')">Reopen</button>
      <template v-else-if="level === 'project'">
        <button type="button" class="sk-bn" :disabled="busy" aria-haspopup="dialog" :aria-expanded="menu === 'epic'" @click="show('epic', $event)">New epic</button>
        <button type="button" class="sk-bn" :disabled="busy" aria-haspopup="menu" :aria-expanded="menu === 'archive'" @click="show('archive', $event)">Archive</button>
      </template>
      <template v-else>
        <button v-if="level === 'epic'" type="button" class="sk-bn" :disabled="busy" aria-haspopup="menu" :aria-expanded="menu === 'lead'" @click="show('lead', $event)">{{ lead ? "Move to another lead" : "Assign a lead" }}</button>
        <button v-if="level === null" type="button" class="sk-bn" :disabled="busy" aria-haspopup="menu" :aria-expanded="menu === 'move'" @click="show('move', $event)">Move to project</button>
        <button type="button" class="sk-bn" :disabled="busy" @click="set('done')">Mark done</button>
        <button type="button" class="sk-bn" :disabled="busy" @click="set('drop')">Drop</button>
      </template>
    </template>
    <Menu :open="menu === 'archive'" :anchor="at" :items="archiveItems" :width="220" label="Archive the project" @close="menu = null" />
    <Menu :open="menu === 'move'" :anchor="at" :items="moveItems" :width="300" label="Move to project" @close="menu = null" />
    <Menu :open="menu === 'lead'" :anchor="at" :items="leadItems" :width="260" :label="lead ? 'Move to another lead' : 'Assign a lead'" @close="menu = null" />
    <NewEpic :open="menu === 'epic'" :anchor="at" :project="goal" @close="menu = null" />
  </div>
</template>

<style scoped>
.gs{display:flex;align-items:center;justify-content:flex-end;gap:8px;flex:none;height:44px;padding:0 12px}
.gs-w{margin-right:auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;color:var(--muted)}
</style>
