<script setup lang="ts">
// Sidekick's Works page (side menu, Network, after Agents), drawn to the SidekickWorks board: the count of each state at the
// top, search and a state filter, columns Work / Open / Built / Last. A click shows the work in the shell's Sidekick pane
// (components/works/SidekickPane.vue). #/works?work=<id> keeps it.
// By project (works-projects mock, AGENT-1161): one card per project with its epics and their tickets, then a last "No project"
// group. Flat: one card per state (done folds after 3 rows). The choice is kept per browser (works/projects.ts).
import BasePage from "../next/pagekit/BasePage.vue";
import { computed, onMounted, ref } from "vue";
import Icon from "../ui/Icon.vue";
import Seg from "../next/ui/Seg.vue";
import Chip from "../components/chat/Chip.vue";
import AgentRef from "../next/pagekit/AgentRef.vue";
import Row from "../components/works/Row.vue";
import Ring from "../components/works/Ring.vue";
import TicketRow from "../components/works/TicketRow.vue";
import ProjectRow from "../components/works/ProjectRow.vue";
import EpicRow from "../components/works/EpicRow.vue";
import NewProject from "../components/works/NewProject.vue";
import { works, loadUsage, loadWorks } from "../works/store";
import { countLine, footerLine, lastWord, workKey, type WorkFilter, type WorkView } from "../works/view";
import { toolOf } from "../works/tool";
import { openWork, shownKey, shownWork } from "../works/panel";
import { bindTriage, loadTriage, triage } from "../works/goalPanel";
import { toast } from "../ui/api";
import { epicAgents, goalKey, goals, goalState, loadGoals, projectGroups, projectLine, projectOpenByDefault, rowAgents, rowCounts, rowId, ticketRows, ticketWorks, workRows, type GoalRow, type ListRow, type ProjectNode } from "../works/goals";
import { GROUPINGS, grouping, isOpen as unfolded, loadProjects, projects, toggle } from "../works/projects";

const FOLD = 3; // done rows shown before "Show N more" (board)
const FILTERS: [WorkFilter, string][] = [["all", "All"], ["active", "Active"], ["paused", "Paused"], ["done", "Done"]];
const q = ref("");
const filter = ref<WorkFilter>("all");
const unfold = ref(false);
const adding = ref(false);
// works and the owner's goals (untracked works) in one list: the same groups, filter and search
const counts = computed(() => rowCounts(works.list, goals.list));
// no count and no list from half the data: both first reads answer first (G810)
const ready = computed(() => works.enabled !== null && goals.enabled !== null);
const byProject = computed(() => grouping.value === "project");
const headLine = computed(() => (!ready.value ? "" : (byProject.value && projectLine(goals.list)) || countLine(counts.value)));
/** One group of the list: rows (Flat, No project) or projects (By project). */
type Sec = { id: string; label: string; list: ListRow[]; nodes?: ProjectNode[] };
const sections = computed<Sec[]>(() => {
  if (!byProject.value) return workRows(works.list, goals.list, q.value, filter.value).filter((g) => g.list.length || filter.value !== "all");
  const t = projectGroups(works.list, goals.list, q.value, filter.value);
  const ps: Sec[] = t.projects.filter((s) => s.list.length || (filter.value !== "all" && !t.none.length)).map((s) => ({ id: s.id, label: s.label, list: [], nodes: s.list }));
  return t.none.length ? [...ps, { id: "none", label: "No project", list: t.none }] : ps;
});
// the panel's address value of a row: a work id, or g<n> for a goal
const rowKey = (r: ListRow) => (r.kind === "goal" ? goalKey(r.g.id) : r.w.id);
const isCur = (r: ListRow) => (!!r.g && shownKey.value === goalKey(r.g.id)) || (r.kind === "work" && open.value === r.w.id);
const stateOf = (r: ListRow) => (r.kind === "goal" ? goalState(r.g.status) : r.w.state);
// done folds only with no search, and never over the open row: the Done group, and the done rows of No project
const doneOf = (s: Sec) => (s.id === "done" ? s.list : s.id === "none" ? s.list.filter((r) => stateOf(r) === "done") : []);
const folded = (s: Sec) => { const d = doneOf(s); return filter.value === "all" && !q.value.trim() && !unfold.value && d.length > FOLD && !d.slice(FOLD).some(isCur); };
const rows = (s: Sec) => { if (!folded(s)) return s.list; const hide = new Set(doneOf(s).slice(FOLD)); return s.list.filter((r) => !hide.has(r)); };
const GOAL_WORDS: Record<string, string> = { open: "Open", doing: "Doing", stuck: "Stuck", done: "Done", dropped: "Dropped" };
const WORK_WORDS: Record<WorkView["state"], string> = { active: "Active", paused: "Paused", done: "Done" };
const stateWord = (r: ListRow) => (r.kind === "goal" ? GOAL_WORDS[r.g.status] ?? r.g.status : r.w.state === "paused" ? pausedBy(r.w) : WORK_WORDS[r.w.state]);
const rowTitle = (r: ListRow) => (r.kind === "goal" ? r.g.title : r.w.title);
const rowLast = (r: ListRow) => (r.kind === "goal" ? r.g.updated_at : r.w.doneAt ?? r.w.updatedAt);
const head = (w: WorkView) => works.byId[w.id];
const logo = (w: WorkView) => toolOf(head(w) ?? null) ?? undefined;
const pausedBy = (w: WorkView) => { const by = head(w)?.statusBy; return by === "owner" ? "paused by you" : by ? `paused by the ${by}` : "paused"; };
const foot = computed(() => footerLine(works.usage));
const readLine = computed(() => foot.value.note ?? (works.readAt ? `Read at ${lastWord(works.readAt)}` : ""));

// lead layer (spec 4): a work's tickets as child rows under it; a ticket with a tracked work shows that work's key, open count and percent
const kids = (r: ListRow) => ticketRows(r, goals.list);
const pct = (s: { done: number; total: number } | null | undefined) => (s && s.total ? Math.round((s.done / s.total) * 100) : 0);
const kidWorks = computed(() => ticketWorks(works.list, goals.list));
const kidWork = (t: GoalRow) => kidWorks.value.get(t.id);
const kidCur = (t: GoalRow) => shownKey.value === goalKey(t.id) || (!!kidWork(t) && open.value === kidWork(t)!.id);
const pickKid = (t: GoalRow) => openWork(kidWork(t)?.id ?? goalKey(t.id));
const lead = (r: ListRow, a: string) => !!r.g?.agents?.find((x) => x.name === a && x.lead);
const copy = (r: ListRow, a: string) => !!r.g?.agents?.find((x) => x.name === a && x.copyOf);
const nAgents = (r: ListRow) => (r.g?.agents?.some((a) => a.lead) ? 4 : 2);

// by project: a live project or epic is open until the user folds it; a search opens every row so its hits show
const epicsOf = computed(() => { const m = new Map<number, number>(); for (const g of goals.list) if (g.parent_id != null) m.set(g.parent_id, (m.get(g.parent_id) ?? 0) + 1); return m; });
// the goal the panel shows, and the epic and project above it: they open by default, so the open row is in sight (mock: the epic open)
const shownGoal = computed(() => goals.list.find((g) => shownKey.value === goalKey(g.id)) ?? null);
const holds = (id: number) => { const g = shownGoal.value; if (!g) return false; if (g.id === id || g.project_id === id || g.parent_id === id) return true; const up = g.parent_id == null ? null : goals.list.find((x) => x.id === g.parent_id); return up?.parent_id === id; };
// a project starts open only with a live epic in it; its done epics sit behind one "N done" row, closed until opened
const pOpen = (n: ProjectNode) => !!q.value.trim() || unfolded(`p${n.p.id}`, projectOpenByDefault(n) || holds(n.p.id));
const dOpen = (n: ProjectNode) => !!q.value.trim() || unfolded(`d${n.p.id}`, n.done.some((e) => holds(e.g!.id)));
const eOpen = (r: ListRow) => (kids(r).length ? !!q.value.trim() || unfolded(`e${r.g!.id}`, stateOf(r) !== "done" || holds(r.g!.id)) : null);
const folders = (id: number) => projects.byId[id]?.folders ?? [];

// root's triage list (work-id spec 4.4): index rows born with no work; one click binds a row to the G<n> typed beside it
const bindTo = ref<Record<number, string>>({});
async function bind(id: number) {
  const g = (bindTo.value[id] ?? "").trim();
  if (!/^[Gg]?\d+$/.test(g)) { toast("Type a work id, like G535"); return; }
  try { await bindTriage(id, /^\d/.test(g) ? `G${g}` : g.toUpperCase()); } catch (e) { toast((e as Error).message); }
}
const base = (p: string) => p.split("/").pop() ?? p;

const open = shownWork;
const pick = (r: ListRow) => openWork(rowKey(r));
onMounted(() => { void loadWorks(); void loadUsage(); void loadGoals(); void loadTriage(); void loadProjects(); });
</script>

<template>
  <BasePage class="wk" title="Works">
    <template #head>
<span class="grow" /><span class="wk-sum">{{ headLine }}</span>
    </template>
    <div class="wk-grid">
      <section class="wk-col" aria-label="Works">
        <div class="wk-top">
          <label class="sx-in wk-q" role="search"><Icon name="search" :size="14" /><input v-model="q" type="search" placeholder="Search works" aria-label="Search works, tickets and projects" /></label>
          <Seg v-model="filter" class="wk-seg" :items="FILTERS" label="Show" />
          <Seg v-model="grouping" class="wk-seg" :items="GROUPINGS" label="Group" />
          <button type="button" class="wk-new" @click="adding = true"><Icon name="plus" :size="13" />New project</button>
        </div>
        <div class="wk-hd" aria-hidden="true"><span class="wk-id">Id</span><span class="grow">Work</span><span class="wk-p">Built</span><span class="wk-t">Last</span></div>
        <div class="wk-secs sx-fill">
          <p v-if="works.enabled === false" class="wk-none"><b>Works are not available.</b> This service does not answer the works routes: update it.</p>
          <p v-else-if="ready && !works.list.length && !goals.list.length" class="wk-none"><b>No works yet.</b> A work starts in a chat: an agent asks "Track ABC-123 as a work?" when tracking is worth it. Answer Track and it shows here.</p>
          <template v-else-if="ready">
            <p v-if="!sections.length" class="wk-empty">None match.</p>
            <section v-for="s in sections" :key="s.id" class="wk-sec" :aria-label="s.label">
              <h2 class="wk-h">{{ s.label }}<b>{{ s.nodes ? s.nodes.length : s.list.length }}</b></h2>
              <p v-if="!(s.nodes?.length ?? s.list.length)" class="wk-empty">{{ q ? "None match." : s.nodes ? `No ${s.id} projects.` : `No ${s.id} works.` }}</p>
              <template v-else-if="s.nodes">
                <div v-for="n in s.nodes" :key="n.p.id" class="sx-card">
                  <ProjectRow :p="n.p" :last="n.last" :folders="folders(n.p.id)" :epics="epicsOf.get(n.p.id) ?? 0" :open="pOpen(n)" :cur="shownKey === goalKey(n.p.id)" @pick="openWork(goalKey(n.p.id))" @fold="toggle(`p${n.p.id}`)" />
                  <template v-if="pOpen(n)">
                    <template v-for="e in n.live" :key="rowKey(e)">
                      <EpicRow :r="e" :agents="epicAgents(e, goals.list)" :open="eOpen(e)" :cur="isCur(e)" @pick="pick(e)" @fold="toggle(`e${e.g!.id}`)" />
                      <template v-if="eOpen(e)"><TicketRow v-for="t in kids(e)" :key="`t${t.id}`" class="wk-deep" :t="t" :work="kidWork(t)" :cur="kidCur(t)" :data-ticket-of="e.g!.id" @pick="pickKid(t)" /></template>
                    </template>
                    <button v-if="n.done.length" type="button" class="sx-r wk-dn" :aria-expanded="dOpen(n)" :data-done-of="n.p.id" @click="toggle(`d${n.p.id}`)"><Icon name="chevron-right" :size="13" class="wk-dc" :class="{ on: dOpen(n) }" />{{ n.done.length }} done</button>
                    <template v-if="dOpen(n)">
                      <template v-for="e in n.done" :key="rowKey(e)">
                        <EpicRow :r="e" :agents="epicAgents(e, goals.list)" :open="eOpen(e)" :cur="isCur(e)" @pick="pick(e)" @fold="toggle(`e${e.g!.id}`)" />
                        <template v-if="eOpen(e)"><TicketRow v-for="t in kids(e)" :key="`t${t.id}`" class="wk-deep" :t="t" :work="kidWork(t)" :cur="kidCur(t)" :data-ticket-of="e.g!.id" @pick="pickKid(t)" /></template>
                      </template>
                    </template>
                  </template>
                </div>
              </template>
              <div v-else class="sx-card">
                <template v-for="r in rows(s)" :key="rowKey(r)">
                  <Row :id="rowId(r)" :title="rowTitle(r)" :last="lastWord(rowLast(r))" :cur="isCur(r)" :data-goal="r.kind === 'goal' ? r.g.id : undefined"
                       :n-label="r.kind === 'work' && r.w.chip.questions ? `${r.w.chip.questions} open questions` : undefined"
                       :p-label="r.kind === 'work' ? (r.w.chip.percent === null ? undefined : `${Math.round(r.w.chip.percent)} percent built`) : r.g.tickets ? `${r.g.tickets.done} of ${r.g.tickets.total} tickets done` : undefined"
                       :p-title="r.kind === 'goal' && r.g.tickets ? 'Tickets done' : undefined" @pick="pick(r)">
                    <span v-if="r.kind === 'goal'" class="wk-un">{{ r.g.kind === "project" ? "project" : "untracked" }}</span>
                    <template v-for="a in rowAgents(r).slice(0, nAgents(r))" :key="a"><AgentRef :name="a" /><span v-if="lead(r, a)" class="wk-un">lead</span><span v-else-if="copy(r, a)" class="wk-un">copy</span></template><span v-if="rowAgents(r).length > nAgents(r)">+{{ rowAgents(r).length - nAgents(r) }}</span>
                    <span>{{ stateWord(r) }}</span>
                    <Chip v-if="r.kind === 'work' && workKey(r.w)" tone="ref" :logo="logo(r.w)" :text="workKey(r.w)!" />
                    <template #n><template v-if="r.kind === 'work' && r.w.chip.questions"><i class="wk-dot" />{{ r.w.chip.questions }}</template></template>
                    <template #p>
                      <template v-if="r.kind === 'work' && r.w.chip.percent !== null"><Ring :value="r.w.chip.percent" />{{ Math.round(r.w.chip.percent) }} %</template>
                      <template v-else-if="r.kind === 'goal' && r.g.tickets"><Ring :value="pct(r.g.tickets)" />{{ r.g.tickets.done }}/{{ r.g.tickets.total }}</template>
                    </template>
                  </Row>
                  <TicketRow v-for="t in kids(r)" :key="`t${t.id}`" :t="t" :work="kidWork(t)" :cur="kidCur(t)" :data-ticket-of="r.kind === 'goal' ? r.g.id : undefined" @pick="pickKid(t)" />
                </template>
                <button v-if="folded(s)" type="button" class="sx-r wk-more" @click="unfold = true">Show {{ doneOf(s).length - FOLD }} more<Icon name="chevron-down" :size="14" /></button>
              </div>
            </section>
            <section v-if="triage.rows.length" class="wk-sec" aria-label="Not bound to a work">
              <h2 class="wk-h">Not bound to a work<b>{{ triage.rows.length }}</b></h2>
              <div class="sx-card">
                <div v-for="t in triage.rows" :key="t.id" class="sx-r wk-tr" :data-unbound="t.id">
                  <span class="wk-id">{{ t.kind }}</span>
                  <div class="wk-m"><b class="mono" :title="t.key">{{ base(t.key) }}</b><div class="wk-ln"><AgentRef v-if="t.agent" :name="t.agent" /><span v-if="t.job != null">job {{ t.job }}</span><span>{{ lastWord(t.at) }}</span></div></div>
                  <label class="sx-in wk-gi"><input v-model="bindTo[t.id]" placeholder="G535" :aria-label="`Work id for ${base(t.key)}`" @keydown.enter.prevent="bind(t.id)" /></label>
                  <button type="button" class="wk-bind" @click="bind(t.id)">Bind</button>
                </div>
              </div>
            </section>
          </template>
        </div>
        <p class="wk-ft"><i class="wk-fd" aria-hidden="true" /><span>{{ readLine }}</span><span class="grow" /><span class="mono">{{ foot.text }}</span></p>
      </section>
    </div>
    <NewProject :open="adding" @close="adding = false" @made="(id: number) => openWork(goalKey(id))" />
  </BasePage>
</template>

<style scoped>
/* SidekickWorks board (.sw-*): sizes and colours are the board's own; the kit (pagekit/sx.css) gives .sx, .sx-top, .sx-card, .sx-r;
   the rows' own rules are in components/works/rows.css */
.wk{position:relative}
.wk-sum{font-size:12.5px;color:var(--an-muted);white-space:nowrap}
.wk-grid{flex:1;min-height:0;display:flex;gap:16px;min-width:0}
.wk-col{flex:1;min-width:0;min-height:0;display:flex;flex-direction:column;gap:12px}
.wk-top{flex:none;display:flex;align-items:center;gap:10px;min-width:0}
.wk-q{display:flex;align-items:center;gap:8px;color:var(--an-muted)}
.wk-q:focus-within{box-shadow:inset 0 0 0 1px var(--an-sel)}
.wk-q input{flex:1;min-width:0;height:100%;padding:0;border:0;background:transparent;color:var(--an-ink);font:400 13px var(--an-sans);outline:none}
.wk-q input::placeholder{color:var(--an-muted)}
/* the board's ".sx-seg": a 2 px track around 24 high items, 12.5/600, the current one on ink 16 % */
.wk-seg{flex:none;padding:2px;box-sizing:border-box}
.wk-seg :deep(.knob){top:2px;height:24px;background:color-mix(in srgb,var(--an-ink) 16%,transparent)}
.wk-seg :deep(button){height:24px;padding:0 12px;font:600 12.5px var(--an-sans);color:var(--an-muted)}
.wk-seg :deep(button.on){color:var(--an-ink)}
.wk-seg.wk-seg :deep(button+button)::before{display:none} /* beats Seg's own divider: the board's filter has none */
/* "+ New project": a quiet text button, 28 high, as the board's ghost button */
.wk-new{flex:none;display:inline-flex;align-items:center;gap:5px;height:28px;padding:0 10px;border:0;border-radius:8px;background:none;color:var(--an-ink);font:600 12.5px var(--an-sans);white-space:nowrap;cursor:pointer;transition:background .14s}
.wk-new:hover{background:color-mix(in srgb,var(--an-ink) 10%,transparent)}
.wk-new:focus-visible{outline:2px solid var(--an-sel);outline-offset:2px}
.wk-hd{flex:none;display:flex;align-items:center;gap:12px;height:18px;padding:0 12px 0 16px;font-size:11.5px;color:var(--an-muted)}
.wk-hd .wk-id{line-height:inherit;font:inherit}
.wk-hd .wk-p,.wk-hd .wk-t{height:auto;font:inherit;color:inherit}
.wk-secs{flex:1;min-height:0;display:flex;flex-direction:column;gap:14px}
.wk-sec{flex:none;display:flex;flex-direction:column;gap:6px;min-width:0}
.wk-sec > .sx-card + .sx-card{margin-top:4px} /* one card per project, 10 px apart (mock) */
.wk-h{display:flex;align-items:center;gap:7px;height:18px;margin:0;padding:0 16px;font:600 12px var(--an-sans);color:var(--an-muted)}
.wk-h b{font:600 11px var(--an-mono);color:var(--an-ink)}
.wk-more:focus-visible{outline:2px solid var(--an-sel);outline-offset:-2px}
.sx-r.wk-tr{align-items:center}
.wk-gi{flex:none;width:84px;height:30px;display:flex;align-items:center}
.wk-gi input{width:100%;padding:0;border:0;background:transparent;color:var(--an-ink);font:500 12.5px var(--an-mono);outline:none}
.wk-bind{flex:none;height:30px;padding:0 14px;border:0;border-radius:8px;background:color-mix(in srgb,var(--an-ink) 14%,transparent);color:var(--an-ink);font:600 12.5px var(--an-sans);cursor:pointer}
.wk-bind:hover{background:color-mix(in srgb,var(--an-ink) 22%,transparent)}
.wk-bind:focus-visible{outline:2px solid var(--an-sel);outline-offset:2px}
.mono{font-family:var(--an-mono)}
.sx-r.wk-more{justify-content:center;gap:6px;width:100%;min-height:36px;font:600 12.5px var(--an-sans);color:var(--an-muted);cursor:pointer}
.sx-r.wk-more:hover{color:var(--an-ink)}
/* "N done": the closed done epics of a project, one quiet row at the epic indent; the chevron turns down when open */
.sx-r.wk-dn{align-items:center;gap:6px;width:100%;min-height:36px;padding-left:34px;font:600 12.5px var(--an-sans);color:var(--an-muted);text-align:left;cursor:pointer;transition:color .14s}
.sx-r.wk-dn:hover{color:var(--an-ink)}
.sx-r.wk-dn:focus-visible{outline:2px solid var(--an-sel);outline-offset:-2px}
.wk-dc{transition:transform .18s cubic-bezier(.2,.8,.2,1)}
.wk-dc.on{transform:rotate(90deg)}
@media (prefers-reduced-motion:reduce){.wk-dc,.sx-r.wk-dn{transition:none}}
.wk-empty{margin:0;padding:0 16px;font-size:12.5px;color:var(--an-muted)}
.wk-none{margin:16px;max-width:640px;color:var(--an-muted);font-size:14px;line-height:1.5}
.wk-none b{color:var(--an-ink)}
/* the board's ".sk-ft": a 6 px dot, the line, the spend at the right */
.wk-ft{flex:none;display:flex;align-items:center;gap:8px;height:20px;margin:0;padding:0 8px;font-size:12px;color:var(--an-muted);white-space:nowrap}
.wk-ft .mono{font:11.5px var(--an-mono)}
.wk-fd{flex:none;width:6px;height:6px;border-radius:50%;background:currentColor}
@media (max-width:760px){
  .wk-top{flex-wrap:wrap}.wk-q{flex-basis:100%;height:44px}.wk-q input{font-size:16px}
  .wk-seg{width:100%;height:44px}.wk-seg :deep(button){flex:1 1 0;height:40px}.wk-seg :deep(.knob){height:40px}
}
</style>
