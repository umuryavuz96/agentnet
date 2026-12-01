<script setup lang="ts">
// Lines (design file artboard "Lines"; docs/internal/one-folder/SPEC-step8b-picks.md): every agent line in two columns, by
// role or best first, with its version, status, role, baseline, last reward, jobs and last pick.
// Opening a line puts its detail in a panel next to the list (it pushes the list, never covers it;
// on a phone a half sheet with no backdrop): versions with the upgrade text in full, the baseline chart, picks, and proposals.
// Proposals and their approve / reject buttons exist only for root (the detail says `root`). Data: GET v1/panel/lines (every 30 s)
// and v1/panel/lines/<line>; writes: POST v1/panel/lines/proposals/<id>/approve|reject.
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import Icon from "../ui/Icon.vue";
import Skel from "../ui/Skel.vue";
import Seg from "../next/ui/Seg.vue";
import AgentRef from "../next/pagekit/AgentRef.vue";
import { baselineTone, halves, ordered, ORDERS, roleNote, statusTone, type Order } from "../next/pagekit/lines";
import { vMore } from "../next/pagekit/more";
import { api, toast } from "../ui/api";
import { route, toHash } from "../router";
import { agoMs, chartGeom, checkText, kb, nearest, pickShare, PSTATUS, r1, SCOPE, STATUS, VSTATUS, type LineDetail, type LineRow, type LinesList, type Proposal } from "../lines";

const list = ref<LinesList | null>(null);
const err = ref("");
const loading = ref(false);
const slow = ref(false);
let slowT: ReturnType<typeof setTimeout> | undefined;
async function load() {
  if (loading.value) return;
  loading.value = true; slowT = setTimeout(() => { slow.value = true; }, 15000);
  try { list.value = await api<LinesList>("v1/panel/lines"); err.value = ""; }
  catch (e) { err.value = (e as Error).message; }
  finally { loading.value = false; slow.value = false; clearTimeout(slowT); }
}
const off = computed(() => list.value?.on === false);
const roles = computed(() => new Set((list.value?.lines ?? []).map((l) => l.role)).size);
const order = ref<Order>("role");
const rows = computed(() => ordered(list.value?.lines ?? [], order.value));
const cols = computed(() => halves(rows.value));
/** By role, the first line of a role with several says how many are live and the best baseline. */
const roleNotes = computed(() => {
  const l = list.value?.lines ?? [], out = new Map<string, string>();
  if (order.value !== "role") return out;
  const first = new Map<string, string>(), n = new Map<string, number>();
  for (const r of rows.value) { if (!first.has(r.role)) first.set(r.role, r.line); n.set(r.role, (n.get(r.role) ?? 0) + 1); }
  for (const [role, line] of first) if (n.get(role)! > 1) out.set(line, roleNote(l, role));
  return out;
});
const picked = (t: number | null | undefined) => agoMs(t).replace(/ ago$/, "");
const jobs = (n: number) => `${n} ${n === 1 ? "job" : "jobs"}`;
const scale = (b: number | null | undefined) => `scaleX(${Math.min(1, Math.max(0, (b ?? 0) / 5))})`;
const STC: Record<string, string> = { kept: "ok", reverted: "", pending: "info", approved: "ok", rejected: "" };
const wrap = ref<HTMLElement | null>(null);
/** The open line stays in sight when the list narrows for its panel, and when the address opens one. */
const reveal = () => void nextTick(() => wrap.value?.querySelector(".sx-r.cur")?.scrollIntoView({ block: "nearest" }));
const counts = computed(() => { const l = list.value?.lines ?? []; return { all: l.length, live: l.filter((x) => x.status !== "retired").length, probation: l.filter((x) => x.status === "probation").length }; });

// ---------- selection (in the URL: #/lines?line=<name>) ----------
const sel = computed(() => route.value.page === "lines" ? route.value.query.line ?? "" : "");
function open(line: string) {
  const query = line ? { ...route.value.query, line } : (({ line: _l, ...q }) => q)(route.value.query);
  history.replaceState(null, "", toHash({ page: "lines", query }));
  route.value = { page: "lines", query };
}
const detail = ref<LineDetail | null>(null);
const dErr = ref("");
const dLoading = ref(false);
let dReq = 0;
async function loadDetail(quiet = false) {
  const name = sel.value; if (!name) { detail.value = null; return; }
  const n = ++dReq; if (!quiet) dLoading.value = true;
  try { const d = await api<LineDetail>(`v1/panel/lines/${encodeURIComponent(name)}`); if (n === dReq) { detail.value = d; dErr.value = ""; } }
  catch (e) { if (n === dReq) dErr.value = (e as Error).message; }
  finally { if (n === dReq) dLoading.value = false; }
}
const tab = ref<"versions" | "picks" | "proposals">("versions");
const head = ref<HTMLElement | null>(null);
watch(sel, (s, was) => {
  dErr.value = "";
  if (!s) { detail.value = null; return; }
  reveal();
  if (!was) { tab.value = "versions"; void nextTick(() => head.value?.focus({ preventScroll: true })); }
  void loadDetail();
});
const row = computed<LineRow | null>(() => list.value?.lines.find((l) => l.line === sel.value) ?? null);
const d = computed(() => (detail.value && detail.value.name === sel.value ? detail.value : null));
const versions = computed(() => [...(d.value?.versions ?? [])].reverse());
const pending = computed(() => (d.value?.proposals ?? []).filter((p) => p.status === "pending").length);
const share = computed(() => pickShare(d.value?.picks ?? [], sel.value));
const count = (label: string, n: number) => (n ? `${label} ${n}` : label);
const TABS = computed(() => [["versions", count("Versions", d.value?.versions.length ?? 0)], ["picks", count("Picks", d.value?.picks.length ?? 0)], ...(d.value?.root ? [["proposals", count("Proposals", pending.value)] as const] : [])] as readonly (readonly ["versions" | "picks" | "proposals", string])[]);
watch(() => !!list.value, (ready) => { if (ready && sel.value) reveal(); });
watch(() => d.value?.root, (r) => { if (r === false && tab.value === "proposals") tab.value = "versions"; });

// ---------- chart (one line: baseline; dots: each job's reward). Fixed 1-5 scale. ----------
const box = ref<HTMLElement | null>(null);
const cw = ref(360);
let ro: ResizeObserver | undefined;
watch(box, (el) => { ro?.disconnect(); if (el) { ro = new ResizeObserver(([e]) => { cw.value = Math.max(200, Math.round(e.contentRect.width)); }); ro.observe(el); } });
const series = computed(() => d.value?.baselineSeries ?? []);
const g = computed(() => chartGeom(series.value, cw.value, 150));
const hover = ref(-1);
function onMove(e: PointerEvent) { const r = (e.currentTarget as SVGElement).getBoundingClientRect(); hover.value = nearest(g.value.xs, e.clientX - r.left); }
const hp = computed(() => (hover.value >= 0 ? series.value[hover.value] ?? null : null));
const day = (t: number) => new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short" });

// ---------- proposals (root) ----------
const into = ref<Record<string, "line" | "base">>({});
const owner = ref<Record<string, boolean>>({});
const rejecting = ref<Record<string, boolean>>({});
const reason = ref<Record<string, string>>({});
const busy = ref("");
const pErr = ref<Record<string, string>>({});
async function decide(p: Proposal, op: "approve" | "reject") {
  if (busy.value) return;
  const body = op === "reject" ? { reason: (reason.value[p.id] ?? "").trim() } : p.kind === "skill" ? { into: into.value[p.id] ?? "line" } : p.ownerOnly ? { owner: !!owner.value[p.id] } : {};
  busy.value = p.id; pErr.value = { ...pErr.value, [p.id]: "" };
  try {
    await api(`v1/panel/lines/proposals/${encodeURIComponent(p.id)}/${op}`, { body });
    toast(op === "approve" ? `Approved ${p.name ?? "the rule"}` : `Rejected ${p.name ?? "the rule"}`);
    rejecting.value = { ...rejecting.value, [p.id]: false };
    await loadDetail(true);
  } catch (e) { pErr.value = { ...pErr.value, [p.id]: (e as Error).message }; }
  finally { busy.value = ""; }
}

// ---------- life ----------
const phone = ref(false);
const mq = matchMedia("(max-width:760px)");
const onMq = () => { phone.value = mq.matches; };
const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && sel.value && !(e.target as HTMLElement)?.closest?.("input,textarea")) open(""); };
let timer: ReturnType<typeof setInterval> | undefined;
onMounted(() => {
  onMq(); mq.addEventListener("change", onMq); addEventListener("keydown", onKey);
  void load(); if (sel.value) void loadDetail();
  timer = setInterval(() => { void load(); if (sel.value) void loadDetail(true); }, 30_000);
});
onBeforeUnmount(() => { clearInterval(timer); clearTimeout(slowT); ro?.disconnect(); mq.removeEventListener("change", onMq); removeEventListener("keydown", onKey); });
</script>

<template>
  <section class="page fp sx pgb ln" aria-label="Lines">
    <div class="sx-top"><h1>Lines</h1>
      <span v-if="list && !off && counts.all" class="sum"><b class="num">{{ counts.live }}</b> live of <b class="num">{{ counts.all }}</b> lines · <b class="num">{{ roles }}</b> roles<template v-if="counts.probation"> · <b class="num">{{ counts.probation }}</b> on probation</template></span>
      <div class="acts">
        <span v-if="loading && list" class="upd" role="status"><Icon name="loader" :size="14" class="spin" />Updating</span>
        <Seg v-if="list && !off && counts.all" v-model="order" :items="ORDERS" fill label="Order" class="seg-w" />
      </div>
    </div>

    <div v-if="!list && !err" class="sx-card state" role="status"><Skel :lines="4" /><p>{{ slow ? "Loading the lines is taking longer than usual." : "Loading lines…" }}</p></div>
    <div v-else-if="!list && err" class="sx-card state" role="alert">
      <h2 class="sx-h" style="--th:0"><Icon name="triangle-alert" :size="14" />Could not load the lines</h2>
      <p>The server said: {{ err }}. Nothing was changed.</p>
      <button type="button" class="sx-b" @click="load"><Icon name="rotate-ccw" :size="14" />Try again</button>
    </div>
    <div v-else-if="off" class="sx-card state">
      <h2 class="sx-h"><Icon name="circle-stop" :size="14" />Lines are off on this server</h2>
      <p>A line keeps one agent name's upgrades, rewards and picks from one generation to the next. Start the service with <code>AGENTNET_LINES=1</code> to turn lines on.</p>
    </div>
    <div v-else-if="list && !list.lines.length" class="sx-card state">
      <h2 class="sx-h"><Icon name="layers" :size="14" />No lines yet</h2>
      <p>A line starts the first time an agent is spawned with lines on. Its versions, rewards and picks show up here after its first graded job.</p>
    </div>

    <template v-else-if="list">
      <div v-if="err" class="sx-ban" role="status"><Icon name="triangle-alert" :size="16" /><p>Could not update ({{ err }}). Showing the last list.</p></div>
      <div ref="wrap" class="wrap" :class="{ 'sx-split': !!sel }">
        <div v-more class="lst fd" :class="{ pad: phone && !!sel }">
          <div class="cols">
            <div v-for="(col, c) in cols" :key="c" class="sx-card">
              <button v-for="l in col" :key="l.line" type="button" class="sx-r pg-l tab row" :class="{ cur: sel === l.line, ret: l.status === 'retired' }" :aria-pressed="sel === l.line" :title="`Baseline ${r1(l.baseline)}, last reward ${r1(l.lastReward)}, ${jobs(l.jobs)}, last pick ${agoMs(l.lastPick)}`" @click="open(sel === l.line ? '' : l.line)">
                <span class="pg-nm"><AgentRef :name="l.line" flat /></span>
                <span class="chip ver-n">v{{ l.current }}</span>
                <span class="status"><span class="stc" :class="statusTone(l.status)">{{ STATUS[l.status].label }}</span></span>
                <span class="grow role">{{ l.role }}<template v-if="l.parent"> · from {{ l.parent }}</template><template v-if="roleNotes.has(l.line)"> · {{ roleNotes.get(l.line) }}</template></span>
                <span class="base"><span class="pg-bar" :class="baselineTone(l.baseline)"><b :style="{ transform: scale(l.baseline) }" /></span></span>
                <span class="pg-m bv" :aria-label="`baseline ${r1(l.baseline)}`">{{ r1(l.baseline) }}</span>
                <span class="pg-m d last">last {{ r1(l.lastReward) }}</span>
                <span class="pg-m d jp">{{ jobs(l.jobs) }} · {{ picked(l.lastPick) }}</span>
              </button>
            </div>
          </div>
        </div>

        <Transition name="dp">
        <aside v-if="sel" class="sx-det dp" :class="{ sheet: phone }" :aria-label="`Line ${sel}`">
          <div v-if="phone" class="grab" aria-hidden="true" />
          <header class="dh">
            <div class="tt"><h3 ref="head" tabindex="-1">{{ sel }}</h3>
              <span v-if="row" class="stc" :class="statusTone(row.status)">{{ STATUS[row.status].label }}</span></div>
            <button type="button" class="sx-b ico x" aria-label="Close the line" @click="open('')"><Icon name="x" :size="16" /></button>
          </header>

          <div v-if="!d && dErr" class="pb" role="alert"><p class="rule">Could not load {{ sel }}: {{ dErr }}.</p><button type="button" class="sx-b" @click="loadDetail()"><Icon name="rotate-ccw" :size="15" />Try again</button></div>
          <div v-else-if="!d" class="pb"><Skel :lines="6" /></div>
          <div v-else class="pbody" :class="{ dim: dLoading }">
            <dl class="pg-stats">
              <span><dt>Baseline</dt><dd class="num">{{ r1(d.line.baseline) }}</dd></span>
              <span><dt>Version</dt><dd class="num">v{{ d.line.current }}</dd></span>
              <span><dt>Jobs</dt><dd class="num">{{ series.length }}</dd></span>
            </dl>
            <dl class="sx-card">
              <div class="sx-r pg-l"><dt>Role</dt><dd class="sx-v">{{ d.line.role }}</dd></div>
              <div v-if="d.line.parent" class="sx-r pg-l"><dt>Forked from</dt><dd class="sx-v">{{ d.line.parent }}<template v-if="d.line.parentVersion"> v{{ d.line.parentVersion }}</template></dd></div>
            </dl>

            <section class="chart" aria-label="Baseline over time">
              <p class="lbl">Baseline over time<span class="grow" /><span class="key"><i class="kl" />Baseline<i class="kd" />Job reward</span></p>
              <div ref="box" class="cbox">
                <p v-if="!series.length" class="rule">No graded jobs yet: the chart starts after the first one.</p>
                <template v-else>
                  <svg :width="g.w" :height="g.h" role="img" :aria-label="`Baseline of ${sel} over ${series.length} jobs, now ${r1(d.line.baseline)} of 5`" @pointermove="onMove" @pointerleave="hover = -1">
                    <g class="ax"><template v-for="t in g.ticks" :key="t"><line :x1="g.x0" :x2="g.x1" :y1="g.yOf(t)" :y2="g.yOf(t)" /><text :x="g.x0 - 8" :y="g.yOf(t) + 4" text-anchor="end">{{ t }}</text></template></g>
                    <text class="axl" :x="g.x0" :y="g.h - 4">gen {{ series[0].gen }} · {{ day(series[0].at) }}</text>
                    <text v-if="series.length > 1" class="axl" :x="g.x1" :y="g.h - 4" text-anchor="end">gen {{ series[series.length - 1].gen }} · {{ day(series[series.length - 1].at) }}</text>
                    <line v-if="hp" class="xh" :x1="g.xs[hover]" :x2="g.xs[hover]" :y1="g.y1" :y2="g.y0" />
                    <circle v-for="(p, i) in series" :key="'r' + i" class="dot" :cx="g.xs[i]" :cy="g.yOf(p.reward)" r="4" />
                    <path class="bl" :d="g.path" />
                    <circle v-if="hp && hp.baseline != null" class="hb" :cx="g.xs[hover]" :cy="g.yOf(hp.baseline)" r="5" />
                  </svg>
                  <div v-if="hp" class="tip" :style="{ left: Math.min(Math.max(g.xs[hover], 90), g.w - 90) + 'px', top: (Math.min(g.yOf(hp.reward), g.yOf(hp.baseline ?? hp.reward)) < g.h / 2 ? g.y0 - 46 : 0) + 'px' }" role="status">
                    <b>Gen {{ hp.gen }}</b> · {{ day(hp.at) }}<br />Reward <b class="num">{{ r1(hp.reward) }}</b> · baseline <b class="num">{{ r1(hp.baseline) }}</b>
                  </div>
                </template>
              </div>
              <table class="sr-only"><caption>Baseline per job</caption><thead><tr><th>Gen</th><th>Reward</th><th>Baseline</th></tr></thead>
                <tbody><tr v-for="p in series" :key="p.gen + '-' + p.job"><td>{{ p.gen }}</td><td>{{ r1(p.reward) }}</td><td>{{ r1(p.baseline) }}</td></tr></tbody></table>
            </section>

            <Seg v-model="tab" :items="TABS" fill label="Line detail" />

            <div v-show="tab === 'versions'" class="tl" role="tabpanel" aria-label="Versions">
              <p v-if="!versions.length" class="rule">No upgrades yet. Each generation proposes one; it shows here with its reward once the job is graded.</p>
              <article v-for="v in versions" :key="v.gen" class="ver" :class="v.status">
                <div class="vh"><b>v{{ v.version }}</b><span class="mut">gen {{ v.gen }} · {{ SCOPE[v.scope] ?? v.scope }}</span><span class="grow" />
                  <span class="stc" :class="STC[v.status]">{{ VSTATUS[v.status].label }}</span></div>
                <p class="txt">{{ v.text }}</p>
                <p class="mut sm">Check: {{ checkText(v.check) }}</p>
                <div class="vf"><span>Reward <b class="num">{{ r1(v.reward) }}</b></span><span>Baseline then <b class="num">{{ r1(v.baseline) }}</b></span><span v-if="v.adherence != null">{{ v.adherence ? "Followed" : "Not followed" }}</span></div>
                <p v-if="v.lesson" class="mut sm">Lesson: {{ v.lesson }}</p>
              </article>
            </div>

            <div v-show="tab === 'picks'" class="tl" role="tabpanel" aria-label="Picks">
              <p v-if="!d.picks.length" class="rule">Not picked yet. Picks start once lines of this role have 5 graded jobs each.</p>
              <template v-else>
                <p class="rule">Chosen in <b class="num">{{ share.chosen }}</b> of the last <b class="num">{{ share.total }}</b> picks it was in<template v-if="share.fallback"> (<b class="num">{{ share.fallback }}</b> fell back to the rubric)</template>.</p>
                <div v-for="p in d.picks" :key="p.id" class="pick" :class="{ me: p.chosen === sel }">
                  <span class="mut num">{{ agoMs(p.ts) }}</span>
                  <span><template v-if="p.fallback">Rubric fallback</template><template v-else>{{ p.chosen === sel ? "Chosen" : `${p.chosen} chosen` }}</template></span>
                  <span class="r num" :title="'This line\'s share of the draws'">{{ p.p == null ? "–" : Math.round(p.p * 100) + "%" }}</span>
                </div>
              </template>
            </div>

            <div v-if="d.root" v-show="tab === 'proposals'" class="tl" role="tabpanel" aria-label="Proposals">
              <p v-if="!d.proposals?.length" class="rule">No proposals from this line. An agent can propose a skill or a rule after a job with reward 4 or more.</p>
              <article v-for="p in d.proposals" :key="p.id" class="ver prop">
                <div class="vh"><b>{{ p.kind === "skill" ? p.name : p.target === "house" ? "House rule" : "Line rule" }}</b><span class="mut">{{ p.kind }} · gen {{ p.gen }} · {{ agoMs(p.created) }}</span><span class="grow" />
                  <span class="stc" :class="p.status === 'pending' ? 'warn' : STC[p.status]">{{ PSTATUS[p.status].label }}</span></div>
                <p class="txt">{{ p.kind === "skill" ? p.summary : p.text }}</p>
                <ul v-if="p.files?.length" class="files"><li v-for="f in p.files" :key="f.path"><code>{{ f.path }}</code><span class="mut num">{{ kb(f.bytes) }}</span></li></ul>
                <p v-if="p.ownerOnly" class="mut sm"><Icon name="lock" :size="13" /> Owner only: forward it to the owner and approve only on their word.</p>
                <p v-if="p.status === 'rejected' && p.reason" class="mut sm">Reason: {{ p.reason }}</p>
                <p v-if="p.status === 'approved' && p.applied" class="mut sm">Applied to {{ p.applied }}</p>
                <div v-if="p.status === 'pending'" class="act">
                  <div v-if="p.kind === 'skill'" class="into" role="radiogroup" aria-label="Approve into">
                    <button v-for="[k, l] in [['line', 'This line'], ['base', 'Every agent']] as const" :key="k" type="button" role="radio" :aria-checked="(into[p.id] ?? 'line') === k" :class="['sx-b', { pri: (into[p.id] ?? 'line') === k }]" @click="into = { ...into, [p.id]: k }">{{ l }}</button>
                  </div>
                  <label v-if="p.ownerOnly" class="ck"><input v-model="owner[p.id]" type="checkbox" />The owner said yes</label>
                  <span class="btns">
                    <button type="button" class="sx-b" :disabled="!!busy" :aria-expanded="!!rejecting[p.id]" @click="rejecting = { ...rejecting, [p.id]: !rejecting[p.id] }">Reject</button>
                    <button type="button" class="sx-b pri" :disabled="!!busy || (p.ownerOnly && !owner[p.id])" @click="decide(p, 'approve')"><Icon v-if="busy === p.id" name="loader" :size="15" class="spin" />Approve</button>
                  </span>
                </div>
                <div class="rj" :class="{ shut: !(p.status === 'pending' && rejecting[p.id]) }">
                  <div><form class="rjf" @submit.prevent="decide(p, 'reject')">
                    <label :for="'rj-' + p.id">Why reject it? The agent's line sees this.</label>
                    <div class="rjr"><input :id="'rj-' + p.id" v-model="reason[p.id]" class="sx-in" type="text" maxlength="200" autocomplete="off" /><button type="submit" class="sx-b dng" :disabled="!!busy || !(reason[p.id] ?? '').trim()">Confirm reject</button></div>
                  </form></div>
                </div>
                <p v-if="pErr[p.id]" class="rule warn" role="alert">{{ pErr[p.id] }}</p>
              </article>
            </div>
          </div>
        </aside>
      </Transition>
      </div>
    </template>
  </section>
</template>

<style src="../next/pagekit/pgb.css"></style>
<style scoped>
.sum{overflow:hidden;font:var(--an-font-sx-sub);color:var(--an-muted);white-space:nowrap;text-overflow:ellipsis;min-width:0}.sum b{color:var(--an-ink)}
.seg-w{width:200px}
.upd{display:inline-flex;align-items:center;gap:6px;font:var(--an-font-sx-sub);color:var(--an-muted)}
.spin{animation:rot 1s linear infinite}@keyframes rot{to{transform:rotate(360deg)}}
.state{align-items:flex-start;gap:12px;padding:16px;font:var(--an-font-sx-v);color:var(--an-sx-soft)}
.state>.sk{align-self:stretch}.state .sx-h{padding:0;color:var(--an-ink)}.state code{font:var(--an-font-sx-mono);color:var(--an-ink)}
.wrap{flex:1;min-height:0;display:flex;flex-direction:column}
.wrap.sx-split{display:grid;grid-template-columns:minmax(0,1fr) clamp(360px,32%,560px);align-items:stretch}
.lst{flex:1;container-type:inline-size}
.cols{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;align-items:start}
@container (max-width:1019px){.cols{grid-template-columns:minmax(0,1fr)}}
.row{width:100%;content-visibility:auto;contain-intrinsic-size:auto 40px}
.cols .sx-card{container-type:inline-size}
.pg-nm{width:208px}
.pg-nm :deep(.agc){height:auto;min-height:21px;white-space:normal}.pg-nm :deep(.agn){overflow:visible;overflow-wrap:anywhere}
.ver-n{min-width:34px;justify-content:center}
.status{flex:none;width:84px;display:flex}
.role{overflow-wrap:anywhere;font:var(--an-font-sx-sub);color:var(--an-sx-soft)}
.base{flex:none;width:76px;display:flex}
.bv{width:26px;font-weight:700}
.last{width:60px}.jp{width:112px}
.row.ret .bv{color:var(--an-sx-soft)}
@container (max-width:740px){.role{display:none}.base{margin-left:auto;width:56px}.pg-nm{width:150px}}
@container (max-width:650px){.last{display:none}}
@container (max-width:560px){.base{display:none}.jp{margin-left:auto}}
@container (max-width:440px){.row{flex-wrap:wrap;gap:6px 10px;padding:10px 14px}.pg-nm{width:100%}.role{display:none}.jp{width:auto;margin-left:auto}}

/* the detail panel: a column of the page on a wide window (not over the list), a half sheet on phones */
.dp{gap:14px;align-self:stretch}
.dp.sheet{position:fixed;left:0;right:0;bottom:calc(56px + env(safe-area-inset-bottom));z-index:48;height:62dvh;border-radius:18px 18px 0 0;box-shadow:inset 0 0 0 1px var(--an-sx-edge-2),0 -18px 40px color-mix(in srgb,var(--an-shade) 35%,transparent)}
.grab{align-self:center;width:40px;height:5px;flex:none;border-radius:999px;background:var(--an-ink-20)}
.dh{display:flex;align-items:center;gap:10px}
.tt{display:flex;flex:1;flex-wrap:wrap;align-items:center;gap:10px;min-width:0}.tt h3{outline:none}
.x{flex:none}
.pb{display:grid;gap:12px;justify-items:start;font:var(--an-font-sx-v);color:var(--an-sx-soft)}.pb>.sk{justify-self:stretch}
.pbody{display:flex;flex-direction:column;gap:14px;transition:opacity var(--an-dur-hover)}.pbody.dim{opacity:.6}
dl{margin:0}dt{font:var(--an-font-sx-sub);color:var(--an-sx-soft)}dd{margin:0}
.pg-stats dd{font:var(--an-font-sx-stat);color:var(--an-ink)}
dl.sx-card{background:var(--an-sx-fill);box-shadow:none}
.chart{display:flex;flex-direction:column;gap:8px}
.chart .lbl{display:flex;align-items:center;gap:8px;margin:0}
.key{display:inline-flex;align-items:center;gap:6px;font:var(--an-font-sx-sub);color:var(--an-sx-soft)}
.key .kl{width:14px;height:2px;border-radius:999px;background:var(--an-on)}.key .kd{width:8px;height:8px;margin-left:8px;border-radius:50%;background:var(--an-muted)}
.cbox{position:relative;min-height:150px}
.cbox svg{display:block;touch-action:pan-y}
.rule{font:var(--an-font-sx-v);color:var(--an-sx-soft)}.rule b{color:var(--an-ink)}.rule.warn{color:var(--an-pend)}
.ax line{stroke:var(--an-sx-rule);stroke-width:1}.ax text,.axl{fill:var(--an-muted);font:var(--an-font-sx-tag)}
.bl{fill:none;stroke:var(--an-on);stroke-width:2;stroke-linejoin:round;stroke-linecap:round}
.dot{fill:var(--an-muted);opacity:.55;stroke:var(--an-sx-det);stroke-width:2}
.hb{fill:var(--an-on);stroke:var(--an-sx-det);stroke-width:2}
.xh{stroke:var(--an-muted);stroke-width:1;stroke-dasharray:3 3}
.tip{position:absolute;top:0;transform:translateX(-50%);padding:6px 10px;border-radius:10px;background:var(--an-ink);color:var(--an-bg);font:var(--an-font-sx-sub);pointer-events:none;white-space:nowrap}
.tl{display:flex;flex-direction:column;gap:10px}
.ver{display:flex;flex-direction:column;gap:8px;padding:12px 14px;border-radius:12px;background:var(--an-sx-fill)}
.ver.reverted{background:none;box-shadow:inset 0 0 0 1px var(--an-sx-edge)}
.vh{display:flex;flex-wrap:wrap;align-items:center;gap:8px;font:var(--an-font-sx-kb)}.vh b{overflow-wrap:anywhere}
.mut{font:var(--an-font-sx-sub);color:var(--an-sx-soft)}.sm{overflow-wrap:anywhere}.sm :deep(svg){vertical-align:-2px}
.txt{font:var(--an-font-sx-v);line-height:1.5;overflow-wrap:anywhere;white-space:pre-wrap}
.vf{display:flex;flex-wrap:wrap;gap:4px 14px;font:var(--an-font-sx-sub);color:var(--an-sx-soft)}.vf b{color:var(--an-ink)}
.pick{display:grid;grid-template-columns:76px minmax(0,1fr) 52px;gap:10px;align-items:center;min-height:36px;padding:0 12px;border-radius:10px;font:var(--an-font-sx-v)}
.pick:nth-child(odd){background:var(--an-sx-fill)}.pick.me span:nth-child(2){font-weight:600}.r{text-align:right}
.files{display:flex;flex-direction:column;gap:4px;margin:0;padding:0;list-style:none;font:var(--an-font-sx-sub)}.files li{display:flex;justify-content:space-between;gap:10px}.files code{font:var(--an-font-sx-mono);overflow-wrap:anywhere}
.act{display:flex;flex-wrap:wrap;align-items:center;gap:8px}.btns,.into{display:inline-flex;gap:8px}.btns{margin-left:auto}
.ck{display:inline-flex;align-items:center;gap:8px;min-height:28px;font:var(--an-font-sx-v)}.ck input{width:18px;height:18px;accent-color:var(--an-ink)}
.rj{display:grid;grid-template-rows:1fr;transition:grid-template-rows .24s var(--an-ease-bar),opacity .2s}.rj.shut{grid-template-rows:0fr;opacity:0;visibility:hidden}
.rj>div{min-height:0;overflow:hidden}
.rjf{display:flex;flex-direction:column;gap:6px;padding:2px}.rjf label{font:var(--an-font-sx-sub);color:var(--an-sx-soft)}
.rjr{display:flex;align-items:center;gap:8px}

/* open / close: transform and opacity only */
.dp-enter-active,.dp-leave-active{transition:transform .28s var(--an-ease-bar),opacity .2s}
.dp-enter-from,.dp-leave-to{transform:translateX(24px);opacity:0}
.sheet.dp-enter-from,.sheet.dp-leave-to{transform:translateY(100%);opacity:1}
@media (max-width:760px){
  .seg-w{width:100%}.sum{white-space:normal}
  .ln .sx-top{flex-wrap:wrap}
  .ln .sx-top .acts{width:100%;margin:0}
  .wrap,.wrap.sx-split{display:block;flex:none}
  .lst{overflow:visible;-webkit-mask-image:none!important;mask-image:none!important}
  .lst.pad{padding-bottom:calc(62dvh + 12px)}
}
@media (prefers-reduced-motion:reduce){.dp-enter-active,.dp-leave-active{transition:opacity .15s}.dp-enter-from,.dp-leave-to,.sheet.dp-enter-from,.sheet.dp-leave-to{transform:none;opacity:0}.spin{animation:none}.rj,.pbody{transition:none}}
</style>
