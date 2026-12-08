<script setup lang="ts">
// Sidekick's Works page (side menu, Network, after Agents), drawn to the SidekickWorks board: the count of each state at the
// top, search and a state filter, columns Work / Open / Built / Last, one card per state (done folds after 3 rows), and the
// same panel as the chat beside the list. A click swaps the panel's content in place, with no close, open or resize.
// #/works?work=<id> keeps it.
import { computed, onMounted, onUnmounted, ref } from "vue";
import Icon from "../ui/Icon.vue";
import Seg from "../next/ui/Seg.vue";
import Chip from "../components/chat/Chip.vue";
import AgentRef from "../next/pagekit/AgentRef.vue";
import WorkPanel from "../components/works/WorkPanel.vue";
import { works, loadUsage, loadWorks } from "../works/store";
import { countLine, footerLine, lastWord, workKey, type WorkFilter, type WorkView } from "../works/view";
import { toolOf } from "../works/tool";
import { dismiss, openWork, shownKey, shownWork } from "../works/panel";
import { bindTriage, loadTriage, triage } from "../works/goalPanel";
import { toast } from "../ui/api";
import { goalKey, goals, loadGoals, rowAgents, rowCounts, rowId, ticketRows, ticketWorks, workRows, type GoalRow, type ListRow } from "../works/goals";

const FOLD = 3; // done rows shown before "Show N more" (board)
const FILTERS: [WorkFilter, string][] = [["all", "All"], ["active", "Active"], ["paused", "Paused"], ["done", "Done"]];
const q = ref("");
const filter = ref<WorkFilter>("all");
const unfold = ref(false);
// works and the owner's goals (untracked works) in one list: the same groups, filter and search
const counts = computed(() => rowCounts(works.list, goals.list));
// no count and no list from half the data: both first reads answer first (G810)
const ready = computed(() => works.enabled !== null && goals.enabled !== null);
const groups = computed(() => workRows(works.list, goals.list, q.value, filter.value).filter((g) => g.list.length || filter.value !== "all"));
// the panel's address value of a row: a work id, or g<n> for a goal
const rowKey = (r: ListRow) => (r.kind === "goal" ? goalKey(r.g.id) : r.w.id);
const isOpen = (r: ListRow) => (!!r.g && shownKey.value === goalKey(r.g.id)) || (r.kind === "work" && open.value === r.w.id);
// done folds only beside the other groups, with no search, and never over the open row
const folded = (g: { id: string; list: ListRow[] }) =>
  g.id === "done" && filter.value === "all" && !q.value.trim() && !unfold.value && g.list.length > FOLD && !g.list.slice(FOLD).some(isOpen);
const rows = (g: { id: string; list: ListRow[] }) => (folded(g) ? g.list.slice(0, FOLD) : g.list);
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

// lead layer (spec 4): a work's tickets as child rows under it, id first, with the agent, the state, the job's step bar, the branch,
// and the limit that holds a queued one
const kids = (r: ListRow) => ticketRows(r, goals.list);
const pct = (s: { done: number; total: number } | null | undefined) => (s && s.total ? Math.round((s.done / s.total) * 100) : 0);
const kidTone = (t: GoalRow) => (t.status === "done" ? "on" : t.status === "stuck" ? "bad" : t.ticket?.queued ? "pend" : "muted");
// a ticket with a tracked work: its child row is that work's one row, so it opens the work and shows its key, open count and percent
const kidWorks = computed(() => ticketWorks(works.list, goals.list));
const kidWork = (t: GoalRow) => kidWorks.value.get(t.id);
const kidOpen = (t: GoalRow) => shownKey.value === goalKey(t.id) || (!!kidWork(t) && open.value === kidWork(t)!.id);
const pickKid = (t: GoalRow) => openWork(kidWork(t)?.id ?? goalKey(t.id));
const lead = (r: ListRow, a: string) => !!r.g?.agents?.find((x) => x.name === a && x.lead);
const copy = (r: ListRow, a: string) => !!r.g?.agents?.find((x) => x.name === a && x.copyOf);
const nAgents = (r: ListRow) => (r.g?.agents?.some((a) => a.lead) ? 4 : 2);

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
const close = () => dismiss();
const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.defaultPrevented && shownKey.value !== null && !(e.target as Element | null)?.closest?.("input, textarea")) { e.preventDefault(); dismiss(); } };
addEventListener("keydown", onKey);
onUnmounted(() => removeEventListener("keydown", onKey));
const mq = matchMedia("(max-width:760px)"), phone = ref(mq.matches);
mq.addEventListener("change", () => { phone.value = mq.matches; });
onMounted(() => { void loadWorks(); void loadUsage(); void loadGoals(); void loadTriage(); });
</script>

<template>
  <div class="sx wk" :data-open="shownKey !== null || undefined">
    <div class="sx-top"><h1>Works</h1><span class="grow" /><span class="wk-sum">{{ ready ? countLine(counts) : "" }}</span></div>
    <div class="wk-grid">
      <section class="wk-col" aria-label="Works">
        <div class="wk-top">
          <label class="sx-in wk-q" role="search"><Icon name="search" :size="14" /><input v-model="q" type="search" placeholder="Search works" aria-label="Search works, tickets and projects" /></label>
          <Seg v-model="filter" class="wk-seg" :items="FILTERS" label="Show" />
        </div>
        <div class="wk-hd" aria-hidden="true"><span class="wk-id">Id</span><span class="grow">Work</span><span class="wk-n">Open</span><span class="wk-p">Built</span><span class="wk-t">Last</span></div>
        <div class="wk-secs sx-fill">
          <p v-if="works.enabled === false" class="wk-none"><b>Works are not available.</b> This service does not answer the works routes: update it.</p>
          <p v-else-if="ready && !works.list.length && !goals.list.length" class="wk-none"><b>No works yet.</b> A work starts in a chat: when a message names a ticket key, the chat asks "Track ABC-123 as a work?". Answer Yes and it shows here.</p>
          <template v-else-if="ready">
            <p v-if="!groups.length" class="wk-empty">None match.</p>
            <section v-for="g in groups" :key="g.id" class="wk-sec" :aria-label="g.label">
              <h2 class="wk-h">{{ g.label }}<b>{{ g.list.length }}</b></h2>
              <p v-if="!g.list.length" class="wk-empty">{{ q ? "None match." : `No ${g.id} works.` }}</p>
              <div v-else class="sx-card">
                <template v-for="r in rows(g)" :key="rowKey(r)">
                <div class="sx-r wk-r" :class="{ cur: isOpen(r) }" role="button" tabindex="0" :aria-current="isOpen(r) || undefined" :data-goal="r.kind === 'goal' ? r.g.id : undefined"
                     @click="pick(r)" @keydown.enter.self.prevent="pick(r)" @keydown.space.self.prevent="pick(r)">
                  <span class="wk-id">{{ rowId(r) }}</span>
                  <div class="wk-m">
                    <b>{{ rowTitle(r) }}</b>
                    <div class="wk-ln">
                      <template v-for="a in rowAgents(r).slice(0, nAgents(r))" :key="a"><AgentRef :name="a" /><span v-if="lead(r, a)" class="wk-un">lead</span><span v-else-if="copy(r, a)" class="wk-un">copy</span></template><span v-if="rowAgents(r).length > nAgents(r)">+{{ rowAgents(r).length - nAgents(r) }}</span>
                      <span>{{ stateWord(r) }}</span>
                      <Chip v-if="r.kind === 'work' && workKey(r.w)" tone="ref" :logo="logo(r.w)" :text="workKey(r.w)!" />
                      <span v-if="r.kind === 'goal'" class="wk-un">untracked</span>
                    </div>
                  </div>
                  <template v-if="r.kind === 'work'">
                    <span class="wk-n" :aria-label="r.w.chip.questions ? `${r.w.chip.questions} open questions` : undefined"><template v-if="r.w.chip.questions"><i class="wk-dot" />{{ r.w.chip.questions }}</template></span>
                    <span class="wk-p" :aria-label="r.w.chip.percent === null ? undefined : `${Math.round(r.w.chip.percent)} percent built`">
                      <template v-if="r.w.chip.percent !== null">
                        <svg class="wk-ring" viewBox="0 0 16 16" aria-hidden="true"><circle class="tk" cx="8" cy="8" r="6" /><circle class="vl" cx="8" cy="8" r="6" pathLength="100" :stroke-dasharray="`${Math.round(r.w.chip.percent)} 100`" /></svg>{{ Math.round(r.w.chip.percent) }} %
                      </template>
                    </span>
                  </template>
                  <template v-else><span class="wk-n" />
                    <span class="wk-p" :aria-label="r.g.tickets ? `${r.g.tickets.done} of ${r.g.tickets.total} tickets done` : undefined" :title="r.g.tickets ? 'Tickets done' : undefined">
                      <template v-if="r.g.tickets"><svg class="wk-ring" viewBox="0 0 16 16" aria-hidden="true"><circle class="tk" cx="8" cy="8" r="6" /><circle class="vl" cx="8" cy="8" r="6" pathLength="100" :stroke-dasharray="`${pct(r.g.tickets)} 100`" /></svg>{{ r.g.tickets.done }}/{{ r.g.tickets.total }}</template>
                    </span>
                  </template>
                  <span class="wk-t">{{ lastWord(rowLast(r)) }}</span>
                </div>
                <div v-for="t in kids(r)" :key="`t${t.id}`" class="sx-r wk-r wk-kid" :class="{ cur: kidOpen(t) }" role="button" tabindex="0" :aria-current="kidOpen(t) || undefined" :data-goal="t.id" :data-ticket-of="r.kind === 'goal' ? r.g.id : undefined"
                     @click="pickKid(t)" @keydown.enter.self.prevent="pickKid(t)" @keydown.space.self.prevent="pickKid(t)">
                  <span class="wk-id">G{{ t.id }}</span>
                  <div class="wk-m">
                    <b>{{ t.title }}</b>
                    <div class="wk-ln">
                      <AgentRef v-if="t.ticket?.agent" :name="t.ticket.agent" /><span v-else>no agent yet</span>
                      <span class="wk-st" :data-tone="kidTone(t)"><i aria-hidden="true" />{{ GOAL_WORDS[t.status] ?? t.status }}</span>
                      <span v-if="t.ticket?.steps" class="wk-sb" :aria-label="`${t.ticket.steps.done} of ${t.ticket.steps.total} steps`"><span class="wk-bar" aria-hidden="true"><b :style="{ width: pct(t.ticket.steps) + '%' }" /></span>{{ t.ticket.steps.done }}/{{ t.ticket.steps.total }}</span>
                      <span v-if="t.ticket?.branch" class="mono wk-br">{{ t.ticket.branch }}</span>
                      <span v-if="t.ticket?.queued" class="wk-q-l">queued: {{ t.ticket.queued }}</span>
                      <Chip v-if="kidWork(t) && workKey(kidWork(t)!)" tone="ref" :logo="logo(kidWork(t)!)" :text="workKey(kidWork(t)!)!" />
                    </div>
                  </div>
                  <span class="wk-n" :aria-label="kidWork(t)?.chip.questions ? `${kidWork(t)!.chip.questions} open questions` : undefined"><template v-if="kidWork(t)?.chip.questions"><i class="wk-dot" />{{ kidWork(t)!.chip.questions }}</template></span>
                  <span class="wk-p" :aria-label="kidWork(t)?.chip.percent == null ? undefined : `${Math.round(kidWork(t)!.chip.percent!)} percent built`"><template v-if="kidWork(t)?.chip.percent != null"><svg class="wk-ring" viewBox="0 0 16 16" aria-hidden="true"><circle class="tk" cx="8" cy="8" r="6" /><circle class="vl" cx="8" cy="8" r="6" pathLength="100" :stroke-dasharray="`${Math.round(kidWork(t)!.chip.percent!)} 100`" /></svg>{{ Math.round(kidWork(t)!.chip.percent!) }} %</template></span>
                  <span class="wk-t">{{ lastWord(t.updated_at) }}</span>
                </div>
                </template>
                <button v-if="folded(g)" type="button" class="sx-r wk-more" @click="unfold = true">Show {{ g.list.length - FOLD }} more<Icon name="chevron-down" :size="14" /></button>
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
      <Transition :name="phone ? 'wk-sheet' : 'wk-side'">
        <div v-if="shownKey !== null" class="wk-pn">
          <WorkPanel :target="shownKey" :sheet="phone" @close="close" />
        </div>
      </Transition>
    </div>
  </div>
</template>

<style scoped>
/* SidekickWorks board (.sw-*): sizes and colours are the board's own; the kit (pagekit/sx.css) gives .sx, .sx-top, .sx-card, .sx-r */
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
.wk-seg{padding:2px;box-sizing:border-box}
.wk-seg :deep(.knob){top:2px;height:24px;background:color-mix(in srgb,var(--an-ink) 16%,transparent)}
.wk-seg :deep(button){height:24px;padding:0 12px;font:600 12.5px var(--an-sans);color:var(--an-muted)}
.wk-seg :deep(button.on){color:var(--an-ink)}
.wk-seg.wk-seg :deep(button+button)::before{display:none} /* beats Seg's own divider: the board's filter has none */
.wk-hd{flex:none;display:flex;align-items:center;gap:12px;height:18px;padding:0 12px 0 16px;font-size:11.5px;color:var(--an-muted)}
.wk-secs{flex:1;min-height:0;display:flex;flex-direction:column;gap:14px}
.wk-sec{flex:none;display:flex;flex-direction:column;gap:6px;min-width:0}
.wk-h{display:flex;align-items:center;gap:7px;height:18px;margin:0;padding:0 16px;font:600 12px var(--an-sans);color:var(--an-muted)}
.wk-h b{font:600 11px var(--an-mono);color:var(--an-ink)}
.sx-r.wk-r{align-items:flex-start;cursor:pointer;transition:background .14s}
.sx-r.wk-r:not(.cur):hover{background:color-mix(in srgb,var(--an-ink) 13%,transparent)}
.sx-r.wk-r:focus-visible,.wk-more:focus-visible{outline:2px solid var(--an-sel);outline-offset:-2px}
.wk-id{flex:none;width:52px;font:500 12px/20px var(--an-mono);color:var(--an-muted);font-variant-numeric:tabular-nums}
.wk-hd .wk-id{line-height:inherit;font:inherit}
.wk-un{padding:0 6px;border-radius:4px;font-size:11.5px;line-height:18px;box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--an-ink) 22%,transparent)}
.wk-m{flex:1;min-width:0;display:flex;flex-direction:column;gap:5px}
.wk-m b{font:600 14px/20px var(--an-sans);overflow-wrap:anywhere}
.wk-ln{display:flex;flex-wrap:wrap;align-items:center;gap:6px;min-width:0;min-height:21px;font-size:12.5px;color:var(--an-muted)} /* holds its 21 px chip: every row 62 high, the paused one too */
.wk-ln > *{flex:none;max-width:100%}
.wk-ln :deep(.agc){margin:0}
.wk-n{flex:none;width:30px;height:20px;display:flex;align-items:center;gap:6px;font:600 12px var(--an-mono);color:var(--an-pend)}
.wk-dot{flex:none;width:6px;height:6px;border-radius:50%;background:var(--an-pend)}
.wk-p{flex:none;width:58px;height:20px;display:flex;align-items:center;gap:6px;font:500 12px var(--an-mono);font-variant-numeric:tabular-nums}
.wk-t{flex:none;width:64px;text-align:right;font:500 11.5px/20px var(--an-mono);color:var(--an-muted);white-space:nowrap}
.wk-hd .wk-n,.wk-hd .wk-p,.wk-hd .wk-t{height:auto;font:inherit;color:inherit}
.wk-ring{flex:none;width:14px;height:14px;transform:rotate(-90deg);fill:none;stroke-width:2.6;stroke-linecap:round}
.wk-ring .tk{stroke:color-mix(in srgb,var(--an-ink) 16%,transparent)}
.wk-ring .vl{stroke:var(--an-on)}
/* a ticket: a child row under its work, its id indented, a quiet left rule */
.sx-r.wk-kid{padding-left:28px;box-shadow:inset 14px 0 0 -12px color-mix(in srgb,var(--an-ink) 22%,transparent)}
.wk-st{display:inline-flex;align-items:center;gap:5px;color:var(--an-ink)}
.wk-st i{flex:none;width:6px;height:6px;border-radius:50%;background:var(--an-muted)}
.wk-st[data-tone="on"] i{background:var(--an-on)}.wk-st[data-tone="bad"] i{background:var(--an-bad)}.wk-st[data-tone="pend"] i{background:var(--an-pend)}
.wk-sb{display:inline-flex;align-items:center;gap:6px;font:500 11.5px var(--an-mono);font-variant-numeric:tabular-nums}
.wk-bar{display:block;width:56px;height:5px;border-radius:3px;background:color-mix(in srgb,var(--an-ink) 14%,transparent);overflow:hidden}
.wk-bar b{display:block;height:100%;border-radius:3px;background:var(--an-on)}
.wk-br{font:500 11.5px var(--an-mono);overflow-wrap:anywhere}
.wk-q-l{color:var(--an-pend)}
.sx-r.wk-tr{align-items:center}
.wk-gi{flex:none;width:84px;height:30px;display:flex;align-items:center}
.wk-gi input{width:100%;padding:0;border:0;background:transparent;color:var(--an-ink);font:500 12.5px var(--an-mono);outline:none}
.wk-bind{flex:none;height:30px;padding:0 14px;border:0;border-radius:8px;background:color-mix(in srgb,var(--an-ink) 14%,transparent);color:var(--an-ink);font:600 12.5px var(--an-sans);cursor:pointer}
.wk-bind:hover{background:color-mix(in srgb,var(--an-ink) 22%,transparent)}
.wk-bind:focus-visible{outline:2px solid var(--an-sel);outline-offset:2px}
.mono{font-family:var(--an-mono)}
.sx-r.wk-more{justify-content:center;gap:6px;width:100%;min-height:36px;font:600 12.5px var(--an-sans);color:var(--an-muted);cursor:pointer}
.sx-r.wk-more:hover{color:var(--an-ink)}
.wk-empty{margin:0;padding:0 16px;font-size:12.5px;color:var(--an-muted)}
.wk-none{margin:16px;max-width:640px;color:var(--an-muted);font-size:14px;line-height:1.5}
.wk-none b{color:var(--an-ink)}
/* the board's ".sk-ft": a 6 px dot, the line, the spend at the right */
.wk-ft{flex:none;display:flex;align-items:center;gap:8px;height:20px;margin:0;padding:0 8px;font-size:12px;color:var(--an-muted);white-space:nowrap}
.wk-ft .mono{font:11.5px var(--an-mono)}
.wk-fd{flex:none;width:6px;height:6px;border-radius:50%;background:currentColor}
/* the panel: beside the list (it pushes it), the board's 620 wide, a bottom sheet on a phone */
/* a fixed width of its own: the panel's width never follows its content, so switching works keeps the box */
.wk-pn{flex:none;display:flex;width:min(620px,calc(100% - 420px));min-height:0;min-width:0}
.wk-pn > :deep(.side-panel:not(.sheet)){position:relative;inset:auto;width:100%}
.wk-side-enter-active,.wk-side-leave-active{transition:opacity .2s var(--an-ease-hover,ease),transform .26s cubic-bezier(.2,.8,.2,1)}
.wk-side-enter-from,.wk-side-leave-to{opacity:0;transform:translateX(24px)}
.wk-sheet-enter-active,.wk-sheet-leave-active{transition:transform .32s cubic-bezier(.2,.8,.2,1)}
.wk-sheet-enter-from,.wk-sheet-leave-to{transform:translateY(100%)}
@media (max-width:760px){
  .wk-top{flex-wrap:wrap}.wk-q{flex-basis:100%;height:44px}.wk-q input{font-size:16px}
  .wk-seg{width:100%;height:44px}.wk-seg :deep(button){flex:1 1 0;height:40px}.wk-seg :deep(.knob){height:40px}
  .wk-p,.wk-hd .wk-p{display:none}
  .wk-pn{width:auto;position:absolute;inset:0;pointer-events:none}.wk-pn > *{pointer-events:auto}
}
@media (prefers-reduced-motion:reduce){.wk-side-enter-active,.wk-side-leave-active,.wk-sheet-enter-active,.wk-sheet-leave-active{transition:opacity .15s}.wk-side-enter-from,.wk-side-leave-to,.wk-sheet-enter-from,.wk-sheet-leave-to{transform:none;opacity:0}.sx-r.wk-r{transition:none}}
</style>
