<script setup lang="ts">
// The Work tab's own tiles of a project or an epic (works-projects mock, AGENT-1161). A project: Project (its name, goal, state and
// done tickets of all), Epics (each with its lead, its agents and a bar of done tickets), Folders (the paths whose works join it).
// An epic: Lead (the lead and the agents that answer for it, as the rows' agent chips; a click opens that agent's chat) and Tickets (each with its state,
// agent, tracker key and step bar). GoalView draws the Goal tile above an epic's and the Related tile below both.
import { computed, onMounted } from "vue";
import Tile from "../Tile.vue";
import Chip from "../../chat/Chip.vue";
import Icon from "../../../ui/Icon.vue";
import { epicAgents, goalKey, goals, ticketWorks, type GoalRow, type ListRow } from "../../../works/goals";
import { aboutText, epicsLine, loadProjects, projects, shortPath } from "../../../works/projects";
import AgentRef from "../../../next/pagekit/AgentRef.vue";
import { openWork } from "../../../works/panel";
import { works } from "../../../works/store";
import { stateTone, workKey } from "../../../works/view";
import type { GoalPanel } from "../../../works/goalPanel";
type GoalHead = GoalPanel["head"];

const props = defineProps<{ goal: number; level: "project" | "epic"; head: GoalHead; title: string; text: string }>();
const tone = stateTone;
const row = computed(() => goals.list.find((g) => g.id === props.goal) ?? null);
const listRow = (g: GoalRow): ListRow => ({ kind: "goal", g });
const pct = (s: { done: number; total: number } | null | undefined) => (s && s.total ? Math.round((s.done / s.total) * 100) : 0);
const deeper = (id: number) => openWork(goalKey(id), { deeper: true });

// a project
// live epics first, then newest activity first (as the list)
const epics = computed(() => goals.list.filter((g) => g.parent_id === props.goal).sort((a, b) => Number(a.status === "done" || a.status === "dropped") - Number(b.status === "done" || b.status === "dropped") || b.updated_at - a.updated_at || b.id - a.id));
const epicsDone = computed(() => epics.value.filter((e) => e.status === "done").length);
const folders = computed(() => projects.byId[props.goal]?.folders ?? []);
const about = computed(() => aboutText(props.title, props.text));
onMounted(() => { if (props.level === "project") void loadProjects(); });

// an epic
const lead = computed(() => row.value?.lead ?? props.head.agents.find((a) => a.lead)?.name ?? null);
const agents = computed(() => (row.value ? epicAgents(listRow(row.value), goals.list) : props.head.agents.map((a) => a.name)));
const tickets = computed(() => props.head.tickets);
const ticketsDone = computed(() => tickets.value.filter((t) => t.status === "done").length);
const keys = computed(() => ticketWorks(works.list, goals.list));
const keyOf = (id: number) => { const w = keys.value.get(id); return w ? workKey(w) : null; };
</script>

<template>
  <template v-if="level === 'project'">
    <Tile label="Project" id="project-about">
      <b class="gv-ti">{{ title }}</b>
      <p v-if="about" class="gv-tx">{{ about }}</p>
      <span class="sk-nm"><span class="sk-st" :data-tone="tone(head.status)"><i aria-hidden="true" />{{ head.status }}</span><span v-if="epics.length">{{ epicsLine(epicsDone, epics.length) }}</span></span>
    </Tile>
    <Tile label="Epics" :count="epics.length" id="project-epics">
      <p v-if="!epics.length" class="sk-nil">No epic yet. Make one with New epic.</p>
      <template v-else>
        <p class="sk-nm">{{ epicsLine(epicsDone, epics.length) }}</p>
        <ul class="sk-ls">
          <li v-for="e in epics" :key="e.id" class="sk-nr" :data-epic="e.id">
            <button type="button" class="gv-rl" @click="deeper(e.id)"><span class="mono">G{{ e.id }}</span><b>{{ e.title }}</b></button>
            <span class="sk-nm"><span class="sk-st" :data-tone="tone(e.status)"><i aria-hidden="true" />{{ e.status }}</span><span>{{ e.lead ? `lead ${e.lead}` : "no lead yet" }}</span><span>{{ epicAgents(listRow(e), goals.list).length }} agents</span></span>
            <div class="sk-pg"><span class="sk-bar" aria-hidden="true"><b :style="{ width: pct(e.leaves) + '%' }" /></span><span class="sk-n">{{ e.leaves.done }} / {{ e.leaves.total }}</span></div>
          </li>
        </ul>
      </template>
    </Tile>
    <Tile label="Folders" :count="folders.length" id="project-folders">
      <p v-if="!folders.length" class="sk-nil">No folders. A work joins this project only by Move to project.</p>
      <ul v-else class="sk-ls">
        <li v-for="f in folders" :key="f" class="sk-nr"><b class="mono pv-fo" :title="f"><Icon name="folder" :size="12" />{{ shortPath(f) }}</b><span class="sk-nm"><span>Work done in this folder goes to this project.</span></span></li>
      </ul>
    </Tile>
  </template>
  <template v-else>
    <Tile label="Lead" id="epic-lead">
      <span class="sk-nm"><span>{{ lead ? "answers for this epic" : "no lead yet" }}</span></span>
      <div v-if="agents.length" class="gv-chips" aria-label="Agents">
        <template v-for="a in agents" :key="a"><AgentRef :name="a" /><span v-if="a === lead" class="pv-un">lead</span></template>
      </div>
    </Tile>
    <Tile label="Tickets" :count="tickets.length" id="epic-tickets">
      <p v-if="!tickets.length" class="sk-nil">No ticket yet. The lead splits the epic into tickets.</p>
      <template v-else>
        <p class="sk-nm">{{ ticketsDone }} of {{ tickets.length }} done</p>
        <ul class="sk-ls">
          <li v-for="t in tickets" :key="t.id" class="sk-nr" :data-ticket="t.id">
            <button type="button" class="gv-rl" @click="deeper(t.id)"><span class="mono">G{{ t.id }}</span><b>{{ t.title }}</b></button>
            <span class="sk-nm"><span class="sk-st" :data-tone="tone(t.status)"><i aria-hidden="true" />{{ t.status }}</span><span>{{ t.agent ?? "no agent yet" }}</span><span v-if="t.queued" class="gv-q">queued: {{ t.queued }}</span><Chip v-if="keyOf(t.id)" tone="ref" :text="keyOf(t.id)!" /></span>
            <div v-if="t.steps" class="sk-pg"><span class="sk-bar" aria-hidden="true"><b :style="{ width: pct(t.steps) + '%' }" /></span><span class="sk-n">{{ t.steps.done }} / {{ t.steps.total }}</span></div>
          </li>
        </ul>
      </template>
    </Tile>
  </template>
</template>

<style scoped>
.mono{font-family:var(--mono)}
.pv-fo{display:inline-flex;align-items:center;gap:4px;font-size:13px;color:var(--ink);overflow-wrap:anywhere}
/* the Lead tile's agents: the rows' own agent chips (AgentRef: a click opens the chat), the lead's after it as on the epic row */
.pv-un{padding:0 6px;border-radius:4px;font-size:11.5px;line-height:18px;color:var(--muted);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--ink) 22%,transparent)}
</style>
