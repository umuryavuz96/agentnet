<script setup lang="ts">
// Trails (design file artboard "Trails"): four tiles (hits used, new work with a hit, searches with a hit, calls), the calls
// per day, the funnel with how hits arrive, and one list: by agent, the latest hits or the top searches. The page stays put;
// the columns and the list scroll inside.
// The server answers from its cache at once (and recomputes in the background when the figures are older than 5 min); the page also keeps the last figures in localStorage, with their age and an
// "Updating" bar; new numbers replace them in place. Data: GET v1/panel/trails/stats, polled every 60 s while open, never overlapping.
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import Icon from "../ui/Icon.vue";
import Seg from "../next/ui/Seg.vue";
import AgentRef from "../next/pagekit/AgentRef.vue";
import { yTicks } from "../next/pagekit/trails";
import { vMore } from "../next/pagekit/more";
import { net, watchTopic } from "../net";
import { api } from "../ui/api";

interface Stats {
  days: { day: string; searches: number; injects: number }[];
  totals: { searches: number; injects: number; injected: number; injectRate: number | null; searchHitRate: number | null; used: number; checkable: number; usedRate: number | null };
  topQueries: { query: string; n: number }[];
  agents: { agent: string; searches: number; injects: number; injected: number; used: number; checkable: number }[];
  latest: { ts: string; agent: string; source: string; query: string; hits: string[]; used: boolean | null; ms: number | null }[];
}
const KEY = "agentnet.trails.stats";
const d = ref<Stats | null>(null);
const at = ref(0);
const err = ref("");
const loading = ref(false);
const slow = ref(false);
/** The server is recomputing (first run, or the figures are older than 5 min): shown as Updating until it pushes `trails-stats-ready`. */
const server = ref(false);
try { const c = JSON.parse(localStorage.getItem(KEY) || "null"); if (c?.d && c.at) { d.value = c.d; at.value = c.at; } } catch { /* no cache */ }

let slowT: ReturnType<typeof setTimeout> | null = null;
async function load() {
  if (loading.value) return;
  loading.value = true; slow.value = false;
  slowT = setTimeout(() => { slow.value = true; }, 15000);
  try {
    const r = await api<Stats & { computing?: boolean; at?: number; refreshing?: boolean }>("v1/panel/trails/stats?days=14");
    err.value = "";
    server.value = !!(r.computing || r.refreshing); // the server pushes `trails-stats-ready` on the stream when it is done
    if (!r.computing) {
      d.value = r; at.value = r.at ?? Date.now();
      try { localStorage.setItem(KEY, JSON.stringify({ d: d.value, at: at.value })); } catch { /* full */ }
    }
  } catch (e) { err.value = (e as Error).message; }
  finally { loading.value = false; slow.value = false; if (slowT) clearTimeout(slowT); }
}
watch(() => net.trailsReady, () => { void load(); });
onMounted(() => { void load(); watchTopic("trails", true); });
onBeforeUnmount(() => { watchTopic("trails", false); if (slowT) clearTimeout(slowT); });

const nf = (n: number) => n.toLocaleString("en-GB");
const pct = (x: number | null) => (x == null ? "–" : Math.round(x * 100) + "%");
const hm = (ts: number | string) => { const x = new Date(ts); return String(x.getHours()).padStart(2, "0") + ":" + String(x.getMinutes()).padStart(2, "0"); };
const T = computed(() => d.value?.totals ?? null);
const calls = computed(() => (T.value ? T.value.searches + T.value.injects : 0));
const sHit = computed(() => (T.value ? Math.round(T.value.searches * (T.value.searchHitRate ?? 0)) : 0));
const hits = computed(() => (T.value ? T.value.injected + sHit.value : 0));
const funnel = computed(() => (T.value ? ([["Calls", calls.value, false], ["With a hit", hits.value, true], ["Could be checked", T.value.checkable, true], ["Used", T.value.used, false]] as const) : []));
const mx = computed(() => Math.max(1, ...(d.value?.days ?? []).map((x) => x.searches + x.injects)));
const peakDay = computed(() => { const p = (d.value?.days ?? []).reduce((m, x) => (x.searches + x.injects > m.n ? { n: x.searches + x.injects, day: x.day } : m), { n: 0, day: "" }); return p.day ? new Date(p.day + "T12:00").toLocaleDateString("en-GB", { day: "numeric", month: "short" }) : ""; });
const firstDay = computed(() => { const f = (d.value?.days ?? []).find((x) => x.searches + x.injects > 0); return f ? new Date(f.day + "T12:00").toLocaleDateString("en-GB", { day: "numeric", month: "short" }) : ""; });
const dd = (s: string, i: number, n: number) => (i === n - 1 ? "Today" : String(new Date(s + "T12:00").getDate()));
/** Used share of the hits that could be checked (used / checkable, as in the top figure); null when none could be. The Hits column is another count (shown at new work / new work), so a row can read 0/6 hits and 100% used from one search. */
const rate = (a: { used: number; checkable: number }) => (a.checkable ? a.used / a.checkable : null);
const agents = computed(() => [...(d.value?.agents ?? [])].sort((a, b) => (rate(b) ?? -1) - (rate(a) ?? -1) || b.checkable - a.checkable));
/** The server cuts queries at 140 characters; say so. */
const cut = (q: string) => (q.length >= 140 ? q.trimEnd() + "…" : q);
const SRC: Record<string, string> = { task_add: "at a new task", task_msg: "at a new message", spawn: "at spawn", trail_search: "searched" };
const used = (h: { ts: string; used: boolean | null }): [string, string] => (h.used === true ? ["yes", "Used"] : h.used === false ? (Date.now() - Date.parse(h.ts) < 30 * 60e3 ? ["chk", "Checking"] : ["", "Not used"]) : ["", "Can't tell"]);
const empty = computed(() => d.value && !calls.value);
const tab = ref<"agents" | "latest" | "searches">("agents");
const TABS = [["agents", "Agents"], ["latest", "Latest"], ["searches", "Searches"]] as const;
const HEAD = { agents: ["Used, by agent", "Searches, hits, share used", "users"], latest: ["Latest hits", "live", "activity"], searches: ["Top searches", "times run", "search"] } as const;
const ticks = computed(() => yTicks(mx.value));
const top = computed(() => ticks.value[ticks.value.length - 1]!);
const high = (n: number) => `${(n / top.value) * 100}%`;
const day = (s: string) => new Date(s + "T12:00").toLocaleDateString("en-GB", { day: "numeric", month: "short" });
const labelAt = (i: number, n: number) => (n - 1 - i) % 2 === 0;
const scale = (x: number | null | undefined) => `scaleX(${Math.min(1, Math.max(0, x ?? 0))})`;
const TONE: Record<string, string> = { yes: "", chk: "warn", "": "off" };
const per = (n: number | undefined) => (n ? Math.round(n / 14) : 0);
</script>

<template>
  <section class="page fp sx pgb tr" aria-label="Trails">
    <div class="sx-top"><h1>Trails</h1>
      <div class="acts">
        <span v-if="loading || server" class="upd" role="status"><Icon name="loader" :size="14" class="spin" /><span class="clip">Updating<template v-if="at"> · figures from {{ hm(at) }}</template><template v-if="slow"> · taking longer than usual</template></span><span class="run" aria-hidden="true"><i /></span></span>
        <span v-else-if="at" class="upd">Updated {{ hm(at) }}</span>
        <Seg v-if="d && T && !empty" v-model="tab" :items="TABS" fill label="List" class="seg-w" />
      </div>
    </div>
    <div v-if="d && err" class="sx-ban" role="status"><Icon name="triangle-alert" :size="16" /><p>Could not update ({{ err }}). Showing figures from {{ hm(at) }}.</p></div>
    <div v-if="!d" class="sx-card"><p class="empty" role="status">{{ err ? `Trail stats not available (${err}). Retrying every minute.` : "Loading the first figures. This takes about 20 s." }}</p></div>
    <div v-else-if="empty" class="sx-card"><p class="empty">No trail searches or injections logged yet.</p></div>
    <template v-else-if="T">
      <div class="sx-hero">
        <div class="sx-tile" style="--th:150">
          <span class="t"><Icon name="history" :size="14" />Hits used</span>
          <span class="n">{{ pct(T.usedRate) }}<small>{{ nf(T.used) }} of {{ nf(T.checkable) }}</small></span>
          <div class="f"><div class="pg-bar ok" role="img" :aria-label="`${pct(T.usedRate)} of the hits that could be checked were used`"><b :style="{ transform: scale(T.usedRate) }" /></div></div>
        </div>
        <div class="sx-tile" style="--th:212" title="New work means new tasks and spawns">
          <span class="t"><Icon name="zap" :size="14" />New work got a hit</span>
          <span class="n">{{ pct(T.injectRate) }}<small>of {{ nf(T.injects) }}</small></span>
          <div class="f"><div class="pg-bar" role="img" :aria-label="`${pct(T.injectRate)} of ${nf(T.injects)} new tasks and spawns got a hit shown`"><b :style="{ transform: scale(T.injectRate) }" /></div></div>
        </div>
        <div class="sx-tile" style="--th:40">
          <span class="t"><Icon name="search" :size="14" />Searches found a hit</span>
          <span class="n">{{ pct(T.searchHitRate) }}<small>of {{ nf(T.searches) }}</small></span>
          <div class="f"><div class="pg-bar warn" role="img" :aria-label="`${pct(T.searchHitRate)} of ${nf(T.searches)} agent searches found a hit`"><b :style="{ transform: scale(T.searchHitRate) }" /></div></div>
        </div>
        <div class="sx-tile" style="--th:262">
          <span class="t"><Icon name="activity" :size="14" />Calls</span>
          <span class="n">{{ nf(calls) }}<small>in 14 days</small></span>
          <div class="f"><span v-if="peakDay">Peak {{ nf(mx) }} on {{ peakDay }}</span></div>
        </div>
      </div>

      <div class="sx-cols two">
        <div v-more class="sx-col fd">
          <section class="sx-sec calls" aria-label="Calls per day">
            <h2 class="sx-h" style="--th:212"><Icon name="activity" :size="14" />Calls per day<span class="grow" /><span v-if="firstDay" class="nt">No data before {{ firstDay }}</span></h2>
            <div class="sx-card chart">
              <div class="plot">
                <div v-for="t in ticks" :key="t" class="line" :style="{ bottom: high(t) }" aria-hidden="true"><span>{{ nf(t) }}</span></div>
                <div class="bars">
                  <div v-for="x in d.days" :key="x.day" class="col" role="img" :aria-label="`${day(x.day)}: ${x.injects} shown at new work, ${x.searches} searches`" :title="`${day(x.day)}: ${x.injects} shown at new work, ${x.searches} searches`">
                    <i v-if="x.searches" class="s" :style="{ height: high(x.searches) }" /><i v-if="x.injects" :style="{ height: high(x.injects) }" />
                  </div>
                </div>
              </div>
              <div class="days" aria-hidden="true"><span v-for="(x, i) in d.days" :key="x.day" :class="{ today: i === d.days.length - 1 }"><em v-if="labelAt(i, d.days.length)">{{ i === d.days.length - 1 ? "Today" : day(x.day) }}</em></span></div>
              <div class="rt-lg"><span><i class="in" data-own-radius />Shown at new work <b>{{ nf(T.injects) }}</b></span><span><i class="se" />Agent searches <b>{{ nf(T.searches) }}</b></span></div>
            </div>
          </section>

          <section class="sx-sec" aria-label="Do trails help?">
            <h2 class="sx-h" style="--th:150"><Icon name="history" :size="14" />Do trails help?<span class="grow" /><span class="nt">last 14 days</span></h2>
            <div class="sx-card">
              <div v-for="[l, v, mute] in funnel" :key="l" class="sx-r pg-l"><span class="step">{{ l }}</span><div class="pg-bar" :class="{ mute }"><b :style="{ transform: scale(calls ? v / calls : 0) }" /></div><span class="pg-m val">{{ nf(v) }}</span></div>
              <div class="sx-notes">
                <p>Used means the agent opened a file from the hit, or named its commit or note, within 30 min. <b>{{ nf(T.checkable - T.used) }}</b> checked hits were not used.</p>
                <p>How hits arrive: new work (new tasks and spawns) gets them shown, and agents search. <b>{{ d.agents.length }}</b> agents got at least one hit in 14 days. Searches are rare: about <b>{{ per(T.searches) }}</b> a day against <b>{{ per(T.injects) }}</b> shown.</p>
              </div>
            </div>
          </section>
        </div>

        <div class="sx-col">
          <section class="sx-sec grow list" :aria-label="HEAD[tab][0]">
            <h2 class="sx-h" style="--th:150"><Icon :name="HEAD[tab][2]" :size="14" />{{ HEAD[tab][0] }}<b v-if="tab === 'agents'" class="cnt2">{{ agents.length }}</b><span class="grow" /><span class="nt">{{ HEAD[tab][1] }}</span></h2>
            <div :key="tab" v-more class="sx-card fd">
              <template v-if="tab === 'agents'">
                <div v-for="a in agents" :key="a.agent" class="sx-r pg-l row">
                  <span class="pg-nm"><AgentRef :name="a.agent" /></span>
                  <span class="pg-m d se-n">{{ a.searches }} {{ a.searches === 1 ? "search" : "searches" }}</span>
                  <span class="pg-m d hits" :title="`${a.injected} of ${a.injects} new pieces of work got a hit shown`">{{ a.injected }}/{{ a.injects }}</span>
                  <div class="pg-bar ok" role="img" :aria-label="a.checkable ? `${a.used} of ${a.checkable} checked hits used` : 'No hit could be checked'"><b :style="{ transform: scale(rate(a)) }" /></div>
                  <span class="pg-m share">{{ rate(a) != null ? Math.round(rate(a)! * 100) + "%" : "–" }}</span>
                </div>
                <p v-if="!agents.length" class="empty">No agent got a hit yet.</p>
              </template>
              <template v-else-if="tab === 'latest'">
                <div v-for="h in d.latest" :key="h.ts + h.agent + h.query" class="sx-r pg-hit">
                  <div class="top"><time class="pg-m d">{{ hm(h.ts) }}</time><span class="q">{{ cut(h.query) }}</span><span class="sx-st" :class="TONE[used(h)[0]]">{{ used(h)[1] }}</span></div>
                  <div class="sub"><AgentRef :name="h.agent" /><span>{{ SRC[h.source] ?? h.source }}</span><span>{{ h.hits.length }} {{ h.hits.length === 1 ? "hit" : "hits" }}</span></div>
                </div>
                <p v-if="!d.latest.length" class="empty">No hits yet.</p>
              </template>
              <template v-else>
                <div v-for="q in d.topQueries" :key="q.query" class="sx-r pg-l"><span class="grow q">{{ q.query }}</span><span class="pg-m">{{ q.n }}</span></div>
                <p v-if="!d.topQueries.length" class="empty">No searches yet.</p>
              </template>
            </div>
            <p class="sx-foot">{{ tab === "agents" ? "Hits = shown at new work / new work. Used = used / hits that could be checked." : tab === "latest" ? "“Checking” means the 30 min window is still open." : `Only ${nf(T.searches)} searches in 14 days, so most run once.` }}</p>
          </section>
        </div>
      </div>
    </template>
  </section>
</template>

<style src="../next/pagekit/pgb.css"></style>
<style scoped>
@media (min-width:761px) and (max-width:1179px){.tr .sx-hero{grid-template-columns:repeat(2,minmax(0,1fr))}}
.seg-w{width:240px}
.upd{display:inline-flex;align-items:center;gap:8px;min-width:0;font:var(--an-font-sx-sub);color:var(--an-muted);white-space:nowrap}
.run{position:relative;flex:none;width:72px;height:6px;overflow:hidden;border-radius:999px;background:var(--an-sx-fill-2)}
.run i{position:absolute;top:0;bottom:0;left:0;width:35%;border-radius:999px;background:var(--an-sx-bar);animation:slide 1.4s linear infinite}
.spin{animation:rot 1s linear infinite}
@keyframes slide{from{transform:translateX(-100%)}to{transform:translateX(290%)}}@keyframes rot{to{transform:rotate(360deg)}}
.tr .two{grid-template-columns:minmax(0,11fr) minmax(0,12fr)}
.sx-col>.sx-sec.calls{flex:1 0 320px}
.calls>.sx-card.chart{flex:1;min-height:0;gap:10px;padding:16px 16px 14px}
.plot{position:relative;flex:1;min-height:140px;margin:10px 0 0 44px}
.line{position:absolute;left:0;right:0;height:1px;background:var(--an-sx-rule)}
.line span{position:absolute;right:100%;top:50%;margin-right:12px;transform:translateY(-50%);font:var(--an-font-sx-sub);color:var(--an-sx-soft)}
.bars,.days{display:flex;gap:clamp(4px,1.2%,18px)}
.bars{position:absolute;inset:0;padding:0 8px}
.col{flex:1;min-width:0;display:flex;flex-direction:column;justify-content:flex-end;align-items:center}
.col i{display:block;width:100%;max-width:30px;min-height:2px;border-radius:3px;background:var(--an-sx-bar)}
.col i.s{margin-bottom:2px;background:color-mix(in srgb,var(--an-pend) 70%,var(--an-shade))}
.days{height:18px;margin-left:44px;padding:0 8px}
.days span{position:relative;flex:1;min-width:0}
.days em{position:absolute;left:50%;transform:translateX(-50%);font:var(--an-font-sx-sub);font-style:normal;color:var(--an-sx-soft);white-space:nowrap}
.days .today em{font-weight:700;color:var(--an-ink)}
.rt-lg i.in{background:var(--an-sx-bar)}.rt-lg i.se{background:color-mix(in srgb,var(--an-pend) 70%,var(--an-shade))}
.step{flex:none;width:130px}.val{width:56px}
.pg-bar.mute b{background:var(--an-sx-dim)}
.sx-col>.sx-sec.list{min-height:0}
.list{container-type:inline-size}
.pg-nm{width:220px}.se-n{width:92px}.hits{width:52px}.share{width:40px}
.top{display:flex;align-items:flex-start;gap:12px}
.top time{flex:none;padding-top:2px}
.q{min-width:0;overflow-wrap:anywhere}
.top .q{flex:1;font:var(--an-font-sx-row);line-height:1.45}
.sub{display:flex;flex-wrap:wrap;align-items:center;gap:6px 12px;font:var(--an-font-sx-sub);color:var(--an-sx-soft)}
@container (max-width:560px){.se-n{display:none}.pg-nm{width:150px}}
@media (max-width:1179px){.tr .sx-col>.sx-sec.calls{flex:none}.calls>.sx-card.chart{height:320px;flex:none}}
@media (max-width:760px){
  .seg-w{width:100%}
  .tr .sx-top .acts{width:100%;flex-wrap:wrap}
  .days em{display:none}.days span:nth-child(2) em,.days span:nth-child(8) em,.days .today em{display:block}
  .row{flex-wrap:wrap;gap:6px 10px;padding:10px 14px}
  .row .pg-nm{width:auto;flex:1}.row .hits{width:auto}
  .row .pg-bar{order:5;flex-basis:100%}
}
@media (prefers-reduced-motion:reduce){.spin,.run i{animation:none}}
</style>
