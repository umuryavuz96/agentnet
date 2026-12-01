<script setup lang="ts">
// Usage (design file artboard "Usage"): three tiles (this week with the mode marks, the last 5 hours, what runs now), the
// stop line per window with the mode in words, the model mix, the live costs, and one ranked list. The page stays put;
// the columns and the list scroll inside. Data: the usage poll (net.ts), the mode from GET v1/panel/routing and the stop
// lines (pagekit/stopLines.ts).
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import Icon from "../ui/Icon.vue";
import StateMark from "../ui/StateMark.vue";
import Seg from "../next/ui/Seg.vue";
import AgentRef from "../next/pagekit/AgentRef.vue";
import { useStopLines, type StopKey } from "../next/pagekit/stopLines";
import { atText, modelMix, modelName, resetText, shareText, tokensText, usageRows, usd, weekMarks, weekStatus, windowStatus, type Mode, type Win } from "../next/pagekit/usage";
import { vMore } from "../next/pagekit/more";
import { api } from "../ui/api";
import { net, usage, useUsage, worked, type UsageAgent } from "../net";

const stop = useUsage();
onBeforeUnmount(stop);
const win = ref<Win>("weekly");
const WINS = [["fiveHour", "5 hours"], ["weekly", "Week"]] as const;

const mode = ref<Mode | null>(null);
onMounted(async () => { try { mode.value = (await api<{ mode: Mode }>("v1/panel/routing")).mode; } catch { mode.value = null; } });
const { d: sl, err: slErr, state, cur, dirty, set, save, reset, rows: stopRows, override, reading } = useStopLines();

const d = computed(() => usage.data);
const pct = computed(() => d.value?.windows.weekly.accountPct ?? null);
const five = computed(() => d.value?.windows.fiveHour.accountPct ?? null);
const weekReset = computed(() => resetText(d.value?.windows.weekly.resetsAt));
const fiveReset = computed(() => { const r = d.value?.windows.fiveHour.resetsAt as unknown; const t = typeof r === "number" ? r : r ? Date.parse(String(r)) : NaN; return Number.isFinite(t) ? atText(t / 1000) : null; });
const noFive = computed(() => !!sl.value && !sl.value.planWindows.includes("five_hour"));

// The week's own stop line is the reserve mark on the week bar (each window stops at its own line).
const weekLine = computed(() => mode.value?.stop?.seven_day ?? mode.value?.thresholds.reserve ?? 95);
const fiveLine = computed(() => sl.value?.lines.five_hour ?? null);
const marks = computed(() => weekMarks(mode.value));
const marksText = computed(() => marks.value.map((m) => `${m.name} from ${Math.round(m.at)}`).join(", "));
const weekSt = computed(() => weekStatus(mode.value?.mode, sl.value?.stoppedBy === "seven_day"));
const fiveSt = computed(() => (noFive.value ? null : windowStatus(five.value, fiveLine.value, sl.value?.stoppedBy === "five_hour")));
const barTone = (t: string | undefined, p: number) => (p > 90 ? "bad" : t ?? "");
const RULE: Record<string, string> = {
  normal: "Routing picks models by task size, no limits.",
  careful: "Effort drops one level and Fable falls back to Opus unless asked for.",
  eco: "Builders run on Sonnet at most, light roles on Haiku, one job team of up to 3 agents.",
  reserve: "Heavy work stops; only chat and light checks run.",
};
const since = computed(() => (mode.value ? ({ normal: 0, ...mode.value.thresholds } as Record<string, number>)[mode.value.mode] : 0));
const near = computed(() => {
  const n = pct.value != null ? marks.value.find((m) => m.at > pct.value!) : undefined;
  return n && pct.value != null && n.at - pct.value <= 5 ? { name: n.name, left: Math.round(n.at - pct.value) } : null;
});
const noReading = computed(() => d.value?.account?.reason ?? "The last reading has no weekly window.");
/** What a stop row says under its name. A window without a stop reading says so; it never shows a made-up count. */
function stopNote(k: StopKey, used: number | null, stopped: boolean, resets: string | null) {
  const left = stopped ? "Stopped now" : used == null ? "No reading" : `${Math.max(0, Math.round(cur(k) - used))} points left`;
  return resets ? `${left}, resets ${resets}` : left;
}

const agents = computed(() => d.value?.agents ?? []);
const live = computed(() => agents.value.filter((a) => a.live && a.costNow != null).sort((a, b) => b.costNow! - a.costNow!));
/** The total is the sum of the costs as shown, to the cent. */
const liveCost = computed(() => live.value.reduce((s, a) => s + Math.round(a.costNow! * 100), 0) / 100);
const fiveTokens = computed(() => agents.value.reduce((s, a) => s + worked(a.fiveHour), 0));
const mix = computed(() => modelMix(agents.value, "weekly").map((m) => ({ ...m, pct: Math.round(m.share) })).filter((m) => m.pct > 0));
const MIX = ["var(--an-sx-bar)", "color-mix(in srgb,var(--an-pend) 70%,var(--an-shade))", "hsl(262 var(--an-hue-s) var(--an-hue-l))", "var(--an-on)", "var(--an-muted)"];
const colour = (i: number) => MIX[Math.min(i, MIX.length - 1)]!;
const weekAgents = computed(() => usageRows(agents.value, "weekly").length);

const rows = computed(() => usageRows(agents.value, win.value));
const FOLD = 2;
const shown = computed(() => rows.value.filter((r) => r.share >= FOLD));
const small = computed(() => rows.value.filter((r) => r.share < FOLD));
const open = ref(false);
const smallShare = computed(() => small.value.reduce((s, r) => s + r.share, 0));
const topShare = computed(() => rows.value[0]?.share || 1);
const listed = computed(() => (open.value ? rows.value : shown.value));
const scale = (share: number) => `scaleX(${Math.max(0.02, share / topShare.value)})`;
const stOf = (a: UsageAgent) => net.agents[a.agent]?.state ?? "idle";
const small1 = (share: number) => (share < 1 ? "<1%" : shareText(share));
</script>

<template>
  <section class="page fp sx pgb ug" aria-label="Usage">
    <div class="sx-top"><h1>Usage</h1><div class="acts"><Seg v-model="win" :items="WINS" fill label="Usage window" class="seg-w" /></div></div>

    <div v-if="usage.err && !d" class="sx-ban" role="status"><Icon name="triangle-alert" :size="16" /><p>Usage not available ({{ usage.err }}). Showing nothing until it answers.</p></div>

    <div class="sx-hero">
      <div class="sx-tile" style="--th:40" :title="weekReset ? `Resets ${weekReset}` : undefined">
        <span class="t"><Icon name="chart-line" :size="14" />This week</span>
        <span v-if="pct != null" class="n">{{ Math.round(pct) }}%<small>of the plan<template v-if="!sl && weekReset">, resets {{ weekReset }}</template></small></span>
        <span v-else class="n">–<small>{{ d ? "No reading" : usage.err ? "Not available" : "Loading" }}</small></span>
        <div class="f">
          <template v-if="pct != null">
            <div class="pg-mt" role="meter" aria-label="Weekly plan used" :aria-valuenow="Math.round(pct)" aria-valuemin="0" aria-valuemax="100" :aria-valuetext="`${Math.round(pct)} percent used${marksText ? '. ' + marksText : ''}`" :title="marksText || undefined">
              <div class="pg-bar" :class="barTone(weekSt?.tone, pct)"><b :style="{ transform: `scaleX(${Math.min(1, pct / 100)})` }" /></div>
              <i v-for="m in marks" :key="m.name" :style="{ left: m.at + '%' }" />
            </div>
            <span v-if="weekSt" class="sx-st" :class="weekSt.tone === 'ok' ? '' : weekSt.tone">{{ weekSt.text }}</span>
          </template>
          <span v-else-if="d" class="clip" :title="noReading">{{ noReading }}</span>
        </div>
      </div>
      <div class="sx-tile" style="--th:150">
        <span class="t"><Icon name="clock" :size="14" />Last 5 hours</span>
        <span v-if="noFive" class="n">–<small>no 5-hour window on this plan</small></span>
        <span v-else-if="five != null" class="n">{{ Math.round(five) }}%<small v-if="fiveReset">resets {{ fiveReset }}</small></span>
        <span v-else class="n">–<small>{{ d ? "No reading" : usage.err ? "Not available" : "Loading" }}</small></span>
        <div class="f">
          <template v-if="five != null && !noFive">
            <div class="pg-mt" role="meter" aria-label="5 hour window used" :aria-valuenow="Math.round(five)" aria-valuemin="0" aria-valuemax="100" :aria-valuetext="`${Math.round(five)} percent used${fiveLine != null ? `, heavy work stops at ${fiveLine}` : ''}`">
              <div class="pg-bar" :class="barTone(fiveSt?.tone, five)"><b :style="{ transform: `scaleX(${Math.min(1, five / 100)})` }" /></div>
              <i v-if="fiveLine != null" :style="{ left: fiveLine + '%' }" />
            </div>
            <span v-if="fiveSt" class="sx-st" :class="fiveSt.tone === 'ok' ? '' : fiveSt.tone">{{ fiveSt.text }}</span>
          </template>
        </div>
      </div>
      <div class="sx-tile" style="--th:212">
        <span class="t"><Icon name="dollar" :size="14" />Running now</span>
        <span class="n">{{ d ? usd(liveCost) : "–" }}<small v-if="d">{{ live.length }} live {{ live.length === 1 ? "agent" : "agents" }}</small></span>
        <div class="f"><template v-if="live[0]"><span>Most:</span><AgentRef :name="live[0].agent" /><span class="num">{{ usd(live[0].costNow ?? 0) }}</span></template><span v-else-if="d">No agent runs now.</span></div>
      </div>
    </div>

    <div class="sx-cols two">
      <div v-more class="sx-col fd">
        <section class="sx-sec" aria-label="Stop lines">
          <h2 class="sx-h" style="--th:0"><Icon name="triangle-alert" :size="14" />Stop heavy work at<span class="grow" /><span v-if="sl?.plan" class="nt">{{ sl.plan }} plan</span></h2>
          <div class="sx-card">
            <p v-if="slErr && !sl" class="empty">{{ slErr.includes("root") ? "Only the owner can see and set the stop lines." : `Stop lines not available (${slErr}).` }}</p>
            <p v-else-if="!sl" class="empty">Loading…</p>
            <template v-else>
              <div v-for="r in stopRows" :key="r.k" class="sx-r">
                <label :for="'sl-' + r.k" class="grow"><span class="k">{{ r.name }}</span><span class="s" :class="{ 'bad-t': r.stopped }">{{ stopNote(r.k, r.used, r.stopped, r.resets) }}</span></label>
                <div class="pg-step">
                  <button type="button" :aria-label="`${r.name}: one point lower`" :disabled="cur(r.k) <= sl.min" @click="set(r.k, cur(r.k) - 1)"><Icon name="minus" :size="14" /></button>
                  <b class="val"><input :id="'sl-' + r.k" type="number" inputmode="numeric" :aria-label="`${r.name}: stop heavy work at, percent`" :min="sl.min" :max="sl.max" step="1" :value="cur(r.k)" @change="set(r.k, Number(($event.target as HTMLInputElement).value))" />%</b>
                  <button type="button" :aria-label="`${r.name}: one point higher`" :disabled="cur(r.k) >= sl.max" @click="set(r.k, cur(r.k) + 1)"><Icon name="plus" :size="14" /></button>
                </div>
              </div>
              <div class="sx-r">
                <span class="s grow" role="status" aria-live="polite">
                  <span v-if="state === 'error'" class="bad-t">Not saved: {{ slErr }}</span>
                  <template v-else-if="dirty.length">Unsaved change</template>
                  <template v-else-if="state === 'saved'">Saved</template>
                  <template v-else>Range {{ sl.min }}–{{ sl.max }}%</template>
                </span>
                <button v-if="dirty.length" type="button" class="sx-b" :disabled="state === 'saving'" @click="reset">Undo</button>
                <button type="button" class="sx-b pri" :disabled="!dirty.length || state === 'saving'" @click="save">{{ state === "saving" ? "Saving…" : "Save" }}</button>
              </div>
            </template>
            <div class="sx-notes">
              <p v-if="override" class="warn"><b>Temporary line {{ override.limit }}%</b> for both windows until {{ atText(override.until) }}<template v-if="override.why">: {{ override.why }}</template>. Your saved lines apply after that.</p>
              <p v-if="mode && pct != null"><b>{{ mode.mode[0].toUpperCase() + mode.mode.slice(1) }} mode</b><template v-if="since"> since {{ since }}%</template>. {{ RULE[mode.mode] }}<template v-if="mode.mode !== 'reserve'"> At {{ weekLine }}% of the week heavy work stops and only chat runs.</template></p>
              <p v-if="near" class="warn">{{ near.left }} points to {{ near.name }} mode.</p>
              <p v-if="marks.length" class="marks">Week marks: <span v-for="m in marks" :key="m.name" :class="{ on: m.name === mode?.mode }">{{ m.name }} {{ Math.round(m.at) }}%</span></p>
              <p v-if="sl && sl.planWindows.length === 1">This plan has no 5-hour window, so only the week has a line.</p>
              <p v-if="reading">{{ reading }}</p>
            </div>
          </div>
        </section>

        <section class="sx-sec" aria-label="By model, this week">
          <h2 class="sx-h" style="--th:262"><Icon name="cpu" :size="14" />By model, this week</h2>
          <div class="sx-card model">
            <template v-if="mix.length">
              <div class="pg-stk" aria-hidden="true"><span v-for="(m, i) in mix" :key="m.model" :style="{ flexGrow: m.share, background: colour(i) }" /></div>
              <div class="rt-lg"><span v-for="(m, i) in mix" :key="m.model"><i :style="{ background: colour(i) }" />{{ m.model }} <b>{{ m.pct }}%</b></span></div>
              <p class="sub">Share of the week's tokens of the {{ weekAgents }} agents listed.</p>
            </template>
            <p v-else class="sub">{{ d ? "No model data in this window." : "–" }}</p>
            <p v-if="d" class="sub"><b class="num">{{ tokensText(fiveTokens) }}</b> output + input tokens in the last 5 hours.</p>
          </div>
        </section>

        <section class="sx-sec" aria-label="Cost of live agents">
          <h2 class="sx-h" style="--th:212"><Icon name="dollar" :size="14" />Cost of live agents<b class="cnt2">{{ live.length }}</b><span class="grow" /><span class="nt">since they started</span></h2>
          <div class="sx-card">
            <p v-if="!live.length" class="empty">{{ d ? "No agent runs now." : "–" }}</p>
            <div v-for="a in live" :key="a.agent" class="sx-r pg-l"><AgentRef :name="a.agent" /><span class="sx-v"><span class="mono">{{ usd(a.costNow ?? 0) }}</span></span></div>
          </div>
        </section>
      </div>

      <div class="sx-col">
        <section class="sx-sec grow who" aria-label="Who used it">
          <h2 class="sx-h" style="--th:172"><Icon name="users" :size="14" />Who used it<span class="grow" /><span class="nt">{{ win === "weekly" ? "Share of tokens this week" : "Share of tokens, last 5 hours" }}</span></h2>
          <div v-if="rows.length" class="pg-colh" aria-hidden="true"><span class="pg-rk">#</span><span class="pg-nm">Agent</span><span class="pg-mc">Model</span><span class="grow">Share<span class="long"> of tracked tokens</span></span><span class="c-sh" /><span class="c-tk">Tokens</span><span class="c-tn">Turns</span><span class="c-co">Cost now</span></div>
          <div v-more class="sx-card fd">
            <p v-if="usage.err && !d" class="empty">Usage not available ({{ usage.err }}).</p>
            <p v-else-if="!d" class="empty">Loading…</p>
            <p v-else-if="!rows.length" class="empty">No agent work in this window.</p>
            <template v-else>
              <div v-for="r in listed" :key="r.a.agent" class="sx-r pg-l row" :class="{ small: r.share < FOLD }">
                <span class="pg-rk">{{ r.rank }}</span>
                <span class="pg-nm"><AgentRef :name="r.a.agent" /><StateMark v-if="r.a.live" :state="stOf(r.a)" :title="stOf(r.a)" class="state" /></span>
                <span class="pg-mc"><span class="chip mono">{{ modelName(r.a.model) }}</span></span>
                <div class="pg-bar" role="img" :aria-label="`${r.a.agent}: ${small1(r.share)} of tracked work`"><b :style="{ transform: scale(r.share) }" /></div>
                <span class="pg-m c-sh">{{ small1(r.share) }}</span>
                <span class="pg-m d c-tk">{{ tokensText(r.total) }}</span>
                <span class="pg-m d c-tn" :title="`${r.turns} turns`">{{ r.turns }}</span>
                <span class="pg-m c-co" :class="{ d: !r.a.live }">{{ !r.a.live ? "ended" : r.a.costNow != null ? usd(r.a.costNow) : "–" }}</span>
              </div>
              <button v-if="small.length" type="button" class="sx-r pg-l tab fold" :aria-expanded="open" @click="open = !open">
                <span class="pg-rk"><Icon name="chevron-down" :size="14" :class="{ rot: open }" /></span>
                <span class="grow">{{ open ? "Fold the small ones" : "Everyone else" }} ({{ small.length }})</span>
                <span class="pg-m">{{ shareText(smallShare) }}</span>
              </button>
            </template>
          </div>
          <p class="sx-foot">Share of tracked agents' input and output tokens; cache reads are not counted. Bars are scaled to the top agent. Cost now is the agent's own running cost, shown only while it runs.</p>
        </section>
      </div>
    </div>
  </section>
</template>

<style src="../next/pagekit/pgb.css"></style>
<style scoped>
.seg-w{width:148px}
.ug .two{grid-template-columns:minmax(0,5fr) minmax(0,8fr)}
.sx-r label{display:block}
.val{display:inline-flex;align-items:baseline;justify-content:center}
.val input{width:3ch;padding:0;border:0;background:none;color:inherit;font:inherit;text-align:right;appearance:textfield;-moz-appearance:textfield}
.val input::-webkit-inner-spin-button,.val input::-webkit-outer-spin-button{-webkit-appearance:none;margin:0}
.marks{display:flex;flex-wrap:wrap;gap:4px 12px}.marks span.on{font-weight:600;color:var(--an-ink)}
.model{gap:12px;padding:16px}
.sub{font:var(--an-font-sx-sub);color:var(--an-sx-soft)}.sub b{font-weight:600;color:var(--an-ink)}
.sx-col>.sx-sec.who{min-height:0}
.who{container-type:inline-size}
@container (max-width:960px){.long{display:none}}
.pg-colh .pg-rk{font:inherit}.pg-colh .pg-mc,.pg-colh .pg-nm{display:block}
.pg-mc{width:92px}
.pg-nm{align-items:center;gap:6px}
.state{flex:none}
.c-sh{flex:none;width:44px}.c-tk{flex:none;width:52px;text-align:right}.c-tn{flex:none;width:40px;text-align:right}.c-co{flex:none;width:64px;text-align:right}
.fold{width:100%;color:var(--an-sx-soft);cursor:pointer}
.row.small{color:var(--an-sx-soft)}
.fold .icon{transition:transform var(--an-dur-hover)}.rot{transform:rotate(180deg)}
@container (max-width:660px){.pg-mc,.c-tn{display:none}.pg-nm{width:170px}}
@media (max-width:760px){
  .seg-w{width:100%}
  .pg-colh{display:none}
  .row{flex-wrap:wrap;gap:6px 10px;padding:10px 14px}
  .row .pg-rk,.row .pg-mc,.row .c-tn,.row .c-co{display:none}
  .row .pg-nm{width:auto;flex:1}
  .row .pg-bar{order:5;flex-basis:100%}
  .pg-step button{width:44px;height:44px}.pg-step{height:44px}
}
@media (prefers-reduced-motion:reduce){.fold .icon{transition:none}}
</style>
