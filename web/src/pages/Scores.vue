<script setup lang="ts">
// Scores (design file artboard "Scores"): three tiles (average grade with its bands, task discipline, graded tasks), the
// five habits with the days, the grade next to the cost per model, the best agents / roles / brains or the trends, and the
// ones that need a look. The page stays put; the columns and the lists scroll inside.
import { computed, onBeforeUnmount, ref } from "vue";
import Icon from "../ui/Icon.vue";
import MetricsTrend from "../components/MetricsTrend.vue";
import Seg from "../next/ui/Seg.vue";
import AgentRef from "../next/pagekit/AgentRef.vue";
import { band } from "../next/pagekit/scores";
import { vMore } from "../next/pagekit/more";
import { DISCIPLINE_CHECKS as CHK, scores, useScores, type GroupScoreRow } from "../net";
import { RATIO_OVER, ratioFlag } from "../../../src/net/gradeRatio";

const stop = useScores();
onBeforeUnmount(stop);
const d = computed(() => scores.data);
const usd = (n: number) => "$" + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const short = (m: string | null) => (m ? m.replace(/^claude-/, "").replace(/-(\d)-(\d)$/, " $1.$2").replace(/-/g, " ") : "–");

const byModel = computed(() => (d.value?.byModel ?? []).filter((m) => m.score != null).sort((a, b) => (b.score ?? 0) - (a.score ?? 0)));
const FALLBACK = "Grade next to cost: is the dearer model worth it?";
const fam = (k: string) => { const w = short(k).split(" ")[0]; return w.charAt(0).toUpperCase() + w.slice(1); };
const list = (n: string[]) => (n.length < 2 ? n.join("") : n.slice(0, -1).join(", ") + " and " + n[n.length - 1]);
/** Built from the rows: the largest set of models with the same grade, and the dearest of them against the cheapest per task. */
const costNote = computed(() => {
  const by = new Map<number, typeof byModel.value>();
  for (const m of byModel.value) (by.get(Math.round(m.score!)) ?? by.set(Math.round(m.score!), []).get(Math.round(m.score!))!).push(m);
  const grp = [...by.entries()].sort((a, b) => b[1].length - a[1].length)[0];
  if (!grp || grp[1].length < 2) return FALLBACK;
  const paid = grp[1].filter((m) => m.costPerTask != null && m.costPerTask > 0).sort((a, b) => a.costPerTask! - b.costPerTask!);
  if (paid.length < 2) return FALLBACK;
  const lo = paid[0], hi = paid[paid.length - 1], r = hi.costPerTask! / lo.costPerTask!;
  const names = list(grp[1].map((m) => fam(m.key)));
  return r < 1.2 ? `${names} grade the same (${grp[0]}) and cost about the same per task.` : `${names} grade the same (${grp[0]}); a ${fam(hi.key)} task costs about ${r >= 9.5 ? Math.round(r) : r.toFixed(1).replace(/\.0$/, "")} times a ${fam(lo.key)} task.`;
});
const gsum = computed(() => byModel.value.reduce((t, m) => t + m.graded, 0));
const avg = computed(() => (gsum.value ? Math.round(byModel.value.reduce((t, m) => t + (m.score ?? 0) * m.graded, 0) / gsum.value) : null));
const tasks = computed(() => (d.value?.agents ?? []).reduce((t, a) => t + a.tasks, 0));
const graded = computed(() => (d.value?.agents ?? []).reduce((t, a) => t + a.graded, 0));
const scored = computed(() => (d.value?.agents ?? []).filter((a) => a.score != null));
const W_NAME: Record<string, string> = { quality: "quality", firstTimeRight: "first time right", efficiency: "efficiency", reliability: "reliability", rework: "no rework" };
const weights = computed(() => Object.entries(d.value?.weights ?? {}).map(([k, v]) => `${W_NAME[k] ?? k} ${v}`).join(", "));

const days = computed(() => (d.value?.discipline.days ?? []).slice(-10));
const today = computed(() => d.value?.discipline.today ?? days.value[days.value.length - 1] ?? null);
const worst = computed(() => {
  const t = today.value; if (!t) return null;
  const l = CHK.map(([k, n]) => [n, t.checks?.[k]] as const).filter(([, v]) => v != null).sort((a, b) => (a[1] as number) - (b[1] as number));
  return l.length && (l[0][1] as number) < 50 ? l[0] : null;
});
const dd = (s: string) => String(new Date(s + "T12:00").getDate());
const pc = (n: number | null | undefined) => (n == null ? "–" : Math.round(n) + "%");
// the score counts the steps of closed jobs since the job model; a server from before it sends no job count, and then nothing is said
const since = computed(() => { const f = d.value?.discipline.days[0]; return f && f.jobs != null ? new Date(f.day + "T12:00").toLocaleDateString("en-GB", { day: "numeric", month: "short" }) : ""; });

type Kind = "agents" | "roles" | "brains" | "trends";
const KINDS = [["agents", "Agents"], ["roles", "Roles"], ["brains", "Identities"], ["trends", "Trends"]] as const;
const kind = ref<Kind>("agents");
const best = computed(() => [...scored.value].sort((a, b) => b.score! - a.score! || b.graded - a.graded).slice(0, 20));
const low = computed(() => [...scored.value].sort((a, b) => a.score! - b.score! || a.graded - b.graded).slice(0, 10));
/** Brains: grouped by brain name, with the versions graded so far. Rows from the old persona catalog are not ranked here. */
/*  Brains not yet scored (fewer graded tasks than minGraded) stay listed below the ranked ones, so a new brain is visible from its first job. */
const groups = computed<(GroupScoreRow & { versions?: number[] })[]>(() => ((kind.value === "roles" ? d.value?.byRole : d.value?.byBrain) ?? [])
  .filter((g) => g.score != null || kind.value === "brains").sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || b.graded - a.graded || b.tasks - a.tasks));
const few = (n: number) => n <= 4;
const minNote = computed(() => { const f = low.value.find((a) => few(a.graded)); return f ? `Amber "graded" means 4 or fewer graded tasks: the score can still move a lot. ${f.agent} has ${f.graded} graded of ${f.tasks}.` : `An agent gets a score after ${d.value?.minGraded ?? 3} graded tasks.`; });
const err = computed(() => (scores.err && !d.value ? `Scores not available (${scores.err}).` : !d.value ? "Loading…" : ""));
const share = computed(() => (tasks.value ? Math.round((graded.value / tasks.value) * 100) : 0));
const BAR: Record<string, string> = { great: "ok", good: "ok", fair: "warn", poor: "bad" };
const title = computed(() => (kind.value === "trends" ? "Is it improving?" : "Best scores"));
const note = computed(() => (kind.value === "trends" ? "" : "Score, graded tasks, cost a task"));
const money = (n: number | null) => (n != null ? usd(n) : "–");
// ---- grades: root against the machine (src/net/scores.ts gradeStats) ----
const G = computed(() => scores.grades);
const GRADES = [5, 4, 3, 2, 1] as const;
const gMax = computed(() => Math.max(1, ...GRADES.map((n) => Math.max(G.value?.spread[n] ?? 0, G.value?.auto_spread[n] ?? 0))));
const gCount = (m: Record<number, number> | undefined, n: number) => m?.[n] ?? 0;
const gScale = (n: number) => `scaleX(${Math.min(1, n / gMax.value)})`;
const gShare = (n: number | undefined, of: number | undefined) => (n != null && of ? Math.round((n / of) * 100) + "%" : "–");
const gTotal = (m: Record<number, number> | undefined) => GRADES.reduce((t, n) => t + gCount(m, n), 0);
const ratioTxt = (n: number) => "x" + (n >= 10 ? Math.round(n) : n.toFixed(1));
const flagOf = (n: number) => ratioFlag(n) ?? "on";
const scale = (s: number | null | undefined) => `scaleX(${Math.min(1, Math.max(0, (s ?? 0) / 100))})`;
</script>

<template>
  <section class="page fp sx pgb sc" aria-label="Scores">
    <div class="sx-top"><h1>Scores</h1><div class="acts"><Seg v-model="kind" :items="KINDS" fill label="List" class="seg-w" /></div></div>
    <div v-if="err" class="sx-card"><p class="empty" role="status">{{ err }}</p></div>
    <template v-else>
      <div class="sx-hero">
        <div class="sx-tile" style="--th:150">
          <span class="t"><Icon name="gauge" :size="14" />Average grade</span>
          <span v-if="avg != null" class="n">{{ avg }}<small>of 100, {{ scored.length }} {{ scored.length === 1 ? "agent" : "agents" }}</small></span>
          <span v-else class="n">–<small>Not scored yet</small></span>
          <div class="f"><template v-if="avg != null">
            <div class="pg-mt" role="meter" aria-label="Average grade" :aria-valuenow="avg" aria-valuemin="0" aria-valuemax="100" :aria-valuetext="`${avg} of 100. Fair from 40, good from 60, great from 80.`" title="Fair from 40, good from 60, great from 80">
              <div class="pg-bar" :class="BAR[band(avg)]"><b :style="{ transform: scale(avg) }" /></div><i v-for="p in [40, 60, 80]" :key="p" :style="{ left: p + '%' }" />
            </div>
            <span class="sx-st word" :class="BAR[band(avg)] === 'ok' ? '' : BAR[band(avg)]">{{ band(avg) }}</span>
          </template></div>
        </div>
        <div class="sx-tile" style="--th:212">
          <span class="t"><Icon name="square-check" :size="14" />Task discipline</span>
          <span class="n">{{ today?.score ?? "–" }}<small>{{ today ? "today" : "No discipline data yet" }}</small></span>
          <div class="f"><span v-if="today?.jobs != null">{{ today.jobs }} {{ today.jobs === 1 ? "job" : "jobs" }}, {{ today.steps ?? 0 }} {{ today.steps === 1 ? "step" : "steps" }}</span></div>
        </div>
        <div class="sx-tile" style="--th:262">
          <span class="t"><Icon name="trophy" :size="14" />Tasks graded</span>
          <span class="n">{{ graded.toLocaleString("en-GB") }}<small>of {{ tasks.toLocaleString("en-GB") }}</small></span>
          <div class="f"><div class="pg-mt" role="img" :aria-label="`${share}% of tasks graded`"><div class="pg-bar purple"><b :style="{ transform: scale(share) }" /></div></div><span>{{ share }}%</span></div>
        </div>
      </div>

      <div class="sx-cols two">
        <div v-more class="sx-col fd">
          <section class="sx-sec" aria-label="Grade spread">
            <h2 class="sx-h" style="--th:262"><Icon name="chart-column" :size="14" />Grade spread<span class="grow" /><span class="nt">Last {{ G?.days ?? 30 }} days</span></h2>
            <div class="sx-card">
              <div class="sx-r pg-l gs-h" aria-hidden="true"><span class="gs-n" /><span class="gs-t root">Root · {{ gTotal(G?.spread) }}</span><span class="gs-c" /><span class="gs-t auto">Auto · {{ gTotal(G?.auto_spread) }}</span><span class="gs-c" /></div>
              <div v-for="n in GRADES" :key="n" class="sx-r pg-l gs">
                <span class="gs-n">{{ n }}</span>
                <div class="pg-bar"><b :style="{ transform: gScale(gCount(G?.spread, n)) }" /></div><span class="pg-m gs-c">{{ G ? gCount(G.spread, n) : "–" }}</span>
                <div class="pg-bar purple"><b :style="{ transform: gScale(gCount(G?.auto_spread, n)) }" /></div><span class="pg-m gs-c">{{ G ? gCount(G.auto_spread, n) : "–" }}</span>
              </div>
              <div class="sx-notes">
                <p v-if="G && G.agree.n">Root and auto agree on <b>{{ gShare(G.agree.exact, G.agree.n) }}</b> of {{ G.agree.n.toLocaleString("en-GB") }} jobs root graded, and are within 1 grade on <b>{{ gShare(G.agree.within1, G.agree.n) }}</b>.</p>
                <p v-else>{{ G ? "No job has both a root grade and an auto grade in this window yet." : "Grade spread not available." }}</p>
              </div>
            </div>
          </section>

          <section class="sx-sec" aria-label="Cost against estimate by role">
            <h2 class="sx-h" style="--th:40"><Icon name="chart-pie" :size="14" />Cost against estimate<span class="grow" /><span class="nt">By role</span></h2>
            <div class="sx-card">
              <div v-for="r in G?.roles ?? []" :key="r.role" class="sx-r pg-l rr">
                <span class="mn">{{ r.role }}</span>
                <span class="pg-m rr-v" :class="'fl-' + flagOf(r.median_cost_ratio)">{{ ratioTxt(r.median_cost_ratio) }}</span>
                <span class="pg-m d rr-o">{{ Math.round(r.over_share * 100) }}% over</span>
                <span class="pg-m d rr-n">{{ r.n }} {{ r.n === 1 ? "job" : "jobs" }}</span>
              </div>
              <p v-if="!G?.roles.length" class="empty">No job has a cost and an estimate yet.</p>
              <div class="sx-notes"><p>Median cost of a job divided by its estimate. Over means more than {{ RATIO_OVER }} times the estimate.</p></div>
            </div>
          </section>

          <section class="sx-sec" aria-label="Habits kept">
            <h2 class="sx-h" style="--th:212"><Icon name="square-check" :size="14" />Habits kept<span class="grow" /><span class="nt">Today</span></h2>
            <div class="sx-card">
              <template v-if="today">
                <div v-for="[k, n] in CHK" :key="k" class="sx-r pg-l"><span class="habit">{{ n }}</span><div class="pg-bar" :class="(today.checks?.[k] ?? 100) < 50 ? 'bad' : 'ok'"><b :style="{ transform: scale(today.checks?.[k]) }" /></div><span class="pg-m pc" :class="{ 'bad-t': (today.checks?.[k] ?? 100) < 50 }">{{ pc(today.checks?.[k]) }}</span></div>
              </template>
              <p v-else class="empty">No discipline data yet.</p>
              <div v-if="today" class="sx-notes">
                <div v-if="days.length" class="days" role="img" :aria-label="`Discipline score by day, last ${days.length} days: ${days.map((x) => `${x.day} ${x.score ?? 'no score'}`).join(', ')}`">
                  <div v-for="(x, i) in days" :key="x.day" :class="{ today: i === days.length - 1 }" :title="`${x.day}: ${x.score ?? '–'}`"><span><i :style="{ transform: `scaleY(${Math.max(0.05, (x.score ?? 0) / 100)})` }" /></span>{{ dd(x.day) }}</div>
                </div>
                <p>Score by day, last {{ days.length }} days. Habits: share of steps in closed jobs that kept each one.<template v-if="since"> New score from {{ since }}.</template><template v-if="worst">{{ " " }}<b class="bad-t">"{{ worst[0] }}" is {{ worst[1] }}% today.</b></template></p>
              </div>
            </div>
          </section>

          <section class="sx-sec" aria-label="Grade by model">
            <h2 class="sx-h" style="--th:40"><Icon name="cpu" :size="14" />Grade by model</h2>
            <div class="sx-card">
              <div v-for="m in byModel" :key="m.key" class="sx-r pg-l model">
                <span class="mn">{{ short(m.key) }}</span>
                <div class="pg-bar"><b :style="{ transform: scale(m.score) }" /></div>
                <span class="pg-m sv">{{ m.score }}</span>
                <span class="bd" :class="BAR[band(m.score!)]">{{ band(m.score!) }}</span>
                <span class="pg-m d gc">{{ m.graded }} graded</span>
                <span class="pg-m d cost">{{ m.costPerTask != null ? usd(m.costPerTask) + " a task" : "–" }}</span>
              </div>
              <p v-if="!byModel.length" class="empty">Nothing scored here yet.</p>
              <div class="sx-notes"><p>{{ costNote }}</p></div>
            </div>
          </section>
          <p class="sx-foot">Root grades finished tasks: {{ weights }}. An agent gets a score after {{ d?.minGraded }} graded tasks.</p>
        </div>

        <div class="sx-col">
          <section class="sx-sec grow best" :class="{ wide: kind === 'trends' }" :aria-label="title">
            <h2 class="sx-h" style="--th:150"><Icon :name="kind === 'trends' ? 'chart-line' : 'trophy'" :size="14" />{{ title }}<span class="grow" /><span class="nt">{{ note }}</span></h2>
            <div :key="kind" v-more class="sx-card fd">
              <div v-if="kind === 'trends'" class="trend"><MetricsTrend /></div>
              <template v-else-if="kind === 'agents'">
                <div v-for="(a, i) in best" :key="a.agent" class="sx-r pg-l row">
                  <span class="pg-rk">{{ i + 1 }}</span><span class="pg-nm"><AgentRef :name="a.agent" /></span><span class="role">{{ a.role }}</span><span class="pg-mc"><span class="chip mono">{{ short(a.model) }}</span></span>
                  <div class="pg-bar"><b :style="{ transform: scale(a.score) }" /></div>
                  <span class="pg-m sv">{{ a.score }}</span><span class="pg-m gr" :class="few(a.graded) ? 'few' : 'd'" :title="`${a.graded} of ${a.tasks} tasks graded`">{{ a.graded }}/{{ a.tasks }}</span><span class="pg-m d money">{{ money(a.costPerTask) }}</span>
                </div>
                <p v-if="!best.length" class="empty">Nothing scored yet.</p>
              </template>
              <template v-else>
                <div v-for="(g, i) in groups" :key="g.key" class="sx-r pg-l row">
                  <span class="pg-rk">{{ g.score != null ? i + 1 : "" }}</span><span class="pg-nm gname"><span class="clip" :title="g.key">{{ g.key }}</span></span><span class="role clip">{{ g.versions?.map((v) => "v" + v).join(", ") ?? "" }}</span>
                  <div class="pg-bar"><b :style="{ transform: scale(g.score) }" /></div>
                  <span class="pg-m sv">{{ g.score ?? "–" }}</span><span class="pg-m gr" :class="few(g.graded) ? 'few' : 'd'" :title="`${g.graded} of ${g.tasks} tasks graded`">{{ g.graded }}/{{ g.tasks }}</span><span class="pg-m d money">{{ money(g.costPerTask) }}</span>
                </div>
                <p v-if="!groups.length" class="empty">{{ kind === "brains" ? "No job from an identity has closed yet." : "Nothing scored here yet." }}</p>
              </template>
            </div>
          </section>

          <section class="sx-sec grow low" aria-label="Needs a look">
            <h2 class="sx-h" style="--th:0"><Icon name="triangle-alert" :size="14" />Needs a look<span class="grow" /><span class="nt">Lowest {{ low.length }}</span></h2>
            <div v-more class="sx-card fd">
              <div v-for="a in low" :key="a.agent" class="sx-r pg-l row">
                <span class="pg-rk" /><span class="pg-nm"><AgentRef :name="a.agent" /></span><span class="role">{{ a.role }}</span><span class="pg-mc"><span class="chip mono">{{ short(a.model) }}</span></span>
                <div class="pg-bar" :class="BAR[band(a.score!)]"><b :style="{ transform: scale(a.score) }" /></div>
                <span class="pg-m sv">{{ a.score }}</span><span class="pg-m gr" :class="few(a.graded) ? 'few' : 'd'" :title="`${a.graded} of ${a.tasks} tasks graded`">{{ a.graded }}/{{ a.tasks }}</span><span class="pg-m d money">{{ money(a.costPerTask) }}</span>
              </div>
              <p v-if="!low.length" class="empty">Nothing scored yet.</p>
            </div>
            <p class="sx-foot">{{ minNote }}</p>
          </section>
        </div>
      </div>
    </template>
  </section>
</template>

<style src="../next/pagekit/pgb.css"></style>
<style scoped>
.seg-w{width:330px}
.sc .two{grid-template-columns:minmax(0,5fr) minmax(0,8fr)}
/* the columns share the page height and scroll inside: the grid must be allowed to shrink below its content */
.sc .two{min-height:0}
.word{text-transform:capitalize}
.pg-bar.purple b{background:hsl(262 var(--an-hue-s) var(--an-hue-l))}
.habit{flex:none;width:96px;font-weight:500}.pc{width:40px}
.days{display:flex;gap:6px;height:64px}
.days>div{flex:1;min-width:0;display:flex;flex-direction:column;align-items:center;gap:4px;font:var(--an-font-sx-tag);color:var(--an-sx-soft)}
.days span{flex:1;width:100%;overflow:hidden;border-radius:4px;display:flex}
.days i{width:100%;border-radius:4px 4px 2px 2px;background:var(--an-sx-bar);opacity:.5;transform-origin:bottom;transition:transform var(--an-dur-bar) var(--an-ease-bar)}
.days .today{color:var(--an-ink);font-weight:700}.days .today i{opacity:1}
.mn{flex:none;width:96px;font-weight:600}
.sv{flex:none;width:24px;font-weight:700}
.bd{flex:none;width:36px;font:var(--an-font-sx-tag);color:var(--an-on)}.bd.warn{color:var(--an-pend)}.bd.bad{color:var(--an-bad)}
.gc{width:80px}.cost{width:92px}
.gs-h{min-height:0;padding-block:8px 0;border-bottom:0}.gs-t{flex:1;min-width:0;font:var(--an-font-sx-tag);color:var(--an-sx-soft)}
.gs-t::before{content:"";display:inline-block;width:8px;height:8px;margin-right:6px;border-radius:2px;background:var(--an-sx-bar)}.gs-t.auto::before{background:hsl(262 var(--an-hue-s) var(--an-hue-l))}
.gs-n{flex:none;width:24px;font-weight:700}
.gs-c{flex:none;width:44px}
.rr .mn{width:190px;overflow-wrap:anywhere}
.rr-v{flex:none;width:56px;font-weight:700}.fl-over{color:var(--an-bad)}
.rr-o{width:80px}.rr-n{width:64px}
.sx-col>.sx-sec.best{flex:3 1 0}.sx-col>.sx-sec.low{flex:2 1 0}.sx-col>.sx-sec.best.wide{flex-grow:6}
.best,.low{container-type:inline-size}
.pg-nm{width:200px}.gname{font-weight:600}
.role{flex:none;width:140px;overflow-wrap:anywhere;font:var(--an-font-sx-sub);color:var(--an-sx-soft)}
.pg-mc{width:92px}
.gr{width:44px}.gr.few{color:var(--an-pend)}.money{width:52px}
/* the trend table keeps its screen-reader rows absolutely placed: hold them inside this card */
.trend,.trend :deep(.tw){position:relative}
@container (max-width:700px){.role,.pg-mc{display:none}.pg-nm{width:170px}}
@container (max-width:480px){.money{display:none}.pg-nm{width:130px}}
@media (max-width:1179px){.sc .sx-col>.sx-sec.grow{flex:none}}
@media (max-width:760px){
  .seg-w{width:100%}
  .row{flex-wrap:wrap;gap:6px 10px;padding:10px 14px}
  .row .pg-rk{display:none}.row .pg-nm{width:auto;flex:1}
  .row .pg-bar{order:5;flex-basis:100%}
  .model{flex-wrap:wrap}.model .pg-bar{order:5;flex-basis:100%}.mn{flex:1}.bd{width:auto}
}
@media (prefers-reduced-motion:reduce){.days i{transition:none}}
</style>
