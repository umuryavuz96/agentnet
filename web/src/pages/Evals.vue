<script setup lang="ts">
// Evals (design file "Evals"): the fixed exam per brain (docs/internal/SPEC-brain-evals.md). Read only. Pick a brain: four tiles
// put the lessons arm against the base arm, then its frozen tasks (a row opens its steps), the pass rate and cost charts
// (the shaded band on the cost chart is the A/A noise around the first arm) and the whole-system estimate.
import BasePage from "../next/pagekit/BasePage.vue";
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { api } from "../ui/api";
import Icon from "../ui/Icon.vue";
import Seg from "../next/ui/Seg.vue";
import { ARM_TIME_HELP, armColumns, armLabel, armName, armTime, cell, cellNumbers, compare, current, lessonVerdict, examsOf, floors, money, pairArms, percent, plot, score, signed, verdict, type BrainEval, type Evals, type Exam } from "../next/pagekit/evals";
import { vMore } from "../next/pagekit/more";

const data = ref<Evals | null>(null), err = ref(""), loading = ref(true);
async function load() { try { data.value = await api<Evals>("v1/panel/evals"); err.value = ""; } catch (e) { err.value = (e as Error).message; } finally { loading.value = false; } }
onMounted(load);

const brains = computed(() => data.value?.brains ?? []);
const picked = ref<string | null>(null);
const brain = computed(() => (data.value ? current(data.value, picked.value) : null));
const exams = computed(() => (data.value && brain.value ? examsOf(data.value, brain.value.name) : []));
const tabs = computed(() => brains.value.map((b) => [b.name, `${b.name} ${data.value ? examsOf(data.value, b.name).length : 0}`] as const));
const cols = computed(() => (data.value && brain.value ? armColumns(data.value, brain.value.name) : []));
const cellOf = (task: string, arm: string) => (data.value && brain.value ? cell(data.value, brain.value.name, task, arm) : null);
const tries = computed(() => [...new Set((data.value?.grid ?? []).filter((c) => c.brain === brain.value?.name).map((c) => c.tries))]);
const meta = (e: Exam) => [e.project, `${e.checks} hidden check${e.checks === 1 ? "" : "s"}${e.proof ? " + proof" : ""}`].filter(Boolean).join(" · ");
const lessons = computed(() => brain.value?.lessons ?? []);
const open = ref<string[]>([]);
const toggle = (id: string) => { open.value = open.value.includes(id) ? open.value.filter((x) => x !== id) : [...open.value, id]; };
// ---- tiles ----
const sys = computed(() => data.value?.system);
const mine = computed(() => sys.value?.brains.find((p) => p.brain === brain.value?.name) ?? null);
const waiting = (b: BrainEval) => (b.smoke ? "Smoke only, no verdict" : !b.paired.ready ? "Waiting for paired runs" : "");
const effect = computed(() => { const b = brain.value; if (!b) return null; const v = b.paired.effect?.verdict; const w = waiting(b); return w ? { text: w, tone: "off" } : v ? { text: verdict(v), tone: v === "better" ? "" : v === "worse" ? "bad" : "off" } : null; });
const tiles = computed(() => {
  const c = brain.value ? compare(brain.value) : null;
  return ([["time", "Median time", "clock", 40], ["cost", "Median cost", "chart-line", 212], ["quality", "Quality", "circle-check", 262]] as const)
    .map(([k, title, icon, hue]) => ({ k, title, icon, hue, v: c?.[k] ?? null }));
});
const none = computed(() => { const b = brain.value; return !b ? "" : b.smoke ? "smoke only" : b.paired.ready ? "no measured runs yet" : `${b.paired.tasks} of ${b.paired.needed} paired tasks`; });
// ---- charts and the arm table ----
const arms = computed(() => (brain.value ? pairArms(brain.value) : []));
const allArms = computed(() => (brain.value && !brain.value.smoke ? brain.value.arms : []));
// The chart box follows its card, so its type stays one size on any width.
const W = ref(880), H = 180;
const ro = new ResizeObserver(([e]) => { if (e!.contentRect.width) W.value = Math.max(260, Math.round(e!.contentRect.width)); });
const watchBox = (el: unknown) => { if (el instanceof Element) ro.observe(el); };
onBeforeUnmount(() => ro.disconnect());
const charts = computed(() => {
  const a = arms.value, b = brain.value;
  if (!a.length || !b) return [];
  const labels = a.map(armLabel), max = Math.max(0.01, ...a.map((x) => x.costPerPassed ?? 0)) * 1.25;
  return [
    { key: "pass", title: "Pass rate", note: "", alt: `Pass rate of ${b.name} per arm`, top: "100%", zero: "0%", labels, p: plot(a.map((x) => x.passRate), labels, 1, percent, W.value, H) },
    { key: "cost", title: "Cost per passed task", note: b.noiseBand != null ? `Shaded band: A/A noise ±${Math.round(b.noiseBand * 100)}% cost` : "", alt: `Cost per passed task of ${b.name} per arm`, top: money(max), zero: "$0", labels, p: plot(a.map((x) => x.costPerPassed), labels, max, money, W.value, H, b.noiseBand) },
  ];
});
const colX = (i: number, n: number) => 48 + ((i + 0.5) * (W.value - 72)) / Math.max(1, n);
const line = (points: { x: number; y: number }[]) => points.map((q) => `${q.x.toFixed(1)},${q.y.toFixed(1)}`).join(" ");
</script>

<template>
  <BasePage class="ev" title="Evals">
    <template #actions>
<Seg v-if="tabs.length > 0" :items="tabs" :model-value="brain?.name ?? ''" label="Identity" @update:model-value="picked = String($event)" />
        <button type="button" class="sx-b ico" aria-label="Reload" title="Reload" @click="load"><Icon name="refresh-cw" :size="14" /></button>
    </template>
    <p v-if="loading" class="sx-foot">Loading evals…</p>
    <div v-else-if="err" class="sx-ban" role="alert"><Icon name="triangle-alert" :size="15" /><span>Could not load the evals: {{ err }}</span><i class="grow" /><button type="button" class="sx-b" @click="load">Retry</button></div>
    <div v-else-if="!brain" class="sx-card ev-none"><b>No exam run yet.</b><span>Run <code>bun scripts/evals/run.ts &lt;task&gt; --brain &lt;name&gt;</code> and the charts appear here.</span></div>
    <template v-else>
      <div class="sx-hero">
        <section class="sx-tile" style="--th:150" aria-label="Saved by lessons">
          <span class="t"><Icon name="dollar" :size="14" />Saved by lessons</span>
          <span class="n">{{ mine?.ready && !brain.smoke ? signed(mine.savedUsd) : "–" }}<small>{{ mine?.ready && !brain.smoke ? `over ${mine.jobs} real jobs` : none }}</small></span>
          <div class="f"><span v-if="effect" class="sx-st" :class="effect.tone">{{ effect.text }}</span><span v-if="brain.noiseBand != null">noise is ±{{ Math.round(brain.noiseBand * 100) }}%</span></div>
        </section>
        <section v-for="t in tiles" :key="t.k" class="sx-tile" :style="{ '--th': t.hue }" :aria-label="t.title">
          <span class="t"><Icon :name="t.icon" :size="14" />{{ t.title }}</span>
          <span class="n">{{ t.v?.n ?? "–" }}<small>{{ t.v?.was ?? none }}</small></span>
          <div class="f"><span v-if="t.v?.change" class="vch" :class="{ up: t.v.good === true, dn: t.v.good === false }">{{ t.v.change }}</span><span v-if="t.v?.noise">{{ t.v.noise }}</span></div>
        </section>
      </div>
      <div v-more class="sx-fill ev-body">
        <p v-if="brain.smoke" class="sx-foot">Only hand-seeded smoke tasks ran for this brain. They are too easy to separate arms, so there are no charts.</p>
        <p v-else-if="!brain.paired.ready" class="sx-foot">{{ brain.paired.tasks }} of {{ brain.paired.needed }} tasks have both a base and a lessons run. Charts appear from {{ brain.paired.needed }} paired tasks.</p>
        <section class="sx-sec" :aria-label="`${brain.name} exam`">
          <h2 class="sx-h" style="--th:307"><Icon name="flask" :size="14" />{{ brain.name }} exam<b class="cnt2">{{ exams.length }}</b><span v-if="brain.smoke" class="chip">smoke only</span><span v-if="brain.due?.due" class="sx-st warn" :title="brain.due.why"><Icon name="clock" :size="13" />batch due</span></h2>
          <p v-if="!exams.length" class="sx-foot">No frozen tasks yet.</p>
          <div v-else class="ev-exam" :style="{ '--arms': cols.length }">
            <div class="pg-colh ev-colh"><span class="grow">{{ cols.length ? `Passed tries${tries.length === 1 ? " out of " + tries[0] : ""}, then quality · time · cost` : "Frozen tasks" }}</span><span v-for="c in cols" :key="c.key" class="pg-arm" :title="c.key">{{ c.label }}</span></div>
            <ul class="sx-card">
              <li v-for="e in exams" :key="e.id">
                <component :is="e.steps.length ? 'button' : 'div'" :type="e.steps.length ? 'button' : undefined" class="sx-r pg-r ev-r" :class="{ tab: e.steps.length }" :aria-expanded="e.steps.length ? open.includes(e.id) : undefined" @click="e.steps.length && toggle(e.id)">
                  <span class="tx">
                    <span class="k"><span class="ev-id" :title="e.id">{{ e.id }}</span><span class="chip">{{ e.kind }}</span><span class="ev-meta">{{ meta(e) }}</span><Icon v-if="e.steps.length" name="chevron-down" :size="13" class="ev-chev" /></span>
                    <span class="s">{{ e.what }}</span>
                  </span>
                  <span v-if="cols.length" class="sx-v">
                    <span v-for="c in cols" :key="c.key" class="pg-arm" role="img" :aria-label="cellOf(e.id, c.key) ? `${c.label}: ${cellOf(e.id, c.key)!.pass} of ${cellOf(e.id, c.key)!.tries} passed, ${cellNumbers(cellOf(e.id, c.key)!)}` : `${c.label}: no run`">
                      <small class="ev-arm">{{ c.label }}</small>
                      <template v-if="cellOf(e.id, c.key)">
                        <span v-if="cellOf(e.id, c.key)!.tries <= 5" class="pg-pips"><i v-for="n in cellOf(e.id, c.key)!.tries" :key="n" :class="n <= cellOf(e.id, c.key)!.pass ? 'y' : 'n'" /></span>
                        <span v-else>{{ cellOf(e.id, c.key)!.pass }}/{{ cellOf(e.id, c.key)!.tries }}</span>{{ cellNumbers(cellOf(e.id, c.key)!) }}
                      </template>
                      <template v-else>–</template>
                    </span>
                  </span>
                </component>
                <ol v-if="open.includes(e.id)" class="ev-steps"><li v-for="(st, i) in e.steps" :key="i">{{ st }}</li></ol>
              </li>
            </ul>
          </div>
        </section>
        <section class="sx-sec" :aria-label="`${brain.name} lessons`">
          <h2 class="sx-h" style="--th:40"><Icon name="layers" :size="14" />Lessons<b class="cnt2">{{ lessons.length }}</b><i class="grow" /><span v-if="brain.due" class="ev-hint">{{ brain.due.why }}</span></h2>
          <p v-if="!lessons.length" class="sx-foot">No lessons in this identity yet.</p>
          <ul v-else class="sx-card">
            <li v-for="l in lessons" :key="l.id" class="sx-r ev-l">
              <span class="tx">
                <span class="k"><span class="chip">{{ l.theme }}</span><span class="chip">{{ l.status }}</span><span class="ev-meta">{{ l.origin ? `from ${l.origin}` : "origin project unknown" }}</span></span>
                <span class="s">{{ l.text }}</span>
              </span>
              <span class="sx-v ev-lv"><b>{{ lessonVerdict(l.verdict) }}</b><span class="ev-meta">{{ l.why }}</span></span>
            </li>
          </ul>
        </section>
        <section v-if="charts.length" class="sx-sec" aria-label="Base against lessons">
          <h2 class="sx-h" style="--th:212"><Icon name="chart-line" :size="14" />Base against lessons<i class="grow" /><span class="ev-hint">{{ brain.paired.tasks }} paired tasks</span></h2>
          <div class="ev-charts">
            <figure v-for="c in charts" :key="c.key" class="sx-card">
              <figcaption>{{ c.title }}<small v-if="c.note">{{ c.note }}</small></figcaption>
              <div :ref="watchBox">
                <svg :viewBox="`0 0 ${W} ${H}`" role="img" :aria-label="`${c.alt}: ${c.p.points.map((q) => q.label + ' ' + q.text).join(', ')}`">
                  <rect v-if="c.p.band" class="bd" x="48" :width="W - 56" :y="c.p.band.y" :height="c.p.band.h" rx="4" />
                  <line class="gl" x1="48" :x2="W - 8" y1="18" y2="18" /><line class="gl" x1="48" :x2="W - 8" :y1="H - 18" :y2="H - 18" />
                  <text x="42" y="22" text-anchor="end">{{ c.top }}</text><text x="42" :y="H - 14" text-anchor="end">{{ c.zero }}</text>
                  <polyline class="ln" :points="line(c.p.points)" />
                  <g v-for="(q, i) in c.p.points" :key="i"><circle :cx="q.x" :cy="q.y" r="5" /><text class="val" :x="q.x + 10" :y="q.y - 8">{{ q.text }}</text></g>
                  <text v-for="(l, i) in c.labels" :key="'l' + i" :x="colX(i, c.labels.length)" :y="H - 2" text-anchor="middle">{{ l }}</text>
                </svg>
              </div>
            </figure>
          </div>
        </section>
        <section v-if="allArms.length" class="sx-sec" aria-label="Arms">
          <h2 class="sx-h" style="--th:262"><Icon name="layers" :size="14" />Time, cost and quality per arm<i class="grow" /><span v-if="floors(brain.paired.effect)" class="ev-hint">{{ floors(brain.paired.effect) }}</span></h2>
          <div class="sx-card ev-tbw">
            <table class="ev-tb">
              <thead><tr><th>Arm</th><th :title="ARM_TIME_HELP">Median time</th><th>Median cost</th><th>Quality</th><th>Finished</th><th>Tasks</th><th>Tries</th><th>Pass</th><th>All repeats</th><th>$ / passed</th></tr></thead>
              <tbody><tr v-for="a in allArms" :key="`${a.version}|${a.lessons}|${a.arm}`"><th scope="row">{{ armName(a, allArms) }}</th><td>{{ armTime(a) }}</td><td>{{ money(a.medianCost) }}</td><td>{{ score(a.meanQuality) }}</td><td>{{ a.measured ? `${a.finished}/${a.measured}` : "–" }}</td><td>{{ a.tasks }}</td><td>{{ a.tries }}</td><td>{{ percent(a.passRate) }}</td><td>{{ percent(a.reliability) }}</td><td>{{ money(a.costPerPassed) }}</td></tr></tbody>
            </table>
          </div>
        </section>
        <section v-if="sys && sys.brains.length" class="sx-sec" aria-label="Whole system">
          <h2 class="sx-h" style="--th:150"><Icon name="layers" :size="14" />Whole system<b class="cnt2">{{ sys.brains.length }} {{ sys.brains.length === 1 ? "brain" : "brains" }} with a real exam</b><i class="grow" /><span class="ev-hint">{{ brains.length }} {{ brains.length === 1 ? "brain" : "brains" }} examined</span></h2>
          <ul class="sx-card">
            <li v-for="p in sys.brains" :key="p.brain" class="sx-r"><span><span class="k">{{ p.brain }}</span><span class="s">USD per passed try, base vs lessons</span></span>
              <span class="sx-v"><span v-if="p.ready" class="mono">{{ money(p.baseUsd) }} vs {{ money(p.lessonsUsd) }}</span><span v-else>waiting for paired runs</span><span class="ev-sv">{{ p.ready ? `saved ${signed(p.savedUsd)} over ${p.jobs} real jobs` : `${p.pairedTasks} of ${p.needed} paired tasks` }}</span></span></li>
            <li class="sx-r"><span><span class="k">Saved so far (estimate)</span><span class="s">{{ sys.basis }}.</span></span><span class="sx-v"><span class="mono">{{ sys.savedUsdEstimate == null ? "waiting for paired runs" : signed(sys.savedUsdEstimate) }}</span></span></li>
          </ul>
        </section>
        <p v-else class="sx-foot">{{ brains.length }} {{ brains.length === 1 ? "brain" : "brains" }} examined</p>
      </div>
    </template>
  </BasePage>
</template>

<style scoped>
.fp{flex:1;min-width:0;min-height:0}
p,ul,ol,figure{margin:0;padding:0}ul{list-style:none}
button:focus-visible{outline:2px solid var(--an-sel);outline-offset:-2px}
code{font:var(--an-font-sx-mono);color:var(--an-ink)}
.sx-tile{margin:0}
.vch{display:inline-flex;align-items:center;height:21px;padding:0 7px;border-radius:6px;font:var(--an-font-chip);font-weight:650;white-space:nowrap;color:var(--an-bg);background:color-mix(in srgb,var(--an-ink) 80%,var(--an-bg))}
.vch.up{color:color-mix(in srgb,var(--an-on) 40%,var(--an-bg))}.vch.dn{color:color-mix(in srgb,var(--an-bad) 65%,var(--an-bg))}
.ev-none{align-items:center;gap:8px;padding:48px 20px;text-align:center;font:var(--an-font-sx-v);color:var(--an-sx-soft)}.ev-none b{color:var(--an-ink)}
.ev-body{flex:1;min-width:0;display:flex;flex-direction:column;gap:16px}
.ev-body>*{flex:none}
.ev-hint{font:var(--an-font-sx-tag)}
.ev-colh{padding-right:12px}
/* the task column keeps 320px; arm columns shrink to 150px, then the exam table scrolls inside its own box (AGENT-993) */
.ev-exam{display:flex;flex-direction:column;gap:8px;min-width:0;overflow-x:auto}
.ev-exam>*{flex:none;min-width:calc(348px + var(--arms) * 162px)}
.ev-colh .grow,.ev-r>.tx{flex:1 1 0;min-width:320px}
.ev-r.pg-r .sx-v{flex:0 1 auto}
li+li>.ev-r{border-top:1px solid var(--an-sx-rule)}
.ev-r{width:100%;border-radius:0}
.ev-r.sx-r::before{display:none}
li:first-child>.ev-r{border-radius:16px 16px 0 0}li:last-child>.ev-r:last-child{border-radius:0 0 16px 16px}
.ev-r .k{flex-wrap:wrap;white-space:normal}
.ev-id{min-width:0;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ev-meta{font:var(--an-font-sx-tag);color:var(--an-sx-soft)}
.ev-r .s{white-space:normal;overflow-wrap:break-word}
.ev-chev{color:var(--an-sx-soft);transition:transform var(--an-dur-hover)}.ev-r[aria-expanded="true"] .ev-chev{transform:rotate(180deg)}
.ev-arm{display:none}
.ev-colh .pg-arm,.ev-r .pg-arm{flex:0 1 236px;width:236px;min-width:150px;flex-wrap:wrap}
.ev-steps{padding:4px 16px 12px 34px;font:var(--an-font-sx-v);color:var(--an-sx-soft2)}.ev-steps li{padding:2px 0}
.ev-charts{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}
figure.sx-card{gap:8px;padding:14px 16px 10px}
figcaption{display:flex;flex-wrap:wrap;justify-content:space-between;gap:4px 12px;font:var(--an-font-sx-h)}
figcaption small{font:var(--an-font-sx-tag);color:var(--an-sx-soft)}
figure svg{display:block;width:100%;height:auto;overflow:visible}
figure text{font:var(--an-font-sx-tag);fill:var(--an-sx-soft)}
figure text.val{font-weight:600;fill:var(--an-ink)}
.gl{stroke:var(--an-sx-rule);stroke-width:1}
.ln{fill:none;stroke:var(--an-ink-20);stroke-width:2}
figure circle{fill:var(--an-sel)}
.bd{fill:var(--an-sx-fill)}
.ev-tbw{overflow-x:auto}
.ev-tb{width:100%;border-collapse:collapse;font:var(--an-font-sx-v)}
.ev-tb th,.ev-tb td{padding:9px 16px;text-align:left;white-space:nowrap}
.ev-tb thead th{font:var(--an-font-sx-tag);color:var(--an-sx-soft)}
.ev-tb tbody tr{border-top:1px solid var(--an-sx-rule)}
.ev-tb tbody th{font:var(--an-font-sx-kb)}
.ev-l>span:first-child{min-width:0}
.ev-sv{min-width:220px;text-align:right}
.ev-l .s{white-space:normal}
.ev-l .k{display:flex;flex-wrap:wrap;align-items:center;gap:6px 8px;white-space:normal}
.ev-lv{flex-direction:column;align-items:flex-end;gap:2px;width:340px;flex:none;text-align:right;white-space:normal}
@media (max-width:1100px){.ev-charts{grid-template-columns:minmax(0,1fr)}}
@media (max-width:760px){
  .ev-body{flex:none}
  .ev-colh .pg-arm{display:none}
  .ev-exam>*{min-width:0}
  .ev-colh .grow,.ev-r>.tx{flex:none;min-width:0}
  .ev-r{flex-direction:column;align-items:stretch;gap:8px;padding:10px 12px}
  .ev-r .sx-v{flex-direction:column;align-items:stretch;gap:4px;margin:0}
  .ev-r .pg-arm{flex:none;width:auto;min-width:0}
  .ev-arm{display:block;width:96px;font:var(--an-font-sx-tag);color:var(--an-sx-soft)}
  .ev-sv{min-width:0;text-align:left}
  .ev-l{flex-direction:column;align-items:stretch;gap:6px}
  .ev-lv{width:auto;align-items:flex-start;text-align:left}
  .sx-ban .sx-b,.sx .sx-b.ico{min-width:44px}
}
@media (prefers-reduced-motion:reduce){.ev-chev{transition:none}}
</style>
