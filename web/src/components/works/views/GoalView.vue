<script setup lang="ts">
// One owner goal G<n>, read-only: one tab of its panel (works/goalPanel.ts). Work: what the owner said (with pictures), the agents
// on it, its parent and related goals, the features, designs and decisions filed on it. Status: the jobs with their step bars and
// the work's tickets. Every other tab is a list from the work index (IndexRows.vue). The goal is read when shown, again when the
// list says it changed, and again when a bind fills its Work tab.
import { computed, ref, watch } from "vue";
import Tile from "../Tile.vue";
import Chip from "../../chat/Chip.vue";
import FocusView from "../../chat/FocusView.vue";
import { usePicFocus } from "../../chat/picFocus";
import IndexRows from "./IndexRows.vue";
import ProjectView from "./ProjectView.vue";
import { goalKey, goals, levelOf, loadGoal, loadGoals } from "../../../works/goals";
import { goalPanels, goalRevOf } from "../../../works/goalPanel";
import { openWork } from "../../../works/panel";
import { lastWord, stateTone } from "../../../works/view";
import JobGradeLine from "../../JobGradeLine.vue";
import { jobGradeOf, loadJobGrades } from "../../../jobGradesLoad";

const props = defineProps<{ goal: number; tab: string; label: string }>();
const d = computed(() => goals.detail[props.goal] ?? null);
const p = computed(() => goalPanels.byId[props.goal] ?? null);
const failed = ref(false);
const pf = usePicFocus(); // a picture opens large in place, as in the chat
const updated = computed(() => goals.list.find((g) => g.id === props.goal)?.updated_at ?? 0);
async function read() { failed.value = false; if (!(await loadGoal(props.goal))) failed.value = !d.value; }
watch(() => [props.goal, updated.value, goalRevOf(props.goal, "work")] as const, () => void read(), { immediate: true });

const ROLE: Record<string, string> = { ask: "Ask", detail: "Detail", approval: "Approval", correction: "Correction" };
const pics = (fs: { kind: string; url?: string; name?: string; path?: string }[]) => fs.filter((f) => f.url && f.kind !== "file");
const files = (fs: { kind: string; url?: string; name?: string; path?: string }[]) => fs.filter((f) => !(f.url && f.kind !== "file"));
const short = (c: string) => c.slice(0, 8);
const pct = (s: { done: number; total: number } | null) => (s && s.total ? Math.round((s.done / s.total) * 100) : 0);
const tone = stateTone;
// the grade line of a job reads the score rows (grade, auto grade, estimate, actual), not only the grade the goal panel carries
watch(() => (p.value?.jobs ?? []).map((j) => `${j.agent}:${j.job}:${j.grade ?? ""}:${j.closedAt ?? ""}`).join(","), () => { for (const a of new Set((p.value?.jobs ?? []).map((j) => j.agent))) void loadJobGrades(a); }, { immediate: true });
// a project or an epic (works-projects, AGENT-1161): its own tiles (ProjectView), and the owner, decision, feature and design tiles
// only when they hold something, as the mock shows them
// the level comes from the goal list: the tiles wait for its first read, so a project or an epic never draws as a plain goal first
if (goals.enabled === null) void loadGoals();
const level = computed(() => { const by = new Map(goals.list.map((g) => [g.id, g])), g = by.get(props.goal); return g ? levelOf(g, by) : null; });
const lean = computed(() => level.value === "project" || level.value === "epic");
const tdone = computed(() => (p.value?.head.tickets ?? []).filter((x) => x.status === "done").length);
</script>

<template>
  <IndexRows v-if="tab !== 'work' && tab !== 'status'" :goal="goal" :tab="tab" :label="label" />
  <div v-else class="sk-grid gv" :data-tab="tab">
    <Tile v-if="failed" label="Could not read this goal" tone="red" role="alert">
      <p class="sk-big">The read failed. The list still works.</p>
      <div class="sk-acts"><button type="button" class="sk-bn go" @click="read">Try again<kbd>↩</kbd></button></div>
    </Tile>
    <template v-else-if="!d || !p || goals.enabled === null">
      <section class="sk-t" aria-busy="true" aria-label="Loading"><i class="sk-skl" /><i class="sk-skl" /><i class="sk-skl" /></section>
    </template>
    <template v-else-if="tab === 'status'">
      <Tile label="Jobs" :count="p.jobs.length" id="goal-jobs">
        <p v-if="!p.jobs.length" class="sk-nil">No job worked on this goal yet.</p>
        <ul v-else class="sk-ls">
          <li v-for="j in p.jobs" :key="`${j.agent}-${j.job}`" class="sk-nr" :data-job="`${j.agent}#${j.job}`">
            <b>{{ j.agent }} · job {{ j.job }}</b>
            <span class="sk-nm"><span class="sk-st" :data-tone="tone(j.state)"><i aria-hidden="true" />{{ j.state }}</span><span>{{ lastWord(j.closedAt ?? j.openedAt) }}</span><span v-if="j.branch" class="mono">{{ j.branch }}</span></span>
            <p v-if="j.closedAt != null" class="gv-gl"><JobGradeLine :row="jobGradeOf(j.agent, j.job)" :event-grade="j.grade" /></p>
            <div class="sk-pg"><span class="sk-bar" aria-hidden="true"><b :style="{ width: pct(j.steps) + '%' }" /></span><span class="sk-n">{{ j.steps.done }} / {{ j.steps.total }}</span></div>
            <p v-if="j.now" class="gv-now">Now: {{ j.now }}</p>
            <div v-if="j.commits.length" class="gv-chips"><Chip v-for="c in j.commits" :key="c" tone="ref" icon="git-commit-horizontal" :text="short(c)" /></div>
          </li>
        </ul>
      </Tile>
      <Tile v-if="p.head.tickets.length" label="Tickets" :count="p.head.tickets.length" id="goal-tickets">
        <p class="sk-nm">{{ tdone }} of {{ p.head.tickets.length }} done</p>
        <ul class="sk-ls">
          <li v-for="t in p.head.tickets" :key="t.id" class="sk-nr" :data-ticket="t.id">
            <button type="button" class="gv-rl" @click="openWork(goalKey(t.id), { deeper: true })"><span class="mono">G{{ t.id }}</span><b>{{ t.title }}</b></button>
            <span class="sk-nm"><span class="sk-st" :data-tone="tone(t.status)"><i aria-hidden="true" />{{ t.status }}</span><span v-if="t.agent">{{ t.agent }}</span><span v-if="t.branch" class="mono">{{ t.branch }}</span><span v-if="t.queued" class="gv-q">queued: {{ t.queued }}</span></span>
            <div v-if="t.steps" class="sk-pg"><span class="sk-bar" aria-hidden="true"><b :style="{ width: pct(t.steps) + '%' }" /></span><span class="sk-n">{{ t.steps.done }} / {{ t.steps.total }}</span></div>
          </li>
        </ul>
      </Tile>
    </template>
    <template v-else>
      <ProjectView v-if="level === 'project'" :goal="goal" level="project" :head="p.head" :title="d.goal.title" :text="d.goal.description || d.goal.text" />
      <Tile v-else label="Goal" id="goal-about">
        <b class="gv-ti">{{ d.goal.title }}</b>
        <p v-if="d.goal.description" class="gv-tx">{{ d.goal.description }}</p>
        <p v-else class="sk-nil">No description yet.</p>
        <span class="sk-nm"><span class="sk-st" :data-tone="tone(p.head.status)"><i aria-hidden="true" />{{ p.head.status }}</span><span>{{ lastWord(p.head.updated_at) }}</span><span v-if="p.head.tracked != null">work W{{ p.head.tracked }}</span></span>
        <button v-if="p.head.parent" type="button" class="gv-rl" @click="openWork(goalKey(p.head.parent.id), { deeper: true })"><span class="mono">{{ level === "epic" ? "Epic" : "Ticket" }} of G{{ p.head.parent.id }}</span><b>{{ p.head.parent.title }}</b></button>
        <div v-if="level !== 'epic' && p.head.agents.length" class="gv-chips" aria-label="Agents">
          <Chip v-for="a in p.head.agents" :key="a.name" :tone="a.lead ? 'ref' : 'plain'" icon="bot" :text="a.copyOf ? `${a.name} (copy)` : a.lead ? `${a.name} (lead)` : a.name" :strong="a.live" />
        </div>
      </Tile>
      <ProjectView v-if="level === 'epic'" :goal="goal" level="epic" :head="p.head" :title="d.goal.title" :text="d.goal.description || d.goal.text" />
      <Tile v-if="level !== 'epic' || d.related.length" label="Related" :count="d.related.length" id="goal-related">
        <p v-if="!d.related.length" class="sk-nil">No related goals.</p>
        <ul v-else class="sk-ls">
          <li v-for="r in d.related" :key="r.id" class="sk-nr">
            <button type="button" class="gv-rl" @click="openWork(goalKey(r.id), { deeper: true })"><span class="mono">G{{ r.id }}</span><b>{{ r.title }}</b></button>
            <span class="sk-nm"><span>{{ r.kind === "duplicate" ? "Same work, merged" : "Related work" }}</span><span>{{ r.status }}</span></span>
          </li>
        </ul>
      </Tile>
      <Tile v-if="!lean || d.owner.length" label="Owner" :count="d.owner.length" id="goal-owner">
        <p v-if="!d.owner.length" class="sk-nil">No owner messages on this goal.</p>
        <ul v-else class="sk-ls">
          <li v-for="(m, k) in d.owner" :key="k" class="sk-nr">
            <span class="sk-nm"><span class="sk-st"><i aria-hidden="true" />{{ ROLE[m.role] ?? m.role }}</span><span>{{ lastWord(m.at) }}</span></span>
            <p class="gv-tx">{{ m.text }}</p>
            <div v-if="pics(m.files).length" class="gv-pics">
              <a v-for="f in pics(m.files)" :key="f.url" :href="f.url" target="_blank" rel="noopener" role="button" aria-haspopup="dialog" @click="pf.open($event, f.url!, f.path ?? f.name ?? 'Picture from the owner')"><img :src="f.url" :alt="f.name ?? 'Picture from the owner'" loading="lazy" /></a>
            </div>
            <span v-for="f in files(m.files)" :key="f.path ?? f.name" class="sk-nm">{{ f.name ?? f.path }}</span>
          </li>
        </ul>
      </Tile>
      <Tile v-if="!lean || d.decisions.length" label="Decisions" :count="d.decisions.length" id="goal-decisions">
        <p v-if="!d.decisions.length" class="sk-nil">No decisions written yet.</p>
        <ul v-else class="sk-ls">
          <li v-for="(x, k) in d.decisions" :key="k" class="sk-nr">
            <b>{{ x.task }}</b>
            <span class="sk-nm"><span>{{ x.agent }} · job {{ x.job }}</span><span>{{ lastWord(x.at) }}</span></span>
            <ul class="gv-dl"><li v-for="(t, i) in x.decisions" :key="i">{{ t }}</li><li v-for="(t, i) in x.gotchas" :key="`g${i}`" class="gt">Gotcha: {{ t }}</li></ul>
          </li>
        </ul>
      </Tile>
      <Tile v-if="!lean || d.features.length" label="Features" :count="d.features.length" id="goal-features" half>
        <p v-if="!d.features.length" class="sk-nil">No features filed.</p>
        <ul v-else class="sk-ls">
          <li v-for="(f, k) in d.features" :key="k" class="sk-nr"><b>{{ f.text }}</b><span class="sk-nm"><span>{{ f.from }}</span><span v-if="f.status">{{ f.status }}</span></span></li>
        </ul>
      </Tile>
      <Tile v-if="!lean || d.designs.length" label="Designs" :count="d.designs.length" id="goal-designs" half>
        <p v-if="!d.designs.length" class="sk-nil">No designs filed.</p>
        <ul v-else class="sk-ls">
          <li v-for="(x, k) in d.designs" :key="k" class="sk-nr">
            <a v-if="x.url" :href="x.url" target="_blank" rel="noopener" role="button" aria-haspopup="dialog" @click="pf.open($event, x.url!, x.path ?? x.name)" class="gv-pics one"><img :src="x.url" :alt="x.name" loading="lazy" /></a>
            <b>{{ x.name }}</b><span class="sk-nm"><span>{{ x.role }}</span><span v-if="x.work != null">work {{ x.work }}</span></span>
          </li>
        </ul>
      </Tile>
    </template>
    <FocusView v-if="pf.pic.value" :path="pf.pic.value.path" :image-src="pf.pic.value.src" :origin="pf.pic.value.origin" @close="pf.close" />
  </div>
</template>

<style scoped>
.gv-gl{margin:0}
.gv-now{margin:0;font-size:13px;line-height:19px;color:color-mix(in srgb,var(--ink) 82%,transparent)}
.gv-pics{display:flex;flex-wrap:wrap;gap:6px}
.gv-pics img{display:block;width:112px;height:80px;object-fit:cover;border-radius:8px;background:color-mix(in srgb,var(--ink) 8%,transparent)}
.gv-pics.one img{width:100%;height:auto;max-height:180px}
.gv-dl{margin:0;padding-left:18px;font-size:13px;line-height:19px;color:color-mix(in srgb,var(--ink) 82%,transparent)}
.gv-dl .gt{color:var(--muted)}
.mono{font-family:var(--mono)}
</style>
